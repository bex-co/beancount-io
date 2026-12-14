import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import {
  costCurrencyRefusals,
  mayLeaveCostCurrencyUnsettled,
  withCostCurrencies,
  withHeldCostCurrencies,
} from "../cost-currency";
import { parseableFiles } from "../parseable-files";

/**
 * w31-routine/198: a sale written without its lot's currency (`{} @ 25 USD`) matched
 * lots in every cost currency on rustledger 0.24, so with one lot bought in
 * EUR and one in USD a FIFO sale for USD took the EUR lot, where stock's
 * `categorize_by_currency` gives the cost the price's currency first. The
 * answers here are stock 3.2.3's on the same text; the live engine run is
 * `scripts/cost-currency-inference.ts`.
 */
const HEAD = [
  '2026-01-01 open Assets:Broker "FIFO"',
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Assets:Eur",
  "2026-01-01 open Income:Gains",
  "",
  '2026-02-01 * "buy eur"',
  "  Assets:Broker  5 QAS {10 EUR}",
  "  Assets:Eur  -50 EUR",
  "",
  '2026-02-02 * "buy usd"',
  "  Assets:Broker  5 QAS {30 USD}",
  "  Assets:Cash  -150 USD",
  "",
];

/** A ledger whose last transaction is `sale`, a header line and its postings. */
const ledger = (...sale: string[]): string =>
  [...HEAD, '2026-03-01 * "sell"', ...sale].join("\n");

/** The posting line of `ledger(...)` at `line`, after the rewrite. */
const rewritten = (source: string, line: number): string =>
  withCostCurrencies(source).split("\n")[line - 1]!;

