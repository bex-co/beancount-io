import fs from "fs";
import path from "path";
import { writesDecimalComma } from "../../../common/number-locale";
import { readBudgetAmount } from "../../budget-screen/build-budget-entry";
import { budgetAmountPlaceholder } from "../amount-placeholder";

// Update Budget's Amount showed a stock "500" that read as the budget's
// current value (w21/034).
describe("budgetAmountPlaceholder", () => {
  it("shows the budget's current amount when updating", () => {
    expect(budgetAmountPlaceholder(true, "900.50 USD", false)).toBe("900.50");
    // An income target is stored negative; the form asks for it positive (w21/399).
    expect(budgetAmountPlaceholder(true, "-1200 USD", false)).toBe("1200");
  });

  it("keeps the example when adding, or when the amount is unreadable", () => {
    for (const commaDecimal of [false, true]) {
      expect(budgetAmountPlaceholder(false, "900.50 USD", commaDecimal)).toBe(
        "500",
      );
      expect(budgetAmountPlaceholder(true, undefined, commaDecimal)).toBe(
        "500",
      );
      expect(budgetAmountPlaceholder(true, "lots", commaDecimal)).toBe("500");
    }
  });

  // A budget of 1.25 is stored `1.250`, which German reads as 1250 while the
  // card above says "1,250 $". The placeholder is written as the dashboard
  // writes its Update Budget amount (`readableAmount`): in the language's
  // decimal comma only where the ledger's spelling could mean either amount.
  // Typed as shown, each one reads back as the budget's amount; German's
  // `1,250` asks which amount it is, and its decimal choice is that amount
  // (w23-routine/386).
  const rows: [
    locale: string,
    current: string,
    shown: string,
    readBack: "decimal" | "asks",
  ][] = [
    ["en", "1.250 USD", "1.250", "decimal"],
    ["en", "1250.75 USD", "1250.75", "decimal"],
    ["en", "-4250.50 USD", "4250.50", "decimal"],
    ["en", "-1.250 USD", "1.250", "decimal"],
    ["en", "500 USD", "500", "decimal"],
    ["de", "1.250 USD", "1,250", "asks"],
    ["de", "12.345 EUR", "12,345", "asks"],
    ["de", "-1.250 USD", "1,250", "asks"],
    ["de", "1250.75 USD", "1250.75", "decimal"],
    ["de", "-4250.50 USD", "4250.50", "decimal"],
    ["de", "0.500 USD", "0.500", "decimal"],
    ["de", "1.2500 USD", "1.2500", "decimal"],
    ["de", "500 USD", "500", "decimal"],
    ["fa", "1.250 USD", "1.250", "decimal"],
    ["fa", "1250.75 USD", "1250.75", "decimal"],
    ["fa", "-4250.50 USD", "4250.50", "decimal"],
    ["fa", "500 USD", "500", "decimal"],
  ];
  for (const [locale, current, shown, readBack] of rows) {
    const commaDecimal = writesDecimalComma(locale);
    const amount = current.split(" ")[0].replace(/^-/, "");

    it(`shows ${current} as "${shown}" in ${locale}`, () => {
      expect(budgetAmountPlaceholder(true, current, commaDecimal)).toBe(shown);
    });

    it(`reads "${shown}" typed in ${locale} back as ${amount}`, () => {
      const reading = readBudgetAmount(shown, 2, commaDecimal);
      expect(reading.kind === "ambiguous" ? "asks" : reading.kind).toBe(
        readBack,
      );
      expect(reading.kind === "invalid" ? null : reading.decimal).toBe(amount);
    });
  }

  it("is passed from the card in the app language, never prefilled into the field", () => {
    const read = (...parts: string[]) =>
      fs.readFileSync(path.join(__dirname, ...parts), "utf8");
    expect(
      read("..", "..", "budget-screen", "budget-screen.tsx").includes(
        "currentAmount: group.amount,",
      ),
    ).toBe(true);
    const form = read("..", "add-budget-screen.tsx");
    expect(
      form.includes("const commaDecimal = writesDecimalComma(locale);"),
    ).toBe(true);
    expect(
      /budgetAmountPlaceholder\([^)]*\bcommaDecimal,\s*\)/.test(form),
    ).toBe(true);
    expect(form.includes('const [amount, setAmount] = useState("");')).toBe(
      true,
    );
  });
});
