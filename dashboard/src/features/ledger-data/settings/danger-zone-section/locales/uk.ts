export interface TranslationEntry {
  message: string;
  description: string;
}

const ukDangerZoneSection: Record<string, TranslationEntry> = {
  "page.settings.deleteLedgerConfirmation": {
    message: "Книгу «{name}» та всі її дані буде видалено назавжди.",
    description: "Warning in the deletion dialog with the ledger name",
  },
  "page.settings.deleteLedgerDialogDescription": {
    message:
      "Цю дію неможливо скасувати. Це назавжди видалить книгу та всі пов'язані дані.",
    description: "Dialog description for ledger deletion",
  },
  "page.settings.warning": {
    message: "Попередження",
    description: "Warning alert title",
  },
  "page.settings.dangerZoneDescription": {
    message: "Незворотні дії, які можуть призвести до втрати даних",
    description: "Description for danger zone section",
  },
  "page.settings.deleteLedgerConfirmLabel": {
    message: "Введіть «{name}» для підтвердження",
    description:
      "Label instructing the reader to type the ledger name to confirm deletion",
  },
  "page.settings.deleteLedgerWarning": {
    message:
      "Видалення книги є остаточним і не може бути скасоване. Усі дані, зокрема транзакції, документи та історія, будуть втрачені.",
    description: "Warning message about ledger deletion consequences",
  },
};

export default ukDangerZoneSection;
