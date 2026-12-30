#!/usr/bin/env python3
"""Tests for check-docker-targets.py: the real Docker targets pass, and each
setting that keeps sign-in, the dashboard's API calls and Git working fails on
its own when it is removed or changed, in either production target and, for
Git, in docker-mac; so does a
host port published by a service that must stay internal, a docker-mac port
that listens beyond localhost by default, a production Redis that shares a
network with anything but backend-v2 or has a route out, a backend-v2 that
can start before its migrations (Compose or bex.yaml) have run, a Caddyfile
that routes anything but Gitea's avatar images to Gitea, a ledger, in any
target or on bex, that does not set `MANAGED_PRICE_GATED_HOST` to "", and a
service that can start before the placeholder preflight, or a preflight that
misses a placeholder or a data volume. So does a backend-v2, ledger or
dashboard image whose final stage runs as anyone but `node`, or that enables
corepack with its Yarn left in root's home.

It also runs each production target's `preflight.sh` with that target's
variables against fake data volumes (every `sh`, `dash` and `bash` on PATH),
and docker-mac's post-start script with Docker stubbed out.

    python3 scripts/test_check_docker_targets.py
"""

from __future__ import annotations

import importlib.util
import os
import pathlib
import re
import shutil
import subprocess
import tempfile
import unittest
import unittest.mock

HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("check_docker_targets", HERE / "check-docker-targets.py")
assert spec and spec.loader
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)

TARGETS = guard.PRODUCTION_TARGETS
LOCAL = guard.LOCAL_TARGET
PASS_LINE = "      OAUTH_JWKS_FROM_AUTH_SECRET: ${OAUTH_JWKS_FROM_AUTH_SECRET:-}\n"
GIT_LINE = "      GIT_PUBLIC_URL: https://${API_DOMAIN:?Set API_DOMAIN in .env}/git\n"
CORS_LINE = "      EXTRA_ALLOWED_ORIGINS: https://${APP_DOMAIN:?Set APP_DOMAIN in .env}\n"
COOKIE_LINE = "      AUTH_COOKIE_DOMAIN: ${AUTH_COOKIE_DOMAIN:-}\n"
COOKIE_EXAMPLE_LINE = "AUTH_COOKIE_DOMAIN=.books.example.com\n"
# A copy of .env.example that a new install would sign up with and land back on the login page.
COOKIE_EXAMPLE_MISSING = ("", "# " + COOKIE_EXAMPLE_LINE, "AUTH_COOKIE_DOMAIN=\n")
LOCAL_GIT_LINE = "      GIT_PUBLIC_URL: ${SERVER_URL:-http://localhost:42601}/git\n"
EXAMPLE_LINE = "OAUTH_JWKS_FROM_AUTH_SECRET=true\n"
AVATAR_BLOCK = "\thandle /avatars/* {\n\t\treverse_proxy gitea:3000\n\t}\n"
FALLBACK_BLOCK = "\thandle {\n\t\trespond 404\n\t}\n"
GATED_LINE = '      MANAGED_PRICE_GATED_HOST: ""\n'
BLUEPRINT_GATED = '      - key: MANAGED_PRICE_GATED_HOST\n        value: ""\n'


def files(target: pathlib.Path) -> tuple[str, str]:
    return (target / "docker-compose.yml").read_text(), (target / ".env.example").read_text()


def caddyfile(target: pathlib.Path) -> str:
    return (target / "Caddyfile").read_text()


def replaced(text: str, old: str, new: str) -> str:
    assert text.count(old) == 1, f"fixture expects exactly one {old!r}"
    return text.replace(old, new)


def replaced_in(compose: str, service: str, old: str, new: str) -> str:
    """Replace the one OLD inside SERVICE's block of a Compose file."""
    start = compose.index(f"\n  {service}:\n")
    end = compose.find("\n  ", start + 1)
    while end != -1 and compose[end + 3] == " ":
        end = compose.find("\n  ", end + 1)
    end = len(compose) if end == -1 else end
    return compose[:start] + replaced(compose[start:end], old, new) + compose[end:]


def published(compose: str, service: str, port: str) -> str:
    """COMPOSE with SERVICE also publishing PORT."""
    header = f"\n  {service}:\n"
    return replaced(compose, header, f'{header}    ports:\n      - "{port}"\n')


class RealTargets(unittest.TestCase):
    def test_both_targets_pass(self) -> None:
        for target in TARGETS:
            with self.subTest(target=target.name):
                self.assertEqual(guard.check(*files(target)), [])

    def test_docker_mac_passes(self) -> None:
        self.assertEqual(guard.check_local(*files(LOCAL)), [])

    def test_every_target_is_checked_by_default(self) -> None:
        self.assertEqual(guard.DEFAULT_TARGETS, [*TARGETS, LOCAL])

    def test_main_exits_zero_on_the_repository(self) -> None:
        self.assertEqual(guard.main(["check-docker-targets.py"]), 0)


