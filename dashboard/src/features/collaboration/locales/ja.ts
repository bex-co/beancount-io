import type { TranslationEntry } from "@/i18n";

const jaCollaboration: Record<string, TranslationEntry> = {
  "collaboration.admin": {
    message: "管理者",
    description: "Badge text for admin user",
  },
  "collaboration.permission": {
    message: "権限",
    description: "Label for permission selector",
  },
  "collaboration.read": {
    message: "読み取り",
    description: "Read permission level",
  },
  "collaboration.write": {
    message: "書き込み",
    description: "Write permission level",
  },
  "collaboration.existingAccess": {
    message: "既存の共同編集者（{permission}権限）",
    description:
      "Current access of a collaborator in invite results and selections",
  },
  "collaboration.accessAlreadyMatches": {
    message: "選択した権限がすでに設定されています",
    description:
      "Preview for a selected collaborator whose access matches the choice",
  },
  "collaboration.accessNeedsVerification": {
    message: "現在の権限を確認する必要があります",
    description:
      "Explains why a collaborator with unknown access cannot be updated from the invite dialog",
  },
  "collaboration.accessWillChange": {
    message: "権限が「{current}」から「{requested}」に変わります",
    description:
      "Preview of a collaborator's current and requested permissions before saving",
  },
  "collaboration.errorLoadingCollaborators": {
    message: "コラボレーターの読み込みエラー",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.failedToAddCollaborator": {
    message: "コラボレーターの追加に失敗しました",
    description: "Error message when adding collaborator fails",
  },
  "collaboration.inviteCollaborator": {
    message: "コラボレーターを招待",
    description: "Button text to invite single collaborator",
  },
  "collaboration.inviteCollaborators": {
    message: "コラボレーターを招待",
    description: "Dialog title for inviting collaborators",
  },
  "collaboration.inviteCollaboratorsDescription": {
    message:
      "このレジャーのコラボレーターとして招待するユーザーを検索して選択してください。",
    description: "Dialog description for inviting collaborators",
  },
  "collaboration.noUsersFound": {
    message:
      "完全に一致するユーザーが見つかりません。ユーザー名またはメールアドレスを確認してください。",
    description: "Message when the exact user search returns no results",
  },
  "collaboration.removeSelectedUser": {
    message: "{username} を削除",
    description:
      "Accessible name for removing a user from the invite selection",
  },
  "collaboration.removeCollaboratorNamed": {
    message: "{name} をレジャーから削除",
    description:
      "Accessible name for the action to remove a specific collaborator",
  },
  "collaboration.searchMatchFound": {
    message: "一致するユーザーが見つかりました。",
    description: "Live announcement when the exact user search finds a match",
  },
  "collaboration.searchUsers": {
    message: "ユーザーを検索",
    description: "Label for user search input",
  },
  "collaboration.searching": {
    message: "検索中...",
    description: "Loading message while searching users",
  },
  "collaboration.selectedUsers": {
    message: "選択したユーザー",
    description: "Label for selected users list",
  },
  "collaboration.typeAtLeast2Characters": {
    message: "検索するには2文字以上入力してください",
    description: "Message prompting user to enter more characters",
  },
  "collaboration.typeToSearchUsers": {
    message: "ユーザー名またはメールアドレスを省略せずに入力してください。",
    description: "Help text for the exact user search field",
  },
  "collaboration.unknownUser": {
    message: "不明なユーザー",
    description: "Label for unknown user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "このユーザーはすでにこの招待に含まれています。",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default jaCollaboration;
