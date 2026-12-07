import type { DirectiveJson } from "@rustledger/wasm";
import { withStockPaddingNumbers } from "../stock-padding-numbers";

/**
 * w31-routine/357: stock's pad plugin sums the padded account in an `Inventory` that
 * removes a position netting to zero, so after `-28.050 USD` and its
 * `28.050 USD` padding, a `-21.75 USD` lunch and `balance … 50.00 USD` pad
 * `71.75 USD`. rustledger 0.24.0 keeps the `0.000` position and padded
 * `71.750 USD` "for difference 71.750 USD". `scripts/padding-scale.ts` reads
 * the same through the live engine against stock's answer.
 */
type Transaction = Extract<DirectiveJson, { type: "transaction" }>;
type Balance = Extract<DirectiveJson, { type: "balance" }>;

const usd = (number: string) => ({ number, currency: "USD" });

const transaction = (
  date: string,
  narration: string,
  legs: Array<[account: string, number: string]>,
): Transaction => ({
  type: "transaction",
  date,
  flag: "*",
  narration,
  tags: [],
  links: [],
  postings: legs.map(([account, number]) => ({
    account,
    units: usd(number),
  })),
});

const balance = (date: string, account: string, number: string): Balance => ({
  type: "balance",
  date,
  account,
  amount: usd(number),
});

const padding = (
  date: string,
  account: string,
  asserted: string,
  difference: string,
): Transaction => ({
  ...transaction(
    date,
    `(Padding inserted for Balance of ${asserted} USD for difference ${difference} USD)`,
    [
      [account, difference],
      ["Equity:Opening", `-${difference}`],
    ],
  ),
  flag: "P",
});

/** The note's pad repro, the engine's padding as rustledger 0.24.0 makes it. */
function repro(spend = "Assets:Cash", lunchDate = "2026-01-05") {
  const fx = transaction("2026-01-02", "fx", [
    ["Assets:Wallet", "25.5"],
    [spend, "-28.050"],
  ]);
  const zero = balance("2026-01-04", "Assets:Cash", "0");
  const lunch = transaction(lunchDate, "lunch", [
    ["Expenses:Food", "21.75"],
    [spend, "-21.75"],
  ]);
  const fifty = balance("2026-01-07", "Assets:Cash", "50.00");
  const first = padding("2026-01-03", "Assets:Cash", "0", "28.050");
  const second = padding("2026-01-06", "Assets:Cash", "50.00", "71.750");
  return {
    directives: [fx, zero, lunch, fifty] as DirectiveJson[],
    balances: new Map<DirectiveJson, Balance>([
      [first, zero],
      [second, fifty],
    ]),
    first,
    second,
    lunch,
  };
}

const legs = (padding: Transaction) =>
  padding.postings.map((posting) => posting.units?.number);

describe("withStockPaddingNumbers", () => {
  it("pads at stock's places after a position nets to zero", () => {
    const { directives, balances, first, second } = repro();
    withStockPaddingNumbers(directives, balances, () => true);
    expect(legs(second)).toEqual(["71.75", "-71.75"]);
    expect(second.narration).toBe(
      "(Padding inserted for Balance of 50.00 USD for difference 71.75 USD)",
    );
    // The first padding already reads as stock's.
    expect(legs(first)).toEqual(["28.050", "-28.050"]);
    expect(first.narration).toBe(
      "(Padding inserted for Balance of 0 USD for difference 28.050 USD)",
    );
  });

  it("counts a child account's postings toward its padded parent", () => {
    const { directives, balances, second } = repro("Assets:Cash:Purse");
    withStockPaddingNumbers(directives, balances, () => true);
    expect(legs(second)).toEqual(["71.75", "-71.75"]);
  });

  it("keeps the places when nothing netted to zero", () => {
    const { directives, balances, first, second } = repro();
    balances.delete(first);
    // Without the first padding the account holds -49.800 at the balance.
    second.postings[0]!.units = usd("99.800");
    second.postings[1]!.units = usd("-99.800");
    withStockPaddingNumbers(directives, balances, () => true);
    expect(legs(second)).toEqual(["99.800", "-99.800"]);
  });

  it("leaves a padding whose figure stock computes otherwise", () => {
    const { directives, balances, second } = repro();
    second.postings[0]!.units = usd("72.750");
    second.postings[1]!.units = usd("-72.750");
    const narration = second.narration;
    withStockPaddingNumbers(directives, balances, () => true);
    expect(legs(second)).toEqual(["72.750", "-72.750"]);
    expect(second.narration).toBe(narration);
  });

  it("pads over the transactions stock counts, not refused ones", () => {
    const { directives, balances, second } = repro();
    const refused = transaction("2026-01-05", "refused", [
      ["Expenses:Food", "1.000"],
      ["Assets:Cash", "-1.000"],
    ]);
    withStockPaddingNumbers(
      [...directives, refused],
      balances,
      (directive) => directive !== refused,
    );
    expect(legs(second)).toEqual(["71.75", "-71.75"]);
  });

  it("reads a balance before the transactions of its own day", () => {
    // A lunch on the balance's day is after the check, as in stock; the
    // engine's figure is the same without it.
    const { directives, balances, second } = repro("Assets:Cash", "2026-01-07");
    second.postings[0]!.units = usd("50.000");
    second.postings[1]!.units = usd("-50.000");
    withStockPaddingNumbers(directives, balances, () => true);
    expect(legs(second)).toEqual(["50.00", "-50.00"]);
  });

  it("keeps the balance amount's places, which the engine drops", () => {
    // Stock pads `Decimal('0.000') - Decimal('-15.13')`, that is 15.130.
    const spent = transaction("2026-01-02", "spent", [
      ["Expenses:Food", "15.13"],
      ["Assets:Cash", "-15.13"],
    ]);
    const zero = balance("2026-01-04", "Assets:Cash", "0.000");
    const filling = padding("2026-01-03", "Assets:Cash", "0.000", "15.13");
    withStockPaddingNumbers(
      [spent, zero],
      new Map<DirectiveJson, Balance>([[filling, zero]]),
      () => true,
    );
    expect(legs(filling)).toEqual(["15.130", "-15.130"]);
    expect(filling.narration).toBe(
      "(Padding inserted for Balance of 0.000 USD for difference 15.130 USD)",
    );
  });
});
