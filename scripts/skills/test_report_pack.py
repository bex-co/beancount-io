#!/usr/bin/env python3
"""Tests for beancount-report-pack's build script (w21/m9).

Runs `skills/beancount-report-pack/scripts/report_pack.py` against the
checkout's `bea` (through a wrapper, so a different `bea` on PATH cannot
stand in) on the eval fixtures. Tie-out failures are produced by wrapping
`bea` and tampering with one report's JSON, because the books themselves
are validated before the pack is built.
"""

from __future__ import annotations

import hashlib
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
SKILL = REPO / "skills" / "beancount-report-pack"
SCRIPT = SKILL / "scripts" / "report_pack.py"
FILES = SKILL / "evals" / "files"
CLI = REPO / "cli"


def _executable(path: Path, text: str) -> Path:
    path.write_text(text, encoding="utf-8")
    path.chmod(path.stat().st_mode | stat.S_IXUSR)
    return path


@unittest.skipUnless(shutil.which("uv"), "uv is needed to run the checkout's bea")
class ReportPack(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.real = _executable(
            self.root / "real-bea",
            f'#!/bin/sh\nexec uv run --quiet --project "{CLI}" bea "$@"\n',
        )
        self.env = {**os.environ, "BEA_NO_UPDATE_NOTIFIER": "1", "BEA_CONFIG_DIR": str(self.root / "config")}

    def build(self, ledger: Path, *extra: str, bea: Path | None = None, out: str = "pack") -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [sys.executable, str(SCRIPT), "--bea", str(bea or self.real), "--file", str(ledger), "--time", "2026-06", "--out", str(self.root / out), *extra],
            capture_output=True,
            text=True,
            env=self.env,
            check=False,
        )

    def tampering(self, replace: str, new: str, kind: str = "cash-flow") -> Path:
        """A `bea` that alters one field of one report's JSON (cash flow by default) before the script reads it."""
        return _executable(
            self.root / "tampered-bea",
            textwrap.dedent(
                f"""\
                #!{sys.executable}
                import subprocess, sys
                done = subprocess.run(["{self.real}", *sys.argv[1:]], capture_output=True, text=True)
                out = done.stdout
                if {kind!r} in sys.argv and "--json" in sys.argv:
                    assert {replace!r} in out, "tamper target missing"
                    out = out.replace({replace!r}, {new!r}, 1)
                sys.stdout.write(out)
                sys.stderr.write(done.stderr)
                sys.exit(done.returncode)
                """
            ),
        )

    def test_a_clean_ledger_builds_a_reconciled_pack_with_hand_computed_figures(self) -> None:
        done = self.build(FILES / "eval1_ledger.beancount")
        self.assertEqual(done.returncode, 0, done.stderr)
        pack = self.root / "pack"
        self.assertEqual(
            sorted(p.name for p in pack.iterdir()),
            ["EVIDENCE.md", "SUMMARY.md", "balance-sheet.csv", "cash-flow.csv", "holdings.csv", "income-statement.csv", "trial-balance.csv"],
        )
        summary = (pack / "SUMMARY.md").read_text()
        self.assertIn("**Status: RECONCILED**", summary)
        # Hand-computed: June income 4500.00, expenses 900.00 + 120.00.
        self.assertIn("Net profit: 3480.00 USD", summary)
        # Cash: 8000 + 2000 + 3000 (May) opening; -900 rent, -120 card; the savings transfer nets out.
        self.assertIn("Net change in cash: -1020.00 USD (opening 13000.00 USD, closing 11980.00 USD)", summary)
        self.assertIn("Net worth: 16480.00 USD", summary)
        self.assertNotIn("FAIL", summary)
        self.assertNotIn("skipped", summary)

    def test_the_same_ledger_reproduces_the_same_pack(self) -> None:
        self.build(FILES / "eval1_ledger.beancount", out="one")
        self.build(FILES / "eval1_ledger.beancount", out="two")
        for name in ("balance-sheet.csv", "income-statement.csv", "cash-flow.csv", "trial-balance.csv", "SUMMARY.md"):
            self.assertEqual(
                hashlib.sha256((self.root / "one" / name).read_bytes()).hexdigest(),
                hashlib.sha256((self.root / "two" / name).read_bytes()).hexdigest(),
                name,
            )
        evidence = (self.root / "one" / "EVIDENCE.md").read_text()
        self.assertIn(hashlib.sha256((FILES / "eval1_ledger.beancount").read_bytes()).hexdigest(), evidence)

    def test_evidence_digests_included_files_and_every_output(self) -> None:
        ledger = self.root / "main.beancount"
        ledger.write_text(
            (FILES / "eval1_ledger.beancount").read_text().replace(
                '2026-05-04 * "Acme" "Invoice May"', 'include "may.beancount"\n2026-05-05 * "Acme" "Invoice May"'
            )
        )
        (self.root / "may.beancount").write_text("; included file\n")
        done = self.build(ledger)
        self.assertEqual(done.returncode, 0, done.stderr)
        evidence = (self.root / "pack" / "EVIDENCE.md").read_text()
        self.assertIn("`may.beancount`", evidence)
        for name in ("balance-sheet.csv", "cash-flow.csv"):
            digest = hashlib.sha256((self.root / "pack" / name).read_bytes()).hexdigest()
            self.assertIn(digest, evidence)

    def test_gaps_stay_visible_and_are_not_resolved(self) -> None:
        done = self.build(FILES / "eval2_ledger.beancount")
        self.assertEqual(done.returncode, 0, done.stderr)
        summary = (self.root / "pack" / "SUMMARY.md").read_text()
        self.assertIn("Balance parked in Expenses:Uncategorized: 42.00 USD", summary)
        self.assertIn("1 transaction(s) in the period are flagged `!`", summary)
        self.assertIn("chosen by account name", summary)

    def test_a_failed_tie_out_is_written_as_not_reconciled_with_its_difference(self) -> None:
        # Closing cash shifted by exactly 1.00 USD: the roll-forward and the independent recomputation both break.
        tampered = self.tampering('"closing": {"USD": "11980.00"}', '"closing": {"USD": "11981.00"}')
        done = self.build(FILES / "eval1_ledger.beancount", bea=tampered)
        self.assertEqual(done.returncode, 3, done.stderr)
        summary = (self.root / "pack" / "SUMMARY.md").read_text()
        self.assertIn("**Status: NOT RECONCILED**", summary)
        self.assertIn("| Cash rolls forward | FAIL — difference -1.00 USD", summary)
        self.assertIn("| Closing cash is independently recomputed | FAIL", summary)
        self.assertIn("| Balance sheet balances | pass", summary)
        self.assertIn("FAIL", done.stdout)

    def swept(self, *entries: str, booking: str = "STRICT", name: str = "swept") -> Path:
        """10,000.00 USD in the bank and a brokerage sweep account declared as cash, plus the entries given."""
        ledger = self.root / f"{name}.beancount"
        ledger.write_text(
            textwrap.dedent(
                f"""\
                option "operating_currency" "USD"
                2026-05-01 open Assets:Checking
                2026-05-01 open Assets:Broker:Sweep "{booking}"
                  cash-flow-role: "cash"
                2026-05-01 open Income:Sales
                2026-05-01 open Income:Gains
                2026-06-02 * "Sale"
                  Assets:Checking 10000.00 USD
                  Income:Sales
                2026-06-30 price VMFXX 1.00 USD
                2026-06-30 price EUR 1.10 USD
                """
            )
            + "".join(textwrap.dedent(entry) for entry in entries),
            encoding="utf-8",
        )
        return ledger

    FUND = """\
        2026-06-03 * "Sweep"
          Assets:Broker:Sweep 4000 VMFXX {1.00 USD}
          Assets:Checking -4000.00 USD
        """

    def test_cash_held_at_cost_ties_out_at_what_it_cost(self) -> None:
        # Hand-computed: money moved between two cash accounts leaves closing cash at the 10,000.00 USD sold.
        euros = """\
            2026-06-04 * "Euros"
              Assets:Broker:Sweep 1000.00 EUR {1.08 USD}
              Assets:Checking -1080.00 USD
            """
        ledger = self.swept(self.FUND, euros)
        for extra in ((), ("--conversion", "at_cost")):
            with self.subTest(extra=extra):
                done = self.build(ledger, *extra)
                self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
                summary = (self.root / "pack" / "SUMMARY.md").read_text()
                self.assertIn("**Status: RECONCILED**", summary)
                self.assertRegex(summary, r"closing 10000\.0+ USD\)")
                self.assertIn("| Closing cash is independently recomputed | pass |", summary)
                self.assertNotIn("which holds none", summary)

    def test_a_repeating_unit_cost_ties_out_exactly_in_a_later_quiet_month(self) -> None:
        # Bought and partly sold before the period, so June discloses no rounding
        # residual to hide behind: a sum of each posting's cost is 4E-23 USD off here.
        lots = [(7, "98765.43"), (13, "1234.57"), (11, "55555.55"), (3, "20000.01"), (7, "31415.93"), (13, "77777.71")]
        entries = [
            f"2026-05-{day:02d} * \"Buy\"\n  Assets:Broker:Sweep {units} VMFXX {{{{{cost} USD}}}}\n  Assets:Checking\n"
            for day, (units, cost) in enumerate(lots, start=2)
        ]
        entries += [
            f"2026-05-{day} * \"Sell\"\n  Assets:Broker:Sweep -{units} VMFXX {{}}\n  Assets:Checking 10.11 USD\n  Income:Gains\n"
            for day, units in ((20, "2"), (21, "1.37"), (22, "5"))
        ]
        done = self.build(self.swept(*entries, booking="FIFO"), "--conversion", "at_cost")
        summary = (self.root / "pack" / "SUMMARY.md").read_text()
        self.assertIn("| Closing cash is independently recomputed | pass |", summary, done.stdout)

    def test_cash_held_at_cost_still_fails_on_a_real_difference(self) -> None:
        ledger = self.swept(self.FUND)
        cases = {
            # The report's closing cash is off by 1.00 USD.
            "shifted": ('"closing": {"USD": "10000.00"}', '"closing": {"USD": "10001.00"}', "difference 1.00 USD"),
            # The report counts a cash account it does not list.
            "unlisted": ('"account": "Assets:Broker:Sweep"', '"account": "Assets:Broker:Other"', "difference 4000.00 USD"),
        }
        for name, (replace, new, difference) in cases.items():
            with self.subTest(name):
                done = self.build(ledger, bea=self.tampering(replace, new), out=name)
                self.assertEqual(done.returncode, 3, done.stdout + done.stderr)
                summary = (self.root / name / "SUMMARY.md").read_text()
                self.assertIn("**Status: NOT RECONCILED**", summary)
                self.assertIn(f"| Closing cash is independently recomputed | FAIL — {difference} |", summary)

    def test_a_mistyped_lot_cost_is_refused_or_left_visible(self) -> None:
        sold = """\
            2026-06-20 * "Redeem"
              Assets:Broker:Sweep -4000 VMFXX {1.10 USD}
              Assets:Checking 4000.00 USD
              Income:Gains 400.00 USD
            """
        for name, ledger in {
            "purchase": self.swept(self.FUND.replace("1.00 USD}", "1.10 USD}"), name="purchase"),
            "sale": self.swept(self.FUND, sold, name="sale"),
        }.items():
            with self.subTest(name):
                done = self.build(ledger, out=name)
                self.assertEqual(done.returncode, 2, done.stdout + done.stderr)
                self.assertFalse((self.root / name).exists())
        # `NONE` booking accepts the sale: the figures agree, on 400.00 USD less cash than there is.
        done = self.build(self.swept(self.FUND, sold, booking="NONE", name="none"))
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        summary = (self.root / "pack" / "SUMMARY.md").read_text()
        self.assertIn("closing 9600.00 USD)", summary)
        self.assertIn("- Closing cash counts -400.00 USD for VMFXX in Assets:Broker:Sweep, which holds none", summary)

    def valued(self) -> Path:
        """A June with a priced holding and a priced exchange: valued at market, its trial balance nets only through the adjustment line (w1/287)."""
        ledger = self.root / "valued.beancount"
        ledger.write_text(
            textwrap.dedent(
                """\
                option "operating_currency" "USD"
                2026-06-01 open Assets:Wallet USD
                2026-06-01 open Assets:Euro EUR
                2026-06-01 open Assets:Broker
                2026-06-01 open Equity:Opening-Balances
                2026-06-02 * "Opening"
                  Assets:Wallet 1000.00 USD
                  Equity:Opening-Balances
                2026-06-10 * "Buy"
                  Assets:Broker 5 AAPL {100.00 USD}
                  Assets:Wallet -500.00 USD
                2026-06-20 * "Exchange"
                  Assets:Euro 90.00 EUR @ 1.10 USD
                  Assets:Wallet -99.00 USD
                2026-06-30 price AAPL 120.00 USD
                2026-06-30 price EUR 1.20 USD
                """
            ),
            encoding="utf-8",
        )
        return ledger

    def test_holdings_valued_at_market_tie_the_trial_balance_through_its_adjustment(self) -> None:
        done = self.build(self.valued())
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        summary = (self.root / "pack" / "SUMMARY.md").read_text()
        self.assertIn("| Trial balance agrees with the statements | pass |", summary)
        self.assertNotIn("FAIL", summary)
        trial = (self.root / "pack" / "trial-balance.csv").read_text()
        self.assertIn("valuation_adjustment,valuation_adjustment,,USD,-109.0000", trial)

    def test_a_trial_balance_adjustment_the_sheet_does_not_share_fails_the_tie_out(self) -> None:
        tampered = self.tampering('"valuation_adjustment": {"USD": "-109.0000"}', '"valuation_adjustment": {"USD": "-108.0000"}', kind="trial-balance")
        done = self.build(self.valued(), bea=tampered)
        self.assertEqual(done.returncode, 3, done.stdout + done.stderr)
        summary = (self.root / "pack" / "SUMMARY.md").read_text()
        self.assertIn("| Trial balance agrees with the statements | FAIL — difference 1.0000 USD", summary)
        self.assertIn("| Balance sheet balances | pass", summary)

    def split(self) -> Path:
        """A June bill split three ways leaves 0.004 USD inside Beancount's tolerance: rounding, not valuation (w1/304)."""
        ledger = self.root / "split.beancount"
        ledger.write_text(
            textwrap.dedent(
                """\
                option "operating_currency" "USD"
                2026-06-01 open Assets:Cash USD
                2026-06-01 open Expenses:Food USD
                2026-06-01 open Expenses:Rent USD
                2026-06-01 open Equity:Opening USD
                2026-06-01 * "Opening"
                  Assets:Cash  100.00 USD
                  Equity:Opening
                2026-06-02 * "Split bill"
                  Expenses:Food  3.333 USD
                  Expenses:Rent  3.333 USD
                  Assets:Cash   -6.67 USD
                """
            ),
            encoding="utf-8",
        )
        return ledger

    def test_accepted_rounding_ties_out_on_its_own_line(self) -> None:
        done = self.build(self.split())
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        summary = (self.root / "pack" / "SUMMARY.md").read_text()
        self.assertIn("| Trial balance agrees with the statements | pass |", summary)
        self.assertNotIn("FAIL", summary)
        for name in ("trial-balance.csv", "balance-sheet.csv"):
            report = (self.root / "pack" / name).read_text()
            self.assertIn("rounding_residual,rounding_residual,,USD,0.004", report)
            self.assertIn("valuation_adjustment,valuation_adjustment,,USD,0", report)

    def test_a_trial_balance_rounding_the_sheet_does_not_share_fails_the_tie_out(self) -> None:
        tampered = self.tampering('"rounding_residual": {"USD": "0.004"}', '"rounding_residual": {"USD": "0.005"}', kind="trial-balance")
        done = self.build(self.split(), bea=tampered)
        self.assertEqual(done.returncode, 3, done.stdout + done.stderr)
        summary = (self.root / "pack" / "SUMMARY.md").read_text()
        self.assertIn("| Trial balance agrees with the statements | FAIL — difference 0.001 USD", summary)

    def test_a_balance_outside_the_roots_balances_the_sheet_and_stays_a_gap(self) -> None:
        # An include's own `name_assets` puts `Vermögen:X` in no section. Its balance is
        # stated on its own, not as rounding, and the sheet balances with it (w3-routine/685, 686).
        ledger = self.root / "main.beancount"
        ledger.write_text(
            textwrap.dedent(
                """\
                option "operating_currency" "USD"
                include "names.beancount"
                2026-06-01 open Assets:Bank USD
                2026-06-01 open Income:Salary USD
                2026-06-05 * "Pay"
                  Assets:Bank 100.00 USD
                  Income:Salary
                """
            ),
            encoding="utf-8",
        )
        (self.root / "names.beancount").write_text(
            textwrap.dedent(
                """\
                option "name_assets" "Vermögen"
                2026-06-01 open Vermögen:X USD
                2026-06-10 * "Bonus"
                  Vermögen:X 3000.00 USD
                  Income:Salary
                """
            ),
            encoding="utf-8",
        )
        done = self.build(ledger)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        summary = (self.root / "pack" / "SUMMARY.md").read_text(encoding="utf-8")
        self.assertIn("| Balance sheet balances | pass |", summary)
        self.assertNotIn("FAIL", summary)
        self.assertIn("Accounts outside the five account roots, shown in no statement: Vermögen:X", summary)
        for name in ("trial-balance.csv", "balance-sheet.csv"):
            report = (self.root / "pack" / name).read_text()
            self.assertIn("unrooted_balance,unrooted_balance,,USD,3000.00", report)
            self.assertIn("rounding_residual,rounding_residual,,USD,0", report)
            self.assertNotIn("rounding_residual,rounding_residual,,USD,3000", report)

    def exchanged(self, *entries: str, options: str = "", name: str = "exchanged") -> Path:
        """1,000.00 EUR bought at 1.08 in May, and a June with sales alone: correct books that leave 1000.00 EUR, -1080.00 USD (w1/669)."""
        ledger = self.root / f"{name}.beancount"
        ledger.write_text(
            'option "operating_currency" "USD"\n'
            + options
            + textwrap.dedent(
                """\
                2026-05-01 open Assets:Checking
                2026-05-01 open Assets:Euro
                2026-05-01 open Assets:Broker
                2026-05-01 open Income:Sales
                2026-05-01 open Expenses:Food
                2026-05-05 * "Sale"
                  Assets:Checking 5000.00 USD
                  Income:Sales
                2026-05-10 * "Exchange"
                  Assets:Euro 1000.00 EUR @ 1.08 USD
                  Assets:Checking -1080.00 USD
                2026-05-31 price EUR 1.08 USD
                2026-06-10 * "Sale"
                  Assets:Checking 100.00 USD
                  Income:Sales
                2026-06-30 price EUR 1.10 USD
                """
            )
            + "".join(textwrap.dedent(entry) for entry in entries),
            encoding="utf-8",
        )
        return ledger

    TWO_CURRENCIES = 'option "operating_currency" "EUR"\n'
    LOT = """\
        2026-06-11 * "Buy"
          Assets:Broker 5 ACME {100.00 USD}
          Assets:Checking -500.00 USD
        2026-06-30 price ACME 120.00 USD
        """

    def test_an_exchange_ties_out_at_what_the_postings_leave(self) -> None:
        exchange = "1000.00 EUR, -1080.00 USD is left by"
        # Hand-computed. In units the lot adds 5 ACME and the 500.00 USD paid for it;
        # at market it adds its gain of 5 * 20.00 USD.
        cases = {
            "default": ((), "", (), None),
            "at-cost": ((), "", ("--conversion", "at_cost"), exchange),
            "units": ((), "", ("--conversion", "units"), exchange),
            "two-currencies": ((), self.TWO_CURRENCIES, (), exchange),
            "lot-at-cost": ((self.LOT,), "", ("--conversion", "at_cost"), exchange),
            "lot-units": ((self.LOT,), "", ("--conversion", "units"), "5 ACME, 1000.00 EUR, -1580.00 USD is left by"),
            "lot-at-value": ((self.LOT,), self.TWO_CURRENCIES, ("--conversion", "at_value"), "1000.00 EUR, -980.00 USD is left by"),
            # An apostrophe is legal in a commodity; the lot must still be read at its market price.
            "apostrophe-at-value": ((self.LOT.replace("ACME", "O'NEIL"),), self.TWO_CURRENCIES, ("--conversion", "at_value"), "1000.00 EUR, -980.00 USD is left by"),
        }
        for name, (entries, options, extra, left) in cases.items():
            with self.subTest(name):
                done = self.build(self.exchanged(*entries, options=options, name=name), *extra, out=name)
                self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
                summary = (self.root / name / "SUMMARY.md").read_text()
                self.assertIn("**Status: RECONCILED**", summary)
                if left is None:
                    self.assertNotIn("does not cancel to zero", summary)
                else:
                    self.assertIn(left, summary)

    def test_a_wrong_figure_beside_an_exchange_still_fails(self) -> None:
        ledger = self.exchanged()
        assets = '"balance_children": {"USD": "4020.00", "EUR": "1000.00"}'
        sheet, trial = "Balance sheet balances", "Trial balance agrees with the statements"
        cases = {
            "sheet-usd": ("balance-sheet", assets, assets.replace("4020", "4021"), "at_cost", sheet, "1.00 USD"),
            "sheet-eur": ("balance-sheet", assets, assets.replace("1000", "1001"), "at_cost", sheet, "1.00 EUR"),
            "trial-usd": ("trial-balance", assets, assets.replace("4020", "4021"), "at_cost", trial, "1.00 USD"),
            "trial-line": ("trial-balance", '"valuation_adjustment": {"USD": "1080.00"', '"valuation_adjustment": {"USD": "1081.00"', "at_cost", trial, "1.00 USD"),
            "trial-units": ("trial-balance", '"USD": "-3920.00"', '"USD": "-3921.00"', "units", trial, "1.00 USD"),
        }
        for name, (kind, replace, new, conversion, check, difference) in cases.items():
            with self.subTest(name):
                done = self.build(ledger, "--conversion", conversion, bea=self.tampering(replace, new, kind=kind), out=name)
                self.assertEqual(done.returncode, 3, done.stdout + done.stderr)
                summary = (self.root / name / "SUMMARY.md").read_text()
                self.assertIn("**Status: NOT RECONCILED**", summary)
                self.assertIn(f"| {check} | FAIL — difference {difference} |", summary)

    def test_foreign_earnings_changed_before_the_period_tie_out(self) -> None:
        # Nothing but May's earnings holds the francs in June, so bea keeps the entries that
        # net May at cost, and the sheet leaves June's own exchange alone: 10.00 EUR for 11.00 USD.
        ledger = self.exchanged(
            """\
            2026-05-11 * "Paid in francs"
              Assets:Euro 700.00 CHF
              Income:Sales
            2026-05-12 * "Changed in full"
              Assets:Euro -700.00 CHF @ 1.12 USD
              Assets:Checking 784.00 USD
            2026-06-12 * "Exchange"
              Assets:Euro 10.00 EUR @ 1.10 USD
              Assets:Checking -11.00 USD
            """
        )
        for conversion in ("at_cost", "units"):
            with self.subTest(conversion):
                done = self.build(ledger, "--conversion", conversion, out=conversion)
                self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
                self.assertIn("10.00 EUR, -11.00 USD is left by", (self.root / conversion / "SUMMARY.md").read_text())

    def test_a_balance_outside_the_roots_ties_out_beside_an_exchange(self) -> None:
        # The sheet withholds `unrooted_balance` when it spans commodities, so its 30.00 USD comes from the postings.
        ledger = self.exchanged('include "outside.beancount"\n')
        (self.root / "outside.beancount").write_text(
            'option "name_assets" "Aktiva"\n2026-06-01 open Aktiva:X\n2026-06-10 * "Bonus"\n  Aktiva:X 30.00 USD\n  Income:Sales\n',
            encoding="utf-8",
        )
        for conversion in ("at_cost", "units"):
            with self.subTest(conversion):
                done = self.build(ledger, "--conversion", conversion, out=conversion)
                self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
                self.assertIn("1000.00 EUR, -1080.00 USD is left by", (self.root / conversion / "SUMMARY.md").read_text())

    def test_a_wrong_cent_does_not_hide_in_the_cash_rounding(self) -> None:
        # Two splits accept -0.008 USD. Opening cash one cent low leaves a gap of -0.002, inside that size but not that figure.
        split = '2026-06-1{} * "Split"\n  Expenses:Food 3.333 USD\n  Expenses:Food 3.333 USD\n  Assets:Checking -6.67 USD\n'
        ledger = self.exchanged(split.format(2), split.format(3))
        done = self.build(ledger, out="right")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        opening = '"opening": {"USD": "3920.00"'
        done = self.build(ledger, bea=self.tampering(opening, opening.replace("3920.00", "3919.99")), out="wrong")
        self.assertEqual(done.returncode, 3, done.stdout + done.stderr)
        self.assertIn("| Cash rolls forward | FAIL", (self.root / "wrong" / "SUMMARY.md").read_text())

    def test_an_unpriced_holding_stops_the_build_unless_book_value_is_chosen(self) -> None:
        done = self.build(FILES / "eval3_ledger.beancount")
        self.assertEqual(done.returncode, 1)
        self.assertIn("Missing prices for ACME", done.stderr)
        self.assertIn("--conversion at_cost", done.stderr)
        again = self.build(FILES / "eval3_ledger.beancount", "--conversion", "at_cost", out="book")
        self.assertEqual(again.returncode, 0, again.stderr)
        summary = (self.root / "book" / "SUMMARY.md").read_text()
        self.assertIn("`holdings.csv` was not produced", summary)
        self.assertFalse((self.root / "book" / "holdings.csv").exists())

    def test_a_ledger_that_fails_its_check_is_refused_before_anything_is_written(self) -> None:
        broken = self.root / "broken.beancount"
        broken.write_text((FILES / "eval1_ledger.beancount").read_text() + '2026-06-28 * "Bad"\n  Expenses:Nowhere 1 USD\n  Assets:Bank:Checking\n')
        done = self.build(broken)
        self.assertEqual(done.returncode, 2)
        self.assertIn("`bea check`", done.stderr)
        self.assertFalse((self.root / "pack").exists())

    def test_a_ledger_that_changes_during_the_build_is_refused(self) -> None:
        ledger = self.root / "live.beancount"
        shutil.copyfile(FILES / "eval1_ledger.beancount", ledger)
        mover = _executable(
            self.root / "moving-bea",
            textwrap.dedent(
                f"""\
                #!{sys.executable}
                import subprocess, sys
                done = subprocess.run(["{self.real}", *sys.argv[1:]], capture_output=True, text=True)
                if "balance-sheet" in sys.argv and "--json" in sys.argv:
                    open({str(ledger)!r}, "a").write("; edited mid-build\\n")
                sys.stdout.write(done.stdout)
                sys.stderr.write(done.stderr)
                sys.exit(done.returncode)
                """
            ),
        )
        done = self.build(ledger, bea=mover)
        self.assertEqual(done.returncode, 1)
        self.assertIn("changed while the pack was being built", done.stderr)

    def test_a_missing_bea_is_a_usage_error(self) -> None:
        done = self.build(FILES / "eval1_ledger.beancount", bea=self.root / "no-such-bea")
        self.assertEqual(done.returncode, 2)
        self.assertIn("is not installed", done.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=2)
