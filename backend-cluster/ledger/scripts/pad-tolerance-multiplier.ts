/**
 * The inferred pad tolerance scales with `tolerance_multiplier` (live
 * engine). Stock's `get_balance_tolerance` reads the option from the options
 * map, so a 0.01 gap on a 2-place assertion pads under a zero multiplier and
 * is left unused under the default, while a 0.005 gap on a 3-place assertion
 * is left unused under a wide multiplier of 10 and pads under the default.
 * `pad-tolerance.ts` hardcoded the default 0.5, so both directions read
 * wrong here: a false "Unused Pad entry" (and a cascading balance failure)
 * where stock pads, and a kept padding where stock leaves the pad unused.
 *
 * The answers below are stock 3.2.3's on the same text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { FileMap } from "@rustledger/wasm";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { accountHierarchy, buildPriceMap } from "@/foundation/rustledger";
import {
  parseLedgerFiles,
  queryLedgerFilesResult,
} from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { fileMapRepoFactory } from "./single-file-repo";

async function served(
  option: string,
  asserted: string,
): Promise<{ padded: number; errors: string[] }> {
  const source = [
    "2024-01-01 open Assets:Cash USD",
    "2024-01-01 open Equity:Opening USD",
    ...(option ? [`option "tolerance_multiplier" "${option}"`] : []),
    '2024-01-02 * "opening"',
    "  Assets:Cash  100.00 USD",
    "  Equity:Opening",
    "2024-01-03 pad Assets:Cash Equity:Opening",
    `2024-01-04 balance Assets:Cash ${asserted} USD`,
    "",
  ].join("\n");
  const snapshot = await parseLedgerFiles({ "main.bean": source }, "main.bean", {
    today: "2099-01-01",
  });
  return {
    padded: snapshot.directives.filter(
      (directive) =>
        directive.type === "transaction" &&
        (directive.narration ?? "").includes("Padding inserted"),
    ).length,
    errors: snapshot.errors.map((error) => error.message),
  };
}

export async function verifyPadToleranceMultiplier(): Promise<void> {
  // A 0.01 gap on a 2-place assertion: stock pads at 0.0, leaves unused
  // (and the balance still passes) at the default.
  deepStrictEqual(await served("0.0", "100.01"), { padded: 1, errors: [] });
  deepStrictEqual(await served("", "100.01"), {
    padded: 0,
    errors: ["Unused Pad entry"],
  });
  // A 0.005 gap on a 3-place assertion: stock leaves unused at 10, pads at
  // the default.
  deepStrictEqual(await served("10", "100.005"), {
    padded: 0,
    errors: ["Unused Pad entry"],
  });
  deepStrictEqual(await served("", "100.005"), { padded: 1, errors: [] });
  console.log(
    "✓ pad tolerance follows the ledger's tolerance_multiplier (stock parity)",
  );
}

/**
 * w31-routine/563: indented, syntax-recovered, BOM-prefixed, and date-glued
 * `pad` directives must route BQL over the materialized stream so within-
 * tolerance padding dropped by the parse path never reappears in BQL, must
 * locate `E2003 Unused Pad entry` to the pad's `file:line`, and must blank the
 * unused pad before re-checking later balances.
 */
