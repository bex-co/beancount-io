# Beancount.io monorepo

Double-entry bookkeeping: web app `dashboard/`, mobile app `mobile/`, the `bea` CLI `cli/`, API `backend-cluster/backend-v2`, ledger engine service `backend-cluster/ledger`, OpenAPI clients `backend-cluster/idl`, customer Beancount skills `skills/`, and deployment targets `deploy/`. Each package has its own AGENTS.md.

## Working here

- Work in this checkout, on `main`; avoid `git worktree`s and feature or scratch branches for normal work. Read another revision in place (`git show origin/main:<path>`, `git diff origin/main`) rather than checking it out elsewhere, and pull/rebase so `main` is current before editing and before pushing.
- Work inside one package: `cd` into it before running yarn, uv or tsc (packages pin different Yarn majors; there is no root `package.json`).
- Ask before adding a dependency.
- Before handing off, run the package's checks (its `.github/workflows/ci-*.yml` job lists them; for tests, `python3 scripts/test-changed.py <package>` rather than the whole suite) and `python3 scripts/check-repo-rules.py`.
- This repository is public: real credentials live only in gitignored `.env` files (commit `.env.example` placeholders). Run `python3 scripts/scan-secrets.py` before pushing.
- Scratch files and run evidence go in the gitignored `.internal/<job>/`, never at the root or inside a package.
