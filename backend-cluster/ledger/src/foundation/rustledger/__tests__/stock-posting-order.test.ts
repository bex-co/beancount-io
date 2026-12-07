import type { DirectiveJson } from "@rustledger/wasm";
import { hashEntry } from "../entry-hash";
import { markUnbookedDirective } from "../plugins/provenance";
import {
  sourceRegroupsPostings,
  withStockPostingOrder,
} from "../stock-posting-order";

/**
 * w31-routine/324: a transaction that weighs in two currencies lists its postings one
 * currency group at a time, as stock `booking_full._book` books them. Each
 * case gives the text, the postings as rustledger 0.24.0 books it (the
 * written order, a blank leg's first currency in its place and the others at
 * the end, a reduction's lots in place), and stock 3.2.3's order. The live
 * check through the shell, the journal and Entry Context is
 * `scripts/stock-posting-order.ts`.
 */

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Posting = Transaction["postings"][number];

/** `Account number CURRENCY`, or `Account number CURRENCY {cost CURRENCY}`. */
function posting(text: string): Posting {
  const [account, number, currency, cost, costCurrency] = text
    .replace(/[{}]/gu, "")
    .split(/\s+/u);
  return {
    account: account!,
    units: { number: number!, currency: currency! },
    ...(cost === undefined
      ? {}
      : {
          cost: {
            number: { kind: "per_unit", value: cost },
            currency: costCurrency!,
            date: "2026-08-01",
          },
        }),
  } as Posting;
}

function transaction(
  date: string,
  narration: string,
  postings: string[],
): Transaction {
  return {
    type: "transaction",
    date,
    flag: "*",
    narration,
    tags: [],
    links: [],
    postings: postings.map(posting),
  };
}

const show = (directive: DirectiveJson) =>
  (directive as Transaction).postings.map(
    ({ account, units, cost }) =>
      `${account} ${units!.number} ${units!.currency}${cost ? ` {${cost.currency}}` : ""}`,
  );

/** `text` as `main.bean`, the transaction booked as `booked`, after the fix. */
function reorder(text: string, narration: string, booked: string[]) {
  const directive = transaction("2026-08-30", narration, booked);
  withStockPostingOrder([directive], { "main.bean": text }, "main.bean");
  return show(directive);
}

const header = (narration: string) => `2026-08-30 * "${narration}"`;
const block = (narration: string, ...lines: string[]) =>
  [header(narration), ...lines.map((line) => `  ${line}`)].join("\n") + "\n";

