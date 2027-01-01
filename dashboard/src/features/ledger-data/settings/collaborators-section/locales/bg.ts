export interface TranslationEntry {
  message: string;
  description: string;
}

const bgCollaboratorsSection: Record<string, TranslationEntry> = {
  "page.settings.collaboratorsDescription": {
    message: "Управлявайте кой може да има достъп и да сътрудничи в тази книга",
    description: "Description for collaborators settings section",
  },
  "collaboration.collaboratorAddedSuccess_one": {
    message: "Добавен е {count} сътрудник",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_other": {
    message: "Добавени са {count} сътрудници",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorUpdatedSuccess_one": {
    message: "Обновен е достъпът на {count} сътрудник",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_other": {
    message: "Обновен е достъпът на {count} сътрудници",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorRemovedSuccess": {
    message: "Сътрудникът е премахнат успешно",
    description: "Success message when collaborator is removed",
  },
  "collaboration.collaborators": {
    message: "Сътрудници",
    description: "People who can access the ledger",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "Планът на собственика на тази книга не позволява повече сътрудници. Само собственикът може да надгради за повече.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToRemoveCollaborator": {
    message: "Неуспешно премахване на сътрудник",
    description: "Error message when removing collaborator fails",
  },
  "collaboration.leftLedgerSuccess": {
    message: "Успешно напуснахте хранилището",
    description: "Success message when user exits the repository",
  },
  "collaboration.failedToLeaveLedger": {
    message: "Неуспешно напускане на хранилището",
    description: "Error message when exiting repository fails",
  },
  "collaboration.leaveLedger": {
    message: "Напускане на Главната Книга",
    description: "Dialog title for leaving a shared ledger",
  },
  "collaboration.leaveLedgerConfirmation": {
    message:
      "Сигурни ли сте, че искате да напуснете тази главна книга? Ще загубите достъп и ще трябва да бъдете поканени отново, за да възстановите достъпа.",
    description: "Confirmation message for leaving a shared ledger",
  },
  "collaboration.leaveLedgerNamed": {
    message: "Напускане на главната книга ({ledger})",
    description: "Accessible name for the button to leave a specific ledger",
  },
  "collaboration.confirmLeave": {
    message: "Напускане на Главната Книга",
    description: "Button text to confirm leaving the ledger",
  },
  "collaboration.joined": {
    message: "Присъединен",
    description: "Table column header for join date",
  },
  "collaboration.noCollaborators": {
    message: "Няма сътрудници",
    description: "Empty state title when no collaborators exist",
  },
  "collaboration.noCollaboratorsDescription": {
    message: "Тази книга все още няма сътрудници.",
    description: "Empty state description for collaborators",
  },
  "collaboration.removeCollaborator": {
    message: "Премахване на сътрудник",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmation": {
    message:
      "Сигурни ли сте, че искате да премахнете „{name}“ от тази счетоводна книга? Действието е необратимо.",
    description:
      "Confirmation question with the collaborator's name and a warning that removal is permanent",
  },
  "collaboration.user": {
    message: "Потребител",
    description: "Table column header for user",
  },
};

export default bgCollaboratorsSection;
