#!/usr/bin/env python3
"""Refuse a bea release that calls a route the hosted API does not serve yet.

    python3 scripts/check_served_routes.py [--api-url URL] [--list]

A bea built against a backend-v2 change that is not deployed yet fails for
everyone who upgrades: a login that polls a route the server lacks exits 3 on
every machine. The release workflow runs this before it builds anything.

The routes are read from the CLI, not kept by hand: every operation module of
the generated REST client that bea's own code imports, at the method and path
that module sends, plus the few requests bea spells itself (`HAND_SPELLED`).
Each is asked with an `OPTIONS` request, which carries no credential and runs
no handler: the router answers it with the methods the path serves (`Allow`).

- The `Allow` list names the method: served.
- It does not (the path matched another route), or 404/405: missing.
- Anything else, or no answer: unconfirmed, which fails the release too.

Stdlib only: the release runs it before installing the project.
"""

from __future__ import annotations

import argparse
import ast
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

CLI_DIR = Path(__file__).resolve().parent.parent
#: The generated client's operation modules live under this package, one per tag.
CLIENT_PACKAGE = "cli.api.rest_client.api"
#: Where the managed service's API is spelled for bea itself.
SERVERS_MODULE = Path("src", "cli", "servers.py")

#: Requests bea sends outside the generated client, as (method, path): one line each.
HAND_SPELLED = (
    ("GET", "/api-gateway/v1/openapi.json"),  # cli.api.client.SERVED_SPEC_PATH, read before --dry-run
    ("POST", "/api-gateway/ai/openai/chat/completions"),  # bea ask's model proxy (cli.commands.ask)
)

SERVED, MISSING, UNCONFIRMED = "served", "missing", "unconfirmed"
TIMEOUT_SECONDS = 20


@dataclass(frozen=True, order=True)
class Route:
    path: str  # as the client spells it, parameters as `{name}`
    method: str

    def probe_path(self) -> str:
        """The path with each parameter filled: OPTIONS matches routes, so any value does."""
        return re.sub(r"\{[^}/]*\}", "probe", self.path)

    def __str__(self) -> str:
        return f"{self.method} {self.path}"


@dataclass(frozen=True)
class Answer:
    status: int | None  # None: no HTTP answer at all
    allow: frozenset[str] | None = None  # None: no Allow header
    error: str = ""

    def __str__(self) -> str:
        if self.status is None:
            return f"OPTIONS: no answer ({self.error})"
        allow = "" if self.allow is None else f", Allow: {', '.join(sorted(self.allow)) or '(empty)'}"
        return f"OPTIONS: HTTP {self.status}{allow}"


def default_api_url(cli_dir: Path = CLI_DIR) -> str:
    """The API bea talks to when `BEA_API_URL` is unset, as `cli.servers` spells it."""
    tree = ast.parse((cli_dir / SERVERS_MODULE).read_text(encoding="utf-8"))
    for node in tree.body:
        if (
            isinstance(node, ast.Assign)
            and any(isinstance(target, ast.Name) and target.id == "DEFAULT_API_URL" for target in node.targets)
            and isinstance(node.value, ast.Constant)
            and isinstance(node.value.value, str)
        ):
            return node.value.value
    raise ValueError(f"{SERVERS_MODULE} no longer assigns DEFAULT_API_URL a string")


def imported_operations(source: Path) -> set[tuple[str, str]]:
    """(tag, module) of every generated operation imported outside the generated client."""
    client = source / "api" / "rest_client"
    found: set[tuple[str, str]] = set()
    for file in sorted(source.rglob("*.py")):
        if client in file.parents:
            continue
        for node in ast.walk(ast.parse(file.read_text(encoding="utf-8"), filename=str(file))):
            if isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                names = [alias.name for alias in node.names]
                found |= _operations(node.module, names, file, node.lineno)
            elif isinstance(node, ast.Import):
                for alias in node.names:
                    found |= _operations(alias.name, [], file, node.lineno)
    return found


def _operations(module: str, names: list[str], file: Path, line: int) -> set[tuple[str, str]]:
    if module != CLIENT_PACKAGE and not module.startswith(f"{CLIENT_PACKAGE}."):
        return set()
    parts = module.removeprefix(CLIENT_PACKAGE).strip(".").split(".") if module != CLIENT_PACKAGE else []
    if len(parts) >= 2:  # from cli.api.rest_client.api.<tag>.<operation> import ...
        return {(parts[0], parts[1])}
    if len(parts) == 1 and names and "*" not in names:  # from cli.api.rest_client.api.<tag> import <operation>
        return {(parts[0], name) for name in names}
    raise ValueError(
        f"{file}:{line}: cannot tell which operations this imports; import each operation module by name "
        f"(from {CLIENT_PACKAGE}.<tag> import <operation>) so the release can check its route"
    )


