import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { failedCurrencyGroups, mayFailOneGroup } from "../currency-groups";

/**
 * w31-routine/201: Beancount books a transaction one currency group at a time and
 * skips only the group whose sale cannot be booked; the transaction keeps its
 * other groups. The engine refused the whole transaction, so a sale with a
 * fee in EUR left the fee out of every balance, and a later EUR balance
 * assertion failed where stock passes it. These pin which lines are commented
 * out for the second booking, and when a transaction stays refused whole.
 */

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const lot = (number: string, currency: string, cost: string): Posting => ({
  account: "Assets:Broker",
  units: { number, currency: "QAX" },
  cost: {
    number: { kind: "per_unit", value: cost },
    currency,
    date: "2026-01-02",
  },
});
const leg = (account: string, number: string, currency: string): Posting => ({
  account,
  units: { number, currency },
});
const transaction = (
  date: string,
  narration: string,
  postings: Posting[],
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings,
});
const open = (account: string, booking?: string): DirectiveJson => ({
  type: "open",
  date: "2026-01-01",
  account,
  currencies: [],
  ...(booking === undefined ? {} : { booking }),
});
const bookError = (message: string): BeancountError => ({
  message,
  code: "BOOK",
  phase: "validate",
  hint: null,
  file: null,
  line: null,
  column: null,
  end_line: null,
  end_column: null,
  severity: "error",
});

const HEADER = [
  "2026-01-01 open Assets:Broker",
  "2026-01-01 open Assets:Usd",
  "2026-01-01 open Assets:Eur",
  "2026-01-01 open Income:Gains",
  "2026-01-01 open Expenses:Fees",
  "",
  '2026-01-02 * "buy"',
  "  Assets:Broker  5 QAX {10 USD}",
  "  Assets:Usd  -50 USD",
  "",
];
const BUY = transaction("2026-01-02", "buy", [
  lot("5", "USD", "10"),
  leg("Assets:Usd", "-50", "USD"),
]);
const SHORT =
  'Not enough units in Assets:Broker: requested 20, available 5; not enough to reduce (2026-01-03, "sale")';

/** A sale of 20 against 5 held, with `legs` after its cash and gain. */
function ledger(legs: string[], cost = "{}") {
  const text = [
    ...HEADER,
    '2026-01-03 * "sale"',
    `  Assets:Broker  -20 QAX ${cost}`,
    "  Assets:Usd  240 USD",
    "  Income:Gains",
    ...legs,
    "",
    "2026-01-04 balance Assets:Eur  -3 EUR",
    "",
  ].join("\n");
  // The engine leaves a sale it cannot book as it read it.
  const sale = transaction("2026-01-03", "sale", [
    { account: "Assets:Broker", units: { number: "-20", currency: "QAX" } },
    leg("Assets:Usd", "240", "USD"),
    { account: "Income:Gains" },
  ]);
  return {
    files: { "main.bean": text },
    directives: [
      open("Assets:Broker", "FIFO"),
      open("Assets:Usd"),
      open("Assets:Eur"),
      BUY,
      sale,
    ],
  };
}

const lines = (text: string) => text.split("\n");

