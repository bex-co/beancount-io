export interface TranslationEntry {
  message: string;
  description: string;
}

const enCollaboratorsSection: Record<string, TranslationEntry> = {
  "page.settings.collaboratorsDescription": {
    message: "Manage who can access and collaborate on this ledger",
    description: "Description for collaborators settings section",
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
  "collaboration.ownerPlanLimitReached": {
    message:
      "This ledger's owner is on a plan that allows no more collaborators. Only the owner can upgrade for more.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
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
  "collaboration.removeCollaborator": {
    message: "Remove Collaborator",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmation": {
    message:
      "Are you sure you want to remove {name} from this ledger? This action cannot be undone.",
    description:
      "Confirmation question with the collaborator's name and a warning that removal is permanent",
  },
  "collaboration.user": {
    message: "User",
    description: "Table column header for user",
  },
};

export default enCollaboratorsSection;
