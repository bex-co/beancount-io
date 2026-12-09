import { describe, expect, it } from "vitest";
import {
  formatDecimalCell,
  formatInventoryCellText,
  formatInventoryEntries,
  formatInventoryLikeCell,
  isInventoryLikeDtype,
} from "../inventory-cell";

describe("inventory-cell", () => {
  describe("formatDecimalCell", () => {
    it("keeps precise decimal strings", () => {
      expect(formatDecimalCell("0.004")).toBe("0.004");
      expect(formatDecimalCell("123.456789")).toBe("123.456789");
    });

    it("normalizes exact-zero strings", () => {
      expect(formatDecimalCell("0.00")).toBe("0");
    });
  });

  describe("formatInventoryCellText", () => {
    it("formats a single currency map", () => {
      expect(formatInventoryCellText({ USD: "-3623.17" })).toBe("-3623.17 USD");
    });

    it("joins currency-sorted amounts with CRLF", () => {
      expect(formatInventoryCellText({ USD: "100", EUR: "200" })).toBe(
        "200 EUR\r\n100 USD",
      );
    });

    it("renders empty maps as an empty string", () => {
      expect(formatInventoryCellText({})).toBe("");
    });
  });

  describe("formatInventoryLikeCell", () => {
    it("formats Inventory and Amount dtypes", () => {
      expect(formatInventoryLikeCell({ USD: "3490.52" }, "Inventory")).toBe(
        "3490.52 USD",
      );
      expect(formatInventoryLikeCell({ ITOT: "9" }, "Amount")).toBe("9 ITOT");
    });

    it("leaves Position and other dtypes alone", () => {
      expect(
        formatInventoryLikeCell({ number: 100, currency: "USD" }, "Position"),
      ).toBeNull();
      expect(formatInventoryLikeCell({ USD: "1" }, "str")).toBeNull();
    });

    it("treats zero-net {} as empty for inventory-like columns", () => {
      expect(formatInventoryLikeCell({}, "Inventory")).toBe("");
    });
  });

  describe("formatInventoryEntries / isInventoryLikeDtype", () => {
    it.each([
      { USD: "123.4500", VACHR: "-135", IRAUSD: "-18000" },
      { IRAUSD: "-18000", USD: "123.4500", VACHR: "-135" },
    ])(
      "sorts the currency codes without changing the amounts in %j",
      (value) => {
        expect(formatInventoryEntries(value)).toEqual([
          { currency: "IRAUSD", amount: "-18000" },
          { currency: "USD", amount: "123.4500" },
          { currency: "VACHR", amount: "-135" },
        ]);
      },
    );

    it("compares currency codes by their characters", () => {
      expect(
        formatInventoryEntries({
          "QA-USD": "1",
          "QA/USD": "2",
          QAA: "3",
          "QA.USD": "4",
        }).map((entry) => entry.currency),
      ).toEqual(["QA-USD", "QA.USD", "QA/USD", "QAA"]);
    });

    it("recognizes inventory-like dtypes only", () => {
      expect(isInventoryLikeDtype("Inventory")).toBe(true);
      expect(isInventoryLikeDtype("Amount")).toBe(true);
      expect(isInventoryLikeDtype("Position")).toBe(false);
      expect(isInventoryLikeDtype(undefined)).toBe(false);
    });
  });
});
