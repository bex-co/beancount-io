/**
 * A transaction that fails booking beside a twin with the same date and
 * narration, on the live engine through the real services (w31-routine/315). The
 * engine names a failed transaction by its date and narration alone, so the
 * ledger could not tell which twin it was: the error had no file or line,
 * BQL and the trial balance booked the failed sale's cash leg and put the
 * broker below zero, and appending or deleting the valid twin read the error
 * as new and was refused. The twin the engine left unbooked is the one.
 *
 * The answers below are stock `bean-check` and `bean-query` 3.2.3's on the
 * same text, the engine's words for a failed reduction aside: stock says
 * `Not enough lots to reduce "-3 QARS {}": 2 QARS {10.00 USD, 2026-08-30}`
 * and `Ambiguous matches for "-2 QAX {}": …`.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { newLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { units } from "./bare-total-cost-sale";
import { committingRepo } from "./entry-move";
import { fileMapRepoFactory } from "./single-file-repo";

/** The transfer the MCP QA run appended beside its oversold sale. */
const TRANSFER = [
  '2026-08-31 * "Sell QARS"',
  "  Assets:Bank:Checking  -1.00 USD",
  "  Assets:Cash  1.00 USD",
  "",
].join("\n");

const OVERSOLD = [
  "2026-01-01 open Assets:Bank:Checking",
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Equity:Opening",
  '2026-08-30 open Assets:Broker QARS "FIFO"',
  "2026-08-30 open Income:Gains USD",
  "",
  '2026-08-01 * "opening"',
  "  Assets:Bank:Checking  100.00 USD",
  "  Equity:Opening",
  "",
  '2026-08-30 * "Buy QARS"',
  "  Assets:Broker  2 QARS {10.00 USD}",
  "  Assets:Bank:Checking  -20.00 USD",
  "",
  '2026-08-31 * "Sell QARS"',
  "  Assets:Broker  -3 QARS {} @ 12.00 USD",
  "  Assets:Bank:Checking  36.00 USD",
  "  Income:Gains",
  "",
].join("\n");

const NOT_ENOUGH =
  'Not enough units in Assets:Broker: requested 3, available 2; not enough to reduce (2026-08-31, "Sell QARS")';

/** Two sales from one account: the first takes 3 of 5, the second fails. */
const SALES = [
  '2026-01-01 open Assets:Broker "FIFO"',
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Income:Gains",
  "",
  '2026-08-30 * "Buy QAX"',
  "  Assets:Broker  5 QAX {10.00 USD}",
  "  Assets:Cash",
  "",
  '2026-08-31 * "Sell QAX"',
  "  Assets:Broker  -3 QAX {} @ 12.00 USD",
  "  Assets:Cash  36.00 USD",
  "  Income:Gains",
  "",
  '2026-08-31 * "Sell QAX"',
  "  Assets:Broker  -3 QAX {} @ 12.00 USD",
  "  Assets:Cash  36.00 USD",
  "  Income:Gains",
  "",
].join("\n");

/** A STRICT sale that names its lot, and a twin that matches two. */
const STRICT = [
  '2026-01-01 open Assets:Broker "STRICT"',
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Income:Gains",
  "",
  '2026-08-30 * "Trade"',
  "  Assets:Broker  5 QAX {10.00 USD}",
  "  Assets:Cash",
  "",
  '2026-08-30 * "Trade"',
  "  Assets:Broker  5 QAX {11.00 USD}",
  "  Assets:Cash",
  "",
  '2026-08-31 * "Trade"',
  "  Assets:Broker  -2 QAX {10.00 USD} @ 12.00 USD",
  "  Assets:Cash  24.00 USD",
  "  Income:Gains",
  "",
  '2026-08-31 * "Trade"',
  "  Assets:Broker  -2 QAX {} @ 12.00 USD",
  "  Assets:Cash  24.00 USD",
  "  Income:Gains",
  "",
].join("\n");

/** Two coffees; the second buys at a cost with no currency and an elided leg. */
const COFFEE = [
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Expenses:Food",
  "2026-01-01 open Assets:Broker",
  "",
  '2026-08-31 * "Cafe" "Coffee"',
  "  Expenses:Food  4.50 USD",
  "  Assets:Cash",
  "",
  '2026-08-31 * "Cafe" "Coffee"',
  "  Assets:Broker  1 QAX {}",
  "  Assets:Cash",
  "",
].join("\n");

