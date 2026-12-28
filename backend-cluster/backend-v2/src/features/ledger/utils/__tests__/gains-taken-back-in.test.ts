import { DirectiveType } from "@/foundation/fava";
import type { JournalTransactionPublic } from "@/foundation/fava";
import { composeGains } from "../gains";
import { UnpricedSales } from "../unpriced-sales";

/**
 * w1/763. A reduction without a price was left out without a word wherever
 * the same commodity came back in: a split and a transfer do that, and so do
 * a lot sold and bought back, a split with cash for half a share, and a
 * transfer that sells a part on the way. `QUIET`, `NAMED` and `PARTLY` hold
 * the same entries as the CLI's `test_report_capital_gains_taken_back_in.py`,
 * each as the postings that give lots up and the rest of the entry. `bea` says
 * in words how the units left, so the kind it reads there is held to here too.
 */
type Entry = [name: string, given: string[], rest: string[]];
type NamedEntry = [name: string, kind: string, given: string[], rest: string[]];

const DAY = "2025-06-02";
const ROOTS = ["Assets", "Liabilities", "Equity", "Income", "Expenses"];
const POSTING =
  /^(\S+) (\S+) (\w+)(?: \{(\S+) (\w+)(?:, (\S+))?\})?(?: @ (\S+) (\w+))?$/;

/** A posting as the ledger's journal answers it: a cost without a date is dated `day`. */
function posting(line: string, day: string) {
  const [, account, number, currency, cost, costIn, date, price, priceIn] =
    POSTING.exec(line)!;
  return {
    account: account!,
    units: { number: number!, currency: currency! },
    cost: cost
      ? { number: cost, currency: costIn!, date: date ?? day, label: null }
      : null,
    price: price ? { number: price, currency: priceIn! } : null,
  };
}

function transaction(
  hash: string,
  day: string,
  lines: string[],
): JournalTransactionPublic {
  return {
    date: day,
    entry_hash: hash,
    directive_type: DirectiveType.Transaction,
    flag: "*",
    postings: lines.map((line) => posting(line, day)),
  };
}

/** The day the lot of a posting was bought, which one in a `NONE` account may leave out. */
const boughtOn = (line: string) =>
  /\d{4}-\d\d-\d\d/.exec(line)?.[0] ?? "2024-01-02";

/** The purchase, or the short sale, of the lot that a posting gives up. */
function bought(line: string, index: number): JournalTransactionPublic {
  const { account, units, cost } = posting(line, DAY);
  const number = units.number.startsWith("-")
    ? units.number.slice(1)
    : `-${units.number}`;
  return transaction(`bought-${index}`, boughtOn(line), [
    `${account} ${number} ${units.currency} {${cost!.number} ${cost!.currency}}`,
  ]);
}

/** The report of one entry, newest first as the journal answers. */
function report(
  given: string[],
  rest: string[],
  params: Partial<Parameters<typeof composeGains>[0]> = {},
  later: JournalTransactionPublic[] = [],
) {
  return composeGains({
    transactions: [
      ...later,
      transaction("it", DAY, [...given, ...rest]),
      ...given.map(bought).reverse(),
    ],
    window: null,
    inScope: () => true,
    roots: ROOTS,
    start: null,
    end: null,
    ...params,
  });
}

/** What the report says of the postings that give a lot up without a price. */
const named = (given: string[]) =>
  given
    .map((line) => ({ ...posting(line, DAY), acquired: boughtOn(line) }))
    .filter((leg) => leg.price === null)
    .map(({ account, units, cost, acquired }) => ({
      date: DAY,
      entry_hash: "it",
      account,
      commodity: units.currency,
      acquired,
      label: null,
      quantity: {
        number: String(Math.abs(Number(units.number))),
        currency: units.currency,
      },
      cost: { number: String(Number(cost!.number)), currency: cost!.currency },
    }));

/** How the first posting's units left, when it has no price. */
const kindOf = (given: string[], rest: string[]) => {
  const entry = transaction("it", DAY, [...given, ...rest]);
  const first = entry.postings.find((leg) => leg.price === null)!;
  return new UnpricedSales(entry, ROOTS).kind(first);
};

const TEN = "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}";
const HARVEST = [
  "Assets:Broker 10 VTI {150.00 USD}",
  "Income:Gains -500.00 USD",
];

