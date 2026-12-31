# Contributing

Bug reports and ideas are welcome as [issues](https://github.com/hdhw/patch/issues). For a security problem, follow [SECURITY.md](SECURITY.md) instead.

## Before you write code

Open an issue first, also for small changes. The project has no license yet, so the terms for outside code need to be settled before it can be merged.

## Report a bug

Say what you did, what you expected and what happened. Add the version or commit, and whether you ran `pnpm dev:stack` or Docker. Remove keys, tokens and private code from logs before you post them.

## Send a change

1. Follow [Development](docs/development.md) to run the project.
2. Fix one thing per pull request. For a bug, add a test that fails without the fix.
3. Run `pnpm typecheck`, `pnpm test` and `pnpm test:e2e`.
4. Update the docs if the behavior changes.

The section "Rules that must stay true" in the development guide lists what a change may not break.