class EachSettingFailsAlone(unittest.TestCase):
    def assert_one_problem(self, compose: str, example: str, needle: str) -> None:
        found = guard.check(compose, example)
        self.assertEqual(len(found), 1, found)
        self.assertIn(needle, found[0])

    def test_dropping_the_pass_through_fails(self) -> None:
        for target in TARGETS:
            with self.subTest(target=target.name):
                compose, example = files(target)
                self.assert_one_problem(
                    replaced(compose, PASS_LINE, ""), example, "not passed OAUTH_JWKS_FROM_AUTH_SECRET"
                )

    def test_a_default_or_hard_coded_flag_fails(self) -> None:
        # Either would turn OAuth on for an .env that never asked for it.
        for value in ("${OAUTH_JWKS_FROM_AUTH_SECRET:-true}", '"true"', "true"):
            for target in TARGETS:
                with self.subTest(target=target.name, value=value):
                    compose, example = files(target)
                    changed = replaced(compose, PASS_LINE, f"      OAUTH_JWKS_FROM_AUTH_SECRET: {value}\n")
                    self.assert_one_problem(changed, example, "with no default")

    def test_the_pass_through_only_in_a_comment_fails(self) -> None:
        compose, example = files(TARGETS[0])
        commented = replaced(compose, PASS_LINE, "      # " + PASS_LINE.lstrip())
        self.assert_one_problem(commented, example, "not passed OAUTH_JWKS_FROM_AUTH_SECRET")

    def test_the_pass_through_on_another_service_fails(self) -> None:
        compose, example = files(TARGETS[0])
        moved = replaced(compose, PASS_LINE, "")
        moved = replaced(moved, "      MANAGED_PRICE_ORIGINS:", PASS_LINE + "      MANAGED_PRICE_ORIGINS:")
        self.assert_one_problem(moved, example, "not passed OAUTH_JWKS_FROM_AUTH_SECRET")

    def test_dropping_the_env_example_default_fails(self) -> None:
        for target in TARGETS:
            for line in ("", "# OAUTH_JWKS_FROM_AUTH_SECRET=true\n", "OAUTH_JWKS_FROM_AUTH_SECRET=false\n"):
                with self.subTest(target=target.name, line=line):
                    compose, example = files(target)
                    self.assert_one_problem(
                        compose, replaced(example, EXAMPLE_LINE, line), "must set OAUTH_JWKS_FROM_AUTH_SECRET=true"
                    )

    def test_a_signing_key_in_env_example_fails(self) -> None:
        compose, example = files(TARGETS[1])
        keyed = replaced(example, "\nOAUTH_JWKS=\n", "\nOAUTH_JWKS='{\"keys\":[]}'\n")
        self.assert_one_problem(compose, keyed, "OAUTH_JWKS must stay empty")

    def test_dropping_or_redirecting_the_git_proxy_address_fails(self) -> None:
        for new in ("", "      GIT_PUBLIC_URL: https://${GIT_DOMAIN}/git\n", "      GIT_PUBLIC_URL: https://${API_DOMAIN}\n"):
            for target in TARGETS:
                with self.subTest(target=target.name, new=new):
                    compose, example = files(target)
                    self.assert_one_problem(replaced(compose, GIT_LINE, new), example, "GIT_PUBLIC_URL")

    def test_not_allowing_the_dashboard_origin_fails(self) -> None:
        # The dashboard's browser code calls API_DOMAIN with the sign-in cookie;
        # current backend-v2 also trusts DASHBOARD_URL's origin, but older
        # images allow only the origins this line lists.
        for new in (
            "",
            "      # " + CORS_LINE.lstrip(),
            "      EXTRA_ALLOWED_ORIGINS: ${EXTRA_ALLOWED_ORIGINS:-}\n",
            "      EXTRA_ALLOWED_ORIGINS: https://${API_DOMAIN:?Set API_DOMAIN in .env}\n",
            "      EXTRA_ALLOWED_ORIGINS: http://${APP_DOMAIN}\n",
        ):
            for target in TARGETS:
                with self.subTest(target=target.name, new=new):
                    compose, example = files(target)
                    changed = replaced_in(compose, "backend-v2", CORS_LINE, new)
                    self.assert_one_problem(changed, example, "EXTRA_ALLOWED_ORIGINS must list `https://${APP_DOMAIN}`")

    def test_the_dashboard_origin_among_others_or_quoted_passes(self) -> None:
        for new in (
            '      EXTRA_ALLOWED_ORIGINS: "https://${APP_DOMAIN}"\n',
            "      EXTRA_ALLOWED_ORIGINS: https://books.example.net, https://${APP_DOMAIN:?Set APP_DOMAIN in .env}\n",
        ):
            with self.subTest(new=new):
                compose, example = files(TARGETS[0])
                self.assertEqual(guard.check(replaced_in(compose, "backend-v2", CORS_LINE, new), example), [])

    def test_the_dashboard_origin_on_another_service_fails(self) -> None:
        compose, example = files(TARGETS[1])
        moved = replaced_in(compose, "backend-v2", CORS_LINE, "")
        moved = replaced(moved, "      MANAGED_PRICE_ORIGINS:", CORS_LINE + "      MANAGED_PRICE_ORIGINS:")
        self.assert_one_problem(moved, example, "EXTRA_ALLOWED_ORIGINS must list")

    def test_not_passing_the_cookie_domain_from_env_fails(self) -> None:
        # docker-single-psql went without it from November until w3/m2/005, so
        # the cookie named .beancount.io whatever .env set.
        for new in (
            "",
            "      # " + COOKIE_LINE.lstrip(),
            "      AUTH_COOKIE_DOMAIN: .books.example.com\n",
            "      AUTH_COOKIE_DOMAIN: ${AUTH_COOKIE_DOMAIN:-.beancount.io}\n",
            "      AUTH_COOKIE_DOMAIN: .${APP_DOMAIN:?Set APP_DOMAIN in .env}\n",
        ):
            for target in TARGETS:
                with self.subTest(target=target.name, new=new):
                    compose, example = files(target)
                    changed = replaced_in(compose, "backend-v2", COOKIE_LINE, new)
                    self.assert_one_problem(changed, example, "must be passed AUTH_COOKIE_DOMAIN from .env")

    def test_the_cookie_domain_quoted_or_required_passes(self) -> None:
        for new in (
            '      AUTH_COOKIE_DOMAIN: "${AUTH_COOKIE_DOMAIN:-}"\n',
            "      AUTH_COOKIE_DOMAIN: ${AUTH_COOKIE_DOMAIN}\n",
            "      AUTH_COOKIE_DOMAIN: ${AUTH_COOKIE_DOMAIN:?Set AUTH_COOKIE_DOMAIN in .env}\n",
        ):
            with self.subTest(new=new):
                compose, example = files(TARGETS[1])
                self.assertEqual(guard.check(replaced_in(compose, "backend-v2", COOKIE_LINE, new), example), [])

    def test_the_cookie_domain_on_another_service_fails(self) -> None:
        compose, example = files(TARGETS[0])
        moved = replaced_in(compose, "backend-v2", COOKIE_LINE, "")
        moved = replaced(moved, "      MANAGED_PRICE_ORIGINS:", COOKIE_LINE + "      MANAGED_PRICE_ORIGINS:")
        self.assert_one_problem(moved, example, "must be passed AUTH_COOKIE_DOMAIN from .env")

    def test_an_env_example_without_a_placeholder_cookie_domain_fails(self) -> None:
        # A new install copies .env.example; blank, the cookie names .beancount.io.
        for new in (
            *COOKIE_EXAMPLE_MISSING,
            "AUTH_COOKIE_DOMAIN=.beancount.io\n",
            "AUTH_COOKIE_DOMAIN=.api.books.example.com\n",  # not a parent of APP_DOMAIN
            "AUTH_COOKIE_DOMAIN=.com\n",  # a parent of both, but not a placeholder
            "AUTH_COOKIE_DOMAIN=.notbooks.example.com\n",
        ):
            for target in TARGETS:
                with self.subTest(target=target.name, new=new):
                    compose, example = files(target)
                    changed = replaced(example, COOKIE_EXAMPLE_LINE, new)
                    self.assert_one_problem(compose, changed, ".env.example: must set AUTH_COOKIE_DOMAIN")

    def test_an_env_example_cookie_domain_quoted_undotted_or_higher_passes(self) -> None:
        for new in (
            'AUTH_COOKIE_DOMAIN=".books.example.com"\n',
            "AUTH_COOKIE_DOMAIN=books.example.com\n",
            "AUTH_COOKIE_DOMAIN=.example.com  # the whole example zone\n",
        ):
            with self.subTest(new=new):
                compose, example = files(TARGETS[0])
                self.assertEqual(guard.check(compose, replaced(example, COOKIE_EXAMPLE_LINE, new)), [])

    def test_a_compose_file_without_backend_v2_fails(self) -> None:
        no_backend = "services:\n  dashboard:\n    environment:\n      PORT: 3000\n"
        self.assertEqual(guard.check(no_backend, EXAMPLE_LINE), [guard.NO_BACKEND])
        self.assertEqual(guard.check_local(no_backend, ""), [guard.NO_BACKEND])


class DockerMacGitAddress(unittest.TestCase):
    """docker-mac once named Gitea's port, 42602, which refuses a token (w0/057)."""

    def test_dropping_or_redirecting_the_git_proxy_address_fails(self) -> None:
        compose, example = files(LOCAL)
        for new in (
            "",
            "      # " + LOCAL_GIT_LINE.lstrip(),
            "      GIT_PUBLIC_URL: http://localhost:42602\n",
            "      GIT_PUBLIC_URL: ${SERVER_URL:-http://localhost:42601}\n",
            "      GIT_PUBLIC_URL: ${DASHBOARD_URL:-http://localhost:42600}/git\n",
        ):
            with self.subTest(new=new):
                found = guard.check_local(replaced(compose, LOCAL_GIT_LINE, new), example)
                self.assertEqual(len(found), 1, found)
                self.assertIn("GIT_PUBLIC_URL must be `${SERVER_URL}/git`", found[0])

    def test_no_oauth_settings_are_required(self) -> None:
        # It signs OAuth with a development key, so the production checks do not apply.
        self.assertNotIn("OAUTH_JWKS_FROM_AUTH_SECRET", files(LOCAL)[0])
        self.assertEqual(guard.check_local(*files(LOCAL)), [])


