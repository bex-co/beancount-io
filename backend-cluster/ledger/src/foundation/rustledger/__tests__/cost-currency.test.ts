import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import {
  costCurrencyRefusals,
  mayLeaveCostCurrencyUnsettled,
  withCostCurrencies,
} from "../cost-currency";
import { parseableFiles } from "../parseable-files";

/**
 * w31/198: a sale written without its lot's currency (`{} @ 25 USD`) matched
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

  it("takes the transaction's one other currency when this is its only posting of unknown currency", () => {
    const source = ledger(
      "  Assets:Broker  -3 QAS {}",
      "  Assets:Cash  75 USD",
      "  Income:Gains",
    );
    expect(rewritten(source, 15)).toBe("  Assets:Broker  -3 QAS {USD}");
    // A price with no currency is no other currency, and takes the cost's.
    expect(
      rewritten(
        ledger(
          "  Assets:Broker  -3 QAS {} @ 25",
          "  Assets:Cash  75 USD",
          "  Income:Gains",
        ),
        15,
      ),
    ).toBe("  Assets:Broker  -3 QAS {USD} @ 25");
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
