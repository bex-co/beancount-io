export interface TranslationEntry {
  message: string;
  description: string;
}

const frCollaboration: Record<string, TranslationEntry> = {
  "collaboration.admin": {
    message: "Administrateur",
    description: "Badge text for admin user",
  },
  "collaboration.permission": {
    message: "Permission",
    description: "Label for permission selector",
  },
  "collaboration.read": {
    message: "Lecture",
    description: "Read permission level",
  },
  "collaboration.write": {
    message: "Écriture",
    description: "Write permission level",
  },
  "collaboration.existingAccess": {
    message: "Collaborateur existant avec l’accès « {permission} »",
    description:
      "Current access of a collaborator in invite results and selections",
  },
  "collaboration.accessAlreadyMatches": {
    message: "Dispose déjà de l’accès sélectionné",
    description:
      "Preview for a selected collaborator whose access matches the choice",
  },
  "collaboration.accessNeedsVerification": {
    message: "L’accès actuel doit être vérifié",
    description:
      "Explains why a collaborator with unknown access cannot be updated from the invite dialog",
  },
  "collaboration.accessWillChange": {
    message: "L’accès passera de « {current} » à « {requested} »",
    description:
      "Preview of a collaborator's current and requested permissions before saving",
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
  "collaboration.errorLoadingCollaborators": {
    message: "Erreur lors du chargement des collaborateurs",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "L'abonnement du propriétaire de ce registre n'autorise pas d'autres collaborateurs. Seul le propriétaire peut passer à une offre supérieure pour en ajouter.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Échec de l'ajout du collaborateur",
    description: "Error message when adding collaborator fails",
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
  "collaboration.inviteCollaborator": {
    message: "Inviter un collaborateur",
    description: "Button text to invite single collaborator",
  },
  "collaboration.inviteCollaborators": {
    message: "Inviter des collaborateurs",
    description: "Dialog title for inviting collaborators",
  },
  "collaboration.inviteCollaboratorsDescription": {
    message:
      "Recherchez et sélectionnez des utilisateurs à inviter en tant que collaborateurs de ce grand livre.",
    description: "Dialog description for inviting collaborators",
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
  "collaboration.noEmail": {
    message: "Aucun e-mail",
    description: "Label when user has no email",
  },
  "collaboration.noUsersFound": {
    message:
      "Aucune correspondance exacte. Vérifiez le nom d’utilisateur ou l’adresse e-mail.",
    description: "Message when the exact user search returns no results",
  },
  "collaboration.removeSelectedUser": {
    message: "Retirer {username}",
    description:
      "Accessible name for removing a user from the invite selection",
  },
  "collaboration.removeCollaborator": {
    message: "Retirer le collaborateur",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmationPrefix": {
    message: "Êtes-vous sûr de vouloir retirer",
    description: "Prefix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorConfirmationSuffix": {
    message: "de ce grand livre ? Cette action ne peut pas être annulée.",
    description: "Suffix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorNamed": {
    message: "Retirer {name} du registre",
    description:
      "Accessible name for the action to remove a specific collaborator",
  },
  "collaboration.searchMatchFound": {
    message: "Une correspondance a été trouvée.",
    description: "Live announcement when the exact user search finds a match",
  },
  "collaboration.searchUsers": {
    message: "Rechercher des utilisateurs",
    description: "Label for user search input",
  },
  "collaboration.searching": {
    message: "Recherche en cours...",
    description: "Loading message while searching users",
  },
  "collaboration.selectedUsers": {
    message: "Utilisateurs sélectionnés",
    description: "Label for selected users list",
  },
  "collaboration.typeAtLeast2Characters": {
    message: "Tapez au moins 2 caractères pour rechercher",
    description: "Message prompting user to enter more characters",
  },
  "collaboration.typeToSearchUsers": {
    message: "Saisissez un nom d’utilisateur ou une adresse e-mail en entier.",
    description: "Help text for the exact user search field",
  },
  "collaboration.unknownUser": {
    message: "Utilisateur inconnu",
    description: "Label for unknown user",
  },
  "collaboration.user": {
    message: "Utilisateur",
    description: "Table column header for user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "Cette personne est déjà incluse dans l’invitation.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default frCollaboration;
