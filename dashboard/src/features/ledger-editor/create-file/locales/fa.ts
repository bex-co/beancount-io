const faCreateFile: Record<string, { message: string; description: string }> = {
  "ledgerEditor.nameYourFile": {
    message: "نام فایل را وارد کنید...",
    description: "Placeholder for file name input",
  },
  "ledgerEditor.invalidFilePath": {
    message: "یک مسیر فایل معتبر بدون بخش\u200cهای . یا .. وارد کنید",
    description: "Validation error for unsafe create-file paths",
  },
  "ledgerEditor.emptyFilePathSegment": {
    message: "نام خالی پوشه را حذف کنید (// یا / در انتها)",
    description: "Validation error for empty folder names in create-file paths",
  },
  "ledgerEditor.gitFilePathNotAllowed": {
    message: "فایل‌های داخل \u200E.git قابل ویرایش نیستند",
    description: "Validation error for reserved .git path segments",
  },
  "ledgerEditor.fileAlreadyExists": {
    message: "فایلی با این نام از قبل وجود دارد",
    description: "Validation error when create-file name collides",
  },
  "ledgerEditor.nameNewFileHint": {
    message:
      "نام فایل جدید را در درخت فایل‌ها بنویسید و برای شروع نوشتن Enter را بزنید.",
    description:
      "Shown in the editor pane while a new file is named in the Files tree, VS Code style; Enter there opens the draft",
  },
  "ledgerEditor.fileNotCreated": {
    message: "{filename} ایجاد نشد: {reason}",
    description:
      "Shown beside Create File when a new file could not be created, until the next try; {filename} is its name and {reason} a sentence saying why",
  },
  "ledgerEditor.creatingFile": {
    message: "در حال ایجاد...",
    description: "The Create File button while the new file is being created",
  },
};

export default faCreateFile;
