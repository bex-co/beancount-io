#!/usr/bin/env python3
"""Guard the Docker targets' sign-in, CORS and Git wiring, ports, Redis's peers, migrations, price relay and image users.

`deploy/docker` and `deploy/docker-single-psql` are what a self-hoster follows
step by step, and two settings in them decide whether the mobile app, OAuth
MCP hosts and Git over HTTPS work at all (w0/m10). For each of them this checks:

  * backend-v2 is passed `OAUTH_JWKS_FROM_AUTH_SECRET` from `.env`, with no
    default, so an `.env` without the line keeps OAuth off as it always did;
  * `.env.example` sets `OAUTH_JWKS_FROM_AUTH_SECRET=true`, so a new install
    derives its OAuth signing key from `AUTH_SECRET` instead of answering 503;
  * `.env.example` leaves `OAUTH_JWKS` empty: a committed signing key would make
    every clone of this public repository a token issuer;
  * backend-v2's `GIT_PUBLIC_URL` is `https://<API_DOMAIN>/git`, its own Git
    proxy, because Gitea's address takes no Beancount.io credential;
  * backend-v2's `EXTRA_ALLOWED_ORIGINS` lists `https://<APP_DOMAIN>`. The
    dashboard's browser code calls `https://<API_DOMAIN>/api-gateway/` with the
    sign-in cookie. Current backend-v2 also trusts the `DASHBOARD_URL` origin
    by itself, but older images answer CORS only for beancount.io, localhost
    and `EXTRA_ALLOWED_ORIGINS`, and on them, without it, the browser refuses
    every API answer on a self-hosted domain;
  * backend-v2 is passed `AUTH_COOKIE_DOMAIN` from `.env`, with no default.
    Unset, the sign-in cookie names `.beancount.io`, which a browser drops on
    any other domain, so the dashboard on APP_DOMAIN cannot sign in however
    `.env` sets it (docker-single-psql went without it until w3/m2/005);
  * `.env.example` sets `AUTH_COOKIE_DOMAIN` to a parent domain of both its
    `APP_DOMAIN` and `API_DOMAIN`, under a domain reserved for examples
    (example.com, .net, .org). A new install starts from a copy of it, and a
    blank value there sends that install's sign-up back to the login page;
  * the Caddyfile's one route to Gitea is `reverse_proxy gitea:<port>`, alone in
    `handle /avatars/*` of the `{$GIT_DOMAIN}` site. Gitea builds avatar links
    from its ROOT_URL on that host, so the route stays; its pages, API and
    sign-in page are not published.

`deploy/docker-mac` signs OAuth with a development key, so only the Git check
applies there: its `GIT_PUBLIC_URL` is `${SERVER_URL}/git`, the published
backend port, not Gitea's (w0/057).

Every target, and the ledger on bex, sets `MANAGED_PRICE_GATED_HOST: ""`.
Unset, the ledger presents the caller's credential to beancount.io's
login-gated price pages (ADR 016 §7); a credential issued by a self-hosted
stack is valid only on that stack, so it must not be sent there. Compose takes
`KEY:` with no value from the shell, so only an explicit empty string counts.

Every target keeps the ledger, PostgreSQL, Redis and the app services on the
Compose network: in `docker` and `docker-single-psql` only Caddy publishes host
ports, and only its HTTP(S) edge (80/443); in `docker-mac` only the three
user-facing development services do, on `${BIND_HOST:-127.0.0.1}`, the
commented Git-over-SSH port included, and its `.env.example` sets
`BIND_HOST=127.0.0.1`. In `docker` and `docker-single-psql`, Redis, which
takes no password and holds sign-in state, joins only internal networks and
shares them with backend-v2, its one client, and no other service. Schema
migrations finish before
backend-v2 serves: in the production targets backend-v2 waits for the one-shot
`backend-migrate` service to complete, which waits for `postgres-init` when the
target has one; on bex (the root `bex.yaml`, checked in the default run) the
API's start command runs `scripts/migrate-deploy.js`, stopping on failure,
before `yarn start`.

In `docker` and `docker-single-psql` every service waits for the one-shot
`preflight` service, which runs the target's `preflight.sh` to stop the stack
while `.env` holds a `change-me` placeholder. It uses an image the stack
already runs, and mounts read-only, at the paths the script reads, every
volume a PostgreSQL service keeps its data in and Gitea's `/data` volume. Each
`.env.example` key holding `change-me` is passed to it and listed once, in
`PREFLIGHT_ENV_ONLY` (refused on every install) or `PREFLIGHT_PERSISTED`
(refused on a new install, a warning on one that has stored it); the four that
backend-v2 itself refuses in production are env-only.

The images every target builds (backend-v2, the ledger and the dashboard,
checked in the default run) run Node as the base image's unprivileged `node`
user: the last `USER` of each Dockerfile's final stage is `node`. A final stage
that runs `corepack enable` sets `COREPACK_HOME` outside `/root` first, so the
Yarn the build downloads is where `node` looks for it; otherwise the ledger
tries to download Yarn when it starts, and on the Docker targets it has no
route out, so it never becomes healthy.

    python3 scripts/check-docker-targets.py [target directory ...]

It reads the files as text (the standard library has no YAML parser) and
ignores comments, which is where these settings are explained.
"""

