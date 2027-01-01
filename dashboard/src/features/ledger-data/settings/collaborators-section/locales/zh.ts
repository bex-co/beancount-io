export interface TranslationEntry {
  message: string;
  description: string;
}

const zhCollaboratorsSection: Record<string, TranslationEntry> = {
  "page.settings.collaboratorsDescription": {
    message: "管理谁可以访问和协作此账本",
    description: "Description for collaborators settings section",
  },
  "collaboration.collaboratorAddedSuccess_other": {
    message: "已添加 {count} 位协作者",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorUpdatedSuccess_other": {
    message: "已更新 {count} 位协作者的权限",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorRemovedSuccess": {
    message: "协作者移除成功",
    description: "Success message when collaborator is removed",
  },
  "collaboration.collaborators": {
    message: "协作者",
    description: "People who can access the ledger",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "此账本所有者的计划不允许再添加协作者。只有所有者升级后才能添加更多。",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToRemoveCollaborator": {
    message: "移除协作者失败",
    description: "Error message when removing collaborator fails",
  },
  "collaboration.leftLedgerSuccess": {
    message: "成功退出账本",
    description: "Success message when user exits the repository",
  },
  "collaboration.failedToLeaveLedger": {
    message: "退出账本失败",
    description: "Error message when exiting repository fails",
  },
  "collaboration.leaveLedger": {
    message: "退出账本",
    description: "Dialog title for leaving a shared ledger",
  },
  "collaboration.leaveLedgerConfirmation": {
    message:
      "你确定要退出此账本吗？你将失去访问权限，需要再次被邀请才能恢复访问。",
    description: "Confirmation message for leaving a shared ledger",
  },
  "collaboration.leaveLedgerNamed": {
    message: "退出账本（{ledger}）",
    description: "Accessible name for the button to leave a specific ledger",
  },
  "collaboration.confirmLeave": {
    message: "退出账本",
    description: "Button text to confirm leaving the ledger",
  },
  "collaboration.joined": {
    message: "加入时间",
    description: "Table column header for join date",
  },
  "collaboration.noCollaborators": {
    message: "无协作者",
    description: "Empty state title when no collaborators exist",
  },
  "collaboration.noCollaboratorsDescription": {
    message: "此账本尚无任何协作者。",
    description: "Empty state description for collaborators",
  },
  "collaboration.removeCollaborator": {
    message: "移除协作者",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmation": {
    message: "你确定要从此账本中移除“{name}”吗？此操作无法撤销。",
    description:
      "Confirmation question with the collaborator's name and a warning that removal is permanent",
  },
  "collaboration.user": {
    message: "用户",
    description: "Table column header for user",
  },
};

export default zhCollaboratorsSection;
