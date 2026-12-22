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
  printf '{"name":"ledger","scripts":{"lint":"eslint src --fix"}}\n' >"$dir/backend-cluster/ledger/package.json"
  printf 'export const x = 1;\n' >"$dir/backend-cluster/ledger/src/a.ts"
  git -C "$dir" add .
  git -C "$dir" commit -q -m "base"
  git -C "$dir" checkout -q -b feature
}

assert_rc() {
  local name="$1" want="$2" dir="$3" needle="${4:-}" yarn_bin="${5:-}"
  shift 5 || shift $#
  local out rc=0
  if [ -n "$yarn_bin" ]; then
    out="$(cd "$dir" && BEANCOUNT_YARN="$yarn_bin" bash scripts/rt-pre-pr-check.sh "$@" main 2>&1)" || rc=$?
  else
    out="$(cd "$dir" && bash scripts/rt-pre-pr-check.sh "$@" main 2>&1)" || rc=$?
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

# 2. Any retired routine ledger.md addition/edit is rejected (alone or alongside code).
d2="$tmp/retired-ledger"
init_repo "$d2"
printf 'export const x = 2;\n' >"$d2/backend-cluster/ledger/src/a.ts"
printf -- '- 2026-12-02 foo — deferred\n' >"$d2/.agents/skills/rt-shared/ledger.md"
git -C "$d2" add .
git -C "$d2" commit -q -m "fix(ledger): update with retired ledger"
assert_rc "retired ledger.md rejected" 1 "$d2" "ledger.md"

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

# 5. Passing `yarn lint` passes and runs in the touched package dir.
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
assert_rc "Bearer [REDACTED] in test source allowed" 0 "$d8" "rt-pre-pr-check: OK" "$d8/bin/ok-yarn" --allow-test-only

# 9. A diff that changes only tests is padding: rejected unless the routine's job
#    is the tests themselves and it passes --allow-test-only.
printf '#!/usr/bin/env bash\nexit 0\n' >"$tmp/ok-yarn"
chmod +x "$tmp/ok-yarn"
d9="$tmp/test-only"
init_repo "$d9"
mkdir -p "$(dirname "$d9/backend-cluster/ledger/src/__tests__/a.test.ts")"
printf 'export const pinned = 1;\n' >"$d9/backend-cluster/ledger/src/__tests__/a.test.ts"
git -C "$d9" add .
git -C "$d9" commit -q -m "test: pin an invariant"
assert_rc "test-only diff rejected" 1 "$d9" "changes only tests" "$tmp/ok-yarn"
assert_rc "test-only diff allowed with --allow-test-only" 0 "$d9" "rt-pre-pr-check: OK" "$tmp/ok-yarn" --allow-test-only

# 10. A closed, unmerged bex-agent PR from the past 14 days that touched the same
#     files fails the gate and prints its closing reason. Merged PRs and closed
#     PRs from non-agent branches never count.
make_fake_gh() {
  local dir="$1" fake
  fake="$tmp/fake-gh-$(basename "$1")"
  mkdir -p "$fake"
  cat >"$fake/gh" <<'GH'
#!/usr/bin/env bash
case "$1 $2" in
  "pr list")
    case " $* " in
      *" --state open "*) cat "$FAKE_GH_DIR/open.json" ;;
      *) cat "$FAKE_GH_DIR/closed.json" ;;
    esac
    ;;
  "pr view") echo "Closing: guards an input no caller can send (fake reason for $3)." ;;
  *) exit 1 ;;
esac
GH
  chmod +x "$fake/gh"
  cat >"$fake/closed.json" <<'JSON'
[
  {"number": 41, "title": "fix: refuse X", "mergedAt": null, "headRefName": "bex-agent/ags-old", "files": [{"path": "backend-cluster/ledger/src/a.ts"}]},
  {"number": 42, "title": "fix: merged", "mergedAt": "2026-12-01T00:00:00Z", "headRefName": "bex-agent/ags-merged", "files": [{"path": "backend-cluster/ledger/src/a.ts"}]},
  {"number": 43, "title": "human PR", "mergedAt": null, "headRefName": "feature/human", "files": [{"path": "backend-cluster/ledger/src/a.ts"}]}
]
JSON
  printf '[]\n' >"$fake/open.json"
  git -C "$dir" remote add origin https://github.com/example/repo.git
}

d10="$tmp/rejected"
init_repo "$d10"
make_fake_gh "$d10"
printf 'export const x = 3;\n' >"$d10/backend-cluster/ledger/src/a.ts"
git -C "$d10" commit -q -am "fix: refuse X again"
export FAKE_GH_DIR="$tmp/fake-gh-rejected" RT_GH="$tmp/fake-gh-rejected/gh"
assert_rc "rejected PR overlap fails with its closing reason" 1 "$d10" "fake reason for 41"

# 11. A commit trailer answering the rejected PR passes (and #42/#43 never fire).
d11="$tmp/rejected-answered"
init_repo "$d11"
make_fake_gh "$d11"
printf 'export const x = 3;\n' >"$d11/backend-cluster/ledger/src/a.ts"
git -C "$d11" commit -q -am "fix: refuse X where #41 could not reach