describe("withCostCurrencies", () => {
  it("writes the price's currency into a cost spec that leaves it out", () => {
    const source = ledger(
      "  Assets:Broker  -3 QAS {} @ 25 USD",
      "  Assets:Cash  75 USD",
      "  Income:Gains",
    );
    expect(rewritten(source, 15)).toBe(
      "  Assets:Broker  -3 QAS {USD} @ 25 USD",
    );
    expect(withCostCurrencies(source).split("\n")).toHaveLength(
      source.split("\n").length,
    );
  });

  it("puts the currency after a number, and first before a date or a label", () => {
    const sale = (spec: string, price = "@ 12 USD") =>
      rewritten(
        ledger(
          `  Assets:Broker  -3 QAS ${spec} ${price}`,
          "  Assets:Cash  36 USD",
          "  Income:Gains",
        ),
        15,
      );
    expect(sale("{10}")).toBe("  Assets:Broker  -3 QAS {10 USD} @ 12 USD");
    expect(sale("{(5*2)}")).toBe(
      "  Assets:Broker  -3 QAS {(5*2) USD} @ 12 USD",
    );
    expect(sale("{2026-02-01}")).toBe(
      "  Assets:Broker  -3 QAS {USD, 2026-02-01} @ 12 USD",
    );
    expect(sale('{"lot, a"}')).toBe(
      '  Assets:Broker  -3 QAS {USD, "lot, a"} @ 12 USD',
    );
    expect(sale('{10, "a"}')).toBe(
      '  Assets:Broker  -3 QAS {10 USD, "a"} @ 12 USD',
    );
    expect(sale("{{30}}")).toBe("  Assets:Broker  -3 QAS {{30 USD}} @ 12 USD");
    expect(sale("{}", "@@ 36 USD")).toBe(
      "  Assets:Broker  -3 QAS {USD} @@ 36 USD",
    );
  });

  // w31-routine/583: BRACED must step over quoted lot labels containing `}`,
  // `{`, `\"`, `#`, and `,`, and MAY_LEAVE_PRICE_OUT must match after them.
  it("steps over quoted lot labels containing braces, escaped quotes, hashes, and commas (w31-routine/583)", () => {
    const sale = (spec: string, price = "@ 110 USD") =>
      rewritten(
        ledger(
          `  Assets:Broker  -1 QAS ${spec} ${price}`,
          "  Assets:Cash  110 USD",
          "  Income:Gains",
        ),
        15,
      );
    expect(sale('{"LOT}1"}')).toBe(
      '  Assets:Broker  -1 QAS {USD, "LOT}1"} @ 110 USD',
    );
    expect(sale('{"a{b"}')).toBe(
      '  Assets:Broker  -1 QAS {USD, "a{b"} @ 110 USD',
    );
    expect(sale('{"a{LOT"}')).toBe(
      '  Assets:Broker  -1 QAS {USD, "a{LOT"} @ 110 USD',
    );
    expect(sale('{"a\\"}b"}')).toBe(
      '  Assets:Broker  -1 QAS {USD, "a\\"}b"} @ 110 USD',
    );
    expect(sale('{"LOT\\"}1"}')).toBe(
      '  Assets:Broker  -1 QAS {USD, "LOT\\"}1"} @ 110 USD',
    );
    expect(sale('{"LOT\\\\"}')).toBe(
      '  Assets:Broker  -1 QAS {USD, "LOT\\\\"} @ 110 USD',
    );
    expect(sale('{"LOT}1", 100}')).toBe(
      '  Assets:Broker  -1 QAS {"LOT}1", 100 USD} @ 110 USD',
    );
    expect(sale('{{"LOT}1", 100}}')).toBe(
      '  Assets:Broker  -1 QAS {{"LOT}1", 100 USD}} @ 110 USD',
    );
    expect(sale('{"LOT}1#a,b"}')).toBe(
      '  Assets:Broker  -1 QAS {USD, "LOT}1#a,b"} @ 110 USD',
    );
    // Settled by the transaction's other leg (no price).
    expect(
      rewritten(
        ledger(
          '  Assets:Broker  -1 QAS {"LOT}1"}',
          "  Assets:Cash  110 USD",
          "  Income:Gains",
        ),
        15,
      ),
    ).toBe('  Assets:Broker  -1 QAS {USD, "LOT}1"}');
    // An unclosed `{` in a header narration on the line above never swallows
    // the next line's braced cost spec.
    const withBracedHeader = [
      ...HEAD,
      '2026-03-01 * "sell {LOT"',
      '  Assets:Broker  -1 QAS {"LOT}1"} @ 110 USD',
      "  Assets:Cash  110 USD",
      "  Income:Gains",
    ].join("\n");
    expect(rewritten(withBracedHeader, 15)).toBe(
      '  Assets:Broker  -1 QAS {USD, "LOT}1"} @ 110 USD',
    );
    // Bare prices after quoted labels with braces/escaped quotes still pass
    // MAY_LEAVE_PRICE_OUT and get the cost's currency.
    expect(sale('{100 USD, "LOT}1"}', "@ 110.00")).toBe(
      '  Assets:Broker  -1 QAS {100 USD, "LOT}1"} @ 110.00 USD',
    );
    expect(sale('{100 USD, "a{b"}', "@ 110.00")).toBe(
      '  Assets:Broker  -1 QAS {100 USD, "a{b"} @ 110.00 USD',
    );
    expect(sale('{100 USD, "a\\"}b"}', "@ 110.00")).toBe(
      '  Assets:Broker  -1 QAS {100 USD, "a\\"}b"} @ 110.00 USD',
    );
    expect(sale('{"LOT}1"}', "@ 110.00")).toBe(
      '  Assets:Broker  -1 QAS {USD, "LOT}1"} @ 110.00 USD',
    );
    // Plain cost specs that already name a currency beside quoted braces stay
    // on the fast path unchanged.
    for (const writtenSpec of [
      '{100 USD, "LOT}1"}',
      '{100 USD, "a{b"}',
      '{100 USD, "a\\"}b"}',
      '{{100 USD, "LOT}1"}}',
    ]) {
      const clean = ledger(
        `  Assets:Broker  -1 QAS ${writtenSpec} @ 110 USD`,
        "  Assets:Cash  110 USD",
        "  Income:Gains",
      );
      expect(withCostCurrencies(clean)).toBe(clean);
      expect(
        mayLeaveCostCurrencyUnsettled({ "main.bean": clean }, "main.bean"),
      ).toBe(false);
    }
    // Unsettled cost spec with quoted `}` still enters refusal/holdings walk.
    const unsettledBrace = ledger(
      '  Assets:Broker  -1 QAS {"LOT}1"}',
      "  Assets:Cash  60 USD",
      "  Assets:Eur  50 EUR",
      "  Income:Gains",
    );
    expect(
      mayLeaveCostCurrencyUnsettled(
        { "main.bean": unsettledBrace },
        "main.bean",
      ),
    ).toBe(true);
  });

  it("takes the transaction's one other currency when this is its only posting of unknown currency", () => {
    const source = ledger(
      "  Assets:Broker  -3 QAS {}",
      "  Assets:Cash  75 USD",
      "  Income:Gains",
    );
    expect(rewritten(source, 15)).toBe("  Assets:Broker  -3 QAS {USD}");
    // A price with no currency is no other currency, and takes the cost's
    // (w31-routine/300).
    expect(
      rewritten(
        ledger(
          "  Assets:Broker  -3 QAS {} @ 25",
          "  Assets:Cash  75 USD",
          "  Income:Gains",
        ),
        15,
      ),
    ).toBe("  Assets:Broker  -3 QAS {USD} @ 25 USD");
    // Metadata, comments and tags between postings change nothing.
    expect(
      withCostCurrencies(
        ledger(
          '  memo: "a {} in a string"',
          "  Assets:Broker  -3 QAS {}",
          "  ; a comment",
          "  Assets:Cash  75 USD",
        ),
      ).split("\n")[15],
    ).toBe("  Assets:Broker  -3 QAS {USD}");
  });

  it("leaves a cost neither rule settles, or one already written, as it is", () => {
    const unchanged = [
      // Two other currencies.
      ledger(
        "  Assets:Broker  -3 QAS {}",
        "  Assets:Cash  36 USD",
        "  Assets:Eur  10 EUR",
        "  Income:Gains",
      ),
      // Two postings of unknown currency.
      [
        '2026-02-01 * "buy"',
        "  Assets:Broker  5 QAS {10}",
        "  Assets:Broker  5 QAS {12}",
        "  Assets:Cash  -110 USD",
      ].join("\n"),
      // A units currency left out is unknown too.
      ledger("  Assets:Broker  -3 QAS {}", "  Assets:Cash  75"),
      // No other currency at all.
      ledger("  Assets:Broker  -3 QAS {}", "  Income:Gains"),
      // Written, merged, or not read as a posting.
      ledger("  Assets:Broker  -3 QAS {EUR} @ 25 USD", "  Assets:Cash  75 USD"),
      ledger("  Assets:Broker  -3 QAS {*} @ 25 USD", "  Assets:Cash  75 USD"),
      ledger("  Assets:Broker  -3 QAS {} @ 25 USD", "  Assets:Cash  75 USD ,"),
      // Not a transaction: a comment, a string, a skipped line.
      '; 2026-03-01 * "x"\n;  Assets:Broker  -3 QAS {} @ 25 USD',
      '2026-03-01 note Assets:Broker "-3 QAS {} @ 25 USD"',
    ];
    for (const source of unchanged) {
      expect(withCostCurrencies(source)).toBe(source);
    }
  });

  it("keeps a CRLF file's line breaks", () => {
    const source = ledger(
      "  Assets:Broker  -3 QAS {} @ 25 USD",
      "  Assets:Cash  75 USD",
    ).replace(/\n/gu, "\r\n");
    expect(withCostCurrencies(source)).toBe(source.replace("{} @", "{USD} @"));
  });

  it("runs before the total cost is written as a compound", () => {
    const source = ledger(
      "  Assets:Broker  -3 QAS {{90}} @ 25 USD",
      "  Assets:Cash  75 USD",
      "  Income:Gains",
    );
    expect(
      parseableFiles({ "main.bean": source }, "main.bean")["main.bean"]!.split(
        "\n",
      )[14],
    ).toBe("  Assets:Broker  -3 QAS {0 # 90 USD} @ 25 USD");
  });
});

