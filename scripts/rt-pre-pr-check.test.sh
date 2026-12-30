#!/usr/bin/env bash
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/rt-pre-pr-check.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# A fake GitHub, run as gh or as curl. It answers the REST reads of any
# repository from $FAKE_PRS, and refuses everything else as a bex session's gh
# refuses a search. A row of $FAKE_PRS is a bex-co[bot] PR closed unmerged
# today, except for what it says. $FAKE_GITHUB_LOG gets the arguments.
cat >"$tmp/github" <<'PY'
#!/usr/bin/env python3
import datetime, json, os, re, sys

print(*sys.argv[1:], file=open(os.environ.get("FAKE_GITHUB_LOG", os.devnull), "a"))
read = re.search(r"(?:^|api\.github\.com/)repos/[^/]+/[^/]+/([^?]+)\?per_page=100&page=(\d+)(.*)$", sys.argv[-1])
if not read:
    sys.exit("HTTP 403: bex: gh in this session reads only its own repository")
path, page, query = read[1], int(read[2]), read[3]
rows = json.load(open(os.environ["FAKE_PRS"]))
if path == "pulls":
    answer = []
    for row in rows:
        day = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=row.get("days", 0))
        at = day.strftime("%Y-%m-%dT%H:%M:%SZ")
        if "state=" + row.get("state", "closed") + "&" in query:
            answer.append({"number": row["number"], "title": row["title"], "head": {"ref": row["head"]},
                           "user": {"login": row.get("login", "bex-co[bot]")}, "updated_at": at,
                           "closed_at": at, "merged_at": at if row.get("merged") else None})
elif path.startswith("pulls/"):
    answer = [{"filename": f} for row in rows if path == "pulls/%d/files" % row["number"] for f in row["files"]]
else:
    number = path.split("/")[1]
    answer = [{"body": "An earlier comment."},
              {"body": "Closing: guards an input no caller can send (fake reason for %s).\x1b[2J $(touch pwned) `touch pwned`" % number}]
print(json.dumps(answer[(page - 1) * 100:page * 100]))
PY
printf '#!/usr/bin/env bash\necho "HTTP 502: fake outage" >&2\nexit 1\n' >"$tmp/down"
chmod +x "$tmp/github" "$tmp/down"
printf '[]\n' >"$tmp/no-prs.json"
unset GH_REPO
export RT_GH="$tmp/github" RT_CURL="$tmp/down" FAKE_PRS="$tmp/no-prs.json"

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
# pr_repo <dir> <rows> <message>: a branch that changes a.ts, and the PRs GitHub has.
pr_repo() {
  local dir="$1" rows="$2" message="$3"
  init_repo "$dir"
  git -C "$dir" remote add origin https://github.com/example/repo.git
  printf 'export const x = 3;\n' >"$dir/backend-cluster/ledger/src/a.ts"
  git -C "$dir" commit -q -am "$message"
  export FAKE_PRS="$dir.json"
  printf '%s\n' "$rows" >"$FAKE_PRS"
}

rejected='[
  {"number": 41, "title": "fix: refuse X", "head": "bex-agent/ags-old", "files": ["backend-cluster/ledger/src/a.ts"]},
  {"number": 42, "title": "fix: merged", "head": "bex-agent/ags-merged", "merged": true, "files": ["backend-cluster/ledger/src/a.ts"]},
  {"number": 43, "title": "human PR", "head": "feature/human", "login": "someone", "files": ["backend-cluster/ledger/src/a.ts"]},
  {"number": 44, "title": "fix: long ago", "head": "bex-agent/ags-ancient", "days": 16, "files": ["backend-cluster/ledger/src/a.ts"]}
]'
d10="$tmp/rejected"
pr_repo "$d10" "$rejected" "fix: refuse X again"
git -C "$d10" branch -q -m bex-agent/ags-old # a run's own closed PR counts too
assert_rc "rejected PR overlap fails with its closing reason" 1 "$d10" "fake reason for 41" "$tmp/ok-yarn"
assert_rc "a closing comment is printed, never run" 1 "$d10" "for 41).[2J " "$tmp/ok-yarn"
if [ -e "$d10/pwned" ]; then
  echo "FAIL [a closing comment is printed, never run]: it ran" >&2
  exit 1
fi

# 11. A commit trailer answering the rejected PR passes (and #42 to #44 never
#     fire).
d11="$tmp/rejected-answered"
pr_repo "$d11" "$rejected" "fix: refuse X where #41 could not reach

Addresses-closed: #41"
assert_rc "answered rejected PR passes" 0 "$d11" "rt-pre-pr-check: OK" "$tmp/ok-yarn"

# 12. An open bex-agent PR that changes the same production file fails the gate.
#     The run's own PR (same branch) never counts, and an Overlaps-open trailer
#     answers it.
open50='[{"number": 50, "state": "open", "title": "fix: refuse X", "head": "bex-agent/ags-open", "files": ["backend-cluster/ledger/src/a.ts"]}]'
d12="$tmp/open-overlap"
pr_repo "$d12" "$open50" "fix: refuse X another way"
assert_rc "open PR overlap fails" 1 "$d12" "#50 fix: refuse X" "$tmp/ok-yarn"

