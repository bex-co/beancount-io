export interface TranslationEntry {
  message: string;
  description: string;
}

const esCollaboratorsSection: Record<string, TranslationEntry> = {
  "page.settings.collaboratorsDescription": {
    message: "Gestiona quién puede acceder y colaborar en este libro mayor",
    description: "Description for collaborators settings section",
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
  "collaboration.ownerPlanLimitReached": {
    message:
      "El plan del propietario de este libro no permite más colaboradores. Solo el propietario puede mejorar su plan para añadir más.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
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
  "collaboration.removeCollaborator": {
    message: "Eliminar colaborador",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmation": {
    message:
      "¿Seguro que quieres quitar a «{name}» de este libro mayor? Esta acción no se puede deshacer.",
    description:
      "Confirmation question with the collaborator's name and a warning that removal is permanent",
  },
  "collaboration.user": {
    message: "Usuario",
    description: "Table column header for user",
  },
};

export default esCollaboratorsSection;
