#!/usr/bin/env python3
"""Build a reconciled report pack from one local Beancount ledger, through `bea`.

Writes CSV statements, SUMMARY.md (headline figures, tie-outs, visible gaps)
and EVIDENCE.md (input digests, commands, output digests) into --out. Every
figure comes from `bea` JSON or CSV output; this script only reads, hashes and
compares. Standard library only.

Exit status: 0 every performed tie-out passed; 2 bad usage or a ledger `bea`
refuses; 1 a `bea` command failed; 3 the pack was written but a tie-out
failed (SUMMARY.md says NOT RECONCILED and shows each difference).
"""

from __future__ import annotations

import argparse
import csv
import glob
import hashlib
import json
import os
import re
import subprocess
import sys
from decimal import Decimal
from pathlib import Path
from typing import Any

STATEMENTS = (
    ("balance-sheet", "balance-sheet.csv", True),
    ("income-statement", "income-statement.csv", True),
    ("trial-balance", "trial-balance.csv", True),
    ("cash-flow", "cash-flow.csv", False),
    ("holdings", "holdings.csv", True),
)
INCLUDE = re.compile(r'^\s*include\s+"([^"]+)"', re.MULTILINE)
OPERATING = re.compile(r'^\s*option\s+"operating_currency"\s+"([^"]+)"', re.MULTILINE)
#: Valuations that leave amounts in more than one commodity.
PER_COMMODITY = ("units", "at_cost", "at_value")
#: bea computes to 28 significant digits; less than this share of what was summed is not an amount.
DIGITS = Decimal("1e-24")
Balance = dict[str, Any]
Amounts = dict[str, Decimal]


class PackError(Exception):
    def __init__(self, message: str, code: int = 1, *, missing_prices: bool = False) -> None:
        super().__init__(message)
        self.code = code
        self.missing_prices = missing_prices


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def closure(root: Path) -> list[Path]:
    """The root file and every file it includes, found by reading `include` lines."""
    seen: dict[Path, None] = {}
    pending = [root.resolve()]
    while pending:
        current = pending.pop()
        if current in seen or not current.is_file():
            continue
        seen[current] = None
        text = current.read_text(encoding="utf-8", errors="replace")
        for pattern in INCLUDE.findall(text):
            if "://" in pattern:
                continue  # a URL include is outside the digest; EVIDENCE.md says so
            target = pattern if os.path.isabs(pattern) else str(current.parent / pattern)
            pending.extend(Path(match).resolve() for match in sorted(glob.glob(target, recursive=True)))
    return sorted(seen)


def operating_currencies(root: Path) -> list[str]:
    """The ledger's operating currencies with the root file's first, as Beancount keeps them."""
    files = [root, *(path for path in closure(root) if path != root)]
    found = [currency for path in files for currency in OPERATING.findall(path.read_text(encoding="utf-8", errors="replace"))]
    return list(dict.fromkeys(found))


def digest_of(files: list[Path], base: Path) -> tuple[str, list[tuple[str, str]]]:
    rows = [(os.path.relpath(path, base), sha256(path)) for path in files]
    combined = hashlib.sha256("\n".join(f"{name} {value}" for name, value in rows).encode()).hexdigest()
    return combined, rows


def failure(argv: tuple[str, ...], done: subprocess.CompletedProcess[str]) -> PackError:
    """bea's own error message, with the way out when the cause is a missing price."""
    text = (done.stderr or done.stdout).strip()
    # A ledger `bea check` refuses is the caller's to fix, like a usage error.
    code = 2 if done.returncode == 2 or argv[:1] == ("check",) else 1
    try:
        error = json.loads(text)["error"]
    except (ValueError, KeyError, TypeError):
        return PackError(f"`bea {' '.join(argv)}` failed (exit {done.returncode}): {text}", code)
    lines = [f"`bea {' '.join(argv)}` failed (exit {done.returncode}): {error['message']}", *map(str, error.get("details", []))]
    missing = bool(error.get("result", {}).get("missing_prices"))
    if missing:
        lines.append("Add the missing prices, or build with --conversion at_cost for book value (holdings are left out without prices).")
    return PackError("\n".join(lines), code, missing_prices=missing)