/**
 * w31-routine/300: stock gives a price written without its currency on a posting at
 * cost the cost's currency (`booking_full.py:361-362`), so
 * `-3 QAR {100.00 USD} @ 120.00` sells at 120.00 USD. rustledger 0.24.0
 * dropped the price, and BQL, the journal and the capital gains read the sale
 * unpriced. The answers are stock 3.2.3's on the same text; the live engine
 * run is `scripts/bare-price-at-cost.ts`.
 */
describe("withCostCurrencies on a price that leaves its currency out at a cost", () => {
  const sale = (posting: string, ...legs: string[]) =>
    rewritten(
      ledger(
        posting,
        ...(legs.length > 0 ? legs : ["  Assets:Cash  360 USD"]),
        "  Income:Gains",
      ),
      15,
    );

  it("writes the cost's currency after the price's number, `@` and `@@`", () => {
    expect(sale("  Assets:Broker  -3 QAS {100.00 USD} @ 120.00")).toBe(
      "  Assets:Broker  -3 QAS {100.00 USD} @ 120.00 USD",
    );
    expect(sale("  Assets:Broker  -2 QAS {100.00 USD} @@ 250.00")).toBe(
      "  Assets:Broker  -2 QAS {100.00 USD} @@ 250.00 USD",
    );
    // A buy, a total cost, a cost with a date and a label, an expression.
    expect(sale("  Assets:Broker  2 QAS {110.00 USD} @ 110.00")).toBe(
      "  Assets:Broker  2 QAS {110.00 USD} @ 110.00 USD",
    );
    expect(sale("  Assets:Broker  -3 QAS {{300 EUR}} @ 120")).toBe(
      "  Assets:Broker  -3 QAS {{300 EUR}} @ 120 EUR",
    );
    expect(sale('  Assets:Broker  -3 QAS {10 USD, 2026-02-02, "a"} @ 12')).toBe(
      '  Assets:Broker  -3 QAS {10 USD, 2026-02-02, "a"} @ 12 USD',
    );
    expect(sale("  Assets:Broker  -3 QAS {10 USD}@(100 + 20)")).toBe(
      "  Assets:Broker  -3 QAS {10 USD}@(100 + 20) USD",
    );
    // A comment stays after it.
    expect(sale("  Assets:Broker  -3 QAS {10 USD} @ 1,200.00  ; broker")).toBe(
      "  Assets:Broker  -3 QAS {10 USD} @ 1,200.00 USD  ; broker",
    );
  });

  it("writes the currency the transaction gives a cost that leaves it out too", () => {
    expect(sale("  Assets:Broker  -3 QAS {} @ 120.00")).toBe(
      "  Assets:Broker  -3 QAS {USD} @ 120.00 USD",
    );
    expect(sale("  Assets:Broker  -3 QAS {2026-02-02} @@ 360")).toBe(
      "  Assets:Broker  -3 QAS {USD, 2026-02-02} @@ 360 USD",
    );
    // The account's lots settle the cost: the engine's booking tells it.
    const unsettled = ledger(
      "  Assets:Broker  -3 QAS {} @ 120.00",
      "  Assets:Cash  360 USD",
      "  Assets:Eur  10 EUR",
      "  Income:Gains",
    );
    expect(withCostCurrencies(unsettled)).toBe(unsettled);
    expect(
      mayLeaveCostCurrencyUnsettled({ "main.bean": unsettled }, "main.bean"),
    ).toBe(true);
  });

  it("keeps a CRLF file's line breaks and every line in its place", () => {
    const source = ledger(
      "  Assets:Broker  -3 QAS {100.00 USD} @ 120.00",
      "  Assets:Cash  360 USD",
    ).replace(/\n/gu, "\r\n");
    expect(withCostCurrencies(source)).toBe(
      source.replace("@ 120.00\r", "@ 120.00 USD\r"),
    );
  });

  it("leaves a price with no cost, no number or a currency, and a total stock drops", () => {
    const unchanged = [
      // No cost: the engine's interpolation matches stock.
      ledger("  Assets:Eur  100.00 EUR @ 1.10", "  Assets:Cash  -110.00 USD"),
      ledger("  Assets:Eur  100.00 EUR @ 1.10", "  Assets:Cash"),
      // A price with no number is stock's error (w31-routine/219).
      ledger("  Assets:Broker  -3 QAS {10 USD} @", "  Assets:Cash  30 USD"),
      ledger("  Assets:Broker  -3 QAS {10 USD} @ USD", "  Assets:Cash  30 USD"),
      // Written.
      ledger(
        "  Assets:Broker  -3 QAS {10 USD} @ 12 EUR",
        "  Assets:Cash  36 USD",
      ),
      // A `@@` on a posting with no units, which stock's parser drops.
      ledger("  Assets:Broker  {10 USD} @@ 36", "  Assets:Cash  36 USD"),
      // A price no rule of the text settles: the account's lots do.
      ledger(
        "  Assets:Broker  -3 QAS {} @ 12",
        "  Assets:Cash  36 USD",
        "  Assets:Eur  10 EUR",
      ),
    ];
    for (const source of unchanged) {
      expect(withCostCurrencies(source)).toBe(source);
    }
    expect(
      mayLeaveCostCurrencyUnsettled(
        { "main.bean": ledger("  Assets:Broker  -3 QAS {10 USD} @ 12") },
        "main.bean",
      ),
    ).toBe(false);
  });
});

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const lot = (units: string, number: string, currency: string, date: string) =>
  ({
    account: "Assets:Broker",
    units: { number: units, currency: "QAS" },
    cost: { number: { kind: "per_unit", value: number }, currency, date },
  }) as Posting;
