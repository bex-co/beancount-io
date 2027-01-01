export interface TranslationEntry {
  message: string;
  description: string;
}

const skCollaboration: Record<string, TranslationEntry> = {
  "collaboration.admin": {
    message: "Administrátor",
    description: "Badge text for admin user",
  },
  "collaboration.permission": {
    message: "Oprávnenie",
    description: "Label for permission selector",
  },
  "collaboration.read": {
    message: "Čítanie",
    description: "Read permission level",
  },
  "collaboration.write": {
    message: "Zápis",
    description: "Write permission level",
  },
  "collaboration.existingAccess": {
    message: "Existujúci spolupracovník s oprávnením „{permission}“",
    description:
      "Current access of a collaborator in invite results and selections",
  },
  "collaboration.accessAlreadyMatches": {
    message: "Vybrané oprávnenie už má",
    description:
      "Preview for a selected collaborator whose access matches the choice",
  },
  "collaboration.accessNeedsVerification": {
    message: "Aktuálne oprávnenie treba overiť",
    description:
      "Explains why a collaborator with unknown access cannot be updated from the invite dialog",
  },
  "collaboration.accessWillChange": {
    message: "Oprávnenie sa zmení z „{current}“ na „{requested}“",
    description:
      "Preview of a collaborator's current and requested permissions before saving",
  },
  "collaboration.errorLoadingCollaborators": {
    message: "Chyba pri načítaní spolupracovníkov",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Pridanie spolupracovníka zlyhalo",
    description: "Error message when adding collaborator fails",
  },
  "collaboration.inviteCollaborator": {
    message: "Pozvať spolupracovníka",
    description: "Button text to invite single collaborator",
  },
  "collaboration.inviteCollaborators": {
    message: "Pozvať spolupracovníkov",
    description: "Dialog title for inviting collaborators",
  },
  "collaboration.inviteCollaboratorsDescription": {
    message:
      "Vyhľadajte a vyberte používateľov, ktorých chcete pozvať ako spolupracovníkov tejto knihy.",
    description: "Dialog description for inviting collaborators",
  },
  "collaboration.noUsersFound": {
    message:
      "Nenašla sa presná zhoda. Skontrolujte používateľské meno alebo e-mailovú adresu.",
    description: "Message when the exact user search returns no results",
  },
  "collaboration.removeSelectedUser": {
    message: "Odstrániť používateľa {username}",
    description:
      "Accessible name for removing a user from the invite selection",
  },
  "collaboration.removeCollaboratorNamed": {
    message: "Odstrániť používateľa {name} z hlavnej knihy",
    description:
      "Accessible name for the action to remove a specific collaborator",
  },
  "collaboration.searchMatchFound": {
    message: "Našla sa zhoda.",
    description: "Live announcement when the exact user search finds a match",
  },
  "collaboration.searchUsers": {
    message: "Hľadať používateľov",
    description: "Label for user search input",
  },
  "collaboration.searching": {
    message: "Hľadám...",
    description: "Loading message while searching users",
  },
  "collaboration.selectedUsers": {
    message: "Vybraní používatelia",
    description: "Label for selected users list",
  },
  "collaboration.typeAtLeast2Characters": {
    message: "Zadajte aspoň 2 znaky pre vyhľadávanie",
    description: "Message prompting user to enter more characters",
  },
  "collaboration.typeToSearchUsers": {
    message: "Zadajte celé používateľské meno alebo celú e-mailovú adresu.",
    description: "Help text for the exact user search field",
  },
  "collaboration.unknownUser": {
    message: "Neznámy používateľ",
    description: "Label for unknown user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "Tento používateľ je už zahrnutý v pozvánke.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default skCollaboration;