class PublishedPorts(unittest.TestCase):
    """Only Caddy's HTTP(S) edge (production) or the three development services (docker-mac) listen on the host."""

    def test_an_internal_service_publishing_a_port_fails(self) -> None:
        for target in TARGETS:
            for service, port in (("redis", "6379:6379"), ("ledger", "8000:8000"), ("backend-v2", "4104:4104")):
                with self.subTest(target=target.name, service=service):
                    compose, example = files(target)
                    found = guard.check(published(compose, service, port), example)
                    self.assertEqual(len(found), 1, found)
                    self.assertIn(f"{service} publishes host ports; only caddy may", found[0])

    def test_caddy_publishing_more_than_its_http_edge_fails(self) -> None:
        for target in TARGETS:
            with self.subTest(target=target.name):
                compose, example = files(target)
                found = guard.check(replaced_in(compose, "caddy", '"80:80"', '"2019:2019"'), example)
                self.assertEqual(len(found), 1, found)
                self.assertIn("caddy publishes container port 2019", found[0])

    def test_docker_mac_keeps_datastores_and_the_ledger_internal(self) -> None:
        compose, example = files(LOCAL)
        for service, port in (("postgres", "5432:5432"), ("redis", "6379:6379"), ("ledger", "42603:8000")):
            with self.subTest(service=service):
                found = guard.check_local(published(compose, service, port), example)
                self.assertEqual(len(found), 1, found)
                self.assertIn(f"{service} publishes host ports; only backend-v2, dashboard, gitea may", found[0])

    def test_a_docker_mac_port_open_beyond_localhost_by_default_fails(self) -> None:
        compose, example = files(LOCAL)
        # The last one is the commented Git-over-SSH port, which an operator uncomments as written.
        for ports in ("42600:3000", "42601:4104", "42602:3000", "42607:42607"):
            for prefix in ("", "0.0.0.0:", "${BIND_HOST:-0.0.0.0}:", "127.0.0.1:"):
                with self.subTest(ports=ports, prefix=prefix):
                    changed = replaced(compose, "${BIND_HOST:-127.0.0.1}:" + ports, prefix + ports)
                    found = guard.check_local(changed, example)
                    self.assertEqual(len(found), 1, found)
                    self.assertIn("every published port must be `${BIND_HOST:-127.0.0.1}:", found[0])
                    self.assertTrue(found[0].endswith(f": {prefix}{ports}"), found[0])

    def test_a_docker_mac_env_example_that_opens_or_drops_the_bind_address_fails(self) -> None:
        compose, example = files(LOCAL)
        for new in ("", "# BIND_HOST=127.0.0.1\n", "BIND_HOST=\n", "BIND_HOST=0.0.0.0\n"):
            with self.subTest(new=new):
                found = guard.check_local(compose, replaced(example, "\nBIND_HOST=127.0.0.1\n", "\n" + new))
                self.assertEqual(len(found), 1, found)
                self.assertIn("must set BIND_HOST=127.0.0.1", found[0])

    def test_ports_in_a_shared_block_fail(self) -> None:
        compose, example = files(TARGETS[0])
        header = "x-logging: &default-logging\n"
        anchored = replaced(compose, header, f'{header}  ports:\n    - "5432:5432"\n')
        found = guard.check(anchored, example)
        self.assertEqual(len(found), 1, found)
        self.assertIn("`ports:` under `x-logging`", found[0])


class RedisSharesItsNetworkWithBackendV2Alone(unittest.TestCase):
    """Redis takes no password, so in the production targets only backend-v2 shares a network with it."""

    REDIS_NETWORKS = "    networks:\n      - cache\n"
    LEDGER_NETWORKS = "    networks:\n      - private\n"

    def assert_one_problem(self, compose: str, example: str, needle: str) -> str:
        found = guard.check(compose, example)
        self.assertEqual(len(found), 1, found)
        self.assertIn(needle, found[0])
        return found[0]

    def test_both_targets_put_redis_on_its_own_internal_network(self) -> None:
        for target in TARGETS:
            with self.subTest(target=target.name):
                found = guard.services(files(target)[0])
                self.assertEqual(guard.joined_networks(found["redis"]), {"cache"})
                self.assertEqual(
                    [name for name, body in found.items() if "cache" in guard.joined_networks(body)],
                    ["backend-v2", "redis"],
                )

    def test_redis_back_on_the_shared_network_fails_naming_each_other_service(self) -> None:
        for target in TARGETS:
            with self.subTest(target=target.name):
                compose, example = files(target)
                problem = self.assert_one_problem(
                    replaced_in(compose, "redis", "      - cache\n", "      - private\n"),
                    example,
                    "redis shares a network with backend-migrate, dashboard, gitea, gitea-init, ledger, postgres",
                )
                self.assertNotIn("backend-v2,", problem)
                self.assertNotIn("caddy", problem)

    def test_another_service_joining_its_network_fails(self) -> None:
        joins = {
            "list": "    networks:\n      - private\n      - cache\n",
            "mapping": "    networks:\n      private:\n      cache:\n        aliases:\n          - kv\n",
            "flow": "    networks: [private, cache]\n",
        }
        for target in TARGETS:
            for form, new in joins.items():
                with self.subTest(target=target.name, form=form):
                    compose, example = files(target)
                    changed = replaced_in(compose, "ledger", self.LEDGER_NETWORKS, new)
                    self.assert_one_problem(changed, example, "redis shares a network with ledger;")

    def test_sharing_its_network_namespace_fails(self) -> None:
        for target in TARGETS:
            with self.subTest(target=target.name):
                compose, example = files(target)
                changed = replaced_in(compose, "ledger", self.LEDGER_NETWORKS, '    network_mode: "service:redis"\n')
                self.assert_one_problem(changed, example, "redis shares a network with ledger;")

    def test_redis_on_the_default_network_or_the_host_fails(self) -> None:
        for target in TARGETS:
            with self.subTest(target=target.name):
                compose, example = files(target)
                found = guard.check(replaced_in(compose, "redis", self.REDIS_NETWORKS, ""), example)
                self.assertEqual(len(found), 2, found)
                self.assertIn("backend-v2 shares no network with redis", found[0])
                self.assertIn("redis's network `default` must be declared under `networks:` with", found[1])
                self.assert_one_problem(
                    replaced_in(compose, "redis", self.REDIS_NETWORKS, "    network_mode: host\n"),
                    example,
                    "redis must join Compose networks, not `network_mode: host`",
                )

    def test_backend_v2_off_its_network_fails(self) -> None:
        for target in TARGETS:
            with self.subTest(target=target.name):
                compose, example = files(target)
                self.assert_one_problem(
                    replaced_in(compose, "backend-v2", "      - cache\n", ""),
                    example,
                    "backend-v2 shares no network with redis, so it cannot reach `redis://redis:6379`",
                )

    def test_its_network_with_a_route_out_fails(self) -> None:
        declared = "  cache:\n    driver: bridge\n    internal: true\n"
        for new in ("  cache:\n    driver: bridge\n", "  cache:\n    driver: bridge\n    internal: false\n", ""):
            for target in TARGETS:
                with self.subTest(target=target.name, new=new):
                    compose, example = files(target)
                    self.assert_one_problem(
                        replaced(compose, declared, new),
                        example,
                        "redis's network `cache` must be declared under `networks:` with `internal: true`",
                    )

    def test_a_target_without_redis_fails(self) -> None:
        compose, example = files(TARGETS[0])
        self.assert_one_problem(replaced(compose, "\n  redis:\n", "\n  valkey:\n"), example, "no `redis` service")

    def test_main_fails_a_copy_whose_redis_shares_the_private_network(self) -> None:
        for target in TARGETS:
            with self.subTest(target=target.name), tempfile.TemporaryDirectory() as scratch:
                broken = pathlib.Path(scratch) / target.name
                shutil.copytree(target, broken, ignore=shutil.ignore_patterns(".env"))
                compose = broken / "docker-compose.yml"
                self.assertEqual(guard.main(["check-docker-targets.py", str(broken)]), 0)
                compose.write_text(replaced_in(compose.read_text(), "redis", "      - cache\n", "      - private\n"))
                self.assertEqual(guard.main(["check-docker-targets.py", str(broken)]), 1)


