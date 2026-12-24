"""`bea ask` does not write a pad that hides a wrong sign, or counts the closing day twice (w1/724).

The follow-up to w1/713, w1/720 and w1/725: `add balance` and `bea import`
refuse a balance that only a pad makes hold when its figure is a debt with its
sign dropped, or its day is a closing balance's own. The raw append behind `bea
ask` validated the text alone, which the pad passes: a card owing 500.00 ended
at net worth +500.00, with no word in the confirmation. A model has none of
`add`'s flags, so the refusal names the directive to propose instead.
"""

from __future__ import annotations

import asyncio
import re
from pathlib import Path
from typing import Any

import pytest
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart, ToolCallPart, ToolReturnPart
from pydantic_ai.models.function import AgentInfo, FunctionModel

from bea_engine import managed_load, protocol
from bea_engine.ledger import appending
from cli.ask import repl
from cli.ask.agent import BqlDeps, WritePermission, make_agent
from tests.test_import_balance_pad_flips_debt_sign import (
    CARD,
    EUROS,
    IN_CREDIT,
    OPENS,
    PAD,
    RAW,
    RENAMED,
    SALARY,
    SAME_DAY,
    UNUSED,
    _balance,
    _booked,
    _net_worth,
)

# The card owes 500.00 USD when 2026-02-01 starts, and 520.00 with SAME_DAY when it ends.
WRONG_SIGN = _balance("500.00 USD")
CLOSING = _balance("-520.00 USD")
NEXT_DAY = _balance("-520.00 USD", "2026-02-02")
BANK = OPENS + _booked("Assets:Bank", "500.00 USD")
BANK_PAD = PAD.replace("Liabilities:Card", "Assets:Bank")
EQUITY_PAD = PAD.replace("Liabilities:Card Equity:Opening", "Equity:Draw Assets:Bank")
SIGN = (
    "Write rejected: Liabilities:Card holds -500.00 USD: Liabilities balances are negative in Beancount, so a "
    "statement's 500.00 owed is -500.00 USD. Did you mean -500.00 USD? "
)
IN_CREDIT_WARNING = (
    "Liabilities balances are negative in Beancount, so an amount owed of 600.00 USD is asserted as -600.00 USD; "
    "Liabilities:Card is padded to +600.00 USD as asserted, which counts toward net worth."
)


def _ledger(tmp_path: Path, books: str) -> Path:
    ledger = tmp_path / "main.bean"
    ledger.write_text(books)
    return ledger


def _ask(ledger: Path, text: str, confirm: Any = None) -> tuple[str, list[list[str]]]:
    """What the tool answers a model that proposes `text`, and the warnings of each confirmation."""
    said: list[str] = []
    shown: list[list[str]] = []

    def reply(messages: list[ModelMessage], _info: AgentInfo) -> ModelResponse:
        returned = [part for part in messages[-1].parts if isinstance(part, ToolReturnPart)]
        if returned:
            said.append(str(returned[0].content))
            return ModelResponse(parts=[TextPart("done")])
        return ModelResponse(parts=[ToolCallPart("write_directive", {"directive": text})])

    def approve(directive: str, target: str, warnings: list[str], proposal: dict[str, Any]) -> str:
        shown.append(warnings)
        return str(confirm(directive, target, warnings, proposal)) if confirm else "y"

    deps = BqlDeps(file=ledger, write_permission=WritePermission(confirm_fn=approve))
    agent = make_agent("gpt-4o", "http://unused", "tok")
    with agent.override(model=FunctionModel(reply)):
        asyncio.run(agent.run("add my statement balance", deps=deps))
    [answer] = said
    return answer, shown


def _refused(ledger: Path, text: str, into: Path | None = None) -> str:
    """The refusal of `text`, the same for the dry run and the commit, with every file as it was."""
    before = {path: path.read_bytes() for path in ledger.parent.rglob("*.bean")}
    reasons = set()
    for dry_run in (True, False):
        with pytest.raises(protocol.UsageError) as refused:
            appending.answer(ledger, text, into=into, dry_run=dry_run)
        reasons.add(str(refused.value))
    assert {path: path.read_bytes() for path in ledger.parent.rglob("*.bean")} == before
    [reason] = reasons
    assert "--" not in reason, "a model has none of `add`'s flags"
    return reason


def _proposed(reason: str) -> list[str]:
    return re.findall(r"Propose the text again with `(.+?)` in place of that balance", reason)


# ── through the tool, with a stub model ────────────────────────────────────────────


