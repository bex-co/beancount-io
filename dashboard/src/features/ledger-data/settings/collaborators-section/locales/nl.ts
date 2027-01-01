export interface TranslationEntry {
  message: string;
  description: string;
}

const nlCollaboratorsSection: Record<string, TranslationEntry> = {
  "page.settings.collaboratorsDescription": {
    message:
      "Beheer wie toegang heeft tot en kan samenwerken aan dit grootboek",
    description: "Description for collaborators settings section",
  },
  "collaboration.collaboratorAddedSuccess_one": {
    message: "{count} medewerker toegevoegd",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_other": {
    message: "{count} medewerkers toegevoegd",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorUpdatedSuccess_one": {
    message: "Machtiging van {count} medewerker bijgewerkt",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_other": {
    message: "Machtiging van {count} medewerkers bijgewerkt",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorRemovedSuccess": {
    message: "Medewerker succesvol verwijderd",
    description: "Success message when collaborator is removed",
  },
  "collaboration.collaborators": {
    message: "Medewerkers",
    description: "People who can access the ledger",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "Het abonnement van de eigenaar van dit grootboek staat geen extra medewerkers toe. Alleen de eigenaar kan upgraden voor meer.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToRemoveCollaborator": {
    message: "Medewerker verwijderen mislukt",
    description: "Error message when removing collaborator fails",
  },
  "collaboration.leftLedgerSuccess": {
    message: "Succesvol de repository verlaten",
    description: "Success message when user exits the repository",
  },
  "collaboration.failedToLeaveLedger": {
    message: "Repository verlaten mislukt",
    description: "Error message when exiting repository fails",
  },
  "collaboration.leaveLedger": {
    message: "Grootboek verlaten",
    description: "Dialog title for leaving a shared ledger",
  },
  "collaboration.leaveLedgerConfirmation": {
    message:
      "Weet je zeker dat je dit grootboek wilt verlaten? Je verliest toegang en moet opnieuw worden uitgenodigd om weer toegang te krijgen.",
    description: "Confirmation message for leaving a shared ledger",
  },
  "collaboration.leaveLedgerNamed": {
    message: "Grootboek verlaten ({ledger})",
    description: "Accessible name for the button to leave a specific ledger",
  },
  "collaboration.confirmLeave": {
    message: "Grootboek verlaten",
    description: "Button text to confirm leaving the ledger",
  },
  "collaboration.joined": {
    message: "Toegetreden",
    description: "Table column header for join date",
  },
  "collaboration.noCollaborators": {
    message: "Geen medewerkers",
    description: "Empty state title when no collaborators exist",
  },
  "collaboration.noCollaboratorsDescription": {
    message: "Dit grootboek heeft nog geen medewerkers.",
    description: "Empty state description for collaborators",
  },
  "collaboration.removeCollaborator": {
    message: "Medewerker verwijderen",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmation": {
    message:
      "Weet je zeker dat je ‘{name}’ uit dit grootboek wilt verwijderen? Je kunt dit niet ongedaan maken.",
    description:
      "Confirmation question with the collaborator's name and a warning that removal is permanent",
  },
  "collaboration.user": {
    message: "Gebruiker",
    description: "Table column header for user",
  },
};

export default nlCollaboratorsSection;