class MigrationOrder(unittest.TestCase):
    """backend-v2 never serves against a schema its migrator has not finished."""

    def assert_one_problem(self, compose: str, example: str, needle: str) -> None:
        found = guard.check(compose, example)
        self.assertEqual(len(found), 1, found)
        self.assertIn(needle, found[0])

    def test_backend_v2_starting_before_the_migrator_completes_fails(self) -> None:
        wait = "      backend-migrate:\n        condition: service_completed_successfully\n"
        for new in ("      backend-migrate:\n        condition: service_started\n", ""):
            for target in TARGETS:
                with self.subTest(target=target.name, new=new):
                    compose, example = files(target)
                    changed = replaced_in(compose, "backend-v2", wait, new)
                    self.assert_one_problem(changed, example, "backend-v2 must wait for backend-migrate")

    def test_a_migrator_that_does_not_migrate_or_is_missing_fails(self) -> None:
        for target in TARGETS:
            with self.subTest(target=target.name):
                compose, example = files(target)
                self.assert_one_problem(
                    replaced_in(compose, "backend-migrate", "scripts/migrate-deploy.js", "scripts/other.js"),
                    example,
                    "backend-migrate must run `node scripts/migrate-deploy.js`",
                )
                self.assert_one_problem(
                    replaced(compose, "\n  backend-migrate:\n", "\n  backend-migrator:\n"),
                    example,
                    "no `backend-migrate` service",
                )

    def test_single_psql_waits_for_its_roles_and_databases(self) -> None:
        compose, example = files(TARGETS[1])
        wait = "      postgres-init:\n        condition: service_completed_successfully\n"
        for service in ("backend-migrate", "gitea"):
            with self.subTest(service=service):
                self.assert_one_problem(
                    replaced_in(compose, service, wait, "      postgres-init:\n        condition: service_started\n"),
                    example,
                    f"{service} must wait for postgres-init",
                )


class GiteaOnlyServesAvatars(unittest.TestCase):
    """Caddy reaches Gitea for /avatars/* on GIT_DOMAIN and nothing else."""

    def test_both_caddyfiles_pass(self) -> None:
        for target in TARGETS:
            with self.subTest(target=target.name):
                self.assertEqual(guard.gitea_route_problems(caddyfile(target)), [])

    def test_both_targets_share_one_caddyfile(self) -> None:
        self.assertEqual(caddyfile(TARGETS[0]), caddyfile(TARGETS[1]))

    def test_proxying_the_whole_gitea_site_fails(self) -> None:
        # The Caddyfile before w3/m1/002: every Gitea page, its API and its sign-in.
        for target in TARGETS:
            with self.subTest(target=target.name):
                whole = replaced(caddyfile(target), AVATAR_BLOCK + FALLBACK_BLOCK, "\treverse_proxy gitea:3000\n")
                found = guard.gitea_route_problems(whole)
                self.assertEqual(len(found), 2, found)
                self.assertIn("`reverse_proxy gitea:3000` under `{$GIT_DOMAIN}` routes to Gitea", found[0])
                self.assertIn("profile pictures", found[1])

    def test_another_route_to_gitea_fails(self) -> None:
        site = "{$GIT_DOMAIN} {\n"
        app = "\thandle /api-gateway/* {\n"
        for old, new in (
            (FALLBACK_BLOCK, "\thandle /api/* {\n\t\treverse_proxy gitea:3000\n\t}\n" + FALLBACK_BLOCK),
            (FALLBACK_BLOCK, "\thandle {\n\t\treverse_proxy http://gitea:3000\n\t}\n"),
            (site, site + "\treverse_proxy /user/* gitea:3000\n"),
            (site, site + "\treverse_proxy {\n\t\tto gitea:3000\n\t}\n"),
            (app, "\thandle /explore/* {\n\t\treverse_proxy gitea:3000\n\t}\n" + app),
        ):
            with self.subTest(new=new):
                found = guard.gitea_route_problems(replaced(caddyfile(TARGETS[0]), old, new))
                self.assertEqual(len(found), 1, found)
                self.assertIn("routes to Gitea", found[0])

    def test_widening_the_avatar_route_fails(self) -> None:
        for header in ("handle /avatars/* /explore/* {", "handle /* {", "handle {", "handle_path /avatars/* {"):
            with self.subTest(header=header):
                widened = replaced(caddyfile(TARGETS[1]), "handle /avatars/* {", header)
                found = guard.gitea_route_problems(widened)
                self.assertEqual(len(found), 2, found)
                self.assertIn("routes to Gitea", found[0])
                self.assertIn("profile pictures", found[1])

    def test_rewriting_inside_the_avatar_route_fails(self) -> None:
        route = "\t\treverse_proxy gitea:3000\n"
        for new, needles in (
            ("\t\trewrite * /explore/users\n" + route, ["`rewrite * /explore/users` in `handle /avatars/*`"]),
            (
                "\t\treverse_proxy gitea:3000 {\n\t\t\trewrite /user/login\n\t\t}\n",
                ["`reverse_proxy gitea:3000 {` under", "`rewrite /user/login` in", "profile pictures"],
            ),
        ):
            with self.subTest(new=new):
                found = guard.gitea_route_problems(replaced(caddyfile(TARGETS[0]), route, new))
                self.assertEqual(len(found), len(needles), found)
                for problem, needle in zip(found, needles):
                    self.assertIn(needle, problem)

    def test_dropping_the_avatar_route_fails(self) -> None:
        found = guard.gitea_route_problems(replaced(caddyfile(TARGETS[0]), AVATAR_BLOCK, ""))
        self.assertEqual(len(found), 1, found)
        self.assertIn("profile pictures in the dashboard and the app would not load", found[0])

    def test_a_route_only_in_a_comment_passes(self) -> None:
        commented = replaced(caddyfile(TARGETS[0]), FALLBACK_BLOCK, "\t# reverse_proxy gitea:3000\n" + FALLBACK_BLOCK)
        self.assertEqual(guard.gitea_route_problems(commented), [])

    def test_main_fails_a_target_whose_caddyfile_routes_gitea(self) -> None:
        with tempfile.TemporaryDirectory() as scratch:
            broken = pathlib.Path(scratch) / "docker"
            shutil.copytree(TARGETS[0], broken, ignore=shutil.ignore_patterns(".env"))
            path = broken / "Caddyfile"
            path.write_text(replaced(path.read_text(), AVATAR_BLOCK + FALLBACK_BLOCK, "\treverse_proxy gitea:3000\n"))
            self.assertEqual(guard.main(["check-docker-targets.py", str(TARGETS[1])]), 0)
            self.assertEqual(guard.main(["check-docker-targets.py", str(broken)]), 1)