@pytest.mark.parametrize(
    ("books", "text", "answer"),
    [
        (
            CARD,
            PAD + WRONG_SIGN,
            f"{SIGN}The proposed pad (2026-01-31 from Equity:Opening) would insert 1000.00 USD to reach 500.00 USD. "
            "Propose the text again with `2026-02-01 balance Liabilities:Card -500.00 USD` in place of that balance "
            f"and without that pad: {UNUSED}. If Liabilities:Card really holds 500.00 USD, ask the user to record it "
            "with bea add balance.",
        ),
        (
            CARD + PAD,
            WRONG_SIGN,
            f"{SIGN}The pad at {{ledger}}:13 (2026-01-31 from Equity:Opening) would insert 1000.00 USD to reach "
            "500.00 USD. Propose the text again with `2026-02-01 balance Liabilities:Card -500.00 USD` in place of "
            "that balance, once the user has deleted that pad (or dated it 2026-02-01 or later, if a later assertion "
            f"still needs it), which a proposal cannot do: {UNUSED}. If Liabilities:Card really holds 500.00 USD, ask "
            "the user to record it with bea add balance.",
        ),
        (
            CARD + SAME_DAY,
            PAD + CLOSING,
            "Write rejected: Liabilities:Card holds -500.00 USD at the start of 2026-02-01 and -520.00 USD at its "
            "end: that day's own postings reach -520.00 USD. Balance assertions run at the start of the day, before "
            "that day's transactions, so the proposed pad (2026-01-31 from Equity:Opening) would insert -20.00 USD to "
            "reach -520.00 USD and count them twice. Propose the text again with `2026-02-02 balance Liabilities:Card "
            f"-520.00 USD` in place of that balance and without that pad: {UNUSED}. If Liabilities:Card really holds "
            "-520.00 USD at the start of 2026-02-01, ask the user to record it with bea add balance.",
        ),
    ],
    ids=["wrong-sign", "wrong-sign-and-a-waiting-pad", "closing-day"],
)
def test_the_model_is_told_the_directive_to_propose_instead(
    tmp_path: Path, bea_config_dir: Path, books: str, text: str, answer: str
) -> None:
    ledger = _ledger(tmp_path, books)

    said, shown = _ask(ledger, text)

    assert said == answer.format(ledger=ledger)
    assert shown == [], "nothing is offered to the user"
    assert ledger.read_text() == books


@pytest.mark.parametrize("books", [CARD, CARD + PAD], ids=["proposed-pad", "waiting-pad"])
def test_a_figure_that_may_be_a_real_credit_is_confirmed_with_a_warning(
    tmp_path: Path, bea_config_dir: Path, monkeypatch: pytest.MonkeyPatch, books: str
) -> None:
    ledger = _ledger(tmp_path, books)
    monkeypatch.setattr(repl, "_ask_write_permission", lambda count=1: "y")
    monkeypatch.setattr(repl, "console", repl.Console(width=100, force_terminal=False, record=True))

    said, shown = _ask(
        ledger, ("" if PAD in books else PAD) + _balance("600.00 USD"), confirm=repl.make_confirm_fn([None])
    )

    assert said.startswith("Added ")
    assert shown == [[IN_CREDIT_WARNING]]
    panel = " ".join(re.sub(r"[│╭╮╰╯─]", " ", repl.console.export_text()).split())
    assert f"Warning: {IN_CREDIT_WARNING}" in panel
    assert _net_worth(tmp_path) == {"USD": "600.00"}


def test_the_right_figure_is_confirmed_without_a_word(tmp_path: Path, bea_config_dir: Path) -> None:
    ledger = _ledger(tmp_path, CARD)

    said, shown = _ask(ledger, _balance("-500.00 USD"))

    assert said.startswith("Added 1 directive(s)")
    assert shown == [[]]


# ── through the engine's append ────────────────────────────────────────────────────


