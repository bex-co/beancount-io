import fs from "fs";
import path from "path";
import {
  formatMerchantAmount,
  formatMerchantTotal,
} from "../screens/merchant-detail-screen/selectors/format-merchant-total";
import { mapMerchantCurrencyTotals } from "../screens/merchant-detail-screen/selectors/merchant-stats";
import { selectEntryRowAmount } from "../screens/transactions-screen/entry-row/format-entry-row-amount";
import {
  DirectiveType,
  type JournalTransaction,
} from "../screens/transactions-screen/types";

/**
 * Merchant header totals are net Expenses/Income sums, shown as the rows under
 * them read money: in "+", out "-" (w23-routine/318). Selector tests alone
 * cannot catch a sign stripped or reversed after selection, so this covers the
 * presentation helper and pins the header to it.
 */

const SCREEN = fs.readFileSync(
  path.join(
    __dirname,
    "..",
    "screens",
    "merchant-detail-screen",
    "merchant-detail-screen.tsx",
  ),
  "utf8",
);

describe("merchant header totals keep their direction", () => {
  // w21/663: a clamp at half a cent zeroed a BTC total above its own row.
  it("keeps a commodity total under half a cent", () => {
    expect(formatMerchantTotal({ currency: "BTC", total: 0.004 })).toBe(
      "-0.004 BTC",
    );
    expect(formatMerchantTotal({ currency: "BTC", total: -0.004 })).toBe(
      "+0.004 BTC",
    );
  });

  it("still reads fiat dust as unsigned zero", () => {
    expect(formatMerchantTotal({ currency: "USD", total: -0.004 })).toBe(
      "$0.00",
    );
    expect(formatMerchantTotal({ currency: "USD", total: 0.003 })).toBe(
      "$0.00",
    );
  });

  it("reads an income-heavy merchant as money in (Stock / Broker)", () => {
    expect(formatMerchantTotal({ currency: "USD", total: -2104.35 })).toBe(
      "+$2,104.35",
    );
  });

  it("signs a symbol-less commodity too, labelled by its code", () => {
    expect(formatMerchantTotal({ currency: "VACHR", total: -355 })).toBe(
      "+355.00 VACHR",
    );
  });

  it("reads spending as money out (Cafe Modagor)", () => {
    expect(formatMerchantTotal({ currency: "USD", total: 1535.16 })).toBe(
      "-$1,535.16",
    );
    expect(formatMerchantTotal({ currency: "IRAUSD", total: 54500 })).toBe(
      "-54,500.00 IRAUSD",
    );
  });

  // w23-routine/251: binary toFixed(2) rounded 1.015 to $1.01 above a -$1.015 row.
  it("rounds half-cent totals half away from zero", () => {
    expect(formatMerchantTotal({ currency: "USD", total: 1.015 })).toBe(
      "-$1.02",
    );
    expect(formatMerchantTotal({ currency: "USD", total: 0.995 })).toBe(
      "-$1.00",
    );
    expect(formatMerchantTotal({ currency: "USD", total: -0.995 })).toBe(
      "+$1.00",
    );
    expect(formatMerchantAmount({ currency: "CAD", total: 1.015 }, "USD")).toBe(
      "-1.02 CAD",
    );
    expect(
      formatMerchantAmount({ currency: "CAD", total: -1.015 }, "USD"),
    ).toBe("+1.02 CAD");
  });

  it("leaves zero and sub-cent residue unsigned, never +$0.00", () => {
    expect(formatMerchantTotal({ currency: "USD", total: 0 })).toBe("$0.00");
    expect(formatMerchantTotal({ currency: "USD", total: -0.001 })).toBe(
      "$0.00",
    );
    expect(
      formatMerchantAmount({ currency: "CAD", total: -0.001 }, "USD"),
    ).toBe("0.00 CAD");
    expect(formatMerchantTotal({ currency: "MSEK", total: -0 })).toBe(
      "0.00 MSEK",
    );
  });

  it("keeps mixed currencies as separate signed rows (Example / Hoogle)", () => {
    const rows = mapMerchantCurrencyTotals({
      types: [
        { name: "currency", dtype: "str" },
        { name: "total", dtype: "Decimal" },
      ],
      rows: [
        ["VACHR", "-355"],
        ["USD", "-182014.14"],
        ["IRAUSD", "54500.00"],
      ],
    });
    expect(rows.map(formatMerchantTotal)).toEqual([
      "-54,500.00 IRAUSD",
      "+$182,014.14",
      "+355.00 VACHR",
    ]);
  });

  it("renders every header total through the signed helper", () => {
    // The header formats its lines together, so currencies sharing a symbol can
    // be told apart (w21/535); each is the signed helper's.
    expect(SCREEN.includes("{totalLines[index]}")).toBe(true);
    expect(SCREEN.includes("formatMerchantTotals(")).toBe(true);
    expect(SCREEN.includes("formatMoneyWithCurrency")).toBe(false);
  });
});

