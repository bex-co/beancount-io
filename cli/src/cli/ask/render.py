"""How an `ask` answer reaches the terminal: Markdown that hides none of its text."""

from __future__ import annotations

import re
import shutil
import sys
from typing import Any, ClassVar

from markdown_it.token import Token
from rich.cells import cell_len
from rich.console import Console, JustifyMethod
from rich.markdown import Heading, HorizontalRule, Markdown, TableElement
from rich.segment import Segment, SegmentLines
from rich.text import Text

from cli.utils import inert_text


def _neutralize(tokens: list[Any]) -> None:
    """Escape what the parser decoded, so no control reaches the screen raw.

    `inert_text` runs on the Markdown source, but markdown-it then decodes
    character references back into the characters just escaped: `&#x202E;`
    arrived on the terminal as a raw bidi override (w5/739). Every decoded
    text field and link attribute is neutralized instead; benign entities
    such as `&amp;` still render as the character they name.
    """
    for token in tokens:
        if token.content:
            token.content = inert_text(token.content)
        attrs = token.attrs or {}
        for key, value in attrs.items():
            if isinstance(value, str) and value:
                attrs[key] = inert_text(value)
        if token.children:
            _neutralize(token.children)


def _link_targets(tokens: list[Any]) -> set[tuple[str, str]]:
    """The (href, title) of every link, to tell used reference definitions apart."""
    targets = set()
    for token in tokens:
        if token.type == "link_open":
            attrs = token.attrs or {}
            targets.add((attrs.get("href", ""), attrs.get("title", "")))
        if token.children:
            targets.update(_link_targets(token.children))
    return targets


def _splice_titles(tokens: list[Any]) -> None:
    """Show each link's title at the link, where Rich would otherwise drop it."""
    for token in tokens:
        children = token.children
        if not children:
            continue
        spliced: list[Any] = []
        index = 0
        while index < len(children):
            child = children[index]
            spliced.append(child)
            if child.type == "link_open" and (child.attrs or {}).get("title"):
                title = Token("text", "", 0)
                title.content = f' "{child.attrs["title"]}"'
                title.level = child.level + 1
                depth = index + 1
                while depth < len(children):
                    closer = children[depth]
                    if closer.type == "link_close" and closer.level == child.level:
                        break
                    spliced.append(closer)
                    depth += 1
                spliced.append(title)
                index = depth - 1  # The outer step lands back on the closer.
            index += 1
        token.children = spliced


def _unused_definitions(source: str, env: dict[str, Any], used: set[tuple[str, str]]) -> list[str]:
    """The source lines of reference definitions no link points at.

    markdown-it emits no tokens for `[label]: url "title"` lines, so an
    answer that only defines references printed nothing of them (w5/739).
    The definer's own lines are sliced back out by the stored line map.
    """
    lines = source.split("\n")
    unused = []
    for _label, reference in (env.get("references") or {}).items():
        if (reference.get("href", ""), reference.get("title", "")) in used:
            continue
        start, end = reference["map"]
        unused.extend(lines[start:end])
    return unused


def _keep_line_breaks(tokens: list[Any]) -> None:
    """Break a paragraph where the model broke it, not where a width would (w1/531)."""
    for token in tokens:
        for child in token.children or []:
            if child.type == "softbreak":
                child.type = "hardbreak"


def _fenced(lines: list[str]) -> str:
    """The lines as a literal block no Markdown construct inside can reopen."""
    longest = max((len(match.group(0)) for line in lines for match in re.finditer(r"`+", line)), default=0)
    fence = "`" * max(3, longest + 1)
    return f"\n{fence}text\n" + "\n".join(lines) + f"\n{fence}\n"


class _FoldingTableElement(TableElement):
    """A Markdown table whose cells fold instead of cutting with `…` (w5/750)."""

    def __rich_console__(self, console: Any, options: Any) -> Any:
        from rich.table import Table

        for renderable in super().__rich_console__(console, options):
            if isinstance(renderable, Table):
                for column in renderable.columns:
                    column.overflow = "fold"
            yield renderable


class _AnswerMarkdown(Markdown):
    """Rich Markdown that never drops a table cell's characters (w5/750)."""

    elements = {**Markdown.elements, "table_open": _FoldingTableElement}


class _LeftHeading(Heading):
    """A heading where it starts: centered in a file, it is padding nobody wrote (w1/531)."""

    LEVEL_ALIGN: ClassVar[dict[str, JustifyMethod]] = {tag: "left" for tag in Heading.LEVEL_ALIGN}


