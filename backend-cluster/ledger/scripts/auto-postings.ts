/**
 * A transaction with two postings that have no amount, on the live engine
 * through the real services (w31-routine/216). Stock allows one auto posting per
 * transaction, whatever its currencies, and refuses the whole transaction
 * for a second one with a single error on it. The engine booked a hotel in
 * EUR and a taxi in USD with both card legs left blank, each leg against one
 * currency's residual, so BQL, the trial balance and a later EUR balance
 * assertion counted it. In one currency it refused the lunch but reported
 * two errors for the one mistake.
 *
 * The answers below are stock `bean-check` and `bean-query` 3.2.3's on the
 * same text, the engine's words for a failed balance and a failed
 * interpolation aside: stock says `Balance failed for 'Liabilities:CardEur':
 * expected -100.00 EUR != accumulated 0 EUR (100.00 too much)` and `Too many
 * missing numbers for currency group 'USD'`.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import {
  projectNewLedgerErrors,
  refuseProjectedErrors,
} from "@/features/ledger/utils/new-ledger-errors";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { units } from "./bare-total-cost-sale";
import { committingRepo } from "./entry-move";
import { fileMapRepoFactory } from "./single-file-repo";

const STOCK = "You may not have more than one auto-posting per currency";

/** The MCP QA run's trip, and a taxi fare booked on the USD card after it. */
const TRIP = [
  "2026-08-01 open Expenses:Hotel",
  "2026-08-01 open Expenses:Taxi",
  "2026-08-01 open Liabilities:CardEur",
  "2026-08-01 open Liabilities:CardUsd",
  "",
  '2026-08-24 * "trip" "hotel and taxi"',
  "  Expenses:Hotel       100.00 EUR",
  "  Expenses:Taxi         20.00 USD",
  "  Liabilities:CardEur",
  "  Liabilities:CardUsd",
  "",
  '2026-08-25 * "fare"',
  "  Expenses:Taxi  5.00 USD",
  "  Liabilities:CardUsd",
  "",
  "2026-08-26 balance Liabilities:CardEur  -100.00 EUR",
  "",
].join("\n");

/** One currency: the engine refuses it, and reported a second error. */
const LUNCH = [
  "2026-01-01 open Expenses:Food",
  "2026-01-01 open Assets:Bank",
  "2026-01-01 open Assets:Cash",
  "",
  '2026-01-05 * "lunch"',
  "  Expenses:Food   10 USD",
  "  Assets:Bank",
  "  Assets:Cash",
  "",
].join("\n");

/** A buy at cost with both legs blank, which the engine booked a lot from. */
const LOTS = [
  "2026-01-01 open Assets:Inv",
  "2026-01-01 open Assets:Usd",
  "2026-01-01 open Assets:Eur",
  "2026-01-01 open Expenses:Fees",
  "2026-01-01 open Income:Gains",
  "",
  '2026-01-05 * "buy"',
  "  Assets:Inv   5 QAX {10 USD}",
  "  Expenses:Fees   3 EUR",
  "  Assets:Usd",
  "  Assets:Eur",
  "",
  '2026-01-06 * "sell"',
  "  Assets:Inv   -5 QAX {}",
  "  Assets:Usd   60 USD",
  "  Income:Gains",
  "",
].join("\n");

/**
 * w31-routine/217: a posting with a currency and no number beside a blank one. Stock
 * fills one number per currency group, the blank posting joining every
 * group: it books none of the lunch, and the later assertion counts only the
 * opening.
 */
const UNFILLED_LUNCH = [
  "2026-01-01 open Expenses:Food",
  "2026-01-01 open Assets:Bank",
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "opening"',
  "  Assets:Bank  100 USD",
  "  Equity:Opening",
  "",
  '2026-01-05 * "lunch"',
  "  Expenses:Food  12 USD",
  "  Assets:Bank  USD",
  "  Assets:Cash",
  "",
  "2026-01-31 balance Assets:Bank  100 USD",
  "",
].join("\n");

/** In two currencies stock books the EUR group, the card taking its residual. */
const UNFILLED_TRIP = [
  "2026-08-01 open Expenses:Hotel",
  "2026-08-01 open Expenses:Taxi",
  "2026-08-01 open Assets:Bank",
  "2026-08-01 open Liabilities:Card",
  "",
  '2026-08-24 * "trip"',
  "  Expenses:Hotel  100.00 EUR",
  "  Expenses:Taxi  20.00 USD",
  "  Assets:Bank  USD",
  "  Liabilities:Card",
  "",
  "2026-08-26 balance Liabilities:Card  -100.00 EUR",
  "",
].join("\n");

