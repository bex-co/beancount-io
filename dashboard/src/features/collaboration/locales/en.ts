export interface TranslationEntry {
  message: string;
  description: string;
}

const enCollaboration: Record<string, TranslationEntry> = {
  "collaboration.admin": {
    message: "Admin",
    description: "Badge text for admin user",
  },
  "collaboration.permission": {
    message: "Permission",
    description: "Label for permission selector",
  },
  "collaboration.read": {
    message: "Read",
    description: "Read permission level",
  },
  "collaboration.write": {
    message: "Write",
    description: "Write permission level",
  },
  "collaboration.existingAccess": {
    message: "Existing collaborator with {permission} access",
    description:
      "Current access of a collaborator in invite results and selections",
  },
  "collaboration.accessAlreadyMatches": {
    message: "Already has the selected access",
    description:
      "Preview for a selected collaborator whose access matches the choice",
  },
  "collaboration.accessNeedsVerification": {
    message: "Current access needs verification",
    description:
      "Explains why a collaborator with unknown access cannot be updated from the invite dialog",
  },
  "collaboration.accessWillChange": {
    message: "Access will change from {current} to {requested}",
    description:
      "Preview of a collaborator's current and requested permissions before saving",
  },
  "collaboration.errorLoadingCollaborators": {
    message: "Error Loading Collaborators",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Failed to add collaborator",
    description: "Error message when adding collaborator fails",
  },
  "collaboration.inviteCollaborator": {
    message: "Invite Collaborator",
    description: "Button text to invite single collaborator",
  },
  "collaboration.inviteCollaborators": {
    message: "Invite Collaborators",
    description: "Dialog title for inviting collaborators",
  },
  "collaboration.inviteCollaboratorsDescription": {
    message:
      "Search and select users to invite as collaborators to this ledger.",
    description: "Dialog description for inviting collaborators",
  },
  "collaboration.noUsersFound": {
    message: "No exact match. Check the username or email address.",
    description: "Message when the exact user search returns no results",
  },
  "collaboration.removeSelectedUser": {
    message: "Remove {username}",
    description:
      "Accessible name for removing a user from the invite selection",
  },
  "collaboration.removeCollaboratorNamed": {
    message: "Remove {name} from the ledger",
    description:
      "Accessible name for the action to remove a specific collaborator",
  },
  "collaboration.searchMatchFound": {
    message: "Match found.",
    description: "Live announcement when the exact user search finds a match",
  },
  "collaboration.searchUsers": {
    message: "Search Users",
    description: "Label for user search input",
  },
  "collaboration.searching": {
    message: "Searching...",
    description: "Loading message while searching users",
  },
  "collaboration.selectedUsers": {
    message: "Selected Users",
    description: "Label for selected users list",
  },
  "collaboration.typeAtLeast2Characters": {
    message: "Type at least 2 characters to search",
    description: "Message prompting user to enter more characters",
  },
  "collaboration.typeToSearchUsers": {
    message: "Enter a full username or email address.",
    description: "Help text for the exact user search field",
  },
  "collaboration.unknownUser": {
    message: "Unknown User",
    description: "Label for unknown user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "This user is already included in this invitation.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default enCollaboration;
