#!/usr/bin/env python3
"""Tests for beancount-business-metrics' script (w21/m10).

Runs `skills/beancount-business-metrics/scripts/business_metrics.py` against
the checkout's `bea` on the eval fixtures. Expected figures are computed by
hand from the fixtures' postings (see evals/evals.json notes).
"""

from __future__ import annotations

import importlib.util
import json
import os
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
SKILL = REPO / "skills" / "beancount-business-metrics"
SCRIPT = SKILL / "scripts" / "business_metrics.py"
FIXTURE = SKILL / "evals" / "files" / "eval1_ledger.beancount"
# Books that pass invoices and bills through a receivable and a payable, beside
# a press and a loan. Each month: 1000.00 collected, 3000.00 paid, 10.00 fee.
TRADE = SKILL / "evals" / "files" / "eval2_ledger.beancount"
CLI = REPO / "cli"


@unittest.skipUnless(shutil.which("uv"), "uv is needed to run the checkout's bea")
class BusinessMetrics(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.bea = self.root / "real-bea"
        self.bea.write_text(f'#!/bin/sh\nexec uv run --quiet --project "{CLI}" bea "$@"\n', encoding="utf-8")
        self.bea.chmod(self.bea.stat().st_mode | stat.S_IXUSR)
        self.env = {**os.environ, "BEA_NO_UPDATE_NOTIFIER": "1", "BEA_CONFIG_DIR": str(self.root / "config")}

    def run_script(self, *extra: str, ledger: Path = FIXTURE) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [sys.executable, str(SCRIPT), "--bea", str(self.bea), "--file", str(ledger), *extra],
            capture_output=True,
            text=True,
            env=self.env,
            check=False,
        )

    def figures(self, *extra: str, ledger: Path = FIXTURE) -> dict:
        done = self.run_script("--json", *extra, ledger=ledger)
        self.assertEqual(done.returncode, 0, done.stderr)
        return json.loads(done.stdout)

    def test_burn_excludes_financing_investing_and_the_internal_transfer(self) -> None:
        data = self.figures("--through", "2026-06")
        burn = {row["month"]: row["net_burn"]["USD"] for row in data["months"]}
        # Hand-computed: operating = revenue - rent - payroll - software, per month.
        self.assertEqual(burn, {"2026-01": "-1000.00", "2026-02": "5000.00", "2026-03": "6000.00",
                                "2026-04": "4000.00", "2026-05": "5000.00", "2026-06": "5000.00"})
        may = next(row for row in data["months"] if row["month"] == "2026-05")
        # The seed round and the equipment purchase are shown, and are not burn.
        self.assertEqual((may["financing"]["USD"], may["investing"]["USD"]), ("100000.00", "-8000.00"))
        # The April transfer to savings moves no cash out of the perimeter.
        april = next(row for row in data["months"] if row["month"] == "2026-04")
        self.assertEqual((april["operating"]["USD"], april["closing"]["USD"]), ("-4000.00", "36000.00"))

    def test_runway_is_closing_cash_over_the_stated_average_burn(self) -> None:
        plan = self.figures("--through", "2026-06")["runway"]
        usd = plan["currencies"]["USD"]
        # (4000 + 5000 + 5000) / 3 = 4666.67; 118000 / 4666.666... = 25.2857 -> 25.3.
        self.assertEqual((plan["basis_months"], usd["average_net_burn"], usd["closing_cash"], usd["months"]),
                         (3, "4666.67", "118000.00", "25.3"))
        wider = self.figures("--through", "2026-06", "--runway-months", "6")["runway"]["currencies"]["USD"]
        # (-1000 + 5000 + 6000 + 4000 + 5000 + 5000) / 6 = 4000.00; 118000 / 4000 = 29.5.
        self.assertEqual((wider["average_net_burn"], wider["months"]), ("4000.00", "29.5"))

    def test_a_runway_basis_longer_than_the_history_is_not_stated(self) -> None:
        plan = self.figures("--through", "2026-02", "--months", "6", "--runway-months", "3")["runway"]
        self.assertEqual(plan["status"], "insufficient-history")
        self.assertEqual(plan["currencies"], {})
        self.assertIn("only 2 of the 3 months", plan["reason"])

    def test_a_ledger_that_is_not_burning_has_no_runway(self) -> None:
        # January alone: revenue exceeded outflows, so net burn is negative.
        data = self.figures("--through", "2026-01", "--months", "1", "--runway-months", "1")
        entry = data["runway"]["currencies"]["USD"]
        self.assertEqual(entry["status"], "not-burning")
        self.assertNotIn("months", entry)

    def test_unsupported_metrics_are_listed_as_not_computed(self) -> None:
        data = self.figures("--through", "2026-06")
        self.assertEqual(data["not_computed"]["metrics"], ["ARR", "MRR", "CAC", "LTV", "churn", "retention", "cohorts"])
        text = self.run_script("--through", "2026-06").stdout
        self.assertIn("## Not computed", text)
        self.assertIn("none is computed or estimated here", text)
        for forbidden in ("ARR:", "MRR:", "CAC:", "LTV:"):
            self.assertNotIn(f"\n{forbidden}", text)

    def test_the_cash_perimeter_and_its_basis_are_stated(self) -> None:
        text = self.run_script("--through", "2026-06").stdout
        self.assertIn("Assets:Bank:Checking (heuristic)", text)
        self.assertIn("Assets:Bank:Savings (heuristic)", text)

    def declared(self, ledger: Path, roles: dict[str, str]) -> Path:
        """The same books with a `cash-flow-role` under these accounts' opens."""
        lines = []
        for line in ledger.read_text(encoding="utf-8").splitlines():
            lines.append(line)
            words = line.split()
            if words[1:2] == ["open"] and words[2] in roles:
                lines.append(f'  cash-flow-role: "{roles.pop(words[2])}"')
        self.assertEqual(roles, {}, "an account to declare is not opened")
        copy = self.root / "declared.beancount"
        copy.write_text("\n".join(lines) + "\n", encoding="utf-8")
        return copy

    def test_trade_classed_by_root_is_named_beside_the_figures_it_is_missing_from(self) -> None:
        data = self.figures("--through", "2026-06", ledger=TRADE)
        # Only the bank fee is operating, so the runway is absurd ...
        usd = data["runway"]["currencies"]["USD"]
        self.assertEqual((usd["average_net_burn"], usd["months"]), ("10.00", "994.0"))
        # ... and the accounts the trade went through are named, with what they moved.
        classed = data["classed_by_root"]
        self.assertEqual(
            {(row["account"], row["section"], row["amounts"]["USD"]) for row in classed["accounts"]},
            {("Assets:AccountsReceivable", "investing", "6000.00"), ("Assets:Equipment", "investing", "-2000.00"),
             ("Equity:OwnerContributions", "financing", "20000.00"),
             ("Liabilities:AccountsPayable", "financing", "-18000.00"), ("Liabilities:Loan", "financing", "4000.00")})
        # Owner funding is not a question; the assets and liabilities are.
        self.assertEqual(classed["confirm"], ["Assets:AccountsReceivable", "Assets:Equipment",
                                              "Liabilities:AccountsPayable", "Liabilities:Loan"])
        text = self.run_script("--through", "2026-06", ledger=TRADE).stdout
        self.assertIn("Assets:AccountsReceivable 6,000.00 USD (investing)", text)
        self.assertIn("Liabilities:AccountsPayable -18,000.00 USD (financing)", text)
        self.assertIn(f"- {classed['reason']}\n", text)
        # The remedy is for trade; an investment or a loan stays where it is.
        self.assertIn('belong in burn, which takes `cash-flow-role: "operating"`', classed["reason"])
        self.assertIn("An investment, equipment or a loan belongs outside burn: leave it there", classed["reason"])

    def test_declared_trade_accounts_give_the_real_runway_and_leave_the_loan_outside_burn(self) -> None:
        books = self.declared(TRADE, {"Assets:AccountsReceivable": "operating", "Liabilities:AccountsPayable": "operating"})
        data = self.figures("--through", "2026-06", ledger=books)
        usd = data["runway"]["currencies"]["USD"]
        # 3000.00 + 10.00 - 1000.00 = 2010.00 a month; 9940.00 / 2010.00 = 4.945 -> 4.9.
        self.assertEqual((usd["average_net_burn"], usd["closing_cash"], usd["months"]), ("2010.00", "9940.00", "4.9"))
        # The press and the loan principal are still outside burn, and named as such.
        self.assertEqual(data["classed_by_root"]["confirm"], ["Assets:Equipment", "Liabilities:Loan"])
        self.assertNotIn("Receivable", data["classed_by_root"]["reason"])

    def test_nothing_to_confirm_prints_no_question(self) -> None:
        # Every asset and liability declared: owner funding is listed, nothing is asked.
        books = self.declared(TRADE, {
            "Assets:AccountsReceivable": "operating", "Liabilities:AccountsPayable": "operating",
            "Assets:Equipment": "investing", "Liabilities:Loan": "financing"})
        classed = self.figures("--through", "2026-06", ledger=books)["classed_by_root"]
        self.assertEqual([row["account"] for row in classed["accounts"]], ["Equity:OwnerContributions"])
        self.assertEqual((classed["confirm"], classed["reason"]), ([], None))
        text = self.run_script("--through", "2026-06", ledger=books).stdout
        self.assertIn("Equity:OwnerContributions 20,000.00 USD (financing)", text)
        self.assertNotIn("Before relying on burn or runway", text)
        # A month after the funding, with no other account by its root, says nothing at all.
        later = self.run_script("--through", "2026-03", "--months", "1", "--runway-months", "1", ledger=books).stdout
        self.assertIn("Runway", later)
        self.assertNotIn("by their root", later)

    def test_renamed_roots_and_an_unknown_role_are_read_by_type(self) -> None:
        books = self.root / "renamed.beancount"
        books.write_text(
            'option "operating_currency" "EUR"\n'
            'option "name_assets" "Activos"\noption "name_liabilities" "Pasivos"\n'
            'option "name_equity" "Patrimonio"\noption "name_income" "Ingresos"\n'
            "2026-01-01 open Activos:Bank EUR\n"
            '2026-01-01 open Activos:Clientes EUR\n  cash-flow-role: "Operating"\n'
            "2026-01-01 open Pasivos:Proveedores EUR\n"
            "2026-01-01 open Patrimonio:Capital EUR\n"
            '2026-01-02 * "Capital"\n  Activos:Bank 1000.00 EUR\n  Patrimonio:Capital\n'
            '2026-01-05 * "Cobro"\n  Activos:Bank 100.00 EUR\n  Activos:Clientes\n'
            '2026-01-07 * "Pago"\n  Pasivos:Proveedores 50.00 EUR\n  Activos:Bank\n', encoding="utf-8")
        month = ("--through", "2026-01", "--months", "1", "--runway-months", "1")
        classed = self.figures(*month, ledger=books)["classed_by_root"]
        self.assertEqual(classed["confirm"], ["Activos:Clientes", "Pasivos:Proveedores"])
        # A role in the wrong case is not read, so the line to fix is the one there.
        self.assertIn("Activos:Clientes 100.00 EUR (investing; its `cash-flow-role` 'Operating' is not one `bea` reads)",
                      self.run_script(*month, ledger=books).stdout)

    def test_a_period_before_the_ledger_starts_is_refused(self) -> None:
        done = self.run_script("--through", "2025-06", "--months", "3")
        self.assertEqual(done.returncode, 2)
        self.assertIn("starts in 2026-01", done.stderr)

    def test_bad_arguments_and_a_red_ledger_are_usage_errors(self) -> None:
        self.assertEqual(self.run_script("--through", "June").returncode, 2)
        self.assertEqual(self.run_script("--through", "2026-06", "--runway-months", "9").returncode, 2)
        broken = self.root / "broken.beancount"
        broken.write_text(FIXTURE.read_text() + '2026-06-29 * "Bad"\n  Expenses:Nowhere 1 USD\n  Assets:Bank:Checking\n')
        done = self.run_script("--through", "2026-06", ledger=broken)
        self.assertEqual(done.returncode, 2)
        self.assertIn("`bea check`", done.stderr)

    def test_the_ledger_is_not_modified(self) -> None:
        before = FIXTURE.read_bytes()
        self.run_script("--through", "2026-06")
        self.assertEqual(FIXTURE.read_bytes(), before)


