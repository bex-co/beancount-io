# Deployment Targets

Deployment configuration for the Beancount.io stack. Read the target's README before changing or running it.

## Targets

- `docker-mac/` — full local stack through Docker Compose: dashboard, backend-v2, ledger, Gitea, two PostgreSQL instances, and Redis. Run Compose commands from `deploy/docker-mac/`.
- `docker/` — production-oriented, single-host Docker Compose deployment with Caddy-managed TLS, named volumes, health-gated initialization, and no directly published application or datastore ports. Run Compose commands from `deploy/docker/`.
- `docker-single-psql/` — the `docker/` target with Gitea and backend-v2 sharing **one** PostgreSQL server (two databases, two owning login roles, provisioned by the idempotent one-shot `postgres-init` service). Self-contained: keep it in sync with `docker/` when changing shared services, and keep the shared-server trade-offs documented in its README. Run Compose commands from `deploy/docker-single-psql/`.
- `bex/` — operational notes for the bex PaaS deployment. The actual Blueprint is the repository-root `../bex.yaml`: dashboard, API, ledger, one managed Postgres (shared with Gitea through a schema of its own, which the Gitea wrapper creates), Key Value, and Gitea on a persistent disk (`bex/gitea/`), a private service with no public address, like the ledger: only the API and the ledger reach it, and `scripts/check-bex-blueprint.py` fails if it becomes a web service again. The deploy takes no inputs: secrets are generated or copied between services, and optional integrations are deliberately not declared.

## Safety and configuration

- `docker-mac/.env` is local and gitignored. Commit placeholders only in the matching `.env.example`.
- `docker/.env` and `docker-single-psql/.env` are secret, host-specific, and gitignored. Commit placeholders only in the matching `.env.example`; keep production values out of Compose overrides and documentation.
- Root `../bex.yaml` contains deployment structure, never credentials. Configure secrets in the deployment platform.
- `../bex.yaml` must work for any workspace, not just ours. bex builds a service's public hostname from its name and an internal address from its slug, and both gain a suffix when another workspace already holds the name. So never write a hostname, a public URL or an internal service address into it: reference services with `fromService` (`host`, `hostport`, or `envVarKey` for a shared secret) and put URLs together in the start command; learn the public address at start (`backend-cluster/backend-v2/scripts/resolve-public-url.js`). Do not add `sync: false` for an optional integration, since every such variable becomes a question on the deploy form. Services name no `repo` or `branch`, so a fork deploys itself. `python3 scripts/check-bex-blueprint.py` enforces all of this and runs in CI; also run `bex blueprints validate ../bex.yaml` and, after touching `bex/gitea/`, `bex/gitea/test-entrypoint.sh` (needs Docker).
- Keep ledger/PostgreSQL/Redis internal unless a documented operational requirement says otherwise. `docker-mac/docker-compose.yml` intentionally publishes only the user-facing development ports; `docker/docker-compose.yml` publishes only Caddy's HTTP(S) edge by default.
- Do not paste live keys, tokens, database dumps, or user data into Compose files, Blueprint files, READMEs, logs, or examples.
- Backend-v2 schema migrations are applied by `docker-mac/apply-migrations.sh` locally, the one-shot `backend-migrate` service in `docker` and `docker-single-psql`, and the bex container start command. Preserve that ordering when changing startup behavior. In `docker-single-psql`, `backend-migrate` and `gitea` additionally wait for `postgres-init` to create their roles and databases.
- The backend and ledger Docker build contexts point into `../backend-cluster/`; update deployment paths when either package moves.
- Production verification probes that write — a test file, a verification commit, a push over SSH — target the dedicated private ledger `puncsky/prod-probe`, never a showcase ledger under `open_ledger/*`. Visitors and agents open `open_ledger/example` first, so its file tree and history must hold only ledger content (w3-routine/484). Read-only probes may use any ledger the credential can read.
- `TRUSTED_PROXY_HOPS` tells backend-v2 how many reverse proxies in front of it append to `X-Forwarded-For`; every rate limit keys on the entry the nearest one appended. It is `1` behind Caddy (`docker`, `docker-single-psql`) and Traefik (bex, the default), and `0` where browsers reach the backend's published port directly (`docker-mac`). Change it whenever a proxy is added or removed in front of the backend: one too many lets clients choose their own rate-limit key, one too few puts every caller behind the proxy in one bucket.

## Validation

For Compose-target changes, from the changed directory (`deploy/docker-mac/`, `deploy/docker/`, or `deploy/docker-single-psql/`):

```zsh
docker compose config --quiet
```

For `docker/` and `docker-single-psql/`, validation may use placeholders without creating a secret file:

```zsh
docker compose --env-file .env.example config --quiet
SSH_PROXY_HOST_KEY=placeholder docker compose --env-file .env.example -f docker-compose.yml -f docker-compose.ssh.yml config --quiet
```

From the repository root, `python3 scripts/check-docker-targets.py` (tests: `scripts/test_check_docker_targets.py`) checks the Docker targets' sign-in and Git wiring: in `docker` and `docker-single-psql`, backend-v2 gets `OAUTH_JWKS_FROM_AUTH_SECRET` from `.env` with no default (an older `.env` keeps OAuth off), `.env.example` sets it to `true` and leaves `OAUTH_JWKS` empty, and `GIT_PUBLIC_URL` is `https://${API_DOMAIN}/git`; in `docker-mac`, `GIT_PUBLIC_URL` is `${SERVER_URL}/git`. Both addresses are backend-v2's Git proxy, since Gitea's own address takes no Beancount.io credential. `CI (deploy)` runs it and renders all three Compose files.

Use `docker compose up -d --build` only when an actual stack run is needed; it mutates containers and persistent data. For bex changes, cross-check `../bex.yaml` against `bex/README.md` and the referenced service Dockerfiles.
