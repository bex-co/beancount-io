import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { failedCurrencyGroups, mayFailOneGroup } from "../currency-groups";

/**
 * w31/201: Beancount books a transaction one currency group at a time and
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
    // w31/202: stock stops at AVERAGE; the engine's `Not enough units` for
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

// w31/203: stock refuses a cover at cost of a short sale written without its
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
  // w31/217: stock books the EUR group, the blank leg taking its residual,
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
