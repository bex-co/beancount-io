import BigNumber from "bignumber.js";
import type {
  BeancountError,
  DirectiveJson,
  LedgerOptions,
} from "@rustledger/wasm";
import {
  newCopyBudget,
  overBudgetErrors,
  takeCopies,
  type CopyBudget,
} from "./copy-budget";
import { pluginError, type PluginContext, type PluginResult } from "./types";
import {
  getDirectiveSourceLocation,
  inheritDirectiveSourceId,
  markGeneratedDirective,
} from "./provenance";
import { pythonStrip } from "./python-whitespace";
import { utcDate } from "../utc-date";

/**
 * Port of fava's `amortize_over` plugin (MIT, Cary Kempston). A transaction
 * carrying an `amortize_months: N` metadata key is split into N monthly copies,
 * each dated `date + n months` with the amount divided into per-period portions
 * (`Decimal.quantize` rounding, residue carried by the iterative split), and
 * **future-dated copies (> today) are dropped** — so financial totals reflect
 * only the amortization that has occurred so far. A copy that is malformed
 * (≠ 2 postings, or neither posting having units) is passed through with an
 * error so malformed plugin input never silently disappears from reports. `N`
 * is capped at {@link MAX_AMORTIZE_MONTHS}; an over-cap transaction is likewise
 * passed through untransformed with a ledger error. Each such error
 * ({@link AMORTIZE_REFUSED_CODE}) is placed at the refused transaction's own
 * file and line, as `bea check` reports fava's `AmortizationError`, so two
 * refused transactions can be told apart (w31-routine/319). A transaction whose
 * copies do not fit the ledger's `copyBudget` stays as written too, and one
 * error counts all of those.
 *
 * Fidelity notes vs. the Python original:
 * - `amortize_months` is read as `bea`'s copy reads it (`_whole_months`): a
 *   whole number written as a number or as ASCII digits in a string. An
 *   Amount (`3 USD`, which the WASM hands over as `{number, currency}`) and a
 *   string of other digits (an Arabic-Indic three) are refused in both
 *   (w31-routine/320). The WASM serializes a number as a plain string (`3` as `"3"`).
 * - Python interpolates the elided balancing posting before the plugin runs;
 *   rustledger does NOT (it emits the posting without `units`). We therefore
 *   derive either elided leg from the specified leg (a 2-posting amortized
 *   transaction is always balanced), and synthesize explicit units for both
 *   legs so downstream balances are correct either way.
 * - The number of decimal places is taken from the ORIGINAL amount string (not
 *   from BigNumber, which drops trailing zeros) so `600.00` amortizes to
 *   `200.00`, matching beancount's `quantize`.
 */

/** Decimal clone matching Python `Decimal` defaults (banker's rounding). */
const Amount = BigNumber.clone({
  DECIMAL_PLACES: 28,
  ROUNDING_MODE: BigNumber.ROUND_HALF_EVEN,
});

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

const META_KEY = "amortize_months";

/**
 * Hard cap on `amortize_months` — 1200 periods = 100 years. `amortize_months`
 * is user-authored ledger data, so an absurd value (`100000`) must degrade to a
 * ledger error on that transaction, not blow up report generation with an
 * unbounded split.
 */
export const MAX_AMORTIZE_MONTHS = 1200;

/** Code of every error for a transaction left whole instead of amortized. */
export const AMORTIZE_REFUSED_CODE = "TS_AMORTIZE_TRANSACTION_FAILED";

