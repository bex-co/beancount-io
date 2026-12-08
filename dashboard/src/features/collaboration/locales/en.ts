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
  "collaboration.collaboratorAddedSuccess_one": {
    message: "Added {count} collaborator",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_other": {
    message: "Added {count} collaborators",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorUpdatedSuccess_one": {
    message: "Updated access for {count} collaborator",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_other": {
    message: "Updated access for {count} collaborators",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorRemovedSuccess": {
    message: "Collaborator removed successfully",
    description: "Success message when collaborator is removed",
  },
  "collaboration.collaborators": {
    message: "Collaborators",
    description: "People who can access the ledger",
  },
  "collaboration.errorLoadingCollaborators": {
    message: "Error Loading Collaborators",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "This ledger's owner is on a plan that allows no more collaborators. Only the owner can upgrade for more.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Failed to add collaborator",
    description: "Error message when adding collaborator fails",
  },
  "collaboration.failedToRemoveCollaborator": {
    message: "Failed to remove collaborator",
    description: "Error message when removing collaborator fails",
  },
  "collaboration.leftLedgerSuccess": {
    message: "Successfully left the ledger",
    description: "Success message when user leaves the ledger",
  },
  "collaboration.failedToLeaveLedger": {
    message: "Failed to leave ledger",
    description: "Error message when leaving ledger fails",
  },
  "collaboration.leaveLedger": {
    message: "Leave Ledger",
    description: "Dialog title for leaving a shared ledger",
  },
  "collaboration.leaveLedgerConfirmation": {
    message:
      "Are you sure you want to leave this ledger? You will lose access and will need to be invited again to regain access.",
    description: "Confirmation message for leaving a shared ledger",
  },
  "collaboration.leaveLedgerNamed": {
    message: "Leave Ledger ({ledger})",
    description: "Accessible name for the button to leave a specific ledger",
  },
  "collaboration.confirmLeave": {
    message: "Leave Ledger",
    description: "Button text to confirm leaving the ledger",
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
  "collaboration.joined": {
    message: "Joined",
    description: "Table column header for join date",
  },
  "collaboration.noCollaborators": {
    message: "No Collaborators",
    description: "Empty state title when no collaborators exist",
  },
  "collaboration.noCollaboratorsDescription": {
    message: "This ledger doesn't have any collaborators yet.",
    description: "Empty state description for collaborators",
  },
  "collaboration.noEmail": {
    message: "No email",
    description: "Label when user has no email",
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
  "collaboration.removeCollaborator": {
    message: "Remove Collaborator",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmationPrefix": {
    message: "Are you sure you want to remove",
    description: "Prefix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorConfirmationSuffix": {
    message: "from this ledger? This action cannot be undone.",
    description: "Suffix for remove collaborator confirmation",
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
  "collaboration.user": {
    message: "User",
    description: "Table column header for user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "This user is already included in this invitation.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default enCollaboration;
