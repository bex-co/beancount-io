const ruFileEditor: Record<string, { message: string; description: string }> = {
  "ledgerEditor.rootFileCannotBeDeleted": {
    message: "{filename} — корневой файл книги, его нельзя удалить",
    description:
      "Why Delete is unavailable for the ledger's root file, which the server refuses to delete; {filename} is main.bean",
  },
  "ledgerEditor.fileDownloadFailed": {
    message: "Не удалось подготовить {filename} к загрузке. Попробуйте снова.",
    description:
      "Error toast when the browser could not generate a file's local download; the file is unchanged and Download can be tried again. {filename} is the file's name",
  },
  "ledgerEditor.alignAmounts": {
    message: "Выровнять суммы",
    description: "Menu item to align amounts in editor",
  },
  "ledgerEditor.deleteFileConfirmation": {
    message:
      'Вы уверены, что хотите удалить "{filename}"? Это действие не может быть отменено.',
    description:
      "Confirmation message for file deletion (contains {filename} placeholder)",
  },
  "ledgerEditor.deleteFileTitle": {
    message: "Удалить файл",
    description: "Dialog title for file deletion",
  },
  "ledgerEditor.deleteFileIncluded": {
    message:
      "Файл «{filename}» подключается файлом {includers}. Убрать подключение и удалить файл? Это действие нельзя отменить.",
    description:
      "Confirmation shown when a file other ledger files still include is deleted; {filename} is the file, {includers} the files that include it",
  },
  "ledgerEditor.deleteFileRemoveInclude": {
    message: "Убрать подключение и удалить",
    description:
      "Button that deletes a file and also removes the include lines that point at it",
  },
  "ledgerEditor.failedToLoadFileContent": {
    message: "Не удалось загрузить содержимое файла",
    description: "Error message when file content fails to load",
  },
  "ledgerEditor.fileNotFound": {
    message: "Файл не найден: {path}",
    description:
      "Сообщение, когда путь к файлу книги не существует (содержит {path})",
  },
  "ledgerEditor.browseParentDirectory": {
    message: "Открыть родительский каталог",
    description:
      "Кнопка открытия родительского каталога Files после отсутствующего файла",
  },
  "ledgerEditor.fileDeletedSuccess": {
    message: "Файл успешно удалён",
    description: "Success message when file is deleted",
  },
  "ledgerEditor.fileSavedSuccess": {
    message: "Файл успешно сохранён",
    description: "Success message when file is saved",
  },
  "ledgerEditor.saveConflict": {
    message:
      "Файл изменился с тех пор, как вы его открыли, поэтому ваша правка не сохранена. Скопируйте правку, затем загрузите последнюю версию и внесите её туда.",
    description:
      "Inline notice when a file save was refused because another write changed the file since it was opened",
  },
  "ledgerEditor.fileDeletedElsewhere": {
    message:
      "Файл удалён или перемещён с тех пор, как вы его открыли, поэтому ваша правка не сохранена. Скопируйте правку или сохраните её как новый файл по этому пути.",
    description:
      "Inline notice in the file editor when the open file was deleted or moved elsewhere (another tab, a collaborator or an agent) while it had an unsaved edit; Copy my edit and Save as new file follow",
  },
  "ledgerEditor.saveAsNewFile": {
    message: "Сохранить как новый файл",
    description:
      "Creates the deleted file again at the same path with the unsaved edit",
  },
  "ledgerEditor.copyMyEdit": {
    message: "Скопировать мою правку",
    description:
      "Copies the unsaved file edit to the clipboard, after a conflicting save or when the file is gone",
  },
  "ledgerEditor.loadLatest": {
    message: "Загрузить последнюю",
    description:
      "Opens a confirmation to replace the unsaved edit with the file's latest revision",
  },
  "ledgerEditor.loadLatestTitle": {
    message: "Заменить вашу правку последней версией?",
    description:
      "Title of the confirmation before replacing the unsaved edit with the latest revision",
  },
  "ledgerEditor.loadLatestDescription": {
    message:
      "В редакторе будет показан файл в текущем виде. Несохранённая правка пропадёт, если вы её не скопировали.",
    description:
      "Explains that loading the latest revision replaces the unsaved edit",
  },
  "ledgerEditor.loadLatestConfirm": {
    message: "Заменить мою правку",
    description: "Confirms replacing the unsaved edit with the latest revision",
  },
  "ledgerEditor.foldAll": {
    message: "Свернуть всё",
    description: "Menu item to fold all sections in editor",
  },
  "ledgerEditor.leaveWithoutSaving": {
    message: "Уйти без сохранения",
    description: "Button to leave page without saving changes",
  },
  "ledgerEditor.loadingFileContent": {
    message: "Загрузка содержимого файла...",
    description: "Loading message while fetching file content",
  },
  "ledgerEditor.stay": {
    message: "Остаться",
    description: "Button to stay on current page with unsaved changes",
  },
  "ledgerEditor.toggleComment": {
    message: "Переключить комментарий",
    description: "Menu item to toggle comment in editor",
  },
  "ledgerEditor.unfoldAll": {
    message: "Развернуть всё",
    description: "Menu item to unfold all sections in editor",
  },
  "ledgerEditor.unsavedChanges": {
    message: "Несохранённые изменения",
    description: "Dialog title for unsaved changes warning",
  },
  "ledgerEditor.unsavedChangesMessage": {
    message:
      "У вас есть несохранённые изменения. Вы уверены, что хотите уйти? Ваши изменения будут потеряны.",
    description: "Warning message about losing unsaved changes",
  },
  "ledgerEditor.unsupportedFileFormat": {
    message: "Неподдерживаемый формат файла",
    description: "Message shown for files that cannot be displayed",
  },
  "ledgerEditor.unsavedChangesInFile": {
    message:
      "Изменения в {filename} не сохранены. Если уйти сейчас, они будут потеряны.",
    description:
      "Unsaved-changes dialog text naming the open file; {filename} is its name. Shown with Stay and Leave without saving",
  },
  "ledgerEditor.saved": {
    message: "Сохранено",
    description:
      "State of the file editor's Save button when there is nothing left to save; also read out once a save lands",
  },
  "ledgerEditor.doneEditing": {
    message: "Готово",
    description:
      "Button on touch screens that stops editing a file and goes back to reading it",
  },
  "ledgerEditor.discardChanges": {
    message: "Отменить изменения",
    description:
      "Menu item and confirm button that drop a file's unsaved edits and put its saved text back",
  },
  "ledgerEditor.discardChangesTitle": {
    message: "Отменить изменения?",
    description:
      "Title of the question asked before a file's unsaved edits are dropped",
  },
  "ledgerEditor.discardChangesDescription": {
    message:
      "Изменения в {filename} после последнего сохранения будут потеряны.",
    description:
      "Says which edits are lost; {filename} is the open file's name. Shown with Keep editing and Discard Changes",
  },
  "ledgerEditor.leaveEditorHint": {
    message: "Чтобы выйти из редактора, нажмите Esc, затем Tab.",
    description:
      "Read by a screen reader with the file editor, where Tab indents: how the keyboard leaves it",
  },
  "ledgerEditor.tabLeavesEditor": {
    message: "Теперь Tab выводит из редактора",
    description:
      "Shown after Escape in the file editor: the next Tab moves to the next control instead of indenting",
  },
  "ledgerEditor.fileNotSaved": {
    message: "{filename} не сохранён: {reason}",
    description:
      "Shown beside Save when a file could not be saved, until the next try; {filename} is the file and {reason} a sentence saying why",
  },
  "ledgerEditor.fileOverEditLimit": {
    message:
      "Этот файл открывается только для чтения, так как он превышает ограничение на редактирование в 1 МиБ. Измените проводки в журнале или разделите файл на более мелкие подключаемые файлы.",
    description:
      "Shown above a file too large for the editor's whole-file save. Journal entry edits still work. MiB is mebibyte.",
  },
  "ledgerEditor.fileCarriageReturn": {
    message:
      "В этом файле внутри строки есть символ возврата каретки. Редактор показывает его как перенос строки, и при сохранении на его месте останется перенос строки.",
    description:
      "Warning above the file editor when a line of the file holds a lone carriage return character, for example in an imported narration. The entry editor says the same of an entry.",
  },
  "ledgerEditor.fileSaveUnconfirmed": {
    message:
      "Возможно, файл {filename} не сохранился. Проверьте его перед повторным сохранением.",
    description:
      "Shown when the latest file could not be read to verify a save. {filename} is the file name.",
  },
  "ledgerEditor.lastCommitLink": {
    message: "Открыть коммит {sha} в истории версий",
    description:
      "Accessible name and tooltip of the short hash in a file's footer, a link to the commit that last changed the file in Version History; {sha} is the short commit hash",
  },
};

export default ruFileEditor;