class Bea:
    def __init__(self, executable: str, ledger: Path | None) -> None:
        self.executable, self.ledger = executable, ledger

    def run(self, *argv: str, json_output: bool = True) -> subprocess.CompletedProcess[str]:
        command = [self.executable, "--no-input"]
        if json_output:
            command.append("--json")
        if self.ledger is not None:
            command += ["--file", str(self.ledger)]
        try:
            return subprocess.run([*command, *argv], capture_output=True, text=True, encoding="utf-8", check=False)
        except FileNotFoundError:
            raise PackError(f"`{self.executable}` is not installed or not on PATH; install bea first.", 2) from None

    def envelope(self, *argv: str) -> dict[str, Any]:
        done = self.run(*argv)
        if done.returncode != 0:
            raise failure(argv, done)
        return json.loads(done.stdout)

    def data(self, *argv: str) -> dict[str, Any]:
        return self.envelope(*argv)["data"]


def dec(balance: Balance | None) -> dict[str, Decimal | None]:
    return {currency: None if value is None else Decimal(value) for currency, value in (balance or {}).items()}


def total(tree: dict[str, Any] | None) -> dict[str, Decimal | None]:
    return dec(tree["balance_children"]) if tree else {}


def residuals(left: dict[str, Decimal | None], right: dict[str, Decimal | None]) -> tuple[dict[str, Decimal], bool]:
    """Per-currency `left + right`; the flag is true when any side could not be valued."""
    out: dict[str, Decimal] = {}
    unvalued = False
    for currency in sorted(set(left) | set(right)):
        a, b = left.get(currency, Decimal(0)), right.get(currency, Decimal(0))
        if a is None or b is None:
            unvalued = True
            continue
        out[currency] = a + b
    return out, unvalued


def show(balance: dict[str, Any]) -> str:
    return ", ".join(f"{value} {currency}" for currency, value in sorted(balance.items())) or "0"


def add(into: Amounts, currency: str, number: Decimal) -> None:
    into[currency] = into.get(currency, Decimal(0)) + number


def tidy(balance: Amounts) -> Amounts:
    """For prose: 1093.00, not 1093.000000000000000000000000."""
    return {c: round(n, 12).normalize() if n.as_tuple().exponent < -12 else n for c, n in balance.items()}  # type: ignore[operator]


def less(left: Amounts, right: Amounts) -> Amounts:
    out = dict(left)
    for currency, number in right.items():
        add(out, currency, -number)
    return out


def literal(name: str) -> str:
    """A commodity or account name as a BQL string.

    Double quotes, because a commodity may hold an apostrophe (O'NEIL) and BQL has
    no escape for one: a backslash is a syntax error, and a doubled one stays doubled.
    """
    return f'"{name}"'


