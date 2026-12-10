export interface TranslationEntry {
  message: string;
  description: string;
}

const frDangerZoneSection: Record<string, TranslationEntry> = {
  "page.settings.deleteLedgerConfirmation": {
    message:
      "Cette action supprimera définitivement « {name} » et toutes les données associées.",
    description: "Warning in the deletion dialog with the ledger name",
  },
  "page.settings.deleteLedgerDialogDescription": {
    message:
      "Cette action ne peut pas être annulée. Ceci supprimera définitivement le grand livre et toutes les données associées.",
    description: "Dialog description for ledger deletion",
  },
  "page.settings.warning": {
    message: "Avertissement",
    description: "Warning alert title",
  },
  "page.settings.dangerZoneDescription": {
    message: "Actions irréversibles pouvant entraîner une perte de données",
    description: "Description for danger zone section",
  },
  "page.settings.deleteLedgerConfirmLabel": {
    message: "Saisissez « {name} » pour confirmer",
    description:
      "Label instructing the reader to type the ledger name to confirm deletion",
  },
  "page.settings.deleteLedgerWarning": {
    message:
      "La suppression d'un grand livre est permanente et ne peut pas être annulée. Toutes les données, y compris les transactions, les documents et l'historique seront perdues.",
    description: "Warning message about ledger deletion consequences",
  },
};

export default frDangerZoneSection;