/**
 * A wallet counted in an included file. Stock books a day's transactions by
 * line number across files, so the 03-31 count (count.bean:5) comes before
 * the sale (main.bean:7) and asks for 6 bills where 4 are held; the lunch
 * after it then matches two lots. Each shares its date and empty narration
 * with a transaction in the other file, whose order the stream cannot give,
 * so both errors had no file or line; the twins' text tells them apart.
 */
const WALLET = {
  "main.bean": [
    "2026-01-01 open Assets:Wallet",
    "2026-01-01 open Assets:Bank USD",
    "2026-01-01 open Income:Sales USD",
    "2026-01-01 open Expenses:Food USD",
    'include "count.bean"',
    "",
    '2026-03-31 * "Sale" ""',
    "  Assets:Wallet  2 QAV5 {5.00 USD}",
    "  Income:Sales  -10.00 USD",
    "",
    '2026-03-31 * "Interest" ""',
    "  Assets:Bank  1.00 USD",
    "  Income:Sales  -1.00 USD",
    "",
    '2026-04-01 * "Lunch" ""',
    "  Assets:Wallet  -2 QAV5 {5.00 USD}",
    "  Expenses:Food  10.00 USD",
    "",
  ].join("\n"),
  "count.bean": [
    '2026-03-22 * "count" ""',
    "  Assets:Wallet  4 QAV5 {5.00 USD}",
    "  Assets:Bank  -20.00 USD",
    "",
    '2026-03-31 * "count" ""',
    "  Assets:Wallet  -6 QAV5 {5.00 USD}",
    "  Assets:Bank  30.00 USD",
    "",
    '2026-04-01 * "Fee" ""',
    "  Assets:Bank  -1.00 USD",
    "  Expenses:Food  1.00 USD",
    "",
  ].join("\n"),
};

/**
 * Two same-day twins in two files that both fail: the count in count.bean, as
 * in WALLET, and a sale in main.bean of shares the broker does not hold. Their
 * errors are as many as the twins, so each twin is one error's; paired in the
 * files' order, main.bean first, the two errors swapped places.
 */
const TWO_FAILING = {
  "main.bean": [
    "2026-01-01 open Assets:Wallet",
    "2026-01-01 open Assets:Bank USD",
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Income:Sales USD",
    'include "count.bean"',
    "",
    '2026-02-01 * "Buy" ""',
    "  Assets:Broker  1 HOOL {10.00 USD}",
    "  Assets:Bank  -10.00 USD",
    "",
    '2026-03-31 * "Sale" ""',
    "  Assets:Wallet  2 QAV5 {5.00 USD}",
    "  Assets:Broker  -2 HOOL {10.00 USD}",
    "  Income:Sales  10.00 USD",
    "",
  ].join("\n"),
  "count.bean": [
    '2026-03-22 * "count" ""',
    "  Assets:Wallet  4 QAV5 {5.00 USD}",
    "  Assets:Bank  -20.00 USD",
    "",
    '2026-03-31 * "count" ""',
    "  Assets:Wallet  -6 QAV5 {5.00 USD}",
    "  Assets:Bank  30.00 USD",
    "",
  ].join("\n"),
};

type Tree = {
  account: string;
  balance: Record<string, string>;
  children: Tree[];
};

const leaves = (tree: Tree): Record<string, Record<string, string>> =>
  Object.assign(
    Object.keys(tree.balance).length > 0
      ? { [tree.account]: tree.balance }
      : {},
    ...tree.children.map(leaves),
  );

type Row = {
  narration: string;
  not_booked?: boolean;
  entry_hash: string;
  source?: { sha256sum: string } | null;
};

async function surfaces(name: string, source: string) {
  const files = { "main.bean": source };
  const repo = fileMapRepoFactory(files) as never;
  const params = { ledgerId: `synthetic/twins-${name}`, userId: undefined };
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  const entries = (
    await new LedgerJournalService(repo, {} as never).getJournal(params)
  ).data as unknown as Row[];
  const trial = (await new LedgerFinanceService(
    repo,
    {} as never,
  ).getTrialBalance(params)) as unknown as Record<string, Tree>;
  return {
    errors: snapshot.errors.map((error) => [error.line, error.message]),
    notBooked: entries.filter((entry) => entry.not_booked === true).length,
    trial: Object.assign(
      {},
      ...Object.values(trial)
        .filter((tree) => tree && typeof tree === "object" && "children" in tree)
        .map(leaves),
    ),
    balances: (
      await new LedgerShellService(repo, {} as never).queryShell({
        ...params,
        query:
          "SELECT account, units(sum(position)) AS units " +
          "GROUP BY account ORDER BY account",
      })
    ).table?.rows,
  };
}

