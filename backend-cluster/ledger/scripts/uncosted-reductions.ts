/**
 * A posting at cost into an account that holds the commodity without a cost,
 * on the live engine through the real services (w31-routine/203). After `6 QAV {30
 * USD}` and a sale written without its cost (`-2 QAV @ 25 USD`), stock reads
 * a later `1 QAV {10 USD}` as a reduction of the uncosted position and
 * refuses it `No position matches`; a short sale written that way makes the
 * cover's lot fail the same way. The engine looked at the lots alone and
 * booked a new lot, reporting nothing, with a 10 USD price under
 * `implicit_prices`. A STRICT `{}` that matches the 30 USD lot books at that
 * cost, so it does not balance; under FIFO a matching lot is `Not enough lots
 * to reduce`, and two lots are `Ambiguous matches`. A fee in another currency
 * keeps its group.
 *
 * The answers below are stock `bean-check` and `bean-query` 3.2.3's on the
 * same text, the posting written as stock's `to_string` prints it rather
 * than as a Python repr.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { fileMapRepoFactory } from "./single-file-repo";
import { units } from "./bare-total-cost-sale";

/** Six QAV at 30 USD, two sold without their cost, then `later`. */
const ledger = (later: string[], booking = "", extra: string[] = []) =>
  [
    'plugin "beancount.plugins.implicit_prices"',
    `2026-11-01 open Assets:Broker${booking}`,
    "2026-11-01 open Assets:Cash",
    "2026-11-01 open Assets:Eur",
    "2026-11-01 open Expenses:Fees",
    ...extra,
    "",
    '2026-11-02 * "buy"',
    "  Assets:Broker  6 QAV {30 USD}",
    "  Assets:Cash  -180 USD",
    "",
    '2026-11-03 * "sale"',
    "  Assets:Broker  -2 QAV @ 25 USD",
    "  Assets:Cash  50 USD",
    "",
    ...later,
    "",
  ].join("\n");

/** A short sale written without its cost, then `later`. */
const short = (later: string[], extra: string[] = []) =>
  [
    'plugin "beancount.plugins.implicit_prices"',
    "2026-11-01 open Assets:Broker",
    "2026-11-01 open Assets:Cash",
    "2026-11-01 open Assets:Eur",
    "2026-11-01 open Expenses:Fees",
    ...extra,
    "",
    '2026-11-03 * "sale"',
    "  Assets:Broker  -3 QAV @ 25 USD",
    "  Assets:Cash  75 USD",
    "",
    ...later,
    "",
  ].join("\n");

const later = (spec: string, cash: string) => [
  '2026-11-04 * "later"',
  `  Assets:Broker  ${spec}`,
  `  Assets:Cash  ${cash}`,
];

