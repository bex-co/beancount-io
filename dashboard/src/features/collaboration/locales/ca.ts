export interface TranslationEntry {
  message: string;
  description: string;
}

const caCollaboration: Record<string, TranslationEntry> = {
  "collaboration.admin": {
    message: "Administrador",
    description: "Badge text for admin user",
  },
  "collaboration.permission": {
    message: "Permís",
    description: "Label for permission selector",
  },
  "collaboration.read": {
    message: "Lectura",
    description: "Read permission level",
  },
  "collaboration.write": {
    message: "Escriptura",
    description: "Write permission level",
  },
  "collaboration.existingAccess": {
    message: "Col·laborador existent amb accés «{permission}»",
    description:
      "Current access of a collaborator in invite results and selections",
  },
  "collaboration.accessAlreadyMatches": {
    message: "Ja té l’accés seleccionat",
    description:
      "Preview for a selected collaborator whose access matches the choice",
  },
  "collaboration.accessNeedsVerification": {
    message: "Cal verificar l’accés actual",
    description:
      "Explains why a collaborator with unknown access cannot be updated from the invite dialog",
  },
  "collaboration.accessWillChange": {
    message: "L’accés canviarà de «{current}» a «{requested}»",
    description:
      "Preview of a collaborator's current and requested permissions before saving",
  },
  "collaboration.collaboratorAddedSuccess_one": {
    message: "S’ha afegit {count} col·laborador",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_many": {
    message: "S’han afegit {count} col·laboradors",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_other": {
    message: "S’han afegit {count} col·laboradors",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorUpdatedSuccess_one": {
    message: "S’ha actualitzat l’accés de {count} col·laborador",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_many": {
    message: "S’ha actualitzat l’accés de {count} col·laboradors",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_other": {
    message: "S’ha actualitzat l’accés de {count} col·laboradors",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorRemovedSuccess": {
    message: "Col·laborador eliminat correctament",
    description: "Success message when collaborator is removed",
  },
  "collaboration.collaborators": {
    message: "Col·laboradors",
    description: "People who can access the ledger",
  },
  "collaboration.errorLoadingCollaborators": {
    message: "Error en carregar els col·laboradors",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "El pla del propietari d'aquest llibre no permet més col·laboradors. Només el propietari el pot millorar per afegir-ne més.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Error en afegir el col·laborador",
    description: "Error message when adding collaborator fails",
  },
  "collaboration.failedToRemoveCollaborator": {
    message: "Error en eliminar el col·laborador",
    description: "Error message when removing collaborator fails",
  },
  "collaboration.leftLedgerSuccess": {
    message: "Heu sortit del repositori correctament",
    description: "Success message when user exits the repository",
  },
  "collaboration.failedToLeaveLedger": {
    message: "Error en sortir del repositori",
    description: "Error message when exiting repository fails",
  },
  "collaboration.leaveLedger": {
    message: "Sortir del llibre major",
    description: "Dialog title for leaving a shared ledger",
  },
  "collaboration.leaveLedgerConfirmation": {
    message:
      "Esteu segur que voleu sortir d'aquest llibre major? Perdreu l'accés i haureu de ser convidats de nou per recuperar l'accés.",
    description: "Confirmation message for leaving a shared ledger",
  },
  "collaboration.leaveLedgerNamed": {
    message: "Sortir del llibre major ({ledger})",
    description: "Accessible name for the button to leave a specific ledger",
  },
  "collaboration.confirmLeave": {
    message: "Sortir del llibre major",
    description: "Button text to confirm leaving the ledger",
  },
  "collaboration.inviteCollaborator": {
    message: "Convidar col·laborador",
    description: "Button text to invite single collaborator",
  },
  "collaboration.inviteCollaborators": {
    message: "Convidar col·laboradors",
    description: "Dialog title for inviting collaborators",
  },
  "collaboration.inviteCollaboratorsDescription": {
    message:
      "Cerqueu i seleccioneu usuaris per convidar com a col·laboradors d'aquest llibre.",
    description: "Dialog description for inviting collaborators",
  },
  "collaboration.joined": {
    message: "S'ha unit",
    description: "Table column header for join date",
  },
  "collaboration.noCollaborators": {
    message: "Sense col·laboradors",
    description: "Empty state title when no collaborators exist",
  },
  "collaboration.noCollaboratorsDescription": {
    message: "Aquest llibre encara no té cap col·laborador.",
    description: "Empty state description for collaborators",
  },
  "collaboration.noEmail": {
    message: "Sense correu electrònic",
    description: "Label when user has no email",
  },
  "collaboration.noUsersFound": {
    message:
      "No hi ha cap coincidència exacta. Comproveu el nom d’usuari o l’adreça electrònica.",
    description: "Message when the exact user search returns no results",
  },
  "collaboration.removeSelectedUser": {
    message: "Treu {username}",
    description:
      "Accessible name for removing a user from the invite selection",
  },
  "collaboration.removeCollaborator": {
    message: "Eliminar col·laborador",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmationPrefix": {
    message: "Esteu segur que voleu eliminar",
    description: "Prefix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorConfirmationSuffix": {
    message: "d'aquest llibre? Aquesta acció no es pot desfer.",
    description: "Suffix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorNamed": {
    message: "Elimina {name} del llibre major",
    description:
      "Accessible name for the action to remove a specific collaborator",
  },
  "collaboration.searchMatchFound": {
    message: "S’ha trobat una coincidència.",
    description: "Live announcement when the exact user search finds a match",
  },
  "collaboration.searchUsers": {
    message: "Cercar usuaris",
    description: "Label for user search input",
  },
  "collaboration.searching": {
    message: "Cercant...",
    description: "Loading message while searching users",
  },
  "collaboration.selectedUsers": {
    message: "Usuaris seleccionats",
    description: "Label for selected users list",
  },
  "collaboration.typeAtLeast2Characters": {
    message: "Escriviu almenys 2 caràcters per cercar",
    description: "Message prompting user to enter more characters",
  },
  "collaboration.typeToSearchUsers": {
    message: "Introduïu el nom d’usuari o l’adreça electrònica complets.",
    description: "Help text for the exact user search field",
  },
  "collaboration.unknownUser": {
    message: "Usuari desconegut",
    description: "Label for unknown user",
  },
  "collaboration.user": {
    message: "Usuari",
    description: "Table column header for user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "Aquest usuari ja està inclòs en la invitació.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default caCollaboration;
