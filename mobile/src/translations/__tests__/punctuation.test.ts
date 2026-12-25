import {
  formatFeedDate,
  formatLedgerDate,
  formatLedgerDateShort,
} from "../../common/date-format";
import { percentSign, setNumberLocale } from "../../common/number-locale";
import { en } from "../en";
import { localeModules, translationLocales } from "./locale-parity";

// w21/991: "38 %" and "73%" in one language, and three ASCII dots for an ellipsis.
describe("punctuation in the translations", () => {
  const strings = (locale: string): [string, string][] =>
    Object.entries(locale === "en" ? en : localeModules[locale]!).flatMap(
      ([key, value]) =>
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

  // w23-routine/389: German drew "83%" on the Budget card while its sentence
  // said "83 % genutzt". The sign the app draws (`percentSign`) is the one each
  // language's sentences write after `{{percent}}`, space and all.
  it("draws a percent the way the sentences write it", () => {
    try {
      for (const locale of ["en", ...translationLocales()]) {
        setNumberLocale(locale);
        const written = new Set(
          strings(locale).flatMap(([, text]) =>
            [...text.matchAll(/\{\{percent\}\}(.?[%٪])/gu)].map(
              (match) => match[1]!,
            ),
          ),
        );
        expect([locale, [...written]]).toEqual([locale, [percentSign()]]);
      }
    } finally {
      setNumberLocale("en");
    }
  });

  // w23-routine/322: "数据不足,暂无法绘制图表" and "保存成功!" among full-width marks.
  it("writes Chinese punctuation full-width after a Chinese character", () => {
    const offenders = strings("zh")
      .filter(([, text]) => /\p{Script=Han}[,!?;:]/u.test(text))
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });

  // w7/m7/t005, w7/012: Bulgarian, Russian and Ukrainian dates end in an
  // abbreviated "year" with its own period ("11 января 2027 г."), so a
  // sentence that ended on the date read "г.. Этот план" on the plan card and
  // "г.. Измените дату" in the account picker. Each key that takes a date is
  // listed with the formatter its screen fills it with, so a new one has to
  // say which.
  it("puts no second period after a date", () => {
    const ledger = (locale: string) => formatLedgerDate("2027-01-11", locale);
    const short = (locale: string) =>
      formatLedgerDateShort("2027-01-11", locale);
    const feed = (locale: string) =>
      formatFeedDate("2027-01-11T12:00:00.000Z", locale);
    // Server text that names the date as the app saves it.
    const iso = () => "2027-01-11";
    const dateFormats: Record<string, (locale: string) => string> = {
      merchantsNextExpected: short,
      merchantsDueOn: short,
      merchantsLastPaid: short,
      merchantsScheduled: short,
      planRenewsOn: feed,
      planEndsOn: feed,
      planChangesOn: feed,
      planChangesToOn: feed,
      planStartsOn: feed,
      planDeferredStartAppStore: feed,
      planDeferredStartGooglePlay: feed,
      planOverlapAppStore: feed,
      planOverlapGooglePlay: feed,
      accountPickerClosedOn: ledger,
      accountPickerOpensOn: ledger,
      accountPickerOpenLater: ledger,
      accountPickerNoBudgetAccountOpen: ledger,
      accountPickerBudgetOpensLater: ledger,
      pricesNotUpdatedSince: short,
      valuationPriceDate: short,
      ledgerEntryDashedDate: iso,
      openAccountClosesLater: ledger,
      openAccountOpensLater: ledger,
      openAccountClosed: ledger,
      dateSectionHeaderTotal: ledger,
      accountClosedOn: short,
      budgetStartsOn: ledger,
      budgetDeleteNamed: ledger,
      budgetDeleteMessage: ledger,
    };
    const dateKeys = [
      ...new Set(
        strings("en")
          .filter(([, text]) => text.includes("{{date}}"))
          .map(([key]) => key.split(".")[0]!),
      ),
    ];
    expect(dateKeys.sort()).toEqual(Object.keys(dateFormats).sort());
    for (const locale of ["en", ...translationLocales()]) {
      const offenders = strings(locale)
        .filter(([, text]) => text.includes("{{date}}"))
        .filter(([key, text]) =>
          text
            .replaceAll("{{date}}", dateFormats[key.split(".")[0]!]!(locale))
            .includes(".."),
        )
        .map(([key]) => key);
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
