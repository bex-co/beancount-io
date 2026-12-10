export interface TranslationEntry {
  message: string;
  description: string;
}

const esDangerZoneSection: Record<string, TranslationEntry> = {
  "page.settings.deleteLedgerConfirmation": {
    message:
      "Esta acción eliminará de forma permanente «{name}» y todos sus datos.",
    description: "Warning in the deletion dialog with the ledger name",
  },
  "page.settings.deleteLedgerDialogDescription": {
    message:
      "Esta acción no se puede deshacer. Esto eliminará permanentemente el libro mayor y todos los datos asociados.",
    description: "Dialog description for ledger deletion",
  },
  "page.settings.warning": {
    message: "Advertencia",
    description: "Warning alert title",
  },
  "page.settings.dangerZoneDescription": {
    message: "Acciones irreversibles que pueden causar pérdida de datos",
    description: "Description for danger zone section",
  },
  "page.settings.deleteLedgerConfirmLabel": {
    message: "Escribe «{name}» para confirmar",
    description:
      "Label instructing the reader to type the ledger name to confirm deletion",
  },
  "page.settings.deleteLedgerWarning": {
    message:
      "Eliminar un libro mayor es permanente y no se puede deshacer. Todos los datos, incluidas las transacciones, documentos e historial se perderán.",
    description: "Warning message about ledger deletion consequences",
  },
};

export default esDangerZoneSection;