class Postings:
    """What the ledger's postings leave unbalanced through the period's end, in the pack's valuation.

    A posting with `@` balances by its price, so an exchange leaves both of its
    currencies in the books (Beancount's conversion balance), and in units a lot
    leaves itself and what it cost. A balance sheet that spans commodities cannot
    cancel to zero then: it must leave exactly this. Read with BQL, never from a
    statement (w1/669).
    """

    def __init__(self, bea: Bea, sheet: dict[str, Any], income: dict[str, Any], operating: list[str]) -> None:
        self.bea, self.valued_as, self.operating = bea, sheet["conversion"], operating
        self.start, self.end, self.as_of = sheet["period"]["start"], sheet["period"]["end_exclusive"], sheet["as_of"]
        flows = {income["income"]["account"], income["expenses"]["account"]}
        roots = flows | {sheet[name]["account"] for name in ("assets", "liabilities", "equity")}
        self.rates: dict[tuple[str, str, str], Decimal | None] = {}
        self.noise: Amounts = {}
        everything: Amounts = {}
        rooted: Amounts = {}
        cost: Amounts = {}
        cost_before: Amounts = {}
        # Income and expenses are worth what they were on their own day, balances what
        # they are at the period's end; only `at_value` reads prices, so only it needs days.
        day = "date" if self.valued_as == "at_value" else "NULL"
        rows = bea.data(
            "query",
            "--",
            f"SELECT root(account, 1) AS root, date < {self.start} AS before, {day} AS day, currency, cost_number, cost_currency, "
            f"sum(number) AS held WHERE date < {self.end} GROUP BY root, before, day, currency, cost_number, cost_currency",
        )["rows"]
        holdings = [
            (root, before, on if on and root in flows and not before else self.as_of, currency, None if number is None else (Decimal(number), paid_in), Decimal(held))
            for root, before, on, currency, number, paid_in, held in rows
        ]
        if self.valued_as == "at_value":
            wanted = {(currency, lot[1], when) for _, _, when, currency, lot, _ in holdings if lot}
            bare = {(currency, when) for _, _, when, currency, lot, _ in holdings if not lot} | {(lot[1], self.as_of) for *_, lot, _ in holdings if lot}
            self.read_rates(sorted(wanted | {(currency, target, when) for currency, when in bare for target in operating}))
        for root, before, when, currency, lot, units in holdings:
            worth_in, worth = self.value(units, currency, lot, when)
            cost_in, paid = (currency, units) if lot is None else (lot[1], units * lot[0])
            add(everything, worth_in, worth)
            add(cost, cost_in, paid)
            add(self.noise, worth_in, abs(worth) * DIGITS)
            add(self.noise, cost_in, abs(paid) * DIGITS)
            if root in roots:
                add(rooted, worth_in, worth)
            if before:
                add(cost_before, cost_in, paid)
        # bea may open a period with entries that net the earlier postings at cost.
        # Its sheet then leaves only what the period adds; the rest is on the opening line.
        opening: Amounts = {}
        for currency, number in cost_before.items():
            worth_in, worth = self.value(number, currency, None, self.as_of)
            add(opening, worth_in, worth)
        #: (left in the books, left in the five roots, left at cost) for each way of opening the period.
        self.ways = [(everything, rooted, cost), (less(everything, opening), less(rooted, opening), less(cost, cost_before))]
        self.chosen = self.ways[0]

    def read_rates(self, wanted: list[tuple[str, str, str]]) -> None:
        for at in range(0, len(wanted), 100):
            some = wanted[at : at + 100]
            columns = ", ".join(f"getprice({literal(base)}, {literal(quote)}, {when}) AS r{n}" for n, (base, quote, when) in enumerate(some))
            rows = self.bea.data("query", "--", f"SELECT {columns} LIMIT 1")["rows"]
            self.rates.update((key, None if rate is None else Decimal(rate)) for key, rate in zip(some, rows[0] if rows else []))

    def value(self, units: Decimal, currency: str, lot: tuple[Decimal, str] | None, when: str) -> tuple[str, Decimal]:
        """One holding in the pack's valuation, as bea documents each: (currency, number)."""
        if self.valued_as == "units" or (lot is None and self.valued_as == "at_cost"):
            return currency, units
        if lot is not None:
            rate = self.rates.get((currency, lot[1], when)) if self.valued_as == "at_value" else None
            return lot[1], units * (lot[0] if rate is None else rate)
        if currency not in self.operating:
            for target in self.operating:
                rate = self.rates.get((currency, target, when))
                if rate is not None:
                    return target, units * rate
        return currency, units

    def real(self, differences: Amounts) -> Amounts:
        """`differences` without what only the last digits of a long decimal make."""
        return {c: d for c, d in differences.items() if abs(d) > self.noise.get(c, Decimal(0))}

    def settle_sheet(self, held: dict[str, Decimal | None]) -> tuple[Amounts, bool]:
        """What the sheet leaves beyond the postings, by the way of opening the period that fits it best."""
        tried = []
        for way in self.ways:
            diff, unvalued = residuals(held, {c: -n for c, n in way[1].items()})
            tried.append((self.real(diff), unvalued, way))
        diff, unvalued, self.chosen = min(tried, key=lambda one: (len(one[0]), sum(map(abs, one[0].values()))))
        return diff, unvalued

    def disclosed(self) -> str | None:
        """The Left visible line for what the balance sheet leaves, or None when it cancels."""
        left = self.real(self.chosen[0])
        if not left:
            return None
        why = {
            "units": "currency exchanges booked with a price and lots held at cost",
            "at_cost": "currency exchanges booked with a price",
            "at_value": "currency exchanges booked with a price and changes in market value",
        }[self.valued_as]
        rows = self.bea.data("query", "--", f"SELECT sum(weight) AS accepted WHERE date < {self.end}")["rows"]
        accepted = self.real({a["units"]["currency"]: Decimal(a["units"]["number"]) for (held,) in rows for a in held or []})
        rounding = f", with {show(tidy(accepted))} of rounding the ledger's tolerance accepted" if accepted else ""
        if not self.real(less(left, accepted)):
            why, rounding = "rounding the ledger's tolerance accepted", ""
        return (
            f"The balance sheet does not cancel to zero in `{self.valued_as}`: {show(tidy(left))} is left by {why}{rounding}. "
            "The ledger's own postings leave the same amounts"
        )