from __future__ import annotations

import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
PRODUCTION_TARGETS = [ROOT / "deploy" / "docker", ROOT / "deploy" / "docker-single-psql"]
LOCAL_TARGET = ROOT / "deploy" / "docker-mac"
DEFAULT_TARGETS = [*PRODUCTION_TARGETS, LOCAL_TARGET]
BLUEPRINT = ROOT / "bex.yaml"
# The images the targets build, each running Node as the base image's `node` user (uid 1000).
NODE_IMAGES = ["backend-cluster/backend-v2/Dockerfile", "backend-cluster/ledger/Dockerfile", "dashboard/Dockerfile"]
RUNTIME_USER = "node"
NO_BACKEND = "docker-compose.yml: no `environment:` found for the backend-v2 service"

# Caddy reaches Gitea only for its avatar images, on the host its ROOT_URL names.
GITEA_SITE = "{$GIT_DOMAIN}"
AVATAR_ROUTE = "handle /avatars/*"
GITEA_UPSTREAM = re.compile(r"^(?:https?://)?gitea(?::\d+)?$")

# The only services that may publish host ports. Anything else stays on the
# Compose network (`expose:`); a new publisher needs a documented operational
# reason in the target's README and an entry here.
EDGE_PUBLISHERS = {"caddy"}
EDGE_PORTS = {"80", "443"}
LOCAL_PUBLISHERS = {"dashboard", "backend-v2", "gitea"}
LOCAL_PORT = re.compile(r"^\$\{BIND_HOST:-127\.0\.0\.1\}:\d+:\d+$")
COMMENTED_PORT = re.compile(r"""^\s*#\s*-\s*["']?([^\s"']*\d+:\d+)["']?\s*$""")
MIGRATOR = "scripts/migrate-deploy.js"

# Redis takes no password and holds sessions and sign-in links, so only its one
# client may share a network with it.
REDIS = "redis"
REDIS_CLIENT = "backend-v2"

# The ledger's credential relay to the hosted price pages, off in every target.
GATED_HOST = "MANAGED_PRICE_GATED_HOST"
EMPTY_SCALARS = {'""', "''"}
BLUEPRINT_LEDGER = "beancount-ledger"

# The one-shot service every other service waits for, and what it must see.
PREFLIGHT = "preflight"
PREFLIGHT_SCRIPT = "preflight.sh"
PREFLIGHT_ENTRYPOINT = '["/bin/sh", "/preflight.sh"]'
PREFLIGHT_LISTS = ("PREFLIGHT_ENV_ONLY", "PREFLIGHT_PERSISTED")
# backend-v2 refuses these in production by itself (src/config/placeholder-secrets.ts),
# so the preflight refuses them on every install too.
BACKEND_REFUSES = ("AUTH_SECRET", "COOKIE_SECRETS", "ADMIN_TOKEN", "METRICS_API_TOKEN")
PLACEHOLDER = re.compile(r"change-me", re.IGNORECASE)
POSTGRES_DATA = "/var/lib/postgresql/data"
GITEA_DATA = "/data"

SERVICE = re.compile(r"^  ([A-Za-z0-9_.-]+):\s*$")
ENVIRONMENT = re.compile(r"^    environment:\s*$")
ENV_ENTRY = re.compile(r"^      ([A-Z0-9_]+):\s*(.*?)\s*$")
PASS_THROUGH = re.compile(r"^\$\{OAUTH_JWKS_FROM_AUTH_SECRET(:?-)?\}$")
GIT_PROXY = re.compile(r"^https://\$\{API_DOMAIN(:?[?-][^}]*)?\}/git$")
LOCAL_GIT_PROXY = re.compile(r"^\$\{SERVER_URL(:?-[^}]*)?\}/git$")
DASHBOARD_ORIGIN = re.compile(r"^https://\$\{APP_DOMAIN(:?[?-][^}]*)?\}$")
# From .env, blank or required, never a domain written into the Compose file.
COOKIE_DOMAIN = re.compile(r"^\$\{AUTH_COOKIE_DOMAIN(:?-|:?\?[^}]*)?\}$")
# Reserved for documentation (RFC 2606), so an example names nobody's real host.
EXAMPLE_DOMAINS = ("example.com", "example.net", "example.org")
TOP_LEVEL = re.compile(r"^([A-Za-z0-9_.-]+):")


def without_comment(line: str) -> str:
    return re.sub(r"(^|\s)#.*$", "", line).rstrip()