/** A ledger of several files' errors, by file and line, and BQL's units by account. */
async function placedInFiles(name: string, files: Record<string, string>) {
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  return {
    errors: snapshot.errors.map((error) => [
      error.file,
      error.line,
      error.message,
    ]),
    balances: (
      await new LedgerShellService(
        fileMapRepoFactory(files) as never,
        {} as never,
      ).queryShell({
        ledgerId: `synthetic/twins-${name}`,
        userId: undefined,
        query:
          "SELECT account, units(sum(position)) AS units " +
          "GROUP BY account ORDER BY account",
      })
    ).table?.rows,
  };
}

export async function verifySameDayTwins(): Promise<void> {
  // The raw engine still names the failed sale by its date and narration
  // alone. Once its `BOOK` errors carry a place, pairBookErrors can go.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": OVERSOLD + "\n" + TRANSFER },
    "main.bean",
  );
  const rawErrors = raw.getErrors().map((error) => [error.file, error.line]);
  raw.free();
  deepStrictEqual(
    rawErrors,
    [[null, null]],
    `the raw engine now places a booking error (got ${JSON.stringify(rawErrors)}); check it names the failed twin, then drop pairBookErrors' narrowing (w31-routine/315)`,
  );

  deepStrictEqual(
    await surfaces("oversold", OVERSOLD + "\n" + TRANSFER),
    {
      errors: [[15, NOT_ENOUGH]],
      notBooked: 1,
      trial: {
        "Assets:Bank:Checking": { USD: "79.00" },
        "Assets:Broker": { QARS: "2" },
        "Assets:Cash": { USD: "1.00" },
        "Equity:Opening": { USD: "-100.00" },
      },
      balances: [
        ["Assets:Bank:Checking", units("79.00", "USD")],
        ["Assets:Broker", units("2", "QARS")],
        ["Assets:Cash", units("1.00", "USD")],
        ["Equity:Opening", units("-100.00", "USD")],
      ],
    },
    "an oversold sale beside a transfer with its date and narration is placed on its line and counted in no balance (w31-routine/315)",
  );
  deepStrictEqual(
    await surfaces("sales", SALES),
    {
      errors: [
        [
          14,
          'Not enough units in Assets:Broker: requested 3, available 2; not enough to reduce (2026-08-31, "Sell QAX")',
        ],
      ],
      notBooked: 1,
      trial: {
        "Assets:Broker": { QAX: "2" },
        "Assets:Cash": { USD: "-14.00" },
        "Income:Gains": { USD: "-6.00" },
      },
      balances: [
        ["Assets:Broker", units("2", "QAX")],
        ["Assets:Cash", units("-14.00", "USD")],
        ["Income:Gains", units("-6.00", "USD")],
      ],
    },
    "the second of two sales from one account fails alone, on its own line (w31-routine/315)",
  );
  deepStrictEqual(
    await surfaces("strict", STRICT),
    {
      errors: [
        [
          18,
          'Ambiguous lot match for QAX: 2 lots match in Assets:Broker (2026-08-31, "Trade")',
        ],
      ],
      notBooked: 1,
      trial: {
        "Assets:Broker": { QAX: "8" },
        "Assets:Cash": { USD: "-81.00" },
        "Income:Gains": { USD: "-4.00" },
      },
      balances: [
        ["Assets:Broker", units("8", "QAX")],
        ["Assets:Cash", units("-81.00", "USD")],
        ["Income:Gains", units("-4.00", "USD")],
      ],
    },
    "a STRICT sale that matches two lots fails beside its twin that names one (w31-routine/315)",
  );
  deepStrictEqual(
    await surfaces("coffee", COFFEE),
    {
      errors: [[10, "Failed to categorize posting 1"]],
      notBooked: 1,
      trial: {
        "Assets:Cash": { USD: "-4.50" },
        "Expenses:Food": { USD: "4.50" },
      },
      balances: [
        ["Assets:Cash", units("-4.50", "USD")],
        ["Expenses:Food", units("4.50", "USD")],
      ],
    },
    "a coffee stock cannot categorize lists stock's one error beside its twin (w31-routine/315)",
  );
  console.log(
    "✓ a transaction that fails booking beside a same-day twin with its narration is placed and counted as stock (w31-routine/315)",
  );

  // Twins in two files: stock's `bean-check` and `bean-query` 3.2.3 on WALLET.
  deepStrictEqual(
    await placedInFiles("wallet", WALLET),
    {
      errors: [
        [
          "count.bean",
          5,
          'Not enough units in Assets:Wallet: requested 6, available 4; not enough to reduce (2026-03-31, "")',
        ],
        [
          "main.bean",
          15,
          'Ambiguous lot match for QAV5: 2 lots match in Assets:Wallet (2026-04-01, "")',
        ],
      ],
      balances: [
        ["Assets:Bank", units("-20.00", "USD")],
        ["Assets:Wallet", units("6", "QAV5")],
        ["Expenses:Food", units("1.00", "USD")],
        ["Income:Sales", units("-11.00", "USD")],
      ],
    },
    "a wallet count that fails beside a same-day twin in another file, and the sale it sets off, are placed where stock places them",
  );
  console.log(
    "✓ a failed reduction among same-day twins in two files is placed by the twins' text",
  );

  // Stock's `bean-check` and `bean-query` 3.2.3 on TWO_FAILING.
  deepStrictEqual(
    await placedInFiles("two-failing", TWO_FAILING),
    {
      errors: [
        [
          "count.bean",
          5,
          'Not enough units in Assets:Wallet: requested 6, available 4; not enough to reduce (2026-03-31, "")',
        ],
        [
          "main.bean",
          11,
          'Not enough units in Assets:Broker: requested 2, available 1; not enough to reduce (2026-03-31, "")',
        ],
      ],
      balances: [
        ["Assets:Bank", units("-30.00", "USD")],
        ["Assets:Broker", units("1", "HOOL")],
        ["Assets:Wallet", units("4", "QAV5")],
      ],
    },
    "two same-day twins in two files that both fail are each placed where stock places them, not swapped",
  );
  console.log(
    "✓ as many failed twins in two files as errors are placed by their text, not their order",
  );

  // Appending the valid twin, as backend-v2's appendLedgerText checks it:
  // the projection's errors against the ledger's.
  const before = { "main.bean": OVERSOLD };
  const data = new LedgerDataService(
    fileMapRepoFactory(before) as never,
    {} as never,
  );
  const ids = { ledgerId: "synthetic/twins-append", userId: undefined };
  const appended = newLedgerErrors(
    await data.getErrors(ids),
    await data.checkProjectedErrors({
      ...ids,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(OVERSOLD + "\n" + TRANSFER).toString("base64"),
        },
      ],
    }),
  );
  deepStrictEqual(
    appended,
    [],
    "appending a valid transfer beside an oversold sale with its date and narration adds no error (w31-routine/315)",
  );

  // Deleting it again, through the journal's own preview.
  const files = { "main.bean": OVERSOLD + "\n" + TRANSFER };
  const { factory, commits } = committingRepo(files);
  const journal = new LedgerJournalService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/twins-delete", userId: "usr_1" };
  const rows = (
    await journal.getJournal({
      ...params,
      userId: undefined,
      query: { includeSource: true },
    })
  ).data as unknown as Row[];
  const twin = rows.find(
    (row) => row.narration === "Sell QARS" && row.not_booked !== true,
  );
  if (!twin?.source) throw new Error("same-day twins: no source for the twin");
  const deleted = await journal.deleteSourceSlice({
    ...params,
    entryHash: twin.entry_hash,
    sha256sum: twin.source.sha256sum,
    dryRun: true,
  });
  deepStrictEqual(
    {
      newErrors: deleted.validation.newErrors,
      commits: commits.length,
    },
    { newErrors: [], commits: 0 },
    "deleting the valid twin of an oversold sale adds no error (w31-routine/315)",
  );
  console.log(
    "✓ appending or deleting the valid twin of a failed sale previews no new error (w31-routine/315)",
  );
}