class Check:
    def __init__(self, name: str, claim: str) -> None:
        self.name, self.claim, self.status, self.detail = name, claim, "pass", ""

    def settle(self, differences: dict[str, Decimal], unvalued: bool, allowance: dict[str, Decimal] | None = None) -> None:
        allowance = allowance or {}
        bad = {c: d for c, d in differences.items() if abs(d) > abs(allowance.get(c, Decimal(0)))}
        if bad:
            self.status, self.detail = "FAIL", "difference " + show(bad)
        elif unvalued:
            self.status, self.detail = "skipped", "a balance could not be valued (missing price); pass --conversion at_cost or add prices"
        elif any(differences.values()):
            self.status, self.detail = "pass", "difference within disclosed rounding residual " + show(differences)


def check_balance_sheet(sheet: dict[str, Any], postings: Postings | None) -> Check:
    check = Check(
        "Balance sheet balances",
        "assets + liabilities + equity (with current earnings) + what accounts outside the five roots hold = 0, in Beancount signs"
        if postings is None
        else "assets + liabilities + equity (with current earnings) = what a BQL sum of the ledger's postings leaves in those accounts, in Beancount signs",
    )
    assets, liabilities = total(sheet["assets"]), total(sheet["liabilities"])
    if sheet.get("equity_reconciled"):
        equity = dec(sheet["equity_total"])
    else:
        equity, _ = residuals(total(sheet["equity"]), dec(sheet["current_earnings"]))
    left, bad1 = residuals(assets, liabilities)
    # No section holds the accounts outside the five roots, and total equity
    # leaves them out: bea states their balance on its own line (w3-routine/685,
    # 686). Older bea has no such line and counts it in total equity.
    left, bad2 = residuals(left, dec(sheet.get("unrooted_balance")))
    diff, bad3 = residuals(left, equity)
    if postings is not None:
        diff, bad4 = postings.settle_sheet(dict(diff))
        bad3 = bad3 or bad4
    check.settle(diff, bad1 or bad2 or bad3 or any(v is None for v in equity.values()))
    return check


def check_profit(sheet: dict[str, Any], income: dict[str, Any]) -> Check:
    check = Check("Profit ties across statements", "income-statement net profit + balance-sheet current earnings = 0")
    diff, unvalued = residuals(dec(income["net_profit"]), dec(sheet["current_earnings"]))
    check.settle(diff, unvalued)
    return check


def check_trial_balance(trial: dict[str, Any], sheet: dict[str, Any], income: dict[str, Any], postings: Postings | None) -> Check:
    check = Check(
        "Trial balance agrees with the statements",
        "each root total in the trial balance equals the same root in its statement, and its valuation adjustment and rounding residual the balance sheet's"
        if postings is None
        else "each root total in the trial balance equals the same root in its statement, and what its other lines (in units, its conversions row) net is what the ledger's postings leave",
    )
    pairs = [(total(trial[r]), total(sheet[r])) for r in ("assets", "liabilities", "equity")]
    pairs += [(total(trial[r]), total(income[r])) for r in ("income", "expenses")]
    # A valued trial balance nets through the balance sheet's adjustment and rounding
    # lines; the sheet withholds them when it spans commodities. bea 0.4.1 and older
    # have no adjustment line, and older releases than w1/304 no separate rounding line.
    if sheet.get("equity_reconciled"):
        for line in ("valuation_adjustment", "rounding_residual", "unrooted_balance"):
            if trial.get(line) is not None and sheet.get(line) is not None:
                pairs.append((dec(trial[line]), dec(sheet[line])))
    elif postings is not None:
        _, rooted, cost = postings.chosen
        if postings.valued_as == "units":
            # In units the trial balance keeps the entry Beancount closes a period
            # with, which books the conversion balance at cost out through equity
            # (`Equity:Conversions:Current`). The sheet leaves that entry out.
            pairs[2] = (pairs[2][0], residuals(pairs[2][1], {c: -n for c, n in cost.items()})[0])  # type: ignore[assignment]
        elif trial.get("valuation_adjustment") is not None:
            lines: dict[str, Decimal | None] = {}
            for line in ("valuation_adjustment", "rounding_residual", "unrooted_balance"):
                lines = dict(residuals(lines, dec(trial.get(line)))[0])
            pairs.append((lines, {c: -n for c, n in rooted.items()}))
    differences: dict[str, Decimal] = {}
    unvalued = False
    for one, other in pairs:
        negated = {c: None if v is None else -v for c, v in other.items()}
        diff, bad = residuals(one, negated)
        unvalued = unvalued or bad
        for currency, value in (postings.real(diff) if postings else diff).items():
            differences[currency] = differences.get(currency, Decimal(0)) + abs(value)
    check.settle(differences, unvalued)
    return check