class LedgerPriceRelayOff(unittest.TestCase):
    """No target's ledger presents a credential from its stack to beancount.io's price pages."""

    RELAYING = (
        "",
        "      # " + GATED_LINE.lstrip(),
        # No value: Compose takes it from the shell, and unset means the default host.
        "      MANAGED_PRICE_GATED_HOST:\n",
        "      MANAGED_PRICE_GATED_HOST: beancount.io\n",
        # An `.env` line would turn the relay back on.
        "      MANAGED_PRICE_GATED_HOST: ${MANAGED_PRICE_GATED_HOST:-}\n",
    )

    @staticmethod
    def problems(target: pathlib.Path, compose: str) -> list[str]:
        example = files(target)[1]
        return guard.check_local(compose, example) if target == LOCAL else guard.check(compose, example)

    def test_every_target_sets_it_empty(self) -> None:
        for target in [*TARGETS, LOCAL]:
            with self.subTest(target=target.name):
                self.assertEqual(guard.service_environment(files(target)[0], "ledger").get(guard.GATED_HOST), '""')
        self.assertEqual(guard.blueprint_ledger_values(guard.BLUEPRINT.read_text()).get(guard.GATED_HOST), '""')

    def test_dropping_or_changing_it_fails(self) -> None:
        for target in [*TARGETS, LOCAL]:
            for new in self.RELAYING:
                with self.subTest(target=target.name, new=new):
                    changed = replaced_in(files(target)[0], "ledger", GATED_LINE, new)
                    found = self.problems(target, changed)
                    self.assertEqual(len(found), 1, found)
                    self.assertIn("the ledger must set MANAGED_PRICE_GATED_HOST", found[0])

    def test_single_quotes_are_empty_too(self) -> None:
        for target in [*TARGETS, LOCAL]:
            with self.subTest(target=target.name):
                quoted = replaced_in(files(target)[0], "ledger", GATED_LINE, "      MANAGED_PRICE_GATED_HOST: ''\n")
                self.assertEqual(self.problems(target, quoted), [])

    def test_setting_it_on_backend_v2_instead_fails(self) -> None:
        compose, example = files(TARGETS[0])
        moved = replaced(replaced(compose, GATED_LINE, ""), PASS_LINE, PASS_LINE + GATED_LINE)
        found = guard.check(moved, example)
        self.assertEqual(len(found), 1, found)
        self.assertIn("the ledger must set MANAGED_PRICE_GATED_HOST", found[0])

    def test_the_blueprint_dropping_or_changing_it_fails(self) -> None:
        blueprint = guard.BLUEPRINT.read_text()
        key = "      - key: MANAGED_PRICE_GATED_HOST\n"
        for new in ("", key + "        value: beancount.io\n", key + "        value:\n"):
            with self.subTest(new=new):
                found = guard.blueprint_problems(replaced(blueprint, BLUEPRINT_GATED, new))
                self.assertEqual(len(found), 1, found)
                self.assertIn("bex.yaml: the ledger must set MANAGED_PRICE_GATED_HOST", found[0])

    def test_the_blueprint_setting_it_on_the_api_instead_fails(self) -> None:
        blueprint = replaced(guard.BLUEPRINT.read_text(), BLUEPRINT_GATED, "")
        api = "      - key: SSH_PROXY_ENABLED\n"
        found = guard.blueprint_problems(replaced(blueprint, api, BLUEPRINT_GATED + api))
        self.assertEqual(len(found), 1, found)
        self.assertIn("bex.yaml: the ledger must set MANAGED_PRICE_GATED_HOST", found[0])

    def test_main_fails_a_target_without_it(self) -> None:
        with tempfile.TemporaryDirectory() as scratch:
            broken = pathlib.Path(scratch) / "docker-mac"
            broken.mkdir()
            shutil.copy(LOCAL / ".env.example", broken)
            (broken / "docker-compose.yml").write_text(replaced_in(files(LOCAL)[0], "ledger", GATED_LINE, ""))
            self.assertEqual(guard.main(["check-docker-targets.py", str(LOCAL)]), 0)
            self.assertEqual(guard.main(["check-docker-targets.py", str(broken)]), 1)


class BexMigratesBeforeServing(unittest.TestCase):
    START = "node scripts/migrate-deploy.js; exec yarn start"

    def setUp(self) -> None:
        self.blueprint = guard.BLUEPRINT.read_text()

    def test_the_real_blueprint_passes(self) -> None:
        self.assertEqual(guard.blueprint_problems(self.blueprint), [])

    def test_dropping_reordering_or_ignoring_a_failed_migration_fails(self) -> None:
        for old, new, needle in (
            (self.START, "exec yarn start", "no dockerCommand runs"),
            (self.START, "yarn start & node scripts/migrate-deploy.js", "must `exec yarn start` after"),
            ("sh -c 'set -e; export PUBLIC_URL_FROM", "sh -c 'export PUBLIC_URL_FROM", "must stop the container"),
        ):
            with self.subTest(new=new):
                found = guard.blueprint_problems(replaced(self.blueprint, old, new))
                self.assertEqual(len(found), 1, found)
                self.assertIn(needle, found[0])

    def test_chaining_the_start_with_and_also_stops_on_failure(self) -> None:
        chained = replaced(self.blueprint, "sh -c 'set -e; export PUBLIC_URL_FROM", "sh -c 'export PUBLIC_URL_FROM")
        chained = replaced(chained, self.START, "node scripts/migrate-deploy.js && exec yarn start")
        self.assertEqual(guard.blueprint_problems(chained), [])

    def test_the_default_run_checks_the_blueprint(self) -> None:
        with tempfile.TemporaryDirectory() as scratch:
            broken = pathlib.Path(scratch) / "bex.yaml"
            broken.write_text(replaced(self.blueprint, self.START, "exec yarn start"))
            with unittest.mock.patch.object(guard, "BLUEPRINT", broken):
                self.assertEqual(guard.main(["check-docker-targets.py"]), 1)
                self.assertEqual(guard.main(["check-docker-targets.py", str(LOCAL)]), 0)


