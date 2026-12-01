/**
 * Pads and balances over a transaction that failed to book, on the live
 * engine through the real services (w31/195). Beancount books before its pad
 * plugin and its balance checks run, so a refused transaction (an ambiguous
 * or short sale, or a sale from an AVERAGE position) moves no pad and no
 * balance. rustledger 0.24.0 sizes a pad with it counted, and checks balances
 * with an AVERAGE sale it booked counted, while every balance the service
 * serves leaves both out: the cash read 400 USD beside a passing `balance …
 * 500 USD`. The answers below are stock `bean-check` and `bean-query`'s on
 * the same text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { fileMapRepoFactory } from "./single-file-repo";

const AVERAGE = ['option "booking_method" "AVERAGE"'];
const BUYS = [
  "2026-01-01 open Assets:Broker",
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Equity:Opening",
  "2026-01-01 open Income:Gains",
  '2026-01-02 * "buy"',
  "  Assets:Broker  5 QAV {10 USD}",
  "  Assets:Cash  -50 USD",
  '2026-01-03 * "buy"',
  "  Assets:Broker  5 QAV {20 USD}",
  "  Assets:Cash  -100 USD",
];

/** A sale the engine cannot book (two lots match `{}`) unless AVERAGE. */
const sell = (units = "3", cash = "Assets:Cash", proceeds = "100") => [
  '2026-01-05 * "sell"',
  `  Assets:Broker  -${units} QAV {}`,
  `  ${cash}  ${proceeds} USD`,
  "  Income:Gains",
];
const balance = (amount: string) => [
  `2026-01-07 balance Assets:Cash  ${amount} USD`,
  "",
];
const padTo = (amount: string) => [
  "2026-01-06 pad Assets:Cash Equity:Opening",
  ...balance(amount),
];
const ledger = (...lines: string[][]) => lines.flat().join("\n");

const AMBIGUOUS = ledger(BUYS, sell(), padTo("500"));
const AMBIGUOUS_ERROR =
  'Ambiguous lot match for QAV: 2 lots match in Assets:Broker (2026-01-05, "sell")';
const AVERAGE_ERROR = "AVERAGE method is not supported";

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

/** What every surface reads for the accounts `shown` matches. */
async function surfaces(name: string, source: string, shown: string) {
  const files = { "main.bean": source };
  const repo = fileMapRepoFactory(files) as never;
  const params = {
    ledgerId: `synthetic/unbooked-checks-${name}`,
    userId: undefined,
  };
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  const trial = (await new LedgerFinanceService(
    repo,
    {} as never,
  ).getTrialBalance(params)) as unknown as Record<string, Tree>;
  const balances = (
    await new LedgerShellService(repo, {} as never).queryShell({
      ...params,
      query:
        `SELECT account, units(sum(position)) AS units WHERE account ~ '${shown}' ` +
        "GROUP BY account ORDER BY account",
    })
  ).table?.rows;
  return {
    errors: snapshot.errors.map((error) => [error.line, error.message]),
    padding: snapshot.directives.flatMap((directive) =>
      directive.type === "transaction" && directive.flag === "P"
        ? [directive.postings[0].units?.number]
        : [],
    ),
    trial: Object.fromEntries(
      Object.entries({
        ...leaves(trial.assets_hierarchy_data),
        ...leaves(trial.equity_hierarchy_data),
      }).filter(([account]) => new RegExp(shown, "u").test(account)),
    ),
    balances,
  };
}

const usd = (number: string) => ({ USD: number });

/** The cash and opening balances, on the trial balance and in BQL. */
const reads = (cash: string, opening?: string) => ({
  trial: {
    "Assets:Cash": usd(cash),
    ...(opening === undefined ? {} : { "Equity:Opening": usd(opening) }),
  },
  balances: [
    ["Assets:Cash", usd(cash)],
    ...(opening === undefined ? [] : [["Equity:Opening", usd(opening)]]),
  ],
});

