#!/usr/bin/env python3
"""Tests for check-docker-targets.py: the real Docker targets pass, and each
setting that keeps sign-in and Git working fails on its own when it is removed
or changed, in either production target and, for Git, in docker-mac; so does a
host port published by a service that must stay internal, a backend-v2 that
can start before its migrations (Compose or bex.yaml) have run, a Caddyfile
that routes anything but Gitea's avatar images to Gitea, and a ledger, in any
target or on bex, that does not set `MANAGED_PRICE_GATED_HOST` to "".

    python3 scripts/test_check_docker_targets.py
"""

from __future__ import annotations

import importlib.util
import pathlib
import shutil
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
        self.assertEqual(guard.check_local(files(LOCAL)[0]), [])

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

    def test_a_compose_file_without_backend_v2_fails(self) -> None:
        no_backend = "services:\n  dashboard:\n    environment:\n      PORT: 3000\n"
        self.assertEqual(guard.check(no_backend, EXAMPLE_LINE), [guard.NO_BACKEND])
        self.assertEqual(guard.check_local(no_backend), [guard.NO_BACKEND])


class DockerMacGitAddress(unittest.TestCase):
    """docker-mac once named Gitea's port, 42602, which refuses a token (w0/057)."""

    def test_dropping_or_redirecting_the_git_proxy_address_fails(self) -> None:
        compose = files(LOCAL)[0]
        for new in (
            "",
            "      # " + LOCAL_GIT_LINE.lstrip(),
            "      GIT_PUBLIC_URL: http://localhost:42602\n",
            "      GIT_PUBLIC_URL: ${SERVER_URL:-http://localhost:42601}\n",
            "      GIT_PUBLIC_URL: ${DASHBOARD_URL:-http://localhost:42600}/git\n",
        ):
            with self.subTest(new=new):
                found = guard.check_local(replaced(compose, LOCAL_GIT_LINE, new))
                self.assertEqual(len(found), 1, found)
                self.assertIn("GIT_PUBLIC_URL must be `${SERVER_URL}/git`", found[0])

    def test_no_oauth_settings_are_required(self) -> None:
        # It signs OAuth with a development key, so the production checks do not apply.
        self.assertNotIn("OAUTH_JWKS_FROM_AUTH_SECRET", files(LOCAL)[0])
        self.assertEqual(guard.check_local(files(LOCAL)[0]), [])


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
        compose = files(LOCAL)[0]
        for service, port in (("postgres", "5432:5432"), ("redis", "6379:6379"), ("ledger", "42603:8000")):
            with self.subTest(service=service):
                found = guard.check_local(published(compose, service, port))
                self.assertEqual(len(found), 1, found)
                self.assertIn(f"{service} publishes host ports; only backend-v2, dashboard, gitea may", found[0])

    def test_ports_in_a_shared_block_fail(self) -> None:
        compose, example = files(TARGETS[0])
        header = "x-logging: &default-logging\n"
        anchored = replaced(compose, header, f'{header}  ports:\n    - "5432:5432"\n')
        found = guard.check(anchored, example)
        self.assertEqual(len(found), 1, found)
        self.assertIn("`ports:` under `x-logging`", found[0])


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
        return guard.check_local(compose) if target == LOCAL else guard.check(compose, files(target)[1])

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


class CommandLine(unittest.TestCase):
    def test_a_broken_target_exits_one_and_names_it(self) -> None:
        with tempfile.TemporaryDirectory() as scratch:
            broken = pathlib.Path(scratch) / "docker"
            shutil.copytree(TARGETS[0], broken, ignore=shutil.ignore_patterns(".env"))
            compose = broken / "docker-compose.yml"
            compose.write_text(replaced(compose.read_text(), PASS_LINE, ""))
            self.assertEqual(guard.main(["check-docker-targets.py", str(TARGETS[1]), str(broken)]), 1)

    def test_a_broken_docker_mac_exits_one(self) -> None:
        with tempfile.TemporaryDirectory() as scratch:
            broken = pathlib.Path(scratch) / "docker-mac"
            broken.mkdir()
            compose = files(LOCAL)[0]
            (broken / "docker-compose.yml").write_text(replaced(compose, LOCAL_GIT_LINE, ""))
            self.assertEqual(guard.main(["check-docker-targets.py", str(LOCAL)]), 0)
            self.assertEqual(guard.main(["check-docker-targets.py", str(broken)]), 1)


if __name__ == "__main__":
    unittest.main()
