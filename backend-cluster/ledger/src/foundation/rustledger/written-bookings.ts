import type { QueryResult } from "@rustledger/wasm";
import { blankCommentsAndStrings } from "./bql-guard-scans";

const IS_PRINT = /^\s*print(?![\w$])/iu;
/** A printed `open`, its account, and the `"NONE"` that ends its line. */
const OPENED_NONE = /^(\s*\d{4}-\d{2}-\d{2} open (\S+)[^\n]*?) "NONE"(?=\n|$)/u;

/**
 * `result` with each `open` a `PRINT` lists over the rewritten copy ending in
 * the booking method the ledger wrote, or in none: the copy opens an account
 * whose padding sits beside its lots `"NONE"`, to be read as booked (w6/m14).
 * A query on the accounts table reads a copy without that change.
 */
export function withWrittenBookings(
  query: string,
  result: QueryResult,
  written: ReadonlyMap<string, string | undefined>,
): QueryResult {
  if (written.size === 0 || !IS_PRINT.test(blankCommentsAndStrings(query)))
    return result;
  return {
    ...result,
    rows: result.rows.map((row) =>
      row.map((cell) =>
        typeof cell === "string"
          ? cell.replace(OPENED_NONE, (line, open: string, account: string) => {
              if (!written.has(account)) return line;
              const booking = written.get(account);
              return booking === undefined ? open : `${open} "${booking}"`;
            })
          : cell,
      ),
    ),
  };
}
