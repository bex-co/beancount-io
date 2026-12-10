export interface TranslationEntry {
  message: string;
  description: string;
}

const skDangerZoneSection: Record<string, TranslationEntry> = {
  "page.settings.deleteLedgerConfirmation": {
    message: "Účtovná kniha „{name}“ a všetky jej údaje sa natrvalo odstránia.",
    description: "Warning in the deletion dialog with the ledger name",
  },
  "page.settings.deleteLedgerDialogDescription": {
    message:
      "Túto akciu nie je možné vrátiť späť. Týmto trvalo vymažete knihu a všetky súvisiace údaje.",
    description: "Dialog description for ledger deletion",
  },
  "page.settings.warning": {
    message: "Upozornenie",
    description: "Warning alert title",
  },
  "page.settings.dangerZoneDescription": {
    message: "Nezvratné akcie, ktoré môžu spôsobiť stratu dát",
    description: "Description for danger zone section",
  },
  "page.settings.deleteLedgerConfirmLabel": {
    message: "Potvrďte zadaním názvu „{name}“",
    description:
      "Label instructing the reader to type the ledger name to confirm deletion",
  },
  "page.settings.deleteLedgerWarning": {
    message:
      "Vymazanie knihy je trvalé a nie je možné ho vrátiť späť. Všetky údaje vrátane transakcií, dokumentov a histórie budú stratené.",
    description: "Warning message about ledger deletion consequences",
  },
};

export default skDangerZoneSection;
