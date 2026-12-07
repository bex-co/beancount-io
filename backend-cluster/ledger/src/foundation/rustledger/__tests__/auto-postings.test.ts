import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import {
  autoPostingRefusals,
  mayLeaveGroupUnfilled,
  partlyUnfilled,
} from "../auto-postings";

/**
 * w31-routine/216: which transactions stock refuses for a second auto posting, read
 * off the text where the engine reports `E3002`, and which of the engine's
 * errors give way to stock's one. w31-routine/217: which currency groups stock cannot
 * fill where a posting gives a currency and no number beside an auto posting,
 * and whether the transaction keeps another group. w31-routine/220: a price with no
 * number on a posting at cost is a number its group leaves out, found by the
 * text where the engine reports nothing.
 */
type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const transaction = (
  narration: string,
  postings: Posting[],
  date = "2026-01-05",
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings,
});
const amount = (account: string, number: string, currency: string): Posting =>
  ({ account, units: { number, currency } }) as Posting;
const error = (
  code: string,
  message: string,
  line: number | null,
  phase = "validate",
): BeancountError => ({
  message,
  code,
  phase,
  hint: null,
  file: line === null ? null : "main.bean",
  line,
  column: null,
  end_line: null,
  end_column: null,
  severity: "error",
});
const missingAmounts = (line: number, count = 2) =>
  error(
    "E3002",
    `Transaction has ${count} postings with missing amounts; at most one is allowed when any of them has no currency to interpolate in`,
    line,
  );
const STOCK = "You may not have more than one auto-posting per currency";
const TOO_MANY = (currency: string) =>
  `Too many missing numbers for currency group '${currency}'`;

const files = (...lines: string[]) => ({ "main.bean": lines.join("\n") });
const LUNCH = [
  '2026-01-05 * "lunch"',
  "  Expenses:Food  10 USD",
  "  Assets:Cash",
];

/** Two blank legs against a EUR and a USD expense, as the engine books them. */
const TRIP = files(
  '2026-01-05 * "trip"',
  "  Expenses:Hotel  100 EUR",
  "  Expenses:Taxi  20 USD",
  "  Liabilities:CardEur",
  "    receipt: 1",
  "  ; a comment",
  "  ! Liabilities:CardUsd ; the card",
  "",
  '2026-01-05 * "fare"',
  "  Expenses:Taxi  5 USD",
  "  Liabilities:CardUsd",
);
const trip = () =>
  transaction("trip", [
    amount("Expenses:Hotel", "100", "EUR"),
    amount("Expenses:Taxi", "20", "USD"),
    amount("Liabilities:CardEur", "-100", "EUR"),
    amount("Liabilities:CardUsd", "-20", "USD"),
  ]);
const fare = () =>
  transaction("fare", [
    amount("Expenses:Taxi", "5", "USD"),
    amount("Liabilities:CardUsd", "-5", "USD"),
  ]);