/** The basis is carried along, whatever else the entry books. */
const QUIET: Entry[] = [
  [
    "split",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    ["Assets:Broker 20 VTI {50.00 USD, 2024-01-02}"],
  ],
  [
    "split, dated anew",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    ["Assets:Broker 20 VTI {50.00 USD}"],
  ],
  [
    "reverse split",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    ["Assets:Broker 1 VTI {1000.00 USD, 2024-01-02}"],
  ],
  [
    "split at a rounded cost, on income",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 30 VTI {33.33 USD, 2024-01-02}",
      "Income:Rounding 0.10 USD",
    ],
  ],
  [
    "split at a rounded cost, on equity",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 30 VTI {33.34 USD, 2024-01-02}",
      "Equity:Rounding -0.20 USD",
    ],
  ],
  [
    "split into rounded units",
    ["Assets:Broker -10.123 VTI {45.12 USD, 2024-01-02}"],
    [
      "Assets:Broker 15.184 VTI {30.0800 USD, 2024-01-02}",
      "Income:Rounding 0.01504 USD",
    ],
  ],
  [
    "split and a dividend paid out",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 20 VTI {50.00 USD, 2024-01-02}",
      "Assets:Bank 15.00 USD",
      "Income:Dividends -15.00 USD",
    ],
  ],
  [
    "split at a rounded cost and a dividend paid out",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 30 VTI {33.33 USD, 2024-01-02}",
      "Assets:Bank 15.00 USD",
      "Income:Dividends -14.90 USD",
    ],
  ],
  [
    "split and a dividend reinvested",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 20 VTI {50.00 USD, 2024-01-02}",
      "Assets:Broker 0.3 VTI {50.00 USD}",
      "Income:Dividends -15.00 USD",
    ],
  ],
  [
    "transfer",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    ["Assets:Other 10 VTI {100.00 USD, 2024-01-02}"],
  ],
  [
    "transfer, dated anew",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    ["Assets:Other 10 VTI {100.00 USD}"],
  ],
  [
    "transfer with a cash fee",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Other 10 VTI {100.00 USD, 2024-01-02}",
      "Expenses:Fees 5.00 USD",
      "Assets:Bank -5.00 USD",
    ],
  ],
  [
    "transfer with a fee in shares",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Other 9.9 VTI {100.00 USD, 2024-01-02}",
      "Expenses:Fees 10.00 USD",
    ],
  ],
  [
    "transfer and a dividend reinvested",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Other 10 VTI {100.00 USD, 2024-01-02}",
      "Assets:Other 0.1 VTI {150.00 USD}",
      "Income:Dividends -15.00 USD",
    ],
  ],
  [
    "transfer and a dividend, tax withheld",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Other 10 VTI {100.00 USD, 2024-01-02}",
      "Assets:Bank 8.50 USD",
      "Expenses:Taxes 1.50 USD",
      "Income:Dividends -10.00 USD",
    ],
  ],
  [
    "transfer of two lots",
    [
      "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}",
      "Assets:Broker -10 VTI {120.00 USD, 2024-02-02}",
    ],
    [
      "Assets:Other 10 VTI {120.00 USD, 2024-02-02}",
      "Assets:Other 10 VTI {100.00 USD, 2024-01-02}",
    ],
  ],
  [
    "transfer of a short",
    ["Assets:Short 5 VTI {100.00 USD, 2024-01-02}"],
    ["Assets:Short2 -5 VTI {100.00 USD, 2024-01-02}"],
  ],
  [
    "split of a short",
    ["Assets:Short 5 VTI {100.00 USD, 2024-01-02}"],
    ["Assets:Short -10 VTI {50.00 USD, 2024-01-02}"],
  ],
  [
    "two lots at their average",
    [
      "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}",
      "Assets:Broker -10 VTI {120.00 USD, 2024-02-02}",
    ],
    ["Assets:Broker 20 VTI {110.00 USD, 2024-01-02}"],
  ],
  [
    "return of capital",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    ["Assets:Broker 10 VTI {95.00 USD, 2024-01-02}", "Assets:Bank 50.00 USD"],
  ],
  [
    "return of capital, dated anew",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    ["Assets:Broker 10 VTI {95.00 USD}", "Assets:Bank 50.00 USD"],
  ],
  [
    "return of capital up to the cost",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    ["Assets:Broker 10 VTI {0.00 USD, 2024-01-02}", "Assets:Bank 1000.00 USD"],
  ],
  [
    "return of capital and a dividend",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTI {95.00 USD, 2024-01-02}",
      "Assets:Bank 70.00 USD",
      "Income:Dividends -20.00 USD",
    ],
  ],
  [
    "return of capital less a fee",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTI {95.00 USD, 2024-01-02}",
      "Assets:Bank 45.00 USD",
      "Expenses:Fees 5.00 USD",
    ],
  ],
  [
    "return of capital and a dividend, no dates",
    ["Assets:Fund -10 VTI {100.00 USD}"],
    [
      "Assets:Fund 10 VTI {95.00 USD}",
      "Assets:Bank 60.00 USD",
      "Income:Dividends -10.00 USD",
    ],
  ],
  [
    "spin-off",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTI {90.00 USD, 2024-01-02}",
      "Assets:Broker 2 SPN {50.00 USD, 2024-01-02}",
    ],
  ],
  [
    "spin-off with a cash fee",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTI {90.00 USD, 2024-01-02}",
      "Assets:Broker 2 SPN {50.00 USD, 2024-01-02}",
      "Expenses:Fees 5.00 USD",
      "Assets:Bank -5.00 USD",
    ],
  ],
  [
    "merger",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    ["Assets:Broker 5 VTX {200.00 USD, 2024-01-02}"],
  ],
  [
    "restated against equity",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTI {150.00 USD, 2024-01-02}",
      "Equity:Opening -500.00 USD",
    ],
  ],
  [
    "carried into another cost currency",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Other 10 VTI {90.00 EUR}",
      "Equity:Conversions 1000.00 USD",
      "Equity:Conversions -900.00 EUR",
    ],
  ],
  [
    "carried into another cost currency, with a cash fee",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Other 10 VTI {90.00 EUR}",
      "Equity:Conversions 1000.00 USD",
      "Equity:Conversions -900.00 EUR",
      "Expenses:Fees 5.00 USD",
      "Assets:Bank -5.00 USD",
    ],
  ],
  [
    "split of a small position, dated anew, with a cash fee",
    ["Assets:Broker -10 VTI {1.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 20 VTI {0.50 USD}",
      "Expenses:Fees 4.95 USD",
      "Assets:Bank -4.95 USD",
    ],
  ],
  [
    "split at a cost rounded to a whole number",
    ["Assets:Broker -10 VTI {100 USD, 2024-01-02}"],
    ["Assets:Broker 30 VTI {33 USD, 2024-01-02}", "Income:Rounding 10 USD"],
  ],
  [
    "reverse split of two lots into one and a large dividend",
    [
      "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}",
      "Assets:Broker -10 VTI {120.00 USD, 2024-02-02}",
    ],
    [
      "Assets:Broker 16 VTI {137.50 USD, 2024-01-02}",
      "Assets:Bank 300.00 USD",
      "Income:Dividends -300.00 USD",
    ],
  ],
  [
    "brought back at its cost, which is also its price, and a dividend",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTI {100.00 USD, 2024-01-02} @ 100.00 USD",
      "Assets:Bank 15.00 USD",
      "Income:Dividends -15.00 USD",
    ],
  ],
  [
    "return of capital and a dividend reinvested in another fund",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTI {95.00 USD, 2024-01-02}",
      "Assets:Broker 0.2 BND {75.00 USD}",
      "Assets:Bank 50.00 USD",
      "Income:Dividends -15.00 USD",
    ],
  ],
  [
    "spin-off at a rounded cost",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTI {90.00 USD, 2024-01-02}",
      "Assets:Broker 3 SPN {33.33 USD, 2024-01-02}",
      "Income:Rounding 0.01 USD",
    ],
  ],
  [
    "two lots at their average and a dividend",
    [
      "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}",
      "Assets:Broker -10 VTI {120.00 USD, 2024-02-02}",
    ],
    [
      "Assets:Broker 20 VTI {110.00 USD, 2024-01-02}",
      "Assets:Bank 9.00 USD",
      "Income:Dividends -9.00 USD",
    ],
  ],
  [
    "return of capital on two lots and a dividend",
    [
      "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}",
      "Assets:Broker -10 VTI {1.00 USD, 2024-02-02}",
    ],
    [
      "Assets:Broker 10 VTI {90.00 USD, 2024-01-02}",
      "Assets:Broker 10 VTI {0.90 USD, 2024-02-02}",
      "Assets:Bank 121.00 USD",
      "Income:Dividends -20.00 USD",
    ],
  ],
  [
    "return of capital on two lots, one dated anew, and a dividend",
    [
      "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}",
      "Assets:Broker -10 VTI {120.00 USD, 2024-02-02}",
    ],
    [
      "Assets:Broker 10 VTI {95.00 USD, 2024-01-02}",
      "Assets:Broker 10 VTI {114.00 USD}",
      "Assets:Bank 130.00 USD",
      "Income:Dividends -20.00 USD",
    ],
  ],
  [
    "spin-off from two lots and a dividend reinvested",
    [
      "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}",
      "Assets:Broker -10 VTI {120.00 USD, 2024-02-02}",
    ],
    [
      "Assets:Broker 10 VTI {90.00 USD, 2024-01-02}",
      "Assets:Broker 10 VTI {108.00 USD, 2024-02-02}",
      "Assets:Broker 2 SPN {110.00 USD, 2024-01-02}",
      "Assets:Broker 0.1 VTI {150.00 USD}",
      "Income:Dividends -15.00 USD",
    ],
  ],
  [
    "ticker change and a dividend reinvested under the old one",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTX {100.00 USD, 2024-01-02}",
      "Assets:Broker 0.1 VTI {150.00 USD}",
      "Income:Dividends -15.00 USD",
    ],
  ],
  [
    "reverse split, dated anew, beside a priced sale",
    [
      "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}",
      "Assets:Broker -5 VTI {100.00 USD, 2024-01-02} @ 300.00 USD",
    ],
    [
      "Assets:Broker 5 VTI {200.00 USD}",
      "Assets:Bank 1500.00 USD",
      "Income:Gains -1000.00 USD",
    ],
  ],
  [
    "reverse split, dated anew, beside a priced sale at a loss",
    [
      "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}",
      "Assets:Broker -10 VTI {100.00 USD, 2024-01-02} @ 20.00 USD",
    ],
    [
      "Assets:Broker 5 VTI {200.00 USD}",
      "Assets:Bank 200.00 USD",
      "Expenses:Losses 800.00 USD",
    ],
  ],
  [
    "transfer with a fee in shares beside a priced sale at a rounded gain",
    [
      "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}",
      "Assets:Broker -3 VTI {100.00 USD, 2024-01-02} @ 110.333 USD",
    ],
    [
      "Assets:Other 9.9 VTI {100.00 USD, 2024-01-02}",
      "Expenses:Fees 10.00 USD",
      "Assets:Bank 331.00 USD",
      "Income:Gains -31.00 USD",
    ],
  ],
  [
    "a part written off against equity beside a priced sale at a rounded loss",
    [
      "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}",
      "Assets:Broker -3 VTI {100.00 USD, 2024-01-02} @ 90.334 USD",
    ],
    [
      "Assets:Broker 9.5 VTI {95.00 USD, 2024-01-02}",
      "Equity:Opening 97.50 USD",
      "Assets:Bank 271.00 USD",
      "Expenses:Losses 29.00 USD",
    ],
  ],
  [
    "transfer beside a priced sale",
    [
      "Assets:Broker -4 VTI {100.00 USD, 2024-01-02}",
      "Assets:Broker -6 VTI {100.00 USD, 2024-01-02} @ 150.00 USD",
    ],
    [
      "Assets:Other 4 VTI {100.00 USD, 2024-01-02}",
      "Assets:Bank 900.00 USD",
      "Income:Gains -300.00 USD",
    ],
  ],
];

