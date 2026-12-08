const faUploadFiles: Record<string, { message: string; description: string }> =
  {
    "ledgerEditor.addFilesViaUpload": {
      message: "افزودن فایل‌ها از طریق بارگذاری",
      description: "Placeholder for commit message when uploading files",
    },
    "ledgerEditor.chooseYourFiles": {
      message: "انتخاب فایل‌ها",
      description: "Button label to choose files for upload",
    },
    "ledgerEditor.commitMessage": {
      message: "نظر بارگذاری (اختیاری)",
      description: "Label for upload comment field when uploading files",
    },
    "ledgerEditor.dragFilesHere": {
      message: "فایل‌ها را اینجا بکشید تا به این پوشه اضافه شوند",
      description: "Instruction text in drag and drop upload area",
    },
    "ledgerEditor.uploadFolderSkipped": {
      message:
        "«{name}» یک پوشه است. آن را باز کنید و فایل‌های داخلش را به اینجا بکشید.",
      description:
        "Shows that a dropped folder was skipped and asks the reader to drop individual files from it",
    },
    "ledgerEditor.exceedsFileSizeLimit": {
      message: "از حد 1MB تجاوز می‌کند",
      description: "Warning message when file size exceeds the maximum limit",
    },
    "ledgerEditor.removeOversizedFiles": {
      message: "برای بارگذاری، فایل‌های بزرگ‌تر از 1 MB را حذف کنید",
      description:
        "Explains why upload is disabled while oversized files are selected",
    },
    "ledgerEditor.fileAlreadyExists": {
      message: "از قبل در این پوشه وجود دارد",
      description:
        "Shown on a staged upload whose name already exists in the target folder",
    },
    "ledgerEditor.removeExistingFiles": {
      message:
        "برای بارگذاری، فایل‌هایی را که از قبل در این پوشه هستند حذف کنید",
      description:
        "Explains why upload is disabled while staged files already exist in the folder",
    },
    "ledgerEditor.uploadStoppedAt": {
      message: "{fileName} بارگذاری نشد: {reason}",
      description:
        "Upload error naming the file that failed; {reason} is the localized cause",
    },
    "ledgerEditor.uploadFileUnreadable": {
      message:
        "فایل قابل خواندن نبود. آن را دوباره انتخاب کنید یا از فهرست بردارید.",
      description:
        "Reason in the upload error when the browser can no longer read a selected local file",
    },
    "ledgerEditor.uploadedBeforeFailure": {
      message: "بارگذاری‌شده و حذف‌شده از فهرست: {files}",
      description:
        "After a failed upload, lists the files that were uploaded and removed from the staged list",
    },
    "ledgerEditor.maximumFileSize": {
      message: "حداکثر اندازه فایل: 1 MB",
      description: "Maximum file size limit text in upload area",
    },
    "ledgerEditor.or": {
      message: "یا",
      description:
        "Conjunction word between drag and drop and file picker options",
    },
    "ledgerEditor.removeSelectedFile": {
      message: "حذف {fileName}",
      description:
        "Aria label for removing a staged upload file; {fileName} is the file name",
    },
    "ledgerEditor.selectedFiles": {
      message: "فایل‌های انتخاب شده ({count})",
      description:
        "Label for selected files list (contains {count} placeholder)",
    },
    "ledgerEditor.uploading": {
      message: "در حال بارگذاری...",
      description: "Message shown during file upload",
    },
  };

export default faUploadFiles;