export function amortizeOver(
  directives: DirectiveJson[],
  _options: LedgerOptions,
  ctx: PluginContext,
): PluginResult {
  const out: DirectiveJson[] = [];
  const errors: BeancountError[] = [];
  const budget = ctx.copyBudget ?? newCopyBudget();
  const overBudget: DirectiveJson[] = [];
  directives.forEach((directive) => {
    if (
      directive.type === "transaction" &&
      directive.meta !== undefined &&
      META_KEY in directive.meta
    ) {
      const result = amortizeTransaction(directive, ctx.today, budget);
      if (result === null) {
        overBudget.push(directive);
        out.push(directive);
        return;
      }
      out.push(...result.entries);
      errors.push(...result.errs);
    } else {
      out.push(directive);
    }
  });
  errors.push(
    ...overBudgetErrors(
      "Transactions not amortized",
      AMORTIZE_REFUSED_CODE,
      overBudget,
    ),
  );
  return { directives: out, errors };
}

/** The transaction's copies, or null when they do not fit the budget. */
function amortizeTransaction(
  txn: Transaction,
  today: string,
  budget: CopyBudget,
): { entries: DirectiveJson[]; errs: BeancountError[] } | null {
  // Keep malformed input visible in reports while marking the ledger invalid:
  // dropping it would silently remove both sides from balances. The error
  // names the transaction's own line, which stays in the stream as written.
  const refuse = (
    message: string,
  ): { entries: DirectiveJson[]; errs: BeancountError[] } => {
    const source = getDirectiveSourceLocation(txn);
    return {
      entries: [txn],
      errs: [
        pluginError(message, {
          code: AMORTIZE_REFUSED_CODE,
          file: source?.filename,
          line: source?.lineno,
        }),
      ],
    };
  };
  if (txn.postings.length !== 2) {
    return refuse("Amortized transactions must have exactly two postings.");
  }
  const first = txn.postings[0];
  const second = txn.postings[1];
  // A posting the engine could not fill has an empty number: the transaction
  // is not booked, so it passes through as written (w31-routine/218).
  if (first.units?.number === "" || second.units?.number === "") {
    return { entries: [txn], errs: [] };
  }
  const specifiedUnits =
    first.units?.number !== undefined
      ? first.units
      : second.units?.number !== undefined
        ? second.units
        : undefined;
  if (specifiedUnits === undefined) {
    return refuse(
      "At least one posting of an amortized transaction must have units specified.",
    );
  }
  const months = wholeMonths(txn.meta?.[META_KEY]);
  if (months === null || months.isLessThan(1)) {
    return refuse("amortize_months must be a positive integer.");
  }
  if (months.isGreaterThan(MAX_AMORTIZE_MONTHS)) {
    // Passed through untransformed, as for other invalid period values, so the
    // books stay balanced and every report still renders.
    return refuse(
      `amortize_months is ${months.toFixed()}, which exceeds the maximum of ${MAX_AMORTIZE_MONTHS} months; the transaction was not amortized.`,
    );
  }
  const periods = months.toNumber();
  const copies = copiesDue(txn.date, periods, today);
  if (!takeCopies(budget, copies)) return null;

  const dp = decimalPlacesOf(specifiedUnits.number);
  const currency = specifiedUnits.currency;
  const magnitudes = splitAmount(
    new Amount(specifiedUnits.number).abs(),
    periods,
    dp,
  );

  const secondNeg =
    second.units !== undefined && second.units.number !== undefined
      ? new Amount(second.units.number).isNegative()
      : first.units !== undefined && first.units.number !== undefined
        ? !new Amount(first.units.number).isNegative()
        : false;
  const firstNeg =
    first.units !== undefined && first.units.number !== undefined
      ? new Amount(first.units.number).isNegative()
      : !secondNeg;

  const entries: DirectiveJson[] = [];
  for (const [n, magnitude] of magnitudes.slice(0, copies).entries()) {
    const date = addMonths(txn.date, n);
    const postings: Posting[] = [
      {
        ...first,
        units: { number: signed(magnitude, firstNeg, dp), currency },
      },
      {
        ...second,
        units: { number: signed(magnitude, secondNeg, dp), currency },
      },
    ];
    const amortized: DirectiveJson = {
      ...txn,
      date,
      narration: `${txn.narration ?? ""} (${n + 1}/${periods})`,
      postings,
    };
    inheritDirectiveSourceId(txn, amortized);
    markGeneratedDirective(amortized);
    entries.push(amortized);
  }
  return { entries, errs: [] };
}

