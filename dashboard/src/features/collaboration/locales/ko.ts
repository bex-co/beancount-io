import type { TranslationEntry } from "@/i18n";

const koCollaboration: Record<string, TranslationEntry> = {
  "collaboration.admin": {
    message: "관리자",
    description: "Badge text for admin user",
  },
  "collaboration.permission": {
    message: "권한",
    description: "Label for permission selector",
  },
  "collaboration.read": {
    message: "읽기",
    description: "Read permission level",
  },
  "collaboration.write": {
    message: "쓰기",
    description: "Write permission level",
  },
  "collaboration.existingAccess": {
    message: "기존 협력자 · {permission} 권한",
    description:
      "Current access of a collaborator in invite results and selections",
  },
  "collaboration.accessAlreadyMatches": {
    message: "이미 선택한 권한이 있습니다",
    description:
      "Preview for a selected collaborator whose access matches the choice",
  },
  "collaboration.accessNeedsVerification": {
    message: "현재 권한을 확인해야 합니다",
    description:
      "Explains why a collaborator with unknown access cannot be updated from the invite dialog",
  },
  "collaboration.accessWillChange": {
    message: "권한이 ‘{current}’에서 ‘{requested}’로 변경됩니다",
    description:
      "Preview of a collaborator's current and requested permissions before saving",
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
  "collaboration.errorLoadingCollaborators": {
    message: "협력자 로딩 오류",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.ownerPlanLimitReached": {
    message:
      "이 원장 소유자의 플랜에서는 더 이상 협력자를 추가할 수 없습니다. 소유자만 업그레이드하여 더 추가할 수 있습니다.",
    description:
      "Shown when adding a collaborator to someone else's ledger hits the owner's plan limit; only the owner can upgrade.",
  },
  "collaboration.failedToAddCollaborator": {
    message: "협력자 추가에 실패했습니다",
    description: "Error message when adding collaborator fails",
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
  "collaboration.inviteCollaborator": {
    message: "협력자 초대",
    description: "Button text to invite single collaborator",
  },
  "collaboration.inviteCollaborators": {
    message: "협력자 초대",
    description: "Dialog title for inviting collaborators",
  },
  "collaboration.inviteCollaboratorsDescription": {
    message: "이 장부의 협력자로 초대할 사용자를 검색하고 선택하세요.",
    description: "Dialog description for inviting collaborators",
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
  "collaboration.noEmail": {
    message: "이메일 없음",
    description: "Label when user has no email",
  },
  "collaboration.noUsersFound": {
    message:
      "정확히 일치하는 사용자가 없습니다. 사용자 이름이나 이메일 주소를 확인하세요.",
    description: "Message when the exact user search returns no results",
  },
  "collaboration.removeSelectedUser": {
    message: "{username} 삭제",
    description:
      "Accessible name for removing a user from the invite selection",
  },
  "collaboration.removeCollaborator": {
    message: "협력자 삭제",
    description: "Dialog title and button text for removing collaborator",
  },
  "collaboration.removeCollaboratorConfirmationPrefix": {
    message: "정말 삭제하시겠습니까",
    description: "Prefix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorConfirmationSuffix": {
    message: "을(를) 이 장부에서? 이 작업은 되돌릴 수 없습니다.",
    description: "Suffix for remove collaborator confirmation",
  },
  "collaboration.removeCollaboratorNamed": {
    message: "원장에서 {name} 제거",
    description:
      "Accessible name for the action to remove a specific collaborator",
  },
  "collaboration.searchMatchFound": {
    message: "일치하는 사용자를 찾았습니다.",
    description: "Live announcement when the exact user search finds a match",
  },
  "collaboration.searchUsers": {
    message: "사용자 검색",
    description: "Label for user search input",
  },
  "collaboration.searching": {
    message: "검색 중...",
    description: "Loading message while searching users",
  },
  "collaboration.selectedUsers": {
    message: "선택한 사용자",
    description: "Label for selected users list",
  },
  "collaboration.typeAtLeast2Characters": {
    message: "검색하려면 2자 이상 입력하세요",
    description: "Message prompting user to enter more characters",
  },
  "collaboration.typeToSearchUsers": {
    message: "전체 사용자 이름 또는 이메일 주소를 입력하세요.",
    description: "Help text for the exact user search field",
  },
  "collaboration.unknownUser": {
    message: "알 수 없는 사용자",
    description: "Label for unknown user",
  },
  "collaboration.user": {
    message: "사용자",
    description: "Table column header for user",
  },
  "collaboration.userAlreadyIncluded": {
    message: "이 사용자는 이미 이 초대에 포함되어 있습니다.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default koCollaboration;
