const nlFileEditor: Record<string, { message: string; description: string }> = {
  "ledgerEditor.rootFileCannotBeDeleted": {
    message:
      "{filename} is het hoofdbestand van het grootboek en kan niet worden verwijderd",
    description:
      "Why Delete is unavailable for the ledger's root file, which the server refuses to delete; {filename} is main.bean",
  },
  "ledgerEditor.fileDownloadFailed": {
    message:
      "Kan {filename} niet voorbereiden voor download. Probeer het opnieuw.",
    description:
      "Error toast when the browser could not generate a file's local download; the file is unchanged and Download can be tried again. {filename} is the file's name",
  },
  "ledgerEditor.alignAmounts": {
    message: "Bedragen uitlijnen",
    description: "Menu item to align amounts in editor",
  },
  "ledgerEditor.deleteFileConfirmation": {
    message:
      'Weet je zeker dat je "{filename}" wilt verwijderen? Deze actie kan niet ongedaan gemaakt worden.',
    description:
      "Confirmation message for file deletion (contains {filename} placeholder)",
  },
  "ledgerEditor.deleteFileTitle": {
    message: "Bestand verwijderen",
    description: "Dialog title for file deletion",
  },
  "ledgerEditor.deleteFileIncluded": {
    message:
      "Het bestand “{filename}” wordt ingesloten door {includers}. De include verwijderen en het bestand wissen? Dit kan niet ongedaan worden gemaakt.",
    description:
      "Confirmation shown when a file other ledger files still include is deleted; {filename} is the file, {includers} the files that include it",
  },
  "ledgerEditor.deleteFileRemoveInclude": {
    message: "Include verwijderen en wissen",
    description:
      "Button that deletes a file and also removes the include lines that point at it",
  },
  "ledgerEditor.failedToLoadFileContent": {
    message: "Bestandsinhoud laden mislukt",
    description: "Error message when file content fails to load",
  },
  "ledgerEditor.fileNotFound": {
    message: "Bestand niet gevonden: {path}",
    description:
      "Bericht wanneer een ledger-bestandspad niet bestaat (bevat {path})",
  },
  "ledgerEditor.browseParentDirectory": {
    message: "Bovenliggende map openen",
    description:
      "Knop om de bovenliggende Files-map te openen na een ontbrekend bestand",
  },
  "ledgerEditor.fileDeletedSuccess": {
    message: "Bestand succesvol verwijderd",
    description: "Success message when file is deleted",
  },
  "ledgerEditor.fileSavedSuccess": {
    message: "Bestand succesvol opgeslagen",
    description: "Success message when file is saved",
  },
  "ledgerEditor.saveConflict": {
    message:
      "Dit bestand is gewijzigd sinds je het opende, dus je bewerking is niet opgeslagen. Kopieer je bewerking, laad daarna de nieuwste versie en breng de bewerking daar opnieuw aan.",
    description:
      "Inline notice when a file save was refused because another write changed the file since it was opened",
  },
  "ledgerEditor.fileDeletedElsewhere": {
    message:
      "Dit bestand is verwijderd of verplaatst sinds je het opende, dus je bewerking is niet opgeslagen. Kopieer je bewerking of sla haar op als nieuw bestand op dit pad.",
    description:
      "Inline notice in the file editor when the open file was deleted or moved elsewhere (another tab, a collaborator or an agent) while it had an unsaved edit; Copy my edit and Save as new file follow",
  },
  "ledgerEditor.saveAsNewFile": {
    message: "Opslaan als nieuw bestand",
    description:
      "Creates the deleted file again at the same path with the unsaved edit",
  },
  "ledgerEditor.copyMyEdit": {
    message: "Mijn bewerking kopiëren",
    description:
      "Copies the unsaved file edit to the clipboard, after a conflicting save or when the file is gone",
  },
  "ledgerEditor.loadLatest": {
    message: "Nieuwste laden",
    description:
      "Opens a confirmation to replace the unsaved edit with the file's latest revision",
  },
  "ledgerEditor.loadLatestTitle": {
    message: "Je bewerking vervangen door de nieuwste versie?",
    description:
      "Title of the confirmation before replacing the unsaved edit with the latest revision",
  },
  "ledgerEditor.loadLatestDescription": {
    message:
      "De editor toont het bestand zoals het nu is. Je niet-opgeslagen bewerking gaat verloren als je die niet hebt gekopieerd.",
    description:
      "Explains that loading the latest revision replaces the unsaved edit",
  },
  "ledgerEditor.loadLatestConfirm": {
    message: "Mijn bewerking vervangen",
    description: "Confirms replacing the unsaved edit with the latest revision",
  },
  "ledgerEditor.foldAll": {
    message: "Alles inklappen",
    description: "Menu item to fold all sections in editor",
  },
  "ledgerEditor.leaveWithoutSaving": {
    message: "Verlaten zonder opslaan",
    description: "Button to leave page without saving changes",
  },
  "ledgerEditor.loadingFileContent": {
    message: "Bestandsinhoud laden...",
    description: "Loading message while fetching file content",
  },
  "ledgerEditor.stay": {
    message: "Blijven",
    description: "Button to stay on current page with unsaved changes",
  },
  "ledgerEditor.toggleComment": {
    message: "Commentaar aan/uit",
    description: "Menu item to toggle comment in editor",
  },
  "ledgerEditor.unfoldAll": {
    message: "Alles uitklappen",
    description: "Menu item to unfold all sections in editor",
  },
  "ledgerEditor.unsavedChanges": {
    message: "Niet-opgeslagen wijzigingen",
    description: "Dialog title for unsaved changes warning",
  },
  "ledgerEditor.unsavedChangesMessage": {
    message:
      "Je hebt niet-opgeslagen wijzigingen. Weet je zeker dat je wilt vertrekken? Je wijzigingen gaan verloren.",
    description: "Warning message about losing unsaved changes",
  },
  "ledgerEditor.unsupportedFileFormat": {
    message: "Niet-ondersteund bestandsformaat",
    description: "Message shown for files that cannot be displayed",
  },
  "ledgerEditor.unsavedChangesInFile": {
    message:
      "Je wijzigingen in {filename} zijn niet opgeslagen. Als je nu vertrekt, gaan ze verloren.",
    description:
      "Unsaved-changes dialog text naming the open file; {filename} is its name. Shown with Stay and Leave without saving",
  },
  "ledgerEditor.saved": {
    message: "Opgeslagen",
    description:
      "State of the file editor's Save button when there is nothing left to save; also read out once a save lands",
  },
  "ledgerEditor.doneEditing": {
    message: "Klaar",
    description:
      "Button on touch screens that stops editing a file and goes back to reading it",
  },
  "ledgerEditor.discardChanges": {
    message: "Wijzigingen weggooien",
    description:
      "Menu item and confirm button that drop a file's unsaved edits and put its saved text back",
  },
  "ledgerEditor.discardChangesTitle": {
    message: "Je wijzigingen weggooien?",
    description:
      "Title of the question asked before a file's unsaved edits are dropped",
  },
  "ledgerEditor.discardChangesDescription": {
    message:
      "Je wijzigingen in {filename} sinds de laatste keer opslaan gaan verloren.",
    description:
      "Says which edits are lost; {filename} is the open file's name. Shown with Keep editing and Discard Changes",
  },
  "ledgerEditor.leaveEditorHint": {
    message: "Druk op Escape en daarna op Tab om de editor te verlaten.",
    description:
      "Read by a screen reader with the file editor, where Tab indents: how the keyboard leaves it",
  },
  "ledgerEditor.tabLeavesEditor": {
    message: "Tab verlaat nu de editor",
    description:
      "Shown after Escape in the file editor: the next Tab moves to the next control instead of indenting",
  },
  "ledgerEditor.fileNotSaved": {
    message: "{filename} is niet opgeslagen: {reason}",
    description:
      "Shown beside Save when a file could not be saved, until the next try; {filename} is the file and {reason} a sentence saying why",
  },
  "ledgerEditor.fileOverEditLimit": {
    message:
      "Dit bestand wordt alleen-lezen geopend omdat het groter is dan de bewerkingslimiet van 1 MiB. Bewerk de boekingen in het journaal of splits het bestand op in kleinere opgenomen bestanden.",
    description:
      "Shown above a file too large for the editor's whole-file save. Journal entry edits still work. MiB is mebibyte.",
  },
  "ledgerEditor.fileCarriageReturn": {
    message:
      "Dit bestand heeft binnen een regel een carriage return. De editor toont die als regeleinde en bij het opslaan komt er een regeleinde voor in de plaats.",
    description:
      "Warning above the file editor when a line of the file holds a lone carriage return character, for example in an imported narration. The entry editor says the same of an entry.",
  },
  "ledgerEditor.fileSaveUnconfirmed": {
    message:
      "{filename} is mogelijk niet opgeslagen. Controleer het bestand voordat je het opnieuw opslaat.",
    description:
      "Shown when the latest file could not be read to verify a save. {filename} is the file name.",
  },
  "ledgerEditor.lastCommitLink": {
    message: "Commit {sha} openen in Versiegeschiedenis",
    description:
      "Accessible name and tooltip of the short hash in a file's footer, a link to the commit that last changed the file in Version History; {sha} is the short commit hash",
  },
};

export default nlFileEditor;
