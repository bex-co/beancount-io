import fs from "fs";
import path from "path";
import {
  formatMerchantAmount,
  formatMerchantTotal,
} from "../screens/merchant-detail-screen/selectors/format-merchant-total";
import { mapMerchantCurrencyTotals } from "../screens/merchant-detail-screen/selectors/merchant-stats";

/**
 * Merchant header totals are signed net Expenses/Income sums. Selector tests
 * alone cannot catch a sign stripped after selection, so this covers the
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
      "0.004 BTC",
    );
    expect(formatMerchantTotal({ currency: "BTC", total: -0.004 })).toBe(
      "-0.004 BTC",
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

  it("keeps the minus on a negative symbol currency (Stock / Broker)", () => {
    expect(formatMerchantTotal({ currency: "USD", total: -2104.35 })).toBe(
      "-$2,104.35",
    );
  });

  it("keeps the minus on a symbol-less commodity, labelled by its code", () => {
    expect(formatMerchantTotal({ currency: "VACHR", total: -355 })).toBe(
      "-355.00 VACHR",
    );
  });

  it("shows positive totals without a plus (Cafe Modagor)", () => {
    expect(formatMerchantTotal({ currency: "USD", total: 1535.16 })).toBe(
      "$1,535.16",
    );
    expect(formatMerchantTotal({ currency: "IRAUSD", total: 54500 })).toBe(
      "54,500.00 IRAUSD",
    );
  });

  // w23-routine/251: binary toFixed(2) rounded 1.015 to $1.01 above a -$1.015 row.
  it("rounds half-cent totals half away from zero", () => {
    expect(formatMerchantTotal({ currency: "USD", total: 1.015 })).toBe(
      "$1.02",
    );
    expect(formatMerchantTotal({ currency: "USD", total: 0.995 })).toBe(
      "$1.00",
    );
    expect(formatMerchantTotal({ currency: "USD", total: -0.995 })).toBe(
      "-$1.00",
    );
    expect(formatMerchantAmount({ currency: "CAD", total: 1.015 }, "USD")).toBe(
      "1.02 CAD",
    );
  });

  it("leaves zero and sub-cent residue unsigned", () => {
    expect(formatMerchantTotal({ currency: "USD", total: 0 })).toBe("$0.00");
    expect(formatMerchantTotal({ currency: "USD", total: -0.001 })).toBe(
      "$0.00",
    );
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
      "54,500.00 IRAUSD",
      "-$182,014.14",
      "-355.00 VACHR",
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
