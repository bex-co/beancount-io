import type { QueryResult } from "@rustledger/wasm";
import { blankBlockComments } from "./bql-guard-scans";
import { nearestCalendarDay, stockDateRefusal } from "./refused-dates";

/**
 * A date literal that is not a calendar day (w31-routine/196).
 *
 * Stock beanquery 0.2.0 lexes `[0-9]{4}-[0-9]{2}-[0-9]{2}` as a date
 * wherever it starts a token and builds it with `date.fromisoformat`, so
 * `2026-06-31`, `2026-02-29` (a common year), `2026-13-01` and
 * `0000-01-01` stop the query with `day is out of range for month`,
 * `month must be in 1..12` or `year 0 is out of range`, in every
 * statement form. rustledger 0.24.0 reads the same text as a date only
 * when the day exists, and otherwise as `2026 - 06 - 31`: the SELECT list
 * answers the number `1989`, a comparison fails with `cannot compare
 * values`, and `FROM OPEN ON` / `CLOSE ON` with `unexpected token 'ON'`,
 * none of which names the date. The query is refused before it runs,
 * naming the literal, stock's reason, and the nearest real date.
 *
 * The token rule is stock's: not preceded by a word character, digit or
 * `.` (`12026-06-31` is an integer and `1.2026-06-31` a decimal there),
 * and whatever follows (`2026-06-310` fails in stock too). String
 * literals are blanked by the no-escape rule the BQL stages share, and
 * block comments and `;` comments are dropped, so only the query text
 * itself is read. A real date never fires.
 *
 * Remove once the engine refuses an impossible date itself; the live check
 * in `scripts/verify-rustledger.ts` shows when.
 */
const DATE_TOKEN = /(?<![\w.])(\d{4})-(\d{2})-(\d{2})/g;

export function dateLiteralError(query: string): QueryResult | undefined {
  const text = blankBlockComments(query)
    .replace(/'[^']*'|"[^"]*"/g, "''")
    .replace(/;[^\n]*/g, " ");
  for (const match of text.matchAll(DATE_TOKEN)) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const reason = stockDateRefusal(year, month, day);
    if (reason === undefined) continue;
    const example = nearestCalendarDay(year, month, day);
    const hint = `Write dates as YYYY-MM-DD with a real month and day, for example ${example}.`;
    return {
      columns: [],
      rows: [],
      errors: [
        {
          message: `invalid date literal ${match[0]}: ${reason}. ${hint}`,
          code: null,
          phase: "query",
          hint,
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
  return undefined;
}
