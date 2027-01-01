export interface TranslationEntry {
  message: string;
  description: string;
}

const deCollaboratorsSection: Record<string, TranslationEntry> = {
  "page.settings.collaboratorsDescription": {
    message:
      "Verwalten Sie, wer auf dieses Hauptbuch zugreifen und daran mitarbeiten kann",
    description: "Description for collaborators settings section",
  },
  "collaboration.collaboratorAddedSuccess_one": {
    message: "{count} Mitwirkender hinzugefügt",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_other": {
    message: "{count} Mitwirkende hinzugefügt",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorUpdatedSuccess_one": {
    message: "Berechtigung für {count} Mitwirkenden aktualisiert",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_other": {
    message: "Berechtigung für {count} Mitwirkende aktualisiert",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorRemovedSuccess": {
    message: "Mitarbeiter erfolgreich entfernt",
    description: "Success message when collaborator is removed",
  },
  "collaboration.collaborators": {
    message: "Mitarbeiter",
    description: "People who can access the ledger",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "Der Tarif des Eigentümers dieses Hauptbuchs erlaubt keine weiteren Mitarbeiter. Nur der Eigentümer kann für mehr upgraden.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToRemoveCollaborator": {
    message: "Mitarbeiter konnte nicht entfernt werden",
    description: "Error message when removing collaborator fails",
  },
  "collaboration.leftLedgerSuccess": {
    message: "Erfolgreich aus dem Repository ausgetreten",
    description: "Success message when user exits the repository",
  },
  "collaboration.failedToLeaveLedger": {
    message: "Fehler beim Verlassen des Repositorys",
    description: "Error message when exiting repository fails",
  },
  "collaboration.leaveLedger": {
    message: "Hauptbuch verlassen",
    description: "Dialog title for leaving a shared ledger",
  },
  "collaboration.leaveLedgerConfirmation": {
    message:
      "Sind Sie sicher, dass Sie dieses Hauptbuch verlassen möchten? Sie verlieren den Zugriff und müssen erneut eingeladen werden, um wieder Zugriff zu erhalten.",
    description: "Confirmation message for leaving a shared ledger",
  },
  "collaboration.leaveLedgerNamed": {
    message: "Hauptbuch verlassen ({ledger})",
    description: "Accessible name for the button to leave a specific ledger",
  },
  "collaboration.confirmLeave": {
    message: "Hauptbuch verlassen",
    description: "Button text to confirm leaving the ledger",
  },
  "collaboration.joined": {
    message: "Beigetreten",
    description: "Table column header for join date",
  },
  "collaboration.noCollaborators": {
    message: "Keine Mitarbeiter",
    description: "Empty state title when no collaborators exist",
  },
  "collaboration.noCollaboratorsDescription": {
    message: "Dieses Hauptbuch hat noch keine Mitarbeiter.",
    description: "Empty state description for collaborators",
  },
  "collaboration.removeCollaborator": {
    message: "Mitarbeiter entfernen",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmation": {
    message:
      "Möchten Sie „{name}“ wirklich aus diesem Hauptbuch entfernen? Dieser Vorgang kann nicht rückgängig gemacht werden.",
    description:
      "Confirmation question with the collaborator's name and a warning that removal is permanent",
  },
  "collaboration.user": {
    message: "Benutzer",
    description: "Table column header for user",
  },
};

export default deCollaboratorsSection;
