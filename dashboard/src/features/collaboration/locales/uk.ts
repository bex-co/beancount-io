export interface TranslationEntry {
  message: string;
  description: string;
}

const ukCollaboration: Record<string, TranslationEntry> = {
  "collaboration.admin": {
    message: "Адміністратор",
    description: "Badge text for admin user",
  },
  "collaboration.permission": {
    message: "Дозвіл",
    description: "Label for permission selector",
  },
  "collaboration.read": {
    message: "Читання",
    description: "Read permission level",
  },
  "collaboration.write": {
    message: "Запис",
    description: "Write permission level",
  },
  "collaboration.existingAccess": {
    message: "Наявний учасник із правом «{permission}»",
    description:
      "Current access of a collaborator in invite results and selections",
  },
  "collaboration.accessAlreadyMatches": {
    message: "Вибране право вже надано",
    description:
      "Preview for a selected collaborator whose access matches the choice",
  },
  "collaboration.accessNeedsVerification": {
    message: "Поточне право доступу потрібно перевірити",
    description:
      "Explains why a collaborator with unknown access cannot be updated from the invite dialog",
  },
  "collaboration.accessWillChange": {
    message: "Право доступу зміниться з «{current}» на «{requested}»",
    description:
      "Preview of a collaborator's current and requested permissions before saving",
  },
  "collaboration.errorLoadingCollaborators": {
    message: "Помилка завантаження співробітників",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Не вдалося додати співробітника",
    description: "Error message when adding collaborator fails",
  },
  "collaboration.inviteCollaborator": {
    message: "Запросити співробітника",
    description: "Button text to invite single collaborator",
  },
  "collaboration.inviteCollaborators": {
    message: "Запросити співробітників",
    description: "Dialog title for inviting collaborators",
  },
  "collaboration.inviteCollaboratorsDescription": {
    message:
      "Знайдіть і виберіть користувачів, щоб запросити їх як співробітників до цієї книги.",
    description: "Dialog description for inviting collaborators",
  },
  "collaboration.noUsersFound": {
    message:
      "Точного збігу немає. Перевірте ім’я користувача або адресу електронної пошти.",
    description: "Message when the exact user search returns no results",
  },
  "collaboration.removeSelectedUser": {
    message: "Вилучити {username}",
    description:
      "Accessible name for removing a user from the invite selection",
  },
  "collaboration.removeCollaboratorNamed": {
    message: "Видалити {name} з головної книги",
    description:
      "Accessible name for the action to remove a specific collaborator",
  },
  "collaboration.searchMatchFound": {
    message: "Знайдено збіг.",
    description: "Live announcement when the exact user search finds a match",
  },
  "collaboration.searchUsers": {
    message: "Пошук користувачів",
    description: "Label for user search input",
  },
  "collaboration.searching": {
    message: "Пошук...",
    description: "Loading message while searching users",
  },
  "collaboration.selectedUsers": {
    message: "Вибрані користувачі",
    description: "Label for selected users list",
  },
  "collaboration.typeAtLeast2Characters": {
    message: "Введіть щонайменше 2 символи для пошуку",
    description: "Message prompting user to enter more characters",
  },
  "collaboration.typeToSearchUsers": {
    message:
      "Введіть повне ім’я користувача або повну адресу електронної пошти.",
    description: "Help text for the exact user search field",
  },
  "collaboration.unknownUser": {
    message: "Невідомий користувач",
    description: "Label for unknown user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "Цього користувача вже включено до запрошення.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default ukCollaboration;
