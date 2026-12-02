#!/usr/bin/env bash
# rt-pre-pr-check.sh — fast deterministic pre-push / pre-PR gate for bex-agent
# and rt-* routine runs in beancount-io.
#
# Enforces:
#   1. Rejects empty diffs and ledger-only diffs (never open ledger-only PRs).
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
# Usage: bash scripts/rt-pre-pr-check.sh [<base-ref>]   (default: origin/main)
set -euo pipefail

base="${1:-origin/main}"
root="$(git rev-parse --show-toplevel)"
cd "$root"

collect_changed_files() {
  {
    if git rev-parse --verify --quiet "$base" >/dev/null 2>&1; then
      git diff --name-only --diff-filter=ACMRTUXB "$base...HEAD" 2>/dev/null || true
    fi
    git diff --name-only --diff-filter=ACMRTUXB --cached 2>/dev/null || true
    git diff --name-only --diff-filter=ACMRTUXB 2>/dev/null || true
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

non_ledger=""
while IFS= read -r path; do
  case "$path" in
    .claude/skills/*/ledger.md | .agents/skills/*/ledger.md | */rt-shared/ledger.md) ;;
    *) non_ledger="${non_ledger}${path}"$'\n' ;;
  esac
done <<<"$changed"

if [ -z "$non_ledger" ]; then
  echo "rt-pre-pr-check: FAIL — diff modifies only routine ledger.md files. Never commit or open a PR for ledger-only updates (even Deferred entries)." >&2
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

# 4. Agent guidance & skills checks when touched (skip slow customer-skill CI
# when the only skill file touched is routine ledger.md).
guidance_touched=0
skills_touched=0
while IFS= read -r path; do
  case "$path" in
    .claude/skills/*/ledger.md | .agents/skills/*/ledger.md | */rt-shared/ledger.md) continue ;;
  esac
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