def cash_digits(flow: dict[str, Any]) -> Amounts:
    """What bea's 28-digit sums can lose in the last digits, on a lot with a repeating unit cost."""
    lost: Amounts = {}
    for line in ("opening", "net_change", "closing"):
        for currency, number in dec(flow[line]).items():
            add(lost, currency, abs(number or Decimal(0)) * DIGITS)
    return lost


def check_cash_roll(flow: dict[str, Any]) -> Check:
    check = Check("Cash rolls forward", "opening cash + net change = closing cash (any gap equals the disclosed rounding residual)")
    moved, bad1 = residuals(dec(flow["opening"]), dec(flow["net_change"]))
    negative_closing = {c: None if v is None else -v for c, v in dec(flow["closing"]).items()}
    gap, bad2 = residuals(moved, negative_closing)
    # The residual is what closing cash holds beyond opening and net change, so it
    # must cancel the gap. Allowing any gap up to its size would pass a wrong cent.
    diff, bad3 = residuals(dict(gap), dec(flow["rounding_residual"]))
    check.settle(diff, bad1 or bad2 or bad3, allowance=cash_digits(flow))
    if check.status == "pass":
        check.detail = "difference is the disclosed rounding residual " + show(gap) if any(gap.values()) else ""
    return check


def cash_postings(flow: dict[str, Any]) -> str | None:
    """The BQL condition for the cash accounts' postings through the period end, or None when there are none to read."""
    accounts = [entry["account"] for entry in flow["cash_accounts"]]
    end = flow["period"]["end_exclusive"]
    if not accounts or end is None:
        return None
    names = " OR ".join(f"account = {literal(a)}" for a in accounts)
    return f"({names}) AND date < {end}"


def check_cash_independent(bea: Bea, flow: dict[str, Any]) -> Check:
    check = Check("Closing cash is independently recomputed", "a BQL sum, at cost, of the cash accounts' postings through the period end = closing cash")
    postings = cash_postings(flow)
    if postings is None:
        check.status, check.detail = "skipped", "the ledger has no cash accounts or no dated activity"
        return check
    # Cash flow reads every amount at cost, so a fund or foreign cash held in lots
    # counts as what it cost (w1/667). The lots are netted before their cost is
    # taken, as the report does: a sum of each posting's cost differs from it in
    # the last digits once a `{{total}}` lot has a repeating unit cost.
    rows = bea.data("query", "--", f"SELECT account, cost(sum(position)) AS held WHERE {postings} GROUP BY account")["rows"]
    recomputed: dict[str, Decimal] = {}
    for _, held in rows:
        for amount in held:
            currency, number = amount["units"]["currency"], Decimal(amount["units"]["number"])
            recomputed[currency] = recomputed.get(currency, Decimal(0)) + number
    negated: dict[str, Decimal | None] = {currency: -number for currency, number in recomputed.items()}
    diff, unvalued = residuals(dec(flow["closing"]), negated)
    allowance = cash_digits(flow)
    for currency, residual in dec(flow["rounding_residual"]).items():
        add(allowance, currency, abs(residual or Decimal(0)))
    check.settle(diff, unvalued, allowance=allowance)
    return check


