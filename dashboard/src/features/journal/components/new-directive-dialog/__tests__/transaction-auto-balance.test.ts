import { describe, expect, it } from "vitest";
import {
  applyAutoBalanceToPostings,
  computeAutoBalance,
  isAmountWithoutAccount,
} from "../transaction-auto-balance";

describe("computeAutoBalance", () => {
  it.each([
    ["10 VTI {180.00 EUR}", "-1800.00", "EUR"],
    ["10 VTI {{1800.00 EUR}}", "-1800.00", "EUR"],
    ["-100.00 EUR @ 1.10 USD", "110.0000", "USD"],
    ["-100.00 EUR @@ 110.00 USD", "110.00", "USD"],
    ["10 VTI {180.00 EUR} @ 190.00 USD", "-1800.00", "EUR"],
  ])("infers the balancing weight of %s", (amount, balanced, currency) => {
    const result = computeAutoBalance(
      [
        { account: "Assets:Broker", amount, currency: "USD" },
        { account: "Equity:Opening", amount: "", currency: "USD" },
      ],
      "USD",
    );
    expect(result.balances.get(1)).toEqual({ amount: balanced, currency });
    expect(result.missing).toEqual([]);
  });

  it("leaves a blank amount to the ledger when an empty cost needs lot booking", () => {
    const result = computeAutoBalance(
      [
        {
          account: "Assets:Broker",
          amount: "-5 VTI {} @ 200.00 EUR",
          currency: "USD",
        },
        { account: "Expenses:Commission", amount: "12.00", currency: "EUR" },
        { account: "Assets:Bank", amount: "", currency: "EUR" },
      ],
      "USD",
    );
    expect(result.balances.size).toBe(0);
    expect(result.missing).toEqual([]);
    expect(result.elided?.index).toBe(2);
  });

  it("ignores unused blank-account rows when inferring a residual", () => {
    const result = computeAutoBalance(
      [
        { account: "", amount: "100", currency: "MUSD" },
        { account: "Expenses:Cost", amount: "10", currency: "MUSD" },
        { account: "Assets:Cash", amount: "", currency: "MUSD" },
        { account: "", amount: "", currency: "MUSD" },
      ],
      "MUSD",
    );

    expect(result.missing).toEqual([]);
    expect(result.balances.get(2)?.amount).toBe("-10");
    expect(result.balances.has(0)).toBe(false);
  });

  it("rejects multiple blank eligible amounts instead of inventing NaN", () => {
    const result = computeAutoBalance(
      [
        { account: "Expenses:A", amount: "10", currency: "MUSD" },
        { account: "Assets:Cash", amount: "", currency: "MUSD" },
        { account: "Expenses:B", amount: "", currency: "MUSD" },
      ],
      "MUSD",
    );

    expect(result.missing).toEqual([
      { index: 1, reason: "shared" },
      { index: 2, reason: "shared" },
    ]);
    expect(result.balances.size).toBe(0);
  });

  it("infers a single missing amount per currency including zeros", () => {
    const sameCurrency = computeAutoBalance(
      [
        { account: "A", amount: "10", currency: "MUSD" },
        { account: "B", amount: "-4", currency: "MUSD" },
        { account: "C", amount: "", currency: "MUSD" },
      ],
      "MUSD",
    );
    expect(sameCurrency.missing).toEqual([]);
    expect(sameCurrency.balances.get(2)?.amount).toBe("-6");

    const zeros = computeAutoBalance(
      [
        { account: "A", amount: "0", currency: "MUSD" },
        { account: "B", amount: "0", currency: "MUSD" },
        { account: "C", amount: "", currency: "MUSD" },
      ],
      "MUSD",
    );
    expect(zeros.balances.get(2)?.amount).toBe("0");

    const multi = computeAutoBalance(
      [
        { account: "A", amount: "10", currency: "MUSD" },
        { account: "B", amount: "", currency: "MUSD" },
        { account: "C", amount: "5", currency: "USD" },
        { account: "D", amount: "", currency: "USD" },
      ],
      "MUSD",
    );
    expect(multi.missing).toEqual([]);
    expect(multi.balances.get(1)?.amount).toBe("-10");
    expect(multi.balances.get(3)?.amount).toBe("-5");
  });

  it("infers nothing for a currency while one of its amounts is unread", () => {
    const result = computeAutoBalance(
      [
        { account: "Expenses:A", amount: "10", currency: "USD" },
        // An ambiguous amount, as its field hands it over (w5/1473).
        { account: "Expenses:B", amount: "4,500", currency: "USD" },
        { account: "Assets:Cash", amount: "", currency: "USD" },
        { account: "Expenses:C", amount: "5", currency: "EUR" },
        { account: "Assets:Euro", amount: "", currency: "EUR" },
      ],
      "USD",
    );

    expect(result.balances.has(2)).toBe(false);
    expect(result.balances.get(4)?.amount).toBe("-5");
  });

  it.each<[string[], string]>([
    [["0.1", "0.2"], "-0.3"],
    [["-0.12345", "0.00005"], "0.12340"],
    [["0.00000001"], "-0.00000001"],
    [["12345678901234567890"], "-12345678901234567890"],
    [["10.25"], "-10.25"],
  ])("infers the exact decimal residual of %j as %j", (filled, expected) => {
    const postings = [
      ...filled.map((amount, index) => ({
        account: `Expenses:Item${index}`,
        amount,
        currency: "BTC",
      })),
      { account: "Assets:Wallet", amount: "", currency: "BTC" },
    ];
    const result = computeAutoBalance(postings, "BTC");

    expect(result.balances.get(filled.length)?.amount).toBe(expected);
  });
});

