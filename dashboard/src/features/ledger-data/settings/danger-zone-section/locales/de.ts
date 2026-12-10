export interface TranslationEntry {
  message: string;
  description: string;
}

const deDangerZoneSection: Record<string, TranslationEntry> = {
  "page.settings.deleteLedgerConfirmation": {
    message:
      "Dadurch werden {name} und alle zugehörigen Daten dauerhaft gelöscht.",
    description: "Warning in the deletion dialog with the ledger name",
  },
  "page.settings.deleteLedgerDialogDescription": {
    message:
      "Diese Aktion kann nicht rückgängig gemacht werden. Dies löscht das Hauptbuch und alle zugehörigen Daten dauerhaft.",
    description: "Dialog description for ledger deletion",
  },
  "page.settings.warning": {
    message: "Warnung",
    description: "Warning alert title",
  },
  "page.settings.dangerZoneDescription": {
    message: "Unwiderrufliche Aktionen, die zu Datenverlust führen können",
    description: "Description for danger zone section",
  },
  "page.settings.deleteLedgerConfirmLabel": {
    message: "Geben Sie zur Bestätigung „{name}“ ein",
    description:
      "Label instructing the reader to type the ledger name to confirm deletion",
  },
  "page.settings.deleteLedgerWarning": {
    message:
      "Das Löschen eines Hauptbuchs ist dauerhaft und kann nicht rückgängig gemacht werden. Alle Daten, einschließlich Transaktionen, Dokumente und Verlauf, gehen verloren.",
    description: "Warning message about ledger deletion consequences",
  },
};

export default deDangerZoneSection;