def gaps(bea: Bea, flow: dict[str, Any], sheet: dict[str, Any], income: dict[str, Any]) -> list[str]:
    """Classification gaps the pack leaves visible instead of resolving."""
    found: list[str] = []
    heuristic = [e["account"] for e in flow["cash_accounts"] if e.get("role_source") == "heuristic"]
    for activity in ("operating", "investing", "financing"):
        heuristic += [e["account"] for e in flow["sections"][activity] if e.get("role_source") == "heuristic"]
    if heuristic:
        found.append("Cash-flow class chosen by account name, not declared with `cash-flow-role`: " + ", ".join(sorted(set(heuristic))))
    if flow["invalid_role_values"]:
        found.append("Unknown cash-flow-role values: " + ", ".join(f"{v['account']}={v['value']!r}" for v in flow["invalid_role_values"]))

    postings = cash_postings(flow)
    if postings is not None:
        # `NONE` booking lets a lot be sold at a cost it was not bought at: the shares net to zero, their cost does not.
        lots = f"SELECT account, currency, cost(sum(position)) AS left WHERE {postings} AND cost_number IS NOT NULL GROUP BY account, currency HAVING sum(number) = 0"
        for account, commodity, left in bea.data("query", "--", lots)["rows"]:
            cost = {a["units"]["currency"]: a["units"]["number"] for a in left if Decimal(a["units"]["number"])}
            if cost:
                found.append(f"Closing cash counts {show(cost)} for {commodity} in {account}, which holds none: it was sold at another cost than it was bought at")

    def walk(node: dict[str, Any] | None) -> list[tuple[str, dict[str, Any]]]:
        if not node:
            return []
        out = [(node["account"], node["balance"])] if "uncategorized" in node["account"].lower() and node["balance"] else []
        return out + [pair for child in node["children"] for pair in walk(child)]

    for tree in (income["income"], income["expenses"]):
        for account, balance in walk(tree):
            found.append(f"Balance parked in {account}: {show(balance)}")
    period = sheet["period"]
    if period["start"] and period["end_exclusive"]:
        rows = bea.data("query", "--", f"SELECT id WHERE flag = '!' AND date >= {period['start']} AND date < {period['end_exclusive']} GROUP BY id")["rows"]
        if rows:
            found.append(f"{len(rows)} transaction(s) in the period are flagged `!` (pending review)")
    if sheet["unrooted_accounts"]:
        found.append("Accounts outside the five account roots, shown in no statement: " + ", ".join(sheet["unrooted_accounts"]))
    for source in sheet.get("price_sources", []):
        if source["freshness"] != "recent" or source["error"]:
            found.append(f"Price source {source['alias']} is {source['freshness']}" + (f" ({source['error']})" if source["error"] else ""))
    return found


def csv_rows(path: Path) -> int:
    with path.open(newline="", encoding="utf-8") as handle:
        return max(sum(1 for _ in csv.reader(handle)) - 1, 0)


