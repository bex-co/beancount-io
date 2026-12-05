const jaCreateFile: Record<string, { message: string; description: string }> = {
  "ledgerEditor.nameYourFile": {
    message: "ファイル名を入力...",
    description: "Placeholder for file name input",
  },
  "ledgerEditor.invalidFilePath": {
    message: ". や .. を含まない有効なファイルパスを入力してください",
    description: "Validation error for unsafe create-file paths",
  },
  "ledgerEditor.emptyFilePathSegment": {
    message: "空のフォルダー名（// または末尾の /）を削除してください",
    description: "Validation error for empty folder names in create-file paths",
  },
  "ledgerEditor.gitFilePathNotAllowed": {
    message: ".git 内のファイルは編集できません",
    description: "Validation error for reserved .git path segments",
  },
  "ledgerEditor.fileAlreadyExists": {
    message: "同じ名前のファイルが既に存在します",
    description: "Validation error when create-file name collides",
  },
  "ledgerEditor.nameNewFileHint": {
    message:
      "ファイルツリーに新しいファイルの名前を入力し、Enter キーを押すと書き始められます。",
    description:
      "Shown in the editor pane while a new file is named in the Files tree, VS Code style; Enter there opens the draft",
  },
  "ledgerEditor.fileNotCreated": {
    message: "{filename} は作成されませんでした：{reason}",
    description:
      "Shown beside Create File when a new file could not be created, until the next try; {filename} is its name and {reason} a sentence saying why",
  },
  "ledgerEditor.creatingFile": {
    message: "作成中...",
    description: "The Create File button while the new file is being created",
  },
};

export default jaCreateFile;
