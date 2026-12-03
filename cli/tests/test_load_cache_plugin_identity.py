"""Plugin and helper identity for the engine load cache is by content, not mtime.

Beancount keys its cache on files' exact mtime and size, and the engine's own
record did the same for plugin files — so on a filesystem whose reported
mtime wobbles for an unchanged file (guest/host clock skew moves it by
sub-millisecond amounts between processes), the first load recorded one
reading and every later load dropped the cache and parsed again. Identity is
the files' bytes, which only change when the file does.
"""

from __future__ import annotations

import os
from pathlib import Path

from bea_engine.managed_load import (
    _digest,
    _helpers_changed,
    _plugin_fingerprint,
)


def test_digest_survives_mtime_wobble(tmp_path: Path) -> None:
    plugin = tmp_path / "wobble_plugin.py"
    plugin.write_text("x = 1\n")
    before = _digest(str(plugin))
    assert before is not None
    changed = before[0] + 1_000_000
    os.utime(plugin, ns=(changed, changed))
    assert _digest(str(plugin)) == before


def test_digest_changes_with_content(tmp_path: Path) -> None:
    plugin = tmp_path / "edited_plugin.py"
    plugin.write_text("x = 1\n")
    before = _digest(str(plugin))
    plugin.write_text("x = 2\n")
    assert _digest(str(plugin)) != before


def test_helpers_changed_ignores_mtime_wobble(tmp_path: Path) -> None:
    plugin = tmp_path / "wobble_helper.py"
    plugin.write_text("x = 1\n")
    identity = _digest(str(plugin))
    assert identity is not None
    changed = identity[0] + 1_000_000
    os.utime(plugin, ns=(changed, changed))
    assert _helpers_changed([[str(plugin), identity]]) is False


def test_fingerprint_ignores_mtime_wobble(tmp_path: Path, monkeypatch) -> None:
    plugin = tmp_path / "wobble_fingerprint_plugin.py"
    plugin.write_text("x = 1\n")
    monkeypatch.syspath_prepend(str(tmp_path))
    name = plugin.stem
    before = _plugin_fingerprint([name], [str(tmp_path)])
    changed = before[0][2][0] + 1_000_000
    os.utime(plugin, ns=(changed, changed))
    assert _plugin_fingerprint([name], [str(tmp_path)]) == before
