"""Parse bea's own options without splitting a native short-option token."""

from __future__ import annotations

from typing import Any

from typer._click.parser import _OptionParser
from typer.core import TyperCommand

from cli.native_help import Declared, bea_declared, native_declared
from cli.single_value import SingleValueParser, single_value_parser


class _ForwardingParser(SingleValueParser):
    def _match_short_opt(self, arg: str, state: Any) -> None:
        # Click normally searches every character in an unknown short-option
        # cluster. That turns the h inside native -o/home/out.bean into -h.
        # Only a token beginning with one of bea's own short flags is ours.
        if self.ignore_unknown_options and arg[:2] not in self._short_opt:
            state.largs.append(arg)
            return
        super()._match_short_opt(arg, state)


def _command_path(ctx: Any) -> str:
    """`doctor lex` for `bea doctor lex`: the key the command's native help is pinned under."""
    names = []
    while ctx.parent is not None:
        names.append(ctx.info_name)
        ctx = ctx.parent
    return " ".join(reversed(names))


class ForwardingCommand(TyperCommand):
    def make_parser(self, ctx: Any) -> _OptionParser:
        # Use Click's normal option registration and value/delimiter handling;
        # only unknown short-token matching differs for native delegation.
        # Bea's own scalar options on a forwarding command (ingest's
        # `--config`) still hold one value, as every other command's do.
        return single_value_parser(self, ctx, parser_class=_ForwardingParser)

    def forwarded_options(self, ctx: Any) -> tuple[Declared, ...]:
        """The options `--help` lists that are not declared to Click: bea's own, then upstream's."""
        command = _command_path(ctx)
        return bea_declared(command) + native_declared(command)

    def shell_complete(self, ctx: Any, incomplete: str) -> list[Any]:
        """Complete the forwarded options too, from the help that lists them.

        Click completes declared options only, so after `bea example` an
        option prefix offered `--help`, and `--se` fell back to file names
        though `--seed` is in `bea example --help` (w1/523). Read from pinned
        text: no engine, network or ledger is touched.
        """
        from typer._click.shell_completion import CompletionItem

        items: list[Any] = super().shell_complete(ctx, incomplete)
        if not incomplete.startswith("-"):
            return items
        offered = {item.value for item in items}
        for names, text in self.forwarded_options(ctx):
            for name in names:
                if name.startswith(incomplete) and name not in offered:
                    offered.add(name)
                    items.append(CompletionItem(name, help=text))
        return items
