/**
 * A call whose string, built on one row, could pass what a worker holds, on
 * the live engine in process (w31-routine/386). rustledger 0.24.0 builds a call's
 * whole string before it returns it, and running out of memory traps the
 * instance: `SELECT subst('', '<40,000 × x>', '<40,000 × y>') LIMIT 1`, 80 KB,
 * built about 1.6 GB and trapped it in under a second over two postings, and
 * thirty nested `subst('.+', '$0$0', …)` around `narration`, 654 bytes, after
 * 12 s and 3.5 GB. The service now refuses a call that can build more than
 * `MAX_CALL_BYTES` before the engine reads it, and a query whose calls build
 * too much on each of a ledger's rows; it answers a call at the limit and the
 * calls people write as before.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test). Each refusal
 * is timed as the request path runs the query (the complexity refusal, then
 * the worker's query path) through `grown`, against the same shape at a
 * sixteenth of its size: a call that nests a sixteenth as deep, a literal a
 * sixteenth as long, or a sixteenth of the ledger's postings. A wall-clock
 * second did not hold: CI takes about three times as long as a laptop, and a
 * loaded machine longer still.
 */
import { ok } from "node:assert";
import { bqlComplexityRefusal } from "@/features/ledger/service/bql-complexity";
import { normalizeBqlQueryForEngine } from "@/features/ledger/service/ledger-shell-service";
import { grown, SCALE } from "@/foundation/rustledger/__tests__/growth";
import { queryLedgerFilesResultInProcess } from "@/foundation/rustledger/engine";

/** `postings` postings, two to a transaction, each narration `narration`. */
const ledgerOf = (postings: number, narration = (day: number) => `Pay ${day}`) => ({
  "main.bean": [
    "2020-01-01 open Assets:Cash USD",
    "2020-01-01 open Income:Salary USD",
    ...Array.from({ length: postings / 2 }, (_, day) => {
      const date = new Date(Date.UTC(2020, 0, 2 + (day % 3000)))
        .toISOString()
        .slice(0, 10);
      return `${date} * "Corner Shop" "${narration(day)}" #food\n  Assets:Cash 10 USD\n  Income:Salary\n`;
    }),
  ].join("\n"),
});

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
  return {
    message: refusal ?? result?.errors[0]?.message,
    result,
  };
}

/** `body` wrapped in `depth` calls of `open`, each closed by `)`. */
const nested = (open: string, body: string, depth: number) =>
  `${open.repeat(depth)}${body}${")".repeat(depth)}`;

