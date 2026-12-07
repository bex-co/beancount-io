/**
 * A sale that fails in one currency group, on the live engine through the
 * real services (w31-routine/201). Beancount books a transaction one currency group
 * at a time and skips only the group whose sale cannot be booked: a sale
 * larger than the lots, of a lot that does not exist, matching two lots
 * under STRICT, or from an AVERAGE position, with a 3 EUR fee on the same
 * transaction, keeps the fee. The engine refused the whole transaction, so
 * the fee was in no balance, BQL row or trial balance, and the assertion on
 * the EUR account failed beside the sale's own error. The ledger now books
 * the source again with the failed group's postings commented out.
 *
 * A fund bought at cost into the sale's account in another currency is no
 * sale, and its group is booked too (w31-routine/355).
 *
 * The answers below are stock `bean-check` and `bean-query` 3.2.3's on the
 * same text, the engine's error words aside: stock says `Not enough lots to
 * reduce`, `No position matches` and `Ambiguous matches`.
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

/** A buy of 5 QAX at 10 USD, then `sale` and a balance on the EUR account. */
const ledger = (method: string, sale: string[], extra: string[] = []) =>
  [
    `2026-01-01 open Assets:Broker "${method}"`,
    "2026-01-01 open Assets:Usd",
    "2026-01-01 open Assets:Eur",
    "2026-01-01 open Income:Gains",
    "2026-01-01 open Expenses:Fees",
    "2026-01-01 open Equity:Opening",
    ...extra,
    "",
    '2026-01-02 * "buy"',
    "  Assets:Broker  5 QAX {10 USD}",
    "  Assets:Usd  -50 USD",
    "",
    '2026-01-03 * "sale"',
    ...sale,
    "",
    "2026-01-04 balance Assets:Eur  -3 EUR",
    "",
  ].join("\n");

const FEE = ["  Expenses:Fees  3 EUR", "  Assets:Eur  -3 EUR"];

/** Each failed sale, with the fee in EUR, and stock's error line. */
const FAILED_SALES = {
  "no-lot": ledger("FIFO", [
    "  Assets:Broker  -5 QAX {99 USD}",
    "  Assets:Usd  60 USD",
    "  Income:Gains",
    ...FEE,
  ]),
  "too-large": ledger("FIFO", [
    "  Assets:Broker  -20 QAX {}",
    "  Assets:Usd  240 USD",
    "  Income:Gains",
    ...FEE,
  ]),
  // A pad sends BQL over the snapshot's materialized stream.
  padded: ledger(
    "FIFO",
    [
      "  Assets:Broker  -20 QAX {}",
      "  Assets:Usd  240 USD",
      "  Income:Gains",
      ...FEE,
    ],
    [
      "2026-01-01 pad Assets:Usd Equity:Opening",
      "2026-01-02 balance Assets:Usd  100 USD",
    ],
  ),
  average: ledger("AVERAGE", [
    "  Assets:Broker  -5 QAX {} @ 12 USD",
    "  Assets:Usd  60 USD",
    "  Income:Gains",
    ...FEE,
  ]),
};

/** Two lots, and a STRICT sale that matches both. */
const STRICT = ledger("STRICT", [
  "  Assets:Broker  -2 QAX {}",
  "  Assets:Usd  24 USD",
  "  Income:Gains",
  ...FEE,
]).replace(
  '2026-01-03 * "sale"',
  [
    '2026-01-02 * "buy two"',
    "  Assets:Broker  5 QAX {11 USD}",
    "  Assets:Usd  -55 USD",
    "",
    '2026-01-03 * "sale"',
  ].join("\n"),
);

/** The fee priced in USD weighs in the sale's group, and goes with it. */
const PRICED = ledger("FIFO", [
  "  Assets:Broker  -20 QAX {}",
  "  Assets:Usd  240 USD",
  "  Income:Gains",
  "  Expenses:Fees  3 EUR @ 1.10 USD",
  "  Assets:Eur  -3 EUR @ 1.10 USD",
]).replace("balance Assets:Eur  -3 EUR", "balance Assets:Eur  0 EUR");

/**
 * A USD share sold where it cannot be, beside a fund bought at cost in
 * another currency into the same account (w31-routine/355): the fund's group is
 * booked, as stock books it, and the balances on it pass.
 */