def service_environment(compose: str, name: str) -> dict[str, str]:
    """NAME's `environment:` mapping, each value as written, quotes included."""
    env: dict[str, str] = {}
    service: str | None = None
    in_environment = False
    for raw in compose.splitlines():
        line = without_comment(raw)
        if not line.strip():
            continue
        if match := SERVICE.match(line):
            service, in_environment = match.group(1), False
        elif service == name and ENVIRONMENT.match(line):
            in_environment = True
        elif service == name and in_environment:
            if entry := ENV_ENTRY.match(line):
                env[entry.group(1)] = entry.group(2)
            elif len(line) - len(line.lstrip()) <= 4:
                in_environment = False
    return env


def backend_environment(compose: str) -> dict[str, str]:
    """backend-v2's `environment:` mapping, as the text Compose interpolates."""
    return {key: value.strip("'\"") for key, value in service_environment(compose, "backend-v2").items()}


def relay_problems(written: str | None, where: str) -> list[str]:
    """The ledger's MANAGED_PRICE_GATED_HOST, as WRITTEN, must be an explicit empty string."""
    if written in EMPTY_SCALARS:
        return []
    return [
        f'{where}: the ledger must set {GATED_HOST}: "" so it never presents a user\'s credential from '
        "this stack to beancount.io's price pages, where it is not valid (ADR 016 section 7); "
        f"found: {written or 'unset'}"
    ]


def compose_relay_problems(compose: str) -> list[str]:
    return relay_problems(service_environment(compose, "ledger").get(GATED_HOST), "docker-compose.yml")


def blueprint_ledger_values(blueprint: str) -> dict[str, str]:
    """The bex ledger service's `envVars` with a literal `value:`, each as written."""
    values: dict[str, str] = {}
    inside = False
    key: str | None = None
    for raw in blueprint.splitlines():
        line = without_comment(raw)
        if not line.strip():
            continue
        if resource := re.match(r"^  - name:\s*(\S+)\s*$", line):
            inside, key = resource.group(1) == BLUEPRINT_LEDGER, None
        elif TOP_LEVEL.match(line):
            inside, key = False, None
        elif inside and (entry := re.match(r"^\s+- key:\s*(\S+)\s*$", line)):
            key = entry.group(1)
        elif inside and key and (value := re.match(r"^\s+value:\s*(.*?)\s*$", line)):
            values.setdefault(key, value.group(1))
    return values


def services(compose: str, under: str = "services") -> dict[str, list[str]]:
    """Each entry under the top-level UNDER (`services:` by default) with its comment-free body lines."""
    found: dict[str, list[str]] = {}
    section: str | None = None
    current: str | None = None
    for raw in compose.splitlines():
        line = without_comment(raw)
        if not line.strip():
            continue
        if top := TOP_LEVEL.match(line):
            section, current = top.group(1), None
        elif section == under and (match := SERVICE.match(line)):
            current = match.group(1)
            found[current] = []
        elif current is not None:
            found[current].append(line)
    return found


def service_key(body: list[str], key: str) -> list[str] | None:
    """A service-level KEY's inline value and nested lines, stripped; None when absent."""
    value: list[str] | None = None
    inside = False
    for line in body:
        if len(line) - len(line.lstrip()) == 4:
            name, _, inline = line.strip().partition(":")
            inside = name == key
            if inside:
                value = [inline.strip()] if inline.strip() else []
        elif inside and value is not None:
            value.append(line.strip())
    return value


def dependencies(body: list[str]) -> dict[str, str]:
    """A service's `depends_on`, each dependency with its condition (`service_started` by default)."""
    deps: dict[str, str] = {}
    current: str | None = None
    for line in service_key(body, "depends_on") or []:
        if line.startswith("- "):
            deps[line[2:].strip().strip("'\"")] = "service_started"
        elif line.endswith(":"):
            current = line[:-1].strip()
            deps[current] = "service_started"
        elif current is not None and line.startswith("condition:"):
            deps[current] = line.partition(":")[2].strip()
    return deps


def port_problems(compose: str, publishers: set[str], edge_only: bool) -> list[str]:
    """Only PUBLISHERS publish host ports; with EDGE_ONLY, only Caddy's HTTP(S) ports."""
    problems: list[str] = []
    section: str | None = None
    for raw in compose.splitlines():
        line = without_comment(raw)
        if top := TOP_LEVEL.match(line):
            section = top.group(1)
        elif line.strip() == "ports:" or line.strip().startswith("ports: "):
            if section != "services":
                problems.append(
                    f"docker-compose.yml: `ports:` under `{section}` publishes ports for every service that "
                    "merges it; publish per service so this check can see who listens on the host"
                )
    allowed = ", ".join(sorted(publishers))
    for name, body in services(compose).items():
        ports = service_key(body, "ports")
        if ports is None:
            continue
        if name not in publishers:
            problems.append(
                f"docker-compose.yml: {name} publishes host ports; only {allowed} may. Keep the ledger, "
                "PostgreSQL, Redis and app services on the Compose network (`expose:`), or document the "
                "operational need in the target's README and add the service to scripts/check-docker-targets.py"
            )
            continue
        if not edge_only:
            continue
        for entry in ports:
            entry = entry.removeprefix("- ").strip().strip("'\"")
            key, _, value = entry.partition(":")
            if key == "target":
                container = value.strip()
            elif re.fullmatch(r"[a-z_]+", key):
                continue  # another long-syntax field (published, protocol, mode)
            else:
                container = entry.rsplit(":", 1)[-1].split("/")[0]
            if container not in EDGE_PORTS:
                problems.append(
                    f"docker-compose.yml: {name} publishes container port {container}; the edge serves only "
                    "HTTP(S) on 80 and 443 (Git over SSH is the opt-in docker-compose.ssh.yml overlay)"
                )
    return problems