describe("withStockPostingOrder", () => {
  it("lists a blank leg filled in per currency in each group (the note's repro)", () => {
    expect(
      reorder(
        block(
          "fund",
          "Assets:Usd  100.00 USD",
          "Assets:Eur   50.00 EUR",
          "Equity:Opening",
        ),
        "fund",
        [
          "Assets:Usd 100.00 USD",
          "Assets:Eur 50.00 EUR",
          "Equity:Opening -100.00 USD",
          "Equity:Opening -50.00 EUR",
        ],
      ),
    ).toEqual([
      "Assets:Usd 100.00 USD",
      "Equity:Opening -100.00 USD",
      "Assets:Eur 50.00 EUR",
      "Equity:Opening -50.00 EUR",
    ]);
  });

  it("puts a blank leg written first at the head of each group", () => {
    // The engine fills the first currency in place and appends the rest.
    expect(
      reorder(
        block(
          "fund",
          "Equity:Opening",
          "Assets:Usd  100.00 USD",
          "Assets:Eur  50.00 EUR",
        ),
        "fund",
        [
          "Equity:Opening -100.00 USD",
          "Assets:Usd 100.00 USD",
          "Assets:Eur 50.00 EUR",
          "Equity:Opening -50.00 EUR",
        ],
      ),
    ).toEqual([
      "Equity:Opening -100.00 USD",
      "Assets:Usd 100.00 USD",
      "Equity:Opening -50.00 EUR",
      "Assets:Eur 50.00 EUR",
    ]);
  });

  it("orders the groups by their first written posting, not by the fill", () => {
    // EUR is written first, so its group comes first; the blank leg sits at
    // its written place in each group, and a written leg of the blank leg's
    // account keeps its own place.
    expect(
      reorder(
        block(
          "fund",
          "Equity:Opening",
          "Assets:Eur   50.00 EUR",
          "Assets:Usd  100.00 USD",
          "Assets:Usd    1.00 USD",
          "Equity:Opening  -1.00 USD",
        ),
        "fund",
        [
          "Equity:Opening -50.00 EUR",
          "Assets:Eur 50.00 EUR",
          "Assets:Usd 100.00 USD",
          "Assets:Usd 1.00 USD",
          "Equity:Opening -1.00 USD",
          "Equity:Opening -100.00 USD",
        ],
      ),
    ).toEqual([
      "Equity:Opening -50.00 EUR",
      "Assets:Eur 50.00 EUR",
      "Equity:Opening -100.00 USD",
      "Assets:Usd 100.00 USD",
      "Assets:Usd 1.00 USD",
      "Equity:Opening -1.00 USD",
    ]);
  });

  it("lists a card charge in two currencies by group", () => {
    expect(
      reorder(
        block(
          "trip",
          "Expenses:Hotel  100.00 EUR",
          "Expenses:Taxi  20.00 USD",
          "Liabilities:Card",
        ),
        "trip",
        [
          "Expenses:Hotel 100.00 EUR",
          "Expenses:Taxi 20.00 USD",
          "Liabilities:Card -100.00 EUR",
          "Liabilities:Card -20.00 USD",
        ],
      ),
    ).toEqual([
      "Expenses:Hotel 100.00 EUR",
      "Liabilities:Card -100.00 EUR",
      "Expenses:Taxi 20.00 USD",
      "Liabilities:Card -20.00 USD",
    ]);
  });

  it("groups a lot by its cost currency, not its units", () => {
    expect(
      reorder(
        block(
          "buy",
          "Assets:Vti  2 VTI {20.00 EUR}",
          "Expenses:Fees  1.00 USD",
          "Assets:Eur  -40.00 EUR",
          "Assets:Usd  -1.00 USD",
        ),
        "buy",
        [
          "Assets:Vti 2 VTI {20.00 EUR}",
          "Expenses:Fees 1.00 USD",
          "Assets:Eur -40.00 EUR",
          "Assets:Usd -1.00 USD",
        ],
      ),
    ).toEqual([
      "Assets:Vti 2 VTI {EUR}",
      "Assets:Eur -40.00 EUR",
      "Expenses:Fees 1.00 USD",
      "Assets:Usd -1.00 USD",
    ]);
  });

  it("regroups postings written interleaved", () => {
    expect(
      reorder(
        block(
          "x",
          "Assets:A  10 USD",
          "Assets:B  5 EUR",
          "Assets:C  -10 USD",
          "Assets:D  -5 EUR",
        ),
        "x",
        [
          "Assets:A 10 USD",
          "Assets:B 5 EUR",
          "Assets:C -10 USD",
          "Assets:D -5 EUR",
        ],
      ),
    ).toEqual([
      "Assets:A 10 USD",
      "Assets:C -10 USD",
      "Assets:B 5 EUR",
      "Assets:D -5 EUR",
    ]);
  });

  it("keeps a reduction's lots together, the group by its first named posting", () => {
    // `{}` leaves the cost currency to the lots: the USD group takes its place
    // from `Assets:Usd`, which names it, not from the sale written before it.
    expect(
      reorder(
        block(
          "sell",
          "Equity:Opening",
          "Assets:Eur  5 EUR",
          "Assets:Vti  -2 VTI {}",
          "Assets:Usd  30 USD",
        ),
        "sell",
        [
          "Equity:Opening -5 EUR",
          "Assets:Eur 5 EUR",
          "Assets:Vti -1 VTI {10 USD}",
          "Assets:Vti -1 VTI {12 USD}",
          "Assets:Usd 30 USD",
          "Equity:Opening -8 USD",
        ],
      ),
    ).toEqual([
      "Equity:Opening -5 EUR",
      "Assets:Eur 5 EUR",
      "Equity:Opening -8 USD",
      "Assets:Vti -1 VTI {USD}",
      "Assets:Vti -1 VTI {USD}",
      "Assets:Usd 30 USD",
    ]);
  });

  it("reorders same-day twins alike and leaves other days alone", () => {
    const text = block(
      "x",
      "Assets:A  10 USD",
      "Assets:B  5 EUR",
      "Assets:C  -10 USD",
      "Assets:D  -5 EUR",
    );
    const booked = [
      "Assets:A 10 USD",
      "Assets:B 5 EUR",
      "Assets:C -10 USD",
      "Assets:D -5 EUR",
    ];
    const twins = [
      transaction("2026-08-30", "x", booked),
      transaction("2026-08-30", "x", booked),
      transaction("2026-08-31", "x", booked),
    ];
    withStockPostingOrder(
      twins,
      { "main.bean": `${text}${text}` },
      "main.bean",
    );
    expect(twins.map(show)).toEqual([
      [
        "Assets:A 10 USD",
        "Assets:C -10 USD",
        "Assets:B 5 EUR",
        "Assets:D -5 EUR",
      ],
      [
        "Assets:A 10 USD",
        "Assets:C -10 USD",
        "Assets:B 5 EUR",
        "Assets:D -5 EUR",
      ],
      booked,
    ]);
  });

  it("keeps the entry's ID: hashEntry reads the postings as a set", () => {
    const directive = transaction("2026-08-30", "x", [
      "Assets:A 10 USD",
      "Assets:B 5 EUR",
      "Assets:C -10 USD",
      "Assets:D -5 EUR",
    ]);
    const before = hashEntry(directive);
    withStockPostingOrder(
      [directive],
      {
        "main.bean": block(
          "x",
          "Assets:A  10 USD",
          "Assets:B  5 EUR",
          "Assets:C  -10 USD",
          "Assets:D  -5 EUR",
        ),
      },
      "main.bean",
    );
    expect(show(directive)[1]).toBe("Assets:C -10 USD");
    expect(hashEntry(directive)).toBe(before);
  });

  describe("reads as before", () => {
    it.each<[string, string[], string[]]>([
      [
        "one currency",
        ["Expenses:Fees  2.00 USD", "Assets:Usd"],
        ["Expenses:Fees 2.00 USD", "Assets:Usd -2.00 USD"],
      ],
      [
        "a FIFO sale across two lots",
        ["Assets:Vti  -2 VTI {}", "Assets:Cash  30 USD", "Income:Gains"],
        [
          "Assets:Vti -1 VTI {10 USD}",
          "Assets:Vti -1 VTI {12 USD}",
          "Assets:Cash 30 USD",
          "Income:Gains -8 USD",
        ],
      ],
      [
        "a payroll with each currency's postings together",
        [
          "Assets:Checking  100.00 USD",
          "Income:Salary  -100.00 USD",
          "Assets:Vacation  5 VACHR",
          "Income:Vacation  -5 VACHR",
        ],
        [
          "Assets:Checking 100.00 USD",
          "Income:Salary -100.00 USD",
          "Assets:Vacation 5 VACHR",
          "Income:Vacation -5 VACHR",
        ],
      ],
      [
        // currency_accounts appends its neutralizing legs, which no written
        // posting explains (w31-routine/313).
        "a transaction currency_accounts rewrites",
        [
          "Assets:Checking  -110.00 USD @ 0.90 EUR",
          "Assets:Eur  99.00 EUR",
          "Equity:Opening",
        ],
        [
          "Assets:Checking -110.00 USD",
          "Assets:Eur 99.00 EUR",
          "Equity:CurrencyAccounts:EUR -99.00 EUR",
          "Equity:CurrencyAccounts:USD 110.00 USD",
        ],
      ],
    ])("%s", (narration, lines, booked) => {
      expect(reorder(block(narration, ...lines), narration, booked)).toEqual(
        show(transaction("2026-08-30", narration, booked)),
      );
    });

    it("a transaction the engine could not book", () => {
      const booked = [
        "Assets:A 10 USD",
        "Assets:B 5 EUR",
        "Assets:C -10 USD",
        "Assets:D -5 EUR",
      ];
      const directive = transaction("2026-08-30", "x", booked);
      markUnbookedDirective(directive);
      withStockPostingOrder(
        [directive],
        {
          "main.bean": block(
            "x",
            "Assets:A  10 USD",
            "Assets:B  5 EUR",
            "Assets:C  -10 USD",
            "Assets:D  -5 EUR",
          ),
        },
        "main.bean",
      );
      expect(show(directive)).toEqual(booked);
    });

    it("a transaction whose postings are not the written ones", () => {
      const booked = [
        "Assets:A 10 USD",
        "Assets:B 5 EUR",
        "Assets:C -10 USD",
        "Assets:D -5 EUR",
      ];
      expect(
        reorder(
          block(
            "x",
            "Assets:A  10 USD",
            "Assets:B  5 EUR",
            "Assets:C  -11 USD",
            "Assets:D  -5 EUR",
          ),
          "x",
          booked,
        ),
      ).toEqual(booked);
    });

    it("a transaction in a file nothing includes", () => {
      const booked = [
        "Assets:A 10 USD",
        "Assets:B 5 EUR",
        "Assets:C -10 USD",
        "Assets:D -5 EUR",
      ];
      const directive = transaction("2026-08-30", "x", booked);
      withStockPostingOrder(
        [directive],
        {
          "main.bean": "",
          "stray.bean": block(
            "x",
            "Assets:A  10 USD",
            "Assets:B  5 EUR",
            "Assets:C  -10 USD",
            "Assets:D  -5 EUR",
          ),
        },
        "main.bean",
      );
      expect(show(directive)).toEqual(booked);
    });
  });
});

