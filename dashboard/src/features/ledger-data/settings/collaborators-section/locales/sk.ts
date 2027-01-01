export interface TranslationEntry {
  message: string;
  description: string;
}

const skCollaboratorsSection: Record<string, TranslationEntry> = {
  "page.settings.collaboratorsDescription": {
    message: "Spravujte, kto môže pristupovať a spolupracovať na tejto knihe",
    description: "Description for collaborators settings section",
  },
  "collaboration.collaboratorAddedSuccess_one": {
    message: "Pridaný {count} spolupracovník",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_few": {
    message: "Pridaní {count} spolupracovníci",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_many": {
    message: "Pridaných {count} spolupracovníka",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_other": {
    message: "Pridaných {count} spolupracovníkov",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorUpdatedSuccess_one": {
    message: "Prístup sa aktualizoval pre {count} spolupracovníka",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_few": {
    message: "Prístup sa aktualizoval pre {count} spolupracovníkov",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_many": {
    message: "Prístup sa aktualizoval pre {count} spolupracovníka",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_other": {
    message: "Prístup sa aktualizoval pre {count} spolupracovníkov",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorRemovedSuccess": {
    message: "Spolupracovník bol úspešne odstránený",
    description: "Success message when collaborator is removed",
  },
  "collaboration.collaborators": {
    message: "Spolupracovníci",
    description: "People who can access the ledger",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "Plán vlastníka tejto knihy nepovoľuje ďalších spolupracovníkov. Len vlastník môže prejsť na vyšší plán.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToRemoveCollaborator": {
    message: "Odstránenie spolupracovníka zlyhalo",
    description: "Error message when removing collaborator fails",
  },
  "collaboration.leftLedgerSuccess": {
    message: "Úspešne ste opustili úložisko",
    description: "Success message when user exits the repository",
  },
  "collaboration.failedToLeaveLedger": {
    message: "Opustenie úložiska zlyhalo",
    description: "Error message when exiting repository fails",
  },
  "collaboration.leaveLedger": {
    message: "Opustiť hlavnú knihu",
    description: "Dialog title for leaving a shared ledger",
  },
  "collaboration.leaveLedgerConfirmation": {
    message:
      "Naozaj chcete opustiť túto hlavnú knihu? Stratíte prístup a budete musieť byť znovu pozvaní, aby ste ho obnovili.",
    description: "Confirmation message for leaving a shared ledger",
  },
  "collaboration.leaveLedgerNamed": {
    message: "Opustiť hlavnú knihu ({ledger})",
    description: "Accessible name for the button to leave a specific ledger",
  },
  "collaboration.confirmLeave": {
    message: "Opustiť hlavnú knihu",
    description: "Button text to confirm leaving the ledger",
  },
  "collaboration.joined": {
    message: "Pripojil sa",
    description: "Table column header for join date",
  },
  "collaboration.noCollaborators": {
    message: "Žiadni spolupracovníci",
    description: "Empty state title when no collaborators exist",
  },
  "collaboration.noCollaboratorsDescription": {
    message: "Táto kniha zatiaľ nemá žiadnych spolupracovníkov.",
    description: "Empty state description for collaborators",
  },
  "collaboration.removeCollaborator": {
    message: "Odstrániť spolupracovníka",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmation": {
    message:
      "Naozaj chcete odstrániť používateľa „{name}“ z tejto účtovnej knihy? Túto akciu nemožno vrátiť späť.",
    description:
      "Confirmation question with the collaborator's name and a warning that removal is permanent",
  },
  "collaboration.user": {
    message: "Používateľ",
    description: "Table column header for user",
  },
};

export default skCollaboratorsSection;
