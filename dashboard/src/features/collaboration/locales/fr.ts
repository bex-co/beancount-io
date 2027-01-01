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
  "collaboration.errorLoadingCollaborators": {
    message: "Erreur lors du chargement des collaborateurs",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Échec de l'ajout du collaborateur",
    description: "Error message when adding collaborator fails",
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
  "collaboration.userAlreadyIncluded": {
    message: "Cette personne est déjà incluse dans l’invitation.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default frCollaboration;
