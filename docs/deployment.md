# Deploy with Docker Compose

This runs Patch on one Ubuntu server. The limits in `docker-compose.yml` are set for 12 cores, 48 GB of memory and 400 GB of disk. No GPU is needed, because the models run at your provider.

On a smaller server, lower `mem_limit`, `cpus` and `shared_buffers` first. Docker refuses to start a container that asks for more cores than the server has. `.github/compose.ci.yml` is an example for 4 cores and 16 GB.

## Before you start

- A domain whose A (and AAAA) record points to the server
- Ports 80 and 443 open. Nothing else is published, and the database is not reachable from outside
- Docker Engine with the Compose plugin, from [Docker's own instructions](https://docs.docker.com/engine/install/ubuntu/)
- A [GitHub App](github-app.md)

## Install

```sh
git clone https://github.com/hdhw/patch.git
cd patch
cp .env.example .env
chmod 600 .env
nano .env
docker compose up -d --build
```

The comments in `.env` say how to make each secret. Database migrations run before the API starts, on every `up`. Caddy gets the certificate by itself.

Then:

1. `docker compose ps`: everything is `healthy` or `running`, and `migrate` has exited with code 0.
2. Open your address and sign in. `/admin` opens if your ID is in `PATCH_ADMIN_GITHUB_IDS`.
3. Install the app on a test repository.
4. In that organization, open **Settings**, add a provider, choose **Test connection**, and add a model. Add an embedding model for semantic search.
5. Open a pull request.

Every organization brings its own provider, so you pay for no tokens. To pay for everyone instead, for example inside a company, add a provider under **AI providers and routing** in `/admin` and turn on **Share the models of this server** under **Limits and features**. Ollama works only this way, because it runs on a private address.

## Behind a Cloudflare Tunnel

If the server has no open ports, or another program uses 80 and 443, let a tunnel handle HTTPS. Add this line to `.env`:

```
COMPOSE_FILE=docker-compose.yml:infra/compose.tunnel.yml
```

Patch then answers only on `127.0.0.1:8480` of the server. `PATCH_PORT` changes the port. In the configuration of `cloudflared`, put this above the last rule and restart it:

```yaml
  - hostname: patch.example.com
    service: http://127.0.0.1:8480
```

`cloudflared tunnel route dns <tunnel> patch.example.com` creates the address. `APP_URL` stays the public one, with `https`.

## Variables

| Variable | Meaning |
|---|---|
| `APP_URL` | Public address, without a slash at the end. It is built into the site, so run `up -d --build` after a change |
| `POSTGRES_PASSWORD` | Used only between containers. It takes effect when the database is first created |
| `ANALYZER_TOKEN` | Shared by the worker and the analyzer. At least 16 characters |
| `PATCH_ENCRYPTION_KEY` | 32 bytes in base64. Encrypts provider keys and GitHub tokens |
| `PATCH_ADMIN_GITHUB_IDS` | Numeric GitHub user IDs of the platform administrators |
| `GITHUB_*` | See [the GitHub App guide](github-app.md) |
| `STRIPE_*` | All four or none. See below |
| `REVIEW_CONCURRENCY` | Reviews at the same time in one worker. The default is 6 |
| `LOG_LEVEL` | `debug`, `info`, `warn` or `error` |

Do not change `PATCH_ENCRYPTION_KEY` on a server that is in use. The stored GitHub tokens and provider keys can no longer be read afterwards.

## Payments

Create two monthly recurring prices in Stripe, for Team and Scale. Their amounts must match `packages/core/src/plans.ts`, which is what the pricing page shows. Add a webhook endpoint for `https://your-domain/webhooks/stripe` with the events `customer.subscription.created`, `customer.subscription.updated` and `customer.subscription.deleted`, then fill in the four variables. Without them, no page offers a purchase.

Before you charge anyone, publish your own terms of service and privacy policy. Patch ships with a description of what it stores, not with legal texts.

## Update

```sh
infra/backup.sh
git pull
docker compose up -d --build
```

Running reviews get 90 seconds to finish. Interrupted ones start again. Migrations only go forward, so to go back to an older version, check it out and restore the backup from before the update.

## Back up

```sh
infra/backup.sh
```

It writes `backups/patch-<time>.dump`, checks that the file can be read, and deletes files older than 14 days. `BACKUP_DIR` and `BACKUP_KEEP_DAYS` change that. To run it every night, add this with `crontab -e`:

```
15 3 * * * cd /path/to/patch && infra/backup.sh >> backups/backup.log 2>&1
```

Also:

- Copy the dumps to another machine. A backup on the same disk does not survive the disk.
- Keep a copy of `.env` somewhere else. Without `PATCH_ENCRYPTION_KEY`, the provider keys in a dump are useless.
- Deleted repositories stay in old dumps until those are deleted too.

Redis needs no backup. The worker queues unfinished work again from the database.

## Restore

```sh
infra/restore.sh backups/patch-<time>.dump
```

The dump is loaded into a new database first. Only if that works does it take the place of the live one, which is kept under another name. The script prints how to delete it.

Try a restore once before you need it.

## Watch it

- `/admin/health` shows each component and the workers, and `/admin/queues` shows failed jobs with a retry button.
- `docker compose logs -f api worker` prints one JSON object per line. Keys, tokens and code are not logged.
- `/status` is public and shows the last 90 days.

## More reviews at once

Raise `REVIEW_CONCURRENCY`, or run a second worker with `docker compose up -d --scale worker=2`. Each worker may use 10 GB, and the limits already add up to 39 GB, so lower `mem_limit` first. The rate limits of your AI provider are usually reached before the server is full. Each provider has its own setting for how many requests it gets at once.

## How the containers are separated

| Network | Containers | Internet |
|---|---|---|
| `edge` | caddy, web, api | Yes |
| `egress` | worker | Yes, for GitHub and AI providers |
| `data` | postgres, redis, api, worker, migrate | No |
| `analysis` | worker, analyzer | No |

The analyzer is the only container that runs a third-party program on code from pull requests. It has no internet access, no database, no writable disk and no privileges. Code from a repository is parsed and never executed.

## When something is wrong

| You see | Look at |
|---|---|
| `Invalid environment` in the logs | The lines after it name each variable |
| The browser shows a certificate error | DNS, ports 80 and 443, then `docker compose logs caddy` |
| Sign-in returns to an error | The callback URL in the GitHub App must match `APP_URL` exactly |
| Pull requests do not appear | **Advanced** in the GitHub App lists each delivery and the answer |
| Reviews fail with "No AI model is configured" | **Settings** of the organization. It needs a provider and a chat model |
| Ollama cannot be reached | From a container, `localhost` is the container itself. Use an address that the worker can reach, and allow private addresses for that provider |
