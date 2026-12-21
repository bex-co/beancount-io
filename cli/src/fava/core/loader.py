from __future__ import annotations

from pathlib import Path
from typing import TYPE_CHECKING

from ..beans.load import load_uncached


if TYPE_CHECKING:
    from ..beans.types import LoaderResult


def load_file(path: str | Path) -> LoaderResult:
    """Load a local Beancount file."""
    return load_uncached(str(path), is_encrypted=False)