def _load_script():
    spec = importlib.util.spec_from_file_location("business_metrics", SCRIPT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


METRICS = _load_script()


class FakeBea:
    """The script's `Bea` surface over canned answers, needing no ledger.

    History runs 2026-01 to 2026-06 with the fixture's hand-computed monthly
    operating flows; any other month reports zero flows with closing carried
    at June's balance, which is what `bea report cash-flow` returns for a
    month with no entries.
    """

    OPERATING = {
        "2026-01": "1000.00",
        "2026-02": "-5000.00",
        "2026-03": "-6000.00",
        "2026-04": "-4000.00",
        "2026-05": "-5000.00",
        "2026-06": "-5000.00",
    }
    CLOSING = "118000.00"

    def __init__(self, first: str | None = "2026-01-01", last: str | None = "2026-06-30") -> None:
        self.bounds = [] if first is None else [[first, last]]

    def data(self, *argv: str) -> dict:
        if argv[:1] == ("check",):
            return {}
        if argv[:1] == ("query",):
            return {"rows": self.bounds}
        month = argv[argv.index("--time") + 1]
        operating = self.OPERATING.get(month, "0")
        return {
            "totals": {
                "operating": {"USD": operating} if operating != "0" else {},
                "investing": {},
                "financing": {},
            },
            "sections": {"operating": [], "investing": [], "financing": []},
            "invalid_role_values": [],
            "net_change": {},
            "closing": {"USD": self.CLOSING},
            "rounding_residual": False,
            "cash_accounts": [{"account": "Assets:Bank:Checking", "role_source": "heuristic"}],
        }


class BusinessMetricsWindowing(unittest.TestCase):
    """Months outside the ledger's dated entries are not counted, either side."""

    def test_months_after_the_last_entry_are_not_counted(self) -> None:
        data = METRICS.collect(FakeBea(), "2026-07", 7)
        self.assertEqual([row["month"] for row in data["rows"]],
                         ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"])
        plan = METRICS.runway(data["rows"], "2026-07", 3)
        self.assertEqual(plan["status"], "insufficient-history")
        self.assertEqual(plan["currencies"], {})
        self.assertIn("only 2 of the 3 months", plan["reason"])

    def test_a_period_after_the_last_entry_is_refused(self) -> None:
        with self.assertRaises(METRICS.MetricsError) as caught:
            METRICS.collect(FakeBea(), "2026-12", 6)
        self.assertEqual(caught.exception.code, 2)
        self.assertIn("ends in 2026-06", str(caught.exception))

    def test_a_ledger_with_no_dated_entries_is_refused(self) -> None:
        with self.assertRaises(METRICS.MetricsError) as caught:
            METRICS.collect(FakeBea(first=None), "2026-06", 6)
        self.assertEqual(caught.exception.code, 2)
        self.assertIn("no dated entries", str(caught.exception))


if __name__ == "__main__":
    unittest.main(verbosity=2)
