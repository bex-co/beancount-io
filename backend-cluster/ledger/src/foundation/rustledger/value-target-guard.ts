import type { QueryResult } from "@rustledger/wasm";
import { callArgSpans } from "./bql-call-args";

/**
 * The currency target of the two-argument `value(position, 'CCY')`
 * (w23-routine/184).
 *
 * rustledger 0.24.0 converts when the target is a currency with a price path,
 * but a target it cannot resolve — `'BOGUS'`, a lowercase `'usd'`, a code the
 * ledger never names — is silently ignored and the units come back, so the
 * column reads as a valuation that never happened. Same rule as the report
 * `conversion` check (w23-routine/156): a literal target the ledger does not know is
 * refused before the query runs, listing the currencies it does. The check is
 * necessary-not-sufficient on purpose — a known currency with no price path
 * still degrades to units (the disclosure half, w23-routine/180) — so it can never
 * refuse a conversion that works.
 *
 * Only literal targets are judged (including literals wrapped in balanced
 * grouping parentheses such as `('BOGUS')`, w31-routine/531): a column, an
 * expression, or a date (`value(position, date('2025-01-01'))`, which stock
 * blesses) abstains. The scan skips string literals when looking for the call,
 * so a narration that says `value(x, 'y')` is not a call. Remove once the
 * engine refuses the target itself; the live check in
 * `scripts/verify-rustledger.ts` shows when.
 */
const SPACE = /\s/;

/**
 * The string literal inside `query.slice(start, end)`, after stripping any
 * balanced outer grouping parentheses and surrounding whitespace, or
 * `undefined` when the argument is not a single string literal.
 *
 * Peeling matching `(` and `)` from both ends in lockstep is equivalent to
 * quote-aware balanced outer paren unwrapping when the remainder is verified
 * to be one single- or double-quoted literal: compound expressions such as
 * `('A') + ('B')` leave `'A') + ('B'`, whose opening quote closes before the
 * end and is rejected, while literals containing parentheses such as `('(')`
 * leave `'('`, a single literal whose inner character is quoted and therefore
 * balanced. Because each peeled `(` and string literal is visited at most once
 * across nested calls, the scan stays O(n) in query length.
 */
function literalTarget(
  query: string,
  start: number,
  end: number,
): string | undefined {
  let lo = start;
  let hi = end;
  for (;;) {
    while (lo < hi && SPACE.test(query[lo] as string)) lo += 1;
    if (lo >= hi) return undefined;
    const first = query[lo];
    if (first !== "(" && first !== "'" && first !== '"') return undefined;
    while (hi > lo && SPACE.test(query[hi - 1] as string)) hi -= 1;
    if (first === "(") {
      if (lo + 1 < hi && query[hi - 1] === ")") {
        lo += 1;
        hi -= 1;
        continue;
      }
      return undefined;
    }
    if (hi - lo < 2 || query[hi - 1] !== first) return undefined;
    if (query.indexOf(first, lo + 1) !== hi - 1) return undefined;
    return query.slice(lo + 1, hi - 1);
  }
}

/** Literal currency targets of every two-argument `value(…)` call, in order. */
export function valueCurrencyTargets(query: string): string[] {
  const targets: string[] = [];
  for (const args of callArgSpans(query, "value")) {
    if (args.length !== 2) continue;
    const code = literalTarget(query, args[1].start, args[1].end);
    if (code !== undefined) targets.push(code);
  }
  return targets;
}

/**
 * The query error for a `value()` target the ledger does not know, or
 * `undefined`. `known` is read lazily: only a query with a literal target
 * pays for the commodity scan.
 */
export function valueTargetError(
  query: string,
  known: () => ReadonlySet<string>,
): QueryResult | undefined {
  const targets = valueCurrencyTargets(query);
  if (targets.length === 0) return undefined;
  const commodities = known();
  const unknown = targets.find((target) => !commodities.has(target));
  if (unknown === undefined) return undefined;
  const list = [...commodities].sort();
  const shown =
    list.length === 0
      ? ""
      : ` (${list.slice(0, 10).join(", ")}${list.length > 10 ? ", …" : ""})`;
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message: `value() target "${unknown}" is not a currency in this ledger${shown}: this query engine ignores such a target and returns the unconverted units. Pass a currency code the ledger names, in its exact case.`,
        code: null,
        phase: "query",
        hint: "Pass a currency the ledger names, exactly as spelled (for example 'USD'), or drop the second argument to value the position in its cost currency, as Beancount's one-argument value() does.",
        file: null,
        line: null,
        column: null,
        end_line: null,
        end_column: null,
        severity: "error",
      },
    ],
  };
}
