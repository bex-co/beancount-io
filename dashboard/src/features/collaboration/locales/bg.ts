export interface TranslationEntry {
  message: string;
  description: string;
}

const bgCollaboration: Record<string, TranslationEntry> = {
  "collaboration.admin": {
    message: "Администратор",
    description: "Badge text for admin user",
  },
  "collaboration.permission": {
    message: "Разрешение",
    description: "Label for permission selector",
  },
  "collaboration.read": {
    message: "Четене",
    description: "Read permission level",
  },
  "collaboration.write": {
    message: "Запис",
    description: "Write permission level",
  },
  "collaboration.existingAccess": {
    message: "Съществуващ сътрудник с достъп „{permission}“",
    description:
      "Current access of a collaborator in invite results and selections",
  },
  "collaboration.accessAlreadyMatches": {
    message: "Избраният достъп вече е предоставен",
    description:
      "Preview for a selected collaborator whose access matches the choice",
  },
  "collaboration.accessNeedsVerification": {
    message: "Текущият достъп трябва да се потвърди",
    description:
      "Explains why a collaborator with unknown access cannot be updated from the invite dialog",
  },
  "collaboration.accessWillChange": {
    message: "Достъпът ще се промени от „{current}“ на „{requested}“",
    description:
      "Preview of a collaborator's current and requested permissions before saving",
  },
  "collaboration.errorLoadingCollaborators": {
    message: "Грешка при зареждане на сътрудниците",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.failedToAddCollaborator": {
    message: "Неуспешно добавяне на сътрудник",
    description: "Error message when adding collaborator fails",
  },
  "collaboration.inviteCollaborator": {
    message: "Покани сътрудник",
    description: "Button text to invite single collaborator",
  },
  "collaboration.inviteCollaborators": {
    message: "Покани сътрудници",
    description: "Dialog title for inviting collaborators",
  },
  "collaboration.inviteCollaboratorsDescription": {
    message:
      "Потърсете и изберете потребители, които да поканите като сътрудници на тази книга.",
    description: "Dialog description for inviting collaborators",
  },
  "collaboration.noUsersFound": {
    message:
      "Няма точно съвпадение. Проверете потребителското име или имейл адреса.",
    description: "Message when the exact user search returns no results",
  },
  "collaboration.removeSelectedUser": {
    message: "Премахване на {username}",
    description:
      "Accessible name for removing a user from the invite selection",
  },
  "collaboration.removeCollaboratorNamed": {
    message: "Премахване на {name} от главната книга",
    description:
      "Accessible name for the action to remove a specific collaborator",
  },
  "collaboration.searchMatchFound": {
    message: "Намерено е съвпадение.",
    description: "Live announcement when the exact user search finds a match",
  },
  "collaboration.searchUsers": {
    message: "Търсене на потребители",
    description: "Label for user search input",
  },
  "collaboration.searching": {
    message: "Търсене...",
    description: "Loading message while searching users",
  },
  "collaboration.selectedUsers": {
    message: "Избрани потребители",
    description: "Label for selected users list",
  },
  "collaboration.typeAtLeast2Characters": {
    message: "Въведете поне 2 символа за търсене",
    description: "Message prompting user to enter more characters",
  },
  "collaboration.typeToSearchUsers": {
    message: "Въведете пълно потребителско име или имейл адрес.",
    description: "Help text for the exact user search field",
  },
  "collaboration.unknownUser": {
    message: "Неизвестен потребител",
    description: "Label for unknown user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "Този потребител вече е включен в поканата.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default bgCollaboration;
