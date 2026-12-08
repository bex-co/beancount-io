const bgUploadFiles: Record<string, { message: string; description: string }> =
  {
    "ledgerEditor.addFilesViaUpload": {
      message: "Добавяне на файлове чрез качване",
      description: "Placeholder for commit message when uploading files",
    },
    "ledgerEditor.chooseYourFiles": {
      message: "Изберете файлове",
      description: "Button label to choose files for upload",
    },
    "ledgerEditor.commitMessage": {
      message: "Коментар за качване (по избор)",
      description: "Label for upload comment field when uploading files",
    },
    "ledgerEditor.dragFilesHere": {
      message: "Плъзнете файлове тук, за да ги добавите към тази папка",
      description: "Instruction text in drag and drop upload area",
    },
    "ledgerEditor.uploadFolderSkipped": {
      message: "„{name}“ е папка. Отворете я и плъзнете файловете от нея тук.",
      description:
        "Shows that a dropped folder was skipped and asks the reader to drop individual files from it",
    },
    "ledgerEditor.exceedsFileSizeLimit": {
      message: "Надхвърля лимита от 1MB",
      description: "Warning message when file size exceeds the maximum limit",
    },
    "ledgerEditor.removeOversizedFiles": {
      message: "Премахнете файловете над 1 MB, за да качите",
      description:
        "Explains why upload is disabled while oversized files are selected",
    },
    "ledgerEditor.fileAlreadyExists": {
      message: "Вече съществува в тази папка",
      description:
        "Shown on a staged upload whose name already exists in the target folder",
    },
    "ledgerEditor.removeExistingFiles": {
      message:
        "Премахнете файловете, които вече съществуват в тази папка, за да качите",
      description:
        "Explains why upload is disabled while staged files already exist in the folder",
    },
    "ledgerEditor.uploadStoppedAt": {
      message: "{fileName} не беше качен: {reason}",
      description:
        "Upload error naming the file that failed; {reason} is the localized cause",
    },
    "ledgerEditor.uploadFileUnreadable": {
      message:
        "Файлът не може да бъде прочетен. Изберете го отново или го премахнете от списъка.",
      description:
        "Reason in the upload error when the browser can no longer read a selected local file",
    },
    "ledgerEditor.uploadedBeforeFailure": {
      message: "Качени и премахнати от списъка: {files}",
      description:
        "After a failed upload, lists the files that were uploaded and removed from the staged list",
    },
    "ledgerEditor.maximumFileSize": {
      message: "Максимален размер на файл: 1 MB",
      description: "Maximum file size limit text in upload area",
    },
    "ledgerEditor.or": {
      message: "или",
      description:
        "Conjunction word between drag and drop and file picker options",
    },
    "ledgerEditor.removeSelectedFile": {
      message: "Премахване на {fileName}",
      description:
        "Aria label for removing a staged upload file; {fileName} is the file name",
    },
    "ledgerEditor.selectedFiles": {
      message: "Избрани файлове ({count})",
      description:
        "Label for selected files list (contains {count} placeholder)",
    },
    "ledgerEditor.uploading": {
      message: "Качване...",
      description: "Message shown during file upload",
    },
  };

export default bgUploadFiles;
