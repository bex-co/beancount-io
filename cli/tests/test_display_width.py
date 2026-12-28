"""`display_width` and `pad` count terminal columns, not code points."""

from __future__ import annotations

from bea_engine.display_width import display_width, pad


def test_wide_and_zero_width_characters_take_their_terminal_columns() -> None:
    assert display_width("日本語") == 6
    assert display_width("é") == 1
    assert display_width("a​b") == 2
    assert pad("日", 4) == "日  "