def scalar(body: list[str], key: str) -> str:
    """A service-level KEY's inline value, unquoted; empty when absent."""
    return " ".join(service_key(body, key) or []).strip("'\"")


def joined_networks(body: list[str]) -> set[str]:
    """The networks a service joins: its `networks:` list or mapping, else `default`; none with `network_mode`."""
    if scalar(body, "network_mode"):
        return set()
    joined: set[str] | None = None
    depth: int | None = None
    for line in body:
        indent = len(line) - len(line.lstrip())
        if indent == 4:
            if joined is not None:
                break
            key, _, inline = line.strip().partition(":")
            if key == "networks":
                joined = {name.strip().strip("'\"") for name in inline.strip().strip("[]").split(",") if name.strip()}
        elif joined is not None and indent == (depth := depth or indent):
            entry = line.strip()
            name = entry[2:] if entry.startswith("- ") else entry.partition(":")[0]
            joined.add(name.strip().strip("'\""))
    return {"default"} if joined is None else joined


def redis_network_problems(compose: str) -> list[str]:
    """Redis joins only internal networks, and backend-v2 is the one other service on them."""
    found = services(compose)
    body = found.get(REDIS)
    if body is None:
        return [f"docker-compose.yml: no `{REDIS}` service; backend-v2 keeps its sessions and sign-in links there"]
    if mode := scalar(body, "network_mode"):
        return [
            f"docker-compose.yml: {REDIS} must join Compose networks, not `network_mode: {mode}`, so that only "
            f"{REDIS_CLIENT} can reach it"
        ]
    joined = joined_networks(body)
    peers = sorted(
        name
        for name, other in found.items()
        if name != REDIS and (joined & joined_networks(other) or scalar(other, "network_mode") == f"service:{REDIS}")
    )
    problems: list[str] = []
    if others := [name for name in peers if name != REDIS_CLIENT]:
        problems.append(
            f"docker-compose.yml: {REDIS} shares a network with {', '.join(others)}; it takes no password and holds "
            f"sessions and sign-in links, so only {REDIS_CLIENT} may reach it. Put {REDIS} on an internal network "
            f"that only {REDIS_CLIENT} also joins (`cache`)"
        )
    if REDIS_CLIENT not in peers:
        problems.append(
            f"docker-compose.yml: {REDIS_CLIENT} shares no network with {REDIS}, so it cannot reach "
            f"`redis://{REDIS}:6379`; add {REDIS}'s network to {REDIS_CLIENT}"
        )
    declared = services(compose, "networks")
    for network in sorted(joined):
        if scalar(declared.get(network, []), "internal") != "true":
            problems.append(
                f"docker-compose.yml: {REDIS}'s network `{network}` must be declared under `networks:` with "
                "`internal: true`, so Redis has no route out of the stack"
            )
    return problems


def bind_problems(compose: str, env_example: str) -> list[str]:
    """docker-mac's ports, and the ones it offers in comments, listen on BIND_HOST, localhost by default."""
    entries = [
        entry.removeprefix("- ").strip().strip("'\"")
        for name, body in services(compose).items()
        if name in LOCAL_PUBLISHERS
        for entry in service_key(body, "ports") or []
    ]
    entries += [match.group(1) for line in compose.splitlines() if (match := COMMENTED_PORT.match(line))]
    problems = [
        "docker-compose.yml: every published port must be `${BIND_HOST:-127.0.0.1}:<host>:<container>`, so the "
        f"development stack stays on this machine unless .env says otherwise: {entry}"
        for entry in entries
        if not LOCAL_PORT.match(entry)
    ]
    bind_host = env_example_values(env_example).get("BIND_HOST")
    if bind_host != "127.0.0.1":
        problems.append(f".env.example: must set BIND_HOST=127.0.0.1; a new install copies it: {bind_host or 'unset'}")
    return problems