const switched = (
  method: string,
  lots: string[],
  sale: string[],
  cash = "2026-09-01 balance Assets:Eur  -100.00 EUR",
) =>
  [
    `2026-08-30 open Assets:Broker "${method}"`,
    "2026-08-30 open Assets:Usd",
    "2026-08-30 open Assets:Eur",
    "2026-08-30 open Income:Gains",
    "2026-08-30 open Expenses:Fees",
    "",
    '2026-08-30 * "buy"',
    ...lots,
    "",
    '2026-08-31 * "sale"',
    ...sale,
    "",
    "2026-09-01 balance Assets:Broker  4 QARB",
    cash,
    "",
  ].join("\n");

const TWO_HELD = [
  "  Assets:Broker  2 QARA {10.00 USD}",
  "  Assets:Usd  -20.00 USD",
];
const FUND = [
  "  Assets:Broker  4 QARB {25.00 EUR}",
  "  Assets:Eur  -100.00 EUR",
];

/** Each failed sale beside the fund, and the engine's words for it. */
const SWITCHES = {
  "too-large": {
    source: switched("FIFO", TWO_HELD, [
      "  Assets:Broker  -3 QARA {} @ 12.00 USD",
      "  Assets:Usd  36.00 USD",
      ...FUND,
    ]),
    error:
      'Not enough units in Assets:Broker: requested 3, available 2; not enough to reduce (2026-08-31, "sale")',
  },
  strict: {
    source: switched(
      "STRICT",
      [
        "  Assets:Broker  1 QARA {10.00 USD}",
        "  Assets:Broker  1 QARA {11.00 USD}",
        "  Assets:Usd  -21.00 USD",
      ],
      ["  Assets:Broker  -1 QARA {} @ 12.00 USD", "  Assets:Usd  12.00 USD", ...FUND],
    ),
    error:
      'Ambiguous lot match for QARA: 2 lots match in Assets:Broker (2026-08-31, "sale")',
  },
  // Priced in EUR, the sale weighs in EUR: the fund is bought in USD.
  "no-lot": {
    source: switched(
      "FIFO",
      TWO_HELD,
      [
        "  Assets:Broker  -1 QARA {} @ 12.00 EUR",
        "  Assets:Eur  12.00 EUR",
        "  Assets:Broker  4 QARB {25.00 USD}",
        "  Assets:Usd  -100.00 USD",
      ],
      "2026-09-01 balance Assets:Usd  -120.00 USD",
    ),
    error: 'No matching lot for QARA in Assets:Broker (2026-08-31, "sale")',
  },
  average: {
    source: switched("AVERAGE", TWO_HELD, [
      "  Assets:Broker  -1 QARA {} @ 12.00 USD",
      "  Assets:Usd  12.00 USD",
      ...FUND,
    ]),
    error: "AVERAGE method is not supported",
  },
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
    ledgerId: `synthetic/currency-groups-${name}`,
    userId: undefined,
  };
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  const journal = new LedgerJournalService(repo, {} as never);
  const entries = (await journal.getJournal(params)).data as unknown as Row[];
  const sale = entries.find((entry) => entry.narration === "sale")!;
  const context = (
    await journal.getContext({ ...params, entryHash: sale.entry_hash })
  ).entry as {
    not_booked?: boolean;
    postings: Array<{ account: string; units: { number: string } | null }>;
  };
  const trial = (await new LedgerFinanceService(
    repo,
    {} as never,
  ).getTrialBalance(params)) as unknown as Record<string, Tree>;
  return {
    errors: snapshot.errors.map((error) => [error.line, error.message]),
    notBooked: entries
      .filter((entry) => entry.not_booked === true)
      .map((entry) => entry.narration),
    // What the sale's Entry Context books.
    sale:
      context.not_booked === true
        ? "not booked"
        : context.postings.map(
            ({ account, units }) => `${account} ${units?.number}`,
          ),
    trial: {
      ...leaves(trial.assets_hierarchy_data),
      ...leaves(trial.income_hierarchy_data),
      ...leaves(trial.expenses_hierarchy_data),
    },
    balances: (
      await new LedgerShellService(repo, {} as never).queryShell({
        ...params,
        query:
          "SELECT account, units(sum(position)) AS units " +
          "WHERE account ~ 'Usd|Eur|Fees|Gains' GROUP BY account ORDER BY account",
      })
    ).table?.rows,
  };
}

