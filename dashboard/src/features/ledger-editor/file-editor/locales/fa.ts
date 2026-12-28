const faFileEditor: Record<string, { message: string; description: string }> = {
  "ledgerEditor.rootFileCannotBeDeleted": {
    message: "{filename} فایل ریشهٔ دفتر است و نمی‌توان آن را حذف کرد",
    description:
      "Why Delete is unavailable for the ledger's root file, which the server refuses to delete; {filename} is main.bean",
  },
  "ledgerEditor.fileDownloadFailed": {
    message:
      "آماده‌سازی {filename} برای دانلود ممکن نشد. لطفاً دوباره تلاش کنید.",
    description:
      "Error toast when the browser could not generate a file's local download; the file is unchanged and Download can be tried again. {filename} is the file's name",
  },
  "ledgerEditor.alignAmounts": {
    message: "تراز کردن مبالغ",
    description: "Menu item to align amounts in editor",
  },
  "ledgerEditor.deleteFileConfirmation": {
    message:
      'آیا مطمئن هستید که می‌خواهید "{filename}" را حذف کنید؟ این عملیات قابل بازگشت نیست.',
    description:
      "Confirmation message for file deletion (contains {filename} placeholder)",
  },
  "ledgerEditor.deleteFileTitle": {
    message: "حذف فایل",
    description: "Dialog title for file deletion",
  },
  "ledgerEditor.deleteFileIncluded": {
    message:
      "فایل «{filename}» در {includers} درج شده است. درج حذف شود و فایل پاک شود؟ این کار قابل بازگشت نیست.",
    description:
      "Confirmation shown when a file other ledger files still include is deleted; {filename} is the file, {includers} the files that include it",
  },
  "ledgerEditor.deleteFileRemoveInclude": {
    message: "حذف درج و پاک کردن",
    description:
      "Button that deletes a file and also removes the include lines that point at it",
  },
  "ledgerEditor.failedToLoadFileContent": {
    message: "بارگذاری محتوای فایل ناموفق بود",
    description: "Error message when file content fails to load",
  },
  "ledgerEditor.fileNotFound": {
    message: "پرونده یافت نشد: {path}",
    description: "پیام وقتی مسیر پرونده دفتر وجود ندارد (شامل {path})",
  },
  "ledgerEditor.browseParentDirectory": {
    message: "مرور پوشه والد",
    description: "دکمه باز کردن پوشه Files والد پس از پروندهٔ گم‌شده",
  },
  "ledgerEditor.fileDeletedSuccess": {
    message: "فایل با موفقیت حذف شد",
    description: "Success message when file is deleted",
  },
  "ledgerEditor.fileSavedSuccess": {
    message: "فایل با موفقیت ذخیره شد",
    description: "Success message when file is saved",
  },
  "ledgerEditor.saveConflict": {
    message:
      "این فایل از زمانی که آن را باز کردید تغییر کرده است، بنابراین ویرایش شما ذخیره نشد. ویرایش خود را کپی کنید، سپس جدیدترین نسخه را بارگیری کنید و آن را در آنجا اعمال کنید.",
    description:
      "Inline notice when a file save was refused because another write changed the file since it was opened",
  },
  "ledgerEditor.fileDeletedElsewhere": {
    message:
      "این فایل از زمانی که آن را باز کردید حذف یا جابه‌جا شده است، بنابراین ویرایش شما ذخیره نشد. ویرایش خود را کپی کنید یا آن را به‌عنوان فایل جدید در همین مسیر ذخیره کنید.",
    description:
      "Inline notice in the file editor when the open file was deleted or moved elsewhere (another tab, a collaborator or an agent) while it had an unsaved edit; Copy my edit and Save as new file follow",
  },
  "ledgerEditor.saveAsNewFile": {
    message: "ذخیره به‌عنوان فایل جدید",
    description:
      "Creates the deleted file again at the same path with the unsaved edit",
  },
  "ledgerEditor.copyMyEdit": {
    message: "کپی ویرایش من",
    description:
      "Copies the unsaved file edit to the clipboard, after a conflicting save or when the file is gone",
  },
  "ledgerEditor.loadLatest": {
    message: "بارگیری جدیدترین نسخه",
    description:
      "Opens a confirmation to replace the unsaved edit with the file's latest revision",
  },
  "ledgerEditor.loadLatestTitle": {
    message: "ویرایش شما با جدیدترین نسخه جایگزین شود؟",
    description:
      "Title of the confirmation before replacing the unsaved edit with the latest revision",
  },
  "ledgerEditor.loadLatestDescription": {
    message:
      "ویرایشگر فایل را به شکل فعلی آن نشان می‌دهد. ویرایش ذخیره‌نشده شما از بین می‌رود، مگر اینکه آن را کپی کرده باشید.",
    description:
      "Explains that loading the latest revision replaces the unsaved edit",
  },
  "ledgerEditor.loadLatestConfirm": {
    message: "جایگزینی ویرایش من",
    description: "Confirms replacing the unsaved edit with the latest revision",
  },
  "ledgerEditor.foldAll": {
    message: "جمع کردن همه",
    description: "Menu item to fold all sections in editor",
  },
  "ledgerEditor.leaveWithoutSaving": {
    message: "خروج بدون ذخیره",
    description: "Button to leave page without saving changes",
  },
  "ledgerEditor.loadingFileContent": {
    message: "در حال بارگذاری محتوای فایل...",
    description: "Loading message while fetching file content",
  },
  "ledgerEditor.stay": {
    message: "ماندن",
    description: "Button to stay on current page with unsaved changes",
  },
  "ledgerEditor.toggleComment": {
    message: "تبدیل به توضیح",
    description: "Menu item to toggle comment in editor",
  },
  "ledgerEditor.unfoldAll": {
    message: "باز کردن همه",
    description: "Menu item to unfold all sections in editor",
  },
  "ledgerEditor.unsavedChanges": {
    message: "تغییرات ذخیره نشده",
    description: "Dialog title for unsaved changes warning",
  },
  "ledgerEditor.unsavedChangesMessage": {
    message:
      "شما تغییراتی ذخیره نشده دارید. آیا مطمئن هستید که می‌خواهید خارج شوید؟ تغییرات شما از دست خواهد رفت.",
    description: "Warning message about losing unsaved changes",
  },
  "ledgerEditor.unsupportedFileFormat": {
    message: "فرمت فایل پشتیبانی نمی‌شود",
    description: "Message shown for files that cannot be displayed",
  },
  "ledgerEditor.unsavedChangesInFile": {
    message:
      "تغییرات شما در {filename} ذخیره نشده‌اند. اگر اکنون خارج شوید، از دست خواهند رفت.",
    description:
      "Unsaved-changes dialog text naming the open file; {filename} is its name. Shown with Stay and Leave without saving",
  },
  "ledgerEditor.saved": {
    message: "ذخیره شد",
    description:
      "State of the file editor's Save button when there is nothing left to save; also read out once a save lands",
  },
  "ledgerEditor.doneEditing": {
    message: "انجام شد",
    description:
      "Button on touch screens that stops editing a file and goes back to reading it",
  },
  "ledgerEditor.discardChanges": {
    message: "دور ریختن تغییرات",
    description:
      "Menu item and confirm button that drop a file's unsaved edits and put its saved text back",
  },
  "ledgerEditor.discardChangesTitle": {
    message: "تغییرات دور ریخته شوند؟",
    description:
      "Title of the question asked before a file's unsaved edits are dropped",
  },
  "ledgerEditor.discardChangesDescription": {
    message: "تغییرات شما در {filename} از آخرین ذخیره از دست خواهند رفت.",
    description:
      "Says which edits are lost; {filename} is the open file's name. Shown with Keep editing and Discard Changes",
  },
  "ledgerEditor.leaveEditorHint": {
    message: "برای خروج از ویرایشگر، Esc و سپس Tab را فشار دهید.",
    description:
      "Read by a screen reader with the file editor, where Tab indents: how the keyboard leaves it",
  },
  "ledgerEditor.tabLeavesEditor": {
    message: "اکنون Tab از ویرایشگر خارج می‌شود",
    description:
      "Shown after Escape in the file editor: the next Tab moves to the next control instead of indenting",
  },
  "ledgerEditor.fileNotSaved": {
    message: "{filename} ذخیره نشد: {reason}",
    description:
      "Shown beside Save when a file could not be saved, until the next try; {filename} is the file and {reason} a sentence saying why",
  },
  "ledgerEditor.fileOverEditLimit": {
    message:
      "این فایل به‌صورت فقط‌خواندنی باز می‌شود، چون از حد ۱٬۰۴۸٬۵۷۶ بایت برای ویرایش بزرگ‌تر است. ثبت‌های آن را در دفتر روزنامه ویرایش کنید یا آن را به فایل‌های کوچک‌تر تقسیم کنید و آن‌ها را در دفتر بگنجانید.",
    description:
      "Shown above a file too large for the editor's whole-file save. Journal entry edits still work. MiB is mebibyte.",
  },
  "ledgerEditor.fileCarriageReturn": {
    message:
      "این فایل درون یک خط نویسهٔ بازگشت به سر سطر دارد. ویرایشگر آن را به‌صورت شکست خط نشان می‌دهد و با ذخیره کردن، شکست خط جای آن را می‌گیرد.",
    description:
      "Warning above the file editor when a line of the file holds a lone carriage return character, for example in an imported narration. The entry editor says the same of an entry.",
  },
  "ledgerEditor.fileSaveUnconfirmed": {
    message:
      "ممکن است فایل {filename} ذخیره نشده باشد. پیش از ذخیرهٔ دوباره، فایل را بررسی کنید.",
    description:
      "Shown when the latest file could not be read to verify a save. {filename} is the file name.",
  },
  "ledgerEditor.lastCommitLink": {
    message: "باز کردن کامیت {sha} در تاریخچه نسخه‌ها",
    description:
      "Accessible name and tooltip of the short hash in a file's footer, a link to the commit that last changed the file in Version History; {sha} is the short commit hash",
  },
};

export default faFileEditor;
