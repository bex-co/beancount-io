import type { BeancountError, FileMap } from "@rustledger/wasm";
import { isSkippedLine } from "./parseable-files";
import { SOURCE_DATE } from "./source-date";
import { endsInsideString, loadedFiles } from "./source-slice";
import { stockTokens } from "./stock-token-walk";
import { withStrayQuotesMasked } from "./stray-quotes";

/**
 * The mid-currency balance tolerance (w23-routine/197, w31-routine/594).
 *
 * Beancount's grammar writes a tolerance as `number ~ number currency` — the
 * currency comes once, at the end (`balance Assets:Cash 49.75 ~ 0.05 USD`).
 * rustledger 0.24.0 also accepts `49.75 USD ~ 0.05 USD`, `(9999) USD ~ 0.05 USD`,
 * `9999USD ~ 0.05 USD`, and `2026-01-02balance Assets:Cash 50 USD ~ 0.05 USD`,
 * so a line stock `bean-check` rejects (`syntax error, unexpected TILDE`) read
 * as check-clean here and committed without a word. Reported as an error at its
 * line so every surface that reads the ledger's errors — `checkLedger`, the
 * post-write report, entry-write gates — sees what stock would. Remove once the
 * engine rejects the spelling; the live check in `scripts/verify-rustledger.ts`
 * shows when.
 *
 * Syntactic and abstaining on doubt: a column-0 line starting with a date (any
 * spelling stock's lexer reads, `2026/08/30` and `2026-8-30` too: w31-routine/107)
 * and `balance` (spaced or date-glued: w31-routine/594) is walked with stock's
 * token walker (`stockTokens`): account, arithmetic expression (including
 * parenthesized expressions), currency (spaced or glued to the number or `)`,
 * including futures `/ES` and lone capitals), and `~`. The valid spelling has
 * `~` straight after the number expression, so it never matches; a line with a
 * lexer or parser error before `~` (`X~`, `1,00`, unclosed `(`, `balances`,
 * `balanceAssets:`) stops before `~` and keeps its own error. A line inside a
 * multiline `"..."` string is skipped by tracking string state across lines
 * (like `routed-includes`).
 */
const MAYBE_BALANCE_LINE = new RegExp(
  String.raw`^${SOURCE_DATE}[ \t\r]*balance`,
  "u",
);

/**
 * The currency written immediately before `~` on a column-0 `balance` line
 * with a stock-invalid mid-currency tolerance, or `undefined` when `line` is
 * not one.
 */
function midCurrencyTolerance(
  line: string,
  endsFile: boolean,
): string | undefined {
  if (!line.includes("~") || !MAYBE_BALANCE_LINE.test(line)) {
    return undefined;
  }
  const walk = stockTokens(line, endsFile);
  if (
    !walk.take("DATE") ||
    !walk.take("BALANCE") ||
    !walk.take("ACCOUNT") ||
    !walk.expression()
  ) {
    return undefined;
  }
  const currency = walk.tokens[walk.at];
  if (!walk.take("CURRENCY", "CAPITAL") || !walk.sees("TILDE")) {
    return undefined;
  }
  return line.slice(currency!.start, currency!.end);
}

/**
 * Every 0-based line in `lines` (already passed through `withStrayQuotesMasked`)
 * that holds a column-0 mid-currency balance tolerance, mapped to the currency
 * written before `~`. Shared with `stock-syntax-errors.ts` so `BALANCE`'s
 * `TILDE` stop suppresses a duplicate `P0012` if and only if
 * {@link midCurrencyToleranceErrors} reports `TOLERANCE` on that exact line.
 */
export function midCurrencyTolerancesInLines(
  lines: readonly string[],
): Map<number, string> {
  const found = new Map<number, string>();
  let inString = false;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    // Beancount skips a line starting with `*`, `#`, `:`, `!`, `&`, `?` or
    // `%` whole: a `"` on it opens nothing (w31-routine/099). Inside a string
    // the character is content instead.
    if (!inString && isSkippedLine(line)) continue;
    if (!inString) {
      const currency = midCurrencyTolerance(line, index === lines.length - 1);
      if (currency !== undefined) {
        found.set(index, currency);
      }
    }
    inString = endsInsideString(line, inString);
  }
  return found;
}

export function midCurrencyToleranceErrors(
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  const errors: BeancountError[] = [];
  for (const file of loadedFiles(files, entryPoint)) {
    const source = files[file] ?? "";
    if (!source.includes("~") || !source.includes("balance")) continue;
    // Read with the strings stock reads (w31-routine/266, w31-routine/269).
    const lines = withStrayQuotesMasked(source).split("\n");
    for (const [index, currency] of midCurrencyTolerancesInLines(lines)) {
      errors.push({
        message: `Invalid balance tolerance: the currency goes once, after the tolerance ("49.75 ~ 0.05 ${currency}"), not before the "~". Beancount rejects "${currency} ~" with a syntax error, so this line fails outside this service.`,
        code: "TOLERANCE",
        phase: "validate",
        hint: null,
        file,
        line: index + 1,
        column: 1,
        end_line: null,
        end_column: null,
        severity: "error",
      });
    }
  }
  return errors;
}