describe("sourceRegroupsPostings", () => {
  const regroups = (files: Record<string, string>) =>
    sourceRegroupsPostings(files, "main.bean");

  it.each([
    [
      "a blank leg beside two currencies",
      ["Assets:Usd  100.00 USD", "Assets:Eur  50.00 EUR", "Equity:Opening"],
    ],
    [
      "two currencies interleaved",
      [
        "Assets:A  10 USD",
        "Assets:B  5 EUR",
        "Assets:C  -10 USD",
        "Assets:D  -5 EUR",
      ],
    ],
    [
      "a cost currency between",
      [
        "Assets:Vti  2 VTI {20.00 EUR}",
        "Expenses:Fees  1.00 USD",
        "Assets:Eur  -40.00 EUR",
      ],
    ],
    [
      "two postings whose group booking settles",
      ["Assets:Vti  -1 VTI {}", "Assets:Vxus  -1 VXUS {}", "Assets:Cash"],
    ],
    [
      "a settled posting beside two groups",
      [
        "Assets:Vti  -1 VTI {}",
        "Assets:Cash  10 USD",
        "Expenses:Fees  1 EUR",
        "Assets:Cash  -1 EUR",
      ],
    ],
    [
      "a lone capital currency",
      [
        "Assets:A  10 USD",
        "Assets:B  5 X",
        "Assets:C  -10 USD",
        "Assets:D  -5 X",
      ],
    ],
  ])("finds %s", (_name, lines) => {
    expect(regroups({ "main.bean": block("x", ...lines) })).toBe(true);
  });

  it.each([
    ["one currency", ["Expenses:Fees  2.00 USD", "Assets:Usd"]],
    [
      "a price conversion, one group",
      ["Assets:Eur  90.00 EUR @ 1.10 USD", "Assets:Usd"],
    ],
    [
      "a buy at cost, one group",
      ["Assets:Vti  2 VTI {20.00 USD}", "Assets:Cash"],
    ],
    [
      "a sale whose lot currency booking settles",
      ["Assets:Vti  -2 VTI {}", "Assets:Cash  30 USD", "Income:Gains"],
    ],
    [
      "a payroll with each currency in one run",
      [
        "Assets:Checking  100.00 USD",
        "Income:Salary  -100.00 USD",
        "Assets:Vacation  5 VACHR",
        "Income:Vacation  -5 VACHR",
      ],
    ],
    [
      "a currency only in metadata and a label",
      [
        'Assets:Vti  2 VTI {20.00 USD, "EUR lot"}',
        '  note: "EUR"',
        "Assets:Cash  -40.00 USD",
      ],
    ],
  ])("passes over %s", (_name, lines) => {
    expect(regroups({ "main.bean": block("x", ...lines) })).toBe(false);
  });

  it("reads the included files, not a stray one", () => {
    const text = block(
      "x",
      "Assets:A  10 USD",
      "Assets:B  5 EUR",
      "Assets:C  -10 USD",
      "Assets:D  -5 EUR",
    );
    expect(regroups({ "main.bean": "", "stray.bean": text })).toBe(false);
    expect(
      regroups({ "main.bean": 'include "other.bean"\n', "other.bean": text }),
    ).toBe(true);
  });
});
