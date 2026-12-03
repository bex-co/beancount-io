"""A plugin-slowed load is cached even when the wall clock steps back during it (w1/462).

The cache tests make a small ledger slow enough to cache with a ledger plugin
that sleeps 1.05 s, and Beancount times the load with `time.time()`: a wall
clock stepped back by more than the 50 ms margin left the load uncached
(w1/461). This is the premise they rest on: with `MONOTONIC_LOAD_CLOCK` on the
engine's `PYTHONPATH`, the second the plugin adds is a second as Beancount
measures it.
"""

from __future__ import annotations

from pathlib import Path

import pytest
from typer.testing import CliRunner

from cli.engine import launch
from cli.main import app

# The wall clock steps back, further than the sleep's margin, after the loader
# has read it and before it reads it again.
STEPPING_PLUGIN = """\
import time

__plugins__ = ["slow"]


def slow(entries, options_map):
    wall = time.time
    time.time = lambda: wall() - 0.2
    time.sleep(1.05)
    return entries, []
"""
LEDGER = 'option "insert_pythonpath" "TRUE"\nplugin "w1_462_slow"\n2000-01-01 open Assets:Bank USD\n'


@pytest.mark.usefixtures("monotonic_load_clock")
def test_a_plugin_slowed_load_is_cached_when_the_wall_clock_steps_back_during_it(tmp_path: Path) -> None:
    (tmp_path / "w1_462_slow.py").write_text(STEPPING_PLUGIN)
    ledger = tmp_path / "main.bean"
    ledger.write_text(LEDGER)

    listed = CliRunner().invoke(app, ["--file", str(ledger), "list", "open"])

    assert listed.exit_code == 0, listed.output
    assert "Assets:Bank" in listed.output
    cache = Path(launch.load_cache_pattern(ledger).format(filename=ledger.name))
    assert cache.exists(), "a wall-clock step decided whether the load was cached"
