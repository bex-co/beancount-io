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
  "collaboration.errorLoadingCollaborators": {
    message: "Помилка завантаження співробітників",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "Тариф власника цієї книги не дозволяє більше співробітників. Лише власник може перейти на вищий тариф.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Не вдалося додати співробітника",
    description: "Error message when adding collaborator fails",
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
  "collaboration.noEmail": {
    message: "Немає електронної пошти",
    description: "Label when user has no email",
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
  "collaboration.removeCollaborator": {
    message: "Видалити співробітника",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmationPrefix": {
    message: "Ви впевнені, що хочете видалити",
    description: "Prefix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorConfirmationSuffix": {
    message: "з цієї книги? Цю дію неможливо скасувати.",
    description: "Suffix for remove collaborator confirmation",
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
  "collaboration.user": {
    message: "Користувач",
    description: "Table column header for user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "Цього користувача вже включено до запрошення.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default ukCollaboration;
