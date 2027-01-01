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
  "collaboration.errorLoadingCollaborators": {
    message: "Fout bij laden medewerkers",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Medewerker toevoegen mislukt",
    description: "Error message when adding collaborator fails",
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
  "collaboration.userAlreadyIncluded": {
    message: "Deze gebruiker staat al op de uitnodigingslijst.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default nlCollaboration;
