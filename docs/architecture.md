# Patch architecture

How Patch is put together: processes, data model, API and the review pipeline. To change the code, read [Development](development.md) too.

## Processes

```
             ┌────────── Caddy (TLS) ──────────┐
 browser ───►│ /api/*  /webhooks/*  → api:4000 │
 GitHub  ───►│ everything else      → web:3000 │
             └─────────────────────────────────┘
 api ──► Postgres (pgvector)      worker ──► GitHub, AI providers, OSV
 api ──► Redis (BullMQ) ──► worker ──► analyzer (Semgrep, no network egress)
```

| Unit | Path | Job |
|---|---|---|
| web | `apps/web` | Next.js. Marketing site, docs, dashboard, admin. Holds no secrets and never talks to the database. |
| api | `apps/api` | Fastify. OAuth, sessions, REST, chat streaming, GitHub and Stripe webhooks. |
| worker | `apps/worker` | BullMQ consumers: webhook processing, reviews, indexing, maintenance. |
| analyzer | `services/analyzer` | Small Python HTTP service around Semgrep. Internal network only, read-only root, no capabilities, CPU/memory/PID limits. |
| core | `packages/core` | Shared zod contracts, effort definitions, crypto, redaction, SSRF-safe fetch, `.patch.yml` parsing. |
| db | `packages/db` | Drizzle schema, migrations, client. |
| github | `packages/github` | App JWTs, installation tokens, REST client with rate-limit handling, webhook signatures. |
| ai | `packages/ai` | Provider adapters (OpenAI-compatible, Anthropic, Gemini, Ollama), routing and fallback. |
| engine | `packages/engine` | Diff parsing, Tree-sitter indexing, retrieval, static analysis, the review pipeline. |
| devstack | `tools/devstack` | GitHub and model simulators for local development and end-to-end tests. Never shipped in the production images. |

Backend packages run as TypeScript directly on Node's built-in type stripping, so there is no backend build step. `tsc` is only a checker.

## Decisions worth knowing

- **Repository code is never executed.** Tree-sitter runs as WebAssembly inside the worker. Semgrep only parses, and does so in the analyzer container. No dependency install, build or test of customer code happens anywhere.
- **Bundled Semgrep rules.** The public registry rules are licensed against use in competing products, so Patch ships its own small rule set in `services/analyzer/rules`.
- **`.patch.yml` is read from the base branch**, never from the pull request head. A pull request cannot loosen the rules it is reviewed under.
- **The review model has no tools.** It returns JSON, which is validated against a schema and then against the source. Text in a repository can at worst affect the wording of a finding.
- **Findings must quote the code.** Each one carries an `evidence` string that must occur in the file at the reviewed commit. Findings that do not match are dropped and the reason is stored.
- **Fixes never touch an existing branch.** Applying a fix creates a new `patch/fix-*` branch and a pull request, or posts a GitHub suggestion. There is no merge call in the code base.
- **Repository access follows GitHub.** A user sees a repository in Patch only if GitHub says that user can see it. Access is resynchronised at sign-in and every ten minutes while active.
- **Dev mode swaps URLs, not code.** `pnpm dev:stack` points the GitHub and model base URLs at local simulators. The UI shows a permanent banner when it is on.

## Database schema

Defined in `packages/db/src/schema.ts`.

| Area | Tables |
|---|---|
| Identity | `users`, `sessions`, `organizations`, `memberships`, `repo_access` |
| GitHub | `repositories`, `pull_requests`, `webhook_deliveries` |
| Reviews | `reviews`, `findings`, `ai_calls` |
| Fixes | `fixes` |
| Intelligence | `repo_files`, `symbols`, `file_edges`, `chunks` |
| Chat | `conversations`, `messages` |
| AI config | `ai_providers`, `ai_models`, `model_routes` |
| Operations | `settings`, `audit_logs`, `health_checks` |

An organization is a GitHub account with Patch installed. Every tenant-owned row carries `org_id` or hangs off a repository that does. `ai_providers` and `model_routes` rows with a null `org_id` belong to the platform; an organization with a model of its own uses only its own, even for a kind it lacks. One without a model gets the platform's only while `sharedModels` is on, which it is not by default.

