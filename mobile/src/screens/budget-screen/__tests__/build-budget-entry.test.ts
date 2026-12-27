import { buildBudgetEntry, readBudgetAmount } from "../build-budget-entry";
import { budgetDirection } from "../selectors/budget-selectors";

/** Whether Add Budget reads the text as one amount, in English. */
const isBudgetAmount = (text: string) =>
  readBudgetAmount(text).kind === "decimal";

describe("buildBudgetEntry", () => {
  const base = {
    account: "Expenses:Food:Groceries",
    interval: "MONTHLY",
    number: "500",
    currency: "USD",
    date: new Date(2026, 7, 9),
  };

  it("dates the entry by the local calendar, not a UTC-shifted day", () => {
    // Late local evening in a negative-offset zone rolls forward under
    // toISOString(); the shared formatter must not.
    const entry = buildBudgetEntry({
      ...base,
      date: new Date(2026, 0, 31, 23, 30),
    });

    expect(entry.budget?.date).toBe("2026-01-31");
  });

  it("builds the budget entry the schema expects", () => {
    expect(buildBudgetEntry(base)).toEqual({
      type: "BUDGET",
      budget: {
        account: "Expenses:Food:Groceries",
        interval: "MONTHLY",
        date: "2026-08-09",
        amount: { number: "500", currency: "USD" },
      },
    });
  });

  it("preserves a negative amount, which declares an income target", () => {
    const entry = buildBudgetEntry({ ...base, number: "-5000" });

    expect(entry.budget?.amount.number).toBe("-5000");
  });

  // w21/697: Add Budget turned "30,000" JPY into 30.000.
  it("reads a lone group of three as thousands in a zero-decimal currency", () => {
    const jpy = (number: string, currency = "JPY") =>
      buildBudgetEntry({ ...base, number, currency }).budget?.amount.number;
    expect(jpy("30,000")).toBe("30000");
    expect(jpy("30.000")).toBe("30000");
    expect(jpy("30,000", " jpy ")).toBe("30000");
    // In USD the English comma groups too (w23-routine/384); the point does not.
    expect(jpy("30,000", "USD")).toBe("30000");
    expect(jpy("30.000", "USD")).toBe("30.000");
  });

  it("passes decimals through verbatim rather than coercing to a number", () => {
    const entry = buildBudgetEntry({ ...base, number: "1234.50" });

    expect(entry.budget?.amount.number).toBe("1234.50");
  });

  it("normalizes stray whitespace and casing from the form", () => {
    const entry = buildBudgetEntry({
      ...base,
      account: "  Expenses:Food  ",
      currency: " usd ",
      number: " 500 ",
      interval: "monthly",
    });

    expect(entry.budget?.account).toBe("Expenses:Food");
    expect(entry.budget?.amount.currency).toBe("USD");
    expect(entry.budget?.amount.number).toBe("500");
    expect(String(entry.budget?.interval)).toBe("MONTHLY");
  });

  describe("on an account under the ledger's income root", () => {
    const income = { ...base, account: "Income:Salary", incomeRoot: "Income" };

    it("stores a positively typed amount as an income target", () => {
      const entry = buildBudgetEntry({ ...income, number: "5000" });

      expect(entry.budget?.amount.number).toBe("-5000");
      expect(budgetDirection(Number(entry.budget?.amount.number))).toBe(-1);
    });

    it("keeps an amount already typed negative, and decimals verbatim", () => {
      expect(
        buildBudgetEntry({ ...income, number: "-5000" }).budget?.amount.number,
      ).toBe("-5000");
      expect(
        buildBudgetEntry({ ...income, number: "+1234.50" }).budget?.amount
          .number,
      ).toBe("-1234.50");
    });

    it("stores a zero income target unsigned, whatever sign was typed", () => {
      for (const [typed, stored] of [
        ["-0", "0"],
        ["-0.", "0"],
        ["-0.00", "0.00"],
        ["+0", "0"],
        ["0", "0"],
      ] as const) {
        expect(
          buildBudgetEntry({ ...income, number: typed }).budget?.amount.number,
        ).toBe(stored);
      }
    });

    it("follows a localized root and nested accounts, not a name prefix", () => {
      expect(
        buildBudgetEntry({
          ...base,
          account: "Einnahmen:Gehalt:Bonus",
          incomeRoot: "Einnahmen",
          number: "300",
        }).budget?.amount.number,
      ).toBe("-300");
      expect(
        buildBudgetEntry({
          ...base,
          account: "IncomeTax:Refund",
          incomeRoot: "Income",
        }).budget?.amount.number,
      ).toBe("500");
    });

    // w21/302: a negative amount reads as an income target, so an Expenses cap
    // typed "-500" showed always red and "0% used".
    it("stores a spending cap positive whatever sign was typed", () => {
      const expense = { ...base, incomeRoot: "Income" };
      for (const typed of ["-500", "+500", "500"]) {
        const number = buildBudgetEntry({ ...expense, number: typed }).budget
          ?.amount.number;
        expect(number).toBe("500");
        expect(budgetDirection(Number(number))).toBe(1);
      }
      expect(
        buildBudgetEntry({ ...expense, number: "-1234.50" }).budget?.amount
          .number,
      ).toBe("1234.50");
    });

    it("leaves expense budgets, and any budget without a known root, as typed", () => {
      expect(
        buildBudgetEntry({ ...base, incomeRoot: "Income" }).budget?.amount
          .number,
      ).toBe("500");
      expect(
        buildBudgetEntry({ ...income, incomeRoot: undefined, number: "5000" })
          .budget?.amount.number,
      ).toBe("5000");
    });
  });
});