/** A gain or a loss on the lots is booked. */
const NAMED: NamedEntry[] = [
  [
    "bought back at a gain",
    "bought_back",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    ["Assets:Broker 10 VTI {150.00 USD}", "Income:Gains -500.00 USD"],
  ],
  [
    "bought back at a gain, the lot's date kept",
    "bought_back",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTI {150.00 USD, 2024-01-02}",
      "Income:Gains -500.00 USD",
    ],
  ],
  [
    "bought back at a gain, no dates",
    "bought_back",
    ["Assets:Fund -10 VTI {100.00 USD}"],
    ["Assets:Fund 10 VTI {150.00 USD}", "Income:Gains -500.00 USD"],
  ],
  [
    "bought back at a loss",
    "bought_back",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    ["Assets:Broker 10 VTI {80.00 USD}", "Income:Gains 200.00 USD"],
  ],
  [
    "bought back at a loss, on an expense",
    "bought_back",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    ["Assets:Broker 10 VTI {80.00 USD}", "Expenses:Losses 200.00 USD"],
  ],
  [
    "bought back in another account",
    "bought_back",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    ["Assets:Other 10 VTI {150.00 USD}", "Income:Gains -500.00 USD"],
  ],
  [
    "bought back in another account at a loss",
    "bought_back",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    ["Assets:Other 10 VTI {80.00 USD}", "Expenses:Losses 200.00 USD"],
  ],
  [
    "bought back at another price than sold",
    "bought_back",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTI {150.00 USD}",
      "Assets:Bank -10.00 USD",
      "Income:Gains -490.00 USD",
    ],
  ],
  [
    "bought back with a fee",
    "bought_back",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTI {150.00 USD}",
      "Expenses:Fees 5.00 USD",
      "Assets:Bank -5.00 USD",
      "Income:Gains -500.00 USD",
    ],
  ],
  [
    "bought back, prices on both sides of the cost",
    "bought_back",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTI {99.00 USD}",
      "Assets:Bank 30.00 USD",
      "Income:Gains -20.00 USD",
    ],
  ],
  [
    "bought back at a higher price than sold, the lot's date kept",
    "bought_back",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTI {150.00 USD, 2024-01-02}",
      "Assets:Bank -100.00 USD",
      "Income:Gains -400.00 USD",
    ],
  ],
  [
    "bought back at a lower price than sold at a loss, the lot's date kept",
    "bought_back",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTI {80.00 USD, 2024-01-02}",
      "Assets:Bank 10.00 USD",
      "Expenses:Losses 190.00 USD",
    ],
  ],
  [
    "sold at a loss and bought back above the cost, the lot's date kept",
    "bought_back",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTI {101.00 USD, 2024-01-02}",
      "Assets:Bank -30.00 USD",
      "Income:Gains 20.00 USD",
    ],
  ],
  [
    "bought back for a little more",
    "bought_back",
    ["Assets:Broker -10.00 VTI {100.00 USD, 2024-01-02}"],
    ["Assets:Broker 10.00 VTI {100.05 USD}", "Income:Gains -0.50 USD"],
  ],
  [
    "two funds, one at a gain and one at a loss",
    "bought_back",
    [
      "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}",
      "Assets:Broker -10 BND {95.00 USD, 2024-01-02}",
    ],
    [
      "Assets:Broker 10 VTI {150.00 USD}",
      "Assets:Broker 10 BND {50.00 USD}",
      "Income:Gains -50.00 USD",
    ],
  ],
  [
    "fewer bought back",
    "bought_back",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 8 VTI {150.00 USD}",
      "Assets:Bank 300.00 USD",
      "Income:Gains -500.00 USD",
    ],
  ],
  [
    "fewer bought back at the whole cost",
    "bought_back",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 8 VTI {125.00 USD}",
      "Assets:Bank 250.00 USD",
      "Income:Gains -250.00 USD",
    ],
  ],
  [
    "a loss beside a larger dividend",
    "bought_back",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTI {98.00 USD, 2024-01-02}",
      "Assets:Bank 50.00 USD",
      "Income:Dividends -50.00 USD",
      "Income:Gains 20.00 USD",
    ],
  ],
  [
    "given up in two postings",
    "bought_back",
    [
      "Assets:Broker -4 VTI {100.00 USD, 2024-01-02}",
      "Assets:Broker -6 VTI {100.00 USD, 2024-01-02}",
    ],
    ["Assets:Broker 10 VTI {150.00 USD}", "Income:Gains -500.00 USD"],
  ],
  [
    "two lots bought back as one",
    "bought_back",
    [
      "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}",
      "Assets:Broker -10 VTI {120.00 USD, 2024-02-02}",
    ],
    ["Assets:Broker 20 VTI {150.00 USD}", "Income:Gains -800.00 USD"],
  ],
  [
    "half of it priced",
    "bought_back",
    [
      "Assets:Broker -5 VTI {100.00 USD, 2024-01-02} @ 150.00 USD",
      "Assets:Broker -5 VTI {100.00 USD, 2024-01-02}",
    ],
    ["Assets:Broker 10 VTI {150.00 USD}", "Income:Gains -500.00 USD"],
  ],
  [
    "a short covered and opened again",
    "bought_back",
    ["Assets:Short 5 VTI {100.00 USD, 2024-01-02}"],
    ["Assets:Short -5 VTI {80.00 USD}", "Income:Gains -100.00 USD"],
  ],
  [
    "a short covered and opened again at a loss",
    "bought_back",
    ["Assets:Short 5 VTI {100.00 USD, 2024-01-02}"],
    ["Assets:Short -5 VTI {130.00 USD}", "Expenses:Losses 150.00 USD"],
  ],
  [
    "split with cash for half a share",
    "in_part",
    ["Assets:Broker -15 VTI {90.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 22 VTI {60.00 USD, 2024-01-02}",
      "Assets:Bank 35.00 USD",
      "Income:Gains -5.00 USD",
    ],
  ],
  [
    "split with cash for half a share, dated anew",
    "in_part",
    ["Assets:Broker -15 VTI {90.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 22 VTI {60.00 USD}",
      "Assets:Bank 35.00 USD",
      "Income:Gains -5.00 USD",
    ],
  ],
  [
    "split with cash for half a share at a loss",
    "in_part",
    ["Assets:Broker -15 VTI {90.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 22 VTI {60.00 USD, 2024-01-02}",
      "Assets:Bank 25.00 USD",
      "Expenses:Losses 5.00 USD",
    ],
  ],
  [
    "large split with cash for half a share",
    "in_part",
    ["Assets:Broker -1001 VTI {15.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 1501 VTI {10.00 USD, 2024-01-02}",
      "Assets:Bank 6.00 USD",
      "Income:Gains -1.00 USD",
    ],
  ],
  [
    "large split with cash for half a share, beside a purchase",
    "in_part",
    ["Assets:Broker -1001 VTI {15.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 1501 VTI {10.00 USD, 2024-01-02}",
      "Assets:Broker 5 VTI {12.00 USD}",
      "Assets:Bank -54.00 USD",
      "Income:Gains -1.00 USD",
    ],
  ],
  [
    "stock dividend with cash for half a share, dated anew",
    "in_part",
    ["Assets:Broker -250 VTI {168.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 262 VTI {160.00 USD}",
      "Assets:Bank 120.00 USD",
      "Income:Gains -40.00 USD",
    ],
  ],
  [
    "stock dividend with cash for its only fraction at a loss",
    "in_part",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTI {95.24 USD, 2024-01-02}",
      "Assets:Bank 40.00 USD",
      "Income:Gains 7.60 USD",
    ],
  ],
  [
    "split of a fund with some units sold",
    "in_part",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 19.5 VTI {50.00 USD, 2024-01-02}",
      "Assets:Bank 40.00 USD",
      "Income:Gains -15.00 USD",
    ],
  ],
  [
    "reverse split with cash for half a share",
    "in_part",
    ["Assets:Broker -100 VTI {10.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 12 VTI {80.00 USD, 2024-01-02}",
      "Assets:Bank 45.00 USD",
      "Income:Gains -5.00 USD",
    ],
  ],
  [
    "one of ten sold in a transfer",
    "in_part",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Other 9 VTI {100.00 USD, 2024-01-02}",
      "Assets:Bank 150.00 USD",
      "Income:Gains -50.00 USD",
    ],
  ],
  [
    "one of ten sold in a transfer, dated anew",
    "in_part",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Other 9 VTI {100.00 USD}",
      "Assets:Bank 150.00 USD",
      "Income:Gains -50.00 USD",
    ],
  ],
  [
    "a transfer fee in shares at their value",
    "in_part",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Other 9.9 VTI {100.00 USD, 2024-01-02}",
      "Expenses:Fees 15.00 USD",
      "Income:Gains -5.00 USD",
    ],
  ],
  [
    "spin-off with cash for a fraction",
    "in_part",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTI {90.00 USD, 2024-01-02}",
      "Assets:Broker 2 SPN {45.00 USD, 2024-01-02}",
      "Assets:Bank 12.00 USD",
      "Income:Gains -2.00 USD",
    ],
  ],
  [
    "distribution above the cost",
    "distribution",
    ["Assets:Broker -10 VTI {3.00 USD, 2024-01-02}"],
    [
      "Assets:Broker 10 VTI {0.00 USD, 2024-01-02}",
      "Assets:Bank 50.00 USD",
      "Income:Gains -20.00 USD",
    ],
  ],
  [
    "bought back in another currency",
    "sold",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Other 10 VTI {130.00 EUR}",
      "Equity:Conversions 1500.00 USD",
      "Equity:Conversions -1300.00 EUR",
      "Income:Gains -500.00 USD",
    ],
  ],
  [
    "bought back in another currency, the gain in it",
    "sold",
    ["Assets:Broker -10 VTI {100.00 USD, 2024-01-02}"],
    [
      "Assets:Other 10 VTI {130.00 EUR}",
      "Equity:Conversions 1000.00 USD",
      "Equity:Conversions -900.00 EUR",
      "Income:Gains -400.00 EUR",
    ],
  ],
];

