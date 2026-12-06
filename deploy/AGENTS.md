# Deployment Targets

Rules for `deploy/` and the root `bex.yaml` that `CI (deploy)` does not check.

- Before landing a deploy change, run the steps of `.github/workflows/ci-deploy.yml` from the repo root; `/loopx` and `rt-*` workers take their gate from this line.
- Also run `bex blueprints validate bex.yaml` after changing the Blueprint, and update `deploy/bex/README.md` in the same change.
- `docker-single-psql/` is `docker/` with one shared Postgres: a change to a shared service (environment, image, Caddyfile, SSH overlay, `.env.example`) lands in both.
- Adding or removing a proxy in front of backend-v2? Update `TRUSTED_PROXY_HOPS` in that target (`backend-cluster/backend-v2/src/config/config.ts` explains); a wrong count breaks rate-limit keys.
- Production probes that write (a test file, a commit, an SSH push) target the private ledger `puncsky/prod-probe`, never `open_ledger/*`; read-only probes may use any readable ledger.
- Never put live keys, tokens, database dumps or user data in Compose files, `bex.yaml`, READMEs, logs or examples.
