export interface TranslationEntry {
  message: string;
  description: string;
}

const ukCollaboratorsSection: Record<string, TranslationEntry> = {
  "page.settings.collaboratorsDescription": {
    message:
      "Керуйте тим, хто може отримати доступ і співпрацювати над цією книгою",
    description: "Description for collaborators settings section",
  },
  "collaboration.collaboratorAddedSuccess_one": {
    message: "Додано {count} учасника",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_few": {
    message: "Додано {count} учасники",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_many": {
    message: "Додано {count} учасників",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_other": {
    message: "Додано {count} учасника",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorUpdatedSuccess_one": {
    message: "Оновлено доступ для {count} учасника",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_few": {
    message: "Оновлено доступ для {count} учасників",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_many": {
    message: "Оновлено доступ для {count} учасників",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_other": {
    message: "Оновлено доступ для {count} учасника",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorRemovedSuccess": {
    message: "Співробітника успішно видалено",
    description: "Success message when collaborator is removed",
  },
  "collaboration.collaborators": {
    message: "Співробітники",
    description: "People who can access the ledger",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "Тариф власника цієї книги не дозволяє більше співробітників. Лише власник може перейти на вищий тариф.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToRemoveCollaborator": {
    message: "Не вдалося видалити співробітника",
    description: "Error message when removing collaborator fails",
  },
  "collaboration.leftLedgerSuccess": {
    message: "Успішно вийшли з репозиторію",
    description: "Success message when user exits the repository",
  },
  "collaboration.failedToLeaveLedger": {
    message: "Не вдалося вийти з репозиторію",
    description: "Error message when exiting repository fails",
  },
  "collaboration.leaveLedger": {
    message: "Вийти з Головної Книги",
    description: "Dialog title for leaving a shared ledger",
  },
  "collaboration.leaveLedgerConfirmation": {
    message:
      "Ви впевнені, що хочете вийти з цієї головної книги? Ви втратите доступ, і вам потрібно буде знову отримати запрошення, щоб його відновити.",
    description: "Confirmation message for leaving a shared ledger",
  },
  "collaboration.leaveLedgerNamed": {
    message: "Вийти з головної книги ({ledger})",
    description: "Accessible name for the button to leave a specific ledger",
  },
  "collaboration.confirmLeave": {
    message: "Вийти з Головної Книги",
    description: "Button text to confirm leaving the ledger",
  },
  "collaboration.joined": {
    message: "Приєднався",
    description: "Table column header for join date",
  },
  "collaboration.noCollaborators": {
    message: "Немає співробітників",
    description: "Empty state title when no collaborators exist",
  },
  "collaboration.noCollaboratorsDescription": {
    message: "У цій книзі ще немає співробітників.",
    description: "Empty state description for collaborators",
  },
  "collaboration.removeCollaborator": {
    message: "Видалити співробітника",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmation": {
    message:
      "Ви впевнені, що хочете видалити користувача «{name}» з цієї книги? Цю дію не можна скасувати.",
    description:
      "Confirmation question with the collaborator's name and a warning that removal is permanent",
  },
  "collaboration.user": {
    message: "Користувач",
    description: "Table column header for user",
  },
};

export default ukCollaboratorsSection;