const cash = (number: string, currency: string, account = "Assets:Cash") =>
  ({ account, units: { number, currency } }) as Posting;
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

const BUYS = [
  transaction("2026-02-01", "buy eur", [
    lot("5", "10", "EUR", "2026-02-01"),
    cash("-50", "EUR", "Assets:Eur"),
  ]),
  transaction("2026-02-02", "buy usd", [
    lot("5", "30", "USD", "2026-02-02"),
    cash("-150", "USD"),
  ]),
];

/** The sale against a USD and a EUR leg, as the engine books it: the EUR lot. */
const SPLIT_SOURCE = ledger(
  "  Assets:Broker  -3 QAS {}",
  "  Assets:Cash  36 USD",
  "  Assets:Eur  10 EUR",
  "  Income:Gains",
);
const SPLIT_SALE = transaction("2026-03-01", "sell", [
  lot("-3", "10", "EUR", "2026-02-01"),
  cash("36", "USD"),
  cash("10", "EUR", "Assets:Eur"),
  cash("20", "EUR", "Income:Gains"),
  cash("-36", "USD", "Income:Gains"),
]);

const error = (line: number, message: string): BeancountError => ({
  message,
  code: "E3001",
  phase: "validate",
  hint: null,
  file: "main.bean",
  line,
  column: 1,
  end_line: null,
  end_column: null,
  severity: "error",
});