/** A buy at cost so written, which the engine booked a lot from. */
const UNFILLED_LOTS = [
  "2026-01-01 open Assets:Inv",
  "2026-01-01 open Assets:Bank",
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Income:Gains",
  "",
  '2026-01-05 * "buy"',
  "  Assets:Inv  5 QAX {10 USD}",
  "  Assets:Bank  USD",
  "  Assets:Cash",
  "",
  '2026-01-06 * "sell"',
  "  Assets:Inv  -5 QAX {}",
  "  Assets:Bank  60 USD",
  "  Income:Gains",
  "",
].join("\n");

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

type Row = { narration: string; not_booked?: boolean };

async function surfaces(name: string, source: string) {
  const files = { "main.bean": source };
  const repo = fileMapRepoFactory(files) as never;
  const params = { ledgerId: `synthetic/auto-postings-${name}`, userId: undefined };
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
    notBooked: entries
      .filter((entry) => entry.not_booked === true)
      .map((entry) => entry.narration),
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

export async function verifyAutoPostings(): Promise<void> {
  // The raw engine still books the trip, each blank leg against one
  // currency's residual. Once it refuses a second auto posting as stock
  // does, with one error, drop autoPostingRefusals.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": TRIP }, "main.bean");
  const rawErrors = raw.getErrors().map((error) => error.code);
  raw.free();
  deepStrictEqual(
    rawErrors,
    ["E3002"],
    `the raw engine no longer books a transaction with two auto postings in two currencies; check it matches stock, then drop autoPostingRefusals (w31-routine/216; got ${JSON.stringify(rawErrors)})`,
  );

  deepStrictEqual(
    await surfaces("trip", TRIP),
    {
      errors: [
        [10, STOCK],
        [
          16,
          "Balance failed for Liabilities:CardEur: expected -100.00 EUR, got 0 EUR",
        ],
      ],
      notBooked: ["hotel and taxi"],
      trial: {
        "Expenses:Taxi": { USD: "5.00" },
        "Liabilities:CardUsd": { USD: "-5.00" },
      },
      balances: [
        ["Expenses:Taxi", units("5.00", "USD")],
        ["Liabilities:CardUsd", units("-5.00", "USD")],
      ],
    },
    "a hotel in EUR and a taxi in USD with both card legs blank are refused whole, with stock's one error, and the EUR assertion fails (w31-routine/216)",
  );
  deepStrictEqual(
    await surfaces("lunch", LUNCH),
    { errors: [[8, STOCK]], notBooked: ["lunch"], trial: {}, balances: [] },
    "a lunch in one currency with two blank legs lists stock's one error (w31-routine/216)",
  );
  deepStrictEqual(
    await surfaces("lots", LOTS),
    {
      errors: [
        [
          13,
          'interpolation failed: multiple postings missing amounts or with unresolved cost specs for currency USD (2 unknowns) (2026-01-06, "sell")',
        ],
        [11, STOCK],
      ],
      notBooked: ["sell", "buy"],
      trial: {},
      balances: [],
    },
    "a later sale finds no lot of a refused buy with two blank legs, as stock (w31-routine/216)",
  );
  console.log(
    "✓ a transaction with two postings that have no amount is refused whole, with stock's one error (w31-routine/216)",
  );
}

const TOO_MANY = "Too many missing numbers for currency group 'USD'";

/**
 * A posting with a currency and no number beside a blank one, on the live
 * engine through the real services (w31-routine/217). The answers are stock
 * `bean-check` and `bean-query` 3.2.3's on the same text, but for the sale's
 * failed interpolation, which keeps the engine's words on its first line
 * (stock: `Too many missing numbers for currency group 'USD'` on line 12).
 */
export async function verifyUnfilledGroups(): Promise<void> {
  // The raw engine books the lunch, the bank leg taking the residual. Once it
  // fills one number per currency group as stock does, drop the unfilled
  // groups of `auto-postings.ts`.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": UNFILLED_LUNCH },
    "main.bean",
  );
  const rawErrors = raw.getErrors().map((error) => error.code);
  raw.free();
  deepStrictEqual(
    rawErrors,
    ["E3002", "E2001"],
    `the raw engine no longer books a posting with a currency and no number beside a blank one; check it matches stock, then drop the unfilled groups of auto-postings.ts (w31-routine/217; got ${JSON.stringify(rawErrors)})`,
  );

  deepStrictEqual(
    await surfaces("unfilled-lunch", UNFILLED_LUNCH),
    {
      errors: [[12, TOO_MANY]],
      notBooked: ["lunch"],
      trial: {
        "Assets:Bank": { USD: "100" },
        "Equity:Opening": { USD: "-100" },
      },
      balances: [
        ["Assets:Bank", units("100", "USD")],
        ["Equity:Opening", units("-100", "USD")],
      ],
    },
    "a lunch with a bank leg of a currency and no number beside a blank cash leg is booked none of, with stock's one error, and the assertion passes (w31-routine/217)",
  );
  deepStrictEqual(
    await surfaces("unfilled-trip", UNFILLED_TRIP),
    {
      errors: [[9, TOO_MANY]],
      notBooked: [],
      trial: {
        "Expenses:Hotel": { EUR: "100.00" },
        "Liabilities:Card": { EUR: "-100.00" },
      },
      balances: [
        ["Expenses:Hotel", units("100.00", "EUR")],
        ["Liabilities:Card", units("-100.00", "EUR")],
      ],
    },
    "a trip keeps its EUR group where a bank leg of a currency and no number fails its USD group (w31-routine/217)",
  );
  deepStrictEqual(
    await surfaces("unfilled-lots", UNFILLED_LOTS),
    {
      errors: [
        [
          11,
          'interpolation failed: multiple postings missing amounts or with unresolved cost specs for currency USD (2 unknowns) (2026-01-06, "sell")',
        ],
        [8, TOO_MANY],
      ],
      notBooked: ["sell", "buy"],
      trial: {},
      balances: [],
    },
    "a later sale finds no lot of a buy booked none of for a bank leg of a currency and no number, as stock (w31-routine/217)",
  );
  console.log(
    "✓ a posting with a currency and no number beside a blank one fails its currency group, as stock (w31-routine/217)",
  );
}

