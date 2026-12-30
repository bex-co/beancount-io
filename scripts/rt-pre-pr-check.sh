#!/usr/bin/env bash
# rt-pre-pr-check.sh — fast deterministic pre-push / pre-PR gate for bex-agent
# and rt-* routine runs in beancount-io.
#
# Enforces:
#   1. Rejects empty diffs and any retired routine ledger.md additions/edits.
#   2. Runs `yarn lint` in every touched JS/TS package whose package.json
#      defines a "lint" script (dashboard, mobile, backend-cluster/ledger,
#      backend-cluster/backend-v2, backend-cluster/idl/*, etc.), catching
#      ESLint and Knip regressions before CI does. Also fails if
#      `eslint --fix` mutates files in place so fixes are reviewed and committed.
#   3. Rejects mangled agent-redactor artifacts in newly added production
#      source lines.
#   4. Validates agent guidance / skills when touched, runs shellcheck on
#      touched shell scripts when available, and runs scripts/scan-secrets.py
#      when gitleaks is available.
#
# Usage: bash scripts/rt-pre-pr-check.sh [--allow-test-only] [<base-ref>]   (default: origin/main)
set -euo pipefail

allow_test_only=0
base=""
for arg in "$@"; do
  case "$arg" in
    --allow-test-only) allow_test_only=1 ;;
    -*)
      echo "rt-pre-pr-check: unknown flag $arg" >&2
      exit 2
      ;;
    *) base="$arg" ;;
  esac
done
base="${base:-origin/main}"
root="$(git rev-parse --show-toplevel)"
cd "$root"

collect_changed_files() {
  local filter="${1:-ACMRTUXB}"
  {
    if git rev-parse --verify --quiet "$base" >/dev/null 2>&1; then
      git diff --name-only --diff-filter="$filter" "$base...HEAD" 2>/dev/null || true
    fi
    git diff --name-only --diff-filter="$filter" --cached 2>/dev/null || true
    git diff --name-only --diff-filter="$filter" 2>/dev/null || true
    git ls-files --others --exclude-standard 2>/dev/null || true
  } | awk 'NF' | LC_ALL=C sort -u
}

# Walk up from a repo-relative file path to find the nearest ancestor directory
# (within $root) containing the marker file (e.g. package.json).
find_nearest_root() {
  local path="$1" marker="$2"
  local dir
  dir="$(dirname "$path")"
  while true; do
    if [ -f "$root/$dir/$marker" ]; then
      printf '%s\n' "$dir"
      return 0
    fi
    if [ "$dir" = "." ] || [ "$dir" = "/" ]; then
      return 1
    fi
    dir="$(dirname "$dir")"
  done
}

is_non_prod_fixture() {
  local p="$1"
  case "$p" in
    */testdata/* | testdata/* | */fixtures/* | fixtures/* | docs/*) return 0 ;;
    *) return 1 ;;
  esac
}

is_test_source() {
  local p="$1"
  local base_name
  base_name="$(basename "$p")"
  case "$p" in
    */__tests__/* | __tests__/* | */test/* | test/* | */tests/* | tests/*) return 0 ;;
  esac
  case "$base_name" in
    *_test.* | *.test.* | *.spec.* | test_*.*) return 0 ;;
    *) return 1 ;;
  esac
}

package_has_lint_script() {
  local pkg_json="$1"
  python3 -c 'import json, sys; d = json.load(open(sys.argv[1], encoding="utf-8")); sys.exit(0 if isinstance(d.get("scripts"), dict) and "lint" in d["scripts"] else 1)' "$pkg_json"
}

redacted_needle="Bearer "'[REDACTED]'

check_redacted_artifact() {
  local path="$1"
  if git ls-files --error-unmatch "$path" >/dev/null 2>&1 && git rev-parse --verify --quiet "$base" >/dev/null 2>&1; then
    local merge_base
    merge_base="$(git merge-base "$base" HEAD 2>/dev/null || printf '%s' "$base")"
    git diff -U0 "$merge_base" -- "$path" 2>/dev/null \
      | awk '/^\+[^+]/ { print substr($0, 2) }' \
      | grep -F "$redacted_needle" || true
  else
    grep -F "$redacted_needle" "$path" || true
  fi
}

if ! git rev-parse --verify --quiet "$base" >/dev/null; then
  echo "rt-pre-pr-check: no such base $base" >&2
  exit 2
fi

changed="$(collect_changed_files)"
if [ -z "$changed" ]; then
  echo "rt-pre-pr-check: no changed files relative to $base — nothing to ship (valid empty run)." >&2
  exit 1
fi

retired_ledgers=()
while IFS= read -r path; do
  case "$path" in
    .claude/skills/*/ledger.md | .agents/skills/*/ledger.md | */rt-shared/ledger.md)
      retired_ledgers+=("$path")
      ;;
  esac
