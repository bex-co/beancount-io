"""`init --preset --title` follows the hosted setup builder's title rules (w1/449).

A pasted carriage return, form feed or U+2028 failed with exit 1 and Python's
`AssertionError` repr of the whole generated ledger, twice, because upstream's
aligner splits lines on them and its sanity check then disagreed. A line
break, tab or ESC was written into `option "title"` raw, a 250-character
title was accepted where the hosted builder refuses more than 200, and a byte
that is not UTF-8 failed as a raw `UnicodeEncodeError`.
"""

from __future__ import annotations

import json
import subprocess

import pytest
from beancount import loader

from tests.test_init_preset import Path, _bea

_CONTROL = "--title must not contain line breaks or other control characters"
REFUSED = [
    ("Home\rBooks", f"{_CONTROL}; it holds '\\r' at position 4."),
    ("Home\r\nBooks", f"{_CONTROL}; it holds '\\r' at position 4."),
    ("Home\fBooks", f"{_CONTROL}; it holds '\\x0c' at position 4."),
    ("Home\vBooks", f"{_CONTROL}; it holds '\\x0b' at position 4."),
    ("Home\nBooks", f"{_CONTROL}; it holds '\\n' at position 4."),
    ("Home\tBooks\x1b[31m", f"{_CONTROL}; it holds '\\t' at position 4."),
    ("Home\x85Books", f"{_CONTROL}; it holds '\\x85' at position 4."),
    ("T" * 201, "--title must be at most 200 characters."),
    # Counted as the builder's JavaScript counts: an emoji is two units.
    ("\U0001f4b0" * 101, "--title must be at most 200 characters."),
    ("bad\udc85byte", "--title is not valid UTF-8 (byte 0x85 at position 3); re-type it in a UTF-8 terminal."),
]
REFUSED_IDS = ["cr", "crlf", "form-feed", "vertical-tab", "lf", "tab-esc", "nel", "201-chars", "202-units", "not-utf8"]


def _init(tmp_path: Path, books: Path, title: str, *json_flag: str) -> subprocess.CompletedProcess[str]:
    return _bea(
        tmp_path, *json_flag, "--no-input", "init", str(books), "--preset", "personal@1",
        "--currency", "USD", "--date", "2026-01-01", "--title", title,
    )  # fmt: skip


@pytest.mark.parametrize(("title", "said"), REFUSED, ids=REFUSED_IDS)
def test_a_title_the_builder_refuses_is_refused_before_anything_is_created(
    tmp_path: Path, title: str, said: str
) -> None:
    books = tmp_path / "books"
    text = _init(tmp_path, books, title)
    assert text.returncode == 2, text.stdout + text.stderr
    assert f"{said} Nothing was created." in " ".join(text.stderr.split())
    assert "AssertionError" not in text.stderr
    assert not books.exists()

    as_json = _init(tmp_path, books, title, "--json")
    assert as_json.returncode == 2, as_json.stdout + as_json.stderr
    error = json.loads(as_json.stderr)["error"]
    assert error["category"] == "usage"
    assert error["message"] == f"{said} Nothing was created."
    assert not books.exists()


@pytest.mark.parametrize("title", ["T" * 200, "\U0001f4b0" * 100], ids=["200-chars", "200-units"])
def test_a_title_at_the_limit_is_written(tmp_path: Path, title: str) -> None:
    books = tmp_path / "books"
    created = _init(tmp_path, books, title, "--json")
    assert created.returncode == 0, created.stderr or created.stdout

    _, errors, options = loader.load_file(str(books / "main.bean"))
    assert not errors
    assert options["title"] == title


@pytest.mark.parametrize("separator", ["\u2028", "\u2029"], ids=["line-separator", "paragraph-separator"])
def test_a_unicode_separator_is_written_as_typed_and_stays_formatted(tmp_path: Path, separator: str) -> None:
    """Not `Cc`, so the builder writes it; locally it crashed the aligner."""
    books = tmp_path / "books"
    title = f"Home{separator}Books"
    created = _init(tmp_path, books, title, "--json")
    assert created.returncode == 0, created.stderr or created.stdout

    ledger = books / "main.bean"
    assert ledger.read_text(encoding="utf-8").split("\n")[0] == f'option "title" "{title}"'
    _, errors, options = loader.load_file(str(ledger))
    assert not errors
    assert options["title"] == title

    formatted = _bea(tmp_path, "format", "--check", str(ledger))
    assert formatted.returncode == 0, formatted.stdout + formatted.stderr
