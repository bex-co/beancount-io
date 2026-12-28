import { deepStrictEqual, ok } from "node:assert";
import type { FileMap } from "@rustledger/wasm";
import { toBeancountErrorsPublic } from "@/features/ledger/service/ledger-data-mappers";
import { newLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import {
  accountHierarchy,
  buildEntryIdMap,
  buildPriceMap,
  countLedgerDirectives,
  parseLedgerFiles,
  queryLedgerFilesResult,
  stockKeptEntries,
} from "@/foundation/rustledger";
import { HANDLED_PLUGIN_NAMES } from "@/foundation/rustledger/plugins";

const OPENS = [
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Expenses:Food",
].join("\n");

const spend = (narration: string, amount: number) =>
  `2026-01-02 * "${narration}"\n  Assets:Cash  -${amount} USD\n  Expenses:Food\n`;

const PADDED = [
  ...["Assets:Cash", "Assets:Stock", "Income:Gains", "Equity:Opening"].map(
    (account) => `2026-01-01 open ${account}`,
  ),
  '2026-01-02 * "start"\n  Assets:Cash  1000.00 USD\n  Equity:Opening\n',
].join("\n");
const BUY =
  '2026-10-05 * "buy"\n  Assets:Stock  2 ACME {40.00 USD}\n  Assets:Cash  -80.00 USD\n';
const sell = (day: string, proceeds = "250.00 USD", account = "Assets:Cash") =>
  `${day} * "sell more than held"\n  Assets:Stock  -5 ACME {} @ 50.00 USD\n  ${account}  ${proceeds}\n  Income:Gains\n`;
const SELL = sell("2026-11-05");
/** Two blank amounts over two currencies: the engine books them all the same. */
const BLANKS =
  '2026-11-05 * "blanks"\n  Assets:Stock  -5 ACME\n  Assets:Cash  250.00 USD\n  Income:Gains\n  Equity:Opening\n';
const padOn = (day: string, account = "Assets:Cash") =>
  `${day} pad ${account} Equity:Opening\n`;
const PAD = padOn("2026-11-20");
const balance = (amount: string, day = "2026-12-01") =>
  `${day} balance Assets:Cash ${amount}\n`;

/**
 * Ledgers with a pad and a transaction the engine could not book, each with
 * what stock Beancount 3.2.3 reads: the amounts it pads, the cash it ends
 * with, and its errors beside the refusal.
 */
const PADS_BESIDE_A_REFUSAL: Array<
  [string, string | FileMap, string[], string[], string[]]
> = [
  [
    "a sale of more than held",
    BUY + SELL + PAD + balance("1500.00 USD"),
    ["580 USD"],
    ["1500 USD"],
    [],
  ],
  [
    "the pad first",
    padOn("2026-02-01") + BUY + SELL + balance("1500.00 USD"),
    ["580 USD"],
    ["1500 USD"],
    [],
  ],
  [
    "a sale in the pad's window",
    BUY + PAD + sell("2026-11-25") + balance("1500.00 USD"),
    ["580 USD"],
    ["1500 USD"],
    [],
  ],
  [
    "a sale after the pad's window",
    BUY + PAD + balance("1500.00 USD") + sell("2026-12-05"),
    ["580 USD"],
    ["1500 USD"],
    [],
  ],
  [
    "two sales of one name and day",
    BUY + SELL + SELL + PAD + balance("1500.00 USD"),
    ["580 USD"],
    ["1500 USD"],
    [],
  ],
  [
    "two pads",
    BUY +
      SELL +
      PAD +
      balance("1500.00 USD") +
      padOn("2026-12-05") +
      balance("1800.00 USD", "2026-12-10"),
    ["580 USD", "300 USD"],
    ["1800 USD"],
    [],
  ],
  [
    "two currencies",
    BUY +
      BUY.replace("ACME", "VTI").replaceAll("USD", "EUR") +
      SELL +
      SELL.replace("ACME", "VTI").replaceAll("USD", "EUR") +
      PAD +
      balance("1500.00 USD") +
      balance("10.00 EUR"),
    ["580 USD", "90 EUR"],
    ["1500 USD", "10 EUR"],
    [],
  ],
  [
    "a pad left with nothing to fill",
    BUY + SELL + PAD + balance("920.00 USD"),
    [],
    ["920 USD"],
    ["E2003@15 Unused Pad entry"],
  ],
  [
    "a pad that only the sale made look unused",
    BUY + SELL + PAD + balance("1170.00 USD"),
    ["250 USD"],
    ["1170 USD"],
    [],
  ],
  [
    "a later balance",
    BUY +
      SELL +
      PAD +
      balance("1500.00 USD") +
      balance("1250.00 USD", "2026-12-10"),
    ["580 USD"],
    ["1500 USD"],
    [
      "E2001@17 Balance failed for Assets:Cash: expected 1250.00 USD, got 1500.00 USD",
    ],
  ],
  [
    "a sale that touches only the pad's source",
    BUY +
      sell("2026-11-05", "250.00 USD", "Equity:Opening") +
      PAD +
      balance("1500.00 USD"),
    ["580 USD"],
    ["1500 USD"],
    [],
  ],
  [
    "two blank amounts",
    BLANKS + PAD + balance("1500.00 USD"),
    ["500 USD"],
    ["1500 USD"],
    [],
  ],
  [
    "a Fava plugin that copies every entry",
    {
      "main.bean": `plugin "fava.plugins.link_documents"\n${PADDED}${BUY}${SELL}${PAD}${balance("1500.00 USD")}`,
    },
    ["580 USD"],
    ["1500 USD"],
    [],
  ],
  [
    "included files",
    {
      "main.bean": `include "trades.bean"\ninclude "books/pads.bean"\n${PADDED}${balance("1500.00 USD")}`,
      "trades.bean": `; trades\n${SELL}${BUY}`,
      "books/pads.bean": PAD,
    },
    ["580 USD"],
    ["1500 USD"],
    [],
  ],
];

async function verifyPadsBesideARefusal(): Promise<void> {
  const refusal = /^E(?:3002|4002)$/u;
  for (const [name, ledger, padded, cash, others] of PADS_BESIDE_A_REFUSAL) {
    const files =
      typeof ledger === "string" ? { "main.bean": PADDED + ledger } : ledger;
    const {
      directives,
      errors,
      sourceIds = [],
    } = await parseLedgerFiles(files, "main.bean");
    deepStrictEqual(
      directives.flatMap((entry, at) => {
        if (entry.type !== "transaction" || entry.flag !== "P") return [];
        const { number, currency } = entry.postings[0]!.units!;
        // Its details open by its pad's ID.
        return sourceIds[at] == null ? [] : [`${Number(number)} ${currency}`];
      }),
      padded,
      `${name}: what the pads fill in`,
    );
    const entries = stockKeptEntries(directives);
    const balances = ["Assets", "Equity"].flatMap((root) =>
      accountHierarchy(entries, root, "units", buildPriceMap(entries))
        .children.flatMap(({ account, balance }) =>
          Object.entries(balance).map(
            ([currency, sum]) => `${account} ${Number(sum)} ${currency}`,
          ),
        ),
    );
    deepStrictEqual(
      balances.filter((line) => line.startsWith("Assets:Cash ")),
      cash.map((amount) => `Assets:Cash ${amount}`),
      `${name}: the balance the reports show`,
    );
    const { rows } = await queryLedgerFilesResult(
      files,
      "main.bean",
      "SELECT account, sum(number), currency WHERE account ~ 'Assets|Equity' GROUP BY account, currency",
    );
    deepStrictEqual(
      rows.map(([account, sum, currency]) =>
        [account, Number(sum), currency].join(" "),
      ).sort(),
      balances.sort(),
      `${name}: BQL sums what the reports do`,
    );
    deepStrictEqual(
      errors
        .filter(({ code }) => !refusal.test(code ?? ""))
        .map(({ code, line, message }) => `${code}@${line} ${message}`),
      others,
      `${name}: the errors beside the refusal`,
    );
  }
}

const broker = (entry: string) => entry.replace(' * "', ' * "Broker" "');
const [BOUGHT, REFUSED] = [broker(BUY), broker(SELL)];
/** The refused sale with every amount written, so only its error tells. */
const inFull = (narration: string) =>
  REFUSED.replace("sell more than held", narration).replace(
    "Income:Gains",
    "Income:Gains  -50.00 USD",
  );
const refusedLegs = (...legs: string[]) =>
  `2026-11-05 * "Broker" "refused"\n${legs.map((leg) => `  ${leg}\n`).join("")}`;

/**
 * Ledgers with a transaction the engine could not book (w23-routine/540), each
 * with what stock Beancount 3.2.3 and beanquery 0.2.0 count: the entries, the
 * postings, and what the app's Merchants asks for, a payee's transactions with
 * its first and last day.
 */
const REFUSED_ENTRIES: Array<
  [string, string | FileMap, number, number, [number, string, string]]
> = [
  [
    "a sale of more than held",
    BOUGHT + REFUSED,
    7,
    4,
    [2, "2026-10-05", "2026-11-05"],
  ],
  ["a payee's only transaction", REFUSED, 6, 2, [1, "2026-11-05", "2026-11-05"]],
  [
    "two sales of one name and day",
    BOUGHT + REFUSED + REFUSED,
    8,
    4,
    [3, "2026-10-05", "2026-11-05"],
  ],
  [
    "a cost no lot has",
    BOUGHT +
      refusedLegs("Assets:Stock  -1 ACME {99.00 USD}", "Assets:Cash  99.00 USD"),
    7,
    4,
    [2, "2026-10-05", "2026-11-05"],
  ],
  [
    "a sale of one of two lots",
    BOUGHT +
      BOUGHT.replace("40.00", "41.00") +
      refusedLegs("Assets:Stock  -1 ACME {}", "Assets:Cash"),
    8,
    6,
    [3, "2026-10-05", "2026-11-05"],
  ],
  [
    "two amounts without a number",
    refusedLegs("Assets:Cash  USD", "Income:Gains  USD", "Equity:Opening  1 USD"),
    6,
    2,
    [1, "2026-11-05", "2026-11-05"],
  ],
  ...["two\nlines", "a\\\\b", "a\tb", 'a \\"b\\"', "(2026-10-05, \\\"buy\\\")"].map(
    (narration): (typeof REFUSED_ENTRIES)[number] => [
      `the narration ${JSON.stringify(narration)}`,
      BOUGHT + inFull(narration),
      7,
      4,
      [2, "2026-10-05", "2026-11-05"],
    ],
  ),
  [
    "a Fava plugin that copies every entry",
    `plugin "fava.plugins.link_documents"\n${BOUGHT}${REFUSED}`,
    7,
    4,
    [2, "2026-10-05", "2026-11-05"],
  ],
  [
    "an included file",
    {
      "main.bean": `include "trades.bean"\n${PADDED}`,
      "trades.bean": BOUGHT + REFUSED,
    },
    7,
    4,
    [2, "2026-10-05", "2026-11-05"],
  ],
  // Stock does not list a transaction with two blank amounts.
  [
    "two blank amounts",
    BOUGHT + refusedLegs("Assets:Cash  1 USD", "Income:Gains", "Equity:Opening"),
    6,
    4,
    [1, "2026-10-05", "2026-10-05"],
  ],
  [
    "two blank amounts over two currencies",
    BOUGHT + broker(BLANKS),
    6,
    4,
    [1, "2026-10-05", "2026-10-05"],
  ],
  [
    "two blank amounts in a refused sale",
    BOUGHT + REFUSED + REFUSED.replace(/$/u, "  Equity:Opening\n"),
    7,
    4,
    [2, "2026-10-05", "2026-11-05"],
  ],
  [
    "two blank amounts, with a Fava plugin",
    `plugin "fava.plugins.link_documents"\n${BOUGHT}${broker(BLANKS)}`,
    6,
    4,
    [1, "2026-10-05", "2026-10-05"],
  ],
];

/** Every field of a header, as `PRINT` and `#entries` give them back. */
const FULL_HEADER = [
  String.raw`2026-11-05 ! "Broker" "sell \"more\"" #tag-a #tag-b ^link`,
  '  ref: "00123"',
  "  lots: 12.50",
  "  settled: 2026-11-07",
].join("\n");

async function verifyRefusedAreListed(): Promise<void> {
  const ask = async (files: FileMap, query: string) => {
    const { rows, errors } = await queryLedgerFilesResult(
      files,
      "main.bean",
      query,
    );
    deepStrictEqual(errors, [], query);
    return rows;
  };
  for (const [name, ledger, entries, postings, payee] of REFUSED_ENTRIES) {
    const files =
      typeof ledger === "string" ? { "main.bean": PADDED + ledger } : ledger;
    const counts = async (query: string) => (await ask(files, query))[0];
    deepStrictEqual(
      [
        await counts("SELECT count(*) FROM #entries"),
        await counts("SELECT count(*)"),
        await counts(
          "SELECT count(*), min(date), max(date) FROM #entries WHERE payee = 'Broker'",
        ),
        [(await ask(files, "PRINT")).length],
      ],
      [[entries], [postings], payee, [entries]],
      `${name}: the entries, the postings and the payee's transactions`,
    );
  }
  const files = {
    "main.bean": `${PADDED}${BOUGHT}${REFUSED.replace(/^.*$/mu, FULL_HEADER)}`,
  };
  const printed = (await ask(files, "PRINT")).at(-1)?.[0];
  deepStrictEqual(String(printed).trim(), FULL_HEADER, "a refused sale, printed");
  deepStrictEqual(
    await ask(
      files,
      "SELECT date, flag, payee, narration, tags, links, accounts, meta['ref'] FROM #entries WHERE flag = '!'",
    ),
    [
      [
        "2026-11-05",
        "!",
        "Broker",
        'sell "more"',
        ["tag-a", "tag-b"],
        ["link"],
        [],
        "00123",
      ],
    ],
    "a refused sale, by its fields",
  );
}

const TRADED = ["Assets:Broker", "Assets:Bank", "Income:Gains"];
const opensWith = (booking = "") =>
  TRADED.map(
    (account, at) => `2026-01-01 open ${account}${at === 0 ? booking : ""}\n`,
  ).join("");
const bought = (units: number, cost: number, day = "2026-12-18") =>
  `${day} * "buy"\n  Assets:Broker  ${units} ACME {${cost}.00 USD}\n  Assets:Bank\n`;
const sold = (units: number, cost = "", day = "2026-12-18") =>
  `${day} * "sell"\n  Assets:Broker  -${units} ACME {${cost}} @ 25.00 USD\n  Assets:Bank  ${units * 25}.00 USD\n  Income:Gains\n`;
const TRADES = 'include "trades.bean"\n\n';
const HALF_SOLD = ["6 ACME", "-100 USD", "-20 USD"];

/**
 * Ledgers that trade one account in two files on one day (w23-routine/537),
 * each with the position, cash and gains it ends with, and its errors. All but
 * the last are stock Beancount 3.2.3's, whose errors differ in their words.
 */
const SAME_DAY_TRADES: Array<[string, FileMap, string[], string[]]> = [
  ...(
    [
      ["at a cost", "20.00 USD", ""],
      ["with {}", "", ""],
      ["with {} from a FIFO account", "", ' "FIFO"'],
    ] as const
  ).flatMap(([name, cost, booking]): typeof SAME_DAY_TRADES => {
    const [opens, sale, buy] = [
      opensWith(booking),
      sold(4, cost),
      bought(10, 20),
    ];
    return [
      [
        `a sale ${name}, the include above it`,
        { "main.bean": `${TRADES}${opens}\n${sale}`, "trades.bean": buy },
        HALF_SOLD,
        [],
      ],
      [
        `a sale ${name}, the include below it`,
        { "main.bean": `${opens}\n${sale}${TRADES}`, "trades.bean": buy },
        HALF_SOLD,
        [],
      ],
      [
        `a sale ${name}, each in an include`,
        {
          "main.bean": `include "sales.bean"\n${TRADES}${opens}`,
          "sales.bean": `\n\n\n${sale}`,
          "trades.bean": buy,
        },
        HALF_SOLD,
        [],
      ],
    ];
  }),
  [
    "a purchase and its sale on each of two days",
    {
      "main.bean": `${TRADES}${opensWith()}\n${sold(10)}${sold(5, "", "2026-12-19")}`,
      "trades.bean": bought(10, 20) + bought(5, 30, "2026-12-19"),
    },
    ["none", "25 USD", "-25 USD"],
    [],
  ],
  [
    "a sale of more than is held",
    {
      "main.bean": `${TRADES}${opensWith()}\n${sold(15)}`,
      "trades.bean": bought(10, 20),
    },
    ["10 ACME", "-200 USD"],
    ["main.bean:7 BOOK"],
  ],
  [
    "a later sale of more than is left",
    {
      "main.bean": `${TRADES}${opensWith()}\n${sold(10)}${sold(2, "", "2026-12-20")}`,
      "trades.bean": bought(10, 20),
    },
    ["none", "50 USD", "-50 USD"],
    ["main.bean:11 BOOK"],
  ],
  [
    // Stock takes the 30.00 USD lot, on the lower line: no gain (1bf7cf2b5).
    "a FIFO sale the engine books, from the lot loaded first",
    {
      "main.bean": `${TRADES}${opensWith(' "FIFO"')}\n${bought(5, 20)}${sold(5, "", "2026-12-19")}`,
      "trades.bean": bought(5, 30),
    },
    ["5 ACME", "-125 USD", "-25 USD"],
    [],
  ],
];

async function verifySameDayTrades(): Promise<void> {
  for (const [name, files, ends, errors] of SAME_DAY_TRADES) {
    const parsed = await parseLedgerFiles(files, "main.bean", {
      includeSourceDetails: true,
    });
    const ids = buildEntryIdMap(parsed.directives);
    for (const entry of parsed.directives) {
      if (entry.type !== "transaction") continue;
      // An edit and a delete find the entry by this.
      const at = parsed.sourceDetails?.[ids.get(entry)!];
      deepStrictEqual(
        at && files[at.filename]!.split("\n")[at.lineno - 1],
        `${entry.date} * "${entry.narration}"`,
        `${name}: the line its details open`,
      );
    }
    deepStrictEqual(
      parsed.errors.map(({ file, line, code }) => `${file}:${line} ${code}`),
      errors,
      `${name}: the errors`,
    );
    const entries = stockKeptEntries(parsed.directives);
    const prices = buildPriceMap(entries);
    const reported = ["Assets", "Income"].flatMap((root) =>
      accountHierarchy(entries, root, "units", prices).children.flatMap(
        ({ account, balance }) =>
          Object.entries(balance).map(
            ([currency, sum]) => [account, `${Number(sum)} ${currency}`] as const,
          ),
      ),
    );
    const { rows } = await queryLedgerFilesResult(
      files,
      "main.bean",
      "SELECT account, sum(number), currency GROUP BY account, currency",
    );
    const queried = rows.map(
      ([account, sum, currency]) =>
        [String(account), `${Number(sum)} ${String(currency)}`] as const,
    );
    for (const [reader, read] of [
      ["the reports", reported],
      ["BQL", queried],
    ] as const) {
      // BQL lists an account with nothing left, the reports do not.
      const byAccount = new Map(read.filter(([, sum]) => !/^0 /u.test(sum)));
      deepStrictEqual(
        TRADED.map((account) => byAccount.get(account) ?? "none"),
        TRADED.map((_, at) => ends[at] ?? "none"),
        `${name}: what ${reader} end with`,
      );
    }
  }
}

const CLOSED = [
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Expenses:Coffee",
  "2026-06-30 close Expenses:Coffee",
  "",
].join("\n");
const REOPENED = `${CLOSED}2026-09-01 open Expenses:Coffee\n`;
const coffee = (day: string) =>
  `${day} * "Coffee"\n  Expenses:Coffee  4.00 USD\n  Assets:Cash\n`;

/**
 * Ledgers that close an account and, all but the last, open it again
 * (w23-routine/538), each with the lines stock Beancount 3.2.3 reports.
 */
const REOPENED_ACCOUNTS: Array<[string, string, string[]]> = [
  [
    "postings after the second open",
    REOPENED + coffee("2026-09-15") + coffee("2026-09-16"),
    ["4 E1002"],
  ],
  [
    "a posting on the day of that open, written above it",
    `${CLOSED}${coffee("2026-09-01")}2026-09-01 open Expenses:Coffee\n`,
    ["7 E1002"],
  ],
  [
    "postings between the close and that open",
    REOPENED + coffee("2026-07-15") + coffee("2026-08-31"),
    ["4 E1002", "5 E1003", "8 E1003"],
  ],
  [
    "postings on the day of a second close and after it",
    `${REOPENED}2026-10-01 close Expenses:Coffee\n${coffee("2026-10-01")}${coffee("2026-10-02")}`,
    ["4 E1002", "5 E1003", "9 E1003"],
  ],
  [
    "a second open on the day of the close",
    `${CLOSED}2026-06-30 open Expenses:Coffee\n${coffee("2026-09-15")}`,
    ["4 E1002", "5 E1003"],
  ],
  [
    "a pad into it",
    `${REOPENED}2026-09-10 pad Expenses:Coffee Assets:Cash\n2026-09-11 balance Expenses:Coffee 5.00 USD\n`,
    ["4 E1002"],
  ],
  [
    "a pad out of it",
    `${REOPENED}2026-09-10 pad Assets:Cash Expenses:Coffee\n2026-09-11 balance Assets:Cash 5.00 USD\n`,
    ["4 E1002"],
  ],
  [
    "a pad between the close and that open",
    `${REOPENED}2026-07-10 pad Expenses:Coffee Assets:Cash\n2026-09-11 balance Expenses:Coffee 5.00 USD\n`,
    ["4 E1002", "5 E1003"],
  ],
  [
    "a child close_tree closed",
    `${CLOSED}plugin "beancount.plugins.close_tree"\n2026-01-01 open Expenses:Coffee:Beans\n2026-09-01 open Expenses:Coffee:Beans\n${coffee("2026-09-15").replace("Coffee  ", "Coffee:Beans  ")}`,
    ["6 E1002"],
  ],
  [
    "a Fava plugin that copies every entry",
    `${REOPENED}plugin "fava.plugins.link_documents"\n${coffee("2026-07-15")}${coffee("2026-09-15")}`,
    ["4 E1002", "6 E1003"],
  ],
  ["an account that stays closed", CLOSED + coffee("2026-09-15"), ["4 E1003"]],
];

async function verifyReopenedAccounts(): Promise<void> {
  const errorsOf = async (source: string) =>
    (await parseLedgerFiles({ "main.bean": source }, "main.bean")).errors;
  for (const [name, source, lines] of REOPENED_ACCOUNTS) {
    deepStrictEqual(
      (await errorsOf(source)).map(({ line, code }) => `${line} ${code}`).sort(),
      lines,
      `${name}: the errors`,
    );
  }
  // A write may post to the account while it is active, and not while it is not.
  const added = async (source: string, day: string) =>
    newLedgerErrors(
      toBeancountErrorsPublic(await errorsOf(source)),
      toBeancountErrorsPublic(await errorsOf(source + coffee(day))),
    ).map(({ message }) => message);
  deepStrictEqual(await added(REOPENED, "2026-12-25"), []);
  for (const [source, day] of [
    [REOPENED, "2026-07-15"],
    [CLOSED, "2026-12-25"],
  ] as const) {
    deepStrictEqual(await added(source, day), [
      `Posting to inactive account Expenses:Coffee on ${day} (closed on 2026-06-30)`,
    ]);
  }
}

const CLOSING = `plugin "beancount.plugins.check_closing"
2026-01-01 open Assets:Broker
2026-01-01 open Assets:Cash
2026-01-02 * "Buy"
  Assets:Broker  9 ACME {10 USD}
  Assets:Cash
`;
const closes = (day: string, units: number) =>
  `${day} * "Sell"\n  Assets:Broker  -${units} ACME {}\n    closing: TRUE\n  Assets:Cash  ${units * 10} USD\n`;

/** Name, the files, and each error's place with the start of its message. */
const PLACED_ERRORS: Array<[string, FileMap, string[]]> = [
  [
    "a pattern that includes its own file",
    { "main.bean": '\ninclude "**/*.bean"\n', "a/x.bean": "" },
    ['main.bean:2 Duplicate filename parsed: "main.bean"'],
  ],
  [
    "one in an included file, that a backslash reaches",
    {
      "main.bean": 'include "books\\\\index.bean"\n',
      "books/index.bean": 'include "../a/*.bean"\ninclude "*.bean"\n',
      "a/x.bean": "",
    },
    ['books/index.bean:2 Duplicate filename parsed: "books/index.bean"'],
  ],
  [
    "a file included by name and by a pattern",
    {
      "main.bean": 'include "a/x.bean"\ninclude "a/*.bean"\n',
      "a/x.bean": "",
    },
    ['main.bean:2 Duplicate filename parsed: "a/x.bean"'],
  ],
  [
    "plugins that cannot run",
    {
      "main.bean":
        'plugin "beancount.plugins.implicit_price"\nplugin "zerosums"\ninclude "p.bean"\n',
      "p.bean": '\nplugin "my_plugins.custom"\nplugin "zerosums"\n',
    },
    [
      'main.bean:2 Plugin not found: "zerosums"',
      'main.bean:1 Plugin "beancount.plugins.implicit_price" is not one',
      'p.bean:2 Plugin "my_plugins.custom" is not one Beancount.io can run',
    ],
  ],
  [
    "a posting that check_closing finds not closed",
    {
      "main.bean": `${CLOSING}include "sales.bean"\n`,
      "sales.bean": closes("2026-03-01", 3) + closes("2026-02-01", 5),
    },
    [
      "sales.bean:6 Balance failed for Assets:Broker: expected 0 ACME, got 4",
      "sales.bean:2 Balance failed for Assets:Broker: expected 0 ACME, got 1",
    ],
  ],
  [
    "one beside a Fava plugin",
    {
      "main.bean": `${CLOSING}plugin "fava.plugins.link_documents"\n${closes("2026-02-01", 5)}`,
    },
    ["main.bean:9 Balance failed for Assets:Broker: expected 0 ACME, got 4"],
  ],
  [
    "one of two that check_closing finds not closed",
    {
      "main.bean":
        CLOSING +
        closes("2026-02-01", 9) +
        '2026-02-02 * "Buy"\n  Assets:Broker  9 ACME {10 USD}\n  Assets:Cash\n' +
        closes("2026-03-01", 3),
    },
    ["null Balance failed for Assets:Broker: expected 0 ACME, got 6"],
  ],
  [
    "a file name the engine makes up",
    { "main.bean": 'plugin "check_option_expiry" "nonsense"\n' },
    ["null Invalid configuration for check_option_expiry"],
  ],
];

/**
 * An error is on the line that causes it, or in no file, and never in one the
 * ledger does not have (w23-routine/539). The engine puts a file included again
 * on that file's first line, a cycle a pattern closes in a list file of this
 * service, a plugin it cannot run nowhere, and `check_closing`'s in
 * `<check_closing>`.
 */
async function verifyErrorPlaces(): Promise<void> {
  for (const [name, files, expected] of PLACED_ERRORS) {
    const { errors } = await parseLedgerFiles(files, "main.bean");
    deepStrictEqual(
      errors.map(({ file, line, message }, index) =>
        `${file == null ? file : `${file}:${line}`} ${message}`.slice(
          0,
          expected[index]?.length,
        ),
      ),
      expected,
      name,
    );
    ok(!errors.some(({ message }) => /cargo|\0/u.test(message)), name);
  }
}

/** A ledger whose expenses root is `root`, renamed by the option lines above. */
const spending = (root: string, ...options: string[]) =>
  `${options.map((option) => `option ${option}\n`).join("")}2026-01-01 open Assets:Bank
2026-01-01 open ${root}:Food
2026-12-12 * "Dinner"
  ${root}:Food  88 CNY
  Assets:Bank
`;
const expenses = (value: string) => `"name_expenses" "${value}"`;
const REFUSED_ROOT = "E7008 Invalid account type name: ";
const REFUSED_LEAF = "E7002 Invalid leaf account name: ";
/** The engine's warning, which the app does not list. */
const SET_AGAIN = 'main.bean:2 E7003 Option "name_expenses" is set more than once';

/** Name, the files, and each error's place with the start of its text. */
const REFUSED_OPTIONS: Array<[string, string | FileMap, string[]]> = [
  ...["支出", "비용", "نفقات", "הוצאות", "ǅx"].map(
    (root): (typeof REFUSED_OPTIONS)[number] => [
      root,
      spending(root, '"operating_currency" "CNY"', expenses(root)),
      [`main.bean:2 ${REFUSED_ROOT}'${root}' must start with a capital letter`],
    ],
  ),
  ...["Ausgaben", "Расходы", "Expenses"].map(
    (root): (typeof REFUSED_OPTIONS)[number] => [
      root,
      spending(root, expenses(root)),
      [],
    ],
  ),
  // The engine refuses these itself, and no value is reported twice.
  ...["ausgaben", "ค่าใช้จ่าย", "Exp_x", ""].map(
    (root): (typeof REFUSED_OPTIONS)[number] => [
      root,
      spending("Expenses", expenses(root)),
      [`main.bean:1 ${REFUSED_ROOT}'${root}' cannot begin an account name`],
    ],
  ),
  [
    "a refused name below a valid one",
    spending("支出", expenses("Ausgaben"), expenses("支出")),
    [SET_AGAIN, `main.bean:2 ${REFUSED_ROOT}'支出' must`],
  ],
  [
    "a valid name below a refused one",
    spending("Ausgaben", expenses("支出"), expenses("Ausgaben")),
    [SET_AGAIN, `main.bean:1 ${REFUSED_ROOT}'支出' must`],
  ],
  [
    "a name refused twice",
    spending("支出", expenses("支出"), expenses("支出")),
    [
      SET_AGAIN,
      ...[1, 2].map((line) => `main.bean:${line} ${REFUSED_ROOT}'支出' must`),
    ],
  ],
  [
    "leaf options",
    spending(
      "Expenses",
      '"account_current_earnings" "收益"',
      '"account_previous_earnings" "Earnings:本期"',
      '"account_previous_balances" "Opening"',
      '"account_current_conversions" "conversions"',
    ),
    [
      `main.bean:4 ${REFUSED_LEAF}'conversions'`,
      `main.bean:1 ${REFUSED_LEAF}each part of '收益' must`,
      `main.bean:2 ${REFUSED_LEAF}each part of 'Earnings:本期' must`,
    ],
  ],
  [
    "a leaf option nothing here reads",
    spending("Expenses", '"account_rounding" "差额"'),
    [],
  ],
  [
    "an included file, whose options count for no report",
    {
      "main.bean": `${spending("Expenses")}include "a.bean"\n`,
      "a.bean": `\noption ${expenses("支出")}\n`,
    },
    ['a.bean:2 E7009 Option "name_expenses" set in an included file is ignored'],
  ],
  [
    "a Fava plugin, which has the entries checked again",
    `plugin "fava.plugins.link_documents"\n${spending("支出", expenses("支出"))}`,
    [`main.bean:2 ${REFUSED_ROOT}'支出' must`],
  ],
];

/**
 * The engine reads a ledger by a root that starts with a letter without case
 * and the reports do not, so each such option is an error (w23-routine/565). A
 * ledger that has it already can still be written to; a write that brings it
 * in is refused, as with a value the engine refuses.
 */
async function verifyRefusedOptions(): Promise<void> {
  const errorsOf = async (ledger: string | FileMap) =>
    (
      await parseLedgerFiles(
        typeof ledger === "string" ? { "main.bean": ledger } : ledger,
        "main.bean",
      )
    ).errors;
  for (const [name, ledger, expected] of REFUSED_OPTIONS) {
    deepStrictEqual(
      (await errorsOf(ledger)).map(({ file, line, code, message }, index) =>
        `${file}:${line} ${code} ${message}`.slice(0, expected[index]?.length),
      ),
      expected,
      name,
    );
  }
  const added = async (before: string, after: string) =>
    newLedgerErrors(
      toBeancountErrorsPublic(await errorsOf(before)),
      toBeancountErrorsPublic(await errorsOf(after)),
    ).map(({ source }) => source?.lineno);
  const known = spending("支出", expenses("支出"));
  const more = '2026-12-13 * "Rent"\n  支出:Food  5 CNY\n  Assets:Bank\n';
  deepStrictEqual(await added(known, `; a note\n${known}${more}`), []);
  deepStrictEqual(await added(spending("Expenses"), known), [1]);
  for (const root of ["支出", "ausgaben"]) {
    const unused = `option ${expenses(root)}\n`;
    deepStrictEqual(await added("", unused), [1], root);
    deepStrictEqual(await added(unused, unused + unused), [2], root);
  }
}

const trade = (name: string, units: string, cash: string) =>
  `2026-12-18 * "${name}"\n  Assets:Broker  ${units}\n  Assets:Bank  ${cash} USD\n${cash.startsWith("-") ? "" : "  Income:Gains\n"}`;
const brokerWith = (method: string) =>
  [
    'include "b.bean"',
    `2026-01-01 open Assets:Broker ${method}`,
    '2026-01-01 open Assets:Bank\n  ref: "007"',
    "2026-01-01 open Income:Gains",
    "2026-12-19 price ACME 45.00 USD",
    "\n\n\n",
  ].join("\n");
/** The sale loads after the lot it takes, and is on an earlier line. */
const SOLD_ABOVE = {
  "main.bean":
    brokerWith('"FIFO"') + trade("buy 20", "5 ACME {20.00 USD}", "-100.00"),
  "b.bean":
    trade("buy 30", "5 ACME {30.00 USD}", "-150.00") +
    trade("sell", "-5 ACME {} @ 40.00 USD", "200.00"),
};
/** An average of more digits than a cost holds, sold from twice. */
const AVERAGED = {
  "main.bean":
    brokerWith('"AVERAGE"') + trade("buy 20", "8 ACME {20.00 USD}", "-160.00"),
  "b.bean":
    trade("buy 30", "6 ACME {30.00 USD}", "-180.00") +
    trade("sell", "-12 ACME {} @ 40.00 USD", "480.00") +
    trade("sell", "-1 ACME {} @ 40.00 USD", "40.00"),
};
/** Lots of one cost, the first of them labelled. */
const LABELLED = {
  "main.bean":
    brokerWith('"FIFO"') +
    trade("buy", '5 ACME {20.00 USD, "a"}', "-100.00") +
    trade("buy", "5 ACME {20.00 USD}", "-100.00"),
  "b.bean": trade("sell", "-7 ACME {} @ 40.00 USD", "280.00"),
};
const STATEMENT = "docs/Assets/Bank/2026-12-19.statement.pdf";
const OVERSOLD =
  '2026-12-20 * "over"\n  Assets:Broker  -50 ACME {} @ 40.00 USD\n  Assets:Bank\n';

/**
 * A ledger written out for BQL reads as it was booked, though the engine books
 * the copy again (w23-routine/541): the same rows in the same order, the same
 * lots, no error of the copy's, and never no rows without an error.
 */
async function verifyBookedAgain(): Promise<void> {
  const change = (files: FileMap, before: string, after = "") => ({
    ...files,
    "main.bean": before + files["main.bean"] + after,
  });
  for (const [name, files] of Object.entries({
    SOLD_ABOVE,
    AVERAGED,
    LABELLED,
  })) {
    const read = async (
      source: FileMap,
      query: string,
      repoPaths = Object.keys(files),
    ) => {
      const { errors, rows } = await queryLedgerFilesResult(
        source,
        "main.bean",
        query,
        { repoPaths },
      );
      deepStrictEqual(errors, [], `${name}: ${query}`);
      return rows;
    };
    const variants: Array<[FileMap, string[], number, string[]]> = [
      [change(files, 'plugin "fava.plugins.link_documents"\n'), [], 0, []],
      [change(files, 'option "documents" "docs"\n'), [STATEMENT], 1, []],
      [change(files, "", OVERSOLD), [], 1, ["E4002"]],
    ];
    const count = "SELECT count(*) FROM #entries";
    const [[entries]] = (await read(files, count)) as [[number]];
    for (const [source, documents, more, codes] of variants) {
      const repoPaths = [...Object.keys(files), ...documents];
      const { errors } = await parseLedgerFiles(source, "main.bean", {
        repoPaths,
      });
      deepStrictEqual(
        errors.map(({ code }) => code),
        codes,
        name,
      );
      deepStrictEqual(
        await read(source, count, repoPaths),
        [[entries + more]],
        name,
      );
      for (const query of [
        "SELECT account, sum(position) WHERE account ~ 'Broker' GROUP BY account",
        "SELECT * FROM #accounts",
        "SELECT account, booking, open.meta['ref'], getprice('ACME', 'USD') FROM #accounts",
      ]) {
        deepStrictEqual(
          await read(source, query, repoPaths),
          await read(files, query),
          `${name}: ${query}`,
        );
      }
    }
  }

  // The reports' order: by line within the day, whichever file an entry is in.
  const plugin = change(SOLD_ABOVE, 'plugin "fava.plugins.link_documents"\n');
  deepStrictEqual(
    (
      await queryLedgerFilesResult(
        plugin,
        "main.bean",
        "SELECT narration, cost_number WHERE account ~ 'Broker'",
      )
    ).rows.map((row) => row.map(String)),
    [
      ["buy 30", "30.00"],
      ["sell", "20.00"],
      ["buy 20", "20.00"],
    ],
  );
  const printed = await queryLedgerFilesResult(plugin, "main.bean", "PRINT");
  ok(printed.rows.some(([row]) => /Assets:Broker +"FIFO"\n/u.test(String(row))));

  // A copy that is refused all the same: the sale took the average of the whole
  // purchase, of which the plugin then leaves a third by that day.
  const { columns, errors } = await queryLedgerFilesResult(
    {
      "main.bean": `plugin "fava.plugins.amortize_over"
2026-01-01 open Assets:Broker "AVERAGE"
2026-01-01 open Assets:Bank
2026-02-01 * "spread"
  amortize_months: 3
  Assets:Broker  6 ACME {20.00 USD}
  Assets:Bank
2026-02-02 * "buy"
  Assets:Broker  4 ACME {30.00 USD}
  Assets:Bank
2026-02-03 * "sell"
  Assets:Broker  -2 ACME {}
  Assets:Bank
`,
    },
    "main.bean",
    "SELECT account",
  );
  deepStrictEqual(columns, []);
  deepStrictEqual(
    errors.map(({ file, line, message }) => [
      file,
      line,
      message.startsWith("BQL cannot read this ledger, "),
    ]),
    [["main.bean", 11, true]],
  );
}

/**
 * Right entries in whole amounts, whose price or cost per unit does not end:
 * units times it misses the total in the last digit.
 */
const WHOLE_TOTALS: Array<[string, string]> = [
  ["a total cost", "  Assets:Broker  7 ACME {{200 USD}}\n  Assets:Cash  -200 USD\n"],
  ["a total price", "  Assets:Broker  7 ACME @@ 200 USD\n  Assets:Cash  -200 USD\n"],
  ["a yen price", "  Assets:Broker  85.10 EUR @@ 14000 JPY\n  Assets:Cash  -14000 JPY\n"],
  ["a yen cost", "  Assets:Broker  11 ACME {{14000 JPY}}\n  Assets:Cash  -14000 JPY\n"],
  ["a compound cost", "  Assets:Broker  7 ACME {10 # 5 USD}\n  Assets:Cash  -75 USD\n"],
  ["a blank leg", "  Assets:Broker  7 ACME {{200 USD}}\n  Assets:Cash\n"],
  ["many units", "  Assets:Broker  7000000000 SHIB @@ 1 USD\n  Assets:Cash  -1 USD\n"],
];
const HANDLED_PLUGINS = [
  "forecast",
  "amortize_over",
  "link_documents",
  "tag_discovered_documents",
];

/**
 * A handled Fava plugin has the engine check a copy of the entries. An entry
 * weighs there what it weighed when it was booked (w23-routine/544): a right
 * one gets no balance error, and a write that adds it is not refused; one that
 * does not balance keeps its error, in the same words, on its line.
 */
async function verifyTotalsBesideAPlugin(): Promise<void> {
  const opens = ["Assets:Broker", "Assets:Cash", "Assets:Prepaid", "Income:G"]
    .map((account) => `2026-01-01 open ${account}\n`)
    .join("");
  const errorsOf = async (source: string) =>
    (await parseLedgerFiles({ "main.bean": source }, "main.bean")).errors;
  const placed = async (source: string) =>
    (await errorsOf(source)).map(({ line, message }) => `${line} ${message}`);

  // A lot sold whole, and one in two parts whose totals do not end.
  const sales =
    '2026-02-03 * "buy"\n  Assets:Broker  7 QQQ {{200 USD}}\n  Assets:Cash  -200 USD\n' +
    '2026-02-04 * "all"\n  Assets:Broker  -7 QQQ {} @ 40 USD\n  Assets:Cash  280 USD\n  Income:G  -80 USD\n' +
    '2026-02-03 * "buy"\n  Assets:Broker  46 VTI {{600 USD}}\n  Assets:Cash  -600 USD\n' +
    '2026-02-04 * "part"\n  Assets:Broker  -28 VTI {} @ 16 USD\n  Assets:Cash  448 USD\n  Income:G\n' +
    '2026-02-05 * "rest"\n  Assets:Broker  -18 VTI {} @ 16 USD\n  Assets:Cash  288 USD\n  Income:G\n';
  const right =
    WHOLE_TOTALS.map(
      ([name, postings]) => `2026-02-02 * "${name}"\n${postings}`,
    ).join("") + sales;
  // One whole dollar off.
  const wrong =
    '2026-02-06 * "off"\n  Assets:Broker  7 ACME {{200 USD}}\n  Assets:Cash  -199 USD\n' +
    '2026-02-06 * "off"\n  Assets:Broker  7 ACME @@ 200 USD\n  Assets:Cash  -201 USD\n';
  const line = `${opens}${right}`.split("\n").length + 1;
  const off = [
    `${line} Transaction does not balance: residual 1 USD`,
    `${line + 3} Transaction does not balance: residual -1 USD`,
  ];
  deepStrictEqual(await placed(`\n${opens}${right}${wrong}`), off);
  for (const name of HANDLED_PLUGINS) {
    const head = `plugin "fava.plugins.${name}"\n${opens}`;
    deepStrictEqual(await placed(head + right + wrong), off, name);
    const before = toBeancountErrorsPublic(await errorsOf(head));
    const after = toBeancountErrorsPublic(await errorsOf(head + right));
    deepStrictEqual(newLedgerErrors(before, after), [], name);
  }

  // Each copy of a template weighs as the template does.
  for (const [name, postings] of WHOLE_TOTALS) {
    const template = (body: string) =>
      `plugin "fava.plugins.forecast"\n${opens}2026-02-02 # "x [MONTHLY REPEAT 3 TIMES]"\n${body}`;
    deepStrictEqual(await placed(template(postings)), [], name);
    if (name === "a blank leg") continue;
    deepStrictEqual(
      await placed(template(`${postings}  Assets:Prepaid  1 GBP\n`)),
      Array(3).fill("6 Transaction does not balance: residual 1 GBP"),
      name,
    );
  }
  // A part of a purchase has its own weight, not the whole's.
  const spread = (from: string, to: string) =>
    `plugin "fava.plugins.amortize_over"\n${opens}2026-02-02 * "x"\n  amortize_months: 3\n  Assets:Broker  7 ACME ${from}\n  Assets:Prepaid  ${to}\n`;
  for (const from of ["{{200 USD}}", "@@ 200 USD"]) {
    for (const to of ["{{200 USD}}", "@@ 200 USD"]) {
      deepStrictEqual(await placed(spread(from, `-7 ACME ${to}`)), [], from);
    }
    // Fava spreads the first posting's commodity over both, so this is wrong.
    ok((await placed(spread(from, "-200 USD"))).length > 0, from);
  }
}

/**
 * Accounts the structured writers take in every entry but an `open`: a first
 * part of a caseless letter or another script's digit (w23-routine/581), and a
 * later part that starts with any non-ASCII character (w23-routine/583): a
 * small letter, an emoji, a superscript, a combining mark, a joiner. None is
 * under `Assets:Cash`, whose balance a pad from its own child leaves as it was.
 */
const WRITTEN_NOT_OPENED = [
  "Expenses:食物",
  "Assets:Bank:۱۲۳۴",
  "Assets:Bank:épargne",
  "Assets:Wallet:🍕",
  "Assets:Wallet:²x",
  "Assets:Bank:\u0301x",
  "Assets:Bank:\u200cx",
];

/**
 * The writers leave it to this check to refuse such an account where it is
 * not open: so it reports one exactly where it reports `Expenses:Food`, and
 * says nothing once it is open. A first part that starts with a small letter
 * or a symbol is an error even then, which is why the writers refuse it.
 */
async function verifyUnopenedAccounts(): Promise<void> {
  const cash = "2026-01-01 open Assets:Cash\n";
  const naming = (account: string) => [
    `2026-02-01 * "a"\n  ${account}  1 USD\n  Assets:Cash\n`,
    `2026-02-01 balance ${account} 0 USD\n`,
    `2026-02-01 note ${account} "a"\n`,
    `2026-02-01 close ${account}\n`,
    `2026-02-01 pad ${account} Assets:Cash\n2026-02-02 balance ${account} 1 USD\n`,
    `2026-02-01 pad Assets:Cash ${account}\n2026-02-02 balance Assets:Cash 1 USD\n`,
  ];
  const errorsOf = async (source: string) =>
    (await parseLedgerFiles({ "main.bean": source }, "main.bean")).errors.map(
      ({ line, message }) => `${line} ${message}`,
    );
  const plain = "Expenses:Food";
  for (const [index, entry] of naming(plain).entries()) {
    const unopened = await errorsOf(cash + entry);
    ok(unopened.length > 0, entry);
    for (const account of WRITTEN_NOT_OPENED) {
      const same = naming(account)[index]!;
      deepStrictEqual(
        await errorsOf(cash + same),
        unopened.map((error) => error.replaceAll(plain, account)),
        same,
      );
      deepStrictEqual(
        await errorsOf(`2026-01-01 open ${account}\n${cash}${same}`),
        [],
        same,
      );
    }
  }
  for (const account of ["Assets:épargne", "Assets:🍕", "Assets:²x"])
    ok((await errorsOf(`2026-01-01 open ${account}\n`)).length > 0, account);
}

/**
 * An account typed with a no-break or full-width space after it names another
 * account (w31-routine/667), and still does beside a Fava plugin, where the
 * errors and BQL read a copy of the entries: the errors, their lines and the
 * rows are those of the ledger without the plugin, and BQL names the accounts
 * the reports do. An account opened with such a space is no error.
 */
async function verifySpacesAfterAccounts(): Promise<void> {
  const typed = (account: string) => [
    `2026-02-01 * "a"\n  ${account}  -5.00 USD\n  Assets:Cash  5.00 USD\n`,
    `2026-02-01 * "a"\n  Assets:Cash  -5.00 USD\n  ${account}\n`,
    `2026-02-01 balance ${account} 0 USD\n`,
    `2026-02-01 close ${account}\n`,
  ];
  const read = async (plugin: string, source: string) => {
    const files = { "main.bean": `${plugin}\n${OPENS}\n${source}` };
    const { directives, errors } = await parseLedgerFiles(files, "main.bean");
    const { rows } = await queryLedgerFilesResult(
      files,
      "main.bean",
      "SELECT account, sum(number) GROUP BY account ORDER BY account",
    );
    const posted = directives.flatMap((entry) =>
      entry.type === "transaction"
        ? entry.postings.map(({ account }) => account)
        : [],
    );
    deepStrictEqual(
      rows.map(([account]) => account),
      [...new Set(posted)].sort(),
      `${plugin} ${source}`,
    );
    return { rows, errors: errors.map(({ line, message }) => [line, message]) };
  };
  for (const space of ["\u00a0", "\u2003", "\u3000"]) {
    const account = `Expenses:Food${space}`;
    for (const entry of typed(account)) {
      const opened = `2026-01-01 open ${account}\n${entry}`;
      const plain = await read("", entry);
      ok(plain.errors.length > 0, entry);
      deepStrictEqual((await read("", opened)).errors, [], opened);
      for (const name of HANDLED_PLUGIN_NAMES) {
        const plugin = `plugin "${name}"`;
        deepStrictEqual(await read(plugin, entry), plain, plugin + entry);
        deepStrictEqual((await read(plugin, opened)).errors, [], plugin);
      }
    }
  }
}

/**
 * Prices below zero (w31-routine/666), each with the posting's price and
 * weight as stock Beancount 3.2.3 reads them.
 */
const NEGATIVE_PRICES: Array<[string, string, string, string]> = [
  ["  Assets:Cash  10 EUR @ -1.10 USD\n", "  Assets:Cash  11.00 USD\n", "1.1 USD", "11 USD"],
  ["  Assets:Cash  10 EUR @@ -11.00 USD\n", "  Assets:Cash  11.00 USD\n", "1.1 USD", "11 USD"],
  ["  Assets:Cash  10 EUR @ (1-2.1) USD\n", "  Assets:Cash  11.00 USD\n", "1.1 USD", "11 USD"],
  ["  Assets:Stock  2 ACME {5 USD} @ -5 USD\n", "  Assets:Cash  -10.00 USD\n", "5 USD", "10 USD"],
  ["  Assets:Cash  10 EUR @ -1.10 USD\n", "  Equity:Opening\n", "1.1 USD", "11 USD"],
];

/**
 * A price below zero is one error, on its line, and the queries still answer,
 * with the balances the reports show: the engine answers none over a source
 * that states one.
 */
async function verifyNegativePrices(): Promise<void> {
  for (const plugin of ["", 'plugin "fava.plugins.link_documents"\n']) {
    for (const [leg, other, price, weight] of NEGATIVE_PRICES) {
      const files = {
        "main.bean": `${plugin}${PADDED}2026-12-21 * "sign typo"\n${leg}${other}`,
      };
      const line = files["main.bean"].split(leg)[0]!.split("\n").length;
      const { directives, errors } = await parseLedgerFiles(files, "main.bean");
      deepStrictEqual(
        errors.map((error) => [error.code, error.line]),
        [["P0012", line]],
        leg,
      );
      const ask = async (query: string) => {
        const answer = await queryLedgerFilesResult(files, "main.bean", query);
        deepStrictEqual(answer.errors, [], `${leg}: ${query}`);
        return answer.rows;
      };
      const sums = await ask(
        "SELECT account, sum(number), currency GROUP BY account, currency",
      );
      const entries = stockKeptEntries(directives);
      deepStrictEqual(
        sums
          .map(([account, sum, currency]) =>
            [account, Number(sum), currency].join(" "),
          )
          .sort(),
        ["Assets", "Equity"]
          .flatMap((root) =>
            accountHierarchy(
              entries,
              root,
              "units",
              buildPriceMap(entries),
            ).children.flatMap(({ account, balance }) =>
              Object.entries(balance).map(
                ([currency, sum]) => `${account} ${Number(sum)} ${currency}`,
              ),
            ),
          )
          .sort(),
        `${leg}: BQL sums what the reports do`,
      );
      const amount = (cell: unknown) => {
        const { number, currency } = cell as Record<string, string>;
        return `${Number(number)} ${currency}`;
      };
      deepStrictEqual(
        (
          await ask("SELECT price, weight WHERE narration = 'sign typo'")
        )[0]!.map(amount),
        [price, weight],
        leg,
      );
      // `#accounts` reads a copy of its own.
      deepStrictEqual((await ask("SELECT account FROM #accounts")).length, 4);
    }
  }
}

/**
 * What this service adds to the engine on purpose: Beancount's order for one
 * day's entries, documents of the repository, account open dates in BQL, one
 * set of files for every read, strings read whole, pads that leave out a
 * transaction the engine could not book, a day's trades in two files booked by
 * line where the engine refuses one, an account active again from an open
 * after its close, errors on the line that causes them, BQL over a ledger
 * written out as it was booked, no balance error of a copy's own, queries that
 * answer beside a price below zero, and accounts named as they are written.
 */
export async function verifyKeptBehaviour(): Promise<void> {
  // One day reads by line, whichever file an entry is in.
  const sameDay = {
    "main.bean": `${OPENS}\ninclude "a.bean"\n\n\n${spend("main, line 6", 1)}`,
    "a.bean": spend("a, line 1", 2),
  };
  deepStrictEqual(
    (await parseLedgerFiles(sameDay, "main.bean")).directives.flatMap((d) =>
      d.type === "transaction" ? [d.narration] : [],
    ),
    ["a, line 1", "main, line 6"],
  );

  // A pattern's `*` stays in its folder for the parse, the count and BQL.
  const nested = {
    "main.bean": `${OPENS}\ninclude "2026/*.bean"\n`,
    "2026/a.bean": spend("top", 1),
    "2026/drafts/b.bean": spend("draft", 5),
  };
  deepStrictEqual(
    [
      (await parseLedgerFiles(nested, "main.bean")).directiveCount,
      await countLedgerDirectives(nested, "main.bean"),
      (await queryLedgerFilesResult(nested, "main.bean", "SELECT narration"))
        .rows.length,
    ],
    [3, 3, 2],
  );

  // A document is looked up from the file that names it, and a folder of
  // `option "documents"` is listed, for the reports and BQL alike.
  const documents = {
    "main.bean": `option "documents" "docs"\n${OPENS}\ninclude "b/notes.bean"\n`,
    "b/notes.bean":
      '2026-01-02 document Assets:Cash "here.pdf"\n2026-01-03 document Assets:Cash "gone.pdf"\n',
  };
  const repoPaths = [
    "main.bean",
    "b/notes.bean",
    "b/here.pdf",
    "docs/Assets/Cash/2026-01-04.statement.pdf",
  ];
  const parsed = await parseLedgerFiles(documents, "main.bean", { repoPaths });
  deepStrictEqual(
    parsed.errors.map(({ file, line, message }) => [
      file,
      line,
      message.includes("gone.pdf"),
    ]),
    [["b/notes.bean", 2, true]],
  );
  deepStrictEqual(
    (
      await queryLedgerFilesResult(
        documents,
        "main.bean",
        "SELECT date, filename FROM #documents",
        { repoPaths },
      )
    ).rows.map(([date]) => date),
    ["2026-01-02", "2026-01-03", "2026-01-04"],
  );

  // An account's open date is a date.
  deepStrictEqual(
    (
      await queryLedgerFilesResult(
        sameDay,
        "main.bean",
        "SELECT account, open FROM #accounts ORDER BY account",
      )
    ).rows,
    [
      ["Assets:Cash", "2026-01-01"],
      ["Expenses:Food", "2026-01-01"],
    ],
  );

  // A custom entry's strings lose their escapes, as every other string does.
  const custom = (
    await parseLedgerFiles(
      { "main.bean": String.raw`2026-01-01 custom "x" "say \"hi\""` },
      "main.bean",
    )
  ).directives[0];
  deepStrictEqual(custom?.type === "custom" && custom.values, [
    { type: "string", value: 'say "hi"' },
  ]);

  // A query answers on the entries that read, beside one that does not.
  deepStrictEqual(
    (
      await queryLedgerFilesResult(
        { "main.bean": `${OPENS}\n${spend("ok", 1)}\n2026-01-03 * "bad\n` },
        "main.bean",
        "SELECT narration",
      )
    ).rows.length,
    2,
  );
  // A price feed that is down is named as one, not as a missing file.
  const down = (
    await parseLedgerFiles(
      { "main.bean": 'include "https://beancount.io/prices/BTC-USD"\n' },
      "main.bean",
    )
  ).errors;
  deepStrictEqual(
    down.map(({ message, line }) => [message.split(";")[0], line]),
    [
      [
        'include "https://beancount.io/prices/BTC-USD": managed price source is unavailable',
        1,
      ],
    ],
  );
  await verifyPadsBesideARefusal();
  await verifyRefusedAreListed();
  await verifySameDayTrades();
  await verifyReopenedAccounts();
  await verifyErrorPlaces();
  await verifyRefusedOptions();
  await verifyBookedAgain();
  await verifyTotalsBesideAPlugin();
  await verifyUnopenedAccounts();
  await verifyNegativePrices();
  await verifySpacesAfterAccounts();
  console.log("✓ the behaviour this service adds to the engine holds");
}
