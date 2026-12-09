import { describe, expect, it } from "vitest";
import * as locales from "../locales";

const tokenUnits = {
  bg: /токен[аи]/u,
  ca: /tokens/u,
  de: /Tokens/u,
  en: /tokens/u,
  es: /tokens/u,
  fa: /توکن/u,
  fr: /jetons/u,
  ja: /トークン/u,
  ko: /토큰/u,
  nl: /tokens/u,
  pt: /tokens/u,
  ru: /токенов/iu,
  sk: /tokenov/u,
  uk: /токенів/iu,
  zh: /词元/u,
} satisfies Record<keyof typeof locales, RegExp>;

describe("the unit of the AI allowance", () => {
  it.each(Object.keys(tokenUnits) as (keyof typeof locales)[])(
    "%s names tokens on the usage panel and in Billing",
    (language) => {
      const messages = locales[language];
      const unit = tokenUnits[language];
      const [usage] = messages["aiAgent.upgradeDescription"].split(/[.。]/u);
      expect(messages["userSettings.aiCfoUsageCount"]).toMatch(unit);
      expect(messages["aiAgent.upgradeTitle"]).toMatch(unit);
      expect(usage).toMatch(unit);
      expect(usage).toContain("{used}");
      expect(usage).toContain("{max}");
      expect(messages["aiAgent.tokensPerMonth"]).toMatch(unit);
    },
  );
});
