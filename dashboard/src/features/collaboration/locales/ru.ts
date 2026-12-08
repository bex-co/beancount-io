export interface TranslationEntry {
  message: string;
  description: string;
}

const ruCollaboration: Record<string, TranslationEntry> = {
  "collaboration.admin": {
    message: "Администратор",
    description: "Badge text for admin user",
  },
  "collaboration.permission": {
    message: "Разрешение",
    description: "Label for permission selector",
  },
  "collaboration.read": {
    message: "Чтение",
    description: "Read permission level",
  },
  "collaboration.write": {
    message: "Запись",
    description: "Write permission level",
  },
  "collaboration.existingAccess": {
    message: "Действующий участник с правом «{permission}»",
    description:
      "Current access of a collaborator in invite results and selections",
  },
  "collaboration.accessAlreadyMatches": {
    message: "Выбранное право уже предоставлено",
    description:
      "Preview for a selected collaborator whose access matches the choice",
  },
  "collaboration.accessNeedsVerification": {
    message: "Текущее право доступа нужно проверить",
    description:
      "Explains why a collaborator with unknown access cannot be updated from the invite dialog",
  },
  "collaboration.accessWillChange": {
    message: "Право доступа изменится с «{current}» на «{requested}»",
    description:
      "Preview of a collaborator's current and requested permissions before saving",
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
  "collaboration.errorLoadingCollaborators": {
    message: "Ошибка загрузки соавторов",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "Тариф владельца этой книги не допускает больше соавторов. Только владелец может перейти на более высокий тариф.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Не удалось добавить соавтора",
    description: "Error message when adding collaborator fails",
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
  "collaboration.inviteCollaborator": {
    message: "Пригласить соавтора",
    description: "Button text to invite single collaborator",
  },
  "collaboration.inviteCollaborators": {
    message: "Пригласить соавторов",
    description: "Dialog title for inviting collaborators",
  },
  "collaboration.inviteCollaboratorsDescription": {
    message:
      "Найдите и выберите пользователей для приглашения в качестве соавторов этой книги.",
    description: "Dialog description for inviting collaborators",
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
  "collaboration.noEmail": {
    message: "Нет email",
    description: "Label when user has no email",
  },
  "collaboration.noUsersFound": {
    message:
      "Точного совпадения нет. Проверьте имя пользователя или адрес электронной почты.",
    description: "Message when the exact user search returns no results",
  },
  "collaboration.removeSelectedUser": {
    message: "Убрать {username}",
    description:
      "Accessible name for removing a user from the invite selection",
  },
  "collaboration.removeCollaborator": {
    message: "Удалить соавтора",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmationPrefix": {
    message: "Вы уверены, что хотите удалить",
    description: "Prefix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorConfirmationSuffix": {
    message: "из этой книги? Это действие не может быть отменено.",
    description: "Suffix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorNamed": {
    message: "Удалить {name} из главной книги",
    description:
      "Accessible name for the action to remove a specific collaborator",
  },
  "collaboration.searchMatchFound": {
    message: "Найдено совпадение.",
    description: "Live announcement when the exact user search finds a match",
  },
  "collaboration.searchUsers": {
    message: "Поиск пользователей",
    description: "Label for user search input",
  },
  "collaboration.searching": {
    message: "Поиск...",
    description: "Loading message while searching users",
  },
  "collaboration.selectedUsers": {
    message: "Выбранные пользователи",
    description: "Label for selected users list",
  },
  "collaboration.typeAtLeast2Characters": {
    message: "Введите не менее 2 символов для поиска",
    description: "Message prompting user to enter more characters",
  },
  "collaboration.typeToSearchUsers": {
    message: "Введите имя пользователя или адрес электронной почты целиком.",
    description: "Help text for the exact user search field",
  },
  "collaboration.unknownUser": {
    message: "Неизвестный пользователь",
    description: "Label for unknown user",
  },
  "collaboration.user": {
    message: "Пользователь",
    description: "Table column header for user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "Этот пользователь уже включён в приглашение.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default ruCollaboration;
