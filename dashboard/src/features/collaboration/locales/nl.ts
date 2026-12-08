export interface TranslationEntry {
  message: string;
  description: string;
}

const nlCollaboration: Record<string, TranslationEntry> = {
  "collaboration.admin": {
    message: "Beheerder",
    description: "Badge text for admin user",
  },
  "collaboration.permission": {
    message: "Machtiging",
    description: "Label for permission selector",
  },
  "collaboration.read": {
    message: "Lezen",
    description: "Read permission level",
  },
  "collaboration.write": {
    message: "Schrijven",
    description: "Write permission level",
  },
  "collaboration.existingAccess": {
    message: "Bestaande medewerker met de machtiging ‘{permission}’",
    description:
      "Current access of a collaborator in invite results and selections",
  },
  "collaboration.accessAlreadyMatches": {
    message: "Heeft de gekozen machtiging al",
    description:
      "Preview for a selected collaborator whose access matches the choice",
  },
  "collaboration.accessNeedsVerification": {
    message: "De huidige machtiging moet worden gecontroleerd",
    description:
      "Explains why a collaborator with unknown access cannot be updated from the invite dialog",
  },
  "collaboration.accessWillChange": {
    message: "De machtiging verandert van ‘{current}’ naar ‘{requested}’",
    description:
      "Preview of a collaborator's current and requested permissions before saving",
  },
  "collaboration.collaboratorAddedSuccess_one": {
    message: "{count} medewerker toegevoegd",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_other": {
    message: "{count} medewerkers toegevoegd",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorUpdatedSuccess_one": {
    message: "Machtiging van {count} medewerker bijgewerkt",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_other": {
    message: "Machtiging van {count} medewerkers bijgewerkt",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorRemovedSuccess": {
    message: "Medewerker succesvol verwijderd",
    description: "Success message when collaborator is removed",
  },
  "collaboration.collaborators": {
    message: "Medewerkers",
    description: "People who can access the ledger",
  },
  "collaboration.errorLoadingCollaborators": {
    message: "Fout bij laden medewerkers",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "Het abonnement van de eigenaar van dit grootboek staat geen extra medewerkers toe. Alleen de eigenaar kan upgraden voor meer.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Medewerker toevoegen mislukt",
    description: "Error message when adding collaborator fails",
  },
  "collaboration.failedToRemoveCollaborator": {
    message: "Medewerker verwijderen mislukt",
    description: "Error message when removing collaborator fails",
  },
  "collaboration.leftLedgerSuccess": {
    message: "Succesvol de repository verlaten",
    description: "Success message when user exits the repository",
  },
  "collaboration.failedToLeaveLedger": {
    message: "Repository verlaten mislukt",
    description: "Error message when exiting repository fails",
  },
  "collaboration.leaveLedger": {
    message: "Grootboek verlaten",
    description: "Dialog title for leaving a shared ledger",
  },
  "collaboration.leaveLedgerConfirmation": {
    message:
      "Weet je zeker dat je dit grootboek wilt verlaten? Je verliest toegang en moet opnieuw worden uitgenodigd om weer toegang te krijgen.",
    description: "Confirmation message for leaving a shared ledger",
  },
  "collaboration.leaveLedgerNamed": {
    message: "Grootboek verlaten ({ledger})",
    description: "Accessible name for the button to leave a specific ledger",
  },
  "collaboration.confirmLeave": {
    message: "Grootboek verlaten",
    description: "Button text to confirm leaving the ledger",
  },
  "collaboration.inviteCollaborator": {
    message: "Medewerker uitnodigen",
    description: "Button text to invite single collaborator",
  },
  "collaboration.inviteCollaborators": {
    message: "Medewerkers uitnodigen",
    description: "Dialog title for inviting collaborators",
  },
  "collaboration.inviteCollaboratorsDescription": {
    message:
      "Zoek en selecteer gebruikers om uit te nodigen als medewerkers voor dit grootboek.",
    description: "Dialog description for inviting collaborators",
  },
  "collaboration.joined": {
    message: "Toegetreden",
    description: "Table column header for join date",
  },
  "collaboration.noCollaborators": {
    message: "Geen medewerkers",
    description: "Empty state title when no collaborators exist",
  },
  "collaboration.noCollaboratorsDescription": {
    message: "Dit grootboek heeft nog geen medewerkers.",
    description: "Empty state description for collaborators",
  },
  "collaboration.noEmail": {
    message: "Geen e-mail",
    description: "Label when user has no email",
  },
  "collaboration.noUsersFound": {
    message:
      "Geen exacte overeenkomst. Controleer de gebruikersnaam of het e-mailadres dat je hebt ingevoerd.",
    description: "Message when the exact user search returns no results",
  },
  "collaboration.removeSelectedUser": {
    message: "{username} verwijderen",
    description:
      "Accessible name for removing a user from the invite selection",
  },
  "collaboration.removeCollaborator": {
    message: "Medewerker verwijderen",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmationPrefix": {
    message: "Weet je zeker dat je wilt verwijderen",
    description: "Prefix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorConfirmationSuffix": {
    message: "van dit grootboek? Deze actie kan niet ongedaan gemaakt worden.",
    description: "Suffix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorNamed": {
    message: "{name} uit het grootboek verwijderen",
    description:
      "Accessible name for the action to remove a specific collaborator",
  },
  "collaboration.searchMatchFound": {
    message: "Overeenkomst gevonden.",
    description: "Live announcement when the exact user search finds a match",
  },
  "collaboration.searchUsers": {
    message: "Gebruikers zoeken",
    description: "Label for user search input",
  },
  "collaboration.searching": {
    message: "Zoeken...",
    description: "Loading message while searching users",
  },
  "collaboration.selectedUsers": {
    message: "Geselecteerde gebruikers",
    description: "Label for selected users list",
  },
  "collaboration.typeAtLeast2Characters": {
    message: "Typ minimaal 2 tekens om te zoeken",
    description: "Message prompting user to enter more characters",
  },
  "collaboration.typeToSearchUsers": {
    message:
      "Voer een volledige gebruikersnaam of een volledig e-mailadres in.",
    description: "Help text for the exact user search field",
  },
  "collaboration.unknownUser": {
    message: "Onbekende gebruiker",
    description: "Label for unknown user",
  },
  "collaboration.user": {
    message: "Gebruiker",
    description: "Table column header for user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "Deze gebruiker staat al op de uitnodigingslijst.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default nlCollaboration;
