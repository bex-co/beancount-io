export interface TranslationEntry {
  message: string;
  description: string;
}

const caDangerZoneSection: Record<string, TranslationEntry> = {
  "page.settings.deleteLedgerConfirmation": {
    message:
      "Aquesta acció suprimirà definitivament «{name}» i totes les seves dades.",
    description: "Warning in the deletion dialog with the ledger name",
  },
  "page.settings.deleteLedgerDialogDescription": {
    message:
      "Aquesta acció no es pot desfer. Això eliminarà permanentment el llibre i totes les dades associades.",
    description: "Dialog description for ledger deletion",
  },
  "page.settings.warning": {
    message: "Advertència",
    description: "Warning alert title",
  },
  "page.settings.dangerZoneDescription": {
    message: "Accions irreversibles que poden causar pèrdua de dades",
    description: "Description for danger zone section",
  },
  "page.settings.deleteLedgerConfirmLabel": {
    message: "Escriviu «{name}» per confirmar la supressió",
    description:
      "Label instructing the reader to type the ledger name to confirm deletion",
  },
  "page.settings.deleteLedgerWarning": {
    message:
      "Eliminar un llibre és permanent i no es pot desfer. Totes les dades, incloent transaccions, documents i historial es perdran.",
    description: "Warning message about ledger deletion consequences",
  },
};

export default caDangerZoneSection;