describe("failedCurrencyGroups", () => {
  it("comments out the failed sale's group and keeps the EUR legs and the gain", () => {
    const { files, directives } = ledger([
      "  Expenses:Fees  3 EUR",
      "  Assets:Eur  -3 EUR",
    ]);
    const found = failedCurrencyGroups(
      directives,
      [bookError(SHORT)],
      files,
      "main.bean",
    );
    expect(lines(found!.files["main.bean"]!).slice(10, 16)).toEqual([
      '2026-01-03 * "sale"',
      "  ;",
      "  ;",
      "  Income:Gains",
      "  Expenses:Fees  3 EUR",
      "  Assets:Eur  -3 EUR",
    ]);
    // Every other line stays where it was.
    expect(lines(found!.files["main.bean"]!)).toHaveLength(
      lines(files["main.bean"]).length,
    );
    expect(found!.errors).toEqual([
      { ...bookError(SHORT), file: "main.bean", line: 11, column: 1 },
    ]);
  });

  it("takes a cost currency left out from the account's one lot currency", () => {
    // `{}` with no price, against a USD and a EUR group: stock reads the
    // account's lots, all in USD.
    const { files, directives } = ledger(
      ["  Expenses:Fees  3 EUR", "  Assets:Eur  -3 EUR"],
      "{}",
    );
    const lotsInTwo = [
      ...directives.slice(0, 4),
      transaction("2026-01-02", "buy eur", [lot("5", "EUR", "11")]),
      directives[4]!,
    ];
    expect(
      failedCurrencyGroups(directives, [bookError(SHORT)], files, "main.bean"),
    ).toBeDefined();
    // Lots in two cost currencies: stock cannot categorize the sale.
    expect(
      failedCurrencyGroups(lotsInTwo, [bookError(SHORT)], files, "main.bean"),
    ).toBeUndefined();
  });

  it("comments out a posting's metadata and comments with it", () => {
    const { files, directives } = ledger(
      ["  Expenses:Fees  3 EUR", "  Assets:Eur  -3 EUR"],
      '{10 USD}\n    lot: "first"\n  ; the cash',
    );
    const found = failedCurrencyGroups(
      directives,
      [bookError(SHORT)],
      files,
      "main.bean",
    );
    expect(lines(found!.files["main.bean"]!).slice(10, 18)).toEqual([
      '2026-01-03 * "sale"',
      "  ;",
      "  ;",
      "  ;",
      "  ;",
      "  Income:Gains",
      "  Expenses:Fees  3 EUR",
      "  Assets:Eur  -3 EUR",
    ]);
  });

  it("keeps each line break as written", () => {
    const { files, directives } = ledger([
      "  Expenses:Fees  3 EUR",
      "  Assets:Eur  -3 EUR",
    ]);
    const crlf = { "main.bean": files["main.bean"].replace(/\n/gu, "\r\n") };
    const found = failedCurrencyGroups(
      directives,
      [bookError(SHORT)],
      crlf,
      "main.bean",
    );
    expect(found!.files["main.bean"]).toBe(
      crlf["main.bean"].replace(
        "  Assets:Broker  -20 QAX {}\r\n  Assets:Usd  240 USD\r\n",
        "  ;\r\n  ;\r\n",
      ),
    );
  });

  it("leaves a sale with no other group refused whole", () => {
    const { files, directives } = ledger([]);
    expect(
      failedCurrencyGroups(directives, [bookError(SHORT)], files, "main.bean"),
    ).toBeUndefined();
  });

  it("leaves legs priced into the sale's group refused with it", () => {
    const { files, directives } = ledger([
      "  Expenses:Fees  3 EUR @ 1.10 USD",
      "  Assets:Eur  -3 EUR @ 1.10 USD",
    ]);
    expect(
      failedCurrencyGroups(directives, [bookError(SHORT)], files, "main.bean"),
    ).toBeUndefined();
  });

  it("leaves an error that is no failed sale alone", () => {
    const { files, directives } = ledger([
      "  Expenses:Fees  3 EUR",
      "  Assets:Eur  -3 EUR",
    ]);
    const other = bookError(
      'interpolation failed: cannot infer currency for posting to account Income:Gains (2026-01-03, "sale")',
    );
    expect(mayFailOneGroup([other], files, "main.bean")).toBe(false);
    expect(
      failedCurrencyGroups(directives, [other], files, "main.bean"),
    ).toBeUndefined();
  });

  it("comments out the group of a sale refused for AVERAGE booking", () => {
    const text = [
      '2026-01-01 open Assets:Broker "AVERAGE"',
      "",
      '2026-01-02 * "buy"',
      "  Assets:Broker  5 QAX {10 USD}",
      "  Assets:Usd  -50 USD",
      "",
      '2026-01-03 * "sale"',
      "  Assets:Broker  -5 QAX {} @ 12 USD",
      "  Assets:Usd  60 USD",
      "  Income:Gains",
      "  Expenses:Fees  3 EUR",
      "  Assets:Eur  -3 EUR",
      "",
    ].join("\n");
    // The engine books it at the average, where stock refuses it.
    const sale = transaction("2026-01-03", "sale", [
      lot("-5", "USD", "10"),
      leg("Assets:Usd", "60", "USD"),
      leg("Income:Gains", "-10", "USD"),
      leg("Expenses:Fees", "3", "EUR"),
      leg("Assets:Eur", "-3", "EUR"),
    ]);
    const files = { "main.bean": text };
    expect(mayFailOneGroup([], files, "main.bean")).toBe(true);
    const found = failedCurrencyGroups(
      [open("Assets:Broker", "AVERAGE"), BUY, sale],
      [],
      files,
      "main.bean",
    );
    expect(lines(found!.files["main.bean"]!).slice(6, 12)).toEqual([
      '2026-01-03 * "sale"',
      "  ;",
      "  ;",
      "  Income:Gains",
      "  Expenses:Fees  3 EUR",
      "  Assets:Eur  -3 EUR",
    ]);
    expect(found!.errors.map(({ line, message }) => [line, message])).toEqual([
      [7, "AVERAGE method is not supported"],
    ]);
  });

  it("keeps the AVERAGE refusal alone where the engine also refuses the sale", () => {
    // w31-routine/202: stock stops at AVERAGE; the engine's `Not enough units` for
    // the same sale is not listed beside it.
    const text = [
      '2026-01-01 open Assets:Broker "AVERAGE"',
      "",
      '2026-01-02 * "buy"',
      "  Assets:Broker  5 QAX {10 USD}",
      "  Assets:Usd  -50 USD",
      "",
      '2026-01-03 * "sale"',
      "  Assets:Broker  -8 QAX {} @ 12 USD",
      "  Assets:Usd  96 USD",
      "  Income:Gains",
      "  Expenses:Fees  3 EUR",
      "  Assets:Eur  -3 EUR",
      "",
    ].join("\n");
    const sale = transaction("2026-01-03", "sale", [
      { ...lot("-8", "USD", "10"), cost: { currency: "USD" } },
      leg("Assets:Usd", "96", "USD"),
      { account: "Income:Gains" },
      leg("Expenses:Fees", "3", "EUR"),
      leg("Assets:Eur", "-3", "EUR"),
    ]);
    const tooLarge = bookError(
      'Not enough units in Assets:Broker: requested 8, available 5; not enough to reduce (2026-01-03, "sale")',
    );
    const found = failedCurrencyGroups(
      [open("Assets:Broker", "AVERAGE"), BUY, sale],
      [tooLarge],
      { "main.bean": text },
      "main.bean",
    );
    expect(lines(found!.files["main.bean"]!).slice(7, 9)).toEqual([
      "  ;",
      "  ;",
    ]);
    expect(found!.errors.map(({ line, message }) => [line, message])).toEqual([
      [7, "AVERAGE method is not supported"],
    ]);
  });

  it("books twins again together or not at all", () => {
    // Two sales sharing a date and narration, placed by order.
    const twin = (legs: string[]) => [
      '2026-01-03 * "sale"',
      "  Assets:Broker  -20 QAX {10 USD}",
      "  Assets:Usd  240 USD",
      "  Income:Gains",
      ...legs,
      "",
    ];
    const both = (second: string[]) => ({
      "main.bean": [
        ...HEADER,
        ...twin(["  Expenses:Fees  3 EUR", "  Assets:Eur  -3 EUR"]),
        ...twin(second),
      ].join("\n"),
    });
    const sale = () =>
      transaction("2026-01-03", "sale", [
        { account: "Assets:Broker", units: { number: "-20", currency: "QAX" } },
      ]);
    const directives = [open("Assets:Broker", "FIFO"), BUY, sale(), sale()];
    const errors = [bookError(SHORT), bookError(SHORT)];
    const split = failedCurrencyGroups(
      directives,
      errors,
      both(["  Expenses:Fees  2 EUR", "  Assets:Eur  -2 EUR"]),
      "main.bean",
    );
    expect(split!.errors.map(({ line }) => line)).toEqual([11, 18]);
    // The second has one group: left alone, it could not be placed again.
    expect(
      failedCurrencyGroups(directives, errors, both([]), "main.bean"),
    ).toBeUndefined();
  });
});