describe("autoPostingRefusals", () => {
  it("refuses a transaction with two auto postings, on the last one's line", () => {
    const directives = [trip(), fare()];
    const found = autoPostingRefusals(directives, [missingAmounts(1)], TRIP);
    expect(found.refused).toEqual([directives[0]]);
    expect(found.errors).toEqual([
      expect.objectContaining({
        code: "BOOK",
        message: STOCK,
        file: "main.bean",
        line: 7,
        severity: "error",
      }),
    ]);
  });

  it("replaces the engine's errors on the transaction, and no other", () => {
    const directives = [trip(), fare()];
    const named = error(
      "BOOK",
      'interpolation failed: cannot infer currency for posting to account Liabilities:CardEur (2026-01-05, "trip")',
      null,
    );
    const engine = [
      missingAmounts(1),
      named,
      error("E1001", "Invalid reference to unknown account", 1),
      error("P0012", "syntax error", 1, "parse"),
      error("E3001", "Transaction does not balance", 9),
      error(
        "BOOK",
        'interpolation failed: cannot infer currency for posting to account Liabilities:CardUsd (2026-01-05, "fare")',
        null,
      ),
    ];
    const found = autoPostingRefusals(directives, engine, TRIP);
    expect(engine.filter(found.replaces)).toEqual(engine.slice(0, 3));
    expect(found.errors.filter(found.replaces)).toEqual([]);
  });

  it("refuses a posting with a currency and no number beside a blank one, on the first that leaves a number out", () => {
    // Stock reads `Assets:Bank  USD` as a posting of unknown number in the
    // USD group, not an auto posting; the auto posting joins the group, and
    // two numbers left out are one too many. It keeps the entry, booked
    // empty: not booked, and not uncategorized.
    const lunch = transaction("lunch", [
      amount("Expenses:Food", "10", "USD"),
      amount("Assets:Bank", "-10", "USD"),
    ]);
    const found = autoPostingRefusals(
      [lunch],
      [missingAmounts(1)],
      files(
        '2026-01-05 * "lunch"',
        "  Expenses:Food  10 USD",
        "  Assets:Bank  USD",
        "  Assets:Cash",
      ),
    );
    expect(found.refused).toEqual([lunch]);
    expect(found.uncategorized).toEqual([]);
    expect(found.errors).toEqual([
      expect.objectContaining({
        code: "BOOK",
        message: TOO_MANY("USD"),
        file: "main.bean",
        line: 3,
      }),
    ]);
    expect(found.replaces(missingAmounts(1))).toBe(true);

    // The blank posting first: stock reports it.
    const blankFirst = autoPostingRefusals(
      [lunch],
      [missingAmounts(1)],
      files(
        '2026-01-05 * "lunch"',
        "  Expenses:Food  10 USD",
        "  Assets:Cash",
        "  Assets:Bank  USD",
      ),
    );
    expect(blankFirst.errors.map(({ line }) => line)).toEqual([3]);
  });

  it("refuses two postings with a currency and no number in one group, with the engine's other E3002", () => {
    const lunch = transaction("lunch", [amount("Expenses:Food", "10", "USD")]);
    const engine = [
      error(
        "E3002",
        "Transaction has multiple postings with missing amounts in the same currency (2 in USD); at most one per currency is allowed",
        1,
      ),
      error(
        "BOOK",
        'interpolation failed: multiple postings missing amounts or with unresolved cost specs for currency USD (2 unknowns) (2026-01-05, "lunch")',
        null,
      ),
    ];
    const found = autoPostingRefusals(
      [lunch],
      engine,
      files(
        '2026-01-05 * "lunch"',
        "  Expenses:Food  10 USD",
        "  Assets:Bank  USD",
        "  Assets:Card  USD",
      ),
    );
    expect(found.refused).toEqual([lunch]);
    expect(found.errors.map(({ line, message }) => [line, message])).toEqual([
      [3, TOO_MANY("USD")],
    ]);
    expect(engine.filter(found.replaces)).toEqual(engine);
  });

  it("refuses a transaction whose every group fails, once per group in the order of their first postings", () => {
    // Stock's answer for this text: USD on the card, then EUR on the bank.
    const found = autoPostingRefusals(
      [
        transaction("lunch", [
          amount("Expenses:Food", "12", "USD"),
          amount("Expenses:Hotel", "50", "EUR"),
          amount("Assets:Bank", "-50", "EUR"),
          amount("Assets:Card", "-12", "USD"),
        ]),
      ],
      [missingAmounts(1, 3)],
      files(
        '2026-01-05 * "lunch"',
        "  Expenses:Food  12 USD",
        "  Expenses:Hotel  50 EUR",
        "  Assets:Bank  EUR",
        "  Assets:Card  USD",
        "  Assets:Cash",
      ),
    );
    expect(found.errors.map(({ line, message }) => [line, message])).toEqual([
      [5, TOO_MANY("USD")],
      [4, TOO_MANY("EUR")],
    ]);
  });

  it("leaves a transaction with another group to book to the rebooking", () => {
    // Stock books the EUR group, the blank leg taking its residual.
    const source = files(
      '2026-01-05 * "lunch"',
      "  Expenses:Food  12 USD",
      "    receipt: 1",
      "  Expenses:Hotel  50 EUR",
      "  Assets:Bank  USD",
      "  Assets:Cash",
    );
    const lunch = transaction("lunch", [
      amount("Expenses:Food", "12", "USD"),
      amount("Expenses:Hotel", "50", "EUR"),
      amount("Assets:Bank", "-12", "USD"),
      amount("Assets:Cash", "-50", "EUR"),
    ]);
    const refused = autoPostingRefusals([lunch], [missingAmounts(1)], source);
    expect(refused.refused).toEqual([]);
    expect(refused.replaces(missingAmounts(1))).toBe(false);

    const partly = partlyUnfilled([missingAmounts(1)], source);
    expect(
      partly?.transactions.map(({ postings, failed }) =>
        postings
          .filter((posting) => failed.has(posting))
          .map(({ line }) => line),
      ),
    ).toEqual([[2, 5]]);
    expect(
      partly?.errors.map(({ line, message, code }) => [line, code, message]),
    ).toEqual([[5, "BOOK", TOO_MANY("USD")]]);
    expect(partlyUnfilled([missingAmounts(1)], files(...LUNCH))).toBe(
      undefined,
    );
  });

  it.each([
    ["a price and no units", "  Assets:Bank  @ 1.1 EUR"],
    ["a cost that leaves its number out", "  Assets:Inv  5 QAX {USD}"],
    ["a cost that leaves its currency out", "  Assets:Bank  USD {10}"],
    ["a price that leaves its number out", "  Assets:Bank  USD @ EUR"],
    ["a currency stock infers", "  Assets:Inv  -5 QAX {}"],
  ])("leaves %s beside a blank posting to the engine", (_name, line) => {
    const source = files(...LUNCH.slice(0, 2), line, ...LUNCH.slice(2));
    const found = autoPostingRefusals(
      [transaction("lunch", [amount("Expenses:Food", "10", "USD")])],
      [missingAmounts(1)],
      source,
    );
    expect(found.refused).toEqual([]);
    expect(partlyUnfilled([missingAmounts(1)], source)).toBe(undefined);
  });

  it("tells twins apart by the units they write, where the engine drops a posting it fills nothing into", () => {
    // The engine books the bank against the first lunch's residual and drops
    // the cash leg: both lunches book Food and Bank.
    const source = files(
      '2026-01-05 * "lunch"',
      "  Expenses:Food  12 USD",
      "  Assets:Bank  USD",
      "  Assets:Cash",
      "",
      '2026-01-05 * "lunch"',
      "  Expenses:Food  7 USD",
      "  Assets:Bank",
    );
    const twins = [
      transaction("lunch", [
        amount("Expenses:Food", "12.00", "USD"),
        amount("Assets:Bank", "-12", "USD"),
      ]),
      transaction("lunch", [
        amount("Expenses:Food", "7", "USD"),
        amount("Assets:Bank", "-7", "USD"),
      ]),
    ];
    const found = autoPostingRefusals(twins, [missingAmounts(1)], source);
    expect(found.refused).toEqual([twins[0]]);
    expect(found.errors.map(({ line }) => line)).toEqual([3]);

    // Twins that write the same units cannot be told apart.
    const same = autoPostingRefusals(
      [twins[0]!, { ...twins[0]! }],
      [missingAmounts(1)],
      files(
        ...source["main.bean"].split("\n").slice(0, 5),
        '2026-01-05 * "lunch"',
        "  Expenses:Food  12 USD",
        "  Assets:Bank",
      ),
    );
    expect(same.refused).toEqual([]);
  });

  it("tells twins of one date and narration apart by their accounts and units", () => {
    const source = files(
      '2026-01-05 * "lunch"',
      "  Expenses:Food  10 USD",
      "  Expenses:Food  5 EUR",
      "  Assets:Bank",
      "  Assets:Cash",
      "",
      '2026-01-05 * "lunch"',
      "  Expenses:Food  7 USD",
      "  Assets:Bank",
      "  Assets:Cash",
    );
    // As the engine books them: each blank leg of the first against one
    // currency's residual, neither of the second's.
    const both = [
      transaction("lunch", [
        amount("Expenses:Food", "10", "USD"),
        amount("Expenses:Food", "5", "EUR"),
        amount("Assets:Bank", "-10", "USD"),
        amount("Assets:Cash", "-5", "EUR"),
      ]),
      transaction("lunch", [
        amount("Expenses:Food", "7", "USD"),
        { account: "Assets:Bank" } as Posting,
        { account: "Assets:Cash" } as Posting,
      ]),
    ];
    const refused = autoPostingRefusals(
      both,
      [missingAmounts(1), missingAmounts(7)],
      source,
    );
    expect(refused.refused).toEqual(both);
    expect(refused.errors.map(({ line }) => line)).toEqual([5, 10]);

    // The second lunch books in stock; the first is the one with its accounts.
    const one = files(...source["main.bean"].split("\n").slice(0, -1));
    const bookError = error(
      "BOOK",
      'interpolation failed: cannot infer currency for posting to account Assets:Bank (2026-01-05, "lunch")',
      null,
    );
    const first = autoPostingRefusals(
      [...both],
      [missingAmounts(1), bookError],
      one,
    );
    expect(first.refused).toEqual([both[0]]);
    expect(first.errors.map(({ line }) => line)).toEqual([5]);
    expect(first.replaces(missingAmounts(1))).toBe(true);
    // It may name the other lunch: it stays.
    expect(first.replaces(bookError)).toBe(false);

    // Twins whose text writes the same accounts and units cannot be told
    // apart.
    const same = autoPostingRefusals(
      [both[0]!, { ...both[0]! }],
      [missingAmounts(1)],
      files(
        ...source["main.bean"].split("\n").slice(0, 6),
        '2026-01-05 * "lunch"',
        "  Expenses:Food  10 USD",
        "  Expenses:Food  5 EUR",
        "  Assets:Bank  -10 USD",
        "  Assets:Cash",
      ),
    );
    expect(same.refused).toEqual([]);
    expect(same.errors).toEqual([]);
  });

  it("reads nothing without the engine's error", () => {
    const found = autoPostingRefusals([trip()], [], TRIP);
    expect(found.refused).toEqual([]);
    expect(found.replaces(missingAmounts(1))).toBe(false);
  });
});

