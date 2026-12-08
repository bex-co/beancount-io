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
  "collaboration.collaboratorAddedSuccess_one": {
    message: "Se ha añadido {count} colaborador",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_many": {
    message: "Se han añadido {count} colaboradores",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_other": {
    message: "Se han añadido {count} colaboradores",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorUpdatedSuccess_one": {
    message: "Se ha actualizado el permiso de {count} colaborador",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_many": {
    message: "Se ha actualizado el permiso de {count} colaboradores",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_other": {
    message: "Se ha actualizado el permiso de {count} colaboradores",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorRemovedSuccess": {
    message: "Colaborador eliminado exitosamente",
    description: "Success message when collaborator is removed",
  },
  "collaboration.collaborators": {
    message: "Colaboradores",
    description: "People who can access the ledger",
  },
  "collaboration.errorLoadingCollaborators": {
    message: "Error al cargar colaboradores",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "El plan del propietario de este libro no permite más colaboradores. Solo el propietario puede mejorar su plan para añadir más.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Error al agregar colaborador",
    description: "Error message when adding collaborator fails",
  },
  "collaboration.failedToRemoveCollaborator": {
    message: "Error al eliminar colaborador",
    description: "Error message when removing collaborator fails",
  },
  "collaboration.leftLedgerSuccess": {
    message: "Saliste del repositorio exitosamente",
    description: "Success message when user exits the repository",
  },
  "collaboration.failedToLeaveLedger": {
    message: "Error al salir del repositorio",
    description: "Error message when exiting repository fails",
  },
  "collaboration.leaveLedger": {
    message: "Salir del libro mayor",
    description: "Dialog title for leaving a shared ledger",
  },
  "collaboration.leaveLedgerConfirmation": {
    message:
      "¿Estás seguro de que quieres salir de este libro mayor? Perderás el acceso y necesitarás ser invitado nuevamente para recuperarlo.",
    description: "Confirmation message for leaving a shared ledger",
  },
  "collaboration.leaveLedgerNamed": {
    message: "Salir del libro mayor ({ledger})",
    description: "Accessible name for the button to leave a specific ledger",
  },
  "collaboration.confirmLeave": {
    message: "Salir del libro mayor",
    description: "Button text to confirm leaving the ledger",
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
  "collaboration.joined": {
    message: "Se unió",
    description: "Table column header for join date",
  },
  "collaboration.noCollaborators": {
    message: "Sin colaboradores",
    description: "Empty state title when no collaborators exist",
  },
  "collaboration.noCollaboratorsDescription": {
    message: "Este libro mayor aún no tiene colaboradores.",
    description: "Empty state description for collaborators",
  },
  "collaboration.noEmail": {
    message: "Sin correo electrónico",
    description: "Label when user has no email",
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
  "collaboration.removeCollaborator": {
    message: "Eliminar colaborador",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmationPrefix": {
    message: "¿Estás seguro de que quieres eliminar a",
    description: "Prefix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorConfirmationSuffix": {
    message: "de este libro mayor? Esta acción no se puede deshacer.",
    description: "Suffix for remove collaborator confirmation",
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
  "collaboration.user": {
    message: "Usuario",
    description: "Table column header for user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "Este usuario ya está incluido en la invitación.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default esCollaboration;