// w31-routine/203: stock refuses a cover at cost of a short sale written without its
// cost (`No position matches`); the engine books it. Its EUR fee is another
// group, which stock keeps.
describe("a cover refused for reducing a position held without a cost", () => {
  it("comments out the cover's group and keeps the fee", () => {
    const text = [
      "2026-11-01 open Assets:Broker",
      "",
      '2026-11-03 * "short"',
      "  Assets:Broker  -3 QAV @ 25 USD",
      "  Assets:Usd  75 USD",
      "",
      '2026-11-04 * "cover with fee"',
      "  Assets:Broker  3 QAV {20 USD}",
      "  Assets:Usd  -60 USD",
      "  Assets:Eur  -3 EUR",
      "  Expenses:Fees  3 EUR",
      "",
    ].join("\n");
    const files = { "main.bean": text };
    const short = transaction("2026-11-03", "short", [
      {
        account: "Assets:Broker",
        units: { number: "-3", currency: "QAV" },
        price: { number: "25", currency: "USD" },
      },
      leg("Assets:Usd", "75", "USD"),
    ]);
    const cover = transaction("2026-11-04", "cover with fee", [
      {
        account: "Assets:Broker",
        units: { number: "3", currency: "QAV" },
        cost: {
          number: { kind: "per_unit", value: "20" },
          currency: "USD",
          date: "2026-11-04",
        },
      },
      leg("Assets:Usd", "-60", "USD"),
      leg("Assets:Eur", "-3", "EUR"),
      leg("Expenses:Fees", "3", "EUR"),
    ]);
    expect(mayFailOneGroup([], files, "main.bean")).toBe(true);
    const found = failedCurrencyGroups(
      [open("Assets:Broker"), short, cover],
      [],
      files,
      "main.bean",
    );
    expect(found!.errors.map((error) => [error.line, error.message])).toEqual([
      [7, 'No position matches "3 QAV {20 USD}" against balance (-3 QAV)'],
    ]);
    expect(found!.files["main.bean"]!.split("\n").slice(6)).toEqual([
      '2026-11-04 * "cover with fee"',
      "  ;",
      "  ;",
      "  Assets:Eur  -3 EUR",
      "  Expenses:Fees  3 EUR",
      "",
    ]);
  });
});