class NodeImagesRunAsNode(unittest.TestCase):
    """The final stage of each image the targets build runs as `node`, with corepack's Yarn where `node` finds it."""

    USER = "USER node\n"
    COREPACK = "ENV COREPACK_HOME=/usr/local/share/corepack\n"

    def setUp(self) -> None:
        self.images = {name: (guard.ROOT / name).read_text() for name in guard.NODE_IMAGES}

    def assert_one_problem(self, dockerfile: str, needle: str) -> None:
        found = guard.dockerfile_problems(dockerfile, "Dockerfile")
        self.assertEqual(len(found), 1, found)
        self.assertIn(needle, found[0])

    def without_user(self, dockerfile: str) -> str:
        """DOCKERFILE without its one `USER node` line, whatever its indentation."""
        lines = [line for line in dockerfile.splitlines(keepends=True) if line.strip() == self.USER.strip()]
        self.assertEqual(len(lines), 1, lines)
        return replaced(dockerfile, lines[0], "")

    def test_every_image_passes(self) -> None:
        for name, dockerfile in self.images.items():
            with self.subTest(name=name):
                self.assertEqual(guard.dockerfile_problems(dockerfile, name), [])

    def test_dropping_the_user_fails(self) -> None:
        for name, dockerfile in self.images.items():
            with self.subTest(name=name):
                self.assert_one_problem(self.without_user(dockerfile), "the final stage runs as root")

    def test_switching_back_to_root_or_to_another_user_fails(self) -> None:
        for name, dockerfile in self.images.items():
            for user in ("root", "0", "app"):
                with self.subTest(name=name, user=user):
                    switched = replaced(dockerfile, 'CMD ["', f'USER {user}\nCMD ["')
                    self.assert_one_problem(switched, f"the final stage runs as {user};")

    def test_the_user_only_in_a_comment_or_the_build_stage_fails(self) -> None:
        dashboard = self.images["dashboard/Dockerfile"]
        self.assert_one_problem(replaced(dashboard, self.USER, "# " + self.USER), "runs as root")
        in_builder = replaced(self.without_user(dashboard), " AS builder\n", " AS builder\n" + self.USER)
        self.assert_one_problem(in_builder, "runs as root")

    def test_a_group_lowercase_keyword_or_continuation_still_counts(self) -> None:
        ledger = self.images["backend-cluster/ledger/Dockerfile"]
        for new in ("USER node:node\n", "user node\n", "  USER \\\n    node\n"):
            with self.subTest(new=new):
                self.assertEqual(guard.dockerfile_problems(replaced(ledger, self.USER, new), "Dockerfile"), [])

    def test_corepack_with_its_yarn_in_roots_home_fails(self) -> None:
        ledger = self.images["backend-cluster/ledger/Dockerfile"]
        for new, found in (
            ("", "unset"),
            ("ENV COREPACK_HOME=/root/.cache/node/corepack\n", "/root/.cache/node/corepack"),
            ("ENV COREPACK_HOME /root\n", "/root"),
        ):
            with self.subTest(new=new):
                self.assert_one_problem(replaced(ledger, self.COREPACK, new), f"(found: {found})")

    def test_corepack_home_set_only_after_corepack_enable_fails(self) -> None:
        ledger = replaced(self.images["backend-cluster/ledger/Dockerfile"], self.COREPACK, "")
        late = replaced(ledger, "RUN corepack enable\n", "RUN corepack enable\n" + self.COREPACK)
        self.assert_one_problem(late, "before `corepack enable`")

    def test_the_default_run_checks_every_image(self) -> None:
        for broken_name in self.images:
            with self.subTest(name=broken_name), tempfile.TemporaryDirectory() as scratch:
                root = pathlib.Path(scratch)
                for name, dockerfile in self.images.items():
                    (root / name).parent.mkdir(parents=True, exist_ok=True)
                    (root / name).write_text(self.without_user(dockerfile) if name == broken_name else dockerfile)
                with unittest.mock.patch.object(guard, "ROOT", root):
                    found = guard.node_image_problems()
                    self.assertEqual(len(found), 1, found)
                    self.assertTrue(found[0].startswith(f"{broken_name}: "), found)
                    self.assertEqual(guard.main(["check-docker-targets.py"]), 1)
                    self.assertEqual(guard.main(["check-docker-targets.py", str(LOCAL)]), 0)


class CommandLine(unittest.TestCase):
    def test_a_broken_target_exits_one_and_names_it(self) -> None:
        with tempfile.TemporaryDirectory() as scratch:
            broken = pathlib.Path(scratch) / "docker"
            shutil.copytree(TARGETS[0], broken, ignore=shutil.ignore_patterns(".env"))
            compose = broken / "docker-compose.yml"
            compose.write_text(replaced(compose.read_text(), PASS_LINE, ""))
            self.assertEqual(guard.main(["check-docker-targets.py", str(TARGETS[1]), str(broken)]), 1)

    def test_a_copy_without_the_cookie_domain_exits_one(self) -> None:
        for target in TARGETS:
            with self.subTest(target=target.name), tempfile.TemporaryDirectory() as scratch:
                broken = pathlib.Path(scratch) / target.name
                shutil.copytree(target, broken, ignore=shutil.ignore_patterns(".env"))
                compose = broken / "docker-compose.yml"
                self.assertEqual(guard.main(["check-docker-targets.py", str(broken)]), 0)
                compose.write_text(replaced_in(compose.read_text(), "backend-v2", COOKIE_LINE, ""))
                self.assertEqual(guard.main(["check-docker-targets.py", str(broken)]), 1)

    def test_a_copy_whose_env_example_leaves_out_the_cookie_domain_exits_one(self) -> None:
        for target in TARGETS:
            for new in COOKIE_EXAMPLE_MISSING:
                with self.subTest(target=target.name, new=new), tempfile.TemporaryDirectory() as scratch:
                    broken = pathlib.Path(scratch) / target.name
                    shutil.copytree(target, broken, ignore=shutil.ignore_patterns(".env"))
                    example = broken / ".env.example"
                    self.assertEqual(guard.main(["check-docker-targets.py", str(broken)]), 0)
                    example.write_text(replaced(example.read_text(), COOKIE_EXAMPLE_LINE, new))
                    self.assertEqual(guard.main(["check-docker-targets.py", str(broken)]), 1)

    def test_a_broken_docker_mac_exits_one(self) -> None:
        with tempfile.TemporaryDirectory() as scratch:
            broken = pathlib.Path(scratch) / "docker-mac"
            broken.mkdir()
            shutil.copy(LOCAL / ".env.example", broken)
            compose = files(LOCAL)[0]
            (broken / "docker-compose.yml").write_text(replaced(compose, LOCAL_GIT_LINE, ""))
            self.assertEqual(guard.main(["check-docker-targets.py", str(LOCAL)]), 0)
            self.assertEqual(guard.main(["check-docker-targets.py", str(broken)]), 1)


PREFLIGHT_WAIT = "      preflight:\n        condition: service_completed_successfully\n"
PREFLIGHT_IMAGE = "    image: ${POSTGRES_IMAGE:-postgres:16-alpine}\n"


