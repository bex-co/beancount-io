import type { DirectiveJson } from "@rustledger/wasm";
import { BadUserInputError } from "@/shared/errors";
import { collectLedgerCommodities, resolveConversion } from "../cost-valuation";

/** A transaction: buy 5 RGAGX @ 88.07 USD (held at cost), plus a cash leg. */
const BUY: DirectiveJson = {
  type: "transaction",
  date: "2015-01-05",
  flag: "*",
  narration: "buy",
  tags: [],
  links: [],
  postings: [
    {
      account: "Assets:US:Vanguard:RGAGX",
      units: { number: "5", currency: "RGAGX" },
      cost: {
        number: { kind: "per_unit", value: "88.07" },
        currency: "USD",
        date: "2015-01-05",
      },
    },
    {
      account: "Assets:US:Cash",
      units: { number: "-440.35", currency: "USD" },
    },
  ],
} as DirectiveJson;

describe("resolveConversion", () => {
  const known = collectLedgerCommodities([BUY]);

  it("maps each conversion keyword to a target, passing directives through unchanged", () => {
    // at_cost / at_value are now reserved keyword targets handled by the
    // lot-aware reducer (no directive rewrite); the stream is identity.
    const atCost = resolveConversion("at_cost", [BUY], ["USD"], known);
    expect(atCost.target).toBe("at_cost");
    expect(atCost.directives[0]).toBe(BUY);

    const atValue = resolveConversion("at_value", [BUY], ["USD"], known);
    expect(atValue.target).toBe("at_value");
    expect(atValue.directives[0]).toBe(BUY);
  });

  it("passes `units_by_cost` through as a keyword, not a currency (w4/m58)", () => {
    const byCost = resolveConversion("units_by_cost", [BUY], ["USD"], known);
    expect(byCost.target).toBe("units_by_cost");
    expect(byCost.directives[0]).toBe(BUY);
  });

  it("defaults (undefined / empty) to the operating currency", () => {
    for (const conv of [undefined, ""]) {
      const r = resolveConversion(conv, [BUY], ["USD"], known);
      expect(r.target).toBe("USD");
      expect(r.directives[0]).toBe(BUY);
    }
  });

  it("passes `units` and a known currency through as the target", () => {
    expect(resolveConversion("units", [BUY], ["USD"], known).target).toBe(
      "units",
    );
    expect(resolveConversion("RGAGX", [BUY], ["USD"], known).target).toBe(
      "RGAGX",
    );
    expect(
      resolveConversion("RGAGX", [BUY], ["USD"], known).directives[0],
    ).toBe(BUY);
  });

  it("passes the operating currency even when the ledger never names it", () => {
    // The explicit spelling must agree with the default, which cannot refuse.
    expect(resolveConversion("USD", [], ["USD"], new Set()).target).toBe("USD");
  });

  it("accepts operating currencies in option order without requiring directives", () => {
    const currencies = ["USD", "EUR"];
    const known = new Set<string>();
    expect(resolveConversion(undefined, [], currencies, known).target).toBe(
      "USD",
    );
    expect(resolveConversion("EUR", [], currencies, known).target).toBe("EUR");
    expect(() => resolveConversion("BOGUS", [], currencies, known)).toThrow(
      "a currency in this ledger (EUR, USD)",
    );
  });

  it("uses USD when the ledger has no operating currency", () => {
    const known = new Set<string>();
    expect(resolveConversion(undefined, [], [], known).target).toBe("USD");
    expect(resolveConversion("USD", [], [], known).target).toBe("USD");
  });

  // w23-routine/156: unknown codes used to degrade to units figures downstream.
  it.each(["BOGUS", "EUR", "usd", "USD "])(
    "refuses an unknown conversion %p",
    (conversion) => {
      expect(() =>
        resolveConversion(conversion, [BUY], ["USD"], known),
      ).toThrow(BadUserInputError);
      expect(() =>
        resolveConversion(conversion, [BUY], ["USD"], known),
      ).toThrow(`Unsupported conversion "${conversion}"`);
    },
  );

  it('accepts a currency `fava-option "conversion-currencies"` lists though no directive names it', () => {
    const listing = {
      type: "custom",
      date: "2015-01-01",
      custom_type: "fava-option",
      values: [
        { type: "string", value: "conversion-currencies" },
        { type: "string", value: "USD EUR CHF" },
      ],
    } as DirectiveJson;
    const listed = collectLedgerCommodities([listing, BUY]);
    expect(resolveConversion("CHF", [BUY], ["USD"], listed).target).toBe("CHF");
    expect(resolveConversion("EUR", [BUY], ["USD"], listed).target).toBe("EUR");
    expect(() => resolveConversion("JPY", [BUY], ["USD"], listed)).toThrow(
      BadUserInputError,
    );
  });

  it("names the ledger's currencies in the refusal", () => {
    expect(() => resolveConversion("BOGUS", [BUY], ["USD"], known)).toThrow(
      'pass "units", "at_cost", "at_value", "units_by_cost", or a currency in this ledger (RGAGX, USD).',
    );
  });
});

