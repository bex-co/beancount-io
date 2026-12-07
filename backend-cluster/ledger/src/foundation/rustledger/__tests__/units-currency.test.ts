import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import {
  costCurrencyRefusals,
  mayLeaveCostCurrencyUnsettled,
  withHeldCostCurrencies,
} from "../cost-currency";

/**
 * w31-routine/245: a posting written with a cost or a price and no units
 * (`Assets:Euro  @ 1.10 USD`, `Assets:Broker  {110.00 USD}`) takes its units
 * currency from the account's holdings before the transaction when they are
 * in exactly one currency, and stock refuses the transaction `Could not
 * resolve units currency` otherwise (`categorize_by_currency`,
 * `booking_full.py:435-447`). rustledger 0.24.0 gives the posting its price's
 * currency, or refuses the cost. The answers here are stock 3.2.3's on the
 * same text; the live engine run is `scripts/units-currency-inference.ts`.
 */
const HEAD = [
  "2026-01-01 open Assets:Euro",
  "2026-01-01 open Assets:Bank USD",
  "2026-01-01 open Assets:Broker",
  "2026-01-01 open Assets:Wallet",
  "",
  '2026-01-02 * "Buy euros"',
  "  Assets:Euro  50.00 EUR @ 1.10 USD",
  "  Assets:Bank",
  "",
  '2026-01-02 * "Buy fund"',
  "  Assets:Broker  5 QAVTI {100.00 USD}",
  "  Assets:Bank",
  "",
];

/** `HEAD`, then a transaction on 2026-01-03 whose header is line 14. */
const ledger = (narration: string, ...postings: string[]): string =>
  [...HEAD, `2026-01-03 * "${narration}"`, ...postings].join("\n");

type Posting = Extract<
  DirectiveJson,
  { type: "transaction" }
>["postings"][number];

const amount = (number: string, currency: string) => ({ number, currency });
const posting = (
  account: string,
  units: [string, string] | undefined,
  more: Partial<Posting> = {},
): Posting =>
  ({
    account,
    ...(units === undefined ? {} : { units: amount(...units) }),
    ...more,
  }) as Posting;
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
const lot = (
  units: string,
  number: string,
  date: string,
): Partial<Posting> => ({
  cost: {
    number: { kind: "per_unit", value: number },
    currency: "USD",
    date,
  },
  units: amount(units, "QAVTI"),
});

const BUY_EUR = transaction("2026-01-02", "Buy euros", [
  posting("Assets:Euro", ["50.00", "EUR"], { price: amount("1.10", "USD") }),
  posting("Assets:Bank", ["-55.00", "USD"]),
]);
const BUY_FUND = transaction("2026-01-02", "Buy fund", [
  posting("Assets:Broker", undefined, lot("5", "100.00", "2026-01-02")),
  posting("Assets:Bank", ["-500.00", "USD"]),
]);
const HELD = [BUY_EUR, BUY_FUND];

