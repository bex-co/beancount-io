import { describe, expect, it } from "vitest";
import * as locales from "@/i18n/locales";

/**
 * The Ledger Settings heading promised "Manage operating currencies" in every
 * language, yet no section of the page changes them: operating_currency is
 * only a read-only row of the Beancount options table (w3-routine/660). The heading
 * names only what the page can change, so a reader is not sent looking for a
 * control that does not exist.
 */
const CURRENCY: Record<keyof typeof locales, RegExp> = {
  bg: /валут/i,
  ca: /divis|moned/i,
  de: /währung/i,
  en: /currenc/i,
  es: /divisa|moneda/i,
  // ارزش ("value") shares the letters of ارز ("currency").
  fa: /ارز(?!ش)/,
  fr: /devise|monnaie/i,
  ja: /通貨/,
  ko: /통화/,
  nl: /valuta/i,
  pt: /moeda|divisa/i,
  ru: /валют/i,
  sk: /(?<!\p{L})(?:men[aeyu]?|mien)(?!\p{L})/iu,
  uk: /валют/i,
  zh: /货币|币种/,
};

describe("Ledger Settings description (w3-routine/660)", () => {
  it.each(Object.entries(locales))(
    "does not promise a currency control in %s",
    (language, labels) => {
      const description = labels["common.pageDescription.settings"];
      expect(description).toContain("{ledgerName}");
      expect(description).not.toMatch(
        CURRENCY[language as keyof typeof locales],
      );
    },
  );
});
