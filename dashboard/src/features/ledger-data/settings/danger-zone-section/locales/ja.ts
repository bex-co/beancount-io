export interface TranslationEntry {
  message: string;
  description: string;
}

const jaDangerZoneSection: Record<string, TranslationEntry> = {
  "page.settings.deleteLedgerConfirmation": {
    message: "「{name}」とそのすべてのデータが完全に削除されます。",
    description: "Warning in the deletion dialog with the ledger name",
  },
  "page.settings.deleteLedgerDialogDescription": {
    message:
      "この操作は元に戻せません。元帳とすべての関連データが永久に削除されます。",
    description: "Dialog description for ledger deletion",
  },
  "page.settings.warning": {
    message: "警告",
    description: "Warning alert title",
  },
  "page.settings.dangerZoneDescription": {
    message: "データ損失を引き起こす可能性のある元に戻せない操作",
    description: "Description for danger zone section",
  },
  "page.settings.deleteLedgerConfirmLabel": {
    message: "確認するには「{name}」と入力してください",
    description:
      "Label instructing the reader to type the ledger name to confirm deletion",
  },
  "page.settings.deleteLedgerWarning": {
    message:
      "元帳の削除は永久であり、元に戻すことはできません。取引、ドキュメント、履歴を含むすべてのデータが失われます。",
    description: "Warning message about ledger deletion consequences",
  },
};

export default jaDangerZoneSection;
