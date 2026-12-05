const koCreateFile: Record<string, { message: string; description: string }> = {
  "ledgerEditor.nameYourFile": {
    message: "파일 이름 입력...",
    description: "Placeholder for file name input",
  },
  "ledgerEditor.invalidFilePath": {
    message: ". 또는 .. 세그먼트 없는 유효한 파일 경로를 입력하세요",
    description: "Validation error for unsafe create-file paths",
  },
  "ledgerEditor.emptyFilePathSegment": {
    message: "빈 폴더 이름(// 또는 끝의 /)을 제거하세요",
    description: "Validation error for empty folder names in create-file paths",
  },
  "ledgerEditor.gitFilePathNotAllowed": {
    message: ".git 안의 파일은 편집할 수 없습니다",
    description: "Validation error for reserved .git path segments",
  },
  "ledgerEditor.fileAlreadyExists": {
    message: "같은 이름의 파일이 이미 있습니다",
    description: "Validation error when create-file name collides",
  },
  "ledgerEditor.nameNewFileHint": {
    message:
      "파일 트리에 새 파일 이름을 입력한 뒤 Enter 키를 누르면 작성을 시작합니다.",
    description:
      "Shown in the editor pane while a new file is named in the Files tree, VS Code style; Enter there opens the draft",
  },
  "ledgerEditor.fileNotCreated": {
    message: "{filename}을(를) 만들지 못했습니다: {reason}",
    description:
      "Shown beside Create File when a new file could not be created, until the next try; {filename} is its name and {reason} a sentence saying why",
  },
  "ledgerEditor.creatingFile": {
    message: "만드는 중...",
    description: "The Create File button while the new file is being created",
  },
};

export default koCreateFile;