/**
 * How many of a series' `periods` copies are dated up to today. Later copies
 * only get later, so the first one after today ends the series, as in `bea`'s
 * copy. The copy in today's own month is the last that can be due.
 */
function copiesDue(start: string, periods: number, today: string): number {
  const monthOf = (iso: string): number =>
    Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7));
  const elapsed = monthOf(today) - monthOf(start);
  if (elapsed < 0) return 0;
  const due = addMonths(start, elapsed) <= today ? elapsed + 1 : elapsed;
  return Math.min(due, periods);
}

/** Format a magnitude with the target sign + the original amount's decimals. */
function signed(magnitude: BigNumber, negative: boolean, dp: number): string {
  return (negative ? magnitude.negated() : magnitude).toFixed(dp);
}

/**
 * Faithful port of the Python `split_amount` recursion, unrolled to a LOOP so
 * the stack depth is constant regardless of `periods` (the recursion at one
 * frame per period overflowed the stack for large user-supplied values): each
 * period gets `remainder / remainingPeriods` quantized to the original amount's
 * exponent (banker's rounding), with the running remainder carried into the
 * subsequent periods — the final period IS the remainder, so the parts always
 * sum back EXACTLY to `amount`.
 */
function splitAmount(
  amount: BigNumber,
  periods: number,
  dp: number,
): BigNumber[] {
  const parts: BigNumber[] = [];
  let remainder = amount;
  for (let remaining = periods; remaining > 1; remaining -= 1) {
    const per = remainder
      .dividedBy(remaining)
      .decimalPlaces(dp, BigNumber.ROUND_HALF_EVEN);
    parts.push(per);
    remainder = remainder.minus(per);
  }
  parts.push(remainder);
  return parts;
}

/** Decimal places of a beancount number STRING (BigNumber drops trailing zeros). */
function decimalPlacesOf(numStr: string): number {
  const dot = numStr.indexOf(".");
  return dot === -1 ? 0 : numStr.length - dot - 1;
}

/**
 * Read `amortize_months` as `bea`'s `_whole_months` does, or null when it is
 * not a whole number: ASCII digits with an optional sign and fraction, between
 * whitespace Python's `str.strip()` removes. The value is exact, so a count
 * past the cap is named in full, as `bea` names it (w31-routine/320).
 */
function wholeMonths(value: unknown): BigNumber | null {
  if (typeof value !== "string") return null;
  const text = pythonStrip(value);
  if (!/^[+-]?[0-9]+(?:\.[0-9]+)?$/u.test(text)) return null;
  const parsed = new Amount(text);
  return parsed.isInteger() ? parsed : null;
}

/**
 * Add `n` calendar months to an ISO date, clamping the day to the target
 * month's last day (matches `dateutil.relativedelta(months=n)`:
 * `2020-01-31 + 1mo → 2020-02-29`). Hand-rolled UTC math — the repo deliberately
 * avoids a date dependency (see `directive-filter.ts` / `time-clamp.ts`).
 * Called only for months up to today's, so the year keeps its four digits.
 */
function addMonths(iso: string, n: number): string {
  const [year, month, day] = iso
    .split("-")
    .map((part) => Number.parseInt(part, 10));
  const monthIndex = month - 1 + n;
  const targetYear = year + Math.floor(monthIndex / 12);
  const targetMonth = ((monthIndex % 12) + 12) % 12;
  const lastDay = utcDate(targetYear, targetMonth + 1, 0).getUTCDate();
  const jsDate = utcDate(targetYear, targetMonth, Math.min(day, lastDay));
  const pad = (value: number, width: number): string =>
    String(value).padStart(width, "0");
  return `${pad(jsDate.getUTCFullYear(), 4)}-${pad(jsDate.getUTCMonth() + 1, 2)}-${pad(jsDate.getUTCDate(), 2)}`;
}
