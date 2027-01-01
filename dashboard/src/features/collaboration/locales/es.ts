export interface TranslationEntry {
  message: string;
  description: string;
}

const esCollaboration: Record<string, TranslationEntry> = {
  "collaboration.admin": {
    message: "Administrador",
    description: "Badge text for admin user",
  },
  "collaboration.permission": {
    message: "Permiso",
    description: "Label for permission selector",
  },
  "collaboration.read": {
    message: "Lectura",
    description: "Read permission level",
  },
  "collaboration.write": {
    message: "Escritura",
    description: "Write permission level",
  },
  "collaboration.existingAccess": {
    message: "Colaborador existente con el permiso «{permission}»",
    description:
      "Current access of a collaborator in invite results and selections",
  },
  "collaboration.accessAlreadyMatches": {
    message: "Ya tiene el permiso seleccionado",
    description:
      "Preview for a selected collaborator whose access matches the choice",
  },
  "collaboration.accessNeedsVerification": {
    message: "Hay que verificar el permiso actual",
    description:
      "Explains why a collaborator with unknown access cannot be updated from the invite dialog",
  },
  "collaboration.accessWillChange": {
    message: "El permiso cambiará de «{current}» a «{requested}»",
    description:
      "Preview of a collaborator's current and requested permissions before saving",
  },
  "collaboration.errorLoadingCollaborators": {
    message: "Error al cargar colaboradores",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Error al agregar colaborador",
    description: "Error message when adding collaborator fails",
  },
  "collaboration.inviteCollaborator": {
    message: "Invitar colaborador",
    description: "Button text to invite single collaborator",
  },
  "collaboration.inviteCollaborators": {
    message: "Invitar colaboradores",
    description: "Dialog title for inviting collaborators",
  },
  "collaboration.inviteCollaboratorsDescription": {
    message:
      "Busca y selecciona usuarios para invitar como colaboradores a este libro mayor.",
    description: "Dialog description for inviting collaborators",
  },
  "collaboration.noUsersFound": {
    message:
      "No hay coincidencias exactas. Revisa el nombre de usuario o la dirección de correo electrónico.",
    description: "Message when the exact user search returns no results",
  },
  "collaboration.removeSelectedUser": {
    message: "Quitar a {username}",
    description:
      "Accessible name for removing a user from the invite selection",
  },
  "collaboration.removeCollaboratorNamed": {
    message: "Quitar a {name} del libro mayor",
    description:
      "Accessible name for the action to remove a specific collaborator",
  },
  "collaboration.searchMatchFound": {
    message: "Se encontró una coincidencia.",
    description: "Live announcement when the exact user search finds a match",
  },
  "collaboration.searchUsers": {
    message: "Buscar usuarios",
    description: "Label for user search input",
  },
  "collaboration.searching": {
    message: "Buscando...",
    description: "Loading message while searching users",
  },
  "collaboration.selectedUsers": {
    message: "Usuarios seleccionados",
    description: "Label for selected users list",
  },
  "collaboration.typeAtLeast2Characters": {
    message: "Escribe al menos 2 caracteres para buscar",
    description: "Message prompting user to enter more characters",
  },
  "collaboration.typeToSearchUsers": {
    message:
      "Introduce el nombre de usuario o la dirección de correo electrónico completos.",
    description: "Help text for the exact user search field",
  },
  "collaboration.unknownUser": {
    message: "Usuario desconocido",
    description: "Label for unknown user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "Este usuario ya está incluido en la invitación.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default esCollaboration;
