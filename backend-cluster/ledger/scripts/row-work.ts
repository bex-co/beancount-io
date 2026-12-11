/**
 * Much work done on each of a ledger's rows, on the live engine in process
 * (w31-routine/384, w31-routine/385). rustledger 0.24.0 evaluates a query's expressions on
 * every row it reads, so its work is their size times the rows:
 * `SELECT date, …(43,000)`, within the 262,144 bytes backend-v2 lets a query
 * hold, trapped the instance after 45 s over 1,000 postings, 52,000
 * GROUP BY keys took 4.8 s and 2.1 GB, and
 * `SELECT date WHERE account IN ('x', …(52,000))` took 18.8 s over 5,000
 * postings, comparing each row with every element. The worker now refuses a
 * query past `MAX_QUERY_WORK` before the engine reads it, and answers
 * `SELECT *`, the queries at the limit and an `IN (…)` list of 200 accounts
 * over 100,000 postings as before.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test). Each refusal
 * is timed as the request path runs the query: the complexity refusal, then
 * the worker's query path, which parses the ledger and reads the query
 * through every guard first (`query-guard-scale` checks those read in time
 * that grows with the query's length alone in jest). The time is checked
 * through `grown` against the request thread's own reading of the same text,
 * where the engine doing the work it refuses takes seconds to minutes. A
 * smaller query of the same shape is no yardstick: these sit near the limit,
 * and below it the engine does up to the limit's work. A wall-clock budget
 * did not hold: CI takes about three times as long as a laptop, and a loaded
 * machine longer still.
 */
import { ok } from "node:assert";
import { bqlComplexityRefusal } from "@/features/ledger/service/bql-complexity";
import { normalizeBqlQueryForEngine } from "@/features/ledger/service/ledger-shell-service";
import { grown } from "@/foundation/rustledger/__tests__/growth";
import { queryLedgerFilesResultInProcess } from "@/foundation/rustledger/engine";
import { MAX_QUERY_WORK, rowWork } from "@/foundation/rustledger/row-work";
import { TABLE_STAR_COLUMNS } from "@/foundation/rustledger/star-columns";

const CAP = 262_144;

/** `postings` postings, two to a transaction, one transaction a day. */
const ledgerOf = (postings: number) => ({
  "main.bean": [
    "2020-01-01 open Assets:Cash USD",
    "2020-01-01 open Income:Salary USD",
    ...Array.from({ length: postings / 2 }, (_, day) => {
      const date = new Date(Date.UTC(2020, 0, 2 + (day % 3000)))
        .toISOString()
        .slice(0, 10);
      return `${date} * "Pay ${day}"\n  Assets:Cash 10 USD\n  Income:Salary\n`;
    }),
  ].join("\n"),
});

const list = (n: number, item: string, separator = ", ") =>
  Array.from({ length: n }, () => item).join(separator);

/** The answer the request path gives `query`. */
async function served(files: Record<string, string>, query: string) {
  const refusal = bqlComplexityRefusal(query);
  const result =
    refusal === undefined
      ? await queryLedgerFilesResultInProcess(
          files,
          "main.bean",
          normalizeBqlQueryForEngine(query),
        )
      : undefined;
  return { message: refusal ?? result?.errors[0]?.message, result };
}

/** The most `n` for which `query(n)` does at most `MAX_QUERY_WORK` over `rows`. */
function atLimit(query: (n: number) => string, rows: number): number {
  const fixed = rowWork(query(0)).work;
  const each = rowWork(query(1)).work - fixed;
  return Math.floor((MAX_QUERY_WORK / rows - fixed) / each);
}