// w23-routine/318: an employer read "-$8,000.00" above two "+$4,000.00"
// paychecks, and a grocer "$215.65" above "-$95.25" and "-$120.40".
describe("a merchant header and the rows under it", () => {
  type Leg = [account: string, number: string];

  const entry = (date: string, legs: Leg[]): JournalTransaction => ({
    entry_hash: date,
    date,
    directive_type: DirectiveType.TRANSACTION,
    flag: "*",
    payee: "",
    narration: "",
    postings: legs.map(([account, number]) => ({
      account,
      units: { number, currency: "USD" },
    })),
    tags: [],
    links: [],
  });

  /** The header's figure: the totals query's Expenses/Income sum, formatted. */
  const header = (entries: JournalTransaction[]) =>
    formatMerchantTotal({
      currency: "USD",
      total: entries
        .flatMap((txn) => txn.postings)
        .filter((leg) => /^(Expenses|Income)(:|$)/.test(leg.account))
        .reduce((sum, leg) => sum + Number(leg.units.number), 0),
    });

  const rows = (entries: JournalTransaction[]) =>
    entries.map((txn) => selectEntryRowAmount(txn, "Multiple").amountStr);

  /** A shown amount as a number: "-$1,234.50" is -1234.5. */
  const value = (shown: string) => Number(shown.replace(/[$,]/g, ""));

  const sumOf = (shown: string[]) =>
    shown.reduce((sum, amount) => sum + value(amount), 0);

  it("adds up for an employer: money in over money in", () => {
    const paychecks = ["2026-07-01", "2026-08-01"].map((date) =>
      entry(date, [
        ["Assets:Bank:Checking", "4000.00"],
        ["Income:Salary", "-4000.00"],
      ]),
    );
    expect(rows(paychecks)).toEqual(["+$4,000.00", "+$4,000.00"]);
    expect(header(paychecks)).toBe("+$8,000.00");
    expect(value(header(paychecks))).toBeCloseTo(sumOf(rows(paychecks)), 9);
  });

  it("adds up for a grocer: money out over money out", () => {
    const groceries = [
      entry("2026-07-10", [
        ["Liabilities:CreditCard:Visa", "-120.40"],
        ["Expenses:Food:Groceries", "120.40"],
      ]),
      entry("2026-08-06", [
        ["Liabilities:CreditCard:Visa", "-95.25"],
        ["Expenses:Food:Groceries", "95.25"],
      ]),
    ];
    expect(rows(groceries)).toEqual(["-$120.40", "-$95.25"]);
    expect(header(groceries)).toBe("-$215.65");
    expect(value(header(groceries))).toBeCloseTo(sumOf(rows(groceries)), 9);
  });

  it("adds up with a refund, which reduces the spending above it", () => {
    const withRefund = [
      entry("2026-07-10", [
        ["Liabilities:CreditCard:Visa", "-120.40"],
        ["Expenses:Food:Groceries", "120.40"],
      ]),
      entry("2026-07-12", [
        ["Liabilities:CreditCard:Visa", "20.40"],
        ["Expenses:Food:Groceries", "-20.40"],
      ]),
    ];
    expect(rows(withRefund)).toEqual(["-$120.40", "+$20.40"]);
    expect(header(withRefund)).toBe("-$100.00");
    expect(value(header(withRefund))).toBeCloseTo(sumOf(rows(withRefund)), 9);
  });
});