export async function verifyNonColumnZeroPadTolerance(): Promise<void> {
  const account = "Assets:QA:PadTest";
  const make = (padLine: string, extraBalance = true) =>
    [
      `2026-08-01 open ${account} USD`,
      "2026-08-01 open Equity:Opening-Balances USD",
      "",
      padLine,
      '2026-08-03 * "qa-pad-init"',
      `  ${account}  100.004 USD`,
      "  Equity:Opening-Balances",
      `2026-08-04 balance ${account}  100.00 USD`,
      ...(extraBalance ? [`2026-08-05 balance ${account}  200.00 USD`] : []),
      "",
    ].join("\n");

  // Canary: raw `@rustledger/wasm` 0.24 padded the within-tolerance 0.004 gap;
  // since 0.25 it drops the indented pad, so it invents no P txn (w6/m14).
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": make(`  2026-08-02 pad ${account} Equity:Opening-Balances`, false) },
    "main.bean",
  );
  const rawP = raw.query("SELECT date, flag FROM entries WHERE flag = 'P'");
  raw.free();
  deepStrictEqual(
    rawP.rows,
    [],
    "canary: raw rustledger invents no P txn on an indented pad since 0.25 (w31-routine/563)",
  );

  const cases: ReadonlyArray<{
    label: string;
    files: FileMap;
    unusedAt: [string, number];
    failedLine: number;
  }> = [
    {
      label: "column-0 control",
      files: {
        "main.bean": make(`2026-08-02 pad ${account} Equity:Opening-Balances`),
      },
      unusedAt: ["main.bean", 4],
      failedLine: 9,
    },
    {
      label: "space-indented pad",
      files: {
        "main.bean": make(`  2026-08-02 pad ${account} Equity:Opening-Balances`),
      },
      unusedAt: ["main.bean", 4],
      failedLine: 9,
    },
    {
      label: "tab-indented pad",
      files: {
        "main.bean": make(`\t2026-08-02 pad ${account} Equity:Opening-Balances`),
      },
      unusedAt: ["main.bean", 4],
      failedLine: 9,
    },
    {
      label: "slash-recovered pad",
      files: {
        "main.bean": make(
          `// 2026-08-02 pad ${account} Equity:Opening-Balances`,
        ),
      },
      unusedAt: ["main.bean", 4],
      failedLine: 9,
    },
    {
      label: "tag-recovered pad",
      files: {
        "main.bean": make(
          `#review 2026-08-02 pad ${account} Equity:Opening-Balances`,
        ),
      },
      unusedAt: ["main.bean", 4],
      failedLine: 9,
    },
    {
      label: "option-trailer recovered pad",
      files: {
        "main.bean": make(
          `option "title" "T" 2026-08-02 pad ${account} Equity:Opening-Balances`,
        ),
      },
      unusedAt: ["main.bean", 4],
      failedLine: 9,
    },
    {
      label: "date glued to pad keyword",
      files: {
        "main.bean": make(`2026-08-02pad ${account} Equity:Opening-Balances`),
      },
      unusedAt: ["main.bean", 4],
      failedLine: 9,
    },
    {
      label: "BOM-prefixed pad on line 1",
      files: {
        "main.bean": `\uFEFF2026-08-02 pad ${account} Equity:Opening-Balances\n${make("; pad above")}`,
      },
      unusedAt: ["main.bean", 1],
      failedLine: 10,
    },
    {
      label: "BOM-prefixed indented pad on line 1",
      files: {
        "main.bean": `\uFEFF  2026-08-02 pad ${account} Equity:Opening-Balances\n${make("; pad above")}`,
      },
      unusedAt: ["main.bean", 1],
      failedLine: 10,
    },
    {
      label: "BOM-prefixed pad in included file",
      files: {
        "main.bean": `include "pad.bean"\n${make("; pad included")}`,
        "pad.bean": `\uFEFF2026-08-02 pad ${account} Equity:Opening-Balances\n`,
      },
      unusedAt: ["pad.bean", 1],
      failedLine: 10,
    },
  ];

  const sumQuery = `SELECT account, sum(position) FROM postings WHERE account = '${account}' GROUP BY account`;
  const padTxnQuery = "SELECT date, flag, narration FROM entries WHERE flag = 'P'";

  for (const { label, files, unusedAt, failedLine } of cases) {
    const snapshot = await parseLedgerFiles(files, "main.bean", {
      today: "2099-01-01",
    });
    const paddingTxns = snapshot.directives.filter(
      (directive) =>
        directive.type === "transaction" && directive.flag === "P",
    );
    deepStrictEqual(
      paddingTxns.length,
      0,
      `${label}: snapshot drops within-tolerance padding`,
    );
    const prices = buildPriceMap(snapshot.directives);
    const tree = accountHierarchy(snapshot.directives, "Assets", "USD", prices);
    deepStrictEqual(
      tree.balance_children,
      { USD: "100.004" },
      `${label}: trial balance keeps unpadded 100.004 USD`,
    );
    deepStrictEqual(
      snapshot.errors
        .filter((error) => error.code === "E2003")
        .map((error) => [error.file, error.line]),
      [unusedAt],
      `${label}: E2003 Unused Pad entry locates to ${unusedAt.join(":")}`,
    );
    deepStrictEqual(
      snapshot.errors
        .filter((error) => error.code === "E2001")
        .map((error) => [error.line, error.message]),
      [
        [
          failedLine,
          `Balance failed for ${account}: expected 200.00 USD, got 100.004 USD`,
        ],
      ],
      `${label}: later failing balance reports unpadded 100.004 USD`,
    );

    const bqlSum = await queryLedgerFilesResult(files, "main.bean", sumQuery);
    const bqlP = await queryLedgerFilesResult(files, "main.bean", padTxnQuery);
    deepStrictEqual(
      bqlSum.errors,
      [],
      `${label}: direct BQL sum query has no errors`,
    );
    deepStrictEqual(
      bqlSum.rows,
      [
        [
          account,
          { positions: [{ units: { number: "100.004", currency: "USD" } }] },
        ],
      ],
      `${label}: direct BQL sum agrees with Journal and Trial Balance`,
    );
    deepStrictEqual(
      bqlP.rows,
      [],
      `${label}: direct BQL emits zero phantom P transactions`,
    );

    const shell = new LedgerShellService(
      fileMapRepoFactory(files) as never,
      {} as never,
    );
    const params = {
      ledgerId: `synthetic/pad-${label.replaceAll(/\W+/gu, "-")}`,
      userId: undefined,
    };
    const shellSum = await shell.queryShell({ ...params, query: sumQuery });
    const shellP = await shell.queryShell({ ...params, query: padTxnQuery });
    deepStrictEqual(
      shellSum.table?.rows,
      [[account, { USD: "100.004" }]],
      `${label}: LedgerShellService sum agrees with Journal and Trial Balance`,
    );
    deepStrictEqual(
      shellP.table?.rows,
      [],
      `${label}: LedgerShellService emits zero phantom P transactions`,
    );
  }
  console.log(
    "✓ indented, recovered, BOM-prefixed, and date-glued pads drop within-tolerance padding in BQL, locate E2003, and re-check later balances at unpadded totals (w31-routine/563)",
  );
}

