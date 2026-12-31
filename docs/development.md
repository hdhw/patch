# Development

Start with [Try it on your computer](../README.md#try-it-on-your-computer). For how the parts fit together, read [Architecture](architecture.md).

## Layout

| Path | What is in it |
|---|---|
| `apps/web` | Site, guides, dashboard and admin (Next.js) |
| `apps/api` | HTTP API, sign-in, webhooks (Fastify) |
| `apps/worker` | Background jobs (BullMQ) |
| `packages/core` | Shared contracts, effort levels, plans, encryption, redaction, safe fetch |
| `packages/db` | Schema and migrations (Drizzle) |
| `packages/github` | GitHub App client and webhook signatures |
| `packages/ai` | Provider adapters, routing and fallback |
| `packages/engine` | Index, retrieval, static analysis, review pipeline, chat, fixes |
| `services/analyzer` | Semgrep behind a small HTTP server (Python) |
| `tools/devstack` | Simulated GitHub and AI model. Not part of the production images |
| `infra` | Dockerfile, Caddy, backup and restore |
| `e2e` | Browser tests |

The API, the worker and the packages run as TypeScript directly on Node.js. There is no build step for them, and `tsc` only checks. Imports therefore end in `.ts`, and syntax that needs compiling, such as `enum`, is not allowed.

## Commands

| Command | Does |
|---|---|
| `pnpm dev:stack` | Runs everything with the simulators |
| `pnpm typecheck` | Checks the types of every package |
| `pnpm test` | Unit and integration tests |
| `pnpm test:e2e` | Walks the whole journey in a browser |
| `python services/analyzer/test/test_server.py` | Tests the analyzer and its rules |
| `pnpm db:generate` | Writes a migration after a change to the schema |
| `pnpm db:migrate` | Applies migrations to `DATABASE_URL`. Compose does this by itself |

The browser tests need a browser. Run `pnpm exec playwright install chromium` once, or set `PW_CHANNEL=chrome` to use your Chrome. They use the same ports as `pnpm dev:stack`, so stop that first.

The analyzer tests need Semgrep 1.190.0 on the path, or its location in `SEMGREP_BIN`.

## How the tests work

- The database is PGlite, which is PostgreSQL compiled to WebAssembly, with the real migrations. Each test file gets its own.
- Redis is a real server. Set `TEST_REDIS_URL` to use yours for `pnpm test`.
- GitHub and the AI model are the simulators from `tools/devstack`. They speak HTTP, so the production clients run unchanged.
- `.github/smoke.sh` checks a running Compose stack: pages, webhook signatures, the analyzer, and a backup with a restore. It replaces the database, so never run it on a server that is in use.

GitHub runs all of them for every pull request. See `.github/workflows/ci.yml`.

## Static analysis in development

`pnpm dev:stack` leaves Semgrep out. To include it, start the analyzer in one terminal:

```sh
ANALYZER_HOST=127.0.0.1 ANALYZER_TOKEN=local-analyzer-token python services/analyzer/server.py
```

and the rest in another:

```sh
ANALYZER_URL=http://127.0.0.1:8080 ANALYZER_TOKEN=local-analyzer-token pnpm dev:stack
```

## Common changes

### Add an AI provider

If it speaks the OpenAI protocol, you need no code. Add it as **OpenAI-compatible** in the dashboard. Otherwise:

1. Add its kind to the list of provider kinds in `packages/core`, and let `pnpm typecheck` show you the places that need it.
2. Write the adapter in `packages/ai/src/adapters.ts`. Token counts must come from the response of the provider. If it sends none, leave them empty and never estimate them silently.
3. Test it in `packages/ai/test/adapters.test.ts`, including errors and rate limits.

### Add a language

1. Add an entry to `packages/engine/src/languages.ts` with its Tree-sitter grammar, symbols and imports.
2. Set `strict` only if the grammar is reliable enough for a parse error to mean a real syntax error.
3. Add it to `LANGUAGES` in `apps/web/src/lib/facts.ts`. A test fails when the site and the parser disagree.

### Add a Semgrep rule

1. Add the rule to a file in `services/analyzer/rules`. The first line of `message` is the title of the finding.
2. In `services/analyzer/test/fixtures`, mark the line it must match with a `ruleid:` comment, and add a similar line that is safe.

Write rules yourself. The license of the public Semgrep registry does not allow its rules in a competing product.

### Change the database

1. Edit `packages/db/src/schema.ts`.
2. Run `pnpm db:generate` and read the SQL it wrote.
3. Migrations only go forward and run while the old version may still be answering, so add first and remove in a later version.

### Change plans or prices

Edit `packages/core/src/plans.ts`. The pricing page and the limits both read it. The prices in Stripe must match.

## Rules that must stay true

- Code from a repository is parsed and never executed.
- The review model gets no tools. Its answer is checked against a schema and against the source.
- `.patch.yml` is read from the base branch.
- Fixes go to a new branch. Nothing merges.
- Every query for tenant data is limited to what GitHub says the user can read.
- An organization with a model of its own never sends code to the providers of the platform. One without a model runs nothing, unless the administrator shares the platform's.
- Text for users has no invented numbers. Measured and estimated values are labeled.
