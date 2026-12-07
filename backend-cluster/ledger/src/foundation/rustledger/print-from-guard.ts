import type { QueryResult } from "@rustledger/wasm";

const PRINT_FROM = /^\s*print\s+from\b/i;
const SCOPE_ONLY =
  /^(?:open\s+on\s+\d+-\d+-\d+\s*)?(?:close(?:(?:\s+on)?\s+\d+-\d+-\d+)?\s*)?(?:clear\s*)?;?$/i;
const OPEN = /^open\b/i;
const CLOSE = /\bclose(\s+on)?\b/i;

/**
 * rustledger 0.24.0 applies a PRINT filter only to transactions (w5/1201),
 * and no PRINT window at all: `PRINT FROM CLOSE ON …` and `FROM OPEN ON …`
 * printed every directive in the ledger (w31-routine/322). Both are refused. A bare
 * `PRINT FROM` and `FROM CLEAR` are left to the engine and its CLEAR guard.
 */
export function printFromError(query: string): QueryResult | undefined {
  const prefix = PRINT_FROM.exec(query);
  if (!prefix) return undefined;
  const scope = query.slice(prefix[0].length).trim();
  if (!SCOPE_ONLY.test(scope)) {
    return refusal(
      "This engine cannot apply PRINT FROM predicates to non-transaction directives.",
      "Use SELECT … FROM entries WHERE … for filtered rows, or plain PRINT for the complete ledger in Beancount syntax.",
    );
  }
  const close = CLOSE.exec(scope);
  const clauses = [
    ...(OPEN.test(scope) ? ["OPEN ON"] : []),
    ...(close ? [close[1] ? "CLOSE ON" : "CLOSE"] : []),
  ];
  if (clauses.length === 0) return undefined;
  return refusal(
    `This engine does not apply PRINT FROM ${clauses.join(" … ")}: it would print every directive in the ledger.`,
    "Use plain PRINT for the complete ledger in Beancount syntax, or SELECT … FROM entries WHERE date … for the entries in a date range, without OPEN ON's opening balances.",
  );
}

function refusal(reason: string, hint: string): QueryResult {
  return {
    columns: [],
    rows: [],
    errors: [
      {
        message: `${reason} ${hint}`,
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