export async function verifyUnbookedChecks(): Promise<void> {
  // The raw engine still pads over the sale it refused (550 USD, where stock
  // pads 650). Once it pads 650, drop the pad half of unbooked-checks.ts.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": AMBIGUOUS }, "main.bean");
  const rawPadding = raw
    .expandPads()
    .padding_transactions.flatMap((transaction) =>
      transaction.type === "transaction"
        ? [transaction.postings[0].units?.number]
        : [],
    );
  raw.free();
  deepStrictEqual(
    rawPadding,
    ["550"],
    "the raw engine no longer pads over a transaction it failed to book; drop the pad half of unbooked-checks.ts if it pads as stock does (w31/195)",
  );

  const CASH = "Cash|Opening";
  const rows: [string, string, string, object][] = [
    [
      "an ambiguous sale under a pad",
      AMBIGUOUS,
      CASH,
      {
        errors: [[11, AMBIGUOUS_ERROR]],
        padding: ["650"],
        ...reads("500", "-650"),
      },
    ],
    [
      "a short sale under a pad",
      ledger(
        BUYS,
        [
          '2026-01-05 * "sell"',
          "  Assets:Broker  -20 QAV {10 USD}",
          "  Assets:Cash  200 USD",
        ],
        padTo("500"),
      ),
      CASH,
      {
        errors: [
          [
            11,
            'Not enough units in Assets:Broker: requested 20, available 5; not enough to reduce (2026-01-05, "sell")',
          ],
        ],
        padding: ["650"],
        ...reads("500", "-650"),
      },
    ],
    [
      "a sale from an AVERAGE position under a pad",
      ledger(AVERAGE, BUYS, sell(), padTo("500")),
      CASH,
      {
        errors: [[12, AVERAGE_ERROR]],
        padding: ["650"],
        ...reads("500", "-650"),
      },
    ],
    [
      "a sale into a child of the padded account",
      ledger(
        BUYS,
        ["2026-01-01 open Assets:Cash:Sub"],
        sell("3", "Assets:Cash:Sub"),
        padTo("500"),
      ),
      CASH,
      {
        errors: [[12, AMBIGUOUS_ERROR]],
        padding: ["650"],
        ...reads("500", "-650"),
      },
    ],
    [
      "a sale that closed the engine's gap",
      ledger(BUYS, sell(), padTo("-50")),
      CASH,
      {
        errors: [[11, AMBIGUOUS_ERROR]],
        padding: ["100"],
        ...reads("-50", "-100"),
      },
    ],
    [
      "a sale that opened a gap stock does not have",
      ledger(BUYS, sell(), padTo("-150")),
      CASH,
      {
        errors: [
          [11, AMBIGUOUS_ERROR],
          [15, "Unused Pad entry"],
        ],
        padding: [],
        ...reads("-150"),
      },
    ],
    [
      "an ambiguous sale under a pad on a plugin's stream",
      ledger(
        ['plugin "fava.plugins.link_documents"'],
        BUYS,
        sell(),
        padTo("500"),
      ),
      CASH,
      {
        errors: [[12, AMBIGUOUS_ERROR]],
        padding: ["650"],
        ...reads("500", "-650"),
      },
    ],
    [
      "a sale from an AVERAGE position before a passing balance",
      ledger(AVERAGE, BUYS, sell(), balance("-150")),
      CASH,
      { errors: [[12, AVERAGE_ERROR]], padding: [], ...reads("-150") },
    ],
    [
      "a sale from an AVERAGE position before a failing balance",
      ledger(AVERAGE, BUYS, sell(), balance("-50")),
      CASH,
      {
        errors: [
          [12, AVERAGE_ERROR],
          [16, "Balance failed for Assets:Cash: expected -50 USD, got -150 USD"],
        ],
        padding: [],
        ...reads("-150"),
      },
    ],
    [
      "a buy after an AVERAGE sale larger than the position",
      ledger(AVERAGE, BUYS, sell("20", "Assets:Cash", "300"), [
        '2026-01-06 * "buy again"',
        "  Assets:Broker  5 QAV {30 USD}",
        "  Assets:Cash  -150 USD",
        "2026-01-07 balance Assets:Broker  15 QAV",
        ...balance("-300"),
      ]),
      "Broker|Cash",
      {
        // Stock reports the AVERAGE error alone; the engine's own refusal
        // of the sale stands beside it.
        errors: [
          [
            12,
            'Not enough units in Assets:Broker: requested 20, available 10; not enough to reduce (2026-01-05, "sell")',
          ],
          [12, AVERAGE_ERROR],
        ],
        padding: [],
        trial: {
          "Assets:Broker": { QAV: "15" },
          "Assets:Cash": usd("-300"),
        },
        balances: [
          ["Assets:Broker", { QAV: "15" }],
          ["Assets:Cash", usd("-300")],
        ],
      },
    ],
  ];
  for (const [name, source, shown, expected] of rows) {
    deepStrictEqual(
      await surfaces(name.replace(/\W+/gu, "-"), source, shown),
      expected,
      `a transaction that failed to book moves no pad and no balance, as in stock (${name}, w31/195)`,
    );
  }
  console.log(
    "✓ a transaction that failed to book moves no pad and no balance, as in stock (w31/195)",
  );
}