describe("a currency group a posting with a currency and no number fails beside a blank one", () => {
  // w31-routine/217: stock books the EUR group, the blank leg taking its residual,
  // and none of the USD group's postings.
  const text = [
    "2026-01-01 open Expenses:Food",
    "2026-01-01 open Expenses:Hotel",
    "2026-01-01 open Assets:Bank",
    "2026-01-01 open Assets:Cash",
    "",
    '2026-01-05 * "lunch"',
    "  Expenses:Food  12 USD",
    "    receipt: 1",
    "  Expenses:Hotel  50 EUR",
    "  Assets:Bank  USD ; the card",
    "  Assets:Cash",
    "",
  ].join("\n");
  const missingAmounts: BeancountError = {
    ...bookError(
      "Transaction has 2 postings with missing amounts; at most one is allowed when any of them has no currency to interpolate in",
    ),
    code: "E3002",
    file: "main.bean",
    line: 6,
  };

  it("comments out that group's postings and reports stock's error", () => {
    const files = { "main.bean": text };
    expect(mayFailOneGroup([missingAmounts], files, "main.bean")).toBe(true);
    const found = failedCurrencyGroups(
      [],
      [missingAmounts],
      files,
      "main.bean",
    );
    expect(found!.files["main.bean"]!.split("\n").slice(5)).toEqual([
      '2026-01-05 * "lunch"',
      "  ;",
      "  ;",
      "  Expenses:Hotel  50 EUR",
      "  ;",
      "  Assets:Cash",
      "",
    ]);
    expect(
      found!.errors.map((error) => [error.line, error.code, error.message]),
    ).toEqual([
      [10, "BOOK", "Too many missing numbers for currency group 'USD'"],
    ]);
  });

  it("leaves a transaction with no other group to its refusal", () => {
    const files = {
      "main.bean": text.replace("  Expenses:Hotel  50 EUR\n", ""),
    };
    expect(
      failedCurrencyGroups([], [missingAmounts], files, "main.bean"),
    ).toBeUndefined();
  });
});

