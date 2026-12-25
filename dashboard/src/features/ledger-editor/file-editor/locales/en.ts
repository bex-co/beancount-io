const enFileEditor: Record<string, { message: string; description: string }> = {
  "ledgerEditor.rootFileCannotBeDeleted": {
    message: "{filename} is the ledger's root file and can't be deleted",
    description:
      "Why Delete is unavailable for the ledger's root file, which the server refuses to delete; {filename} is main.bean",
  },
  "ledgerEditor.fileDownloadFailed": {
    message: "Could not prepare {filename} for download. Please try again.",
    description:
      "Error toast when the browser could not generate a file's local download; the file is unchanged and Download can be tried again. {filename} is the file's name",
  },
  "ledgerEditor.alignAmounts": {
    message: "Align Amounts",
    description: "Menu item to align amounts in editor",
  },
  "ledgerEditor.deleteFileConfirmation": {
    message:
      'Are you sure you want to delete "{filename}"? This action cannot be undone.',
    description:
      "Confirmation message for file deletion (contains {filename} placeholder)",
  },
  "ledgerEditor.deleteFileTitle": {
    message: "Delete File",
    description: "Dialog title for file deletion",
  },
  "ledgerEditor.deleteFileIncluded": {
    message:
      'The file "{filename}" is included by {includers}. Remove the include and delete the file? This action cannot be undone.',
    description:
      "Confirmation shown when a file other ledger files still include is deleted; {filename} is the file, {includers} the files that include it",
  },
  "ledgerEditor.deleteFileRemoveInclude": {
    message: "Remove include and delete",
    description:
      "Button that deletes a file and also removes the include lines that point at it",
  },
  "ledgerEditor.failedToLoadFileContent": {
    message: "Failed to load file content",
    description: "Error message when file content fails to load",
  },
  "ledgerEditor.fileNotFound": {
    message: "File not found: {path}",
    description:
      "Message when a ledger file path does not exist (contains {path})",
  },
  "ledgerEditor.browseParentDirectory": {
    message: "Browse parent directory",
    description:
      "Button to open the parent Files directory after a missing file",
  },
  "ledgerEditor.fileDeletedSuccess": {
    message: "File deleted successfully",
    description: "Success message when file is deleted",
  },
  "ledgerEditor.fileSavedSuccess": {
    message: "File saved successfully",
    description: "Success message when file is saved",
  },
  "ledgerEditor.saveConflict": {
    message:
      "This file changed since you opened it, so your edit wasn't saved. Copy your edit, then load the latest version and apply it there.",
    description:
      "Inline notice when a file save was refused because another write changed the file since it was opened",
  },
  "ledgerEditor.fileDeletedElsewhere": {
    message:
      "This file was deleted or moved since you opened it, so your edit isn't saved. Copy your edit, or save it as a new file at this path.",
    description:
      "Inline notice in the file editor when the open file was deleted or moved elsewhere (another tab, a collaborator or an agent) while it had an unsaved edit; Copy my edit and Save as new file follow",
  },
  "ledgerEditor.saveAsNewFile": {
    message: "Save as new file",
    description:
      "Creates the deleted file again at the same path with the unsaved edit",
  },
  "ledgerEditor.copyMyEdit": {
    message: "Copy my edit",
    description:
      "Copies the unsaved file edit to the clipboard, after a conflicting save or when the file is gone",
  },
  "ledgerEditor.loadLatest": {
    message: "Load latest",
    description:
      "Opens a confirmation to replace the unsaved edit with the file's latest revision",
  },
  "ledgerEditor.loadLatestTitle": {
    message: "Replace your edit with the latest version?",
    description:
      "Title of the confirmation before replacing the unsaved edit with the latest revision",
  },
  "ledgerEditor.loadLatestDescription": {
    message:
      "The editor will show the file as it is now. Your unsaved edit will be gone unless you copied it.",
    description:
      "Explains that loading the latest revision replaces the unsaved edit",
  },
  "ledgerEditor.loadLatestConfirm": {
    message: "Replace my edit",
    description: "Confirms replacing the unsaved edit with the latest revision",
  },
  "ledgerEditor.foldAll": {
    message: "Fold All",
    description: "Menu item to fold all sections in editor",
  },
  "ledgerEditor.leaveWithoutSaving": {
    message: "Leave Without Saving",
    description: "Button to leave page without saving changes",
  },
  "ledgerEditor.loadingFileContent": {
    message: "Loading file content...",
    description: "Loading message while fetching file content",
  },
  "ledgerEditor.stay": {
    message: "Stay",
    description: "Button to stay on current page with unsaved changes",
  },
  "ledgerEditor.toggleComment": {
    message: "Toggle Comment",
    description: "Menu item to toggle comment in editor",
  },
  "ledgerEditor.unfoldAll": {
    message: "Unfold All",
    description: "Menu item to unfold all sections in editor",
  },
  "ledgerEditor.unsavedChanges": {
    message: "Unsaved Changes",
    description: "Dialog title for unsaved changes warning",
  },
  "ledgerEditor.unsavedChangesMessage": {
    message:
      "You have unsaved changes. Are you sure you want to leave? Your changes will be lost.",
    description: "Warning message about losing unsaved changes",
  },
  "ledgerEditor.unsupportedFileFormat": {
    message: "Unsupported file format",
    description: "Message shown for files that cannot be displayed",
  },
  "ledgerEditor.unsavedChangesInFile": {
    message:
      "Your edits to {filename} haven't been saved. If you leave now, they will be lost.",
    description:
      "Unsaved-changes dialog text naming the open file; {filename} is its name. Shown with Stay and Leave without saving",
  },
  "ledgerEditor.saved": {
    message: "Saved",
    description:
      "State of the file editor's Save button when there is nothing left to save; also read out once a save lands",
  },
  "ledgerEditor.doneEditing": {
    message: "Done",
    description:
      "Button on touch screens that stops editing a file and goes back to reading it",
  },
  "ledgerEditor.discardChanges": {
    message: "Discard Changes",
    description:
      "Menu item and confirm button that drop a file's unsaved edits and put its saved text back",
  },
  "ledgerEditor.discardChangesTitle": {
    message: "Discard your changes?",
    description:
      "Title of the question asked before a file's unsaved edits are dropped",
  },
  "ledgerEditor.discardChangesDescription": {
    message: "Your edits to {filename} since the last save will be lost.",
    description:
      "Says which edits are lost; {filename} is the open file's name. Shown with Keep editing and Discard Changes",
  },
  "ledgerEditor.leaveEditorHint": {
    message: "Press Escape, then Tab, to leave the editor.",
    description:
      "Read by a screen reader with the file editor, where Tab indents: how the keyboard leaves it",
  },
  "ledgerEditor.tabLeavesEditor": {
    message: "Tab now leaves the editor",
    description:
      "Shown after Escape in the file editor: the next Tab moves to the next control instead of indenting",
  },
  "ledgerEditor.fileNotSaved": {
    message: "{filename} wasn't saved: {reason}",
    description:
      "Shown beside Save when a file could not be saved, until the next try; {filename} is the file and {reason} a sentence saying why",
  },
  "ledgerEditor.fileOverEditLimit": {
    message:
      "This file opens read-only because it exceeds the 1 MiB edit limit. Edit its entries in the Journal or split it into smaller included files.",
    description:
      "Shown above a file too large for the editor's whole-file save. Journal entry edits still work. MiB is mebibyte.",
  },
  "ledgerEditor.fileCarriageReturn": {
    message:
      "This file has a carriage return inside a line. The editor shows it as a line break, and saving stores a line break in its place.",
    description:
      "Warning above the file editor when a line of the file holds a lone carriage return character, for example in an imported narration. The entry editor says the same of an entry.",
  },
  "ledgerEditor.fileSaveUnconfirmed": {
    message:
      "{filename} may not have been saved. Check the file before saving again.",
    description:
      "Shown when the latest file could not be read to verify a save. {filename} is the file name.",
  },
  "ledgerEditor.lastCommitLink": {
    message: "Open commit {sha} in Version History",
    description:
      "Accessible name and tooltip of the short hash in a file's footer, a link to the commit that last changed the file in Version History; {sha} is the short commit hash",
  },
};

export default enFileEditor;