Addresses-closed: #41"
export FAKE_GH_DIR="$tmp/fake-gh-rejected-answered" RT_GH="$tmp/fake-gh-rejected-answered/gh"
assert_rc "answered rejected PR passes" 0 "$d11" "rt-pre-pr-check: OK" "$tmp/ok-yarn"
unset FAKE_GH_DIR RT_GH

# 12. An open bex-agent PR that changes the same production file fails the gate.
#     The run's own PR (same branch) never counts, and an Overlaps-open trailer
#     answers it.
open_pr_repo() {
  local dir="$1" open_json="$2" fake
  init_repo "$dir"
  make_fake_gh "$dir"
  fake="$tmp/fake-gh-$(basename "$dir")"
  printf '[]\n' >"$fake/closed.json"
  printf '%s\n' "$open_json" >"$fake/open.json"
  export FAKE_GH_DIR="$fake" RT_GH="$fake/gh"
}

d12="$tmp/open-overlap"
open_pr_repo "$d12" '[{"number": 50, "title": "fix: refuse X", "headRefName": "bex-agent/ags-open", "files": [{"path": "backend-cluster/ledger/src/a.ts"}]}]'
printf 'export const x = 4;\n' >"$d12/backend-cluster/ledger/src/a.ts"
git -C "$d12" commit -q -am "fix: refuse X another way"
assert_rc "open PR overlap fails" 1 "$d12" "#50 fix: refuse X" "$tmp/ok-yarn"

d13="$tmp/open-own-branch"
open_pr_repo "$d13" '[{"number": 51, "title": "fix: this run", "headRefName": "feature", "files": [{"path": "backend-cluster/ledger/src/a.ts"}]}, {"number": 52, "title": "human PR", "headRefName": "feature/human", "files": [{"path": "backend-cluster/ledger/src/a.ts"}]}]'
printf 'export const x = 4;\n' >"$d13/backend-cluster/ledger/src/a.ts"
git -C "$d13" commit -q -am "fix: refuse X"
assert_rc "own branch and non-agent open PRs never count" 0 "$d13" "rt-pre-pr-check: OK" "$tmp/ok-yarn"

d14="$tmp/open-answered"
open_pr_repo "$d14" '[{"number": 50, "title": "fix: refuse X", "headRefName": "bex-agent/ags-open", "files": [{"path": "backend-cluster/ledger/src/a.ts"}]}]'
printf 'export const x = 4;\n' >"$d14/backend-cluster/ledger/src/a.ts"
git -C "$d14" commit -q -am "fix: a different invariant in X

Overlaps-open: #50"
assert_rc "answered open overlap passes" 0 "$d14" "rt-pre-pr-check: OK" "$tmp/ok-yarn"

# 13. Tests, fixtures and locale catalogs shared with an open PR don't count.
d15="$tmp/open-shared-catalogs"
open_pr_repo "$d15" '[{"number": 53, "title": "fix: copy", "headRefName": "bex-agent/ags-copy", "files": [{"path": "backend-cluster/ledger/src/__tests__/a.test.ts"}, {"path": "dashboard/src/i18n/locales/en.ts"}]}]'
mkdir -p "$d15/backend-cluster/ledger/src/__tests__" "$d15/dashboard/src/i18n/locales"
printf 'export const x = 4;\n' >"$d15/backend-cluster/ledger/src/a.ts"
printf 'export const t = 1;\n' >"$d15/backend-cluster/ledger/src/__tests__/a.test.ts"
printf 'export const en = {};\n' >"$d15/dashboard/src/i18n/locales/en.ts"
git -C "$d15" add .
git -C "$d15" commit -q -m "fix: refuse X with copy"
assert_rc "shared tests and locale catalogs don't overlap" 0 "$d15" "rt-pre-pr-check: OK" "$tmp/ok-yarn"
unset FAKE_GH_DIR RT_GH

# 14. A merge of the base into the branch is refused: rebase instead.
d16="$tmp/merge-commit"
init_repo "$d16"
printf 'export const x = 2;\n' >"$d16/backend-cluster/ledger/src/a.ts"
git -C "$d16" commit -q -am "fix: update x"
git -C "$d16" checkout -q main
printf 'export const y = 1;\n' >"$d16/backend-cluster/ledger/src/b.ts"
git -C "$d16" add .
git -C "$d16" commit -q -m "main moves"
git -C "$d16" checkout -q feature
git -C "$d16" merge -q --no-edit main
assert_rc "merge commit in range rejected" 1 "$d16" "merge commits in main..HEAD" "$tmp/ok-yarn"

# 15. A branch cut from an older base is refused until it is rebased.
d17="$tmp/stale-base"
init_repo "$d17"
printf 'export const x = 2;\n' >"$d17/backend-cluster/ledger/src/a.ts"
git -C "$d17" commit -q -am "fix: update x"
git -C "$d17" checkout -q main
printf 'export const y = 1;\n' >"$d17/backend-cluster/ledger/src/b.ts"
git -C "$d17" add .
git -C "$d17" commit -q -m "main moves"
git -C "$d17" checkout -q feature
assert_rc "stale base rejected" 1 "$d17" "not based on the current main" "$tmp/ok-yarn"
git -C "$d17" rebase -q main
assert_rc "rebased branch passes" 0 "$d17" "rt-pre-pr-check: OK" "$tmp/ok-yarn"
