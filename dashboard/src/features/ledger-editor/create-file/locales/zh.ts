const zhCreateFile: Record<string, { message: string; description: string }> = {
  "ledgerEditor.nameYourFile": {
    message: "命名你的文件...",
    description: "Placeholder for file name input",
  },
  "ledgerEditor.invalidFilePath": {
    message: "请输入有效的文件路径，不能包含 . 或 .. 段",
    description: "Validation error for unsafe create-file paths",
  },
  "ledgerEditor.emptyFilePathSegment": {
    message: "请移除空文件夹名称（// 或末尾的 /）",
    description: "Validation error for empty folder names in create-file paths",
  },
  "ledgerEditor.gitFilePathNotAllowed": {
    message: "无法编辑 .git 中的文件",
    description: "Validation error for reserved .git path segments",
  },
  "ledgerEditor.fileAlreadyExists": {
    message: "已存在同名文件",
    description: "Validation error when create-file name collides",
  },
  "ledgerEditor.nameNewFileHint": {
    message: "在左侧文件树中输入新文件的名称，按回车开始编写。",
    description:
      "Shown in the editor pane while a new file is named in the Files tree, VS Code style; Enter there opens the draft",
  },
  "ledgerEditor.fileNotCreated": {
    message: "{filename} 未创建：{reason}",
    description:
      "Shown beside Create File when a new file could not be created, until the next try; {filename} is its name and {reason} a sentence saying why",
  },
  "ledgerEditor.creatingFile": {
    message: "正在创建...",
    description: "The Create File button while the new file is being created",
  },
};

export default zhCreateFile;
