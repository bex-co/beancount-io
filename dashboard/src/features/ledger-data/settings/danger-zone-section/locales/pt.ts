export interface TranslationEntry {
  message: string;
  description: string;
}

const ptDangerZoneSection: Record<string, TranslationEntry> = {
  "page.settings.deleteLedgerConfirmation": {
    message:
      "Esta ação excluirá permanentemente “{name}” e todos os dados associados.",
    description: "Warning in the deletion dialog with the ledger name",
  },
  "page.settings.deleteLedgerDialogDescription": {
    message:
      "Esta ação não pode ser desfeita. Isso excluirá permanentemente o livro-razão e todos os dados associados.",
    description: "Dialog description for ledger deletion",
  },
  "page.settings.warning": {
    message: "Aviso",
    description: "Warning alert title",
  },
  "page.settings.dangerZoneDescription": {
    message: "Ações irreversíveis que podem causar perda de dados",
    description: "Description for danger zone section",
  },
  "page.settings.deleteLedgerConfirmLabel": {
    message: "Digite “{name}” para confirmar",
    description:
      "Label instructing the reader to type the ledger name to confirm deletion",
  },
  "page.settings.deleteLedgerWarning": {
    message:
      "Excluir um livro-razão é permanente e não pode ser desfeito. Todos os dados, incluindo transações, documentos e histórico serão perdidos.",
    description: "Warning message about ledger deletion consequences",
  },
};

export default ptDangerZoneSection;