class _ShortRule(HorizontalRule):
    """A thematic break written as Markdown writes one: a file has no width for a rule to fill (w1/531)."""

    def __rich_console__(self, console: Any, options: Any) -> Any:
        yield Text("---")
        yield Text()


class _PipedAnswerMarkdown(_AnswerMarkdown):
    """The answer off a terminal, laid out by its own lines rather than by a width (w1/531)."""

    elements = {**_AnswerMarkdown.elements, "heading_open": _LeftHeading, "hr": _ShortRule}


# The most columns Rich draws around any one token: a quote's bar takes four,
# an image's marker four, a bullet three, a cell's borders three, a link's
# " (" and ")" three, a code block's padding two, a list number two besides
# its digits (which the list's tokens hold).
_CHROME = 8


def _token_width(token: Token) -> int:
    """Every column a token could show, with room for the chrome drawn around it."""
    shown = [token.content, token.info, *(str(value) for value in (token.attrs or {}).values())]
    own = sum(cell_len(text) for text in shown) + _CHROME
    return own + sum(_token_width(child) for child in token.children or [])


def _unwrapped_width(tokens: list[Token]) -> int:
    """A width at which no line of the answer wraps (w5/750, w1/531).

    A rendered line belongs to one top-level block and shows no more than that
    block's tokens hold, plus the chrome around each, so the widest block's
    sum bounds every line: a table's columns, a link's target, an escaped
    control character, a nested bullet. It over-counts on purpose; the padding
    that buys is trimmed again before the answer is written.
    """
    widest = block = 0
    for token in tokens:
        block += _token_width(token)
        if token.level == 0 and token.nesting <= 0:  # A top-level block ends.
            widest, block = max(widest, block), 0
    return max(widest, block, 1)


def _trimmed(line: list[Segment]) -> list[Segment]:
    """A rendered line without the spaces Rich pads it with to fill the width."""
    kept = list(line)
    while kept and not kept[-1].control and not kept[-1].text.rstrip(" "):
        kept.pop()
    if kept and not kept[-1].control:
        last = kept[-1]
        kept[-1] = Segment(last.text.rstrip(" "), last.style)
    return kept


def print_answer(text: str) -> None:
    """Show the model's answer on stdout, every character of it (w5/750).

    On a terminal, at the terminal's width — with a non-positive `COLUMNS`
    ignored the way `shutil.get_terminal_size` ignores it everywhere else
    in bea, instead of Rich reading it literally and printing nothing.

    Off a terminal there is no width to wrap to, and a saved answer reads as
    the model wrote it (w1/531): each line the model wrote stays one line, the
    layout is wide enough that nothing wraps — a table keeps every cell whole
    — and no line carries the spaces Rich adds to fill a width.
    """
    try:
        terminal = sys.stdout.isatty()
    except ValueError:
        terminal = False
    if terminal:
        Console(width=shutil.get_terminal_size().columns).print(answer_markdown(text))
        return
    rendered = answer_markdown(text, piped=True)
    console = Console(width=_unwrapped_width(rendered.parsed))
    lines = console.render_lines(rendered, pad=False)
    console.print(SegmentLines([_trimmed(line) for line in lines], new_lines=True))


def answer_markdown(text: str, *, piped: bool = False) -> Any:
    """The model's answer as Rich Markdown, every character of it shown.

    The answer is model-controlled text on its way to a terminal, so it obeys
    the invariant every untrusted string does (w3-routine/392): no control character
    reaches the screen raw, and a link shows its target instead of becoming an
    OSC 8 hyperlink whose visible text the model chose. Nor may text vanish
    (w1/097): Rich drops inline and block HTML, so `--account <ACCOUNT>` read
    `--account ` and a `<div>` with an amount in it was gone (w5/548). The
    parser here reads HTML as the literal text it is.

    `piped` lays it out for a file or a pipe (`print_answer`): a line break
    the model wrote stays a line break instead of joining its paragraph.
    """
    from markdown_it import MarkdownIt

    def parse(source: str) -> tuple[Any, dict[str, Any]]:
        parser = MarkdownIt("commonmark", {"html": False}).enable("strikethrough").enable("table")
        env: dict[str, Any] = {}
        return parser.parse(source, env), env

    safe = inert_text(text)
    tokens, env = parse(safe)
    unused = _unused_definitions(safe, env, _link_targets(tokens))
    if unused:
        tokens, _ = parse(safe + _fenced(unused))
    _neutralize(tokens)
    _splice_titles(tokens)
    if piped:
        _keep_line_breaks(tokens)
    rendered = (_PipedAnswerMarkdown if piped else _AnswerMarkdown)(safe, hyperlinks=False)
    rendered.parsed = tokens
    return rendered