/**
 * w31-routine/220: a price with no number on a posting at cost is a number its group
 * leaves out. Beside a blank leg, units left out or a second such price,
 * stock 3.2.3 says `Too many missing numbers for currency group 'USD'` on the
 * group's first such posting and books none of the group, where alone it
 * says it cannot infer the price (w31-routine/219). The engine books the buy with no
 * price and reports nothing; the answers are stock's on the same text.
 */
const PRICED_OPENING = [
  "2026-01-01 open Assets:Inv",
  "2026-01-01 open Assets:Bank",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "opening"',
  "  Assets:Bank  100 USD",
  "  Equity:Opening",
  "",
];
const PRICED_BUY = [
  ...PRICED_OPENING,
  '2026-01-05 * "buy"',
  "  Assets:Inv  5 QAX {10 USD} @ USD",
  "  Assets:Bank",
  "",
  "2026-01-31 balance Assets:Bank  100 USD",
  "",
].join("\n");

/** Stock keeps the EUR fee, which the blank leg fills with nothing. */
const PRICED_FEE = [
  "2026-01-01 open Assets:Inv",
  "2026-01-01 open Assets:Bank",
  "2026-01-01 open Assets:Eur",
  "2026-01-01 open Expenses:Fee",
  "",
  '2026-01-05 * "buy"',
  "  Assets:Inv  5 QAX {10 USD} @ USD",
  "  Assets:Bank",
  "  Assets:Eur  -3.00 EUR",
  "  Expenses:Fee  3.00 EUR",
  "",
  "2026-01-31 balance Assets:Eur  -3.00 EUR",
  "",
].join("\n");

/** A later sale finds no lot of the buy: stock books it short. */
const PRICED_LOTS = [
  "2026-01-01 open Assets:Inv",
  "2026-01-01 open Assets:Bank",
  "2026-01-01 open Income:Gains",
  "",
  '2026-01-05 * "buy"',
  "  Assets:Inv  5 QAX {10 USD} @ USD",
  "  Assets:Bank",
  "",
  '2026-01-06 * "sell"',
  "  Assets:Inv  -5 QAX {10 USD} @ 12 USD",
  "  Assets:Bank  60 USD",
  "  Income:Gains",
  "",
].join("\n");