## API contracts

JSON over HTTPS under `/api`. Request bodies are validated with the zod schemas in `packages/core/src/contracts.ts`. Errors are `{ "error": { "code", "message" } }`. Mutations need a same-origin `Origin` header and the session cookie.

| Area | Routes |
|---|---|
| Auth | `GET /auth/github`, `GET /auth/github/callback`, `POST /auth/logout`, `GET /me`, `POST /me/sync` |
| Install | `GET /install`, `GET /install/callback` |
| Orgs | `GET/PATCH /orgs/:org`, `GET/PATCH/DELETE /orgs/:org/members`, `DELETE /orgs/:org/installation`, `GET /orgs/:org/audit` |
| Overview | `GET /orgs/:org/overview`, `GET /orgs/:org/usage` |
| Repositories | `GET /orgs/:org/repos`, `GET/PATCH/DELETE /repos/:id`, `POST /repos/:id/index`, `GET /repos/:id/intelligence`, `GET /repos/:id/search`, `GET /repos/:id/file` |
| Pull requests | `GET /orgs/:org/pulls`, `POST /repos/:id/pulls/sync`, `POST /pulls/:id/reviews` |
| Reviews | `GET /orgs/:org/reviews`, `GET /reviews/:id`, `GET /reviews/:id/files`, `POST /reviews/:id/cancel`, `GET /orgs/:org/findings`, `PATCH /findings/:id` |
| Fixes | `POST /findings/:id/fix`, `PATCH /fixes/:id`, `POST /fixes/:id/apply`, `POST /fixes/:id/reject` |
| Chat | `GET/POST /repos/:id/conversations`, `GET/DELETE /conversations/:id`, `POST /conversations/:id/messages` (server-sent events) |
| AI config | `GET /orgs/:org/ai`, `GET/POST/PATCH/DELETE /orgs/:org/providers…`, `PUT /orgs/:org/routes`, same under `/admin` |
| Billing | `GET /orgs/:org/billing`, `POST …/checkout`, `POST …/portal` |
| Admin | `/admin/overview`, `users`, `orgs`, `queues`, `queues/:queue/jobs/:id/retry`, `usage`, `settings`, `audit`, `health` |
| Public | `GET /config`, `GET /status`. For health checks inside the network, without `/api`: `GET /healthz`, `GET /readyz` |
| Webhooks | `POST /webhooks/github`, `POST /webhooks/stripe` |

Roles: `owner` > `admin` > `member`. Members read and trigger reviews. Admins change repository, provider and member settings. Owners manage billing, roles and disconnection. Platform administrators are a separate flag on the user.

## Job pipeline

| Queue | Work | Retries |
|---|---|---|
| `webhooks` | Apply a stored GitHub delivery | 5, exponential |
| `reviews` | Run one review | 3, exponential; rate limits delay without using an attempt |
| `index` | Full or incremental repository index | 3, exponential |
| `maintenance` | Recover orphaned rows, retention, health samples | next tick |

The webhook handler verifies the signature, stores the delivery under its GitHub delivery ID (which removes duplicates), enqueues and returns. A maintenance sweep re-enqueues stored deliveries and queued reviews that have no job, so losing Redis does not lose work.

A review runs these stages, and stores the current one for display:

1. `fetch` pull request, changed files, base-branch `.patch.yml`
2. `context` related files through imports, symbols and semantic search
3. `static` syntax check, secret scan, dependency advisories, Semgrep
4. `analyze` model passes for the effort level
5. `validate` evidence, line range and suggestion checks
6. `reconcile` deduplicate, and merge passes at Max
7. `verify` second model tries to refute each finding (Deep, Max)
8. `publish` one GitHub review with inline comments
9. `done`

| | Instant | Standard | Deep | Max |
|---|---|---|---|---|
| Context budget (tokens) | 12k | 40k | 100k | 160k |
| Related files | none | direct imports | imports, importers, semantic | same, two hops |
| Static analysis | syntax, secrets | + dependencies, Semgrep | + Semgrep on related files | same |
| Model passes | 1 | 1 | 3 specialists | 5 specialists + 1 independent |
| Verification | source match | source match | + refutation pass | + reconciliation and refutation |