const refusals = (
  source: string,
  directives: DirectiveJson[],
  errors: BeancountError[] = [],
  unbooked: DirectiveJson[] = [],
) =>
  costCurrencyRefusals(
    directives,
    errors,
    { "main.bean": source },
    "main.bean",
    new Set(unbooked),
  );

describe("costCurrencyRefusals", () => {
  it("refuses a cost no rule settles when the account holds two cost currencies, on the posting's line", () => {
    const engineError = error(
      14,
      "Transaction does not balance: residual 1 EUR",
    );
    const found = refusals(SPLIT_SOURCE, [...BUYS, SPLIT_SALE], [engineError]);
    expect(
      found.errors.map((error) => [error.file, error.line, error.message]),
    ).toEqual([["main.bean", 15, "Failed to categorize posting 1"]]);
    expect(found.refused).toEqual([SPLIT_SALE]);
    // Stock refuses it before it books, so the engine's errors on it go.
    expect([...found.replaced]).toEqual([engineError]);
  });

  it("refuses each such posting of a buy into an account holding nothing", () => {
    const source = [
      '2026-01-01 open Assets:Broker "FIFO"',
      "2026-01-01 open Assets:Cash",
      "",
      '2026-02-01 * "buy"',
      "  Assets:Broker  5 QAS {10}",
      "  Assets:Broker  5 QAS {12}",
      "  Assets:Cash  -110 USD",
    ].join("\n");
    const buy = transaction("2026-02-01", "buy", [
      lot("5", "10", "USD", "2026-02-01"),
      lot("5", "12", "USD", "2026-02-01"),
      cash("-110", "USD"),
    ]);
    expect(
      mayLeaveCostCurrencyUnsettled({ "main.bean": source }, "main.bean"),
    ).toBe(true);
    const found = refusals(source, [buy]);
    expect(found.errors.map((error) => [error.line, error.message])).toEqual([
      [5, "Failed to categorize posting 1"],
      [6, "Failed to categorize posting 2"],
    ]);
    expect(found.refused).toEqual([buy]);
  });

  it("lets the account's one cost currency settle it, as the engine's match does", () => {
    const usdOnly = [BUYS[1]!];
    const sale = transaction("2026-03-01", "sell", [
      lot("-3", "30", "USD", "2026-02-02"),
      cash("36", "USD"),
      cash("10", "EUR", "Assets:Eur"),
      cash("44", "USD", "Income:Gains"),
      cash("-10", "EUR", "Income:Gains"),
    ]);
    expect(refusals(SPLIT_SOURCE, [...usdOnly, sale]).errors).toEqual([]);
  });

  it("counts a lot sold out, and leaves out a transaction already refused", () => {
    const soldOut = transaction("2026-02-03", "sell eur", [
      lot("-5", "10", "EUR", "2026-02-01"),
      cash("50", "EUR", "Assets:Eur"),
    ]);
    expect(
      refusals(SPLIT_SOURCE, [...BUYS, soldOut, SPLIT_SALE]).errors,
    ).toEqual([]);
    expect(
      refusals(SPLIT_SOURCE, [...BUYS, soldOut, SPLIT_SALE], [], [soldOut])
        .refused,
    ).toEqual([SPLIT_SALE]);
  });

  it("leaves a sale its text cannot tell from a twin as the engine booked it", () => {
    const twin =
      SPLIT_SOURCE + "\n\n" + SPLIT_SOURCE.split("\n").slice(13).join("\n");
    const sales = [SPLIT_SALE, { ...SPLIT_SALE }];
    expect(refusals(twin, [...BUYS, ...sales])).toEqual({
      errors: [],
      unresolved: new Set(),
      refused: [],
      replaced: new Set(),
    });
  });

  it("reads nothing for a ledger whose text settles every cost currency", () => {
    const source = ledger(
      "  Assets:Broker  -3 QAS {} @ 25 USD",
      "  Assets:Cash  75 USD",
      "  Income:Gains",
    );
    expect(
      mayLeaveCostCurrencyUnsettled({ "main.bean": source }, "main.bean"),
    ).toBe(false);
    expect(refusals(source, [...BUYS]).errors).toEqual([]);
  });
});

