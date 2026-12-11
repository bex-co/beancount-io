import { readFileSync } from "node:fs";
import path from "node:path";
import { decimalNumberRefusal } from "../decimal-number";

// w31-routine/457: no input schema carries the number pattern
// (w23-routine/033), so a refused amount states it after a colon, as a refused
// tag, currency or date does, with the rewrite first when the value spells a
// plain decimal another way. Stock Beancount 3.2.3 reads `1,000.00`, `(12.50)`
// (as 12.50) and `(1+2)*3` in a file; a structured number takes none of them.
describe("decimalNumberRefusal", () => {
  const RULE =
    "a number in a structured entry is digits with an optional leading `-` or `+` and an optional `.` fraction, as in 1234.56 or -12.50, with no currency, space or `_`; unlike a Beancount file, it takes no thousands separator, parentheses or arithmetic";
  const both = (inner: string) =>
    `write it as -${inner} if the parentheses mark a negative amount, as on a bank statement, or as ${inner} if they only group it, as Beancount's syntax reads them; `;

  it.each([
    ["1,000.00", "write it as 1000.00; "],
    ["-1,234.56", "write it as -1234.56; "],
    ["+1,234.5", "write it as +1234.5; "],
    ["1,234,567", "write it as 1234567; "],
    ["12,345,678.9", "write it as 12345678.9; "],
    ["$4.50", "write it as 4.50; "],
    ["-$4.50", "write it as -4.50; "],
    ["$-12.50", "write it as -12.50; "],
    ["€1,234.56", "write it as 1234.56; "],
    ["4.50€", "write it as 4.50; "],
    ["\u22125.00", "write it as -5.00; "],
    ["(12.50)", both("12.50")],
    ["(1,000.00)", both("1000.00")],
    ["($4.50)", both("4.50")],
    // A comma that could be a decimal mark, and anything else, get the rule alone.
    ["1,000", ""],
    ["0,01", ""],
    ["10,00", ""],
    ["1.234,56", ""],
    ["1.000,00", ""],
    ["0,001.5", ""],
    ["(-12.50)", ""],
    ["(1+2)*3", ""],
    ["-(12.50)", ""],
    ["4.50 USD", ""],
    ["1_000", ""],
    ["1 000", ""],
    ["abc", ""],
    ["", ""],
    ["$", ""],
  ])("states the rule a refused %p breaks", (value, rewrite) => {
    expect(decimalNumberRefusal(value)).toBe(
      `is not a decimal number: ${rewrite}${RULE}`,
    );
  });

  it.each([undefined, null, 12.5, true])(
    "states the rule alone for a %p that is no string",
    (value) => {
      expect(decimalNumberRefusal(value)).toBe(
        `is not a decimal number: ${RULE}`,
      );
    },
  );

  // Each rewrite the refusal offers, and each number its rule names, is one
  // the write takes.
  it.each([
    "1000.00",
    "-1234.56",
    "+1234.5",
    "1234567",
    "4.50",
    "-5.00",
    "12.50",
    "-12.50",
    "1234.56",
    "+5",
    "5.",
    ".5",
    "1e-7",
  ])("accepts %p", (value) => {
    expect(decimalNumberRefusal(value)).toBeNull();
  });

  // The ledger refuses with the same words for an in-process caller; the
  // packages share no code, so its source is read.
  it("words the refusal as the ledger service does", () => {
    const build = readFileSync(
      path.resolve(
        __dirname,
        "../../../../../../ledger/src/foundation/rustledger/entry-build.ts",
      ),
      "utf8",
    );
    const own = readFileSync(
      path.resolve(__dirname, "../decimal-number.ts"),
      "utf8",
    );
    const between = (source: string, start: string, end: string) => {
      const from = source.indexOf(start);
      return source.slice(from, source.indexOf(end, from) + end.length);
    };
    for (const [start, end] of [
      ["const NUMBER_RULE =", ";\n"],
      ["const GROUPED_THOUSANDS =", ";\n"],
      ["function plainDecimalSpelling(", "\n}\n"],
      ["function decimalRewrite(", "\n}\n"],
    ]) {
      const ours = between(own, start, end);
      expect(ours.length).toBeGreaterThan(start.length);
      expect(between(build, start, end)).toBe(ours);
    }
  });
});
