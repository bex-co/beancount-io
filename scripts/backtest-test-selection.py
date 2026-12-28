#!/usr/bin/env python3
"""Would test-changed.py have picked the CLI tests that past fixes needed?

    python3 scripts/backtest-test-selection.py [COMMITS]

For each recent commit that changed `cli/src` and an existing test, selects from
the source files alone, with the history that preceded the commit, and counts how
many of those tests the selection holds. Run it before narrowing the selection.

2026-12, 131 commits: `direct` alone held 74% of them, with `history` 98%, so
`history` tests stay in every push. Tests changed beside a source file are what
history learns from, so this flatters `history`; it does not flatter `direct`.
"""

from __future__ import annotations

import importlib.util
import statistics
import sys
from pathlib import Path

spec = importlib.util.spec_from_file_location("test_changed", Path(__file__).with_name("test-changed.py"))
changed = importlib.util.module_from_spec(spec)
spec.loader.exec_module(changed)


def main() -> int:
    limit = sys.argv[1] if len(sys.argv) > 1 else "60"
    paths = changed.git("ls-files", "--", "cli/tests").splitlines()
    tests = {p: (changed.ROOT / p).read_text() for p in paths if changed.CLI_TEST.match(p)}
    held = {"direct": 0, "direct+history": 0}
    sizes: dict[str, list[int]] = {stage: [] for stage in held}
    needed = 0
    for sha in changed.git("log", "--no-merges", "--format=%H", f"-{limit}", "--", "cli/src").split():
        parent = f"{sha}~1"
        files = changed.git("diff", "--name-only", "--no-renames", parent, sha).splitlines()
        sources = [f for f in files if f.startswith("cli/src/") and f.endswith(".py")]
        # A test the commit added has no history to be found by.
        existed = set(changed.git("ls-tree", "-r", "--name-only", parent, "--", "cli/tests").splitlines())
        wanted = set(files) & existed & tests.keys()
        related = changed.cochanged(parent)
        direct = changed.direct_cli(sources, tests)
        history = set().union(*(related.get(source, set()) for source in sources)) & tests.keys()
        needed += len(wanted)
        for stage, chosen in (("direct", direct), ("direct+history", direct | history)):
            held[stage] += len(wanted & chosen)
            sizes[stage].append(len(chosen))
    for stage, count in held.items():
        print(f"{stage}: {count}/{needed} needed tests, median {statistics.median(sizes[stage]):.0f} of {len(tests)} files")
    return 0


if __name__ == "__main__":
    sys.exit(main())