def migration_problems(compose: str) -> list[str]:
    """backend-v2 starts only after `backend-migrate` applied the schema, which waits for `postgres-init`."""
    found = services(compose)
    migrate = found.get("backend-migrate")
    if migrate is None:
        return [
            "docker-compose.yml: no `backend-migrate` service; a one-shot service running "
            f"`node {MIGRATOR}` must apply the schema before backend-v2 starts"
        ]
    problems: list[str] = []
    if MIGRATOR not in " ".join(service_key(migrate, "command") or []):
        problems.append(f"docker-compose.yml: backend-migrate must run `node {MIGRATOR}`")
    waits = [("backend-v2", "backend-migrate")]
    if "postgres-init" in found:
        waits += [("backend-migrate", "postgres-init"), ("gitea", "postgres-init")]
    for service, dependency in waits:
        condition = dependencies(found.get(service, [])).get(dependency)
        if condition != "service_completed_successfully":
            problems.append(
                f"docker-compose.yml: {service} must wait for {dependency} with "
                f"`depends_on: {dependency}: condition: service_completed_successfully` "
                f"(found: {condition or 'no dependency'}), or it starts before its schema, roles or databases exist"
            )
    return problems


def mounts(body: list[str]) -> list[tuple[str, str, str]]:
    """A service's short-syntax `volumes:` entries, each as (source, target, options)."""
    found: list[tuple[str, str, str]] = []
    for line in service_key(body, "volumes") or []:
        source, _, rest = line.removeprefix("- ").strip().strip("'\"").partition(":")
        target, _, options = rest.partition(":")
        found.append((source, target, options))
    return found


def preflight_problems(compose: str, env_example: str) -> list[str]:
    """Every service waits for `preflight`, which sees each placeholder and, read-only, each data volume."""
    found = services(compose)
    body = found.get(PREFLIGHT)
    if body is None:
        return [
            f"docker-compose.yml: no `{PREFLIGHT}` service; a one-shot service running {PREFLIGHT_SCRIPT} must stop "
            "the stack while .env holds a change-me placeholder from .env.example"
        ]
    others = {name: service for name, service in found.items() if name != PREFLIGHT}
    problems: list[str] = []
    for name, service in others.items():
        condition = dependencies(service).get(PREFLIGHT)
        if condition != "service_completed_successfully":
            problems.append(
                f"docker-compose.yml: {name} must wait for {PREFLIGHT} with `depends_on: {PREFLIGHT}: condition: "
                f"service_completed_successfully` (found: {condition or 'no dependency'}), or it can start on a "
                "change-me placeholder"
            )

    image = " ".join(service_key(body, "image") or [])
    if not image or image not in {" ".join(service_key(other, "image") or []) for other in others.values()}:
        problems.append(
            f"docker-compose.yml: {PREFLIGHT} must use an image another service of the stack already runs, so it "
            f"adds nothing to pull; found: {image or 'none'}"
        )
    entrypoint = " ".join(service_key(body, "entrypoint") or [])
    own = mounts(body)
    if entrypoint != PREFLIGHT_ENTRYPOINT or (f"./{PREFLIGHT_SCRIPT}", f"/{PREFLIGHT_SCRIPT}") not in {
        (source, target) for source, target, _ in own
    }:
        problems.append(
            f"docker-compose.yml: {PREFLIGHT} must mount ./{PREFLIGHT_SCRIPT} at /{PREFLIGHT_SCRIPT} and run "
            f"`entrypoint: {PREFLIGHT_ENTRYPOINT}`; found: {entrypoint or 'no entrypoint'}"
        )
    for source, target, options in own:
        if "ro" not in options.split(","):
            problems.append(
                f"docker-compose.yml: {PREFLIGHT} mounts {source} at {target} writable; it only reads, so add `:ro`"
            )

    # The volumes that tell a new install from an existing one, at the paths preflight.sh reads.
    seen = {(source, target) for source, target, _ in own}
    for name, service in others.items():
        for source, target, _ in mounts(service):
            if target == POSTGRES_DATA:
                ok = any(s == source and re.fullmatch(r"/preflight/postgres/[A-Za-z0-9_.-]+", t) for s, t in seen)
                where = "/preflight/postgres/<name>"
            elif name == "gitea" and target == GITEA_DATA:
                ok, where = (source, "/preflight/gitea") in seen, "/preflight/gitea"
            else:
                continue
            if not ok:
                problems.append(
                    f"docker-compose.yml: {PREFLIGHT} must mount {name}'s {target} volume `{source}` read-only at "
                    f"{where}; without it a stack that has stored its passwords looks like a new install"
                )

    env = service_environment(compose, PREFLIGHT)
    env_only, persisted = (env.get(key, "").strip("'\"").split() for key in PREFLIGHT_LISTS)
    listed = env_only + persisted
    for key, value in env_example_values(env_example).items():
        if PLACEHOLDER.search(value) and listed.count(key) != 1:
            problems.append(
                f".env.example: {key} holds a change-me placeholder, so {PREFLIGHT} must list it exactly once, in "
                f"PREFLIGHT_ENV_ONLY or PREFLIGHT_PERSISTED (found {listed.count(key)} times)"
            )
    for key in listed:
        if not re.fullmatch(rf"\$\{{{key}(:?[?-][^}}]*)?\}}", env.get(key, "")):
            problems.append(
                f"docker-compose.yml: {PREFLIGHT} lists {key} but is not passed it from .env "
                f"(`{key}: ${{{key}:-}}`); found: {env.get(key) or 'unset'}"
            )
    for key in BACKEND_REFUSES:
        if key not in env_only:
            problems.append(
                f"docker-compose.yml: {PREFLIGHT}'s PREFLIGHT_ENV_ONLY must list {key}: backend-v2 refuses its "
                "placeholder in production on every install, so the preflight must not only warn"
            )
    return problems