/**
 * w31-routine/220: stock 3.2.3's answers for each text below (`bean-check`); the
 * engine books each one without an error, the price left out with no price.
 */
describe("a price with no number at a cost beside a second number left out", () => {
  const atCost = (
    account: string,
    number: string,
    currency: string,
    price?: string,
  ): Posting =>
    ({
      account,
      units: { number, currency },
      cost: {
        number: { kind: "per_unit", value: "5.00" },
        currency: "USD",
        date: "2026-01-05",
      },
      ...(price === undefined
        ? {}
        : { price: { number: price, currency: "USD" } }),
    }) as Posting;
  const buy = (...postings: Posting[]) => transaction("buy", postings);
  const header = '2026-01-05 * "buy"';
  /** The rules over `lines`, booked as `directives`, with the engine's `errors`. */
  const check = (
    lines: string[],
    directives: DirectiveJson[],
    errors: BeancountError[] = [],
  ) => {
    const source = files(...lines);
    const found = autoPostingRefusals(directives, errors, source);
    return {
      refused: found.refused,
      errors: found.errors.map(({ line, code, message }) => [
        line,
        code,
        message,
      ]),
      covers: found.covers,
      partly: partlyUnfilled(errors, source),
    };
  };
  const BOUGHT = buy(
    atCost("Assets:Inv", "10", "QAV"),
    amount("Assets:Bank", "-50.00", "USD"),
  );

  it.each([
    ["a blank leg", "  Assets:Inv  10 QAV {5.00 USD} @ USD", "  Assets:Bank"],
    [
      "a leg with a currency and no number",
      "  Assets:Inv  10 QAV {5.00 USD} @ USD",
      "  Assets:Bank  USD",
    ],
    [
      "its units left out",
      "  Assets:Inv  QAV {5.00 USD} @ USD",
      "  Assets:Bank  -50.00 USD",
    ],
    [
      "a date in the cost and a blank leg",
      "  Assets:Inv  10 QAV {5.00 USD, 2026-01-01} @ USD",
      "  Assets:Bank",
    ],
    [
      "a compound cost and a blank leg",
      "  Assets:Inv  10 QAV {5.00 # 1.00 USD} @ USD",
      "  Assets:Bank",
    ],
    [
      "a cost and a price in two currencies and a blank leg",
      "  Assets:Inv  10 QAV {5.00 USD} @ EUR",
      "  Assets:Bank",
    ],
  ])(
    "books none of a buy with %s, stock's one error on the posting",
    (_name, posting, leg) => {
      const found = check([header, posting, leg], [BOUGHT]);
      expect(found.refused).toEqual([BOUGHT]);
      expect(found.errors).toEqual([[2, "BOOK", TOO_MANY("USD")]]);
      expect(found.partly).toBe(undefined);
    },
  );

  it("reports a second such price once, on the first", () => {
    const two = buy(
      atCost("Assets:Inv", "1", "QAV"),
      atCost("Assets:Inv", "1", "QAV"),
      amount("Assets:Bank", "-10.00", "USD"),
    );
    const found = check(
      [
        header,
        "  Assets:Inv  1 QAV {5.00 USD} @ USD",
        "  Assets:Inv  1 QAV {5.00 USD} @@ USD",
        "  Assets:Bank  -10.00 USD",
      ],
      [two],
    );
    expect(found.refused).toEqual([two]);
    expect(found.errors).toEqual([[2, "BOOK", TOO_MANY("USD")]]);
  });

  it("puts stock's error on the blank leg where it comes first", () => {
    const found = check(
      [header, "  Assets:Bank", "  Assets:Inv  10 QAV {5.00 USD} @ USD"],
      [BOUGHT],
    );
    expect(found.errors).toEqual([[2, "BOOK", TOO_MANY("USD")]]);
  });

  it("covers the ledger's errors on the refused postings, and no other line", () => {
    const found = check(
      [
        header,
        "  Assets:Inv  10 QAV {5.00 USD} @ USD",
        "  Assets:Bank",
        "",
        '2026-01-06 * "sell"',
        "  Assets:Inv  -10 QAV {5.00 USD} @ USD",
        "  Assets:Bank  50.00 USD",
      ],
      [
        BOUGHT,
        transaction(
          "sell",
          [
            atCost("Assets:Inv", "-10", "QAV"),
            amount("Assets:Bank", "50.00", "USD"),
          ],
          "2026-01-06",
        ),
      ],
    );
    expect(found.refused).toEqual([BOUGHT]);
    const priceAtCost = (line: number) =>
      error(
        "PRICE_AT_COST",
        "Cannot infer price for postings with units held at cost",
        line,
      );
    expect([1, 2, 3, 6].map((line) => found.covers(priceAtCost(line)))).toEqual(
      [false, true, true, false],
    );
  });

  it("keeps another group booked: a EUR fee the blank leg fills", () => {
    const fee = buy(
      atCost("Assets:Inv", "10", "QAV"),
      amount("Assets:Bank", "-50.00", "USD"),
      amount("Assets:Eur", "-3.00", "EUR"),
      amount("Expenses:Fee", "3.00", "EUR"),
    );
    const found = check(
      [
        header,
        "  Assets:Inv  10 QAV {5.00 USD} @ USD",
        "  Assets:Bank",
        "  Assets:Eur  -3.00 EUR",
        "  Expenses:Fee  3.00 EUR",
      ],
      [fee],
    );
    expect(found.refused).toEqual([]);
    expect(
      found.partly?.transactions.map(({ postings, failed }) =>
        postings
          .filter((posting) => failed.has(posting))
          .map(({ line }) => line),
      ),
    ).toEqual([[2]]);
    expect(
      found.partly?.errors.map(({ line, message }) => [line, message]),
    ).toEqual([[2, TOO_MANY("USD")]]);
  });

  it("fails a sale of `{}` with a blank leg: the sale leaves no cost number out either way", () => {
    const sale = transaction("sell", [
      atCost("Assets:Inv", "-5", "QAR"),
      amount("Assets:Bank", "50.00", "USD"),
    ]);
    const found = check(
      ['2026-01-05 * "sell"', "  Assets:Inv  -5 QAR {} @ USD", "  Assets:Bank"],
      [sale],
    );
    expect(found.errors).toEqual([[2, "BOOK", TOO_MANY("USD")]]);
  });

  it.each([
    [
      "a price left out alone, which stock says it cannot infer",
      "  Assets:Inv  10 QAV {5.00 USD} @ USD",
      "  Assets:Bank  -50.00 USD",
    ],
    [
      "a cost that leaves its number out, which a buy leaves out and a sale does not: the text does not tell them apart",
      "  Assets:Inv  10 QAV {USD} @ USD",
      "  Assets:Bank  -50.00 USD",
    ],
    [
      "a `@@` price beside units left out, which stock's parser drops",
      "  Assets:Inv  QAV {5.00 USD} @@ USD",
      "  Assets:Bank  -50.00 USD",
    ],
    [
      "a price left out without a cost beside a blank leg",
      "  Assets:Eur  100.00 EUR @ USD",
      "  Assets:Bank",
    ],
  ])("leaves %s to the other rules", (_name, posting, leg) => {
    const found = check([header, posting, leg], [BOUGHT]);
    expect(found.refused).toEqual([]);
    expect(found.partly).toBe(undefined);
  });

  it("leaves a group whose sale the engine could not match to its refusal", () => {
    // Stock refuses the sale before it fills a number.
    const sale = transaction("sell", [
      atCost("Assets:Inv", "-5", "QAR"),
      amount("Assets:Bank", "50.00", "USD"),
    ]);
    const found = check(
      [
        '2026-01-05 * "sell"',
        "  Assets:Inv  -5 QAR {12.00 USD} @ USD",
        "  Assets:Bank",
      ],
      [sale],
      [
        error(
          "BOOK",
          'No matching lot for QAR in Assets:Inv (2026-01-05, "sell")',
          null,
        ),
      ],
    );
    expect(found.refused).toEqual([]);
    expect(found.partly).toBe(undefined);
  });

  it("tells a twin that leaves its price out from one that writes it", () => {
    const priced = transaction("sell", [
      atCost("Assets:Inv", "-1", "QAR", "12"),
      amount("Assets:Bank", "12.00", "USD"),
    ]);
    // The engine fills the blank leg as the priced twin's.
    const unpriced = transaction("sell", [
      atCost("Assets:Inv", "-1", "QAR"),
      amount("Assets:Bank", "12.00", "USD"),
    ]);
    const found = check(
      [
        '2026-01-05 * "sell"',
        "  Assets:Inv  -1 QAR {10.00 USD} @ 12 USD",
        "  Assets:Bank  12.00 USD",
        "",
        '2026-01-05 * "sell"',
        "  Assets:Inv  -1 QAR {10.00 USD} @ USD",
        "  Assets:Bank",
      ],
      [priced, unpriced],
    );
    expect(found.refused).toEqual([unpriced]);
    expect(found.errors).toEqual([[6, "BOOK", TOO_MANY("USD")]]);
  });

  it("reads the text only where a file may leave a price out", () => {
    expect(
      mayLeaveGroupUnfilled(
        [],
        files(header, "  Assets:Inv  10 QAV {5 USD} @ USD"),
      ),
    ).toBe(true);
    expect(
      mayLeaveGroupUnfilled(
        [],
        files(header, "  Assets:Inv  10 QAV {5 USD} @ 6 USD", "  Assets:Bank"),
      ),
    ).toBe(false);
    expect(mayLeaveGroupUnfilled([missingAmounts(1)], files(...LUNCH))).toBe(
      true,
    );
  });
});
