export interface TranslationEntry {
  message: string;
  description: string;
}

const koDangerZoneSection: Record<string, TranslationEntry> = {
  "page.settings.deleteLedgerConfirmation": {
    message:
      "이 작업을 수행하면 ‘{name}’ 및 모든 관련 데이터가 영구적으로 삭제됩니다.",
    description: "Warning in the deletion dialog with the ledger name",
  },
  "page.settings.deleteLedgerDialogDescription": {
    message:
      "이 작업은 되돌릴 수 없습니다. 장부와 모든 관련 데이터가 영구적으로 삭제됩니다.",
    description: "Dialog description for ledger deletion",
  },
  "page.settings.warning": {
    message: "경고",
    description: "Warning alert title",
  },
  "page.settings.dangerZoneDescription": {
    message: "데이터 손실을 일으킬 수 있는 되돌릴 수 없는 작업",
    description: "Description for danger zone section",
  },
  "page.settings.deleteLedgerConfirmLabel": {
    message: "“{name}”라고 입력하여 확인하세요",
    description:
      "Label instructing the reader to type the ledger name to confirm deletion",
  },
  "page.settings.deleteLedgerWarning": {
    message:
      "장부 삭제는 영구적이며 되돌릴 수 없습니다. 거래, 문서, 기록을 포함한 모든 데이터가 손실됩니다.",
    description: "Warning message about ledger deletion consequences",
  },
};

export default koDangerZoneSection;