export async function verifyCurrencyGroups(): Promise<void> {
  // The raw engine still refuses the whole transaction: the EUR assertion
  // fails beside the sale. Once it books the EUR legs as stock does, drop
  // failedCurrencyGroups.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": FAILED_SALES["too-large"] },
    "main.bean",
  );
  const rawErrors = raw.getErrors().map((error) => error.message);
  raw.free();
  deepStrictEqual(
    rawErrors.includes(
      "Balance failed for Assets:Eur: expected -3 EUR, got 0 EUR",
    ),
    true,
    `the raw engine books a failed sale's other currency groups now; check it matches stock, then drop failedCurrencyGroups (w31-routine/201; got ${JSON.stringify(rawErrors)})`,
  );

  const fee = {
    "Assets:Eur": { EUR: "-3" },
    "Expenses:Fees": { EUR: "3" },
  };
  const feeRows = [
    ["Assets:Eur", units("-3", "EUR")],
    ["Expenses:Fees", units("3", "EUR")],
  ];
  const words: Record<keyof typeof FAILED_SALES, string> = {
    "no-lot": 'No matching lot for QAX in Assets:Broker (2026-01-03, "sale")',
    "too-large":
      'Not enough units in Assets:Broker: requested 20, available 5; not enough to reduce (2026-01-03, "sale")',
    padded:
      'Not enough units in Assets:Broker: requested 20, available 5; not enough to reduce (2026-01-03, "sale")',
    average: "AVERAGE method is not supported",
  };
  for (const [name, source] of Object.entries(FAILED_SALES)) {
    const padded = name === "padded";
    const shift = padded ? 2 : 0;
    deepStrictEqual(
      await surfaces(name, source),
      {
        errors: [[12 + shift, words[name as keyof typeof FAILED_SALES]]],
        notBooked: [],
        sale: ["Expenses:Fees 3", "Assets:Eur -3"],
        trial: {
          "Assets:Broker": { QAX: "5" },
          ...fee,
          "Assets:Usd": { USD: padded ? "50" : "-50" },
        },
        balances: [
          ...feeRows.slice(0, 1),
          ["Assets:Usd", units(padded ? "50" : "-50", "USD")],
          ...feeRows.slice(1),
        ],
      },
      `a failed sale (${name}) keeps its EUR fee booked and the EUR assertion passes, as stock (w31-routine/201)`,
    );
  }
  deepStrictEqual(
    await surfaces("strict", STRICT),
    {
      errors: [
        [
          16,
          'Ambiguous lot match for QAX: 2 lots match in Assets:Broker (2026-01-03, "sale")',
        ],
      ],
      notBooked: [],
      sale: ["Expenses:Fees 3", "Assets:Eur -3"],
      trial: {
        "Assets:Broker": { QAX: "10" },
        ...fee,
        "Assets:Usd": { USD: "-105" },
      },
      balances: [
        feeRows[0],
        ["Assets:Usd", units("-105", "USD")],
        feeRows[1],
      ],
    },
    "a STRICT sale matching two lots keeps its EUR fee booked, as stock (w31-routine/201)",
  );
  deepStrictEqual(
    await surfaces("priced", PRICED),
    {
      errors: [
        [
          12,
          'Not enough units in Assets:Broker: requested 20, available 5; not enough to reduce (2026-01-03, "sale")',
        ],
      ],
      notBooked: ["sale"],
      sale: "not booked",
      trial: {
        "Assets:Broker": { QAX: "5" },
        "Assets:Usd": { USD: "-50" },
      },
      balances: [["Assets:Usd", units("-50", "USD")]],
    },
    "a fee priced into the failed sale's group is refused with it, as stock (w31-routine/201)",
  );
  // The fund bought at cost into the sale's account is no sale: its group is
  // booked, and the balances on it pass, as stock 3.2.3 gives them (w31-routine/355).
  const usd = { strict: "-21.00", "no-lot": "-120.00" } as Record<string, string>;
  for (const [name, { source, error }] of Object.entries(SWITCHES)) {
    const cash = usd[name] ?? "-20.00";
    const inUsd = name === "no-lot";
    deepStrictEqual(
      await surfaces(`switch-${name}`, source),
      {
        errors: [[name === "strict" ? 12 : 11, error]],
        notBooked: [],
        sale: ["Assets:Broker 4", inUsd ? "Assets:Usd -100.00" : "Assets:Eur -100.00"],
        trial: {
          "Assets:Broker": { QARA: "2", QARB: "4" },
          ...(inUsd ? {} : { "Assets:Eur": { EUR: "-100.00" } }),
          "Assets:Usd": { USD: cash },
        },
        balances: [
          ...(inUsd ? [] : [["Assets:Eur", units("-100.00", "EUR")]]),
          ["Assets:Usd", units(cash, "USD")],
        ],
      },
      `a failed sale (${name}) beside a fund bought at cost into its account in another currency keeps the fund booked, as stock (w31-routine/355)`,
    );
  }
  console.log(
    "✓ a sale that fails in one currency group keeps the transaction's other groups booked, as stock (w31-routine/201, w31-routine/355)",
  );
}
