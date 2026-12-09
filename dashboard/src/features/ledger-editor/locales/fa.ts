import faDirectoryBrowse from "../directory-browse/locales/fa";
import faFileEditor from "../file-editor/locales/fa";
import faCreateFile from "../create-file/locales/fa";
import faUploadFiles from "../upload-files/locales/fa";

const faLedgerEditor: Record<string, { message: string; description: string }> =
  {
    "ledgerEditor.fileContentsLabel": {
      message: "محتوای {path}",
      description:
        "Accessible name of the contents editor with the ledger-relative file path",
    },
    "ledgerEditor.createFile": {
      message: "ایجاد فایل",
      description: "Button label to create file",
    },
    "ledgerEditor.branchNotFound": {
      message:
        "شاخهٔ «{branch}» اینجا در دسترس نیست. فایل‌ها از {main} نمایش داده می‌شوند.",
      description:
        "404 for a Files URL naming a branch other than the supported one (contains {branch} and {main})",
    },
    "ledgerEditor.browseMainFiles": {
      message: "مرور فایل‌ها در {main}",
      description:
        "Link to the Files root on the supported branch (contains {main})",
    },
    "ledgerEditor.files": {
      message: "فایل‌ها",
      description: "Ledger files management",
    },
    "ledgerEditor.uploadFiles": {
      message: "بارگذاری فایل‌ها",
      description: "Tooltip for upload files button",
    },
    "ledgerEditor.portableFileName": {
      message:
        'از < > : " | ? *، نام‌هایی مانند {con} یا {nul}، بخشی که به نقطه یا فاصله ختم شود و بخش‌های بیش از ۲۵۵ بایت پرهیز کنید',
      description:
        "A new file name the server refuses because a Windows checkout cannot store it (w23-routine/054)",
    },
    "ledgerEditor.backslashFilePath": {
      message:
        "برای جدا کردن پوشه‌ها، ممیزهای وارونه (\\) را با ممیز (/) جایگزین کنید.",
      description:
        "Validation error for a backslash in a new file or upload path",
    },
    "ledgerEditor.removeUnsafePathFiles": {
      message: "برای بارگذاری، فایل‌هایی را که مسیر نامعتبر دارند حذف کنید",
      description:
        "Explains why Upload Files is disabled while staged files have invalid paths",
    },
    "ledgerEditor.fileIsNotFolder": {
      message:
        "{name} یک فایل است و نمی‌تواند فایل‌های دیگری را در خود نگه دارد",
      description:
        "A new path whose folder part is an existing file; {name} is that file",
    },
    "ledgerEditor.removeNonPortableFiles": {
      message:
        "برای بارگذاری، فایل‌هایی را که ویندوز نمی‌تواند نامشان را ذخیره کند حذف کنید",
      description:
        "Explains why Upload Files is disabled while a staged file has a name Windows cannot store",
    },
    "ledgerEditor.fileExistsAs": {
      message: "از قبل در این پوشه با نام {name} وجود دارد",
      description:
        "A new file or upload whose name differs from an existing one only by letter case, Unicode form or an invisible character; {name} is the existing spelling",
    },
    "ledgerEditor.fileErrorCount": {
      message: "{count} خطا",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors)",
    },
    "ledgerEditor.fileErrorCount_one": {
      message: "{count} خطا",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors), plural form for count category one",
    },
    "ledgerEditor.fileErrorCount_other": {
      message: "{count} خطا",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors), plural form for count category other",
    },
    "ledgerEditor.newTransaction": {
      message: "تراکنش جدید",
      description:
        "Button, menu item and suggestion that start a transaction in a Beancount file, dated today",
    },
    "ledgerEditor.unsavedChangesInFiles_one": {
      message:
        "{count} فایل تغییرات ذخیره‌نشده دارد. اگر اکنون خارج شوید، از دست خواهند رفت.",
      description:
        "Unsaved-changes dialog text above the list of files with unsaved edits; {count} is how many. Shown with Stay and Leave without saving, plural form for count category one",
    },
    "ledgerEditor.unsavedChangesInFiles_other": {
      message:
        "{count} فایل تغییرات ذخیره‌نشده دارند. اگر اکنون خارج شوید، از دست خواهند رفت.",
      description:
        "Unsaved-changes dialog text above the list of files with unsaved edits; {count} is how many. Shown with Stay and Leave without saving, plural form for count category other",
    },
  };

