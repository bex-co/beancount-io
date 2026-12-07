/**
 * A comment that holds U+2028, U+2029, U+0085 or a lone `\r`, on the live
 * engine through the real services (w31-routine/401). Beancount 3.2.3's lexer ends a
 * line at `\n` alone, so `; note<U+2028>include "hidden.bean"` is one comment
 * to it and to the engine. The line scanners that stand in for stock's
 * parser matched with the `m` flag, which ends a line at each of those but
 * U+0085 too: the include listed a file nothing loads, so a write the
 * ledger refuses for an unloaded file went there with a success message, the
 * commented `booking_method` refused every sale as AVERAGE, and the commented
 * `documents` root was reported missing. The answers below are stock
 * `bean-check` and `bean-query`'s on the same text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { deriveBeancountOptions } from "@/foundation/rustledger/beancount-options";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { collectSourceFiles } from "@/foundation/rustledger/file-map-loader";
import { fileMapRepoFactory } from "./single-file-repo";

const SEPARATORS = [
  ["U+2028", "\u2028"],
  ["U+2029", "\u2029"],
  ["U+0085", "\u0085"],
  ["a lone \\r", "\r"],
] as const;

const ledger = (separator: string) =>
  [
    "2026-09-01 open Assets:Cash USD",
    `; pasted note${separator}include "hidden.bean"`,
    `; pasted note${separator}option "booking_method" "AVERAGE"`,
    `; pasted note${separator}option "documents" "nowhere"`,
    "",
    "2026-09-01 open Assets:Broker QAAVG",
    "2026-09-01 open Income:Gains USD",
    "",
    '2026-09-02 * "buy"',
    "  Assets:Broker  2 QAAVG {10.00 USD}",
    "  Assets:Cash  -20.00 USD",
    "",
    '2026-09-03 * "sell"',
    "  Assets:Broker  -1 QAAVG {10.00 USD} @ 12.00 USD",
    "  Assets:Cash  12.00 USD",
    "  Income:Gains  -2.00 USD",
    "",
  ].join("\n");

const HIDDEN = "2026-09-01 open Assets:Hidden USD\n";

async function surfaces(name: string, separator: string) {
  const files = { "main.bean": ledger(separator), "hidden.bean": HIDDEN };
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    repoPaths: Object.keys(files),
    today: "2099-01-01",
  });
  const shell = new LedgerShellService(
    fileMapRepoFactory(files) as never,
    {} as never,
  );
  const result = await shell.queryShell({
    ledgerId: `synthetic/commented-line-separators-${name.replace(/\W+/gu, "")}`,
    userId: undefined,
    query:
      "SELECT account, units(sum(position)) AS units, cost(sum(position)) AS cost " +
      "WHERE account ~ 'Broker|Gains|Hidden' GROUP BY account ORDER BY account",
  });
  return {
    sourceFiles: collectSourceFiles(files, "main.bean"),
    errors: snapshot.errors.map((error) => [error.line, error.message]),
    rows: result.table?.rows,
  };
}

export async function verifyCommentedLineSeparators(): Promise<void> {
  // A line feed in the separator's place makes all three lines live: the
  // probe reads what it is meant to.
  const live = await surfaces("line-feed", "\n");
  deepStrictEqual(
    live.sourceFiles,
    ["hidden.bean", "main.bean"],
    "a live include is no longer listed; the probe below proves nothing (w31-routine/401)",
  );
  deepStrictEqual(
    live.errors.map(([, message]) => message),
    [
      "Document root 'nowhere' does not exist",
      "AVERAGE method is not supported",
    ],
    "a live AVERAGE option or documents root no longer reports; the probe below proves nothing (w31-routine/401)",
  );
  for (const [name, separator] of SEPARATORS) {
    deepStrictEqual(
      await surfaces(name, separator),
      {
        sourceFiles: ["main.bean"],
        errors: [],
        rows: [
          ["Assets:Broker", { QAAVG: "1" }, { USD: "10.00" }],
          ["Income:Gains", { USD: "-2.00" }, { USD: "-2.00" }],
        ],
      },
      `a comment holding ${name} reads as one line, as stock reads it (w31-routine/401)`,
    );
  }
  console.log(
    "✓ a comment holding U+2028, U+2029, U+0085 or a lone \\r names no include, booking method or documents root, as stock reads it (w31-routine/401)",
  );
}

/**
 * A live line whose trailing comment holds U+2028, U+2029 or U+0085, on the
 * live engine (w31-routine/402). The line scanners without the `m` flag read one
 * line, but their `.` stopped at U+2028 and U+2029, so such a line matched no
 * `(?:;.*)?$`: the options endpoint answered `name_assets` `Assets`, and a
 * `closing: "yes"` was no closing posting, so `check_closing`'s balance
 * failure went unheard. Stock `bean-check` 3.2.3 reads `Activos` and the
 * failure (`expected 0 USD != accumulated -50 USD`) with each separator.
 * A lone `\r` there stopped `.` too, and stock reads it the same, on a CRLF
 * ledger as well (w31-routine/403).
 */
const closingLedger = (line: (written: string) => string, eol = "\n") =>
  [
    line('option "name_assets" "Activos"'),
    'plugin "beancount.plugins.check_closing"',
    "2024-01-01 open Activos:Cash USD",
    "2024-01-01 open Liabilities:Loan USD",
    "",
    '2024-01-01 * "borrow"',
    "  Liabilities:Loan  -100 USD",
    "  Activos:Cash  100 USD",
    "",
    '2024-01-02 * "pay"',
    "  Liabilities:Loan  50 USD",
    line('    closing: "yes"'),
    "  Activos:Cash  -50 USD",
    "",
  ].join(eol);

async function closingSurfaces(source: string) {
  const files = { "main.bean": source };
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    repoPaths: Object.keys(files),
    today: "2099-01-01",
  });
  return {
    nameAssets: deriveBeancountOptions({
      title: snapshot.options.title,
      operatingCurrencies: snapshot.options.operating_currencies ?? [],
      source,
    }).name_assets,
    balanceErrors: snapshot.errors
      .map((error) => error.message.split("\n")[0])
      .filter((message) => message?.startsWith("Balance failed")),
  };
}

export async function verifyTrailingCommentSeparators(): Promise<void> {
  const LIVE = {
    nameAssets: "Activos",
    balanceErrors: [
      "Balance failed for Liabilities:Loan: expected 0 USD, got -50 USD",
    ],
  };
  // With both lines commented out, neither applies: the probe below reads
  // what it is meant to.
  deepStrictEqual(
    await closingSurfaces(
      closingLedger((written) => written.replace(/^[ \t]*/u, "$&; ")),
    ),
    { nameAssets: "Assets", balanceErrors: [] },
    "a commented-out option or closing marker now applies; the probe below proves nothing (w31-routine/402)",
  );
  for (const [name, separator] of [["a space", " "], ...SEPARATORS]) {
    for (const eol of ["\n", "\r\n"]) {
      deepStrictEqual(
        await closingSurfaces(
          closingLedger((written) => `${written} ; note${separator}more`, eol),
        ),
        LIVE,
        `a trailing comment holding ${name} leaves its line live, as stock reads it, with ${JSON.stringify(eol)} line ends (w31-routine/402, w31-routine/403)`,
      );
    }
  }
  console.log(
    "✓ a trailing comment holding U+2028, U+2029, U+0085 or a lone \\r leaves its option and closing marker live, on an LF or a CRLF ledger, as stock reads them (w31-routine/402, w31-routine/403)",
  );
}
