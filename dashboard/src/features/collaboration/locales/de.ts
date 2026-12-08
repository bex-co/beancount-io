export interface TranslationEntry {
  message: string;
  description: string;
}

const deCollaboration: Record<string, TranslationEntry> = {
  "collaboration.admin": {
    message: "Administrator",
    description: "Badge text for admin user",
  },
  "collaboration.permission": {
    message: "Berechtigung",
    description: "Label for permission selector",
  },
  "collaboration.read": {
    message: "Lesen",
    description: "Read permission level",
  },
  "collaboration.write": {
    message: "Schreiben",
    description: "Write permission level",
  },
  "collaboration.existingAccess": {
    message: "Bestehender Mitwirkender mit der Berechtigung „{permission}“",
    description:
      "Current access of a collaborator in invite results and selections",
  },
  "collaboration.accessAlreadyMatches": {
    message: "Hat bereits die ausgewählte Berechtigung",
    description:
      "Preview for a selected collaborator whose access matches the choice",
  },
  "collaboration.accessNeedsVerification": {
    message: "Die aktuelle Berechtigung muss geprüft werden",
    description:
      "Explains why a collaborator with unknown access cannot be updated from the invite dialog",
  },
  "collaboration.accessWillChange": {
    message: "Die Berechtigung ändert sich von „{current}“ zu „{requested}“",
    description:
      "Preview of a collaborator's current and requested permissions before saving",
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
  "collaboration.errorLoadingCollaborators": {
    message: "Fehler beim Laden der Mitarbeiter",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "Der Tarif des Eigentümers dieses Hauptbuchs erlaubt keine weiteren Mitarbeiter. Nur der Eigentümer kann für mehr upgraden.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Mitarbeiter konnte nicht hinzugefügt werden",
    description: "Error message when adding collaborator fails",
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
  "collaboration.inviteCollaborator": {
    message: "Mitarbeiter einladen",
    description: "Button text to invite single collaborator",
  },
  "collaboration.inviteCollaborators": {
    message: "Mitarbeiter einladen",
    description: "Dialog title for inviting collaborators",
  },
  "collaboration.inviteCollaboratorsDescription": {
    message:
      "Suchen und wählen Sie Benutzer aus, um sie als Mitarbeiter zu diesem Hauptbuch einzuladen.",
    description: "Dialog description for inviting collaborators",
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
  "collaboration.noEmail": {
    message: "Keine E-Mail",
    description: "Label when user has no email",
  },
  "collaboration.noUsersFound": {
    message:
      "Keine exakte Übereinstimmung. Prüfen Sie den Benutzernamen oder die E-Mail-Adresse.",
    description: "Message when the exact user search returns no results",
  },
  "collaboration.removeSelectedUser": {
    message: "{username} entfernen",
    description:
      "Accessible name for removing a user from the invite selection",
  },
  "collaboration.removeCollaborator": {
    message: "Mitarbeiter entfernen",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmationPrefix": {
    message: "Sind Sie sicher, dass Sie",
    description: "Prefix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorConfirmationSuffix": {
    message:
      "aus diesem Hauptbuch entfernen möchten? Diese Aktion kann nicht rückgängig gemacht werden.",
    description: "Suffix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorNamed": {
    message: "{name} aus dem Hauptbuch entfernen",
    description:
      "Accessible name for the action to remove a specific collaborator",
  },
  "collaboration.searchMatchFound": {
    message: "Übereinstimmung gefunden.",
    description: "Live announcement when the exact user search finds a match",
  },
  "collaboration.searchUsers": {
    message: "Benutzer suchen",
    description: "Label for user search input",
  },
  "collaboration.searching": {
    message: "Suche läuft...",
    description: "Loading message while searching users",
  },
  "collaboration.selectedUsers": {
    message: "Ausgewählte Benutzer",
    description: "Label for selected users list",
  },
  "collaboration.typeAtLeast2Characters": {
    message: "Geben Sie mindestens 2 Zeichen ein, um zu suchen",
    description: "Message prompting user to enter more characters",
  },
  "collaboration.typeToSearchUsers": {
    message:
      "Geben Sie den vollständigen Benutzernamen oder die vollständige E-Mail-Adresse ein.",
    description: "Help text for the exact user search field",
  },
  "collaboration.unknownUser": {
    message: "Unbekannter Benutzer",
    description: "Label for unknown user",
  },
  "collaboration.user": {
    message: "Benutzer",
    description: "Table column header for user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "Diese Person ist bereits in der Einladung enthalten.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default deCollaboration;
