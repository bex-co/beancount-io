/**
 * `*` items beside each other over a `FROM (SELECT …)`, on the live engine in
 * process (w31-routine/383). rustledger 0.24.0 builds a column for every column each
 * `*` stands for, so `SELECT *, …(1,000) FROM (SELECT x, …(8,000))`, 18 KB,
 * had it build 8,000,000 columns, in about a second and 330 MB, answering no
 * error; at the 262,144 bytes backend-v2 lets a query hold, 2,000 stars ask
 * for 170 million. Past `MAX_SELECT_COLUMNS` the ledger service refuses such
 * a query before the engine reads it: on the request thread
 * (`bqlComplexityRefusal`), and in the worker on its own. A `*` over every
 * column a query can name answers as it did.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test). Each refusal
 * is timed as the request path runs the query (the complexity refusal, then
 * the worker's query path) through `grown`, against the same shape at a
 * sixteenth of its size: the columns the engine builds grow with the stars
 * times the columns each stands for, 256 times over that, where the refusal
 * reads the text once. A wall-clock second did not hold: CI takes about three
 * times as long as a laptop, and a loaded machine longer still.
 */
import { deepStrictEqual, ok } from "node:assert";
import { bqlComplexityRefusal } from "@/features/ledger/service/bql-complexity";
import { normalizeBqlQueryForEngine } from "@/features/ledger/service/ledger-shell-service";
import { grown, SCALE } from "@/foundation/rustledger/__tests__/growth";
import { queryLedgerFilesResultInProcess } from "@/foundation/rustledger/engine";
import {
  MAX_SELECT_COLUMNS,
  selectColumns,
} from "@/foundation/rustledger/star-columns";

const CAP = 262_144;
const FILES = {
  "main.bean": [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Income:Salary USD",
    '2026-01-02 * "Pay"',
    "  Assets:Cash 10 USD",
    "  Income:Salary",
    "",
  ].join("\n"),
};
const REFUSED = /^Query refused: a SELECT asks for [\d,]+ columns/;

const list = (n: number, item: string) =>
  Array.from({ length: Math.floor(n) }, () => item).join(", ");

/** `head`, then `item, ` repeated until `head + … + tail` fills `size`. */
const filled = (head: string, item: string, tail: string, size = CAP) =>
  `${head}${`${item}, `.repeat(Math.floor((size - head.length - tail.length - item.length) / (item.length + 2)))}${item}${tail}`;

/** The answer the request path gives `query`. */
async function served(query: string) {
  const refusal = bqlComplexityRefusal(query);
  const result =
    refusal === undefined
      ? await queryLedgerFilesResultInProcess(
          FILES,
          "main.bean",
          normalizeBqlQueryForEngine(query),
        )
      : undefined;
  return { message: refusal ?? result?.errors[0]?.message, result };
}

/** `run` of `sized(1)` through `grown`, against `sized` at a sixteenth. */
function atScale<T>(sized: (part: number) => string, run: (query: string) => T) {
  const [smaller, query] = [sized(1 / SCALE), sized(1)];
  return grown(
    () => run(smaller),
    () => run(query),
  );
}

export async function verifyStarColumns(): Promise<void> {
  // Past the limit: refused before the engine builds a column. Each shape is
  // written at `part` of its size.
  for (const [shape, sized] of [
    [
      "SELECT *, …(1,000) FROM (SELECT x, …(8,000))",
      (part: number) =>
        `SELECT ${list(1000 * part, "*")} FROM (SELECT ${list(8000 * part, "x")})`,
    ],
    [
      "SELECT *, …(2,000) FROM (SELECT x, …) at the cap",
      (part: number) =>
        filled(`SELECT ${list(2000 * part, "*")} FROM (SELECT `, "x", ")", CAP * part),
    ],
    [
      "SELECT *, …(900) FROM (SELECT *, …(900) FROM (SELECT date, …)) at the cap",
      (part: number) =>
        filled(
          `SELECT ${list(900 * part, "*")} FROM (SELECT ${list(900 * part, "*")} FROM (SELECT `,
          "date",
          "))",
          CAP * part,
        ),
    ],
    [
      "SELECT *, …(100) FROM (SELECT *, …(100) FROM #postings)",
      (part: number) =>
        `SELECT ${list(100 * part, "*")} FROM (SELECT ${list(100 * part, "*")} FROM #postings)`,
    ],
  ] as const) {
    const bytes = Buffer.byteLength(sized(1));
    const { value, ms, limit } = await atScale(sized, served);
    ok(
      REFUSED.test(value.message ?? ""),
      `${shape}, ${bytes} bytes, is refused, not: ${value.message?.slice(0, 160)}`,
    );
    ok(
      ms < limit,
      `${shape}, ${bytes} bytes, is refused in ${ms.toFixed(0)} ms, under ${limit.toFixed(0)} ms (64 times the same at a sixteenth of its size)`,
    );
  }

  // The worker refuses on its own a text the request thread never passed:
  // more stars than its operators allow, at the cap. It reads the text
  // through every guard and rewrite first, each in time that grows with its
  // length alone (`query-guard-scale` checks that in jest).
  const { value: worker, ms, limit } = await atScale(
    (part) => filled("SELECT ", "*", ` FROM (SELECT ${list(100, "date")})`, CAP * part),
    (stars) => queryLedgerFilesResultInProcess(FILES, "main.bean", stars),
  );
  ok(
    REFUSED.test(worker.errors[0]?.message ?? "") && ms < limit,
    `stars that fill the cap are refused in the worker within ${limit.toFixed(0)} ms (64 times a sixteenth of them), not: ${worker.errors[0]?.message.slice(0, 160)} in ${ms.toFixed(0)} ms`,
  );

  // Within the limit, answered as before: a * over every column a query at
  // the cap names reads what naming them reads, and stars at the limit build
  // their columns.
  const named = filled("SELECT ", "date", "");
  const [plain, star] = [
    await served(named),
    await served(`SELECT * FROM (${named})`),
  ];
  ok(
    star.message === undefined && plain.message === undefined,
    `SELECT * FROM (SELECT date, …) at the cap answers, not: ${star.message?.slice(0, 160)}`,
  );
  deepStrictEqual(
    [star.result?.columns.length, star.result?.rows],
    [plain.result?.columns.length, plain.result?.rows],
    "SELECT * FROM (SELECT date, …) at the cap reads the rows SELECT date, … reads",
  );
  for (const query of [
    `SELECT ${list(MAX_SELECT_COLUMNS / 4096, "*")} FROM (SELECT ${list(4096, "date")})`,
    `SELECT ${list(MAX_SELECT_COLUMNS / 512, "*")} FROM (SELECT ${list(512, "date")})`,
  ]) {
    const { message, result } = await served(query);
    ok(
      message === undefined &&
        result?.columns.length === selectColumns(query) &&
        result.rows.length === 2,
      `${selectColumns(query)} columns, at the limit, answer two rows of them, not: ${message?.slice(0, 160)}`,
    );
  }
  console.log(
    "✓ * items that stand for more columns than a query can name are refused, and a * over the columns it names answers (w31-routine/383)",
  );
}
