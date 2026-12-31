# Security

## Report a problem

Please do not open a public issue. Use [Report a vulnerability](https://github.com/hdhw/patch/security/advisories/new), which only the maintainer can read. Describe the steps and the effect. A small proof of concept helps.

Test only on your own installation, never on one that belongs to someone else.

## Supported versions

Only the newest version on the `main` branch gets fixes.

## How Patch protects code

- Code from repositories is parsed and never executed. Semgrep runs in a container with no internet access, no database and no privileges.
- Text in a repository is treated as untrusted. The review model has no tools, and its findings are checked against the source.
- Provider keys and GitHub tokens are encrypted in the database with AES-256-GCM. Secrets found in code are removed before the code goes to a model.
- Each user sees only the repositories that GitHub lets them read.
- Webhooks need a valid signature. Changes in the dashboard need a session and the right origin.
- Addresses of custom providers are checked, so they cannot be used to reach the internal network.

[Architecture](docs/architecture.md) explains the decisions, and [What is stored](apps/web/content/docs/privacy.md) lists the data.

## If you run a server

- Keep `.env` private and out of Git, and keep a copy of `PATCH_ENCRYPTION_KEY` in a safe place.
- Update often: `git pull && docker compose up -d --build`. Make a backup first.
- Give the GitHub App only the permissions in [the guide](docs/github-app.md).
