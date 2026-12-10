export interface TranslationEntry {
  message: string;
  description: string;
}

const bgDangerZoneSection: Record<string, TranslationEntry> = {
  "page.settings.deleteLedgerConfirmation": {
    message:
      "„{name}“ и всички данни в тази счетоводна книга ще бъдат изтрити окончателно.",
    description: "Warning in the deletion dialog with the ledger name",
  },
  "page.settings.deleteLedgerDialogDescription": {
    message:
      "Това действие не може да бъде отменено. Това ще изтрие окончателно книгата и всички свързани с нея данни.",
    description: "Dialog description for ledger deletion",
  },
  "page.settings.warning": {
    message: "Предупреждение",
    description: "Warning alert title",
  },
  "page.settings.dangerZoneDescription": {
    message: "Необратими действия, които могат да доведат до загуба на данни",
    description: "Description for danger zone section",
  },
  "page.settings.deleteLedgerConfirmLabel": {
    message: "За потвърждение въведете „{name}“",
    description:
      "Label instructing the reader to type the ledger name to confirm deletion",
  },
  "page.settings.deleteLedgerWarning": {
    message:
      "Изтриването на книга е окончателно и не може да бъде отменено. Всички данни, включително транзакции, документи и история, ще бъдат загубени.",
    description: "Warning message about ledger deletion consequences",
  },
};

export default bgDangerZoneSection;
