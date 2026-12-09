import bgDirectoryBrowse from "../directory-browse/locales/bg";
import bgFileEditor from "../file-editor/locales/bg";
import bgCreateFile from "../create-file/locales/bg";
import bgUploadFiles from "../upload-files/locales/bg";

const bgLedgerEditor: Record<string, { message: string; description: string }> =
  {
    "ledgerEditor.fileContentsLabel": {
      message: "Съдържание на {path}",
      description:
        "Accessible name of the contents editor with the ledger-relative file path",
    },
    "ledgerEditor.createFile": {
      message: "Създаване на файл",
      description: "Button label to create file",
    },
    "ledgerEditor.branchNotFound": {
      message:
        "Клонът „{branch}“ не е наличен тук. Файловете се показват от {main}.",
      description:
        "404 for a Files URL naming a branch other than the supported one (contains {branch} and {main})",
    },
    "ledgerEditor.browseMainFiles": {
      message: "Разгледайте файловете в {main}",
      description:
        "Link to the Files root on the supported branch (contains {main})",
    },
    "ledgerEditor.files": {
      message: "Файлове",
      description: "Ledger files management",
    },
    "ledgerEditor.uploadFiles": {
      message: "Качване на файлове",
      description: "Tooltip for upload files button",
    },
    "ledgerEditor.portableFileName": {
      message:
        'Избягвайте < > : " | ? *, имена като {con} или {nul}, част, завършваща с точка или интервал, и части над 255 байта',
      description:
        "A new file name the server refuses because a Windows checkout cannot store it (w23-routine/054)",
    },
    "ledgerEditor.backslashFilePath": {
      message:
        "Заменете обратните наклонени черти (\\) между папките с наклонени черти (/).",
      description:
        "Validation error for a backslash in a new file or upload path",
    },
    "ledgerEditor.removeUnsafePathFiles": {
      message:
        "Премахнете файловете с невалидни пътища, за да качите останалите",
      description:
        "Explains why Upload Files is disabled while staged files have invalid paths",
    },
    "ledgerEditor.fileIsNotFolder": {
      message: "{name} е файл, затова не може да съдържа други файлове",
      description:
        "A new path whose folder part is an existing file; {name} is that file",
    },
    "ledgerEditor.removeNonPortableFiles": {
      message:
        "Премахнете файловете с имена, които Windows не може да съхрани, за да качите",
      description:
        "Explains why Upload Files is disabled while a staged file has a name Windows cannot store",
    },
    "ledgerEditor.fileExistsAs": {
      message: "Вече съществува в тази папка като {name}",
      description:
        "A new file or upload whose name differs from an existing one only by letter case, Unicode form or an invisible character; {name} is the existing spelling",
    },
    "ledgerEditor.fileErrorCount": {
      message: "{count} грешки",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors)",
    },
    "ledgerEditor.fileErrorCount_one": {
      message: "{count} грешка",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors), plural form for count category one",
    },
    "ledgerEditor.fileErrorCount_other": {
      message: "{count} грешки",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors), plural form for count category other",
    },
    "ledgerEditor.newTransaction": {
      message: "Нова транзакция",
      description:
        "Button, menu item and suggestion that start a transaction in a Beancount file, dated today",
    },
    "ledgerEditor.unsavedChangesInFiles_one": {
      message:
        "{count} файл има незапазени промени. Ако излезете сега, те ще бъдат загубени.",
      description:
        "Unsaved-changes dialog text above the list of files with unsaved edits; {count} is how many. Shown with Stay and Leave without saving, plural form for count category one",
    },
    "ledgerEditor.unsavedChangesInFiles_other": {
      message:
        "{count} файла имат незапазени промени. Ако излезете сега, те ще бъдат загубени.",
      description:
        "Unsaved-changes dialog text above the list of files with unsaved edits; {count} is how many. Shown with Stay and Leave without saving, plural form for count category other",
    },
  };

export default {
  ...bgDirectoryBrowse,
  ...bgFileEditor,
  ...bgCreateFile,
  ...bgUploadFiles,
  ...bgLedgerEditor,
  "ledgerEditor.addFileInclude": {
    message: "Добавяне към {main}, за да се броят записите му",
    description: "Label for including a new file from the entry point",
  },
  "ledgerEditor.fileNotLoaded": {
    message:
      "{path} не е включен в нито един зареден файл. Записите му не се броят и не са проверени.",
    description: "Warning after saving a ledger file outside the loaded files",
  },
  "ledgerEditor.addIncludeFailed": {
    message:
      "{path} е създаден, но не можа да бъде добавен към {main}. Записите няма да се броят, докато файлът не бъде включен.",
    description:
      "Warning after creating a file when the separate entry point update fails",
  },
  "ledgerEditor.gitClone": {
    message: "Клониране с Git",
    description: "Button for opening Git clone options",
  },
  "ledgerEditor.failedToLoadDirectory": {
    message: "Неуспешно зареждане на съдържанието на директорията",
    description: "Error shown when a ledger directory cannot load",
  },
  "ledgerEditor.fileContentEmpty": {
    message: "Съдържанието на файла е празно",
    description: "Empty state for a file without content",
  },
  "ledgerEditor.unableToDisplayImage": {
    message: "Не може да се покаже съдържанието на изображението",
    description: "Error shown when image content cannot be displayed",
  },
  "ledgerEditor.unsupportedPreviewWithType": {
    message: "Този тип файл ({type}) не се поддържа за визуализация",
    description: "Unsupported preview message including the file type",
  },
  "ledgerEditor.unsupportedPreview": {
    message: "Този тип файл не се поддържа за преглед",
    description: "Unsupported preview message without a file type",
  },
  "ledgerEditor.notUtf8Text": {
    message:
      "Този файл не е текст в UTF-8, затова не може да се покаже или редактира тук, без да се променят байтовете му. Изтеглете го, за да го отворите в друга програма.",
    description:
      "Shown instead of the editor for a text file whose bytes are not valid UTF-8",
  },
  "ledgerEditor.createFileCommit": {
    message: "Създаване на файл {path}",
    description: "Generated commit message for creating a file",
  },
  "ledgerEditor.updateFileCommit": {
    message: "Актуализиране на файл {path}",
    description: "Generated commit message for updating a file",
  },
  "ledgerEditor.deleteFileCommit": {
    message: "Изтриване на файл {path}",
    description: "Generated commit message for deleting a file",
  },
  "ledgerEditor.folderNamesChecking": {
    message: "Проверка на имената, които вече са в тази папка…",
    description:
      "Shown while a create or upload form waits for the target folder's existing names before allowing the write",
  },
  "ledgerEditor.folderNamesFailed": {
    message:
      "Имената, които вече са в тази папка, не можаха да бъдат проверени.",
    description:
      "Shown with Try Again when reading the target folder's existing names failed, so a name clash cannot be ruled out",
  },
};
