const skUploadFiles: Record<string, { message: string; description: string }> =
  {
    "ledgerEditor.addFilesViaUpload": {
      message: "Pridať súbory cez nahratie",
      description: "Placeholder for commit message when uploading files",
    },
    "ledgerEditor.chooseYourFiles": {
      message: "Vybrať súbory",
      description: "Button label to choose files for upload",
    },
    "ledgerEditor.commitMessage": {
      message: "Komentár k nahraniu (voliteľné)",
      description: "Label for upload comment field when uploading files",
    },
    "ledgerEditor.dragFilesHere": {
      message: "Presuňte súbory sem, aby ste ich pridali do tohto priečinka",
      description: "Instruction text in drag and drop upload area",
    },
    "ledgerEditor.uploadFolderSkipped": {
      message:
        "„{name}“ je priečinok. Otvorte ho a presuňte sem súbory, ktoré obsahuje.",
      description:
        "Shows that a dropped folder was skipped and asks the reader to drop individual files from it",
    },
    "ledgerEditor.exceedsFileSizeLimit": {
      message: "Prekračuje limit 1MB",
      description: "Warning message when file size exceeds the maximum limit",
    },
    "ledgerEditor.removeOversizedFiles": {
      message: "Ak chcete nahrať súbory, odstráňte tie väčšie ako 1 MB",
      description:
        "Explains why upload is disabled while oversized files are selected",
    },
    "ledgerEditor.fileAlreadyExists": {
      message: "V tomto priečinku už existuje",
      description:
        "Shown on a staged upload whose name already exists in the target folder",
    },
    "ledgerEditor.removeExistingFiles": {
      message:
        "Ak chcete nahrávať, odstráňte súbory, ktoré v tomto priečinku už existujú",
      description:
        "Explains why upload is disabled while staged files already exist in the folder",
    },
    "ledgerEditor.uploadStoppedAt": {
      message: "{fileName} sa nenahral: {reason}",
      description:
        "Upload error naming the file that failed; {reason} is the localized cause",
    },
    "ledgerEditor.uploadFileUnreadable": {
      message:
        "Súbor sa nepodarilo prečítať. Vyberte ho znova alebo ho odstráňte zo zoznamu.",
      description:
        "Reason in the upload error when the browser can no longer read a selected local file",
    },
    "ledgerEditor.uploadedBeforeFailure": {
      message: "Nahrané a odstránené zo zoznamu: {files}",
      description:
        "After a failed upload, lists the files that were uploaded and removed from the staged list",
    },
    "ledgerEditor.maximumFileSize": {
      message: "Maximálna veľkosť súboru: 1 MB",
      description: "Maximum file size limit text in upload area",
    },
    "ledgerEditor.or": {
      message: "alebo",
      description:
        "Conjunction word between drag and drop and file picker options",
    },
    "ledgerEditor.removeSelectedFile": {
      message: "Odstrániť {fileName}",
      description:
        "Aria label for removing a staged upload file; {fileName} is the file name",
    },
    "ledgerEditor.selectedFiles": {
      message: "Vybrané súbory ({count})",
      description:
        "Label for selected files list (contains {count} placeholder)",
    },
    "ledgerEditor.uploading": {
      message: "Nahrávam...",
      description: "Message shown during file upload",
    },
  };

export default skUploadFiles;
