#!/usr/bin/env bash
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/rt-pre-pr-check.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

init_repo() {
  local dir="$1"
  mkdir -p "$dir/scripts" "$dir/.agents/skills/rt-shared" "$dir/backend-cluster/ledger/src"
  cp "$script" "$dir/scripts/rt-pre-pr-check.sh"
  git -C "$dir" init -q -b main
  git -C "$dir" config user.email test@example.com
  git -C "$dir" config user.name test
  printf '# ledger\n' >"$dir/.agents/skills/rt-shared/ledger.md"
  printf '{"name":"ledger","scripts":{"lint":"eslint src --fix"}}\n' >"$dir/backend-cluster/ledger/package.json"
  printf 'export const x = 1;\n' >"$dir/backend-cluster/ledger/src/a.ts"
  git -C "$dir" add .
  git -C "$dir" commit -q -m "base"
  git -C "$dir" checkout -q -b feature
}

assert_rc() {
  local name="$1" want="$2" dir="$3" needle="${4:-}" yarn_bin="${5:-}"
  local out rc=0
  if [ -n "$yarn_bin" ]; then
    out="$(cd "$dir" && BEANCOUNT_YARN="$yarn_bin" bash scripts/rt-pre-pr-check.sh main 2>&1)" || rc=$?
  else
    out="$(cd "$dir" && bash scripts/rt-pre-pr-check.sh main 2>&1)" || rc=$?
  fi
  if [ "$rc" -ne "$want" ]; then
    echo "FAIL [$name]: got rc=$rc want rc=$want; output: $out" >&2
    exit 1
  fi
  if [ -n "$needle" ] && [[ "$out" != *"$needle"* ]]; then
    echo "FAIL [$name]: output missing '$needle': $out" >&2
    exit 1
  fi
  echo "PASS [$name]"
}

# 1. Empty diff is rejected (nothing to ship).
d1="$tmp/empty"
init_repo "$d1"
assert_rc "empty diff rejected" 1 "$d1" "no changed files"

# 2. Ledger-only diff is rejected (even when committed).
d2="$tmp/ledger-only"
init_repo "$d2"
printf -- '- 2026-12-02 foo — deferred\n' >>"$d2/.agents/skills/rt-shared/ledger.md"
git -C "$d2" commit -q -am "chore(ledger): deferred only"
assert_rc "ledger-only rejected" 1 "$d2" "ledger.md"

# 3. Failing `yarn lint` (e.g. ESLint no-control-regex as in #292) is rejected.
d3="$tmp/lint-fail"
init_repo "$d3"
mkdir -p "$d3/bin"
cat >"$d3/bin/fake-yarn" <<'YARN'
#!/usr/bin/env bash
echo "error  Unexpected control character(s) in regular expression  no-control-regex" >&2
exit 1
YARN
chmod +x "$d3/bin/fake-yarn"
printf 'export const x = /[^\\x00-\\x7f]/;\n' >"$d3/backend-cluster/ledger/src/a.ts"
git -C "$d3" commit -q -am "fix(ledger): regex"
assert_rc "yarn lint failure rejected" 1 "$d3" "yarn lint failed in backend-cluster/ledger" "$d3/bin/fake-yarn"

# 4. `yarn lint` mutating tracked files via `eslint --fix` is rejected until committed.
d4="$tmp/lint-mutates"
init_repo "$d4"
mkdir -p "$d4/bin"
cat >"$d4/bin/fake-yarn" <<'YARN'
#!/usr/bin/env bash
printf 'export const x = 2;\n' >src/a.ts
YARN
chmod +x "$d4/bin/fake-yarn"
printf 'export const x = 2\n' >"$d4/backend-cluster/ledger/src/a.ts"
git -C "$d4" commit -q -am "fix(ledger): missing semicolon"
assert_rc "yarn lint autofix mutation rejected" 1 "$d4" "yarn lint modified files in backend-cluster/ledger" "$d4/bin/fake-yarn"

# 5. Passing `yarn lint` + ledger update passes and runs in the touched package dir.
d5="$tmp/lint-pass"
init_repo "$d5"
mkdir -p "$d5/bin"
lint_log="$d5/lint.log"
cat >"$d5/bin/fake-yarn" <<'YARN'
#!/usr/bin/env bash
printf '%s %s\n' "$PWD" "$*" >>"$FAKE_YARN_LOG"
YARN
chmod +x "$d5/bin/fake-yarn"
printf 'export const x = 2;\n' >"$d5/backend-cluster/ledger/src/a.ts"
printf -- '- 2026-12-02 foo — skipped\n' >>"$d5/.agents/skills/rt-shared/ledger.md"
git -C "$d5" commit -q -am "fix(ledger): update x"
(cd "$d5" && FAKE_YARN_LOG="$lint_log" BEANCOUNT_YARN="$d5/bin/fake-yarn" bash scripts/rt-pre-pr-check.sh main >/dev/null)
if ! grep -q "backend-cluster/ledger lint" "$lint_log"; then
  echo "FAIL [yarn lint invocation]: unexpected log: $(cat "$lint_log")" >&2
  exit 1
fi
echo "PASS [yarn lint clean pass + package discovery]"

# 6. Packages without a lint script and fixture/docs files do not invoke yarn lint.
d6="$tmp/skip-nolint"
init_repo "$d6"
mkdir -p "$d6/backend-cluster/ledger/fixtures" "$d6/tools/nolint" "$d6/bin"
printf '{"name":"nolint","scripts":{"test":"echo ok"}}\n' >"$d6/tools/nolint/package.json"
printf 'export const y = 1;\n' >"$d6/tools/nolint/index.ts"
printf 'export const bad = 1;\n' >"$d6/backend-cluster/ledger/fixtures/sample.ts"
cat >"$d6/bin/fail-yarn" <<'YARN'
#!/usr/bin/env bash
echo "should not run yarn lint here" >&2
exit 1
YARN
chmod +x "$d6/bin/fail-yarn"
assert_rc "fixtures and no-lint packages skipped" 0 "$d6" "rt-pre-pr-check: OK" "$d6/bin/fail-yarn"

# 7. Mangled 'Bearer [REDACTED]' in added production source lines is rejected,
#    while test files asserting 'Bearer [REDACTED]' are allowed.
d7="$tmp/redacted-prod"
init_repo "$d7"
mkdir -p "$d7/bin"
cat >"$d7/bin/ok-yarn" <<'YARN'
#!/usr/bin/env bash
exit 0
YARN
chmod +x "$d7/bin/ok-yarn"
printf '// A snapshot is never a Bearer [REDACTED]\nexport const x = 2;\n' >"$d7/backend-cluster/ledger/src/a.ts"
assert_rc "Bearer [REDACTED] in prod source rejected" 1 "$d7" "Bearer [REDACTED]" "$d7/bin/ok-yarn"

d8="$tmp/redacted-test"
init_repo "$d8"
mkdir -p "$d8/bin" "$d8/backend-cluster/ledger/src/__tests__"
cat >"$d8/bin/ok-yarn" <<'YARN'
#!/usr/bin/env bash
exit 0
YARN
chmod +x "$d8/bin/ok-yarn"
printf 'export const want = "Bearer [REDACTED]";\n' >"$d8/backend-cluster/ledger/src/__tests__/a.test.ts"
assert_rc "Bearer [REDACTED] in test source allowed" 0 "$d8" "rt-pre-pr-check: OK" "$d8/bin/ok-yarn"