export default {
  ...faDirectoryBrowse,
  ...faFileEditor,
  ...faCreateFile,
  ...faUploadFiles,
  ...faLedgerEditor,
  "ledgerEditor.addFileInclude": {
    message: "افزودن به {main} تا ثبت‌های آن محاسبه شوند",
    description: "Label for including a new file from the entry point",
  },
  "ledgerEditor.fileNotLoaded": {
    message:
      "هیچ فایل بارگذاری‌شده‌ای {path} را در بر نمی‌گیرد. ثبت‌های آن محاسبه و بررسی نشده‌اند.",
    description: "Warning after saving a ledger file outside the loaded files",
  },
  "ledgerEditor.addIncludeFailed": {
    message:
      "{path} ایجاد شد، اما افزودن آن به {main} ممکن نبود. ثبت‌هایش تا زمانی که فایل گنجانده شود محاسبه نخواهند شد.",
    description:
      "Warning after creating a file when the separate entry point update fails",
  },
  "ledgerEditor.gitClone": {
    message: "کلون با Git",
    description: "Button for opening Git clone options",
  },
  "ledgerEditor.failedToLoadDirectory": {
    message: "محتویات دایرکتوری بارگیری نشد",
    description: "Error shown when a ledger directory cannot load",
  },
  "ledgerEditor.fileContentEmpty": {
    message: "محتوای فایل خالی است",
    description: "Empty state for a file without content",
  },
  "ledgerEditor.unableToDisplayImage": {
    message: "امکان نمایش محتوای تصویر وجود ندارد",
    description: "Error shown when image content cannot be displayed",
  },
  "ledgerEditor.unsupportedPreviewWithType": {
    message: "این نوع فایل ({type}) برای پیش نمایش پشتیبانی نمی شود",
    description: "Unsupported preview message including the file type",
  },
  "ledgerEditor.unsupportedPreview": {
    message: "این نوع فایل برای پیش نمایش پشتیبانی نمی شود",
    description: "Unsupported preview message without a file type",
  },
  "ledgerEditor.notUtf8Text": {
    message:
      "این فایل متن UTF-8 نیست، بنابراین نمی‌توان آن را بدون تغییر بایت‌هایش اینجا نمایش داد یا ویرایش کرد. آن را بارگیری کنید تا در برنامهٔ دیگری باز شود.",
    description:
      "Shown instead of the editor for a text file whose bytes are not valid UTF-8",
  },
  "ledgerEditor.createFileCommit": {
    message: "ایجاد فایل {path}",
    description: "Generated commit message for creating a file",
  },
  "ledgerEditor.updateFileCommit": {
    message: "به روز رسانی فایل {path}",
    description: "Generated commit message for updating a file",
  },
  "ledgerEditor.deleteFileCommit": {
    message: "حذف فایل {path}",
    description: "Generated commit message for deleting a file",
  },
  "ledgerEditor.folderNamesChecking": {
    message: "در حال بررسی نام‌هایی که از قبل در این پوشه هستند…",
    description:
      "Shown while a create or upload form waits for the target folder's existing names before allowing the write",
  },
  "ledgerEditor.folderNamesFailed": {
    message: "بررسی نام‌هایی که از قبل در این پوشه هستند ممکن نشد.",
    description:
      "Shown with Try Again when reading the target folder's existing names failed, so a name clash cannot be ruled out",
  },
};
