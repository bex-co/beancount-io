"""Where a loaded entry comes from: the write, a line the ledger already had, or a plugin."""

from __future__ import annotations

import re
import unicodedata
from bisect import bisect_left, bisect_right
from collections.abc import Callable, Iterable, Mapping, Sequence
from functools import cached_property, partial
from pathlib import Path
from typing import Any

from bea_engine.query import is_padding

#: The lines that an update takes out of each file, in order, by its resolved path. The lines below each move up.
type Dropped = Mapping[Path, Sequence[int]]


def line_before(dropped: Sequence[int], line: int) -> int:
    """The line that a line of a file was before those `dropped` were taken out of it."""
    return line + bisect_right(range(len(dropped)), line, key=lambda index: dropped[index] - index)


def line_after(dropped: Sequence[int], line: int) -> int:
    """The line that a line of a file is once those `dropped` are taken out of it."""
    return line - bisect_left(dropped, line)


def renumbered(text: str, path: Path, number: Callable[[int], int]) -> str:
    """`text` with each `path:line` in it given the `number` of that line instead."""
    if f"{path}:" not in text:
        return text
    return re.sub(rf"(?<={re.escape(f'{path}:')})\d+", lambda line: str(number(int(line[0]))), text)


class StagedFiles(dict[Path, Path]):
    """The file each staged copy stands for, and the number that a message gives a line of either.

    A message names the line of the file as its reader finds it: as the write
    left it, or, where nothing was written, as it was. An update that drops
    lines numbers the copy otherwise than the file (w1/807).
    """

    def __init__(
        self, files: Mapping[Path, Path], dropped: Dropped | None = None, written: Callable[[], bool] = lambda: True
    ) -> None:
        super().__init__(files)
        self._dropped = {path: lines for path, lines in (dropped or {}).items() if lines}
        self._written = written

    def line(self, path: Path, line: int) -> int:
        """The number to print for a line of the staged copy at `path`, or of the file at `path` as it was."""
        if not (dropped := self._dropped.get(self.get(path, path).resolve()) if self._dropped else None):
            return line
        if path in self:
            return line if self._written() else line_before(dropped, line)
        return line_after(dropped, line) if self._written() else line

    def unstaged(self, text: str) -> str:
        """`text` with each staged copy called by the file it stands for, and the lines of both as they are printed."""
        for path in self._moved:
            text = renumbered(text, path, partial(self.line, path))
        for staged, original in self.items():
            text = text.replace(str(staged), str(original))
        return text

    @cached_property
    def _moved(self) -> list[Path]:
        """The copies, and the files they stand for, whose lines have two numbers."""
        pairs = self.items() if self._dropped else ()
        return [
            path for staged, original in pairs if original.resolve() in self._dropped for path in (staged, original)
        ]


def _rewritten_in_place(original_lines: dict[Path, list[bytes]], written: dict[Path, list[bytes]]) -> set[Path]:
    """The files a write rewrites in place (an update): their original lines no longer stand at their start."""
    rewritten = set()
    for path, lines in written.items():
        kept = original_lines.get(path, [])
        if lines[: len(kept)] != kept:
            rewritten.add(path)
    return rewritten


def _posts_to(entry: Any | None, *, account: str, commodity: str) -> bool:
    """Whether `entry` has a leg on `account` in `commodity`."""
    return entry is not None and any(
        leg.account == account and getattr(leg.units, "currency", None) == commodity for leg in entry.postings
    )


def _described_change(entry: Any, appended: bool, filenames: dict[Path, Path], pads: frozenset[tuple[Any, Any]]) -> str:
    """A transaction a write adds or rewrites, as a hint names it: a pad's padding, or its location and title.

    Only the padding at one of the load's `pads` is a pad's: a transaction
    flagged `P` was called "the proposed pad of" its first leg (w1/618).
    """
    if is_padding(entry, pads):
        pad = entry.postings
        return f"the proposed pad of {pad[0].account} from {pad[1].account} dated {entry.date}"
    title = "".join(f' "{text}"' for text in (entry.payee, entry.narration) if text)
    kind = "the proposed transaction" if appended else f"the transaction rewritten at {_location(entry, filenames)}"
    return f"{kind}{title} dated {entry.date}"


