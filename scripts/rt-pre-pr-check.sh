#!/usr/bin/env bash
# rt-pre-pr-check.sh — fast deterministic pre-push / pre-PR gate for bex-agent
# and rt-* routine runs in beancount-io.
#
# Enforces:
#   1. Rejects empty diffs and any retired routine ledger.md additions/edits.
#   2. Runs `yarn lint` in every touched JS/TS package whose package.json
#      defines a "lint" script (dashboard, mobile, backend-cluster/ledger,
#      backend-cluster/backend-v2, backend-cluster/idl/*, etc.), catching
#      ESLint and Knip regressions locally even when a CI workflow omits
#      `yarn lint` (e.g. ci-ledger.yml / ci-backend-parity.yml). Also fails if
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

# owner/repo of a GitHub origin, or nothing (the PR checks below then skip).
github_slug() {
  local origin_url slug
  origin_url="$(git remote get-url origin 2>/dev/null || true)"
  case "$origin_url" in
    *github.com[:/]*)
      slug="${origin_url#*github.com[:/]}"
      printf '%s\n' "${slug%.git}"
      ;;
  esac
}

# A closed, unmerged bex-agent PR from the past 14 days that touched the same
# files was rejected for a reason. Resubmitting the area, narrower or wider,
# must answer that reason: read it, then either drop the change or add a
# commit trailer `Addresses-closed: #N`. Skipped when there is no GitHub
# origin or no working gh (RT_GH overrides the binary, for tests).
rejected_overlaps() {
  local gh_bin="${RT_GH:-gh}" slug since closed acked branch changed_list
  slug="$(github_slug)"
  [ -n "$slug" ] || return 0
  command -v "$gh_bin" >/dev/null 2>&1 || return 0
  since="$(date -u -d '14 days ago' +%F 2>/dev/null || date -u -v-14d +%F)"
  closed="$("$gh_bin" pr list --repo "$slug" --state closed --author app/bex-co \
    --search "closed:>=$since" --limit 100 \
    --json number,title,mergedAt,headRefName,files 2>/dev/null)" || return 0
  [ -n "$closed" ] || return 0
  acked="$(git log --format=%B "$base..HEAD" 2>/dev/null \
    | grep -iE '^Addresses-closed:' | grep -oE '[0-9]+' | tr '\n' ' ' || true)"
  branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || true)"
  changed_list="$(mktemp)"
  printf '%s\n' "$changed" >"$changed_list"
  printf '%s' "$closed" | python3 -c '
import json, sys
changed = {line for line in open(sys.argv[1]).read().splitlines() if line}
acked = set(sys.argv[2].split())
branch = sys.argv[3]
for pr in json.load(sys.stdin):
    head = pr.get("headRefName") or ""
    if pr.get("mergedAt") or not head.startswith("bex-agent/") or head == branch:
        continue
    common = sorted({f["path"] for f in pr.get("files") or []} & changed)
    if common and str(pr["number"]) not in acked:
        print("%d\t%s\t%s" % (pr["number"], pr["title"], ", ".join(common[:5])))
' "$changed_list" "$acked" "$branch" | while IFS="$(printf '\t')" read -r num title files; do
    printf '  #%s %s\n    files: %s\n' "$num" "$title" "$files"
    "$gh_bin" pr view "$num" --repo "$slug" --json comments \
      --jq '.comments[-1].body // "(no closing comment)"' 2>/dev/null \
      | head -c 900 | sed 's/^/    | /'
    printf '\n'
  done
  rm -f "$changed_list"
}

overlaps="$(rejected_overlaps)"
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

open_overlaps() {
  local gh_bin="${RT_GH:-gh}" slug open acked branch changed_list path
  slug="$(github_slug)"
  [ -n "$slug" ] || return 0
  command -v "$gh_bin" >/dev/null 2>&1 || return 0
  open="$("$gh_bin" pr list --repo "$slug" --state open --author app/bex-co \
    --limit 100 --json number,title,headRefName,files 2>/dev/null)" || return 0
  [ -n "$open" ] || return 0
  acked="$(git log --format=%B "$base..HEAD" 2>/dev/null \
    | grep -iE '^Overlaps-open:' | grep -oE '[0-9]+' | tr '\n' ' ' || true)"
  branch="$(git rev-parse --abbrev-ref HEAD 2>/dev/null || true)"
  changed_list="$(mktemp)"
  while IFS= read -r path; do
    if counts_for_open_overlap "$path"; then
      printf '%s\n' "$path"
    fi
  done <<<"$changed" >"$changed_list"
  printf '%s' "$open" | python3 -c '
import json, sys
changed = {line for line in open(sys.argv[1]).read().splitlines() if line}
acked = set(sys.argv[2].split())
branch = sys.argv[3]
for pr in json.load(sys.stdin):
    head = pr.get("headRefName") or ""
    if not head.startswith("bex-agent/") or head == branch:
        continue
    common = sorted({f["path"] for f in pr.get("files") or []} & changed)
    if common and str(pr["number"]) not in acked:
        print("  #%d %s\n    files: %s" % (pr["number"], pr["title"], ", ".join(common[:5])))
' "$changed_list" "$acked" "$branch"
  rm -f "$changed_list"
}

open_hits="$(open_overlaps)"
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