export async function verifyStringOutput(): Promise<void> {
  const two = ledgerOf(2);
  const many = ledgerOf(1000);
  const long = ledgerOf(2, () => "x".repeat(20_000));
  const chain = (levels: number) => {
    let query = "SELECT narration AS s";
    for (let level = 0; level < levels; level += 1) {
      query = `SELECT subst('.+', '$0$0', s) AS s FROM (${query})`;
    }
    return query;
  };
  const builds =
    /^Query refused: its (subst|upper)\(\) at position \d+ can build a string of up to [\d,]+ bytes on each row, more than the limit of 16,777,216\./;
  const rowWork =
    /^Query refused: it does [\d,]+ units of work on each row it reads, and this ledger's tables hold up to [\d,]+ rows: .*each string a subst\(\), upper\(\), lower\(\) or joinstr\(\) call can build/;

  // Refused before the engine builds the string. Each shape is a function
  // of its size, given in full.
  for (const [shape, full, sized, refusal] of [
    [
      "subst('', '<40,000 × x>', '<40,000 × y>')",
      40_000,
      (n: number) =>
        [
          two,
          `SELECT subst('', '${"x".repeat(n)}', '${"y".repeat(n)}') LIMIT 1`,
        ] as const,
      builds,
    ],
    [
      "30 nested subst('.+', '$0$0', …) around narration",
      30,
      (n: number) =>
        [
          two,
          `SELECT ${nested("subst('.+', '$0$0', ", "narration", n)} LIMIT 1`,
        ] as const,
      builds,
    ],
    [
      "30 SELECTs, each a subst() of the one inside",
      30,
      (n: number) => [two, chain(n)] as const,
      builds,
    ],
    [
      "16 nested upper() around a literal",
      16,
      (n: number) =>
        [two, `SELECT ${nested("upper(", `'${"x".repeat(64)}'`, n)}`] as const,
      builds,
    ],
    [
      "subst('', '<1,000 × x>', narration) over a 20,000-byte narration",
      1000,
      (n: number) =>
        [long, `SELECT subst('', '${"x".repeat(n)}', narration)`] as const,
      builds,
    ],
    [
      "subst('', '<4,095 × x>', '<4,095 × y>') over 1,000 postings",
      1000,
      (n: number) =>
        [
          n === 1000 ? many : ledgerOf(n),
          `SELECT subst('', '${"x".repeat(4095)}', '${"y".repeat(4095)}')`,
        ] as const,
      rowWork,
    ],
  ] as const) {
    const [small, large] = [sized(Math.floor(full / SCALE)), sized(full)];
    const { value, ms, limit } = await grown(
      () => served(...small),
      () => served(...large),
    );
    ok(
      refusal.test(value.message ?? ""),
      `${shape} is refused, not: ${value.message?.slice(0, 200)}`,
    );
    ok(
      ms < limit,
      `${shape} is refused in ${ms.toFixed(0)} ms, under ${limit.toFixed(0)} ms (64 times the same at a sixteenth of its size)`,
    );
  }

  // Answered as before: a call at the limit over two postings, the same
  // replacement over a short narration, and the calls people write. Since
  // 0.25 the engine refuses a pattern that can match the empty string, which
  // stock answers (w6/m14), so these replace each character; the bound is
  // the same.
  for (const [files, query, rows, cell] of [
    [
      two,
      `SELECT length(subst('.', '${"x".repeat(4095)}', '${"y".repeat(4095)}'))`,
      2,
      4095 * 4095,
    ],
    [two, `SELECT length(subst('.', '${"x".repeat(1000)}', narration))`, 2, 5000],
    [
      many,
      "SELECT subst('\\s+', '-', narration), upper(payee), lower(account), joinstr(tags), subst('^(\\w+):.*', '$1', account) WHERE account = 'Assets:Cash'",
      500,
      "Pay-0",
    ],
    [
      many,
      "SELECT joinstr(other_accounts) AS o, count(*) AS n GROUP BY o ORDER BY o",
      2,
      "Assets:Cash",
    ],
  ] as const) {
    const { message, result } = await served(files, query);
    ok(
      message === undefined &&
        result?.rows.length === rows &&
        result.rows[0]?.[0] === cell,
      `${query.slice(0, 60)}… answers ${rows} rows starting ${cell}, not: ${message?.slice(0, 200)} (${result?.rows.length} rows, ${String(result?.rows[0]?.[0]).slice(0, 40)})`,
    );
  }
  // 0.25 refuses a subst() pattern that can match the empty string (`^`, `$`,
  // `\s*`, ''), where stock beanquery and 0.24 answered (w6/m14). The
  // refusal is the engine's, served as it writes it. Red once the engine
  // answers one again.
  const empty = await served(two, "SELECT subst('^', '> ', narration) LIMIT 1");
  ok(
    /invalid regex '\^': it uses a pattern that can match an empty string/.test(
      empty.message ?? "",
    ),
    `the engine still refuses subst('^', …), which stock answers (w6/m14), not: ${empty.message?.slice(0, 200)}`,
  );
  console.log(
    "✓ a call that can build a string past the limit is refused before the engine builds it (long subst() literals, nested subst() and upper(), a chain of subqueries, a long replacement over a long ledger value, calls over many rows), and a call at the limit and ordinary string calls answer (w31-routine/386)",
  );
}