describe("isBudgetAmount", () => {
  // Add Budget enabled Done for any non-empty text and wrote it verbatim, so
  // `12..3`, `abc` or `1 000` committed an unparsable `custom "budget"` line
  // (w0/038).
  it("accepts plain decimal amounts, signed or not", () => {
    for (const text of ["500", "-50", "+12", "0.5", "49.99", " 500 ", "0"]) {
      expect(isBudgetAmount(text)).toBe(true);
    }
  });

  it("refuses text the ledger cannot parse as a number", () => {
    for (const text of [
      "12..3",
      "9".repeat(29),
      "abc",
      "1,23,4",
      "$500",
      "1,5e2",
      "1.2.3,4",
      "-",
      "",
      "   ",
    ]) {
      expect(isBudgetAmount(text)).toBe(false);
    }
  });

  // w21/514: a German "49,99" was refused although New Transaction accepts it.
  it("reads the decimal comma and the grouping New Transaction reads", () => {
    const written = (number: string) =>
      buildBudgetEntry({
        account: "Expenses:Food",
        interval: "MONTHLY",
        number,
        currency: "EUR",
        date: new Date(2026, 9, 22),
      }).budget?.amount.number;
    expect(written("49,99")).toBe("49.99");
    expect(written("1,234.56")).toBe("1234.56");
    expect(written("1.234,56")).toBe("1234.56");
    expect(written("1 234,56")).toBe("1234.56");
    expect(written(".5")).toBe("0.5");
    // The ledger's exponent form, expanded to the plain decimal the
    // `custom "budget"` line takes, as the dashboard's budget books it.
    // (w0/038 refused it when the typed text was written verbatim.)
    expect(written("1e3")).toBe("1000");
    expect(written("1\t234.56")).toBe("1234.56");
    for (const text of ["49,99", "1,234.56", "1.234,56", ".5", "1e3"]) {
      expect(isBudgetAmount(text)).toBe(true);
    }
  });

  it("gates Add Budget's Done and names the problem under the field", () => {
    const source = require("fs").readFileSync(
      require("path").join(
        __dirname,
        "..",
        "..",
        "add-budget-screen",
        "add-budget-screen.tsx",
      ),
      "utf8",
    ) as string;
    expect(
      source.includes("readBudgetAmount(amount, minorUnits, commaDecimal);"),
    ).toBe(true);
    expect(source.includes("const amountOk = amountNumber !== null;")).toBe(
      true,
    );
    const guard = source.match(/const canSubmit =[\s\S]*?;/);
    expect(guard?.[0].includes("amountOk")).toBe(true);
    expect(guard?.[0].includes("amount.trim().length > 0")).toBe(false);
    expect(source.includes('{t("budgetAmountInvalid")}')).toBe(true);
  });
});

// w21/392: Add Budget's amount check was ASCII-only, so ۵۰۰ was refused although
// New Transaction accepts it.
describe("a budget amount typed with other keyboards' digits", () => {
  it("is accepted as an amount", () => {
    for (const text of ["۵۰۰", "٥٠٠", "５００", "۵۰۰٫۵۰", "-۵۰۰", " ۱۲۳ "]) {
      expect(isBudgetAmount(text)).toBe(true);
    }
  });

  it("still refuses what is not a number", () => {
    for (const text of ["۵۰۰abc", "12..3"]) {
      expect(isBudgetAmount(text)).toBe(false);
    }
  });

  it("is written to the ledger as ASCII, with the sign rules unchanged", () => {
    const entry = (number: string, account: string) =>
      buildBudgetEntry({
        account,
        interval: "monthly",
        number,
        currency: "usd",
        date: new Date(2026, 9, 21),
        incomeRoot: "Income",
      }).budget?.amount.number;
    expect(entry("۵۰۰", "Expenses:Food")).toBe("500");
    expect(entry("٥٠٠٫٥", "Expenses:Food")).toBe("500.5");
    expect(entry("-۵۰۰", "Expenses:Food")).toBe("500");
    expect(entry("۵۰۰", "Income:Salary")).toBe("-500");
  });
});

// w23-routine/334: Add Budget refused a fullwidth minus (U+FF0D) or plus
// (U+FF0B), though it reads "５００" and an ASCII "-500" or "+500".
describe("a budget amount typed with a fullwidth sign", () => {
  it("is accepted as an amount", () => {
    for (const text of ["－５００", "＋５００", "－500", "＋500"]) {
      expect(isBudgetAmount(text)).toBe(true);
    }
    expect(isBudgetAmount("－")).toBe(false);
    expect(isBudgetAmount("＋")).toBe(false);
  });

  it("is written under the sign rules for spending caps and income targets", () => {
    const entry = (number: string, account: string, incomeRoot?: string) =>
      buildBudgetEntry({
        account,
        interval: "monthly",
        number,
        currency: "usd",
        date: new Date(2026, 11, 10),
        incomeRoot,
      }).budget?.amount.number;
    expect(entry("－５００", "Expenses:Food", "Income")).toBe("500");
    expect(entry("＋５００", "Expenses:Food", "Income")).toBe("500");
    expect(entry("－５００", "Income:Salary", "Income")).toBe("-500");
    expect(entry("＋５００", "Income:Salary", "Income")).toBe("-500");
    expect(entry("－５００", "Expenses:Food")).toBe("-500");
    expect(entry("＋５００", "Expenses:Food")).toBe("500");
  });
});
