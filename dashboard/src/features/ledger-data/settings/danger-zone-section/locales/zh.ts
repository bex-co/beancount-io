export interface TranslationEntry {
  message: string;
  description: string;
}

const zhDangerZoneSection: Record<string, TranslationEntry> = {
  "page.settings.deleteLedgerConfirmation": {
    message: "此操作将永久删除“{name}”以及其中的所有数据。",
    description: "Warning in the deletion dialog with the ledger name",
  },
  "page.settings.deleteLedgerDialogDescription": {
    message: "此操作无法撤销。这将永久删除账本及所有关联数据。",
    description: "Dialog description for ledger deletion",
  },
  "page.settings.warning": {
    message: "警告",
    description: "Warning alert title",
  },
  "page.settings.dangerZoneDescription": {
    message: "不可逆的操作，可能导致数据丢失",
    description: "Description for danger zone section",
  },
  "page.settings.deleteLedgerConfirmLabel": {
    message: "请输入“{name}”以确认",
    description:
      "Label instructing the reader to type the ledger name to confirm deletion",
  },
  "page.settings.deleteLedgerWarning": {
    message:
      "删除账本是永久性的，无法撤销。所有数据，包括交易、文档和历史记录都将丢失。",
    description: "Warning message about ledger deletion consequences",
  },
};

export default zhDangerZoneSection;