def _proposed_entry(entry: Any, filenames: dict[Path, Path], original_lines: dict[Path, list[bytes]]) -> bool:
    """Whether the entry points into this write's unpersisted append."""
    path = Path(entry.meta.get("filename", ""))
    original = filenames.get(path, path).resolve()
    line = entry.meta.get("lineno")
    return original in original_lines and isinstance(line, int) and line > len(original_lines[original])


def _plugin_origin(
    entry: Any, directive_type: str, filenames: dict[Path, Path], located_lines: dict[Path, list[bytes]]
) -> str | None:
    """Name the plugin behind a synthesized entry; None when the ledger declares it.

    A plugin's entry points either at no file (`<beancount.plugins.close_tree>:0`)
    or at a real line that declares something else (`check_drained` stamps its
    balance with the `close` it checks). Neither is a directive to edit. Text
    this write appends is past the original end of file and is never a plugin's.

    The line is read from `located_lines`, each file as the entry's line
    number reads it: the staged copy is gone by now, and a file an update
    rewrites in place no longer holds the original's lines at the same
    numbers (w1/465).
    """
    from bea_engine.ledger.reader import line_declares

    filename = str(entry.meta.get("filename", ""))
    if filename.startswith("<") and filename.endswith(">"):
        return f"plugin {filename[1:-1]}"
    source = filenames.get(Path(filename), Path(filename))
    lines = located_lines.get(source.resolve())
    lineno = entry.meta.get("lineno")
    if lines is None or not isinstance(lineno, int) or not 1 <= lineno <= len(lines):
        return None
    # The reader drops a byte order mark glued to the first line.
    line = lines[lineno - 1].decode("utf-8", errors="replace")
    if line_declares(line.removeprefix("\ufeff") if lineno == 1 else line, entry.date, directive_type):
        return None
    words = lines[lineno - 1].split()
    kind = words[1].decode() if len(words) > 1 and words[1].isalpha() else "line"
    return f"a plugin reading the {kind} at {_location(entry, filenames)}"


def _within_original(entry: Any, filenames: dict[Path, Path], original_line_counts: dict[Path, int]) -> bool:
    """Whether the entry sits within the ledger's original bytes, so the user can edit it."""
    path = Path(entry.meta.get("filename", ""))
    original = filenames.get(path, path).resolve()
    line = entry.meta.get("lineno")
    return isinstance(line, int) and 1 <= line <= original_line_counts.get(original, 0)


def _lifecycles(entries: list[Any], sources: Iterable[Path] = ()) -> dict[str, list[Any]]:
    """Account lifecycles, retaining written parent closes close_tree removes."""
    from beancount.core.data import Close, Open

    from bea_engine.ledger.reader import _spelled_entries

    lifecycles: dict[str, list[Any]] = {}
    generated_close = False
    for entry in entries:
        if isinstance(entry, Open | Close):
            lifecycles.setdefault(entry.account, []).append(entry)
            generated_close |= isinstance(entry, Close) and str(entry.meta.get("filename", "")).startswith("<")
    if generated_close:
        # close_tree drops a parent's close when the parent itself was never
        # opened. Recover that real remedy from the plugin-free source parse,
        # once for the whole load rather than once per error/import row.
        for source in sources:
            for entry in _spelled_entries(str(source)).values():
                if isinstance(entry, Close):
                    entry = entry._replace(account=unicodedata.normalize("NFC", entry.account))
                    group = lifecycles.setdefault(entry.account, [])
                    if not any(isinstance(other, Close) and other.date == entry.date for other in group):
                        group.append(entry._replace(meta={**entry.meta, "filename": str(source)}))
    return lifecycles


def _location(entry: Any, filenames: Mapping[Path, Path]) -> str:
    """An entry's `file:line`, naming the real file rather than its staged copy, and the line as it is there."""
    files = filenames if isinstance(filenames, StagedFiles) else StagedFiles(filenames)
    return files.unstaged(f"{entry.meta.get('filename', '')}:{entry.meta.get('lineno')}")


def _posting_order(entry: Any) -> list[int]:
    """The lines of a transaction's postings as written. Booking may regroup them by currency."""
    return sorted({at for leg in entry.postings if isinstance(at := (leg.meta or {}).get("lineno"), int)})


def _meta_location(entry: Any) -> tuple[Any, Any]:
    """An entry's `(filename, lineno)` as loaded: a padding transaction carries its pad's."""
    meta = entry.meta or {}
    return meta.get("filename"), meta.get("lineno")
