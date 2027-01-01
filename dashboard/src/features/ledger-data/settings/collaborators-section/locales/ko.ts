export interface TranslationEntry {
  message: string;
  description: string;
}

const koCollaboratorsSection: Record<string, TranslationEntry> = {
  "page.settings.collaboratorsDescription": {
    message: "이 장부에 접근하고 협업할 수 있는 사람 관리",
    description: "Description for collaborators settings section",
  },
  "collaboration.collaboratorAddedSuccess_other": {
    message: "협력자 {count}명을 추가했습니다",
    description: "Number of collaborators successfully added",
  },
  "collaboration.collaboratorUpdatedSuccess_other": {
    message: "협력자 {count}명의 권한을 업데이트했습니다",
    description: "Number of existing collaborators whose access was updated",
  },
  "collaboration.collaboratorRemovedSuccess": {
    message: "협력자가 성공적으로 삭제되었습니다",
    description: "Success message when collaborator is removed",
  },
  "collaboration.collaborators": {
    message: "협력자",
    description: "People who can access the ledger",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "이 원장 소유자의 플랜에서는 더 이상 협력자를 추가할 수 없습니다. 소유자만 업그레이드하여 더 추가할 수 있습니다.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToRemoveCollaborator": {
    message: "협력자 삭제에 실패했습니다",
    description: "Error message when removing collaborator fails",
  },
  "collaboration.leftLedgerSuccess": {
    message: "저장소에서 성공적으로 나갔습니다",
    description: "Success message when user exits the repository",
  },
  "collaboration.failedToLeaveLedger": {
    message: "저장소 나가기에 실패했습니다",
    description: "Error message when exiting repository fails",
  },
  "collaboration.leaveLedger": {
    message: "원장 나가기",
    description: "Dialog title for leaving a shared ledger",
  },
  "collaboration.leaveLedgerConfirmation": {
    message:
      "이 원장에서 나가시겠습니까? 접근 권한을 잃게 되며, 다시 접근하려면 다시 초대받아야 합니다.",
    description: "Confirmation message for leaving a shared ledger",
  },
  "collaboration.leaveLedgerNamed": {
    message: "원장 나가기 ({ledger})",
    description: "Accessible name for the button to leave a specific ledger",
  },
  "collaboration.confirmLeave": {
    message: "원장 나가기",
    description: "Button text to confirm leaving the ledger",
  },
  "collaboration.joined": {
    message: "가입일",
    description: "Table column header for join date",
  },
  "collaboration.noCollaborators": {
    message: "협력자 없음",
    description: "Empty state title when no collaborators exist",
  },
  "collaboration.noCollaboratorsDescription": {
    message: "이 장부에는 아직 협력자가 없습니다.",
    description: "Empty state description for collaborators",
  },
  "collaboration.removeCollaborator": {
    message: "협력자 삭제",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmation": {
    message:
      "이 장부에서 ‘{name}’ 님을 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.",
    description:
      "Confirmation question with the collaborator's name and a warning that removal is permanent",
  },
  "collaboration.user": {
    message: "사용자",
    description: "Table column header for user",
  },
};

export default koCollaboratorsSection;
