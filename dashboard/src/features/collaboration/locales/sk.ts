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
  "collaboration.collaboratorAddedSuccess_one": {
    message: "Pridaný {count} spolupracovník",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_few": {
    message: "Pridaní {count} spolupracovníci",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_many": {
    message: "Pridaných {count} spolupracovníka",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_other": {
    message: "Pridaných {count} spolupracovníkov",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorUpdatedSuccess_one": {
    message: "Prístup sa aktualizoval pre {count} spolupracovníka",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_few": {
    message: "Prístup sa aktualizoval pre {count} spolupracovníkov",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_many": {
    message: "Prístup sa aktualizoval pre {count} spolupracovníka",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_other": {
    message: "Prístup sa aktualizoval pre {count} spolupracovníkov",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorRemovedSuccess": {
    message: "Spolupracovník bol úspešne odstránený",
    description: "Success message when collaborator is removed",
  },
  "collaboration.collaborators": {
    message: "Spolupracovníci",
    description: "People who can access the ledger",
  },
  "collaboration.errorLoadingCollaborators": {
    message: "Chyba pri načítaní spolupracovníkov",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "Plán vlastníka tejto knihy nepovoľuje ďalších spolupracovníkov. Len vlastník môže prejsť na vyšší plán.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Pridanie spolupracovníka zlyhalo",
    description: "Error message when adding collaborator fails",
  },
  "collaboration.failedToRemoveCollaborator": {
    message: "Odstránenie spolupracovníka zlyhalo",
    description: "Error message when removing collaborator fails",
  },
  "collaboration.leftLedgerSuccess": {
    message: "Úspešne ste opustili úložisko",
    description: "Success message when user exits the repository",
  },
  "collaboration.failedToLeaveLedger": {
    message: "Opustenie úložiska zlyhalo",
    description: "Error message when exiting repository fails",
  },
  "collaboration.leaveLedger": {
    message: "Opustiť hlavnú knihu",
    description: "Dialog title for leaving a shared ledger",
  },
  "collaboration.leaveLedgerConfirmation": {
    message:
      "Naozaj chcete opustiť túto hlavnú knihu? Stratíte prístup a budete musieť byť znovu pozvaní, aby ste ho obnovili.",
    description: "Confirmation message for leaving a shared ledger",
  },
  "collaboration.leaveLedgerNamed": {
    message: "Opustiť hlavnú knihu ({ledger})",
    description: "Accessible name for the button to leave a specific ledger",
  },
  "collaboration.confirmLeave": {
    message: "Opustiť hlavnú knihu",
    description: "Button text to confirm leaving the ledger",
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
  "collaboration.joined": {
    message: "Pripojil sa",
    description: "Table column header for join date",
  },
  "collaboration.noCollaborators": {
    message: "Žiadni spolupracovníci",
    description: "Empty state title when no collaborators exist",
  },
  "collaboration.noCollaboratorsDescription": {
    message: "Táto kniha zatiaľ nemá žiadnych spolupracovníkov.",
    description: "Empty state description for collaborators",
  },
  "collaboration.noEmail": {
    message: "Bez e-mailu",
    description: "Label when user has no email",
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
  "collaboration.removeCollaborator": {
    message: "Odstrániť spolupracovníka",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmationPrefix": {
    message: "Ste si istí, že chcete odstrániť",
    description: "Prefix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorConfirmationSuffix": {
    message: "z tejto knihy? Túto akciu nie je možné vrátiť späť.",
    description: "Suffix for remove collaborator confirmation",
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
  "collaboration.user": {
    message: "Používateľ",
    description: "Table column header for user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "Tento používateľ je už zahrnutý v pozvánke.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default skCollaboration;
