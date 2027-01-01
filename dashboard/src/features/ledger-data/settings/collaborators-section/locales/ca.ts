export interface TranslationEntry {
  message: string;
  description: string;
}

const caCollaboratorsSection: Record<string, TranslationEntry> = {
  "page.settings.collaboratorsDescription": {
    message: "Gestioneu qui pot accedir i col·laborar en aquest llibre",
    description: "Description for collaborators settings section",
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
  "collaboration.ownerPlanLimitReached": {
    message:
      "El pla del propietari d'aquest llibre no permet més col·laboradors. Només el propietari el pot millorar per afegir-ne més.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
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
  "collaboration.removeCollaborator": {
    message: "Eliminar col·laborador",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmation": {
    message:
      "Segur que voleu eliminar «{name}» d’aquest llibre major? Aquesta acció no es pot desfer.",
    description:
      "Confirmation question with the collaborator's name and a warning that removal is permanent",
  },
  "collaboration.user": {
    message: "Usuari",
    description: "Table column header for user",
  },
};

export default caCollaboratorsSection;
