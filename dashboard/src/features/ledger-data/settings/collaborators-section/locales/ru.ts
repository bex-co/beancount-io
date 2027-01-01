export interface TranslationEntry {
  message: string;
  description: string;
}

const ruCollaboratorsSection: Record<string, TranslationEntry> = {
  "page.settings.collaboratorsDescription": {
    message:
      "Управляйте тем, кто может получить доступ и сотрудничать с этой книгой",
    description: "Description for collaborators settings section",
  },
  "collaboration.collaboratorAddedSuccess_one": {
    message: "Добавлен {count} участник",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_few": {
    message: "Добавлено {count} участника",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_many": {
    message: "Добавлено {count} участников",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorAddedSuccess_other": {
    message: "Добавлено {count} участника",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorUpdatedSuccess_one": {
    message: "Обновлён доступ для {count} участника",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_few": {
    message: "Обновлён доступ для {count} участников",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_many": {
    message: "Обновлён доступ для {count} участников",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorUpdatedSuccess_other": {
    message: "Обновлён доступ для {count} участника",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorRemovedSuccess": {
    message: "Соавтор успешно удален",
    description: "Success message when collaborator is removed",
  },
  "collaboration.collaborators": {
    message: "Соавторы",
    description: "People who can access the ledger",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "Тариф владельца этой книги не допускает больше соавторов. Только владелец может перейти на более высокий тариф.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToRemoveCollaborator": {
    message: "Не удалось удалить соавтора",
    description: "Error message when removing collaborator fails",
  },
  "collaboration.leftLedgerSuccess": {
    message: "Успешно покинул репозиторий",
    description: "Success message when user exits the repository",
  },
  "collaboration.failedToLeaveLedger": {
    message: "Не удалось покинуть репозиторий",
    description: "Error message when exiting repository fails",
  },
  "collaboration.leaveLedger": {
    message: "Покинуть Главную Книгу",
    description: "Dialog title for leaving a shared ledger",
  },
  "collaboration.leaveLedgerConfirmation": {
    message:
      "Вы уверены, что хотите покинуть эту главную книгу? Вы потеряете доступ, и вам нужно будет снова получить приглашение, чтобы восстановить его.",
    description: "Confirmation message for leaving a shared ledger",
  },
  "collaboration.leaveLedgerNamed": {
    message: "Покинуть главную книгу ({ledger})",
    description: "Accessible name for the button to leave a specific ledger",
  },
  "collaboration.confirmLeave": {
    message: "Покинуть Главную Книгу",
    description: "Button text to confirm leaving the ledger",
  },
  "collaboration.joined": {
    message: "Присоединился",
    description: "Table column header for join date",
  },
  "collaboration.noCollaborators": {
    message: "Нет соавторов",
    description: "Empty state title when no collaborators exist",
  },
  "collaboration.noCollaboratorsDescription": {
    message: "У этой книги пока нет соавторов.",
    description: "Empty state description for collaborators",
  },
  "collaboration.removeCollaborator": {
    message: "Удалить соавтора",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmation": {
    message:
      "Вы уверены, что хотите удалить пользователя «{name}» из этой книги? Это действие нельзя отменить.",
    description:
      "Confirmation question with the collaborator's name and a warning that removal is permanent",
  },
  "collaboration.user": {
    message: "Пользователь",
    description: "Table column header for user",
  },
};

export default ruCollaboratorsSection;