/**
 * w31-routine/202: stock gives a cost spec its account's one cost currency when
 * neither its price nor the transaction's one other currency settles it. Of
 * two buys `{20}` and `{22}` against a USD leg into an account holding a EUR
 * lot, both are EUR lots, and the transaction does not balance. The engine
 * took the USD leg's currency.
 */
describe("withHeldCostCurrencies", () => {
  const SOURCE = [
    '2026-01-01 open Assets:Broker "FIFO"',
    "2026-01-01 open Assets:Cash",
    "2026-01-01 open Assets:Eur",
    "",
    '2026-02-01 * "buy eur"',
    "  Assets:Broker  1 QAS {10 EUR}",
    "  Assets:Eur  -10 EUR",
    "",
    '2026-02-02 * "two buys"',
    "  Assets:Broker  1 QAS {20}",
    "  Assets:Broker  1 QAS {22}",
    "  Assets:Cash  -42 USD",
  ].join("\n");
  const buyEur = transaction("2026-02-01", "buy eur", [
    lot("1", "10", "EUR", "2026-02-01"),
    cash("-10", "EUR", "Assets:Eur"),
  ]);
  const twoBuys = (currency: string | undefined) =>
    transaction("2026-02-02", "two buys", [
      { ...lot("1", "20", "USD", "2026-02-02"), cost: { currency } } as Posting,
      { ...lot("1", "22", "USD", "2026-02-02"), cost: { currency } } as Posting,
      cash("-42", "USD"),
    ]);
  const held = (
    source: string,
    directives: DirectiveJson[],
    errors: BeancountError[] = [],
  ) =>
    withHeldCostCurrencies(
      { directives, errors },
      { "main.bean": source },
      "main.bean",
    )?.["main.bean"];

  it("writes the account's one cost currency into each buy the engine booked in another", () => {
    const written = held(SOURCE, [buyEur, twoBuys("USD")])!;
    expect(written.split("\n").slice(9, 11)).toEqual([
      "  Assets:Broker  1 QAS {20 EUR}",
      "  Assets:Broker  1 QAS {22 EUR}",
    ]);
    expect(written.split("\n")).toHaveLength(SOURCE.split("\n").length);
  });

  it("leaves the source as it is when the engine took the account's currency", () => {
    expect(held(SOURCE, [buyEur, twoBuys("EUR")])).toBeUndefined();
  });

  it("writes it where the engine took none, failing a buy that an auto posting balances", () => {
    const source = SOURCE.replace(
      "  Assets:Broker  1 QAS {22}\n  Assets:Cash  -42 USD",
      "  Assets:Eur",
    );
    const failed = transaction("2026-02-02", "two buys", [
      { ...lot("1", "20", "USD", "2026-02-02"), cost: {} } as Posting,
      { account: "Assets:Eur" } as Posting,
    ]);
    expect(held(source, [buyEur, failed])!.split("\n")[9]).toBe(
      "  Assets:Broker  1 QAS {20 EUR}",
    );
  });

  it("leaves a buy into an account holding no lots, which stock refuses", () => {
    expect(held(SOURCE, [twoBuys("USD")])).toBeUndefined();
  });

  it("writes the lots' currency into a price that leaves it out with the cost, though the engine took that currency (w31-routine/300)", () => {
    const source = [
      SOURCE.split("\n").slice(0, 8).join("\n"),
      '2026-02-02 * "sell"',
      "  Assets:Broker  -1 QAS {} @ 12 ; mid",
      "  Assets:Cash  12 USD",
      "  Assets:Eur  -10 EUR",
      "  Income:Gains",
    ].join("\n");
    const sold = transaction("2026-02-02", "sell", [
      lot("-1", "10", "EUR", "2026-02-01"),
      cash("12", "USD"),
      cash("-10", "EUR", "Assets:Eur"),
      cash("10", "EUR", "Income:Gains"),
      cash("-12", "USD", "Income:Gains"),
    ]);
    // The engine dropped the price and took the EUR lot, the only one.
    expect(held(source, [buyEur, sold])!.split("\n")[9]).toBe(
      "  Assets:Broker  -1 QAS {EUR} @ 12 EUR ; mid",
    );
    // The account's lots in two currencies settle neither.
    const buyUsd = transaction("2026-02-01", "buy usd", [
      lot("1", "30", "USD", "2026-02-01"),
      cash("-30", "USD"),
    ]);
    expect(held(source, [buyEur, buyUsd, sold])).toBeUndefined();
  });

  it("counts the lots in the currency it gives them for a later buy", () => {
    const source = [
      SOURCE,
      "",
      '2026-02-03 * "two more"',
      "  Assets:Broker  1 QAS {5}",
      "  Assets:Broker  1 QAS {6}",
      "  Assets:Cash  -11 USD",
    ].join("\n");
    const twoMore = transaction("2026-02-03", "two more", [
      lot("1", "5", "USD", "2026-02-03"),
      lot("1", "6", "USD", "2026-02-03"),
      cash("-11", "USD"),
    ]);
    // Booked as the engine took them, in USD, the account would hold two
    // currencies, and the later buy no single one.
    const written = held(source, [buyEur, twoBuys("USD"), twoMore])!;
    expect(written.split("\n").slice(13, 16)).toEqual([
      '2026-02-03 * "two more"',
      "  Assets:Broker  1 QAS {5 EUR}",
      "  Assets:Broker  1 QAS {6 EUR}",
    ]);
  });
});