@pytest.mark.parametrize(
    ("books", "text", "instead"),
    [
        (CARD, WRONG_SIGN + PAD, "2026-02-01 balance Liabilities:Card -500.00 USD"),
        (CARD, f"\n; my statement\n\n{PAD}\n{WRONG_SIGN}\n", "2026-02-01 balance Liabilities:Card -500.00 USD"),
        (CARD.replace("\n", "\r\n"), PAD + WRONG_SIGN, "2026-02-01 balance Liabilities:Card -500.00 USD"),
        (CARD, SAME_DAY + PAD + CLOSING, "2026-02-02 balance Liabilities:Card -520.00 USD"),
        (CARD + SAME_DAY, PAD + _balance("520.00 USD"), "2026-02-02 balance Liabilities:Card -520.00 USD"),
        (
            CARD + SAME_DAY,
            PAD + _balance("-520.25 ~ 0.50 USD"),
            "2026-02-02 balance Liabilities:Card -520.25 ~ 0.50 USD",
        ),
        (
            BANK + SAME_DAY.replace("Liabilities:Card", "Assets:Bank"),
            BANK_PAD + _balance("480.00 USD", account="Assets:Bank"),
            "2026-02-02 balance Assets:Bank 480.00 USD",
        ),
        (
            SALARY,
            PAD.replace("Liabilities:Card", "Income:Salary") + _balance("500.00 USD", account="Income:Salary"),
            "2026-02-01 balance Income:Salary -500.00 USD",
        ),
        (
            RENAMED,
            (PAD + WRONG_SIGN).replace("Liabilities:", "Debts:"),
            "2026-02-01 balance Debts:Card -500.00 USD",
        ),
    ],
    ids=[
        "balance-first",
        "comments-and-blank-lines",
        "crlf",
        "the-days-row-in-the-text",
        "closing-day-and-sign",
        "tolerance",
        "asset",
        "income",
        "renamed-root",
    ],
)
def test_the_corrected_text_is_written(tmp_path: Path, books: str, text: str, instead: str) -> None:
    """Following the refusal leads to a write, and the books hold what the statement says."""
    ledger = tmp_path / "main.bean"
    ledger.write_bytes(books.encode())
    [wrong] = [line for line in text.splitlines() if " balance " in line]

    assert _proposed(_refused(ledger, text)) == [instead]
    pad = next(line for line in text.splitlines() if " pad " in line)
    answer = appending.answer(ledger, text.replace(wrong, instead).replace(pad + "\n", ""))

    assert answer["warnings"] == []
    _, errors, _ = managed_load.load_file(ledger)
    assert errors == []


def test_an_included_file_is_judged_like_the_root(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, f'include "books/*.bean"\n{CARD}')
    year = tmp_path / "books/2026.bean"
    year.parent.mkdir()
    year.write_text(f"; the year\n\n{PAD}")

    reason = _refused(ledger, WRONG_SIGN)
    assert f"The pad at {year}:3 (2026-01-31 from Equity:Opening)" in reason

    year.write_text("; the year\n")
    for name in ("2026.bean", "2027.bean"):  # one that exists, and one this write would create
        assert "The proposed pad (" in _refused(ledger, PAD + WRONG_SIGN, into=Path("books") / name)
    preview = appending.answer(ledger, PAD + _balance("600.00 USD"), into=Path("books/2026.bean"), dry_run=True)
    assert preview["warnings"] == [IN_CREDIT_WARNING]


def test_a_commit_repeats_the_warning_and_writes_the_same_text(tmp_path: Path) -> None:
    ledger = _ledger(tmp_path, CARD)
    text = PAD + _balance("600.00 USD")

    preview = appending.answer(ledger, text, dry_run=True)
    answer = appending.answer(ledger, text, token=preview["token"])

    assert preview["warnings"] == answer["warnings"] == [IN_CREDIT_WARNING]
    assert ledger.read_text() == f"{CARD}\n{preview['text']}"


# ── several balances in one text ───────────────────────────────────────────────────


@pytest.mark.parametrize(
    ("books", "text", "instead", "keeps_pad"),
    [
        (CARD, PAD + WRONG_SIGN + _balance("-500.00 USD", "2026-03-01"), ["2026-02-01 {} -500.00 USD"], False),
        (CARD + SAME_DAY, PAD + CLOSING + _balance("-520.00 USD", "2026-03-01"), ["2026-02-02 {} -520.00 USD"], False),
        (CARD + _balance("-500.00 USD", "2026-03-01"), PAD + WRONG_SIGN, ["2026-02-01 {} -500.00 USD"], False),
        (CARD + WRONG_SIGN, PAD + WRONG_SIGN, ["2026-02-01 {} -500.00 USD"], False),
        (CARD, PAD + WRONG_SIGN + _balance("-10.00 EUR"), ["2026-02-01 {} -500.00 USD"], True),
        (
            CARD + EUROS,
            PAD + WRONG_SIGN + _balance("30.00 EUR"),
            ["2026-02-01 {} -500.00 USD", "2026-02-01 {} -30.00 EUR"],
            False,
        ),
    ],
    ids=[
        "second-right",
        "second-right-after-a-wrong-day",
        "right-in-the-ledger",
        "wrong-in-the-ledger",
        "a-gap-in-euros",
        "both-wrong",
    ],
)
def test_each_misstated_figure_is_named(
    tmp_path: Path, books: str, text: str, instead: list[str], keeps_pad: bool
) -> None:
    """The padding that hid the first figure made the next, right one fail, and that one was told its sign is wrong."""
    reason = _refused(_ledger(tmp_path, books), text)

    assert _proposed(reason) == [line.format("balance Liabilities:Card") for line in instead]
    assert (UNUSED in reason) is not keeps_pad