def operation_route(module_file: Path) -> Route:
    """The method and path a generated operation module sends (its `_get_kwargs`)."""
    tree = ast.parse(module_file.read_text(encoding="utf-8"), filename=str(module_file))
    for node in ast.walk(tree):
        if not isinstance(node, ast.Dict):
            continue
        entries = {
            key.value: value
            for key, value in zip(node.keys, node.values, strict=True)
            if isinstance(key, ast.Constant) and isinstance(key.value, str)
        }
        method, url = entries.get("method"), entries.get("url")
        if method is None or url is None:
            continue
        # A plain path, or `"/a/{x}".format(x=...)` for one with parameters.
        if isinstance(url, ast.Call) and isinstance(url.func, ast.Attribute) and url.func.attr == "format":
            url = url.func.value
        if (
            isinstance(method, ast.Constant)
            and isinstance(method.value, str)
            and isinstance(url, ast.Constant)
            and isinstance(url.value, str)
        ):
            return Route(path=url.value, method=method.value.upper())
    raise ValueError(f"{module_file}: no literal request method and url found")


def required_routes(cli_dir: Path = CLI_DIR) -> list[Route]:
    """Every route this bea sends a request to."""
    source = cli_dir / "src" / "cli"
    client = source / "api" / "rest_client" / "api"
    routes = {Route(path=path, method=method) for method, path in HAND_SPELLED}
    for tag, module in imported_operations(source):
        module_file = client / tag / f"{module}.py"
        if not module_file.is_file():
            raise ValueError(f"{module_file} does not exist, but bea imports {CLIENT_PACKAGE}.{tag}.{module}")
        routes.add(operation_route(module_file))
    return sorted(routes)


def ask_options(url: str, urlopen: Callable[..., Any] = urllib.request.urlopen) -> Answer:
    """Ask the server which methods `url` serves, with no credential and no body."""
    # No Origin or Access-Control-Request-Method header: with them this is a
    # CORS preflight, which the CORS layer answers for every path, route or not.
    request = urllib.request.Request(url, method="OPTIONS", headers={"User-Agent": "bea-release-check"})
    try:
        with urlopen(request, timeout=TIMEOUT_SECONDS) as response:
            return Answer(response.status, _allow(response.headers.get("Allow")))
    except urllib.error.HTTPError as error:
        return Answer(error.code, _allow(error.headers.get("Allow") if error.headers else None))
    except OSError as error:  # URLError, a timeout, a reset connection
        return Answer(None, error=str(getattr(error, "reason", None) or error))


def _allow(header: str | None) -> frozenset[str] | None:
    if header is None:
        return None
    return frozenset(method.strip().upper() for method in header.split(",") if method.strip())


def classify(route: Route, answer: Answer) -> str:
    if answer.status in (404, 405):
        return MISSING
    if answer.status is not None and 200 <= answer.status < 300 and answer.allow is not None:
        return SERVED if route.method in answer.allow else MISSING
    return UNCONFIRMED


def check(
    routes: Iterable[Route],
    api_url: str,
    *,
    production: str,
    ask: Callable[[str], Answer] = ask_options,
) -> list[str]:
    """Ask `api_url` about each route; return one failure message per route it does not serve."""
    base = api_url.rstrip("/")
    where = f"production ({base})" if base == production.rstrip("/") else base
    failures = []
    for route in routes:
        answer = ask(base + route.probe_path())
        verdict = classify(route, answer)
        print(f"{verdict:<11} {route}  ({answer})")
        if verdict == MISSING:
            failures.append(f"{where} does not serve {route} yet ({answer}): deploy backend-v2 before releasing bea")
        elif verdict == UNCONFIRMED:
            failures.append(
                f"could not confirm that {where} serves {route} ({answer}): a release needs the server to list "
                "the route's method in its OPTIONS answer; rerun once it does"
            )
    return failures


def main(argv: list[str] | None = None, *, ask: Callable[[str], Answer] = ask_options) -> int:
    production = default_api_url()
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--api-url", default=production, help=f"server to check (default: {production})")
    parser.add_argument("--list", action="store_true", help="print the routes bea calls and ask nothing")
    args = parser.parse_args(argv)
    parts = urllib.parse.urlsplit(args.api_url)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        parser.error(f"--api-url must be an http(s) address, not {args.api_url!r}")

    routes = required_routes()
    if args.list:
        for route in routes:
            print(route)
        return 0
    failures = check(routes, args.api_url, production=production, ask=ask)
    sys.stdout.flush()  # the table first, then what it means
    prefix = "::error::" if os.environ.get("GITHUB_ACTIONS") == "true" else "error: "
    for failure in failures:
        print(f"{prefix}{failure}", file=sys.stderr)
    if failures:
        return 1
    print(f"{args.api_url.rstrip('/')} serves all {len(routes)} routes this bea calls")
    return 0


if __name__ == "__main__":
    sys.exit(main())
