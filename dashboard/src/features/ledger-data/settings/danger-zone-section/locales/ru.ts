export interface TranslationEntry {
  message: string;
  description: string;
}

const ruDangerZoneSection: Record<string, TranslationEntry> = {
  "page.settings.deleteLedgerConfirmation": {
    message: "Книга «{name}» и все её данные будут безвозвратно удалены.",
    description: "Warning in the deletion dialog with the ledger name",
  },
  "page.settings.deleteLedgerDialogDescription": {
    message:
      "Это действие не может быть отменено. Книга и все связанные данные будут удалены навсегда.",
    description: "Dialog description for ledger deletion",
  },
  "page.settings.warning": {
    message: "Предупреждение",
    description: "Warning alert title",
  },
  "page.settings.dangerZoneDescription": {
    message: "Необратимые действия, которые могут привести к потере данных",
    description: "Description for danger zone section",
  },
  "page.settings.deleteLedgerConfirmLabel": {
    message: "Введите «{name}» для подтверждения",
    description:
      "Label instructing the reader to type the ledger name to confirm deletion",
  },
  "page.settings.deleteLedgerWarning": {
    message:
      "Удаление книги необратимо. Все данные, включая транзакции, документы и историю, будут утеряны.",
    description: "Warning message about ledger deletion consequences",
  },
};

export default ruDangerZoneSection;