def blueprint_problems(blueprint: str) -> list[str]:
    """bex: the API migrates in its start command, stopping on failure, before it serves; the ledger relays no credential."""
    problems = relay_problems(blueprint_ledger_values(blueprint).get(GATED_HOST), "bex.yaml")
    lines = [without_comment(raw) for raw in blueprint.splitlines()]
    commands = [line.partition("dockerCommand:")[2] for line in lines if "dockerCommand:" in line]
    migrating = [command for command in commands if MIGRATOR in command]
    if not migrating:
        return problems + [
            f"bex.yaml: no dockerCommand runs `node {MIGRATOR}`; the API applies its schema in its start "
            "command, because bex's pre-deploy job cannot reach the database"
        ]
    for command in migrating:
        before, _, after = command.partition(MIGRATOR)
        if "yarn start" not in after:
            problems.append(f"bex.yaml: the API's dockerCommand must `exec yarn start` after `node {MIGRATOR}`")
        if "set -e" not in before and not re.match(r"\s*&&", after):
            problems.append(
                f"bex.yaml: a failed `node {MIGRATOR}` must stop the container (`set -e` first, or `&&` "
                "before the start), not serve against an unmigrated schema"
            )
    return problems


def dockerfile_instructions(dockerfile: str) -> list[tuple[str, str]]:
    """Each instruction as (KEYWORD, arguments), continuation lines joined and comments dropped."""
    found: list[tuple[str, str]] = []
    pending = ""
    for raw in dockerfile.splitlines():
        line = raw.strip()
        if line.startswith("#"):
            continue
        pending = f"{pending} {line}".strip()
        if pending.endswith("\\"):
            pending = pending[:-1]
            continue
        if pending:
            keyword, _, arguments = pending.partition(" ")
            found.append((keyword.upper(), arguments.strip()))
        pending = ""
    return found


def env_pairs(arguments: str) -> dict[str, str]:
    """An `ENV` instruction's variables: `KEY=value ...`, or the legacy `KEY value`."""
    words = arguments.split()
    if words and "=" not in words[0]:
        return {words[0]: " ".join(words[1:]).strip("'\"")}
    return {key: value.strip("'\"") for key, _, value in (word.partition("=") for word in words)}


def dockerfile_problems(dockerfile: str, name: str) -> list[str]:
    """The final stage runs as `node`, and sets COREPACK_HOME outside /root before it enables corepack."""
    stage: list[tuple[str, str]] = []
    for keyword, arguments in dockerfile_instructions(dockerfile):
        stage = [] if keyword == "FROM" else [*stage, (keyword, arguments)]
    user = next((arguments.split(":")[0] for keyword, arguments in reversed(stage) if keyword == "USER"), "root")
    problems: list[str] = []
    if user != RUNTIME_USER:
        problems.append(
            f"{name}: the final stage runs as {user}; add `USER {RUNTIME_USER}` after "
            "its last step that needs root, so the service runs as the base image's unprivileged user (uid 1000), "
            "and `chown node:node` only what it writes"
        )
    corepack_home: str | None = None
    for keyword, arguments in stage:
        if keyword == "ENV":
            corepack_home = env_pairs(arguments).get("COREPACK_HOME", corepack_home)
        elif keyword == "RUN" and "corepack enable" in arguments:
            if not corepack_home or corepack_home == "/root" or corepack_home.startswith("/root/"):
                problems.append(
                    f"{name}: set `ENV COREPACK_HOME` to a path outside /root before `corepack enable` "
                    f"(found: {corepack_home or 'unset'}); otherwise the Yarn the build downloads is in root's "
                    f"home, `{RUNTIME_USER}` downloads it again at start, and a service with no route out never "
                    "starts"
                )
            break
    return problems


def node_image_problems() -> list[str]:
    return [problem for name in NODE_IMAGES for problem in dockerfile_problems((ROOT / name).read_text(), name)]


def caddy_lines(caddyfile: str) -> list[tuple[tuple[str, ...], list[str], bool]]:
    """Each comment-free Caddyfile line: the headers of the blocks around it, its tokens, and whether it opens a block.

    A Caddyfile opens a block with `{` at the end of a line and closes it with
    `}` on a line of its own, so reading line by line is exact.
    """
    found: list[tuple[tuple[str, ...], list[str], bool]] = []
    blocks: list[str] = []
    for raw in caddyfile.splitlines():
        line = without_comment(raw).strip()
        if not line:
            continue
        if line == "}":
            if blocks:
                blocks.pop()
            continue
        opens = line.endswith("{")
        tokens = line.removesuffix("{").split()
        found.append((tuple(blocks), tokens, opens))
        if opens:
            blocks.append(" ".join(tokens))
    return found