d13="$tmp/open-own-branch"
pr_repo "$d13" '[{"number": 51, "state": "open", "title": "fix: this run", "head": "bex-agent/ags-own", "files": ["backend-cluster/ledger/src/a.ts"]}, {"number": 52, "state": "open", "title": "human PR", "head": "feature/human", "login": "someone", "files": ["backend-cluster/ledger/src/a.ts"]}]' "fix: refuse X"
git -C "$d13" branch -q -m bex-agent/ags-own
assert_rc "own branch and non-agent open PRs never count" 0 "$d13" "rt-pre-pr-check: OK" "$tmp/ok-yarn"

d14="$tmp/open-answered"
pr_repo "$d14" "$open50" "fix: a different invariant in X

Overlaps-open: #50"
assert_rc "answered open overlap passes" 0 "$d14" "rt-pre-pr-check: OK" "$tmp/ok-yarn"

# 13. Tests, fixtures and locale catalogs shared with an open PR don't count.
d15="$tmp/open-shared-catalogs"
pr_repo "$d15" '[{"number": 53, "state": "open", "title": "fix: copy", "head": "bex-agent/ags-copy", "files": ["backend-cluster/ledger/src/__tests__/a.test.ts", "dashboard/src/i18n/locales/en.ts"]}]' "fix: refuse X with copy"
mkdir -p "$d15/backend-cluster/ledger/src/__tests__" "$d15/dashboard/src/i18n/locales"
printf 'export const t = 1;\n' >"$d15/backend-cluster/ledger/src/__tests__/a.test.ts"
printf 'export const en = {};\n' >"$d15/dashboard/src/i18n/locales/en.ts"
git -C "$d15" add .
git -C "$d15" commit -q -m "fix: the copy of X"
assert_rc "shared tests and locale catalogs don't overlap" 0 "$d15" "rt-pre-pr-check: OK" "$tmp/ok-yarn"

# 13a. In a bex cloud session origin is the platform's Git proxy: GH_REPO names
#      the repository there, and without it the gate reads its own.
d15a="$tmp/session"
pr_repo "$d15a" "$rejected" "fix: refuse X again"
git -C "$d15a" remote set-url origin http://git-proxy.example:8082/git/bmFtZXNwYWNl/c2Vzc2lvbg
GH_REPO=example/repo assert_rc "rejected PR found behind a Git proxy" 1 "$d15a" "fake reason for 41" "$tmp/ok-yarn"
FAKE_PRS="$tmp/no-prs.json" assert_rc "no GH_REPO reads this repository" 0 "$d15a" "rejected bex-agent PRs of bex-co/beancount-io," "$tmp/ok-yarn"

# 13b. Every rejection of the window counts, not the first page of closed PRs.
d15b="$tmp/second-page"
pr_repo "$d15b" "$(python3 -c '
import json
print(json.dumps([{"number": n, "title": "fix: merged", "head": "bex-agent/ags-%d" % n, "merged": True, "files": []} for n in range(200, 330)]
                 + [{"number": 41, "title": "fix: refuse X", "head": "bex-agent/ags-old", "days": 13, "files": ["backend-cluster/ledger/src/a.ts"]}]))')" "fix: refuse X again"
assert_rc "rejected PR on the second page found" 1 "$d15b" "fake reason for 41" "$tmp/ok-yarn"

# 13c. gh that fails or is missing falls back to the public API, without a
#      credential. When that fails too, the checks did not run: never a pass.
fallback_log="$tmp/fallback.log"
for case in "failing:$tmp/down" "missing:$tmp/no-such-gh"; do
  export RT_GH="${case#*:}"
  export RT_CURL="$tmp/github" FAKE_PRS="$d10.json" FAKE_GITHUB_LOG="$fallback_log"
  assert_rc "gh ${case%%:*}: the public API finds the rejected PR" 1 "$d10" "fake reason for 41" "$tmp/ok-yarn"
  FAKE_PRS="$d12.json" assert_rc "gh ${case%%:*}: the public API finds the open PR" 1 "$d12" "#50 fix: refuse X" "$tmp/ok-yarn"
  assert_rc "gh ${case%%:*}: an answered PR passes" 0 "$d11" "read through the public API" "$tmp/ok-yarn"
  export RT_CURL="$tmp/down"
  assert_rc "gh ${case%%:*} and no public API: not a pass" 1 "$d11" "This is not a pass" "$tmp/ok-yarn"
done
if ! grep -q ' https://api.github.com/repos/' "$fallback_log" \
  || grep -iE 'authorization|token|--user|-H' "$fallback_log"; then
  echo "FAIL [the public API is read without a credential]" >&2
  exit 1
fi
echo "PASS [the public API is read without a credential]"
unset FAKE_GITHUB_LOG
export RT_GH="$tmp/github" FAKE_PRS="$tmp/no-prs.json"

# 13d. A base that does not resolve has no commits to check.
rc=0
out="$(cd "$d11" && bash scripts/rt-pre-pr-check.sh origin/gone 2>&1)" || rc=$?
if [ "$rc" -ne 2 ] || [[ "$out" != *"no such base origin/gone"* ]]; then
  echo "FAIL [unknown base refused]: rc=$rc; $out" >&2
  exit 1
fi
echo "PASS [unknown base refused]"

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