@pytest.mark.parametrize(
    ("books", "text", "named"),
    [
        (CARD, PAD + WRONG_SIGN + _booked("Liabilities:Crad", "-1.00 USD"), "Liabilities:Crad"),
        (CARD, PAD + _balance("-530.00 USD") + _balance("530.00 USD", "2026-03-01"), "Did you mean -530.00 USD?"),
        (CARD + _balance("7.00 USD", account="Assets:Bank"), PAD + WRONG_SIGN, "expected 7.00 USD"),
        (CARD + _balance("-7.00 USD", "2026-04-01"), PAD + WRONG_SIGN, "expected -7.00 USD"),
        (CARD, WRONG_SIGN, "Did you mean -500.00 USD?"),
        (CARD, PAD, "Unused Pad entry"),
    ],
    ids=["unknown-account", "second-wrong", "ledger-error", "ledger-error-on-the-card", "no-pad", "pad-alone"],
)
def test_another_fault_keeps_its_refusal(tmp_path: Path, books: str, text: str, named: str) -> None:
    ledger = _ledger(tmp_path, books)

    with pytest.raises(protocol.LedgerError) as refused:
        appending.answer(ledger, text)

    assert any(named in line for line in refused.value.details)
    assert "Propose the text again" not in str(refused.value)
    assert ledger.read_text() == books


# ── what is right stays without a new message ──────────────────────────────────────


@pytest.mark.parametrize(
    ("books", "text"),
    [
        (CARD, PAD + _balance("-530.00 USD")),
        (CARD, PAD + _balance("0.00 USD")),
        (CARD + SAME_DAY, NEXT_DAY),
        (CARD + SAME_DAY, PAD + _balance("-530.00 USD")),
        (CARD + SAME_DAY + PAD + _balance("-540.00 USD", "2026-03-01"), CLOSING),
        (BANK, BANK_PAD + _balance("620.00 USD", account="Assets:Bank")),
        (BANK, BANK_PAD + _balance("-500.00 USD", account="Assets:Bank")),
        (CARD, EQUITY_PAD + _balance("500.00 USD", account="Equity:Draw")),
        (IN_CREDIT, PAD + _balance("600.00 USD")),
        (CARD, PAD + _balance("-530.00 USD") + _balance("-10.00 EUR")),
        (CARD + PAD + _balance("-530.00 USD"), _balance("-10.00 EUR", "2026-03-01")),
        (CARD + PAD + WRONG_SIGN, WRONG_SIGN),
        (RAW + CARD, PAD + WRONG_SIGN),
        (RAW + CARD + PAD, WRONG_SIGN),
    ],
    ids=[
        "right-sign",
        "zero",
        "closing-on-the-next-day",
        "a-gap-the-day-does-not-explain",
        "a-gap-the-ledger-confirms",
        "asset",
        "overdrawn-asset",
        "equity",
        "card-in-credit",
        "two-currencies",
        "used-pad-and-a-second-currency",
        "an-assertion-the-ledger-already-holds",
        "raw-mode",
        "raw-mode-and-a-waiting-pad",
    ],
)
def test_a_proposal_that_is_right_gets_no_new_message(tmp_path: Path, books: str, text: str) -> None:
    ledger = _ledger(tmp_path, books)

    answer = appending.answer(ledger, text)

    assert answer["warnings"] == []
    assert ledger.read_text().split() == f"{books}\n{text}".split()


@pytest.mark.parametrize(
    "text", [SAME_DAY, _balance("-500.00 USD"), PAD + WRONG_SIGN], ids=["no-balance", "no-pad", "refused"]
)
def test_the_judgement_costs_no_load(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, text: str) -> None:
    ledger = _ledger(tmp_path, CARD)
    loads: list[Any] = []
    load_file = managed_load.load_file
    monkeypatch.setattr(managed_load, "load_file", lambda *args, **kw: loads.append(args) or load_file(*args, **kw))

    try:
        appending.answer(ledger, text, dry_run=True)
    except protocol.UsageError as refused:
        assert "Propose the text again" in str(refused)

    assert len(loads) == 1
