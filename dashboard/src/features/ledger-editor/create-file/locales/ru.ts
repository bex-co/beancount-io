const ruCreateFile: Record<string, { message: string; description: string }> = {
  "ledgerEditor.nameYourFile": {
    message: "Имя вашего файла...",
    description: "Placeholder for file name input",
  },
  "ledgerEditor.invalidFilePath": {
    message: "Введите допустимый путь без сегментов . или ..",
    description: "Validation error for unsafe create-file paths",
  },
  "ledgerEditor.emptyFilePathSegment": {
    message: "Удалите пустое имя папки (// или / в конце)",
    description: "Validation error for empty folder names in create-file paths",
  },
  "ledgerEditor.gitFilePathNotAllowed": {
    message: "Файлы внутри .git нельзя редактировать",
    description: "Validation error for reserved .git path segments",
  },
  "ledgerEditor.fileAlreadyExists": {
    message: "Файл с таким именем уже существует",
    description: "Validation error when create-file name collides",
  },
  "ledgerEditor.nameNewFileHint": {
    message:
      "Введите имя нового файла в дереве файлов и нажмите Enter, чтобы начать писать.",
    description:
      "Shown in the editor pane while a new file is named in the Files tree, VS Code style; Enter there opens the draft",
  },
  "ledgerEditor.fileNotCreated": {
    message: "{filename} не создан: {reason}",
    description:
      "Shown beside Create File when a new file could not be created, until the next try; {filename} is its name and {reason} a sentence saying why",
  },
  "ledgerEditor.creatingFile": {
    message: "Создание...",
    description: "The Create File button while the new file is being created",
  },
};

export default ruCreateFile;