done <<<"$changed"

if [ "${#retired_ledgers[@]}" -gt 0 ]; then
  echo "rt-pre-pr-check: FAIL — routine ledger.md files are retired (use git history instead). Remove additions/edits to:" >&2
  printf '  %s\n' "${retired_ledgers[@]}" >&2
  exit 1
fi

# A routine that finds no bug ships nothing. A diff whose every changed path is
# a test is padding unless the routine's job is the tests themselves
# (rt-prune-useless-tests, rt-useless-test-pruner, rt-flaky-test-fixer), which
# pass --allow-test-only.
is_test_only_path() {
  local p="$1"
  is_test_source "$p" && return 0
  case "$p" in
    */testdata/* | testdata/* | */fixtures/* | fixtures/*) return 0 ;;
    *) return 1 ;;
  esac
}

if [ "$allow_test_only" = 0 ]; then
  only_tests=1
  while IFS= read -r path; do
    if ! is_test_only_path "$path"; then
      only_tests=0
      break
    fi
  done <<<"$(collect_changed_files ACDMRTUXB)"
  if [ "$only_tests" = 1 ]; then
    echo "rt-pre-pr-check: FAIL — this diff changes only tests:" >&2
    printf '%s\n' "$changed" | sed 's/^/  /' >&2
    echo "  A run that finds no real bug ships nothing: discard the tests and end with no commit and no PR." >&2
    echo "  Only routines whose job is the tests themselves pass --allow-test-only." >&2
    exit 1
  fi
fi

# Ship from a fresh rebase onto the base, never from a merge of it: every
# commit in base..HEAD must be this run's own work on top of the current base.
# A merge of main into the branch, or a branch cut from an older main, carries
# commits that are not the change under review (a copy of a commit main
# already has, #551; a base main later reverted, #530), and the diff, the
# overlap checks below and CI all read the wrong base.
if git rev-parse --verify --quiet "$base" >/dev/null 2>&1; then
  if [ -n "$(git rev-list --merges "$base..HEAD" 2>/dev/null || true)" ]; then
    echo "rt-pre-pr-check: FAIL — merge commits in $base..HEAD:" >&2
    git log --merges --format='  %h %s' "$base..HEAD" >&2
    echo "  Rebase onto $base instead of merging it in: git rebase $base" >&2
    exit 1
  fi
  if ! git merge-base --is-ancestor "$base" HEAD 2>/dev/null; then
    echo "rt-pre-pr-check: FAIL — HEAD is not based on the current $base. Rebase onto it first: git rebase $base" >&2
    exit 1
  fi
fi

# owner/repo of the repository whose PRs are read below. In a bex cloud session
# origin is the platform's Git proxy, which names no repository, and GH_REPO
# does: while this read only origin, both checks skipped there in silence.
github_slug() {
  local origin_url slug="${GH_REPO:-bex-co/beancount-io}"
  origin_url="$(git remote get-url origin 2>/dev/null || true)"
  case "$origin_url" in
    *github.com[:/]*)
      slug="${origin_url#*github.com[:/]}"
      slug="${slug%.git}"
      ;;
  esac
  printf '%s\n' "${slug#github.com/}"
}

# pr_overlaps <closed|open> <trailer> reads changed paths on stdin and prints
# the bex-agent PRs that touch them and that no commit line `<trailer>: #N`
# answers: the open ones, or those closed unmerged in the past 14 days with
# their closing comment. It fails when GitHub did not answer, so that a check
# that did not run is never a pass.
#
# It sends only REST reads of the one repository. A session's gh refuses
# GitHub search with HTTP 403, and `gh pr list` searches when it is given
# --author or --search. When gh is missing or fails, the public API answers
# the same reads without a credential, 60 an hour. RT_GH and RT_CURL replace
# the binaries, for tests. What people wrote on GitHub is only ever printed.
pr_overlaps() {
  local state="$1" trailer="$2" acked branch
  acked="$(git log --format=%B "$base..HEAD" 2>/dev/null \
    | grep -iE "^$trailer:" | grep -oE '[0-9]+' | tr '\n' ' ' || true)"
  branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || true)"
  python3 -c '
import datetime, json, subprocess, sys, time

state, repo, branch, acked, gh, curl = sys.argv[1:]
changed = set(sys.stdin.read().splitlines())
since = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=14)).strftime("%Y-%m-%d")
sources = [
    ("gh", [gh, "api"], "repos/"),
    ("the public API", [curl, "-fsS", "--max-time", "30"], "https://api.github.com/repos/"),
]
problems = []

def printable(text):
    return "".join(c for c in text.expandtabs() if c == "\n" or c.isprintable())

def get(path):
    while sources:
        name, command, prefix = sources[0]
        for pause in (1, 0):
            try:
                run = subprocess.run(command + [prefix + repo + "/" + path],
                                     stdin=subprocess.DEVNULL, capture_output=True, timeout=60)
                if run.returncode == 0:
                    return json.loads(run.stdout)
                problem = printable(run.stderr.decode(errors="replace")).strip()
            except (OSError, ValueError, subprocess.TimeoutExpired) as error:
                problem = str(error)
            time.sleep(pause)
        problems.append("  %s: %s" % (name, problem))
        del sources[0]
    sys.exit("\n".join(problems))

def pages(path, query="", enough=lambda batch: False):
    rows, page = [], 1
    while True:
        batch = get("%s?per_page=100&page=%d%s" % (path, page, query))
        rows += batch
        if len(batch) < 100 or enough(batch):
            return rows
        page += 1

# Newest update first: a PR closed in the window was updated in it.
prs = pages("pulls", "&state=%s&sort=updated&direction=desc" % state,
            lambda batch: state == "closed" and batch[-1]["updated_at"] < since)
read = 0
for pr in prs:
    number, head = pr["number"], pr["head"]["ref"]
    if not head.startswith("bex-agent/") or (pr["user"] or {}).get("login") != "bex-co[bot]":
        continue
    if state == "open" and head == branch:
        continue
    if state == "closed" and (pr["merged_at"] or pr["closed_at"] < since):
        continue
    read += 1
    if str(number) in acked.split():
        continue
    common = sorted({f["filename"] for f in pages("pulls/%d/files" % number)} & changed)
    if not common:
        continue
    print("  #%d %s\n    files: %s" % (number, printable(pr["title"]), ", ".join(common[:5])))
    if state == "closed":
        comments = pages("issues/%d/comments" % number)
        reason = comments[-1]["body"] if comments else "(no closing comment)"
        print("\n".join("    | " + line for line in printable(reason[:900]).splitlines()) + "\n")
print("rt-pre-pr-check: compared with %d %s bex-agent PRs of %s, read through %s"
      % (read, "open" if state == "open" else "rejected", repo, sources[0][0]), file=sys.stderr)
' "$state" "$(github_slug)" "$branch" "$acked" "${RT_GH:-gh}" "${RT_CURL:-curl}"
}

fail_unchecked() {
  echo "rt-pre-pr-check: FAIL — the check against $1 bex-agent PRs did not run, because GitHub did not answer (above). This is not a pass." >&2
  echo "  Run the gate again. While it fails like this, open no PR: report the error and end the run." >&2
  exit 1
}

# A closed, unmerged bex-agent PR from the past 14 days that touched the same
# files was rejected for a reason. Resubmitting the area, narrower or wider,
# must answer that reason: read it, then either drop the change or add a
# commit trailer `Addresses-closed: #N`. The run's own closed PR counts too.
overlaps="$(pr_overlaps closed Addresses-closed <<<"$changed")" || fail_unchecked "rejected"
if [ -n "$overlaps" ]; then
  echo "rt-pre-pr-check: FAIL — closed, unmerged bex-agent PRs from the past 14 days touched the same files. Each was rejected for a reason:" >&2
  printf '%s\n' "$overlaps" >&2
  echo "  A rejected approach stays rejected, narrower or wider redos included. If this diff repeats one, drop it and ship nothing." >&2
  echo "  If it is a different finding, or it removes the reason that PR was closed, add a commit trailer 'Addresses-closed: #<n>' and say how in the PR body." >&2
  exit 1
fi

# An open bex-agent PR that changes the same production files is the same
# finding (a duplicate, as #539 was of #546) or a second change for triage to
# untangle from it. Wait for triage or pick another target. A genuinely
# different finding carries a commit trailer `Overlaps-open: #N` and the PR
# body says why. Tests, fixtures and locale catalogs don't count: unrelated
# fixes share them routinely. The run's own PR (same branch) never counts.
counts_for_open_overlap() {
  local p="$1"
  is_test_only_path "$p" && return 1
  case "$p" in
    */locales/* | */translations/* | */i18n/*) return 1 ;;
  esac
  return 0
}

open_hits="$(while IFS= read -r path; do
  if counts_for_open_overlap "$path"; then
    printf '%s\n' "$path"
  fi
done <<<"$changed" | pr_overlaps open Overlaps-open)" || fail_unchecked "open"
if [ -n "$open_hits" ]; then
  echo "rt-pre-pr-check: FAIL — open bex-agent PRs already change these production files:" >&2
  printf '%s\n' "$open_hits" >&2
  echo "  The same finding is a duplicate: drop it and ship nothing, or pick another target while triage handles the open PR." >&2
  echo "  If it is a different finding, add a commit trailer 'Overlaps-open: #<n>' and say in the PR body why it is distinct." >&2
  exit 1
fi

fail=0

# 1. Mandatory `yarn lint` in every touched JS/TS package (discovered via nearest package.json).
js_files=()
while IFS= read -r path; do
  base_name="$(basename "$path")"
  case "$base_name" in
    *.ts | *.tsx | *.js | *.jsx | *.mjs | *.cjs | *.mts | *.cts | package.json | eslint.config.* | tsconfig*.json | knip.json | knip.jsonc)
      if [ -f "$path" ] && ! is_non_prod_fixture "$path"; then
        js_files+=("$path")
      fi
      ;;
  esac
done <<<"$changed"

if [ "${#js_files[@]}" -gt 0 ]; then
  js_pkgs=()
  while IFS= read -r pkg_dir; do
    [ -n "$pkg_dir" ] && js_pkgs+=("$pkg_dir")
  done < <(
    for f in "${js_files[@]}"; do
      find_nearest_root "$f" "package.json" || true
    done | LC_ALL=C sort -u
  )

  yarn_bin="${BEANCOUNT_YARN:-yarn}"
  for pkg_dir in "${js_pkgs[@]}"; do
    if ! package_has_lint_script "$root/$pkg_dir/package.json"; then
      continue
    fi
    before_state="$(git status --porcelain -- "$pkg_dir"; git diff -- "$pkg_dir")"
    if ! (cd "$root/$pkg_dir" && "$yarn_bin" lint); then
      echo "rt-pre-pr-check: FAIL — yarn lint failed in $pkg_dir" >&2
      fail=1
      continue
    fi
    after_state="$(git status --porcelain -- "$pkg_dir"; git diff -- "$pkg_dir")"
    if [ "$before_state" != "$after_state" ]; then
      echo "rt-pre-pr-check: FAIL — yarn lint modified files in $pkg_dir (eslint --fix); review and commit the lint fixes, then re-run scripts/rt-pre-pr-check.sh" >&2
      fail=1
    fi
  done
fi

# 2. Catch mangled agent-redactor artifacts in added production source lines.
redacted_hits=()
while IFS= read -r path; do
  case "$path" in
    *.ts | *.tsx | *.js | *.jsx | *.mjs | *.cjs | *.mts | *.cts | *.py | *.sh)
      if [ -f "$path" ] && ! is_non_prod_fixture "$path" && ! is_test_source "$path"; then
        if [ -n "$(check_redacted_artifact "$path")" ]; then
          redacted_hits+=("$path")
        fi
      fi
      ;;
  esac
done <<<"$changed"

if [ "${#redacted_hits[@]}" -gt 0 ]; then
  printf "rt-pre-pr-check: FAIL — literal '%s' found in added production source lines:\n" "$redacted_needle" >&2
  printf '  %s\n' "${redacted_hits[@]}" >&2
  printf '%s\n' "  Upstream agent redactors (e.g. muse's (?i)\\bBearer\\s+[^\\s,;]+) rewrite ordinary English like 'bearer token.' into '${redacted_needle}'. Rephrase before pushing." >&2
  fail=1
fi

# 3. Shell scripts (when shellcheck is installed).
sh_files=()
while IFS= read -r path; do
  case "$path" in
    *.sh) [ -f "$path" ] && sh_files+=("$path") ;;
  esac
done <<<"$changed"

if [ "${#sh_files[@]}" -gt 0 ] && command -v shellcheck >/dev/null 2>&1; then
  if ! shellcheck "${sh_files[@]}"; then
    echo "rt-pre-pr-check: FAIL — shellcheck failed" >&2
    fail=1
  fi
fi

# 4. Agent guidance & skills checks when touched.
guidance_touched=0
skills_touched=0
while IFS= read -r path; do
  case "$path" in
    AGENTS.md | */AGENTS.md | .claude/* | .agents/skills/* | skills/*) guidance_touched=1 ;;
  esac
  case "$path" in
    .agents/skills/* | skills/*) skills_touched=1 ;;
  esac
done <<<"$changed"

if [ "$guidance_touched" = 1 ] && [ -f "$root/scripts/check-agent-guidance.py" ]; then
  if ! python3 "$root/scripts/check-agent-guidance.py"; then
    echo "rt-pre-pr-check: FAIL — check-agent-guidance.py failed" >&2
    fail=1
  fi
fi

if [ "$skills_touched" = 1 ] && [ -f "$root/scripts/skills/ci-check.py" ]; then
  if ! python3 "$root/scripts/skills/ci-check.py"; then
    echo "rt-pre-pr-check: FAIL — scripts/skills/ci-check.py failed" >&2
    fail=1
  fi
fi

# 5. Secret scan when gitleaks is available.
if command -v gitleaks >/dev/null 2>&1 && [ -f "$root/scripts/scan-secrets.py" ]; then
  if ! python3 "$root/scripts/scan-secrets.py"; then
    echo "rt-pre-pr-check: FAIL — scan-secrets.py detected potential secrets" >&2
    fail=1
  fi
fi

if [ "$fail" -ne 0 ]; then
  exit 1
fi
echo "rt-pre-pr-check: OK"