// w31-routine/355: the failed sale is a reduction, not every posting at cost in its
// account. A buy of a EUR fund in the brokerage account that sells a USD
// share is booked with the EUR group, as stock books it, where the sale's
// account alone put both groups in the failed set and refused the whole
// transaction.
describe("a failed sale beside a posting at cost in another group of its account", () => {
  const priced = (
    number: string,
    commodity: string,
    cost: string,
    currency: string,
  ): Posting => ({
    account: "Assets:Broker",
    units: { number, currency: commodity },
    cost: {
      number: { kind: "per_unit", value: cost },
      currency,
      date: "2026-08-30",
    },
  });
  /** `lots` bought in `method`, then `sale`; the engine refused the sale. */
  function switched(
    method: string,
    lots: string[],
    sale: string[],
    held: Posting[],
    refused: Posting[],
  ) {
    const text = [
      `2026-08-30 open Assets:Broker "${method}"`,
      "2026-08-30 open Assets:Usd",
      "2026-08-30 open Assets:Eur",
      "",
      '2026-08-30 * "buy"',
      ...lots,
      "",
      '2026-08-31 * "switch"',
      ...sale,
      "",
      "2026-09-01 balance Assets:Broker  4 QARB",
      "",
    ].join("\n");
    return {
      files: { "main.bean": text },
      directives: [
        open("Assets:Broker", method),
        transaction("2026-08-30", "buy", held),
        transaction("2026-08-31", "switch", refused),
      ],
    };
  }
  const BUY_TWO = [
    "  Assets:Broker  2 QARA {10.00 USD}",
    "  Assets:Usd  -20.00 USD",
  ];
  const HELD_TWO = [
    priced("2", "QARA", "10.00", "USD"),
    leg("Assets:Usd", "-20.00", "USD"),
  ];
  const FUND = [
    "  Assets:Broker  4 QARB {25.00 EUR}",
    "  Assets:Eur  -100.00 EUR",
  ];
  const FUND_READ = [
    { account: "Assets:Broker", units: { number: "4", currency: "QARB" } },
    leg("Assets:Eur", "-100.00", "EUR"),
  ];
  /** The switch and its four postings, as `files` holds them. */
  const theSwitch = (files: Record<string, string>) => {
    const text = lines(files["main.bean"]!);
    const from = text.indexOf('2026-08-31 * "switch"');
    return text.slice(from, from + 5);
  };
  /** `message` on the switch's first line in `files`. */
  const onSwitch = (message: string, files: Record<string, string>) => [
    {
      ...bookError(message),
      file: "main.bean",
      line: lines(files["main.bean"]!).indexOf('2026-08-31 * "switch"') + 1,
      column: 1,
    },
  ];

  it("books the fund bought in EUR where the USD sale is too large", () => {
    const tooLarge =
      'Not enough units in Assets:Broker: requested 3, available 2; not enough to reduce (2026-08-31, "switch")';
    const { files, directives } = switched(
      "FIFO",
      BUY_TWO,
      [
        "  Assets:Broker  -3 QARA {} @ 12.00 USD",
        "  Assets:Usd  36.00 USD",
        ...FUND,
      ],
      HELD_TWO,
      [
        { account: "Assets:Broker", units: { number: "-3", currency: "QARA" } },
        leg("Assets:Usd", "36.00", "USD"),
        ...FUND_READ,
      ],
    );
    const found = failedCurrencyGroups(
      directives,
      [bookError(tooLarge)],
      files,
      "main.bean",
    );
    expect(theSwitch(found!.files)).toEqual([
      '2026-08-31 * "switch"',
      "  ;",
      "  ;",
      ...FUND,
    ]);
    expect(found!.errors).toEqual(onSwitch(tooLarge, files));
  });

  it("books it where a STRICT sale matches two lots", () => {
    const ambiguous =
      'Ambiguous lot match for QARA: 2 lots match in Assets:Broker (2026-08-31, "switch")';
    const { files, directives } = switched(
      "STRICT",
      [
        "  Assets:Broker  2 QARA {10.00 USD}",
        "  Assets:Broker  2 QARA {11.00 USD}",
        "  Assets:Usd  -42.00 USD",
      ],
      [
        "  Assets:Broker  -1 QARA {} @ 12.00 USD",
        "  Assets:Usd  12.00 USD",
        ...FUND,
      ],
      [
        priced("2", "QARA", "10.00", "USD"),
        priced("2", "QARA", "11.00", "USD"),
        leg("Assets:Usd", "-42.00", "USD"),
      ],
      [
        { account: "Assets:Broker", units: { number: "-1", currency: "QARA" } },
        leg("Assets:Usd", "12.00", "USD"),
        ...FUND_READ,
      ],
    );
    const found = failedCurrencyGroups(
      directives,
      [bookError(ambiguous)],
      files,
      "main.bean",
    );
    expect(theSwitch(found!.files)).toEqual([
      '2026-08-31 * "switch"',
      "  ;",
      "  ;",
      ...FUND,
    ]);
    expect(found!.errors).toEqual(onSwitch(ambiguous, files));
  });

  it("books a fund bought in USD where a sale priced in EUR matches no lot", () => {
    const noLot =
      'No matching lot for QARA in Assets:Broker (2026-08-31, "switch")';
    const { files, directives } = switched(
      "FIFO",
      BUY_TWO,
      [
        "  Assets:Broker  -1 QARA {} @ 12.00 EUR",
        "  Assets:Eur  12.00 EUR",
        "  Assets:Broker  4 QARB {25.00 USD}",
        "  Assets:Usd  -100.00 USD",
      ],
      HELD_TWO,
      [
        { account: "Assets:Broker", units: { number: "-1", currency: "QARA" } },
        leg("Assets:Eur", "12.00", "EUR"),
        { account: "Assets:Broker", units: { number: "4", currency: "QARB" } },
        leg("Assets:Usd", "-100.00", "USD"),
      ],
    );
    const found = failedCurrencyGroups(
      directives,
      [bookError(noLot)],
      files,
      "main.bean",
    );
    expect(theSwitch(found!.files)).toEqual([
      '2026-08-31 * "switch"',
      "  ;",
      "  ;",
      "  Assets:Broker  4 QARB {25.00 USD}",
      "  Assets:Usd  -100.00 USD",
    ]);
    expect(found!.errors).toEqual(onSwitch(noLot, files));
  });

  it("books it beside a sale refused for AVERAGE booking", () => {
    const { files, directives } = switched(
      "AVERAGE",
      BUY_TWO,
      [
        "  Assets:Broker  -1 QARA {} @ 12.00 USD",
        "  Assets:Usd  12.00 USD",
        ...FUND,
      ],
      HELD_TWO,
      // The engine books the sale at the average, and the fund.
      [
        {
          ...priced("-1", "QARA", "10.00", "USD"),
          price: { number: "12.00", currency: "USD" },
        },
        leg("Assets:Usd", "12.00", "USD"),
        {
          ...priced("4", "QARB", "25.00", "EUR"),
          cost: {
            ...priced("4", "QARB", "25.00", "EUR").cost!,
            date: "2026-08-31",
          },
        },
        leg("Assets:Eur", "-100.00", "EUR"),
      ],
    );
    const found = failedCurrencyGroups(directives, [], files, "main.bean");
    expect(theSwitch(found!.files)).toEqual([
      '2026-08-31 * "switch"',
      "  ;",
      "  ;",
      ...FUND,
    ]);
    expect(found!.errors.map(({ line, message }) => [line, message])).toEqual([
      [onSwitch("", files)[0]!.line, "AVERAGE method is not supported"],
    ]);
  });

  it("takes the sale of the units a Not enough units error asks for, of two", () => {
    // A EUR share sold within its lot is booked with the fee.
    const tooLarge =
      'Not enough units in Assets:Broker: requested 3, available 2; not enough to reduce (2026-08-31, "switch")';
    const { files, directives } = switched(
      "FIFO",
      [
        ...BUY_TWO,
        "  Assets:Broker  5 QARC {8.00 EUR}",
        "  Assets:Eur  -40.00 EUR",
      ],
      [
        "  Assets:Broker  -3 QARA {} @ 12.00 USD",
        "  Assets:Usd  36.00 USD",
        "  Assets:Broker  -1 QARC {} @ 9.00 EUR",
        "  Assets:Eur  9.00 EUR",
      ],
      [
        ...HELD_TWO,
        priced("5", "QARC", "8.00", "EUR"),
        leg("Assets:Eur", "-40.00", "EUR"),
      ],
      [
        { account: "Assets:Broker", units: { number: "-3", currency: "QARA" } },
        leg("Assets:Usd", "36.00", "USD"),
        { account: "Assets:Broker", units: { number: "-1", currency: "QARC" } },
        leg("Assets:Eur", "9.00", "EUR"),
      ],
    );
    const found = failedCurrencyGroups(
      directives,
      [bookError(tooLarge)],
      files,
      "main.bean",
    );
    expect(theSwitch(found!.files)).toEqual([
      '2026-08-31 * "switch"',
      "  ;",
      "  ;",
      "  Assets:Broker  -1 QARC {} @ 9.00 EUR",
      "  Assets:Eur  9.00 EUR",
    ]);
  });

  it("leaves two sales of the commodity an error names, in two groups, refused whole", () => {
    // Either could be the one no lot matches.
    const noLot =
      'No matching lot for QARA in Assets:Broker (2026-08-31, "switch")';
    const { files, directives } = switched(
      "FIFO",
      BUY_TWO,
      [
        "  Assets:Broker  -1 QARA {} @ 12.00 USD",
        "  Assets:Usd  12.00 USD",
        "  Assets:Broker  -1 QARA {25.00 EUR}",
        "  Assets:Eur  25.00 EUR",
      ],
      HELD_TWO,
      [
        { account: "Assets:Broker", units: { number: "-1", currency: "QARA" } },
        leg("Assets:Usd", "12.00", "USD"),
        { account: "Assets:Broker", units: { number: "-1", currency: "QARA" } },
        leg("Assets:Eur", "25.00", "EUR"),
      ],
    );
    expect(
      failedCurrencyGroups(directives, [bookError(noLot)], files, "main.bean"),
    ).toBeUndefined();
  });
});