/** One lot, the first given up here, books a gain beside another that carries its basis along. */
const PARTLY: NamedEntry[] = [
  [
    "one lot sold, the other moved",
    "sold",
    [
      "Assets:Broker -10 VTI {120.00 USD, 2024-02-02}",
      "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}",
    ],
    [
      "Assets:Other 10 VTI {100.00 USD, 2024-01-02}",
      "Assets:Bank 1300.00 USD",
      "Income:Gains -100.00 USD",
    ],
  ],
  [
    "one lot sold at a loss, the other moved",
    "sold",
    [
      "Assets:Broker -10 VTI {120.00 USD, 2024-02-02}",
      "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}",
    ],
    [
      "Assets:Other 10 VTI {100.00 USD, 2024-01-02}",
      "Assets:Bank 1100.00 USD",
      "Expenses:Losses 100.00 USD",
    ],
  ],
  [
    "one lot sold, one of the same cost moved",
    "sold",
    [
      "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}",
      "Assets:Broker -10 VTI {100.00 USD, 2024-02-02}",
    ],
    [
      "Assets:Other 10 VTI {100.00 USD, 2024-02-02}",
      "Assets:Bank 1500.00 USD",
      "Income:Gains -500.00 USD",
    ],
  ],
  [
    "split of two lots with cash for half a share of one",
    "in_part",
    [
      "Assets:Broker -15 VTI {90.00 USD, 2024-02-02}",
      "Assets:Broker -10 VTI {90.00 USD, 2024-01-02}",
    ],
    [
      "Assets:Broker 15 VTI {60.00 USD, 2024-01-02}",
      "Assets:Broker 22 VTI {60.00 USD, 2024-02-02}",
      "Assets:Bank 35.00 USD",
      "Income:Gains -5.00 USD",
    ],
  ],
  [
    "distribution above the cost of one lot",
    "distribution",
    [
      "Assets:Broker -10 VTI {3.00 USD, 2024-02-02}",
      "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}",
    ],
    [
      "Assets:Broker 10 VTI {95.00 USD, 2024-01-02}",
      "Assets:Broker 10 VTI {0.00 USD, 2024-02-02}",
      "Assets:Bank 100.00 USD",
      "Income:Gains -20.00 USD",
    ],
  ],
  [
    "split of one fund, another bought back",
    "bought_back",
    [
      "Assets:Broker -10 BND {80.00 USD, 2024-01-02}",
      "Assets:Broker -10 VTI {100.00 USD, 2024-01-02}",
    ],
    [
      "Assets:Broker 20 VTI {50.00 USD, 2024-01-02}",
      "Assets:Broker 10 BND {90.00 USD}",
      "Income:Gains -100.00 USD",
    ],
  ],
];

