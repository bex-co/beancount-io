export interface TranslationEntry {
  message: string;
  description: string;
}

const faDangerZoneSection: Record<string, TranslationEntry> = {
  "page.settings.deleteLedgerConfirmation": {
    message: "با این کار، «{name}» و تمام داده‌های آن برای همیشه حذف می‌شوند.",
    description: "Warning in the deletion dialog with the ledger name",
  },
  "page.settings.deleteLedgerDialogDescription": {
    message:
      "این عملیات قابل بازگشت نیست. دفتر و تمام داده‌های مرتبط به‌طور دائمی حذف خواهند شد.",
    description: "Dialog description for ledger deletion",
  },
  "page.settings.warning": {
    message: "هشدار",
    description: "Warning alert title",
  },
  "page.settings.dangerZoneDescription": {
    message:
      "عملیات‌های غیرقابل بازگشت که می‌توانند موجب از دست رفتن داده شوند",
    description: "Description for danger zone section",
  },
  "page.settings.deleteLedgerConfirmLabel": {
    message: "برای تأیید، «{name}» را وارد کنید",
    description:
      "Label instructing the reader to type the ledger name to confirm deletion",
  },
  "page.settings.deleteLedgerWarning": {
    message:
      "حذف دفتر دائمی است و قابل بازگشت نیست. تمام داده‌ها، از جمله تراکنش‌ها، اسناد و تاریخچه از دست خواهند رفت.",
    description: "Warning message about ledger deletion consequences",
  },
};

export default faDangerZoneSection;