const FIXTURES = {
  // The note's first fixture: no lot at 10 USD.
  unmatched: ledger(later("1 QAV {10 USD}", "-10 USD")),
  // The cover of a short sale, and the statement's balance after it.
  cover: short([
    ...later("3 QAV {20 USD}", "-60 USD"),
    "",
    "2026-11-10 balance Assets:Broker  -3 QAV",
  ]),
  // STRICT: one lot matches, at its 30 USD.
  strict: ledger(later("1 QAV {}", "-10 USD")),
  fifo: ledger(later("1 QAV {30 USD}", "-30 USD"), ' "FIFO"'),
  // A fee in EUR is a group of its own, which stock keeps.
  fee: short([
    ...later("3 QAV {20 USD}", "-60 USD"),
    "  Assets:Eur  -3 EUR",
    "  Expenses:Fees  3 EUR",
  ]),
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

type Row = { narration: string; entry_hash: string; not_booked?: boolean };

async function surfaces(name: string, source: string) {
  const files = { "main.bean": source };
  const repo = fileMapRepoFactory(files) as never;
  const params = {
    ledgerId: `synthetic/uncosted-reductions-${name}`,
    userId: undefined,
  };
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  const journal = new LedgerJournalService(repo, {} as never);
  const entries = (await journal.getJournal(params)).data as unknown as Row[];
  const trial = (await new LedgerFinanceService(
    repo,
    {} as never,
  ).getTrialBalance(params)) as unknown as Record<string, Tree>;
  const shell = new LedgerShellService(repo, {} as never);
  const rows = async (query: string) =>
    (await shell.queryShell({ ...params, query })).table?.rows;
  return {
    errors: snapshot.errors.map((error) => [error.line, error.message]),
    notBooked: entries
      .filter((entry) => entry.not_booked === true)
      .map((entry) => entry.narration),
    trial: {
      ...leaves(trial.assets_hierarchy_data),
      ...leaves(trial.expenses_hierarchy_data),
    },
    balances: await rows(
      "SELECT account, units(sum(position)) AS units GROUP BY account ORDER BY account",
    ),
    prices: await rows("SELECT date, amount FROM #prices ORDER BY date"),
  };
}

export async function verifyUncostedReductions(): Promise<void> {
  // Since 0.25 the raw engine refuses the buy itself, in its own words
  // (w6/m14); uncosted-reductions.ts gives stock's, with the balance it is
  // read against.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": FIXTURES.unmatched },
    "main.bean",
  );
  const rawErrors = raw.getErrors().map((error) => error.message);
  raw.free();
  deepStrictEqual(
    rawErrors,
    ['No matching lot for QAV in Assets:Broker (2026-11-04, "later")'],
    `the raw engine refuses a buy at cost into an account holding the commodity without a cost, in its own words (w31-routine/203; got ${JSON.stringify(rawErrors)})`,
  );

  // The trial balance values QAV at its last price: 25 USD, which the
  // refused buy's 10 USD no longer replaces.
  const sold = {
    "Assets:Broker": { USD: "100" },
    "Assets:Cash": { USD: "-130" },
  };
  const before = [
    ["2026-11-02", units("30", "USD")],
    ["2026-11-03", units("25", "USD")],
  ];
  deepStrictEqual(
    await surfaces("unmatched", FIXTURES.unmatched),
    {
      errors: [
        [
          15,
          'No position matches "1 QAV {10 USD}" against balance (-2 QAV, 6 QAV {30 USD, 2026-11-02})',
        ],
      ],
      notBooked: ["later"],
      trial: sold,
      balances: [
        ["Assets:Broker", units("4", "QAV")],
        ["Assets:Cash", units("-130", "USD")],
      ],
      prices: before,
    },
    "a buy no lot matches, into an account holding QAV without a cost, is refused and draws no price, as stock (w31-routine/203)",
  );
  deepStrictEqual(
    await surfaces("cover", FIXTURES.cover),
    {
      errors: [
        [11, 'No position matches "3 QAV {20 USD}" against balance (-3 QAV)'],
      ],
      notBooked: ["later"],
      trial: {
        "Assets:Broker": { USD: "-75" },
        "Assets:Cash": { USD: "75" },
      },
      balances: [
        ["Assets:Broker", units("-3", "QAV")],
        ["Assets:Cash", units("75", "USD")],
      ],
      prices: [["2026-11-03", units("25", "USD")]],
    },
    "the cover of a short sale written without its cost is refused, and the statement's balance passes, as stock (w31-routine/203)",
  );
  deepStrictEqual(
    (await surfaces("strict", FIXTURES.strict)).errors,
    [[15, "Transaction does not balance: residual 20 USD"]],
    "a STRICT {} matching one lot books at its 30 USD and does not balance, as stock (w31-routine/203)",
  );
  deepStrictEqual(
    await surfaces("fifo", FIXTURES.fifo),
    {
      errors: [
        [
          15,
          'Not enough lots to reduce "1 QAV {30 USD}": 6 QAV {30 USD, 2026-11-02}',
        ],
      ],
      notBooked: ["later"],
      trial: sold,
      balances: [
        ["Assets:Broker", units("4", "QAV")],
        ["Assets:Cash", units("-130", "USD")],
      ],
      prices: before,
    },
    "under FIFO a buy matching a lot is refused, as stock (w31-routine/203)",
  );
  deepStrictEqual(
    await surfaces("fee", FIXTURES.fee),
    {
      errors: [
        [11, 'No position matches "3 QAV {20 USD}" against balance (-3 QAV)'],
      ],
      notBooked: [],
      trial: {
        "Assets:Broker": { USD: "-75" },
        "Assets:Cash": { USD: "75" },
        "Assets:Eur": { EUR: "-3" },
        "Expenses:Fees": { EUR: "3" },
      },
      balances: [
        ["Assets:Broker", units("-3", "QAV")],
        ["Assets:Cash", units("75", "USD")],
        ["Assets:Eur", units("-3", "EUR")],
        ["Expenses:Fees", units("3", "EUR")],
      ],
      prices: [["2026-11-03", units("25", "USD")]],
    },
    "a refused cover keeps its EUR fee, as stock (w31-routine/203)",
  );
  console.log(
    "✓ a posting at cost into an account holding the commodity without a cost books as stock books it (w31-routine/203)",
  );
}
