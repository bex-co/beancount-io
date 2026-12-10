export interface TranslationEntry {
  message: string;
  description: string;
}

const enDangerZoneSection: Record<string, TranslationEntry> = {
  "page.settings.deleteLedgerConfirmation": {
    message: "This will permanently delete {name} and all of its data.",
    description: "Warning in the deletion dialog with the ledger name",
  },
  "page.settings.deleteLedgerDialogDescription": {
    message:
      "This action cannot be undone. This will permanently delete the ledger and all associated data.",
    description: "Dialog description for ledger deletion",
  },
  "page.settings.warning": {
    message: "Warning",
    description: "Warning alert title",
  },
  "page.settings.dangerZoneDescription": {
    message: "Irreversible actions that can cause data loss",
    description: "Description for danger zone section",
  },
  "page.settings.deleteLedgerConfirmLabel": {
    message: "Type {name} to confirm",
    description:
      "Label instructing the reader to type the ledger name to confirm deletion",
  },
  "page.settings.deleteLedgerWarning": {
    message:
      "Deleting a ledger is permanent and cannot be undone. All data, including transactions, documents, and history will be lost.",
    description: "Warning message about ledger deletion consequences",
  },
};

export default enDangerZoneSection;