class PreflightGuard(unittest.TestCase):
    """Nothing starts before the preflight, which sees each placeholder and, read-only, each data volume."""

    def assert_one_problem(self, compose: str, example: str, needle: str) -> None:
        found = guard.check(compose, example)
        self.assertEqual(len(found), 1, found)
        self.assertIn(needle, found[0])

    def test_every_service_waiting_is_required_one_by_one(self) -> None:
        for target in TARGETS:
            compose, example = files(target)
            names = [name for name in guard.services(compose) if name != "preflight"]
            self.assertGreaterEqual(len(names), 10)
            for name in names:
                with self.subTest(target=target.name, service=name):
                    changed = replaced_in(compose, name, PREFLIGHT_WAIT, "")
                    self.assert_one_problem(changed, example, f"{name} must wait for preflight")

    def test_waiting_only_for_its_start_fails(self) -> None:
        for target in TARGETS:
            with self.subTest(target=target.name):
                compose, example = files(target)
                started = PREFLIGHT_WAIT.replace("service_completed_successfully", "service_started")
                changed = replaced_in(compose, "postgres-init" if "postgres-init:" in compose else "postgres-gitea",
                                      PREFLIGHT_WAIT, started)
                self.assert_one_problem(changed, example, "(found: service_started)")

    def test_a_target_without_it_fails(self) -> None:
        for target in TARGETS:
            with self.subTest(target=target.name):
                compose, example = files(target)
                renamed = replaced(compose, "\n  preflight:\n", "\n  placeholder-check:\n")
                self.assert_one_problem(renamed, example, "no `preflight` service")

    def test_an_image_the_stack_does_not_run_fails(self) -> None:
        compose, example = files(TARGETS[0])
        changed = replaced_in(compose, "preflight", PREFLIGHT_IMAGE, "    image: alpine:3\n")
        self.assert_one_problem(changed, example, "an image another service of the stack already runs")

    def test_not_running_the_script_fails(self) -> None:
        compose, example = files(TARGETS[1])
        for old, new in (
            ('entrypoint: ["/bin/sh", "/preflight.sh"]', 'entrypoint: ["/bin/true"]'),
            ("      - ./preflight.sh:/preflight.sh:ro\n", ""),
        ):
            with self.subTest(new=new):
                self.assert_one_problem(replaced_in(compose, "preflight", old, new), example, "./preflight.sh")

    def test_a_writable_mount_fails(self) -> None:
        for target in TARGETS:
            with self.subTest(target=target.name):
                compose, example = files(target)
                changed = replaced_in(compose, "preflight", "gitea_data:/preflight/gitea:ro", "gitea_data:/preflight/gitea")
                self.assert_one_problem(changed, example, "mounts gitea_data at /preflight/gitea writable")

    def test_a_data_volume_it_does_not_see_fails(self) -> None:
        for target, line, needle in (
            (TARGETS[0], "      - postgres_backend_data:/preflight/postgres/backend:ro\n", "postgres-backend's"),
            (TARGETS[0], "      - gitea_data:/preflight/gitea:ro\n", "gitea's /data volume"),
            (TARGETS[1], "      - postgres_data:/preflight/postgres/shared:ro\n", "postgres's"),
            (TARGETS[1], "      - gitea_data:/preflight/gitea:ro\n", "gitea's /data volume"),
        ):
            with self.subTest(target=target.name, line=line):
                compose, example = files(target)
                self.assert_one_problem(replaced_in(compose, "preflight", line, ""), example, needle)

    def test_a_placeholder_it_is_not_told_about_fails(self) -> None:
        for value in ("change-me-new-secret", '["CHANGE-ME"]'):
            for target in TARGETS:
                with self.subTest(target=target.name, value=value):
                    compose, example = files(target)
                    self.assert_one_problem(compose, example + f"NEW_SECRET={value}\n", "NEW_SECRET holds a change-me")

    def test_listing_a_placeholder_twice_fails(self) -> None:
        compose, example = files(TARGETS[0])
        changed = replaced_in(compose, "preflight", "GITEA_OAUTH2_JWT_SECRET\n", "GITEA_OAUTH2_JWT_SECRET GITEA_SECRET_KEY\n")
        self.assert_one_problem(changed, example, "GITEA_SECRET_KEY holds a change-me placeholder, so preflight must list it exactly once")

    def test_a_listed_value_it_is_not_passed_fails(self) -> None:
        for target in TARGETS:
            for new in ("", "      GITEA_SECRET_KEY: change-me\n"):
                with self.subTest(target=target.name, new=new):
                    compose, example = files(target)
                    changed = replaced_in(compose, "preflight", "      GITEA_SECRET_KEY: ${GITEA_SECRET_KEY:-}\n", new)
                    self.assert_one_problem(changed, example, "lists GITEA_SECRET_KEY but is not passed it")

    def test_only_warning_on_a_secret_backend_v2_refuses_fails(self) -> None:
        # backend-v2 stops on these by itself; a preflight that only warned would disagree with it.
        for target in TARGETS:
            for key in guard.BACKEND_REFUSES:
                with self.subTest(target=target.name, key=key):
                    compose, example = files(target)
                    env = guard.service_environment(compose, "preflight")
                    env_only = env["PREFLIGHT_ENV_ONLY"]
                    persisted = env["PREFLIGHT_PERSISTED"]
                    moved = " ".join(name for name in env_only.split() if name != key)
                    changed = replaced_in(compose, "preflight", f"PREFLIGHT_ENV_ONLY: {env_only}\n", f"PREFLIGHT_ENV_ONLY: {moved}\n")
                    changed = replaced_in(changed, "preflight", f"PREFLIGHT_PERSISTED: {persisted}\n", f"PREFLIGHT_PERSISTED: {persisted} {key}\n")
                    self.assert_one_problem(changed, example, f"PREFLIGHT_ENV_ONLY must list {key}")

    def test_both_targets_share_one_script(self) -> None:
        self.assertEqual((TARGETS[0] / "preflight.sh").read_text(), (TARGETS[1] / "preflight.sh").read_text())

    def test_main_fails_a_target_without_the_script(self) -> None:
        with tempfile.TemporaryDirectory() as scratch:
            broken = pathlib.Path(scratch) / "docker-single-psql"
            shutil.copytree(TARGETS[1], broken, ignore=shutil.ignore_patterns(".env"))
            (broken / "preflight.sh").unlink()
            self.assertEqual(guard.main(["check-docker-targets.py", str(TARGETS[0])]), 0)
            self.assertEqual(guard.main(["check-docker-targets.py", str(broken)]), 1)


SHELLS = [shell for shell in ("sh", "dash", "bash") if shutil.which(shell)]
REAL = "0123456789abcdef0123456789abcdef"


