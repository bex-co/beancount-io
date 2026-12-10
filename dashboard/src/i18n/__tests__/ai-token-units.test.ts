import { describe, expect, it } from "vitest";
import * as locales from "../locales";

const tokenUnits = {
  bg: /токен[аи]/u,
  ca: /tokens/iu,
  de: /Tokens/u,
  en: /tokens/iu,
  es: /tokens/iu,
  fa: /توکن/u,
  fr: /jetons/iu,
  ja: /トークン/u,
  ko: /토큰/u,
  nl: /tokens/u,
  pt: /tokens/iu,
  ru: /токен(?:ы|ов)/iu,
  sk: /token(?:ov|y)/iu,
  uk: /токен(?:и|ів)/iu,
  zh: /词元/u,
} satisfies Record<keyof typeof locales, RegExp>;

const localizedAi: Partial<Record<keyof typeof locales, string>> = {
  bg: "ИИ",
  ca: "IA",
  de: "KI",
  es: "IA",
  fa: "هوش مصنوعی",
  fr: "IA",
  pt: "IA",
  ru: "ИИ",
  uk: "ШІ",
};

const billingTokenKeys = [
  "userSettings.aiCfoUsage",
  "userSettings.aiTokensPerMonth",
  "userSettings.unlimitedAiTokens",
  "userSettings.aiUsageUpgradeNudge",
  "userSettings.planChangeLimitAiTokens",
] as const;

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

  it.each(Object.keys(tokenUnits) as (keyof typeof locales)[])(
    "%s uses the same allowance term across Billing",
    (language) => {
      const messages = locales[language];
      for (const key of billingTokenKeys) {
        expect(messages[key], key).toMatch(tokenUnits[language]);
        const term = localizedAi[language];
        if (term) {
          expect(messages[key], key).toContain(term);
          expect(messages[key], key).not.toMatch(/\bAI\b/u);
        }
      }
    },
  );

  it("uses the Bulgarian counted form for a monthly allowance", () => {
    expect(locales.bg["userSettings.aiTokensPerMonth"]).toMatch(
      /\{count\} токена(?=\s|$)/u,
    );
    expect(locales.bg["aiAgent.upgradeTitle"]).toContain(localizedAi.bg);
  });
});
