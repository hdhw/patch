# Verification

Checked on 2026-12-31 on Windows 11 with Node.js 26.12.1 and pnpm 12.31.0. GitHub and the AI model were the local simulators in every check below.

## Setup

- **Prerequisites:** Node.js 24 or newer, pnpm 12. For the browser tests, Chrome or Playwright's Chromium. For the analyzer tests, Python and Semgrep 1.190.0.
- **Environment:** no variables, accounts or keys. Development mode creates its own and shows a banner.
- **Startup command:** `pnpm install && pnpm dev:stack`, then open http://localhost:3000

## Checks

| Criterion | Command or action | Expected | Observed | Result |
|---|---|---|---|---|
| Starts with one command | Startup command in a clean copy | Pages and API answer | `/`, `/docs`, `/signin`, `/pricing`, `/api/config` returned 200. All ports listen on this computer only | PASS |
| Types | `pnpm typecheck` | No errors | Exit code 0 | PASS |
| Unit and integration tests | `pnpm test` | All pass | 157 of 157 in 12 files | PASS |
| Analyzer | `python services/analyzer/test/test_server.py` | All pass on real Semgrep | 2 of 2, 34 rules valid | PASS |
| Sign-in, install, first index | `pnpm test:e2e` | Repositories show "Indexed" | As expected | PASS |
| Automatic review and inline comments | `pnpm test:e2e` | Both planted bugs are found and posted to the pull request | As expected | PASS |
| Fix only after approval | `pnpm test:e2e` | A new pull request appears after the confirmation | As expected | PASS |
| Chat with citations | `pnpm test:e2e` | Real files are links, invented ones are marked and are not links | As expected | PASS |
| Manual review at Max | `pnpm test:e2e` | Runs and finds the bug | As expected | PASS |
| Own AI provider required | `pnpm test:e2e`, the API and router tests | Without one, no model runs and the page asks for one | As expected. The router test failed before the change | PASS |
| Tenant isolation | `pnpm test:e2e` and the API tests | 401 signed out, the other user does not see `acme/vault`, admin routes answer 404 | As expected | PASS |
| Disconnect deletes data | `pnpm test:e2e` | Repository is disconnected and its reviews are gone | As expected | PASS |
| Layout and accessibility | 32 pages in dark, light and phone width, checked with axe | No sideways scrolling, one main heading, no axe violations | 96 page checks, none failed | PASS |
| Keyboard | `pnpm test:e2e` | Skip link, command palette, `j` between findings, Escape returns the focus | As expected | PASS |
| Browser errors | `pnpm test:e2e` | No errors from Patch in the console during the journey | None | PASS |
| Compose file | Checked against the official Compose schema | Valid | No errors | PASS |
| Image builds, without Docker | The install, build and start commands of `infra/Dockerfile`, in clean folders | Production installs work and the servers start | API, worker and migration load all modules and stop at the missing configuration. The site serves pages | PASS |
| Backup and restore scripts | Run with a stand-in for `docker` | A failed dump leaves no file, a broken dump changes nothing | As expected | PASS |
| Docker images and Compose stack | `docker compose up -d --build` | Everything is healthy | Docker is not installed here | NOT RUN |
| Backup and restore on PostgreSQL | `infra/backup.sh`, `infra/restore.sh` | Data survives | Needs Docker | NOT RUN |
| Real GitHub App | Sign in, install, review | Works as in the simulator | No credentials | NOT RUN |
| Real AI providers | Review with each provider | Useful findings | No credentials. The adapters were tested against local mock servers | NOT RUN |
| Real Stripe | Buy, change and cancel a plan | The plan follows | No credentials | NOT RUN |

## Evidence

- `verification/desktop.png`: the review page at 1280 pixels, dark
- `verification/mobile.png`: the same page at 375 pixels
- `e2e/journey.spec.ts`, `e2e/site.spec.ts`: the browser checks
- `packages/*/test`, `apps/*/test`, `services/analyzer/test`: the other tests

Review times in the screenshots come from a simulated model and say nothing about real ones.

## Limitations

- **Not a production sign-off.** The database tests ran on PGlite (PostgreSQL compiled to WebAssembly), not on a PostgreSQL server. Do a trial deployment, and restore one backup, before you invite anyone.
- **The quality of findings is unknown.** The simulator recognizes a few planted bugs. How many real bugs a real model finds has not been measured, and the site makes no claim about it.
- **Reviews at once** (6 per worker) and the memory limits are calculated for the server, not load tested.
- **Payments** are off until Stripe is configured. The prices in `packages/core/src/plans.ts` are placeholders.
- **Legal texts:** there are no terms of service and no privacy policy, only a description of what is stored.
- **Known shortcuts in the code:** semantic search scans without an index (fine up to about 50,000 chunks in a repository), rate limits allow a double burst at the edge of a window, and the content security policy allows inline scripts because Next.js needs them.
- **Side effects on the computer used for the checks:** pnpm was installed globally. A Redis-compatible server was downloaded into the cache of `redis-memory-server`. Semgrep was installed in a temporary folder.
