export interface TranslationEntry {
  message: string;
  description: string;
}

const frCollaboratorsSection: Record<string, TranslationEntry> = {
  "page.settings.collaboratorsDescription": {
    message: "Gérez qui peut accéder et collaborer sur ce grand livre",
    description: "Description for collaborators settings section",
  },
  "collaboration.collaboratorAddedSuccess_one": {
    message: "{count} collaborateur ajouté",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_many": {
    message: "{count} collaborateurs ajoutés",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_other": {
    message: "{count} collaborateurs ajoutés",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorUpdatedSuccess_one": {
    message: "Accès mis à jour pour {count} collaborateur",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_many": {
    message: "Accès mis à jour pour {count} collaborateurs",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_other": {
    message: "Accès mis à jour pour {count} collaborateurs",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorRemovedSuccess": {
    message: "Collaborateur supprimé avec succès",
    description: "Success message when collaborator is removed",
  },
  "collaboration.collaborators": {
    message: "Collaborateurs",
    description: "People who can access the ledger",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "L'abonnement du propriétaire de ce registre n'autorise pas d'autres collaborateurs. Seul le propriétaire peut passer à une offre supérieure pour en ajouter.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToRemoveCollaborator": {
    message: "Échec de la suppression du collaborateur",
    description: "Error message when removing collaborator fails",
  },
  "collaboration.leftLedgerSuccess": {
    message: "Sortie du dépôt réussie",
    description: "Success message when user exits the repository",
  },
  "collaboration.failedToLeaveLedger": {
    message: "Échec de la sortie du dépôt",
    description: "Error message when exiting repository fails",
  },
  "collaboration.leaveLedger": {
    message: "Quitter le registre",
    description: "Dialog title for leaving a shared ledger",
  },
  "collaboration.leaveLedgerConfirmation": {
    message:
      "Êtes-vous sûr de vouloir quitter ce registre ? Vous perdrez l'accès et devrez être invité à nouveau pour le retrouver.",
    description: "Confirmation message for leaving a shared ledger",
  },
  "collaboration.leaveLedgerNamed": {
    message: "Quitter le registre ({ledger})",
    description: "Accessible name for the button to leave a specific ledger",
  },
  "collaboration.confirmLeave": {
    message: "Quitter le registre",
    description: "Button text to confirm leaving the ledger",
  },
  "collaboration.joined": {
    message: "Inscrit",
    description: "Table column header for join date",
  },
  "collaboration.noCollaborators": {
    message: "Aucun collaborateur",
    description: "Empty state title when no collaborators exist",
  },
  "collaboration.noCollaboratorsDescription": {
    message: "Ce grand livre n'a pas encore de collaborateurs.",
    description: "Empty state description for collaborators",
  },
  "collaboration.removeCollaborator": {
    message: "Retirer le collaborateur",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmation": {
    message:
      "Voulez-vous vraiment retirer « {name} » de ce registre ? Cette action est irréversible.",
    description:
      "Confirmation question with the collaborator's name and a warning that removal is permanent",
  },
  "collaboration.user": {
    message: "Utilisateur",
    description: "Table column header for user",
  },
};

export default frCollaboratorsSection;
