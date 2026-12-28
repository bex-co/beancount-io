import { describe, expect, it } from "vitest";
import { isCommaDecimalLanguage, parseTypedAmount } from "../typed-amount";

/**
 * A native number field read `4,50` as 450 in an English browser and booked
 * it silently (w2/120). The dashboard now reads the text itself.
 */
describe("parseTypedAmount", () => {
  const decimal = (value: string) => ({ kind: "decimal", decimal: value });

  it.each([
    // A lone separator before other than three digits is the decimal.
    ["4,50", true, "4.50"],
    ["4,50", false, "4.50"],
    ["4.50", true, "4.50"],
    ["0,500", true, "0.500"],
    // With both separators, the last one is the decimal.
    ["1.234,56", true, "1234.56"],
    ["1,234.56", false, "1234.56"],
    ["10 500,00", true, "10500.00"],
    // Swiss grouping by an apostrophe, straight or as smart punctuation
    // types it (U+2019), as `bea` and Smart Import read the same spelling.
    ["1'250.00", false, "1250.00"],
    ["1’250,50", true, "1250.50"],
    // The modifier-letter apostrophe (U+02BC) groups as mobile reads it.
    ["1ʼ250.00", false, "1250.00"],
    // Space grouping in threes, more than one group.
    ["1 234 567,89", true, "1234567.89"],
    // Repeated separators group thousands.
    ["1.234.567", false, "1234567"],
    ["1,234,567", true, "1234567"],
    // Indian (lakh) comma grouping, as mobile, Smart Import and bea read it:
    // a group of three after at least one pair, in either language.
    ["1,23,456.78", false, "123456.78"],
    ["1,00,000", false, "100000"],
    ["12,34,567", true, "1234567"],
    ["-1,23,45,678.90", false, "-12345678.90"],
    // Before three digits, an English reader means what English writes.
    ["4,500", false, "4500"],
    ["4.500", false, "4.500"],
    // Persian digits and separators, a typographic minus, the ledger's form.
    ["۴٫۵۰", false, "4.50"],
    ["−5", false, "-5"],
    ["1e3", false, "1000"],
    // Digits from other keyboards count, as mobile reads them: a Hindi,
    // Bengali, Tamil or Thai layout types its own digits.
    ["१२.५०", false, "12.50"],
    ["১২.৫০", false, "12.50"],
    ["௧௨.௫௦", false, "12.50"],
    ["๑๒.๕๐", false, "12.50"],
    ["१,२३४.५०", false, "1234.50"],
    // Direction marks a right-to-left keyboard or paste leaves around a
    // signed amount are not part of the number, as mobile strips them.
    ["\u200e-12.50", false, "-12.50"],
    ["12.50\u200e", false, "12.50"],
    // Whitespace beside a direction mark is not part of the number either,
    // as mobile strips the marks before it trims.
    ["\u200e 12.50", false, "12.50"],
    ["12.50 \u200e", false, "12.50"],
    ["\u200f 12,50", true, "12.50"],
    ["\u061c -12.50", false, "-12.50"],
    ["\u200e\t1,250.00", false, "1250.00"],
    // Full-width keyboard spelling uses the same rules as ASCII.
    ["１２．５０", false, "12.50"],
    ["＋１２．５０", false, "12.50"],
    ["－１２．５０", false, "-12.50"],
    ["１２，５０", true, "12.50"],
    ["１，２３４．５６", false, "1234.56"],
    ["１．２３４，５６", true, "1234.56"],
    ["１２e－２", false, "0.12"],
    ["９００７１９９２５４７４０９９３．０１", false, "9007199254740993.01"],
    // Controls: the ledger's own spelling is kept digit for digit.
    ["-12.50", true, "-12.50"],
    ["9007199254740993.01", false, "9007199254740993.01"],
  ])("reads %j (comma decimal: %s) as %s", (text, commaDecimal, expected) => {
    expect(parseTypedAmount(text, commaDecimal)).toEqual(decimal(expected));
  });

  it.each(["4,500", "4.500", "-1,250"])(
    "asks about %j in a comma-decimal language",
    (text) => {
      const parsed = parseTypedAmount(text, true);
      expect(parsed.kind).toBe("ambiguous");
    },
  );

  it("names both readings of an ambiguous amount", () => {
    expect(parseTypedAmount("4,500", true)).toEqual({
      kind: "ambiguous",
      grouped: "4500",
      decimal: "4.500",
    });
  });

  it.each(["－１．２３４", "－１，２３４"])(
    "preserves both possible readings of %j",
    (text) => {
      expect(parseTypedAmount(text, true)).toEqual({
        kind: "ambiguous",
        grouped: "-1234",
        decimal: "-1.234",
      });
    },
  );

  it.each([
    "abc",
    "123,45,678",
    "1.2.3,4,5",
    "--5",
    "4,5,6.7",
    "-\u200e 12.50",
  ])("refuses %j", (text) => {
    expect(parseTypedAmount(text, false)).toEqual({ kind: "invalid" });
  });

  // A trailing decimal mark after plain digits is the amount so far
  // (Beancount reads `123.` as 123), as mobile reads it. After a grouped
  // whole it stays refused, as mobile refuses `1,234,` (w21/996): the
  // grouped part could still grow a fraction, so booking the whole alone
  // would silently book a thousand times a German `1.234,` still being
  // typed.
  it.each([
    ["123.", false, "123"],
    ["123,", true, "123"],
  ])(
    "reads a trailing mark after plain digits %j as %s",
    (text, commaDecimal, expected) => {
      expect(parseTypedAmount(text, commaDecimal)).toEqual(decimal(expected));
    },
  );

  it.each(["1,234.", "1.234,", "1,234,567.", "12,34,567.", "1.234.567,"])(
    "refuses a trailing decimal mark after a grouped whole %j in either language",
    (text) => {
      expect(parseTypedAmount(text, false)).toEqual({ kind: "invalid" });
      expect(parseTypedAmount(text, true)).toEqual({ kind: "invalid" });
    },
  );

  // A grouping mark that does not group three digits is refused, not
  // stripped and guessed: `bea` and mobile refuse misgrouped separators
  // (`1'23.45` booked 123.45 here).
  it.each(["1'23.45", "12 34", "1 2345", "1٬23", "1 234 56"])(
    "refuses misgrouped %j",
    (text) => {
      expect(parseTypedAmount(text, false)).toEqual({ kind: "invalid" });
    },
  );

  it("treats blank as empty", () => {
    expect(parseTypedAmount("  ", true)).toEqual({ kind: "empty" });
  });

  it("knows which languages write a decimal comma", () => {
    expect(isCommaDecimalLanguage("de")).toBe(true);
    expect(isCommaDecimalLanguage("fr")).toBe(true);
    expect(isCommaDecimalLanguage("en")).toBe(false);
    expect(isCommaDecimalLanguage("zh")).toBe(false);
  });
});