/**
 * w31-routine/569: `inactivePads` must locate `E1003 Invalid reference to
 * inactive account` to the exact `file:line` of date-glued, indented,
 * BOM-prefixed, syntax-recovered, and glued-comment `pad` directives, matching
 * stock Beancount 3.2.3 and `E2003 Unused Pad entry`.
 */
export async function verifyNonColumnZeroInactivePads(): Promise<void> {
  const closed = "Assets:QA:Closed";
  const open = "Equity:QA:Open";
  const make = (padLine: string) =>
    [
      `2026-01-01 open ${closed} USD`,
      `2026-01-01 open ${open} USD`,
      `2026-01-02 close ${closed}`,
      "",
      padLine,
      "",
    ].join("\n");

  const cases: ReadonlyArray<{
    label: string;
    files: FileMap;
    expectedAt: [string, number];
  }> = [
    {
      label: "column-0 control",
      files: { "main.bean": make(`2026-01-03 pad ${closed} ${open}`) },
      expectedAt: ["main.bean", 5],
    },
    {
      label: "date-glued",
      files: { "main.bean": make(`2026-01-03pad ${closed} ${open}`) },
      expectedAt: ["main.bean", 5],
    },
    {
      label: "space-indented",
      files: { "main.bean": make(`  2026-01-03 pad ${closed} ${open}`) },
      expectedAt: ["main.bean", 5],
    },
    {
      label: "tab-indented",
      files: { "main.bean": make(`\t2026-01-03 pad ${closed} ${open}`) },
      expectedAt: ["main.bean", 5],
    },
    {
      label: "slash-recovered",
      files: { "main.bean": make(`// 2026-01-03 pad ${closed} ${open}`) },
      expectedAt: ["main.bean", 5],
    },
    {
      label: "tag-recovered",
      files: { "main.bean": make(`#review 2026-01-03 pad ${closed} ${open}`) },
      expectedAt: ["main.bean", 5],
    },
    {
      label: "option-trailer recovered",
      files: {
        "main.bean": make(
          `option "title" "T" 2026-01-03 pad ${closed} ${open}`,
        ),
      },
      expectedAt: ["main.bean", 5],
    },
    {
      label: "glued trailing semicolon comment",
      files: { "main.bean": make(`2026-01-03 pad ${closed} ${open};note`) },
      expectedAt: ["main.bean", 5],
    },
    {
      label: "BOM-prefixed on line 1",
      files: {
        "main.bean": `\uFEFF2026-01-03 pad ${closed} ${open}\n${make("; pad above")}`,
      },
      expectedAt: ["main.bean", 1],
    },
    {
      label: "BOM-prefixed in included file",
      files: {
        "main.bean": `include "pad.bean"\n${make("; pad included")}`,
        "pad.bean": `\uFEFF2026-01-03 pad ${closed} ${open}\n`,
      },
      expectedAt: ["pad.bean", 1],
    },
  ];

  for (const { label, files, expectedAt } of cases) {
    const snapshot = await parseLedgerFiles(files, "main.bean", {
      today: "2099-01-01",
    });
    deepStrictEqual(
      snapshot.errors
        .filter((error) => error.code === "E2003")
        .map((error) => [error.file, error.line]),
      [expectedAt],
      `${label}: E2003 Unused Pad entry locates to ${expectedAt.join(":")}`,
    );
    deepStrictEqual(
      snapshot.errors
        .filter((error) => error.code === "E1003")
        .map((error) => [error.file, error.line, error.message]),
      [
        [
          expectedAt[0],
          expectedAt[1],
          `Invalid reference to inactive account '${closed}'`,
        ],
      ],
      `${label}: E1003 Invalid reference to inactive account locates to ${expectedAt.join(":")}`,
    );
  }
  console.log(
    "✓ inactivePads locates E1003 on date-glued, indented, BOM-prefixed, recovered, and glued-comment pads (w31-routine/569)",
  );
}