describe("applyAutoBalanceToPostings", () => {
  it("fills only eligible empty amounts and keeps precise fractional text", () => {
    const balances = new Map([[1, { amount: "-0.0001", currency: "MUSD" }]]);
    const next = applyAutoBalanceToPostings(
      [
        { account: "Expenses:A", amount: "0.0001", currency: "MUSD" },
        { account: "Assets:Cash", amount: "", currency: "MUSD" },
        { account: "", amount: "", currency: "MUSD" },
      ],
      balances,
    );

    expect(next[1].amount).toBe("-0.0001");
    expect(next[2].amount).toBe("");
  });

  it("books an inferred amount in the currency it was inferred in", () => {
    const next = applyAutoBalanceToPostings(
      [
        { account: "Assets:Cash", amount: "10", currency: "EUR" },
        { account: "Equity:Opening", amount: "", currency: "USD" },
      ],
      new Map([[1, { amount: "-10", currency: "EUR" }]]),
    );

    expect(next[1]).toEqual({
      account: "Equity:Opening",
      amount: "-10",
      currency: "EUR",
    });
  });
});

/**
 * Every row starts in the ledger's currency, so a blank posting beside
 * `10 EUR` sat alone in USD, inferred nothing, and Create said only "Amount
 * is required". Beancount gives an amount-less posting whatever is left over
 * (w5/1221).
 */