describe("collectLedgerCommodities", () => {
  it("collects units, cost, and price-annotation currencies", () => {
    expect(collectLedgerCommodities([BUY])).toEqual(new Set(["RGAGX", "USD"]));
  });

  it("collects balance, open, commodity, price, and custom mentions", () => {
    const directives = [
      {
        type: "balance",
        date: "2024-01-01",
        account: "Assets:Cash",
        amount: { number: "1", currency: "EUR" },
      },
      {
        type: "open",
        date: "2024-01-01",
        account: "Assets:Cash",
        currencies: ["USD", "EUR"],
      },
      { type: "commodity", date: "2024-01-01", currency: "HOOL" },
      {
        type: "price",
        date: "2024-01-01",
        currency: "HOOL",
        amount: { number: "1", currency: "USD" },
      },
      {
        type: "custom",
        date: "2024-01-01",
        custom_type: "x",
        values: [
          { type: "currency", value: "JPY" },
          { type: "amount", value: { number: "1", currency: "CHF" } },
          { type: "string", value: "BOGUS" },
        ],
      },
    ] as DirectiveJson[];
    expect(collectLedgerCommodities(directives)).toEqual(
      new Set(["EUR", "USD", "HOOL", "JPY", "CHF"]),
    );
  });

  it("collects the codes `conversion-currencies` lists, split as Fava splits them, and no other option's", () => {
    const option = (name: string, value: string) =>
      ({
        type: "custom",
        date: "2024-01-01",
        custom_type: "fava-option",
        values: [
          { type: "string", value: name },
          { type: "string", value },
        ],
      }) as DirectiveJson;
    expect(
      collectLedgerCommodities([
        option("conversion-currencies", " EUR  BTC "),
        option("conversion_currencies", "CHF"),
        option("default-page", "GBP"),
        {
          type: "custom",
          date: "2024-01-01",
          custom_type: "budget",
          values: [
            { type: "string", value: "conversion-currencies" },
            { type: "string", value: "JPY" },
          ],
        } as DirectiveJson,
      ]),
    ).toEqual(new Set(["EUR", "BTC", "CHF"]));
  });

  it("collects no code from an unquoted `conversion-currencies` value, which Fava refuses (w31-routine/427)", () => {
    // `custom "fava-option" "conversion-currencies" 80`: the engine carries
    // the number as text under its own tag; Fava 1.31 raises
    // NotAStringOptionError and offers no such conversion.
    const unquoted = {
      type: "custom",
      date: "2024-01-01",
      custom_type: "fava-option",
      values: [
        { type: "string", value: "conversion-currencies" },
        { type: "int", value: "80" },
      ],
    } as unknown as DirectiveJson;
    expect(collectLedgerCommodities([unquoted])).toEqual(new Set());
  });
});
