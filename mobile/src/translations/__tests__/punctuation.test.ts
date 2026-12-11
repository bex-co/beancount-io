import { formatFeedDate } from "../../common/date-format";
import { en } from "../en";
import { localeModules, translationLocales } from "./locale-parity";

// w21/991: "38 %" and "73%" in one language, and three ASCII dots for an ellipsis.
describe("punctuation in the translations", () => {
  const strings = (locale: string): [string, string][] =>
    Object.entries(localeModules[locale]!).flatMap(([key, value]) =>
      typeof value === "string"
        ? [[key, value] as [string, string]]
        : Object.entries(value).map(
            ([form, text]) => [`${key}.${form}`, text] as [string, string],
          ),
    );

  it("writes a percent one way within a locale", () => {
    for (const locale of translationLocales()) {
      const separators = new Set<string>();
      for (const [, text] of strings(locale)) {
        for (const match of text.matchAll(/\{\{percent\}\}(.?)[%٪]/gu)) {
          separators.add(match[1] === "%" || match[1] === "٪" ? "" : match[1]!);
        }
      }
      expect([locale, [...separators].length <= 1]).toEqual([locale, true]);
    }
    // German, French and Slovak set the sign off with a no-break space.
    for (const locale of ["de", "fr", "sk"]) {
      expect(
        (localeModules[locale]!.breakdownRowShareSpending as string).includes(
          "{{percent}} %",
        ),
      ).toBe(true);
    }
  });

  // w23-routine/322: "数据不足,暂无法绘制图表" and "保存成功!" among full-width marks.
  it("writes Chinese punctuation full-width after a Chinese character", () => {
    const offenders = strings("zh")
      .filter(([, text]) => /\p{Script=Han}[,!?;:]/u.test(text))
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });

  // w7/m7/t005: Bulgarian, Russian and Ukrainian dates end in an abbreviated
  // "year" with its own period ("11.01.2027 г."), so a sentence that ended on
  // the date read "г.. Този план" on the plan card.
  it("puts no second period after a date on the plan card", () => {
    const dateKeys = Object.entries(en)
      .filter(([key]) => key.startsWith("plan"))
      .filter(([, value]) => String(value).includes("{{date}}"))
      .map(([key]) => key);
    expect(dateKeys.includes("planDeferredStartAppStore")).toBe(true);
    for (const locale of ["en", ...translationLocales()]) {
      const date = formatFeedDate("2027-01-11T12:00:00.000Z", locale);
      const catalog =
        locale === "en"
          ? (en as Record<string, unknown>)
          : localeModules[locale]!;
      const offenders = dateKeys.filter((key) =>
        String(catalog[key])
          .replaceAll("{{date}}", date)
          .replaceAll("{{plan}}", "Premium")
          .includes(".."),
      );
      expect([locale, offenders]).toEqual([locale, []]);
    }
  });

  it("ends no string in three ASCII dots", () => {
    for (const locale of translationLocales()) {
      const offenders = strings(locale)
        .filter(([, text]) => /[^.]\.\.\.$/u.test(text))
        .map(([key]) => key);
      expect([locale, offenders]).toEqual([locale, []]);
    }
  });
});