class PreflightScript(unittest.TestCase):
    """Each target's preflight.sh, with that target's variables, against fake data volumes."""

    @staticmethod
    def target_setup(target: pathlib.Path) -> tuple[dict[str, str], list[str], list[str], list[str]]:
        """The variables the preflight is passed, read from .env.example; its two lists; its Postgres mount names."""
        compose, example = files(target)
        env = guard.service_environment(compose, "preflight")
        values = guard.env_example_values(example)
        passed = {key: values.get(key, "") for key, written in env.items() if written.startswith("${")}
        passed["PREFLIGHT_ENV_ONLY"] = env["PREFLIGHT_ENV_ONLY"]
        passed["PREFLIGHT_PERSISTED"] = env["PREFLIGHT_PERSISTED"]
        postgres = [path.rpartition("/")[2] for _, path, _ in guard.mounts(guard.services(compose)["preflight"])
                    if path.startswith("/preflight/postgres/")]
        return passed, env["PREFLIGHT_ENV_ONLY"].split(), env["PREFLIGHT_PERSISTED"].split(), postgres

    @staticmethod
    def real(env: dict[str, str], keep: tuple[str, ...] = ()) -> dict[str, str]:
        """ENV with every placeholder outside KEEP replaced by a random-looking value."""
        return {key: value if key in keep or not guard.PLACEHOLDER.search(value) else REAL for key, value in env.items()}

    def run_preflight(
        self, target: pathlib.Path, env: dict[str, str], volumes: dict[str, list[str] | None], every_shell: bool = True
    ) -> subprocess.CompletedProcess[str]:
        """Run the script against VOLUMES (mount → files in it; None: not mounted), under every shell on PATH
        unless EVERY_SHELL is false; each must print the same."""
        results = []
        for shell in SHELLS if every_shell else SHELLS[:1]:
            with tempfile.TemporaryDirectory() as scratch:
                root = pathlib.Path(scratch)
                for mount, entries in volumes.items():
                    if entries is None:
                        continue
                    (root / mount).mkdir(parents=True)
                    for entry in entries:
                        (root / mount / entry).write_text("16\n")
                results.append(subprocess.run(
                    [shell, str(target / "preflight.sh"), str(root)],
                    env={"PATH": os.environ["PATH"], **env}, capture_output=True, text=True, check=False,
                ))
        for result in results[1:]:
            self.assertEqual((result.returncode, result.stdout), (results[0].returncode, results[0].stdout), SHELLS)
        self.assertEqual(results[0].stderr, "")
        return results[0]

    @staticmethod
    def item(stdout: str, key: str) -> str:
        """KEY's entry in a warning: its `  KEY` line and the indented lines under it."""
        lines = stdout.splitlines()
        start = next(i for i, line in enumerate(lines) if line.startswith(f"  {key}"))
        end = next((i for i in range(start + 1, len(lines)) if not lines[i].startswith("    ")), len(lines))
        return "\n".join(lines[start:end])

    @staticmethod
    def new_volumes(postgres: list[str]) -> dict[str, list[str] | None]:
        return {**{f"postgres/{name}": [] for name in postgres}, "gitea": []}

    def existing_volumes(self, postgres: list[str]) -> dict[str, list[str] | None]:
        return {**self.new_volumes(postgres), f"postgres/{postgres[0]}": ["PG_VERSION"]}

    def test_a_new_install_with_any_placeholder_stops(self) -> None:
        for target in TARGETS:
            env, env_only, persisted, postgres = self.target_setup(target)
            with self.subTest(target=target.name, placeholders="all shipped"):
                result = self.run_preflight(target, env, self.new_volumes(postgres))
                self.assertEqual(result.returncode, 1, result.stdout)
                self.assertIn("This is a new install", result.stdout)
                self.assertIn("openssl rand -hex 32", result.stdout)
                for key in env_only + persisted:
                    self.assertIn(f"\n  {key}\n", result.stdout)
            for key in env_only + persisted:
                with self.subTest(target=target.name, placeholder=key):
                    result = self.run_preflight(target, self.real(env, keep=(key,)), self.new_volumes(postgres), False)
                    self.assertEqual(result.returncode, 1, result.stdout)
                    self.assertIn(f"\n  {key}\n", result.stdout)
                    self.assertIn("a new value in .env is the whole fix", result.stdout)

    def test_an_existing_install_with_a_placeholder_read_on_every_start_stops(self) -> None:
        for target in TARGETS:
            env, env_only, persisted, postgres = self.target_setup(target)
            for key in env_only:
                with self.subTest(target=target.name, placeholder=key):
                    result = self.run_preflight(target, self.real(env, keep=(key,)), self.existing_volumes(postgres), False)
                    self.assertEqual(result.returncode, 1, result.stdout)
                    self.assertIn("refusing to start", result.stdout)
                    self.assertNotIn("new install", result.stdout)
                    self.assertIn(f"\n  {key}\n", result.stdout)
                    self.assertEqual("signs everyone out once" in result.stdout, key == "AUTH_SECRET")
                    # The stack is stopped: banks can only be disconnected after the change.
                    self.assertEqual("disconnected and connected again afterwards" in result.stdout, key == "AUTH_SECRET")

    def test_an_existing_install_with_only_stored_placeholders_starts_with_warnings(self) -> None:
        hints = {
            "FAVA_API_ADMIN_PASSWORD": "admin user change-password",
            "GITEA_DB_PASSWORD": "ALTER ROLE",
            "BACKEND_DB_PASSWORD": "ALTER ROLE",
            "POSTGRES_SUPERUSER_PASSWORD": "ALTER ROLE",
            "GITEA_SECRET_KEY": "do not change it in place",
        }
        for target in TARGETS:
            env, _, persisted, postgres = self.target_setup(target)
            services = guard.services(files(target)[0])
            # Postgres initialized, or only Gitea's volume used: either is an existing install.
            for volumes in (self.existing_volumes(postgres), {**self.new_volumes(postgres), "gitea": ["gitea"]}):
                with self.subTest(target=target.name, volumes=volumes):
                    result = self.run_preflight(target, self.real(env, keep=tuple(persisted)), volumes)
                    self.assertEqual(result.returncode, 0, result.stdout)
                    self.assertIn("preflight: warning:", result.stdout)
                    self.assertNotIn("refusing", result.stdout)
                    self.assertNotIn("edit .env", result.stdout.lower())
                    for key in persisted:
                        self.assertIn(hints[key], self.item(result.stdout, key))
                    for service in re.findall(r"docker compose exec (?:-u git )?([a-z-]+)", result.stdout):
                        self.assertIn(service, services)

    def test_real_values_start_silently(self) -> None:
        for target in TARGETS:
            env, _, _, postgres = self.target_setup(target)
            for volumes in (self.new_volumes(postgres), self.existing_volumes(postgres)):
                with self.subTest(target=target.name, volumes=volumes):
                    result = self.run_preflight(target, self.real(env), volumes)
                    self.assertEqual((result.returncode, result.stdout), (0, ""))

    def test_a_volume_it_cannot_read_counts_as_an_existing_install(self) -> None:
        target = TARGETS[0]
        env, _, persisted, postgres = self.target_setup(target)
        stored_only = self.real(env, keep=tuple(persisted))
        for volumes in ({"gitea": []}, {**self.new_volumes(postgres), "gitea": None}):
            with self.subTest(volumes=volumes):
                result = self.run_preflight(target, stored_only, volumes)
                self.assertEqual(result.returncode, 0, result.stdout)
                self.assertIn("preflight: warning:", result.stdout)
        if os.geteuid() == 0:
            return  # root reads a mode-000 directory anyway
        with tempfile.TemporaryDirectory() as scratch:
            root = pathlib.Path(scratch)
            for mount in [f"postgres/{name}" for name in postgres] + ["gitea"]:
                (root / mount).mkdir(parents=True)
            (root / "postgres" / postgres[0]).chmod(0)
            try:
                result = subprocess.run(["sh", str(target / "preflight.sh"), str(root)],
                                        env={"PATH": os.environ["PATH"], **stored_only},
                                        capture_output=True, text=True, check=False)
            finally:
                (root / "postgres" / postgres[0]).chmod(0o700)
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertIn("preflight: warning:", result.stdout)

    def test_the_placeholder_test_matches_backend_v2s(self) -> None:
        # change-me anywhere in the value, in any case; an empty value is not a placeholder.
        target = TARGETS[1]
        env, _, _, postgres = self.target_setup(target)
        for value, refused in (('["real", "Change-Me-2"]', True), ("xCHANGE-MEx", True), ("", False), ("change_me", False)):
            with self.subTest(value=value):
                result = self.run_preflight(target, {**self.real(env), "COOKIE_SECRETS": value}, self.existing_volumes(postgres))
                self.assertEqual(result.returncode, 1 if refused else 0, result.stdout)


class DockerMacWarnsOnly(unittest.TestCase):
    """docker-mac's post-start script names the placeholders left and carries on."""

    def run_post_script(self, env_file: str | None) -> subprocess.CompletedProcess[str]:
        with tempfile.TemporaryDirectory() as scratch:
            root = pathlib.Path(scratch)
            stubs = root / "stubs"
            stubs.mkdir()
            for tool in ("docker", "curl"):
                (stubs / tool).write_text("#!/bin/sh\nexit 1\n")
                (stubs / tool).chmod(0o755)
            shutil.copy(LOCAL / "post-docker-compose-up-build.sh", root)
            if env_file is not None:
                (root / ".env").write_text(env_file)
            return subprocess.run(
                ["bash", str(root / "post-docker-compose-up-build.sh")],
                env={"PATH": f"{stubs}{os.pathsep}{os.environ['PATH']}"}, capture_output=True, text=True, check=False,
            )

    def test_the_example_values_warn_and_the_script_goes_on(self) -> None:
        result = self.run_post_script((LOCAL / ".env.example").read_text())
        warning = result.stdout.split("change-me placeholder from .env.example:\n", 1)[1].split("\n\n", 1)[0]
        self.assertEqual(
            [line.strip() for line in warning.splitlines()][:-1],
            ["ADMIN_TOKEN", "AUTH_SECRET", "COOKIE_SECRETS", "FAVA_API_ADMIN_PASSWORD"],
        )
        self.assertIn("starts anyway", warning)
        # It went on to the next step, which the stubbed Docker fails.
        self.assertIn("PostgreSQL (gitea) is not ready", result.stdout)

    def test_the_compose_default_admin_password_warns_without_an_env_file(self) -> None:
        result = self.run_post_script(None)
        self.assertIn("   FAVA_API_ADMIN_PASSWORD\n", result.stdout)

    def test_real_values_do_not_warn(self) -> None:
        example = (LOCAL / ".env.example").read_text()
        result = self.run_post_script(re.sub(r"change-me[^\"\n]*", REAL, example))
        self.assertNotIn("change-me", result.stdout)
        self.assertIn("PostgreSQL (gitea) is not ready", result.stdout)


if __name__ == "__main__":
    unittest.main()
