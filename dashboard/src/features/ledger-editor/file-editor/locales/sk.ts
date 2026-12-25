const skFileEditor: Record<string, { message: string; description: string }> = {
  "ledgerEditor.rootFileCannotBeDeleted": {
    message: "{filename} je koreňový súbor knihy a nedá sa odstrániť",
    description:
      "Why Delete is unavailable for the ledger's root file, which the server refuses to delete; {filename} is main.bean",
  },
  "ledgerEditor.fileDownloadFailed": {
    message:
      "Súbor {filename} sa nepodarilo pripraviť na stiahnutie. Skúste to znova.",
    description:
      "Error toast when the browser could not generate a file's local download; the file is unchanged and Download can be tried again. {filename} is the file's name",
  },
  "ledgerEditor.alignAmounts": {
    message: "Zarovnať sumy",
    description: "Menu item to align amounts in editor",
  },
  "ledgerEditor.deleteFileConfirmation": {
    message:
      'Ste si istí, že chcete vymazať "{filename}"? Túto akciu nie je možné vrátiť späť.',
    description:
      "Confirmation message for file deletion (contains {filename} placeholder)",
  },
  "ledgerEditor.deleteFileTitle": {
    message: "Vymazať súbor",
    description: "Dialog title for file deletion",
  },
  "ledgerEditor.deleteFileIncluded": {
    message:
      "Súbor „{filename}“ je zahrnutý v {includers}. Odstrániť zahrnutie a zmazať súbor? Túto akciu nemožno vrátiť späť.",
    description:
      "Confirmation shown when a file other ledger files still include is deleted; {filename} is the file, {includers} the files that include it",
  },
  "ledgerEditor.deleteFileRemoveInclude": {
    message: "Odstrániť zahrnutie a zmazať",
    description:
      "Button that deletes a file and also removes the include lines that point at it",
  },
  "ledgerEditor.failedToLoadFileContent": {
    message: "Načítanie obsahu súboru zlyhalo",
    description: "Error message when file content fails to load",
  },
  "ledgerEditor.fileNotFound": {
    message: "Súbor sa nenašiel: {path}",
    description:
      "Správa, keď cesta k súboru knihy neexistuje (obsahuje {path})",
  },
  "ledgerEditor.browseParentDirectory": {
    message: "Otvoriť nadradený adresár",
    description:
      "Tlačidlo na otvorenie nadradeného adresára Files po chýbajúcom súbore",
  },
  "ledgerEditor.fileDeletedSuccess": {
    message: "Súbor bol úspešne vymazaný",
    description: "Success message when file is deleted",
  },
  "ledgerEditor.fileSavedSuccess": {
    message: "Súbor bol úspešne uložený",
    description: "Success message when file is saved",
  },
  "ledgerEditor.saveConflict": {
    message:
      "Tento súbor sa od otvorenia zmenil, preto sa vaša úprava neuložila. Skopírujte si úpravu, potom načítajte najnovšiu verziu a použite ju v nej.",
    description:
      "Inline notice when a file save was refused because another write changed the file since it was opened",
  },
  "ledgerEditor.fileDeletedElsewhere": {
    message:
      "Tento súbor bol od otvorenia odstránený alebo presunutý, preto sa vaša úprava neuložila. Skopírujte si úpravu alebo ju uložte ako nový súbor na tejto ceste.",
    description:
      "Inline notice in the file editor when the open file was deleted or moved elsewhere (another tab, a collaborator or an agent) while it had an unsaved edit; Copy my edit and Save as new file follow",
  },
  "ledgerEditor.saveAsNewFile": {
    message: "Uložiť ako nový súbor",
    description:
      "Creates the deleted file again at the same path with the unsaved edit",
  },
  "ledgerEditor.copyMyEdit": {
    message: "Kopírovať moju úpravu",
    description:
      "Copies the unsaved file edit to the clipboard, after a conflicting save or when the file is gone",
  },
  "ledgerEditor.loadLatest": {
    message: "Načítať najnovšiu",
    description:
      "Opens a confirmation to replace the unsaved edit with the file's latest revision",
  },
  "ledgerEditor.loadLatestTitle": {
    message: "Nahradiť vašu úpravu najnovšou verziou?",
    description:
      "Title of the confirmation before replacing the unsaved edit with the latest revision",
  },
  "ledgerEditor.loadLatestDescription": {
    message:
      "Editor zobrazí súbor v aktuálnom stave. Neuložená úprava sa stratí, ak ste si ju neskopírovali.",
    description:
      "Explains that loading the latest revision replaces the unsaved edit",
  },
  "ledgerEditor.loadLatestConfirm": {
    message: "Nahradiť moju úpravu",
    description: "Confirms replacing the unsaved edit with the latest revision",
  },
  "ledgerEditor.foldAll": {
    message: "Zbaliť všetko",
    description: "Menu item to fold all sections in editor",
  },
  "ledgerEditor.leaveWithoutSaving": {
    message: "Odísť bez uloženia",
    description: "Button to leave page without saving changes",
  },
  "ledgerEditor.loadingFileContent": {
    message: "Načítavam obsah súboru...",
    description: "Loading message while fetching file content",
  },
  "ledgerEditor.stay": {
    message: "Zostať",
    description: "Button to stay on current page with unsaved changes",
  },
  "ledgerEditor.toggleComment": {
    message: "Prepnúť komentár",
    description: "Menu item to toggle comment in editor",
  },
  "ledgerEditor.unfoldAll": {
    message: "Rozbaliť všetko",
    description: "Menu item to unfold all sections in editor",
  },
  "ledgerEditor.unsavedChanges": {
    message: "Neuložené zmeny",
    description: "Dialog title for unsaved changes warning",
  },
  "ledgerEditor.unsavedChangesMessage": {
    message:
      "Máte neuložené zmeny. Ste si istí, že chcete odísť? Vaše zmeny budú stratené.",
    description: "Warning message about losing unsaved changes",
  },
  "ledgerEditor.unsupportedFileFormat": {
    message: "Nepodporovaný formát súboru",
    description: "Message shown for files that cannot be displayed",
  },
  "ledgerEditor.unsavedChangesInFile": {
    message:
      "Zmeny v súbore {filename} nie sú uložené. Ak teraz odídete, stratia sa.",
    description:
      "Unsaved-changes dialog text naming the open file; {filename} is its name. Shown with Stay and Leave without saving",
  },
  "ledgerEditor.saved": {
    message: "Uložené",
    description:
      "State of the file editor's Save button when there is nothing left to save; also read out once a save lands",
  },
  "ledgerEditor.doneEditing": {
    message: "Hotovo",
    description:
      "Button on touch screens that stops editing a file and goes back to reading it",
  },
  "ledgerEditor.discardChanges": {
    message: "Zahodiť zmeny",
    description:
      "Menu item and confirm button that drop a file's unsaved edits and put its saved text back",
  },
  "ledgerEditor.discardChangesTitle": {
    message: "Zahodiť zmeny?",
    description:
      "Title of the question asked before a file's unsaved edits are dropped",
  },
  "ledgerEditor.discardChangesDescription": {
    message: "Zmeny v súbore {filename} od posledného uloženia sa stratia.",
    description:
      "Says which edits are lost; {filename} is the open file's name. Shown with Keep editing and Discard Changes",
  },
  "ledgerEditor.leaveEditorHint": {
    message: "Ak chcete opustiť editor, stlačte Escape a potom Tab.",
    description:
      "Read by a screen reader with the file editor, where Tab indents: how the keyboard leaves it",
  },
  "ledgerEditor.tabLeavesEditor": {
    message: "Tab teraz opustí editor",
    description:
      "Shown after Escape in the file editor: the next Tab moves to the next control instead of indenting",
  },
  "ledgerEditor.fileNotSaved": {
    message: "{filename} sa neuložil: {reason}",
    description:
      "Shown beside Save when a file could not be saved, until the next try; {filename} is the file and {reason} a sentence saying why",
  },
  "ledgerEditor.fileOverEditLimit": {
    message:
      "Tento súbor sa otvára iba na čítanie, pretože prekračuje limit úprav 1 MiB. Upravte jeho záznamy v denníku alebo ho rozdeľte na menšie zahrnuté súbory.",
    description:
      "Shown above a file too large for the editor's whole-file save. Journal entry edits still work. MiB is mebibyte.",
  },
  "ledgerEditor.fileCarriageReturn": {
    message:
      "Tento súbor obsahuje vnútri riadka znak návratu vozíka. Editor ho zobrazuje ako zalomenie riadka a pri uložení ho ním nahradí.",
    description:
      "Warning above the file editor when a line of the file holds a lone carriage return character, for example in an imported narration. The entry editor says the same of an entry.",
  },
  "ledgerEditor.fileSaveUnconfirmed": {
    message:
      "Súbor {filename} sa možno neuložil. Pred ďalším uložením ho skontrolujte.",
    description:
      "Shown when the latest file could not be read to verify a save. {filename} is the file name.",
  },
  "ledgerEditor.lastCommitLink": {
    message: "Otvoriť commit {sha} v Histórii verzií",
    description:
      "Accessible name and tooltip of the short hash in a file's footer, a link to the commit that last changed the file in Version History; {sha} is the short commit hash",
  },
};

export default skFileEditor;
