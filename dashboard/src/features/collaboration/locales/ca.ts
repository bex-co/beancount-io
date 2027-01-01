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
  "collaboration.errorLoadingCollaborators": {
    message: "Error en carregar els col·laboradors",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Error en afegir el col·laborador",
    description: "Error message when adding collaborator fails",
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
  "collaboration.userAlreadyIncluded": {
    message: "Aquest usuari ja està inclòs en la invitació.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default caCollaboration;