describe("a reduction without a price whose commodity comes back in (w1/763)", () => {
  it.each(QUIET)("lists nothing for a %s", (_, given, rest) => {
    const result = report(given, rest);
    expect(result.unpriced_reductions).toEqual([]);
    expect(result.rows).toHaveLength(
      given.filter((line) => line.includes(" @ ")).length,
    );
  });

  it.each(NAMED)("lists each lot given up: %s", (_, kind, given, rest) => {
    expect(kindOf(given, rest)).toBe(kind);
    const result = report(given, rest);
    expect(result.unpriced_reductions).toEqual(named(given));
    expect(result.rows).toHaveLength(
      given.filter((line) => line.includes(" @ ")).length,
    );
  });

  it.each(PARTLY)(
    "lists only the lot that books it: %s",
    (_, kind, given, rest) => {
      expect(kindOf(given, rest)).toBe(kind);
      const result = report(given, rest);
      expect(result.unpriced_reductions).toEqual(named(given.slice(0, 1)));
      expect(result.rows).toEqual([]);
    },
  );

  it("lists a sale beside an undone one, which keeps its row", () => {
    const lot = "{100.00 USD, 2024-01-02}";
    const result = composeGains({
      transactions: [
        transaction("it", DAY, [
          `Assets:Broker 5 VTI ${lot} @ 150.00 USD`,
          `Assets:Broker -3 VTI ${lot}`,
          "Assets:Bank -270.00 USD",
          "Income:Gains 70.00 USD",
        ]),
        transaction("sold", "2025-01-15", [
          `Assets:Broker -5 VTI ${lot} @ 150.00 USD`,
          "Assets:Bank 750.00 USD",
          "Income:Gains -250.00 USD",
        ]),
        bought(TEN, 0),
      ],
      window: null,
      inScope: () => true,
      roots: ROOTS,
      start: null,
      end: null,
    });
    expect(result.rows.map((row) => row.quantity.number)).toEqual(["5", "-5"]);
    expect(result.unpriced_reductions).toEqual(
      named([`Assets:Broker -3 VTI ${lot}`]),
    );
  });

  it("counts units sold and bought back as a sale that a later entry undoes", () => {
    const undone = transaction("undone", "2025-06-03", [
      "Assets:Broker 10 VTI {100.00 USD, 2024-01-02} @ 150.00 USD",
      "Assets:Bank -1500.00 USD",
      "Income:Gains 500.00 USD",
    ]);
    const result = report([TEN], HARVEST, {}, [undone]);
    expect(
      result.rows.map((row) => [row.quantity.number, row.gain.number]),
    ).toEqual([["-10", "-500"]]);
    expect(result.unpriced_reductions).toEqual(named([TEN]));
  });

  it("counts units sold in part as no sale that a later entry undoes", () => {
    const given = ["Assets:Broker -15 VTI {90.00 USD, 2024-01-02}"];
    const putIn = transaction("put-in", "2025-06-03", [
      "Assets:Broker 15 VTI {90.00 USD, 2024-01-02} @ 91.00 USD",
      "Assets:Bank -1365.00 USD",
      "Income:Gains 15.00 USD",
    ]);
    const result = report(
      given,
      [
        "Assets:Broker 22 VTI {60.00 USD, 2024-01-02}",
        "Assets:Bank 35.00 USD",
        "Income:Gains -5.00 USD",
      ],
      {},
      [putIn],
    );
    expect(result.rows).toEqual([]);
    expect(result.unpriced_reductions).toEqual(named(given));
  });

  it.each([
    [
      "the account that gives the lot up",
      { inScope: (account: string) => account === "Assets:Broker" },
      1,
    ],
    [
      "the account that takes it in",
      { inScope: (account: string) => account === "Assets:Other" },
      0,
    ],
    ["the entry's day", { start: DAY, end: DAY }, 1],
    ["the days after it", { start: "2025-06-03" }, 0],
    ["the days before it", { end: "2025-06-01" }, 0],
  ])("narrows the list to %s", (_, params, listed) => {
    const result = report(
      [TEN],
      ["Assets:Other 10 VTI {150.00 USD}", "Income:Gains -500.00 USD"],
      params,
    );
    expect(result.unpriced_reductions).toEqual(listed ? named([TEN]) : []);
  });
});
