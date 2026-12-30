# deploy/docker-single-psql — single-host deployment on one shared PostgreSQL

The same stack as [`../docker/`](../docker/) — dashboard, backend API, ledger
service, Gitea, Redis, and Caddy — with Gitea and backend-v2 sharing **one**
PostgreSQL server instead of running one server each. This trades some
isolation for roughly one less database container's worth of memory and one
fewer thing to patch, back up, and monitor.

Use `../docker/` unless you specifically want the shared server. Everything not
described below is identical to that target, including TLS, the internal
networks (Redis on one only backend-v2 also joins), Caddy's one route to Gitea
(its avatar images), the Git-over-SSH overlay, and the upgrade procedure and
its notes — read its README alongside this one.

As there, beancount.io's managed price feeds
(`include "https://beancount.io/prices/BTC-USD"`) need a beancount.io sign-in,
which this stack cannot present, so such includes show as unavailable. Set
`MANAGED_PRICE_ORIGINS` in `.env` to a feed host you run that serves the same
`/prices/<ALIAS>` format and include its URLs instead, or fetch quotes locally
with `bea price`
([Configuration notes](../docker/README.md#configuration-notes-and-limitations)).

## What is shared and what is not

One `postgres` service, one `postgres_data` volume, two tenants:

| | Database | Owning login role | Connects as |
| --- | --- | --- | --- |
| Gitea | `GITEA_DB_NAME` (`gitea`) | `GITEA_DB_USER` | that role only |
| backend-v2 | `BACKEND_DB_NAME` (`beancount`) | `BACKEND_DB_USER` | that role only |

They share a server process, its memory and CPU, its WAL, its `max_connections`
budget, its major version, and its backup and restore lifecycle. They do not
share a database, a role, a password, or table visibility: `postgres-init`
revokes `CONNECT` from `PUBLIC` on both databases, so neither role can open the
other's. The superuser exists to run that provisioning and nothing else — no
application is configured with it.

`postgres-init` is a one-shot service that runs on every `up`, creating the
roles and databases when absent and reconciling owners, passwords, and grants
when present. It deliberately does not use `/docker-entrypoint-initdb.d`, which
only runs against an empty data directory.

## First boot

```zsh
cd deploy/docker-single-psql
cp .env.example .env
chmod 600 .env
```

Edit `.env`: set `APP_DOMAIN`, `API_DOMAIN`, `GIT_DOMAIN`, and `ACME_EMAIL`,
and set `AUTH_COOKIE_DOMAIN` to a parent domain that contains both
`APP_DOMAIN` and `API_DOMAIN` (for example `.books.example.com`). Blank keeps
the beancount.io default, which a browser rejects on your domain, so sign-up
ends back on the login page; the backend logs a warning at boot when it is
blank and `APP_DOMAIN` is not under beancount.io. Then replace every `change-me` value including the new
`POSTGRES_SUPERUSER_PASSWORD`. `openssl rand -hex 32` produces values that are
strong and safe inside the generated PostgreSQL URI. A new install refuses to
start until every `change-me` is replaced: `docker compose logs preflight`
names each one left, and since nothing is stored before then, editing `.env`
and starting again is the whole fix. Set `SELF_HOST=true` when
you run the stack for yourself or your own users, and add mail or AI keys only
if you want them; [`../docker/README.md`](../docker/README.md#first-boot)
explains both.

```zsh
docker compose config --quiet
docker compose up -d --build
docker compose ps --all
```

Four one-shot services should finish with exit code 0, in this order:

- `preflight` runs before every other service and stops the stack while `.env`
  holds a `change-me` placeholder ([Upgrade note](#upgrade-note-placeholder-secrets-and-giteas-site-2026-12-21)).
- `postgres-init` provisions the two roles and databases on the shared server.
- `gitea-init` creates the Gitea administrator idempotently.
- `backend-migrate` applies pending backend migrations before the API starts.

Then open `https://<APP_DOMAIN>` and `https://<API_DOMAIN>/api-gateway/` as in
`../docker/README.md`. `GIT_DOMAIN` serves only Gitea's avatar images and names
the host in SSH clone addresses; Gitea's pages, its API and its sign-in page
are not published ([Network and data model](../docker/README.md#network-and-data-model)).
Administer Gitea from the host as in
[Gitea administration](../docker/README.md#gitea-administration).

The addresses and steps in `../docker/README.md` apply unchanged: the
[OAuth signing key](../docker/README.md#oauth-signing-key), derived from
`AUTH_SECRET` by default; [the mobile app](../docker/README.md#use-the-mobile-app),
which takes `https://<APP_DOMAIN>` as its server address; [MCP hosts](../docker/README.md#connect-an-mcp-host),
at `https://<APP_DOMAIN>/api-gateway/mcp`; [Git over HTTPS](../docker/README.md#git-over-https)
and [over SSH](../docker/README.md#git-over-ssh-optional); and
[bringing books in](../docker/README.md#bring-books-in) from another stack or
from beancount.io.

If startup stalls, the shared server makes the ordering worth checking first:

```zsh
docker compose logs preflight postgres-init gitea-init backend-migrate
docker compose logs postgres backend-v2 gitea
```

## Upgrade note: placeholder secrets and Gitea's site (2026-12-21)

From this release, the one-shot `preflight` service checks `.env` for the
`change-me` placeholders of `.env.example` before anything else starts:

- **Values applied from `.env` on every start** stop the stack: `AUTH_SECRET`,
  `COOKIE_SECRETS`, `ADMIN_TOKEN`, `METRICS_API_TOKEN`, `GITEA_INTERNAL_TOKEN`,
  `GITEA_LFS_JWT_SECRET`, `GITEA_OAUTH2_JWT_SECRET`, and on this target
  `GITEA_DB_PASSWORD` and `BACKEND_DB_PASSWORD`, which `postgres-init` reapplies
  on every boot. `docker compose up -d` reports that `preflight` did not
  complete, and `docker compose logs preflight` names each one; backend-v2 also
  refuses the first four by itself and names them in
  `docker compose logs backend-v2`. Give each a new value
  (`openssl rand -hex 32`; `COOKIE_SECRETS` stays a JSON array, `["<value>"]`)
  and run `docker compose up -d`. Replacing `AUTH_SECRET` signs every user out
  once and rotates the derived OAuth key, so the app and MCP hosts sign in
  again. Linked Plaid banks, if any, stop syncing until each is disconnected and
  connected again: before the change if the stack still runs, afterwards if it
  has already stopped. [Changing `AUTH_SECRET` when banks are linked](../../backend-cluster/backend-v2/README.md#changing-auth_secret-when-banks-are-linked)
  has the steps for both. `ledger` shares `ADMIN_TOKEN` and is recreated with it.
- **Values the stack has already stored** only warn, in
  `docker compose logs preflight`, and the stack starts:
  `FAVA_API_ADMIN_PASSWORD` (in Gitea), `POSTGRES_SUPERUSER_PASSWORD` (in
  PostgreSQL) and `GITEA_SECRET_KEY` (Gitea's encrypted data). A new value in
  `.env` alone would lock the services out of their own data; see
  [Replace a stored placeholder](#replace-a-stored-placeholder).

`preflight` tells the two apart by the PostgreSQL and Gitea data volumes, which
it mounts read-only: empty volumes are a new install. If a Compose override
keeps that data somewhere else, mount the same place into `preflight` too, or
it takes the stack for a new install and refuses its stored placeholders.

The same release stops serving Gitea's own pages on `GIT_DOMAIN`; only its
avatar images stay. After `docker compose up -d`, run
`docker compose restart caddy` to load the new Caddyfile, and repoint any clone
that still uses `https://<GIT_DOMAIN>/…`:
`git remote set-url origin https://<API_DOMAIN>/git/<owner>/<ledger>.git`.

### Replace a stored placeholder

Change the value where the stack stored it, then put the same value in `.env`
and run `docker compose up -d` straight away.

- `FAVA_API_ADMIN_PASSWORD`: `gitea admin user change-password`, as in
  [Gitea administration](../docker/README.md#gitea-administration).
- `POSTGRES_SUPERUSER_PASSWORD`: `ALTER ROLE` on the shared server (with your
  `POSTGRES_SUPERUSER` if you changed it); `postgres-init` connects with the
  new value on the next `up`:

  ```zsh
  docker compose exec postgres psql -U postgres -d postgres \
    -c "ALTER ROLE postgres PASSWORD '<new value>'"
  ```

- `GITEA_SECRET_KEY`: do not change it in place. Gitea has encrypted some of
  the data it stores with this key, and a different key cannot read that data
  back.

## Trade-offs and limitations of sharing the server

Everything here is a consequence of the shared server, not a defect. If any of
them is unacceptable for your deployment, use `../docker/` instead.

- **One connection budget.** Both applications draw from
  `POSTGRES_MAX_CONNECTIONS` (200 by default). Gitea's pool is capped by
  `GITEA_DB_MAX_OPEN_CONNS` (50) because its own default is unlimited; without
  that cap a Gitea burst can exhaust the server and the backend starts failing
  with `sorry, too many clients already`. Keep the cap plus the backend pool
  (node-pg defaults to 10 per process) plus headroom below the budget.
- **No resource isolation.** A heavy Gitea query, a runaway `VACUUM`, or a
  large restore competes with backend transactions for CPU, I/O, and shared
  buffers. There is no per-tenant quota — PostgreSQL does not offer one here.
- **One blast radius.** A crash, disk-full, corrupted data directory, or a
  `docker compose down -v` now takes both applications down together. The
  separate-server target loses only one.
- **Coupled maintenance.** A restart, parameter change, or major-version
  upgrade is a full-stack outage, and both databases must be ready for the same
  PostgreSQL major version at the same time.
- **Coupled backups.** A cluster-level backup (`pg_basebackup`, PITR, or a
  volume snapshot) captures both databases at once, which is convenient — but
  restoring the cluster to an earlier point rolls **both** back. Restoring one
  application alone requires per-database `pg_dump` / `pg_restore`; take those
  separately if you want independent recovery.
- **Database and role names must differ.** `postgres-init` fails fast if
  `GITEA_DB_NAME` equals `BACKEND_DB_NAME` or the two roles collide, because
  merging Gitea's tables with the backend's Drizzle migrations is very hard to
  unwind.
- **Not a migration path.** This target starts an empty cluster. It cannot
  consolidate the two existing volumes of a running `../docker/` deployment;
  moving requires `pg_dump` from each old server and `pg_restore` into the new
  databases. To move only the ledgers, bring each one in from the old stack
  ([Bring books in](../docker/README.md#bring-books-in)).
- **Superuser password rotation.** Changing `POSTGRES_SUPERUSER_PASSWORD` after
  first boot does not rotate the initialized superuser role — the image only
  applies `POSTGRES_PASSWORD` at cluster creation — and the mismatch makes
  `postgres-init` fail on the next `up`. Rotate it with `ALTER ROLE` and update
  `.env` in the same maintenance window. The two application passwords are
  different: `postgres-init` reapplies those from `.env` on every boot.

## A user forgot their password

Without `SEND_GRID_API_KEY` the server cannot mail a reset link, and the
dashboard's forgot-password page says so and tells the user to ask you. Issue
them a one-time reset link from the admin API:

```zsh
curl -sS -X POST "https://<API_DOMAIN>/api/admin/password-reset-link" \
  -H "x-admin-token: $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"email":"user@example.com"}'
```

`ADMIN_TOKEN` is the value in `.env`; from this directory,
`export ADMIN_TOKEN="$(sed -n 's/^ADMIN_TOKEN=//p' .env)"` loads it without
printing it. The answer is
`{"ok":true,"resetUrl":"…/auth/reset-password/?token=…","expireAt":"…"}`. Send
`resetUrl` to the user over a channel you trust: it opens the dashboard's
reset-password page, works once, and expires after an hour. Setting the new
password signs the user out everywhere, and they sign in with it. An unknown
address answers 404, a blocked user 403, and a missing or wrong token 401. The
server never writes the link to its logs, so do not paste it into yours.

**The admin API is public.** It is served on the API's own address, reachable
by anyone who can reach that address, and `ADMIN_TOKEN` is the only thing
guarding it: the token can sign in as any user, reset any password and run
migrations. Keep it out of shell history and chat, treat it like a root
password, and rotate it if it may have leaked.

To rotate `ADMIN_TOKEN`, put a new value (`openssl rand -hex 32`) in `.env` and
run `docker compose up -d`; Compose recreates `backend-v2` and `ledger`, which
share it.

## Data and backups

Persistent state lives in Docker named volumes: `caddy_data`, `caddy_config`,
`gitea_data`, `postgres_data`, and `redis_data` — five instead of the six in
`../docker/`. `docker compose down` preserves them; `docker compose down -v` is
a full destructive reset of both databases.

For application-aware backups, dump the two databases separately so they can be
restored independently:

```zsh
docker compose exec postgres pg_dump -U "$GITEA_DB_USER" -Fc "$GITEA_DB_NAME" > tmp/gitea.dump
docker compose exec postgres pg_dump -U "$BACKEND_DB_USER" -Fc "$BACKEND_DB_NAME" > tmp/backend.dump
```

Back these up together with `gitea_data`, Redis persistence, and `.env`, and
test the restore.

Stored receipts are in your S3 bucket, not in a volume. With
`RECEIPT_DELETION=true` a deleted ledger's receipts are deleted for good about 7
days after it: restore Gitea within that time and they are still there. Set it
to `false` in a copy of the stack made to test a restore, because the copy holds
the same bucket key.

## Validation

```zsh
docker compose --env-file .env.example config --quiet
SSH_PROXY_HOST_KEY=placeholder docker compose --env-file .env.example \
  -f docker-compose.yml -f docker-compose.ssh.yml config --quiet
```

## Design references

- [PostgreSQL: managing databases and privileges](https://www.postgresql.org/docs/16/managing-databases.html)
- [PostgreSQL: `max_connections` and resource consumption](https://www.postgresql.org/docs/16/runtime-config-connection.html)
- [Gitea: installation with Docker](https://docs.gitea.com/next/installation/install-with-docker/)
- [`../docker/README.md`](../docker/README.md) for the shared topology, TLS,
  SSH overlay, and upgrade procedure.


## Application billing

Only the live application client `beancount-web-prod` is supported. Configure
`STRIPE_PRIVATE_KEY`, `STRIPE_PUBLIC_KEY` and `STRIPE_WEBHOOK_SECRET` through the
local secret environment when billing is needed. Retired `STRIPE_DEV_*` variables
and `?env=dev` do not enable test billing. Synthetic fixtures/isolated test runs
cover Stripe behavior without charging or redeeming live promotions. Deploy the
backend and dashboard together. A deployment without Stripe
credentials can run non-billing features but cannot verify paid subscriptions.
