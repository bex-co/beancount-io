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
  "collaboration.errorLoadingCollaborators": {
    message: "협력자 로딩 오류",
    description: "Error title when collaborators fail to load",
  },
  "collaboration.failedToAddCollaborator": {
    message: "협력자 추가에 실패했습니다",
    description: "Error message when adding collaborator fails",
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
  "collaboration.userAlreadyIncluded": {
    message: "이 사용자는 이미 이 초대에 포함되어 있습니다.",
    description:
      "Message when the exact match is already part of the invitation",
  },
};

export default koCollaboration;