describe("computeAutoBalance across currencies", () => {
  const eur = { account: "Assets:Cash", amount: "10", currency: "EUR" };

  it("gives a blank posting in the ledger's currency another currency's leftover", () => {
    for (const currency of ["USD", "", "  "]) {
      const result = computeAutoBalance(
        [
          eur,
          { account: "Equity:Opening", amount: "", currency },
          { account: "", amount: "", currency: "USD" },
        ],
        "USD",
      );

      expect(result.missing).toEqual([]);
      expect(result.balances.get(1)).toEqual({
        amount: "-10",
        currency: "EUR",
      });
    }
  });

  it("takes the leftover of the one currency nothing else balances", () => {
    const result = computeAutoBalance(
      [
        eur,
        { account: "Expenses:Fee", amount: "2", currency: "GBP" },
        { account: "Assets:Pounds", amount: "", currency: "GBP" },
        { account: "Expenses:Food", amount: "5", currency: "CHF" },
        { account: "Expenses:Refund", amount: "-5", currency: "CHF" },
        { account: "Equity:Opening", amount: "", currency: "USD" },
      ],
      "USD",
    );

    expect(result.missing).toEqual([]);
    expect(result.balances.get(2)).toEqual({ amount: "-2", currency: "GBP" });
    expect(result.balances.get(5)).toEqual({ amount: "-10", currency: "EUR" });
  });

  it("keeps a chosen blank posting in a currency that has amounts in it", () => {
    const result = computeAutoBalance(
      [
        eur,
        { account: "Expenses:Food", amount: "3", currency: "USD" },
        {
          account: "Equity:Opening",
          amount: "",
          currency: "USD",
          currencyChosen: true,
        },
      ],
      "USD",
    );

    expect(result.balances.get(2)).toEqual({ amount: "-3", currency: "USD" });
    expect(result.missing).toEqual([]);
  });

  it.each(["GBP", "USD"])(
    "elides the lone default-currency blank to take EUR and %s",
    (currency) => {
      const result = computeAutoBalance(
        [
          eur,
          { account: "Expenses:Food", amount: "2.50", currency },
          { account: "Equity:Opening", amount: "", currency: "USD" },
          { account: "", amount: "", currency: "USD" },
        ],
        "USD",
      );

      expect(result.missing).toEqual([]);
      expect(result.balances.size).toBe(0);
      expect(result.elided).toEqual({
        index: 2,
        residuals: [
          { amount: "-10", currency: "EUR" },
          { amount: "-2.50", currency },
        ],
      });
    },
  );

  it("leaves a currency the reader picked for a blank posting to them", () => {
    const result = computeAutoBalance(
      [eur, { account: "Assets:Pounds", amount: "", currency: "GBP" }],
      "USD",
    );

    expect(result.balances.size).toBe(0);
    expect(result.missing).toEqual([
      { index: 1, reason: "nothing", currency: "GBP" },
    ]);
  });

  it.each<[string, { account: string; amount: string; currency: string }[]]>([
    [
      "nothing is left over",
      [eur, { account: "Expenses:Refund", amount: "-10", currency: "EUR" }],
    ],
    ["no amount is given at all", []],
  ])("asks for an amount when %s", (_, others) => {
    const result = computeAutoBalance(
      [...others, { account: "Equity:Opening", amount: "", currency: "USD" }],
      "USD",
    );

    expect(result.balances.size).toBe(0);
    expect(result.missing).toEqual([
      { index: others.length, reason: "nothing", currency: "USD" },
    ]);
  });

  it("names every blank posting when more than one is left", () => {
    const sameCurrency = computeAutoBalance(
      [
        { account: "Assets:Cash", amount: "", currency: "USD" },
        { account: "Equity:Opening", amount: "", currency: "USD" },
      ],
      "USD",
    );
    expect(sameCurrency.missing).toEqual([
      { index: 0, reason: "shared" },
      { index: 1, reason: "shared" },
    ]);

    const twoCurrencies = computeAutoBalance(
      [
        eur,
        { account: "Equity:Opening", amount: "", currency: "USD" },
        { account: "Assets:Pounds", amount: "", currency: "GBP" },
      ],
      "USD",
    );
    expect(twoCurrencies.balances.size).toBe(0);
    expect(twoCurrencies.missing).toEqual([
      { index: 1, reason: "shared" },
      { index: 2, reason: "shared" },
    ]);
  });

  it("infers nothing across currencies while an amount is unread", () => {
    const result = computeAutoBalance(
      [
        { account: "Assets:Cash", amount: "4,500", currency: "EUR" },
        { account: "Equity:Opening", amount: "", currency: "USD" },
      ],
      "USD",
    );

    expect(result.balances.size).toBe(0);
    expect(result.missing).toEqual([]);
  });
});

describe("isAmountWithoutAccount", () => {
  it.each([
    ["", "20.00", true],
    ["   ", "5", true],
    ["", "0", true],
    ["", "4,500", true],
    ["", "", false],
    ["", "  ", false],
    ["Assets:Cash", "20.00", false],
  ])("account %j with amount %j: %s", (account, amount, expected) => {
    // The currency is no amount: the extra row starts with one.
    expect(isAmountWithoutAccount({ account, amount, currency: "USD" })).toBe(
      expected,
    );
  });
});