def write_pack(args: argparse.Namespace) -> int:
    out = Path(args.out)
    bea = Bea(args.bea, Path(args.file) if args.file else None)
    probe = bea.envelope("check")
    if not probe["data"].get("valid", True):
        errors = "; ".join(str(error) for error in probe["data"].get("errors", [])[:3])
        raise PackError(f"The ledger does not pass `bea check`; fix it before packing: {errors}", 2)
    root = Path(probe["target"]["file"]).resolve()
    before, _ = digest_of(closure(root), root.parent)
    out.mkdir(parents=True, exist_ok=True)

    conversion = ["--conversion", args.conversion] if args.conversion else []
    common = ["--time", args.time]
    json_reports: dict[str, dict[str, Any]] = {}
    commands: dict[str, str] = {}
    omitted: list[str] = []
    for kind, filename, takes_conversion in STATEMENTS:
        extra = conversion if takes_conversion else []
        try:
            json_reports[kind] = bea.data("report", kind, *common, *extra)
        except PackError as exc:
            # Holdings are market values by nature: without prices the other statements still stand.
            if kind != "holdings" or not exc.missing_prices:
                raise
            omitted.append(f"`{filename}` was not produced: holdings need a price for every commodity held")
            (out / filename).unlink(missing_ok=True)
            continue
        csv_path = out / filename
        done = bea.run("report", kind, *common, *extra, "--format", "csv", "--output", str(csv_path), json_output=False)
        if done.returncode != 0:
            raise PackError(f"`bea report {kind} --format csv` failed: {done.stderr.strip()} (CSV output needs a bea release after 0.3.1)", 1)
        commands[filename] = "bea report " + " ".join([kind, *common, *extra, "--format csv"])

    sheet, income = json_reports["balance-sheet"], json_reports["income-statement"]
    trial, flow = json_reports["trial-balance"], json_reports["cash-flow"]
    postings = None
    if not sheet.get("equity_reconciled") and sheet["conversion"] in PER_COMMODITY and sheet["period"]["start"] and sheet["period"]["end_exclusive"]:
        postings = Postings(bea, sheet, income, operating_currencies(root))
    checks = [
        check_balance_sheet(sheet, postings),
        check_profit(sheet, income),
        check_trial_balance(trial, sheet, income, postings),
        check_cash_roll(flow),
        check_cash_independent(bea, flow),
    ]
    visible = omitted + gaps(bea, flow, sheet, income)
    if postings is not None and checks[0].status == "pass" and (left := postings.disclosed()):
        visible.append(left)

    files = closure(root)
    after, rows = digest_of(files, root.parent)
    if after != before:
        raise PackError("The ledger changed while the pack was being built; run it again on a quiet ledger.", 1)

    failed = [c for c in checks if c.status == "FAIL"]
    status = "NOT RECONCILED" if failed else ("RECONCILED (some checks skipped)" if any(c.status == "skipped" for c in checks) else "RECONCILED")
    period = sheet["period"]
    lines = [
        f"# Report pack — {args.time}",
        "",
        f"**Status: {status}**",
        "",
        f"Period {period['start']} through {sheet['as_of']}; valuation `{sheet['conversion']}`. "
        f"Ledger digest `{before[:16]}…` (see EVIDENCE.md). Beancount signs: credits negative; statements are not a statutory audit.",
        "",
        "## Headline figures",
        "",
        f"- Net worth: {show(sheet['net_worth'])}",
        f"- Net profit: {show(income['net_profit'])}",
        f"- Net change in cash: {show(flow['net_change'])} (opening {show(flow['opening'])}, closing {show(flow['closing'])})",
        "",
        "## Tie-outs",
        "",
        "| Check | Result | What it compares |",
        "| --- | --- | --- |",
        *[f"| {c.name} | {c.status}{(' — ' + c.detail) if c.detail else ''} | {c.claim} |" for c in checks],
        "",
        "## Left visible",
        "",
        *([f"- {item}" for item in visible] or ["- Nothing unclassified was found by the checks above."]),
        "",
        "## Files",
        "",
        *[f"- `{name}`" for name in [f for _, f, _ in STATEMENTS if f in commands] + ["EVIDENCE.md"]],
        "",
    ]
    (out / "SUMMARY.md").write_text("\n".join(lines), encoding="utf-8")

    evidence = [
        "# Evidence",
        "",
        f"Built with `{args.bea}` {bea.run('--version', json_output=False).stdout.strip()}.",
        "",
        "## Input snapshot",
        "",
        f"Combined digest `{before}` over these files (include lines read; URL includes and plugin inputs are outside it):",
        "",
        *[f"- `{name}` `{value}`" for name, value in rows],
        "",
        "## Outputs",
        "",
        "| File | Rows | SHA-256 | Command |",
        "| --- | --- | --- | --- |",
        *[f"| `{name}` | {csv_rows(out / name)} | `{sha256(out / name)}` | `{command}` |" for name, command in commands.items()],
        f"| `SUMMARY.md` | — | `{sha256(out / 'SUMMARY.md')}` | built from the JSON of the commands above |",
        "",
    ]
    (out / "EVIDENCE.md").write_text("\n".join(evidence), encoding="utf-8")
    print(f"{status}: {out}/SUMMARY.md")
    for check in checks:
        print(f"  {check.status:7} {check.name}" + (f" — {check.detail}" if check.detail else ""))
    return 3 if failed else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--time", required=True, help="Period for bea: 2026, 2026-06, or '2026-01 - 2026-06'")
    parser.add_argument("--out", required=True, help="Directory to write the pack into (created if missing)")
    parser.add_argument("--file", help="Root ledger (default: bea's own discovery)")
    parser.add_argument("--conversion", help="Valuation for the statements: a currency, units, at_cost or at_value")
    parser.add_argument("--bea", default="bea", help="The bea executable")
    try:
        return write_pack(parser.parse_args())
    except PackError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return exc.code


if __name__ == "__main__":
    sys.exit(main())