// w31-routine/582: failedCurrencyGroups must locate failed sales regardless of
// valid transaction flag (`?`, `&`, `#`, `%`, `P`, `[A-Z]`), date-glued or
// flag-glued header, trailing quoted `;` comment, omitted/multiline narration,
// or BOM/indented/syntax-recovered header, keeping sibling valid currency
// groups booked.
describe("failedCurrencyGroups with transaction header variants (w31-routine/582)", () => {
  it.each([
    ["? flag", '2026-01-03 ? "sale"', "sale"],
    ["P flag", '2026-01-03 P "sale"', "sale"],
    ["date-glued *", '2026-01-03* "sale"', "sale"],
    ["flag-glued string", '2026-01-03 *"sale"', "sale"],
    [
      "trailing comment with quotes",
      '2026-01-03 * "sale" ; retry "v2"',
      "sale",
    ],
    ["omitted narration", "2026-01-03 *", ""],
    ["multiline narration", '2026-01-03 * "sale\npart2"', "sale\npart2"],
    [
      "escaped quotes (raw engine error)",
      '2026-01-03 * "sale \\"v1\\"" ; "v2"',
      'sale "v1"',
    ],
    ["standalone indented header", '  2026-01-03 * "sale"', "sale"],
    ["syntax-recovered header", '#TODO 2026-01-03 * "sale"', "sale"],
  ])(
    "comments out only the failed USD group and keeps the valid EUR fee for %s",
    (_label, header, narration) => {
      const indent = header.startsWith("  ") ? "    " : "  ";
      const text = [
        ...HEADER,
        header,
        `${indent}Assets:Broker  -20 QAX {}`,
        `${indent}Assets:Usd  240 USD`,
        `${indent}Income:Gains`,
        `${indent}Expenses:Fees  5 EUR`,
        `${indent}Assets:Eur  -5 EUR`,
        "",
      ].join("\n");
      const sale = transaction("2026-01-03", narration, [
        { account: "Assets:Broker", units: { number: "-20", currency: "QAX" } },
        leg("Assets:Usd", "240", "USD"),
        { account: "Income:Gains" },
        leg("Expenses:Fees", "5", "EUR"),
        leg("Assets:Eur", "-5", "EUR"),
      ]);
      const error = bookError(
        `Not enough units in Assets:Broker: requested 20, available 5; not enough to reduce (2026-01-03, "${narration}")`,
      );
      const found = failedCurrencyGroups(
        [
          open("Assets:Broker", "FIFO"),
          open("Assets:Usd"),
          open("Assets:Eur"),
          open("Expenses:Fees"),
          BUY,
          sale,
        ],
        [error],
        { "main.bean": text },
        "main.bean",
      );
      expect(found).toBeDefined();
      expect(found!.errors).toEqual([
        expect.objectContaining({
          file: "main.bean",
          line: HEADER.length + 1,
        }),
      ]);
      const rewritten = found!.files["main.bean"]!;
      expect(rewritten).not.toContain("-20 QAX");
      expect(rewritten).not.toContain("240 USD");
      expect(rewritten).toContain(`${indent}Expenses:Fees  5 EUR`);
      expect(rewritten).toContain(`${indent}Assets:Eur  -5 EUR`);
    },
  );
});
