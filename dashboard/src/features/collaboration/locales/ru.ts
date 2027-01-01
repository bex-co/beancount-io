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
  "collaboration.errorLoadingCollaborators": {
    message: "Ошибка загрузки соавторов",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Не удалось добавить соавтора",
    description: "Error message when adding collaborator fails",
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
  "collaboration.userAlreadyIncluded": {
    message: "Этот пользователь уже включён в приглашение.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default ruCollaboration;
