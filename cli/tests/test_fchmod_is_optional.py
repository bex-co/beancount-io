"""Writing an export does not need ``os.fchmod``.

Windows has no ``os.fchmod``: ``bea price export`` failed there with
``AttributeError: module 'os' has no attribute 'fchmod'`` on the installed-artifact
CI matrix, after the earlier Windows failures were fixed. These tests delete it
from ``os`` and check the writer still gives the file its mode by name.
"""

from __future__ import annotations

import os
import stat
from contextlib import ExitStack
from pathlib import Path

import pytest

from bea_engine.managed_load import _stage_export


def _mode(path: Path) -> int:
    return stat.S_IMODE(path.stat().st_mode)


def test_export_staging_gives_the_staged_copy_its_mode_without_fchmod(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delattr(os, "fchmod")
    with ExitStack() as copies:
        staged, final = _stage_export(tmp_path / "out" / "main.bean", b"; ledger\n", 0o640, [], copies)
        assert staged.read_bytes() == b"; ledger\n"
        assert _mode(staged) == 0o640
        assert final == tmp_path / "out" / "main.bean"


def test_export_staging_still_uses_fchmod_where_it_exists(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[int] = []
    real = os.fchmod
    monkeypatch.setattr(os, "fchmod", lambda fd, mode: (calls.append(mode), real(fd, mode))[1])
    with ExitStack() as copies:
        staged, _ = _stage_export(tmp_path / "out" / "main.bean", b"x\n", 0o600, [], copies)
        assert calls == [0o600]
        assert _mode(staged) == 0o600