/** Units and price both left out, and two prices left out. */
const PRICED_UNITS = [
  "2026-01-01 open Assets:Inv",
  "2026-01-01 open Assets:Bank",
  "",
  '2026-01-05 * "units"',
  "  Assets:Inv  QAX {10 USD} @ USD",
  "  Assets:Bank  -50 USD",
  "",
  '2026-01-06 * "two"',
  "  Assets:Inv  2 QAX {10 USD} @ USD",
  "  Assets:Inv  3 QAX {10 USD} @@ USD",
  "  Assets:Bank  -50 USD",
  "",
].join("\n");

export async function verifyPricedUnfilledGroups(): Promise<void> {
  // The raw engine books the buy with no price, the bank leg taking the
  // residual, and reports only the assertion. Once it reports a price left
  // out at cost, check it says what stock says, then drop the text scan of
  // auto-postings.ts for one.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": PRICED_BUY }, "main.bean");
  const rawErrors = raw.getErrors().map((error) => [error.line, error.code]);
  raw.free();
  deepStrictEqual(
    rawErrors,
    [[13, "E2001"]],
    `the raw engine no longer books a price left out at cost beside a blank leg; check it matches stock, then drop the price scan of auto-postings.ts (w31-routine/220; got ${JSON.stringify(rawErrors)})`,
  );

  deepStrictEqual(
    await surfaces("priced-buy", PRICED_BUY),
    {
      errors: [[10, TOO_MANY]],
      notBooked: ["buy"],
      trial: {
        "Assets:Bank": { USD: "100" },
        "Equity:Opening": { USD: "-100" },
      },
      balances: [
        ["Assets:Bank", units("100", "USD")],
        ["Equity:Opening", units("-100", "USD")],
      ],
    },
    "a buy whose price leaves its number out beside a blank leg is booked none of, with stock's one error in place of the ledger's, and the assertion passes (w31-routine/220)",
  );
  deepStrictEqual(
    await surfaces("priced-fee", PRICED_FEE),
    {
      errors: [[7, TOO_MANY]],
      notBooked: [],
      trial: {
        "Assets:Eur": { EUR: "-3.00" },
        "Expenses:Fee": { EUR: "3.00" },
      },
      balances: [
        ["Assets:Eur", units("-3.00", "EUR")],
        ["Expenses:Fee", units("3.00", "EUR")],
      ],
    },
    "the buy keeps its EUR fee where its USD group fails (w31-routine/220)",
  );
  deepStrictEqual(
    await surfaces("priced-lots", PRICED_LOTS),
    {
      errors: [[6, TOO_MANY]],
      notBooked: ["buy"],
      trial: {
        "Assets:Bank": { USD: "60" },
        "Assets:Inv": { QAX: "-5" },
        "Income:Gains": { USD: "-10" },
      },
      balances: [
        ["Assets:Bank", units("60", "USD")],
        ["Assets:Inv", units("-5", "QAX")],
        ["Income:Gains", units("-10", "USD")],
      ],
    },
    "a later sale finds no lot of the buy booked none of, and is booked short as stock books it (w31-routine/220)",
  );
  deepStrictEqual(
    await surfaces("priced-units", PRICED_UNITS),
    {
      errors: [
        [5, TOO_MANY],
        [9, TOO_MANY],
      ],
      notBooked: ["two", "units"],
      trial: {},
      balances: [],
    },
    "units left out beside the price, and two prices left out, fail the group once each (w31-routine/220)",
  );

  // Every write preview and gate diffs this error list.
  const { factory } = committingRepo({
    "main.bean": PRICED_OPENING.join("\n"),
  });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/priced-groups", userId: undefined };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(PRICED_BUY).toString("base64"),
        },
      ],
    }),
    () => service.getErrors(params),
  );
  deepStrictEqual(
    projected.newErrors.map((error) => [error.message, error.source?.lineno]),
    [[TOO_MANY, 10]],
    "appending the buy previews stock's one error, not the ledger's own (w31-routine/220)",
  );
  let refusal: unknown;
  try {
    refuseProjectedErrors(projected, "add");
  } catch (error) {
    refusal = error;
  }
  deepStrictEqual(
    refusal instanceof Error && refusal.message.includes(TOO_MANY),
    true,
    `the write is refused without allowInvalid (got ${String(refusal)})`,
  );
  console.log(
    "✓ a price left out at cost beside a second number left out fails its currency group, as stock (w31-routine/220)",
  );
}
