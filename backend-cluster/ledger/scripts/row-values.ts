/**
 * Many values computed on each of a ledger's rows, on the live engine in
 * process (w31/384). rustledger 0.24.0 computes each SELECT's columns and its
 * GROUP BY and ORDER BY keys on every row it reads, so its work is those
 * values times the rows: `SELECT date, …(43,000)`, within the 262,144 bytes
 * backend-v2 lets a query hold, trapped the instance after 45 s over 1,000
 * postings, and 52,000 GROUP BY keys took 4.8 s and 2.1 GB. The worker now
 * refuses a query past `MAX_QUERY_CELLS` before the engine reads it, and
 * answers `SELECT *` and a query at the limit as before.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test). Each refusal
 * comes within `BOUND_MS`, as the request path runs the query: the
 * complexity refusal, then the worker's query path, which parses the ledger
 * and reads the query through every guard first (`query-guard-scale` checks
 * those read in time that grows with the query's length alone in jest).
 */
import { ok } from "node:assert";
import { bqlComplexityRefusal } from "@/features/ledger/service/bql-complexity";
import { normalizeBqlQueryForEngine } from "@/features/ledger/service/ledger-shell-service";
import { queryLedgerFilesResultInProcess } from "@/foundation/rustledger/engine";
import {
  MAX_QUERY_CELLS,
  TABLE_STAR_COLUMNS,
} from "@/foundation/rustledger/star-columns";

const CAP = 262_144;
const BOUND_MS = 5000;
const POSTINGS = 1000;

/** 1,000 postings, two to a transaction, one transaction a day. */
const FILES = {
  "main.bean": [
    "2020-01-01 open Assets:Cash USD",
    "2020-01-01 open Income:Salary USD",
    ...Array.from({ length: POSTINGS / 2 }, (_, day) => {
      const date = new Date(Date.UTC(2020, 0, 2 + day))
        .toISOString()
        .slice(0, 10);
      return `${date} * "Pay ${day}"\n  Assets:Cash 10 USD\n  Income:Salary\n`;
    }),
  ].join("\n"),
};
const REFUSED =
  /^Query refused: it computes [\d,]+ values for each row it reads .* up to 1,000 rows/;

const list = (n: number, item: string, separator = ", ") =>
  Array.from({ length: n }, () => item).join(separator);

/** The answer the request path gives `query`, and how long it took. */
async function served(query: string) {
  const started = performance.now();
  const refusal = bqlComplexityRefusal(query);
  const result =
    refusal === undefined
      ? await queryLedgerFilesResultInProcess(
          FILES,
          "main.bean",
          normalizeBqlQueryForEngine(query),
        )
      : undefined;
  return {
    message: refusal ?? result?.errors[0]?.message,
    result,
    ms: performance.now() - started,
  };
}

export async function verifyRowValues(): Promise<void> {
  const atLimit = Math.floor(MAX_QUERY_CELLS / POSTINGS);
  // Past the limit: refused before the engine computes a value.
  for (const [shape, query] of [
    ["SELECT date, …(52,000)", `SELECT ${list(52_000, "date", ",")}`],
    [
      "SELECT date, count(date) GROUP BY date, …(40,000)",
      `SELECT date, count(date) GROUP BY ${list(40_000, "date", ",")}`,
    ],
    ["SELECT date, …(5,000) LIMIT 1", `SELECT ${list(5000, "date")} LIMIT 1`],
    [
      `SELECT date, …(${atLimit + 1})`,
      `SELECT ${list(atLimit + 1, "date")}`,
    ],
  ] as const) {
    ok(Buffer.byteLength(query) <= CAP, `${shape} fits the size cap`);
    const { message, ms } = await served(query);
    ok(
      REFUSED.test(message ?? ""),
      `${shape} over ${POSTINGS} postings is refused, not: ${message?.slice(0, 200)}`,
    );
    ok(
      ms < BOUND_MS,
      `${shape} over ${POSTINGS} postings is refused in ${ms.toFixed(0)} ms, under ${BOUND_MS} ms`,
    );
  }

  // Within it, answered as before: SELECT * over every posting, and as many
  // columns as the limit allows.
  for (const [query, columns] of [
    ["SELECT * FROM #postings", TABLE_STAR_COLUMNS],
    [`SELECT ${list(atLimit, "date")}`, atLimit],
  ] as const) {
    const { message, result } = await served(query);
    ok(
      message === undefined &&
        result?.columns.length === columns &&
        result.rows.length === POSTINGS,
      `${query.slice(0, 40)}… answers ${POSTINGS} rows of ${columns} columns, not: ${message?.slice(0, 200)}`,
    );
  }
  console.log(
    "✓ a query that computes more values than the limit over a ledger's rows is refused, and SELECT * and a query at the limit answer (w31/384)",
  );
}