export async function verifyRowWork(): Promise<void> {
  const small = ledgerOf(1000);
  const large = ledgerOf(5000);
  const dates = (n: number) => `SELECT ${list(n + 1, "date")}`;
  const members = (n: number) =>
    `SELECT date WHERE account IN (${list(n, "'x'")}${n > 0 ? ", " : ""}'Assets:Cash')`;
  const datesAt = atLimit(dates, 1000);
  const membersAt = atLimit(members, 1000);

  // Past the limit: refused before the engine does the work.
  for (const [shape, files, query] of [
    ["SELECT date, …(52,000)", small, `SELECT ${list(52_000, "date", ",")}`],
    [
      "SELECT date, count(date) GROUP BY date, …(40,000)",
      small,
      `SELECT date, count(date) GROUP BY ${list(40_000, "date", ",")}`,
    ],
    [
      "SELECT date, …(5,000) LIMIT 1",
      small,
      `SELECT ${list(5000, "date")} LIMIT 1`,
    ],
    [`SELECT date, …(${datesAt + 2})`, small, dates(datesAt + 1)],
    [`IN (…(${membersAt + 2}))`, small, members(membersAt + 1)],
    [
      "SELECT date WHERE account IN ('x', …(52,000))",
      large,
      `SELECT date WHERE account IN (${list(52_000, "'x'")})`,
    ],
    [
      "HAVING account IN ('x', …(52,000))",
      large,
      `SELECT account, count(date) GROUP BY account HAVING account IN (${list(52_000, "'x'")})`,
    ],
    [
      "JOURNAL 'Assets' FROM account IN ('x', …(52,000))",
      large,
      `JOURNAL 'Assets' FROM account IN (${list(52_000, "'x'")})`,
    ],
    [
      "SELECT coalesce(NULL, …(40,000), account)",
      large,
      `SELECT coalesce(${list(40_000, "NULL")}, account)`,
    ],
    ["SELECT '…' of 250,000 bytes", large, `SELECT '${"x".repeat(250_000)}'`],
  ] as const) {
    ok(Buffer.byteLength(query) <= CAP, `${shape} fits the size cap`);
    const {
      value: { message },
      ms,
      limit,
    } = await grown(
      () => [bqlComplexityRefusal(query), normalizeBqlQueryForEngine(query)],
      () => served(files, query),
    );
    const rows = files === small ? "1,000" : "5,000";
    ok(
      new RegExp(
        `^Query refused: it does [\\d,]+ units of work on each row it reads, and this ledger's tables hold up to ${rows} rows`,
      ).test(message ?? ""),
      `${shape} over ${rows} postings is refused, not: ${message?.slice(0, 200)}`,
    );
    ok(
      ms < limit,
      `${shape} over ${rows} postings is refused in ${ms.toFixed(0)} ms, under ${limit.toFixed(0)} ms (64 times the request thread's reading of it)`,
    );
  }

  // Within it, answered as before: SELECT * over every posting, as many
  // columns or IN (…) elements as the limit allows, and an IN (…) list of 200
  // accounts over 100,000 postings, which never reads the rows.
  const accounts = [
    ...Array.from({ length: 199 }, (_, n) => `'Expenses:Category${n}:Food'`),
    "'Assets:Cash'",
  ].join(", ");
  for (const [files, query, columns, answered] of [
    [small, "SELECT * FROM #postings", TABLE_STAR_COLUMNS, 1000],
    [small, dates(datesAt), datesAt + 1, 1000],
    [small, members(membersAt), 1, 500],
    [
      ledgerOf(100_000),
      `SELECT date, account WHERE account IN (${accounts})`,
      2,
      50_000,
    ],
  ] as const) {
    const { message, result } = await served(files, query);
    ok(
      message === undefined &&
        result?.columns.length === columns &&
        result.rows.length === answered,
      `${query.slice(0, 40)}… answers ${answered} rows of ${columns} columns, not: ${message?.slice(0, 200)} (${result?.rows.length} rows)`,
    );
  }
  console.log(
    "✓ a query that does more work than the limit over a ledger's rows is refused (many values, long IN (…) lists, call arguments, literals), and SELECT *, queries at the limit and an IN (…) list of 200 accounts over 100,000 postings answer (w31-routine/384, w31-routine/385)",
  );
}
