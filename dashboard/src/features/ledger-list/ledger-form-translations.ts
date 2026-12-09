interface TranslationEntry {
  message: string;
  description: string;
}

type LedgerFormTranslationKey =
  | "page.dashboard.ledgerTemplate"
  | "page.dashboard.starterTemplate"
  | "page.dashboard.starterTemplateDescription"
  | "page.dashboard.sampleTemplate"
  | "page.dashboard.sampleTemplateDescription"
  | "page.dashboard.ledgerCurrency"
  | "page.dashboard.ledgerCurrencyDescription"
  | "page.dashboard.ledgerCurrencyInvalid";

const descriptions: Record<LedgerFormTranslationKey, string> = {
  "page.dashboard.ledgerTemplate": "Label for the ledger template picker",
  "page.dashboard.starterTemplate": "Name of the starter ledger template",
  "page.dashboard.starterTemplateDescription":
    "Description of the starter ledger template",
  "page.dashboard.sampleTemplate": "Name of the sample ledger template",
  "page.dashboard.sampleTemplateDescription":
    "Description of the detailed sample ledger template",
  "page.dashboard.ledgerCurrency":
    "Label for the operating-currency picker of a new Starter ledger",
  "page.dashboard.ledgerCurrencyDescription":
    "Hint under the new ledger's currency picker",
  "page.dashboard.ledgerCurrencyInvalid":
    "Validation message when the currency picker holds no listed currency",
};

export function buildLedgerFormTranslations(
  messages: Record<LedgerFormTranslationKey, string>,
): Record<LedgerFormTranslationKey, TranslationEntry> {
  return Object.fromEntries(
    Object.entries(messages).map(([key, message]) => [
      key,
      { message, description: descriptions[key as LedgerFormTranslationKey] },
    ]),
  ) as Record<LedgerFormTranslationKey, TranslationEntry>;
}
