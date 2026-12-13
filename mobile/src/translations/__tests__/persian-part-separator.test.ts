import { localeModules } from "./locale-parity";

// w23-routine/388, 390: Persian's zero `۰` is a dot at mid height, so a middle
// dot `·` (U+00B7) beside a Persian digit reads as one more zero: "۱ ·" as
// "۱۰". Persian joins the parts of a line with "، " (`partSeparator`).
describe("Persian separators", () => {
  const fa = localeModules["fa"]! as Record<string, unknown>;
  const strings: [string, string][] = Object.entries(fa).flatMap(
    ([key, value]) =>
      typeof value === "string"
        ? [[key, value] as [string, string]]
        : Object.entries(value as Record<string, string>).map(
            ([form, text]) => [`${key}.${form}`, text] as [string, string],
          ),
  );
  // A placeholder is filled with a count, an amount or a date: digits.
  const filled = (text: string) => text.replace(/\{\{\w+\}\}/g, "۱");
  // Spaces and direction marks do not keep the two apart on screen.
  const gap = "[\\s\\u200e\\u200f\\u2066-\\u2069]*";
  const dotBesideDigit = new RegExp(
    `\\p{Nd}${gap}\\u00b7|\\u00b7${gap}\\p{Nd}`,
    "u",
  );

  it("reads every string, plural forms included", () => {
    expect(strings.length > 700).toBe(true);
    expect(strings.some(([key]) => key === "notInTotalCount.one")).toBe(true);
  });

  it("puts no middle dot beside a digit or a placeholder", () => {
    // The rule itself, on the strings 390 found.
    expect(dotBesideDigit.test(filled("بسته · {{date}}"))).toBe(true);
    expect(dotBesideDigit.test(filled("{{cost}} · سود"))).toBe(true);
    expect(dotBesideDigit.test("به ارزش بازار · قیمت")).toBe(false);

    const offenders = strings
      .filter(([, text]) => dotBesideDigit.test(filled(text)))
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });

  it("joins the cost basis line and the closed date with the Persian comma", () => {
    expect(String(fa["costBasisLine"]).includes("{{cost}}، ")).toBe(true);
    expect(fa["accountClosedOn"]).toBe("بسته، {{date}}");
  });
});
