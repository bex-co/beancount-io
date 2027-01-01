export interface TranslationEntry {
  message: string;
  description: string;
}

const jaCollaboratorsSection: Record<string, TranslationEntry> = {
  "page.settings.collaboratorsDescription": {
    message: "この元帳にアクセスしてコラボレートできるユーザーを管理する",
    description: "Description for collaborators settings section",
  },
  "collaboration.collaboratorAddedSuccess_other": {
    message: "共同編集者を {count} 人追加しました",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorUpdatedSuccess_other": {
    message: "共同編集者 {count} 人の権限を更新しました",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorRemovedSuccess": {
    message: "コラボレーターが正常に削除されました",
    description: "Success message when collaborator is removed",
  },
  "collaboration.collaborators": {
    message: "コラボレーター",
    description: "People who can access the ledger",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "この台帳の所有者のプランでは、これ以上コラボレーターを追加できません。追加するには所有者がアップグレードする必要があります。",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToRemoveCollaborator": {
    message: "コラボレーターの削除に失敗しました",
    description: "Error message when removing collaborator fails",
  },
  "collaboration.leftLedgerSuccess": {
    message: "リポジトリから正常に退出しました",
    description: "Success message when user exits the repository",
  },
  "collaboration.failedToLeaveLedger": {
    message: "リポジトリからの退出に失敗しました",
    description: "Error message when exiting repository fails",
  },
  "collaboration.leaveLedger": {
    message: "レジャーを退出",
    description: "Dialog title for leaving a shared ledger",
  },
  "collaboration.leaveLedgerConfirmation": {
    message:
      "このレジャーを退出してよろしいですか？アクセス権を失い、再びアクセスするには再招待が必要になります。",
    description: "Confirmation message for leaving a shared ledger",
  },
  "collaboration.leaveLedgerNamed": {
    message: "レジャーを退出（{ledger}）",
    description: "Accessible name for the button to leave a specific ledger",
  },
  "collaboration.confirmLeave": {
    message: "レジャーを退出",
    description: "Button text to confirm leaving the ledger",
  },
  "collaboration.joined": {
    message: "参加日",
    description: "Table column header for join date",
  },
  "collaboration.noCollaborators": {
    message: "コラボレーターなし",
    description: "Empty state title when no collaborators exist",
  },
  "collaboration.noCollaboratorsDescription": {
    message: "このレジャーにはまだコラボレーターがいません。",
    description: "Empty state description for collaborators",
  },
  "collaboration.removeCollaborator": {
    message: "コラボレーターを削除",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmation": {
    message: "この台帳から「{name}」を削除しますか？この操作は元に戻せません。",
    description:
      "Confirmation question with the collaborator's name and a warning that removal is permanent",
  },
  "collaboration.user": {
    message: "ユーザー",
    description: "Table column header for user",
  },
};

export default jaCollaboratorsSection;