describe("costCurrencyRefusals after a cost the account's lots settle", () => {
  it("still counts a lot the same transaction writes in another currency", () => {
    // `{12}` takes the USD the account holds; the `{20 EUR}` beside it is
    // a EUR lot all the same, so the auto-balanced buy after it has two
    // currencies to choose from, and stock refuses it.
    const source = [
      '2026-01-01 open Assets:Broker "FIFO"',
      "2026-01-01 open Assets:Cash",
      "2026-01-01 open Assets:Eur",
      "",
      '2026-02-01 * "buy usd"',
      "  Assets:Broker  1 QAS {10 USD}",
      "  Assets:Cash  -10 USD",
      "",
      '2026-02-02 * "mixed"',
      "  Assets:Broker  5 QAS {12}",
      "  Assets:Broker  2 QAS {20 EUR}",
      "  Assets:Cash  -100 USD",
      "",
      '2026-02-03 * "auto"',
      "  Assets:Broker  3 QAS {10}",
      "  Assets:Eur",
    ].join("\n");
    const auto = transaction("2026-02-03", "auto", [
      lot("3", "10", "EUR", "2026-02-03"),
      cash("-30", "EUR", "Assets:Eur"),
    ]);
    const found = refusals(source, [
      transaction("2026-02-01", "buy usd", [
        lot("1", "10", "USD", "2026-02-01"),
        cash("-10", "USD"),
      ]),
      transaction("2026-02-02", "mixed", [
        lot("5", "12", "USD", "2026-02-02"),
        lot("2", "20", "EUR", "2026-02-02"),
        cash("-100", "USD"),
      ]),
      auto,
    ]);
    expect(found.errors.map((error) => [error.line, error.message])).toEqual([
      [15, "Failed to categorize posting 1"],
    ]);
    expect(found.refused).toEqual([auto]);
  });
});
