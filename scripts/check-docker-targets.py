#!/usr/bin/env python3
"""Guard the Docker targets' sign-in and Git wiring, published ports, migration order and price relay.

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
user-facing development services do. Schema migrations finish before
backend-v2 serves: in the production targets backend-v2 waits for the one-shot
`backend-migrate` service to complete, which waits for `postgres-init` when the
target has one; on bex (the root `bex.yaml`, checked in the default run) the
API's start command runs `scripts/migrate-deploy.js`, stopping on failure,
before `yarn start`.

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
MIGRATOR = "scripts/migrate-deploy.js"

# The ledger's credential relay to the hosted price pages, off in every target.
GATED_HOST = "MANAGED_PRICE_GATED_HOST"
EMPTY_SCALARS = {'""', "''"}
BLUEPRINT_LEDGER = "beancount-ledger"

SERVICE = re.compile(r"^  ([A-Za-z0-9_.-]+):\s*$")
ENVIRONMENT = re.compile(r"^    environment:\s*$")
ENV_ENTRY = re.compile(r"^      ([A-Z0-9_]+):\s*(.*?)\s*$")
PASS_THROUGH = re.compile(r"^\$\{OAUTH_JWKS_FROM_AUTH_SECRET(:?-)?\}$")
GIT_PROXY = re.compile(r"^https://\$\{API_DOMAIN(:?[?-][^}]*)?\}/git$")
LOCAL_GIT_PROXY = re.compile(r"^\$\{SERVER_URL(:?-[^}]*)?\}/git$")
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


def services(compose: str) -> dict[str, list[str]]:
    """Each service under `services:` with its comment-free body lines."""
    found: dict[str, list[str]] = {}
    section: str | None = None
    current: str | None = None
    for raw in compose.splitlines():
        line = without_comment(raw)
        if not line.strip():
            continue
        if top := TOP_LEVEL.match(line):
            section, current = top.group(1), None
        elif section == "services" and (match := SERVICE.match(line)):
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


def check_local(compose: str) -> list[str]:
    """docker-mac: the Git address, its three published development ports, and the ledger's price relay."""
    env = backend_environment(compose)
    if not env:
        return [NO_BACKEND]
    return (
        git_problems(env, LOCAL_GIT_PROXY, "${SERVER_URL}/git")
        + port_problems(compose, LOCAL_PUBLISHERS, False)
        + compose_relay_problems(compose)
    )


def check(compose: str, env_example: str) -> list[str]:
    problems: list[str] = []
    env = backend_environment(compose)
    if not env:
        return [NO_BACKEND]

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
    problems += port_problems(compose, EDGE_PUBLISHERS, True)
    problems += migration_problems(compose)
    problems += compose_relay_problems(compose)

    values = env_example_values(env_example)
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
    for target in targets:
        compose = (target / "docker-compose.yml").read_text()
        local = target.name == LOCAL_TARGET.name
        if local:
            problems = check_local(compose)
        else:
            problems = check(compose, (target / ".env.example").read_text())
            problems += gitea_route_problems((target / "Caddyfile").read_text())
        if problems:
            failed = True
            print(f"{target}: {len(problems)} problem(s)", file=sys.stderr)
            for problem in problems:
                print(f"  {problem}", file=sys.stderr)
        elif local:
            print(
                f"OK: {target.name} serves Git through its proxy, publishes only its development ports, and keeps "
                "the ledger's price relay off"
            )
        else:
            print(
                f"OK: {target.name} derives its OAuth key from AUTH_SECRET, serves Git through its proxy, "
                "publishes only Caddy's edge, routes only Gitea's avatars, migrates before backend-v2 starts, "
                "and keeps the ledger's price relay off"
            )
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