def gitea_route_problems(caddyfile: str) -> list[str]:
    """Caddy's only route to Gitea is `reverse_proxy gitea:<port>`, alone in `handle /avatars/*` on GIT_DOMAIN."""
    avatar_block = (GITEA_SITE, AVATAR_ROUTE)
    only = f"`reverse_proxy gitea:3000` alone in `{AVATAR_ROUTE}` of the `{GITEA_SITE}` site"
    problems: list[str] = []
    routed = False
    for blocks, tokens, opens in caddy_lines(caddyfile):
        line = " ".join(tokens) + (" {" if opens else "")
        to_gitea = any(GITEA_UPSTREAM.match(token) for token in tokens)
        if blocks == avatar_block and to_gitea and tokens[0] == "reverse_proxy" and len(tokens) == 2 and not opens:
            routed = True
        elif to_gitea:
            where = " > ".join(blocks) or "the top level"
            problems.append(
                f"Caddyfile: `{line}` under `{where}` routes to Gitea; its only route is {only}, so Gitea's "
                "pages, API and sign-in page stay off the internet"
            )
        elif blocks[:2] == avatar_block:
            problems.append(
                f"Caddyfile: `{line}` in `{AVATAR_ROUTE}` of the `{GITEA_SITE}` site can send other paths to "
                f"Gitea; keep {only}"
            )
    if not routed:
        problems.append(
            f"Caddyfile: no {only}; Gitea's avatar links name that host, so the profile pictures in the "
            "dashboard and the app would not load"
        )
    return problems


def env_example_values(text: str) -> dict[str, str]:
    """The uncommented `KEY=value` lines of an `.env` file."""
    values: dict[str, str] = {}
    for raw in text.splitlines():
        if match := re.match(r"^([A-Z0-9_]+)=(.*)$", raw.strip()):
            values[match.group(1)] = match.group(2).strip()
    return values


def git_problems(env: dict[str, str], pattern: re.Pattern[str], wanted: str) -> list[str]:
    git_url = env.get("GIT_PUBLIC_URL")
    if git_url is not None and pattern.match(git_url):
        return []
    return [
        f"docker-compose.yml: backend-v2's GIT_PUBLIC_URL must be `{wanted}`, its own Git proxy; "
        f"without it ledgers name Gitea's address, which takes no token or password: {git_url or 'unset'}"
    ]


def cors_problems(env: dict[str, str]) -> list[str]:
    """backend-v2 must let the dashboard's origin, https://<APP_DOMAIN>, read API answers sent with the cookie."""
    extra = env.get("EXTRA_ALLOWED_ORIGINS")
    if extra is not None and any(DASHBOARD_ORIGIN.match(entry.strip()) for entry in extra.split(",")):
        return []
    return [
        "docker-compose.yml: backend-v2's EXTRA_ALLOWED_ORIGINS must list `https://${APP_DOMAIN}`; the "
        "dashboard's browser code calls API_DOMAIN with the sign-in cookie, and a backend-v2 image older than "
        "the one that also trusts DASHBOARD_URL's origin answers only the origins listed here, so without it the "
        f"browser refuses every answer on a domain outside beancount.io: {extra or 'unset'}"
    ]


def cookie_domain_problems(env: dict[str, str]) -> list[str]:
    """backend-v2 must take the sign-in cookie's Domain from .env; unset, it names .beancount.io."""
    domain = env.get("AUTH_COOKIE_DOMAIN")
    if domain is not None and COOKIE_DOMAIN.match(domain):
        return []
    return [
        "docker-compose.yml: backend-v2 must be passed AUTH_COOKIE_DOMAIN from .env with no default "
        "(`${AUTH_COOKIE_DOMAIN:-}`); without it the sign-in cookie names .beancount.io, the browser drops it, "
        f"and the dashboard on APP_DOMAIN cannot sign in whatever .env sets: {domain or 'unset'}"
    ]


def within(host: str, domain: str) -> bool:
    return host == domain or host.endswith(f".{domain}")


def cookie_domain_example_problems(values: dict[str, str]) -> list[str]:
    """.env.example's AUTH_COOKIE_DOMAIN must be a placeholder parent domain of its APP_DOMAIN and API_DOMAIN."""
    written = values.get("AUTH_COOKIE_DOMAIN")
    domain, app, api = (
        without_comment(values.get(key, "")).strip("'\"").lower()
        for key in ("AUTH_COOKIE_DOMAIN", "APP_DOMAIN", "API_DOMAIN")
    )
    parent = domain.removeprefix(".")
    if (
        parent
        and within(app, parent)
        and within(api, parent)
        and any(within(parent, example) for example in EXAMPLE_DOMAINS)
    ):
        return []
    found = "unset" if written is None else (written or "empty")
    return [
        f".env.example: must set AUTH_COOKIE_DOMAIN to a parent domain of both APP_DOMAIN ({app or 'unset'}) and "
        f"API_DOMAIN ({api or 'unset'}) under {', '.join(EXAMPLE_DOMAINS)}; a new install copies the file, and "
        "left blank the sign-in cookie names .beancount.io, the browser drops it, and sign-up ends on the login "
        f"page: {found}"
    ]