/** The engine's booking of a units-less buy: the price's currency. */
const priceBuy = (narration: string, account = "Assets:Euro") =>
  transaction("2026-01-03", narration, [
    posting(account, ["110.00", "USD"], { price: amount("1.10", "USD") }),
    posting("Assets:Bank", ["-110.00", "USD"]),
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

const files = (source: string) => ({ "main.bean": source });

/** The source lines {@link withHeldCostCurrencies} writes, from line 15. */
function written(
  source: string,
  directives: DirectiveJson[],
  errors: BeancountError[] = [],
): string[] | undefined {
  const found = withHeldCostCurrencies(
    { directives, errors },
    files(source),
    "main.bean",
  )?.["main.bean"];
  if (found === undefined) return undefined;
  expect(found.split("\n")).toHaveLength(source.split("\n").length);
  return found.split("\n").slice(14);
}

const refusals = (
  source: string,
  directives: DirectiveJson[],
  errors: BeancountError[] = [],
  unbooked: DirectiveJson[] = [],
) =>
  costCurrencyRefusals(
    directives,
    errors,
    files(source),
    "main.bean",
    new Set(unbooked),
  );

describe("a units currency left out at a cost or a price", () => {
  it("is read for a posting with no units, or a number alone, at a cost or a price", () => {
    const leaves = (...postings: string[]) =>
      mayLeaveCostCurrencyUnsettled(
        files(ledger("Buy more", ...postings)),
        "main.bean",
      );
    expect(leaves("  Assets:Euro  @ 1.10 USD", "  Assets:Bank  -110 USD")).toBe(
      true,
    );
    expect(leaves("  Assets:Broker  {110.00 USD}", "  Assets:Bank")).toBe(true);
    expect(leaves("  Assets:Euro  100 @ 1.10 USD", "  Assets:Bank")).toBe(true);
    expect(
      leaves("  ! Assets:Euro  (50 * 2) @ 1.10 USD", "  Assets:Bank"),
    ).toBe(true);
    // Written, a lone `@@` (stock's parser drops the price), or no cost or
    // price at all.
    expect(leaves("  Assets:Euro  EUR @ 1.10 USD", "  Assets:Bank")).toBe(
      false,
    );
    expect(leaves("  Assets:Euro  100 EUR @ 1.10 USD", "  Assets:Bank")).toBe(
      false,
    );
    expect(leaves("  Assets:Euro  @@ 110 USD", "  Assets:Bank  -110 USD")).toBe(
      false,
    );
    expect(leaves("  Assets:Euro  100", "  Assets:Bank  -110 USD")).toBe(false);
  });

  it("is written in front of the price or cost in the currency the account holds", () => {
    expect(
      written(
        ledger(
          "Buy more euros",
          "  Assets:Euro  @ 1.10 USD",
          "  Assets:Bank  -110.00 USD",
        ),
        [...HELD, priceBuy("Buy more euros")],
      ),
    ).toEqual(["  Assets:Euro  EUR  @ 1.10 USD", "  Assets:Bank  -110.00 USD"]);
    // After a number written without it.
    expect(
      written(
        ledger(
          "Buy more euros",
          "  Assets:Euro  100 @ 1.10 USD",
          "  Assets:Bank  -110.00 USD",
        ),
        [...HELD, priceBuy("Buy more euros")],
      ),
    ).toEqual([
      "  Assets:Euro  100 EUR @ 1.10 USD",
      "  Assets:Bank  -110.00 USD",
    ]);
    // The engine refuses the cost and fills no units: the lot's commodity.
    const costBuy = transaction("2026-01-03", "Buy more", [
      posting("Assets:Broker", undefined, {
        cost: {
          number: { kind: "per_unit", value: "110.00" },
          currency: "USD",
        },
      } as Partial<Posting>),
      posting("Assets:Bank", ["-550.00", "USD"]),
    ]);
    expect(
      written(
        ledger(
          "Buy more",
          "  Assets:Broker  {110.00 USD}",
          "  Assets:Bank  -550.00 USD",
        ),
        [...HELD, costBuy],
        [
          error(
            14,
            "interpolation failed: cannot interpolate the units number",
          ),
        ],
      ),
    ).toEqual([
      "  Assets:Broker  QAVTI  {110.00 USD}",
      "  Assets:Bank  -550.00 USD",
    ]);
  });

  it("writes nothing the engine booked in the account's currency, or that the holdings do not settle", () => {
    const source = ledger(
      "Buy more euros",
      "  Assets:Euro  @ 1.10 USD",
      "  Assets:Bank  -110.00 USD",
    );
    const asStock = transaction("2026-01-03", "Buy more euros", [
      posting("Assets:Euro", ["100", "EUR"], { price: amount("1.10", "USD") }),
      posting("Assets:Bank", ["-110.00", "USD"]),
    ]);
    expect(written(source, [...HELD, asStock])).toBeUndefined();
    // Nothing held, or no buy of euros before it.
    expect(written(source, [BUY_FUND, priceBuy("Buy more euros")])).toBe(
      undefined,
    );
  });

  it("refuses a transaction whose account holds nothing, on the posting's line, in place of the engine's errors", () => {
    const source = ledger(
      "Buy euros",
      "  Assets:Wallet  @ 1.00 USD",
      "  Assets:Bank  -100.00 USD",
    );
    const buy = transaction("2026-01-03", "Buy euros", [
      posting("Assets:Wallet", ["100.00", "USD"], {
        price: amount("1.00", "USD"),
      }),
      posting("Assets:Bank", ["-100.00", "USD"]),
    ]);
    const engineError = error(
      14,
      "Transaction does not balance: residual 1 USD",
    );
    const found = refusals(source, [...HELD, buy], [engineError]);
    expect(found.errors.map((error) => [error.line, error.message])).toEqual([
      [15, "Could not resolve units currency"],
    ]);
    expect([...found.unresolved]).toEqual(found.errors);
    expect(found.refused).toEqual([buy]);
    expect([...found.replaced]).toEqual([engineError]);
    // A cost into an empty account too.
    const wallet = transaction("2026-01-03", "Wallet", [
      posting("Assets:Wallet", undefined, {
        cost: { number: { kind: "per_unit", value: "10" }, currency: "USD" },
      } as Partial<Posting>),
      posting("Assets:Bank", ["-100.00", "USD"]),
    ]);
    expect(
      refusals(
        ledger(
          "Wallet",
          "  Assets:Wallet  {10 USD}",
          "  Assets:Bank  -100.00 USD",
        ),
        [...HELD, wallet],
      ).errors.map((error) => [error.line, error.message]),
    ).toEqual([[15, "Could not resolve units currency"]]);
  });

  it("refuses one whose account holds two currencies, or sold out its only one", () => {
    const source = ledger(
      "Buy more euros",
      "  Assets:Euro  @ 1.10 USD",
      "  Assets:Bank  -110.00 USD",
    );
    const pounds = transaction("2026-01-02", "Buy pounds", [
      posting("Assets:Euro", ["10.00", "GBP"], {
        price: amount("1.30", "USD"),
      }),
      posting("Assets:Bank", ["-13.00", "USD"]),
    ]);
    expect(
      refusals(source, [
        ...HELD,
        pounds,
        priceBuy("Buy more euros"),
      ]).errors.map((error) => error.message),
    ).toEqual(["Could not resolve units currency"]);
    const soldOut = transaction("2026-01-02", "Sell euros", [
      posting("Assets:Euro", ["-50.00", "EUR"], {
        price: amount("1.10", "USD"),
      }),
      posting("Assets:Bank", ["55.00", "USD"]),
    ]);
    expect(
      refusals(source, [...HELD, soldOut, priceBuy("Buy more euros")]).refused,
    ).toHaveLength(1);
    // The euros are held, at cost or not: the buy books in them.
    expect(
      refusals(source, [...HELD, priceBuy("Buy more euros")]).errors,
    ).toEqual([]);
  });

  it("counts no holding of a transaction already refused, or of its own engine booking", () => {
    const source = [
      ledger(
        "Buy euros",
        "  Assets:Wallet  @ 1.00 USD",
        "  Assets:Bank  -100.00 USD",
      ),
      "",
      '2026-01-04 * "Buy more"',
      "  Assets:Wallet  @ 1.00 USD",
      "  Assets:Bank  -100.00 USD",
    ].join("\n");
    const first = priceBuy("Buy euros", "Assets:Wallet");
    const second = {
      ...priceBuy("Buy more", "Assets:Wallet"),
      date: "2026-01-04",
    } as DirectiveJson;
    expect(
      refusals(source, [...HELD, first, second]).errors.map(
        (error) => error.line,
      ),
    ).toEqual([15, 19]);
    // A buy the engine failed holds nothing either.
    expect(
      refusals(
        ledger(
          "Buy more euros",
          "  Assets:Euro  @ 1.10 USD",
          "  Assets:Bank  -110.00 USD",
        ),
        [...HELD, priceBuy("Buy more euros")],
        [],
        [BUY_EUR],
      ).errors.map((error) => error.message),
    ).toEqual(["Could not resolve units currency"]);
  });

  it("is not reported for a posting stock already failed to categorize", () => {
    // `{}` beside legs in two currencies, and a units-less posting, into
    // accounts holding nothing: stock reports each once, in this order.
    const source = [
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Assets:Cash",
      "2026-01-01 open Assets:Eur",
      "2026-01-01 open Assets:Euro",
      "",
      '2026-02-01 * "mixed"',
      "  Assets:Broker  {}",
      "  Assets:Cash  -36 USD",
      "  Assets:Eur  10 EUR",
      "  Assets:Euro  @ 1.10 USD",
    ].join("\n");
    const mixed = transaction("2026-02-01", "mixed", [
      posting("Assets:Broker", undefined, {
        cost: { currency: "USD" },
      } as Partial<Posting>),
      posting("Assets:Cash", ["-36", "USD"]),
      posting("Assets:Eur", ["10", "EUR"]),
      posting("Assets:Euro", ["32.73", "USD"], {
        price: amount("1.10", "USD"),
      }),
    ]);
    const found = refusals(source, [mixed]);
    expect(found.errors.map((error) => [error.line, error.message])).toEqual([
      [7, "Failed to categorize posting 1"],
      [10, "Could not resolve units currency"],
    ]);
    expect([...found.unresolved].map((error) => error.line)).toEqual([10]);
  });
});
