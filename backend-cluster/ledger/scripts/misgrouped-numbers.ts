/**
 * A number whose commas stock refuses, on the live engine through the real
 * services (w31-routine/321). Beancount 3.2.3's lexer reads `1,2` as one number and
 * refuses it (`ValueError: Invalid number format: '1,2'`), and its parser
 * drops the directive, so `bean-check`, `bea check` and Fava leave the
 * transaction out of every balance and name the number. rustledger 0.24.0
 * reads `note: 1,2` as `1` and `{1,2 USD}` clean: the hosted ledger dropped
 * the transaction with no error, or kept it. Stock also reads `1,,000` (two
 * commas after the first digit) as 1000, which the engine refuses in an
 * amount; it is handed `01,000` (`withDoubleCommasRead`).
 *
 * Each row's errors and cash balance below are stock `bean-check` and
 * `bean-query`'s on the same text, at stock's lines; the service keeps the
 * engine's words for the failed balance (stock: `Balance failed for
 * 'Assets:Cash': expected 90.00 USD != accumulated 100.00 USD (10.00 too
 * much)`).
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { surfaces, units } from "./bare-total-cost-sale";

/** The probe line goes in as metadata under the header, as a posting, or as a posting's metadata. */
type Place = "meta" | "posting" | "postmeta";

/** A transaction holding `line`, then a balance that holds only with it. */
function ledger(place: Place, line: string): string {
  return [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food",
    "2026-01-01 open Equity:Opening",
    "",
    '2026-01-02 * "fund"',
    "  Assets:Cash  100.00 USD",
    "  Equity:Opening",
    "",
    '2026-02-01 * "probe"',
    ...(place === "meta" ? [line] : []),
    place === "posting" ? line : "  Expenses:Food  10.00 USD",
    ...(place === "postmeta" ? [line] : []),
    "  Assets:Cash  -10.00 USD",
    "",
    "2026-02-02 balance Assets:Cash  90.00 USD",
    "",
  ].join("\n");
}

const invalid = (number: string) =>
  `ValueError: Invalid number format: '${number}'`;
const FAILED =
  "Balance failed for Assets:Cash: expected 90.00 USD, got 100.00 USD";

/** Each row, its line, and the number stock refuses there. */
const ROWS: Array<[Place, string, number, string]> = [
  ["meta", "  note: 1,2", 10, "1,2"],
  ["meta", "  amt: 12,34.5 USD", 10, "12,34.5"],
  ["meta", "  note: 1,2 + 1", 10, "1,2"],
  ["postmeta", "    ref: 1234,567", 11, "1234,567"],
  ["posting", "  Expenses:Food  10.00 USD {1,2 USD}", 10, "1,2"],
  ["posting", "  Expenses:Food  10.00 USD @ 1,23 USD", 10, "1,23"],
  ["posting", "  Expenses:Food  1,0.00 USD", 10, "1,0.00"],
];

/** A probe of `1,,000.00 USD` from a fund of `2,,000.00 USD`, which stock books as 1000 and 2000. */
const DOUBLE_COMMAS = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  2,,000.00 USD",
  "  Equity:Opening",
  "",
  '2026-02-01 * "probe"',
  "  Expenses:Food  1,,000.00 USD",
  "  Assets:Cash",
  "",
  "2026-02-02 balance Assets:Cash  1000.00 USD",
  "",
].join("\n");

export async function verifyMisgroupedNumbers(): Promise<void> {
  // Since 0.25 the raw engine refuses `note: 1,2` and drops the probe, as
  // stock does, but in its own words (w6/m14); it still refuses
  // `1,,000.00 USD`. Once it says stock's ValueError for the one and reads the
  // other as stock does, drop misgroupedNumbers' report and
  // withDoubleCommasRead.
  const mod = await loadRustledger();
  const raw = (source: string) => {
    const ledger = mod.Ledger.fromFiles({ "main.bean": source }, "main.bean");
    const errors = ledger.getErrors().map((error) => error.message);
    const probes = ledger
      .getDirectives()
      .filter(
        (directive: DirectiveJson) =>
          directive.type === "transaction" && directive.narration === "probe",
      ).length;
    ledger.free();
    return [errors, probes];
  };
  const noted = { "main.bean": ledger("meta", "  note: 1,2") };
  deepStrictEqual(
    [
      raw(noted["main.bean"]),
      mod
        .parseMultiFile(noted, "main.bean")
        .errors.some((error) => error.message.startsWith("ValueError")),
    ],
    [[["parse errors in main.bean", FAILED], 0], false],
    "the raw engine says stock's ValueError for note: 1,2 now, or keeps its transaction again; check it reads as stock does, then drop the w31-routine/321 report (w6/m14)",
  );
  deepStrictEqual(
    (raw(DOUBLE_COMMAS)[0] as string[])[0],
    "parse errors in main.bean",
    "the raw engine reads 1,,000.00 USD now; check it reads 1000 as stock does, then drop withDoubleCommasRead (w31-routine/321)",
  );

  for (const [place, line, at, number] of ROWS) {
    const read = await surfaces("misgrouped", ledger(place, line));
    deepStrictEqual(
      {
        errors: [...read.errors].sort((a, b) => Number(a[0]) - Number(b[0])),
        balances: read.balances,
      },
      {
        errors: [
          [at, invalid(number)],
          [place === "posting" ? 13 : 14, FAILED],
        ],
        balances: [["Assets:Cash", units("100.00", "USD")]],
      },
      `${line.trim()}: stock's error at its line, and the transaction leaves every balance, as stock drops it (w31-routine/321)`,
    );
  }
  for (const line of ["  note: 1,234.56", "  note: 1,,234"]) {
    const read = await surfaces("misgrouped", ledger("meta", line));
    deepStrictEqual(
      [read.errors, read.balances],
      [[], [["Assets:Cash", units("90.00", "USD")]]],
      `${line.trim()}: a number stock reads stays clean and counts (w31-routine/321)`,
    );
  }
  const doubled = await surfaces("misgrouped", DOUBLE_COMMAS);
  deepStrictEqual(
    [doubled.errors, doubled.balances],
    [[], [["Assets:Cash", units("1000.00", "USD")]]],
    "1,,000.00 USD books 1000 USD, as stock reads it (w31-routine/321)",
  );
}