def check_local(compose: str, env_example: str) -> list[str]:
    """docker-mac: the Git address, its three development ports on localhost, and the ledger's price relay."""
    env = backend_environment(compose)
    if not env:
        return [NO_BACKEND]
    return (
        git_problems(env, LOCAL_GIT_PROXY, "${SERVER_URL}/git")
        + port_problems(compose, LOCAL_PUBLISHERS, False)
        + bind_problems(compose, env_example)
        + compose_relay_problems(compose)
    )


def check(compose: str, env_example: str) -> list[str]:
    problems: list[str] = []
    env = backend_environment(compose)
    if not env:
        return [NO_BACKEND]
    values = env_example_values(env_example)

    flag = env.get("OAUTH_JWKS_FROM_AUTH_SECRET")
    if flag is None:
        problems.append(
            "docker-compose.yml: backend-v2 is not passed OAUTH_JWKS_FROM_AUTH_SECRET, so OAuth "
            "(the mobile app, MCP hosts) answers 503 unless the operator makes a signing key by hand"
        )
    elif not PASS_THROUGH.match(flag):
        problems.append(
            "docker-compose.yml: backend-v2's OAUTH_JWKS_FROM_AUTH_SECRET must come from .env with no "
            f"default (`${{OAUTH_JWKS_FROM_AUTH_SECRET:-}}`), so an .env without it keeps OAuth off: {flag}"
        )

    problems += git_problems(env, GIT_PROXY, "https://${API_DOMAIN}/git")
    problems += cors_problems(env)
    problems += cookie_domain_problems(env)
    problems += cookie_domain_example_problems(values)
    problems += port_problems(compose, EDGE_PUBLISHERS, True)
    problems += redis_network_problems(compose)
    problems += migration_problems(compose)
    problems += compose_relay_problems(compose)
    problems += preflight_problems(compose, env_example)

    if values.get("OAUTH_JWKS_FROM_AUTH_SECRET") != "true":
        problems.append(
            ".env.example: must set OAUTH_JWKS_FROM_AUTH_SECRET=true, so a new install derives its "
            "OAuth signing key from AUTH_SECRET"
        )
    if values.get("OAUTH_JWKS", ""):
        problems.append(
            ".env.example: OAUTH_JWKS must stay empty; a committed signing key lets anyone with this "
            "repository issue tokens for every stack that keeps it"
        )
    return problems


def main(argv: list[str]) -> int:
    targets = [pathlib.Path(arg) for arg in argv[1:]] or DEFAULT_TARGETS
    failed = False
    if not argv[1:]:
        if problems := blueprint_problems(BLUEPRINT.read_text()):
            failed = True
            print(f"{BLUEPRINT.name}: {len(problems)} problem(s)", file=sys.stderr)
            for problem in problems:
                print(f"  {problem}", file=sys.stderr)
        else:
            print(f"OK: {BLUEPRINT.name} migrates before the API serves and keeps the ledger's price relay off")
        if problems := node_image_problems():
            failed = True
            print(f"Dockerfiles: {len(problems)} problem(s)", file=sys.stderr)
            for problem in problems:
                print(f"  {problem}", file=sys.stderr)
        else:
            print(f"OK: the backend-v2, ledger and dashboard images run as `{RUNTIME_USER}`")
    for target in targets:
        compose = (target / "docker-compose.yml").read_text()
        env_example = (target / ".env.example").read_text()
        local = target.name == LOCAL_TARGET.name
        if local:
            problems = check_local(compose, env_example)
        else:
            problems = check(compose, env_example)
            problems += gitea_route_problems((target / "Caddyfile").read_text())
            if not (target / PREFLIGHT_SCRIPT).is_file():
                problems.append(f"{PREFLIGHT_SCRIPT}: missing; the {PREFLIGHT} service mounts and runs it")
        if problems:
            failed = True
            print(f"{target}: {len(problems)} problem(s)", file=sys.stderr)
            for problem in problems:
                print(f"  {problem}", file=sys.stderr)
        elif local:
            print(
                f"OK: {target.name} serves Git through its proxy, publishes only its development ports, on "
                "localhost by default, and keeps the ledger's price relay off"
            )
        else:
            print(
                f"OK: {target.name} derives its OAuth key from AUTH_SECRET, lets the dashboard call the API, "
                "takes the sign-in cookie's domain from .env and gives an example one, serves Git through its "
                "proxy, publishes only Caddy's edge, keeps Redis on a network only backend-v2 shares, routes only "
                "Gitea's avatars, migrates before backend-v2 starts, "
                "keeps the ledger's price relay off, and starts nothing before its placeholder preflight"
            )
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
