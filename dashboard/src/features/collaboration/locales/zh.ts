export interface TranslationEntry {
  message: string;
  description: string;
}

const zhCollaboration: Record<string, TranslationEntry> = {
  "collaboration.admin": {
    message: "管理员",
    description: "Badge text for admin user",
  },
  "collaboration.permission": {
    message: "权限",
    description: "Label for permission selector",
  },
  "collaboration.read": {
    message: "只读",
    description: "Read permission level",
  },
  "collaboration.write": {
    message: "写入",
    description: "Write permission level",
  },
  "collaboration.existingAccess": {
    message: "现有协作者，权限为{permission}",
    description:
      "Current access of a collaborator in invite results and selections",
  },
  "collaboration.accessAlreadyMatches": {
    message: "已拥有所选权限",
    description:
      "Preview for a selected collaborator whose access matches the choice",
  },
  "collaboration.accessNeedsVerification": {
    message: "需要核实当前权限",
    description:
      "Explains why a collaborator with unknown access cannot be updated from the invite dialog",
  },
  "collaboration.accessWillChange": {
    message: "权限将从「{current}」改为「{requested}」",
    description:
      "Preview of a collaborator's current and requested permissions before saving",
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
  "collaboration.errorLoadingCollaborators": {
    message: "加载协作者时出错",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "此账本所有者的计划不允许再添加协作者。只有所有者升级后才能添加更多。",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToAddCollaborator": {
    message: "添加协作者失败",
    description: "Error message when adding collaborator fails",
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
  "collaboration.inviteCollaborator": {
    message: "邀请协作者",
    description: "Button text to invite single collaborator",
  },
  "collaboration.inviteCollaborators": {
    message: "邀请协作者",
    description: "Dialog title for inviting collaborators",
  },
  "collaboration.inviteCollaboratorsDescription": {
    message: "搜索并选择用户以邀请他们作为此账本的协作者。",
    description: "Dialog description for inviting collaborators",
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
  "collaboration.noEmail": {
    message: "无邮箱",
    description: "Label when user has no email",
  },
  "collaboration.noUsersFound": {
    message: "没有完全匹配的用户。请检查你输入的用户名或电子邮箱地址。",
    description: "Message when the exact user search returns no results",
  },
  "collaboration.removeSelectedUser": {
    message: "移除 {username}",
    description:
      "Accessible name for removing a user from the invite selection",
  },
  "collaboration.removeCollaborator": {
    message: "移除协作者",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmationPrefix": {
    message: "你确定要移除",
    description: "Prefix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorConfirmationSuffix": {
    message: "从此账本吗？此操作无法撤销。",
    description: "Suffix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorNamed": {
    message: "从账本中移除{name}",
    description:
      "Accessible name for the action to remove a specific collaborator",
  },
  "collaboration.searchMatchFound": {
    message: "找到了匹配的用户。",
    description: "Live announcement when the exact user search finds a match",
  },
  "collaboration.searchUsers": {
    message: "搜索用户",
    description: "Label for user search input",
  },
  "collaboration.searching": {
    message: "搜索中...",
    description: "Loading message while searching users",
  },
  "collaboration.selectedUsers": {
    message: "已选择用户",
    description: "Label for selected users list",
  },
  "collaboration.typeAtLeast2Characters": {
    message: "至少输入2个字符以开始搜索",
    description: "Message prompting user to enter more characters",
  },
  "collaboration.typeToSearchUsers": {
    message: "请输入完整的用户名或电子邮箱地址。",
    description: "Help text for the exact user search field",
  },
  "collaboration.unknownUser": {
    message: "未知用户",
    description: "Label for unknown user",
  },
  "collaboration.user": {
    message: "用户",
    description: "Table column header for user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "此用户已在邀请名单中。",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default zhCollaboration;
