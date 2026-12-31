# Patch

[![Checks](https://github.com/hdhw/patch/actions/workflows/ci.yml/badge.svg)](https://github.com/hdhw/patch/actions/workflows/ci.yml)

Patch reviews GitHub pull requests. It reads the code around a change, checks every finding against the source, and comments on the lines that matter. You run it on your own server, and every organization brings its own AI provider, so you never pay for someone else's tokens.

![A review in Patch: a summary, two findings, and the diff with a suggested fix](docs/images/review.png)

[Try it](#try-it-on-your-computer) without an account, [run it](#run-it-for-real) on a server, or [read the docs](#documentation).

## What it does

- **Reviews pull requests** by itself or when you ask, and posts one GitHub review with a summary and inline comments.
- **Drops what it cannot prove.** Each finding must quote the code at the reviewed commit. Findings that do not match are removed, and the review shows why.
- **Reads more than the diff.** An index of files, symbols and imports finds the callers and the types that a change affects.
- **Combines a model with static analysis:** syntax check, secret scan, Semgrep with its own rules, and known vulnerabilities in dependencies.
- **Writes fixes that you approve.** You can edit a fix, then post it as a GitHub suggestion or open it as a new pull request. Patch never merges and never writes to an existing branch.
- **Answers questions about a repository,** with links to the lines it used.
- **Works with your provider:** OpenAI, Anthropic, Google Gemini, Ollama, or any OpenAI-compatible endpoint, with fallbacks and context budgets. Each organization adds its own key.
- **Has what a team needs:** roles, audit log, usage, data retention, an admin area, and optional Stripe plans.

It understands JavaScript, TypeScript, Python, Go, Java, Rust, Ruby and PHP, including syntax errors. For C, C++, C#, Kotlin and Swift it reads the structure.

### Effort levels

The level changes the work, not only the prompt.

| | Instant | Standard | Deep | Max |
|---|---|---|---|---|
| Related files read | None | Up to 12 | Up to 30 | Up to 60 |
| Callers and similar code | No | No | Yes | Yes |
| Model passes | 1 | 1 | 3 | 6 |
| Context for each pass | 12,000 tokens | 40,000 tokens | 100,000 tokens | 160,000 tokens |
| Semgrep and dependency advisories | No | Yes | Yes | Yes |
| A second pass tries to refute each finding | No | No | Yes | Yes |

## Try it on your computer

You need [Node.js](https://nodejs.org) 24 or newer and pnpm 12. You need no accounts, no keys and no Docker.

```sh
npm install -g pnpm@12.31.0
git clone https://github.com/hdhw/patch.git
cd patch
pnpm install
pnpm dev:stack
```

1. Open http://localhost:3000 and sign in as `dev`. That user is also the administrator, so `/admin` works.
2. Follow the setup to install the app on `acme`.
3. Open http://127.0.0.1:4010, the simulated GitHub, and choose **Open the example pull request**.
4. Go back to Patch. The review is under **Pull requests**.

This is **development mode**, and a banner says so on every page. GitHub and the AI model are small simulators on your computer, and findings come from a script. The database is in memory, so everything is gone when you stop it.

- **Windows:** use a short folder such as `C:\dev\patch`. The TypeScript compiler fails in very long paths.
- **Linux and macOS:** a Redis server is built from source the first time, which needs `make` and a C compiler. If Redis is installed, skip that with `REDISMS_SYSTEM_BINARY=$(which redis-server) pnpm dev:stack`.

## Run it for real

1. [Create a GitHub App](docs/github-app.md)
2. [Deploy to a server](docs/deployment.md) with Docker Compose
3. Sign in, install the app on a repository, and add your AI provider under **Settings**

| Credential | Needed for | Without it |
|---|---|---|
| GitHub App (ID, slug, client ID and secret, private key, webhook secret) | Sign-in, reading code, posting reviews | The server does not start |
| An AI provider key for each organization, added in the dashboard | Reviews, chat, written fixes | Patch asks for one, and reviews stop with "No AI model is configured" |
| An embedding model | Semantic search | Related code is found through imports and symbols only |
| Stripe (four variables) | Selling plans | Pages say that payments are not set up, and an administrator sets plans |

[`.env.example`](.env.example) lists every setting, with the command that makes each secret.

## Status

This is version 0.1.0. The [checks](https://github.com/hdhw/patch/actions/workflows/ci.yml) run the tests, walk through the product in a browser, and start the Docker deployment on every change. They use the simulators, so these are still open:

- It has not run against a real GitHub App, a real AI provider or real Stripe payments.
- How good the findings of a real model are has not been measured.
- It has not been load tested.

Do a trial deployment before you rely on it. [VERIFICATION.md](VERIFICATION.md) lists what was checked and how.

## Documentation

**Use it**

- [Start here](apps/web/content/docs/index.md): first review, roles
- [What happens in a review](apps/web/content/docs/reviews.md)
- [Choose an effort level](apps/web/content/docs/effort.md)
- [Set rules with `.patch.yml`](apps/web/content/docs/configuration.md)
- [Fixes](apps/web/content/docs/fixes.md) and [repository chat](apps/web/content/docs/chat.md)
- [AI providers](apps/web/content/docs/providers.md)
- [What is stored, and for how long](apps/web/content/docs/privacy.md)

**Run it**

- [Create the GitHub App](docs/github-app.md)
- [Deploy, update, back up and restore](docs/deployment.md)

**Change it**

- [Architecture](docs/architecture.md): processes, data model, API, review pipeline
- [Development](docs/development.md): commands, tests, how to add a provider, language or rule
- [Contributing](CONTRIBUTING.md), [security](SECURITY.md) and the [changelog](apps/web/content/changelog.md)

## Built with

A pnpm monorepo in strict TypeScript: Next.js, Fastify, BullMQ, Drizzle, PostgreSQL with pgvector, Redis and Tree-sitter, plus a small Python service around Semgrep. Everything runs in Docker Compose behind Caddy.

![The overview page: open findings, reviews per day and the latest reviews](docs/images/overview.png)

## License

No license has been chosen yet, so all rights are reserved. You can read the code here and fork it on GitHub. For any other use, ask first by opening an issue.
