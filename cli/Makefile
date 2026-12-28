# Beancount.io CLI - Development Makefile

.PHONY: help install install-dev install-tool reinstall-tool dev lint deadcode deadcode-fix format format-check typecheck test test-changed live-prices codegen check-static check-changed check-all release-check release-lock engine-release-lock engine-optional-locks release-artifacts spec-check spec-sync docs docs-check

# Default target
help:
	@echo "Available commands:"
	@echo "  make install          - Install production dependencies"
	@echo "  make install-dev      - Install all dependencies including dev"
	@echo "  make install-tool     - Install CLI as a uv tool (editable)"
	@echo "  make reinstall-tool   - Reinstall CLI tool"
	@echo "  make dev              - Show CLI help"
	@echo "  make lint             - Run ruff linter"
	@echo "  make deadcode         - Detect unused Python code with Vulture"
	@echo "  make deadcode-fix     - Remove fixable unused imports and variables"
	@echo "  make format           - Format code with ruff"
	@echo "  make format-check     - Check formatting without modifying files"
	@echo "  make typecheck        - Run mypy type checks"
	@echo "  make test             - Run the whole test suite, once no other test run holds this machine"
	@echo "  make live-prices      - Verify authenticated hosted price workflows; record successful evidence"
	@echo "  make codegen          - Regenerate the REST client and cloud command stubs from openapi/v1.json"
	@echo "  make spec-check       - Fail if openapi/v1.json drifted from backend-cluster/idl's canonical spec"
	@echo "  make spec-sync        - Refresh openapi/v1.json from the canonical spec"
	@echo "  make release-check    - Validate the release tag against pyproject.toml"
	@echo "  make release-lock     - Export hash-pinned frontend + engine (+ optional) locks"
	@echo "  make engine-optional-locks - Export hash-pinned Beangulp/Beanprice engine feature locks"
	@echo "  make release-artifacts - Build beancount-io wheel/sdist into dist/"
	@echo "  make docs             - Regenerate docs/REFERENCE.md from the command tree"
	@echo "  make docs-check       - Fail if docs/REFERENCE.md drifted or a docs link is broken"
	@echo "  make test-changed     - Run only the tests the change since origin/main can affect"
	@echo "  make check-static     - Run every check except the tests"
	@echo "  make check-changed    - Run check-static + test-changed: the gate for a change"
	@echo "  make check-all        - Run check-static + the whole test suite"

install:
	uv sync

install-dev:
	uv sync --all-groups

install-tool:
	uv tool install --editable .

reinstall-tool:
	uv tool install --reinstall --editable .

dev:
	uv run bea --help

lint:
	uv run ruff check src/ tests/

deadcode:
	uv run vulture src/cli src/bea_engine src/fava --min-confidence 100 --exclude src/cli/api/rest_client/,src/cli/commands/cloud/generated/ --ignore-names repo

deadcode-fix:
	uv run ruff check src/ tests/ --fix --select F401,F841
	$(MAKE) deadcode

format:
	uv run ruff format src/cli src/bea_engine tests/

format-check:
	uv run ruff format --check src/cli src/bea_engine tests/

typecheck:
	uv run mypy src/cli src/bea_engine

# Every test, under the machine-wide lock: two suites at once time each other's tests out.
test:
	python3 ../scripts/test-changed.py cli --full

# Only the tests the change since origin/main can affect.
test-changed:
	python3 ../scripts/test-changed.py cli

live-prices:
	uv run python scripts/live_prices.py

test-cov:
	uv run pytest tests/ --cov=fava --cov=cli --cov-report=term-missing --cov-report=html --cov-report=json
	@echo "📊 Coverage report generated in htmlcov/index.html"

clean:
	find . -type f -name "*.pyc" -delete
	find . -type d -name "__pycache__" -delete
	find . -type d -name "*.egg-info" -exec rm -rf {} +
	find . -type f -name ".coverage" -delete
	find . -type d -name "htmlcov" -exec rm -rf {} +
	find . -type d -name ".pytest_cache" -exec rm -rf {} +
	find . -type d -name ".mypy_cache" -exec rm -rf {} +
	find . -type d -name ".ruff_cache" -exec rm -rf {} +

# Release plumbing. `.github/workflows/release-cli.yml` runs exactly these, so
# a tag that would fail in CI fails here first.
release-check:
	bash scripts/release-check.sh

release-lock:
	uv export --format requirements-txt --no-dev --no-emit-project --no-editable --hashes -o requirements.lock
	$(MAKE) engine-release-lock

# Export the upstream runtime graphs from the manifest; no second Python project.
engine-release-lock:
	uv run python scripts/export-runtime-locks.py

engine-optional-locks: engine-release-lock

# Only beancount-io is built and published.
release-artifacts: release-lock
	rm -rf dist
	mkdir -p dist
	uv build --out-dir dist
	rm -f dist/.gitignore
	ls -l dist

# The canonical spec lives in the backend package; the CLI builds only from its
# own pinned copy so a `cli/` checkout is self-sufficient and reproducible.
CANONICAL_SPEC = ../backend-cluster/backend-v2/docs/openapi/v1.json

spec-check:
	@diff -q $(CANONICAL_SPEC) openapi/v1.json >/dev/null \
		|| { echo "openapi/v1.json drifted from $(CANONICAL_SPEC) — run 'make spec-sync && make codegen' and commit the diff."; exit 1; }

spec-sync:
	cp $(CANONICAL_SPEC) openapi/v1.json

# docs/REFERENCE.md is generated from the Typer app, the same way the REST
# client is generated from the OpenAPI spec: change a command once and the
# drift gate tells you the reference needs regenerating.
docs:
	uv run python scripts/gen_reference.py

docs-check:
	uv run python scripts/gen_reference.py --check
	uv run python scripts/check_doc_links.py

codegen:
	uv run openapi-python-client generate --path openapi/v1.json \
		--output-path src/cli/api/rest_client --meta none --overwrite
	uv run python scripts/gen_cloud_commands.py
	uv run ruff format src/cli/api/rest_client src/cli/commands/cloud/generated

check-static: lint deadcode format-check typecheck spec-check docs-check

# The gate for a change: the scheduled `CI full (cli)` workflow runs every test.
check-changed: check-static test-changed

# Everything, as a release runs it.
check-all: check-static test
