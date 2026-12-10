export interface TranslationEntry {
  message: string;
  description: string;
}

const nlDangerZoneSection: Record<string, TranslationEntry> = {
  "page.settings.deleteLedgerConfirmation": {
    message:
      "Hiermee verwijder je ‘{name}’ en alle bijbehorende gegevens definitief.",
    description: "Warning in the deletion dialog with the ledger name",
  },
  "page.settings.deleteLedgerDialogDescription": {
    message:
      "Deze actie kan niet ongedaan gemaakt worden. Dit zal het grootboek en alle bijbehorende gegevens permanent verwijderen.",
    description: "Dialog description for ledger deletion",
  },
  "page.settings.warning": {
    message: "Waarschuwing",
    description: "Warning alert title",
  },
  "page.settings.dangerZoneDescription": {
    message: "Onomkeerbare acties die gegevensverlies kunnen veroorzaken",
    description: "Description for danger zone section",
  },
  "page.settings.deleteLedgerConfirmLabel": {
    message: "Typ ‘{name}’ om te bevestigen",
    description:
      "Label instructing the reader to type the ledger name to confirm deletion",
  },
  "page.settings.deleteLedgerWarning": {
    message:
      "Een grootboek verwijderen is permanent en kan niet ongedaan gemaakt worden. Alle gegevens, inclusief transacties, documenten en geschiedenis gaan verloren.",
    description: "Warning message about ledger deletion consequences",
  },
};

export default nlDangerZoneSection;
