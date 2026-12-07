/**
 * A position that nets to zero passes its decimal places on, on the live
 * engine through the real services (w31-routine/357).
 *
 * Stock's `Inventory` removes a position that nets to zero, so after
 * `28.050 USD` and `-28.050 USD` a `-21.75 USD` lunch holds `-21.75 USD`, and
 * its pad plugin, which sums the same `Inventory`, pads `71.75 USD` "for
 * difference 71.75 USD" below. rustledger 0.24.0 keeps the position at
 * `0.000`, so its padding read `71.750 USD` and every balance after it
 * `50.000 USD`. The parse pads at stock's places (`stock-padding-numbers.ts`)
 * and the reports' inventories drop a zero lot (`lot-inventory.ts`).
 *
 * The expected answers are stock bean-query 3.2.3's (beanquery 0.2.0, read as
 * Python values) on the same text; the journal, Entry Context and the trial
 * balance read Fava's `CounterInventory`, which pops a zero as stock does.
 * BQL inventory cells (`balance`, `sum(position)`, `BALANCES`) still carry the
 * engine's places, the gap the README records; the raw-engine checks below
 * fail once a release drops a zero position. Run by `verify-rustledger.ts`
 * (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { CellValue } from "@rustledger/wasm";
import { buildEntryIdMap, parseLedgerFiles } from "@/foundation/rustledger";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { singleFileRepoFactory } from "./single-file-repo";

/** The note's pad repro. */
const PADDED = [
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Assets:Wallet",
  "2026-01-01 open Expenses:Food",
  "2026-01-01 open Equity:Opening",
  '2026-01-02 * "fx"',
  "  Assets:Wallet  25.5 EUR @ 1.10 USD",
  "  Assets:Cash",
  "2026-01-03 pad Assets:Cash Equity:Opening",
  "2026-01-04 balance Assets:Cash  0 USD",
  '2026-01-05 * "lunch"',
  "  Expenses:Food  21.75 USD",
  "  Assets:Cash",
  "2026-01-06 pad Assets:Cash Equity:Opening",
  "2026-01-07 balance Assets:Cash  50.00 USD",
  "",
].join("\n");

/** The note's BQL repro, without a pad. */
const SPENT = [
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Assets:Bank:Checking",
  "2026-01-01 open Expenses:Food:Coffee",
  '2026-12-01 * "qa" "scale deposit"',
  "  Assets:Cash  28.050 USD",
  "  Assets:Bank:Checking",
  '2026-12-01 * "qa" "scale spend all"',
  "  Expenses:Food:Coffee  28.050 USD",
  "  Assets:Cash",
  '2026-12-02 * "qa" "scale lunch"',
  "  Expenses:Food:Coffee  21.75 USD",
  "  Assets:Cash",
  "",
].join("\n");

const params = (name: string) => ({
  ledgerId: `synthetic/padding-scale-${name}`,
  userId: undefined,
});

/** The engine's own answers, without the service. */
async function verifyRawEngine(): Promise<void> {
  const mod = await loadRustledger();
  const padded = mod.Ledger.fromFiles({ "main.bean": PADDED }, "main.bean");
  try {
    const padding = padded.expandPads().padding_transactions.map((entry) =>
      entry.type === "transaction" ? entry.postings[0]?.units?.number : null,
    );
    deepStrictEqual(
      padding,
      ["28.050", "71.750"],
      "the raw engine still pads 71.750 USD, so stock-padding-numbers.ts is load-bearing",
    );
  } finally {
    padded.free();
  }
  const spent = mod.Ledger.fromFiles({ "main.bean": SPENT }, "main.bean");
  try {
    const cell = spent.query(
      "SELECT balance WHERE account = 'Assets:Cash'",
    ).rows[2]?.[0] as CellValue;
    deepStrictEqual(
      cell,
      { positions: [{ units: { number: "-21.750", currency: "USD" } }] },
      "the raw engine no longer keeps a zero position's places: drop the README's BQL gap and allowlist zero-scale-balance and zero-scale-sum",
    );
  } finally {
    spent.free();
  }
}

export async function verifyPaddingScale(): Promise<void> {
  await verifyRawEngine();

  const { directives } = await parseLedgerFiles(
    { "main.bean": PADDED },
    "main.bean",
  );
  const paddings = directives.flatMap((entry) =>
    entry.type === "transaction" && entry.flag === "P" ? [entry] : [],
  );
  deepStrictEqual(
    paddings.map((entry) => [
      entry.narration,
      entry.postings.map((posting) => posting.units?.number),
    ]),
    [
      [
        "(Padding inserted for Balance of 0 USD for difference 28.050 USD)",
        ["28.050", "-28.050"],
      ],
      [
        "(Padding inserted for Balance of 50.00 USD for difference 71.75 USD)",
        ["71.75", "-71.75"],
      ],
    ],
    "the padding is stock's figure, legs and narration",
  );

  const journal = new LedgerJournalService(
    singleFileRepoFactory(PADDED) as never,
    {} as never,
  );
  const context = await journal.getContext({
    ...params("padded"),
    entryHash: buildEntryIdMap(directives).get(paddings[1]!) as string,
  });
  deepStrictEqual(
    context.balances_after,
    { "Equity:Opening": ["-99.800 USD"], "Assets:Cash": ["50.00 USD"] },
    "Entry Context reads Cash 50.00 USD after the padding",
  );
  const account = await journal.getAccountJournal({
    ...params("padded"),
    query: { account: "Assets:Cash", conversion: "units" } as never,
  });
  deepStrictEqual(
    (account.items as Array<{ balance: unknown }>)[0]?.balance,
    { USD: "50.00" },
    "the account journal reads Cash 50.00 USD",
  );

  const shell = new LedgerShellService(
    singleFileRepoFactory(PADDED) as never,
    {} as never,
  );
  const bql = await shell.queryShell({
    ...params("padded"),
    query:
      "SELECT narration, position WHERE flag = 'P' AND account = 'Assets:Cash'",
  });
  deepStrictEqual(
    bql.table?.rows,
    [
      [
        "(Padding inserted for Balance of 0 USD for difference 28.050 USD)",
        "28.050 USD",
      ],
      [
        "(Padding inserted for Balance of 50.00 USD for difference 71.75 USD)",
        "71.75 USD",
      ],
    ],
    "BQL reads stock's padding",
  );

  for (const [name, source, cash] of [
    ["padded", PADDED, "50.00"],
    ["spent", SPENT, "-21.75"],
  ] as const) {
    const finance = new LedgerFinanceService(
      singleFileRepoFactory(source) as never,
      {} as never,
    );
    const trial = await finance.getTrialBalance({
      ...params(name),
      conversion: "units",
    } as never);
    const cashNode = trial.assets_hierarchy_data.children.find(
      (node) => node.account === "Assets:Cash",
    );
    deepStrictEqual(
      cashNode?.balance,
      { USD: cash },
      `the trial balance reads Cash ${cash} USD (${name})`,
    );
  }
  console.log(
    "✓ a position that nets to zero passes its places to no padding, journal or report (w31-routine/357)",
  );
}
