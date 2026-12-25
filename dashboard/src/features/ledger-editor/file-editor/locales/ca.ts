const caFileEditor: Record<string, { message: string; description: string }> = {
  "ledgerEditor.rootFileCannotBeDeleted": {
    message: "{filename} és el fitxer arrel del llibre i no es pot eliminar",
    description:
      "Why Delete is unavailable for the ledger's root file, which the server refuses to delete; {filename} is main.bean",
  },
  "ledgerEditor.fileDownloadFailed": {
    message:
      "No s'ha pogut preparar {filename} per a la baixada. Torneu-ho a provar.",
    description:
      "Error toast when the browser could not generate a file's local download; the file is unchanged and Download can be tried again. {filename} is the file's name",
  },
  "ledgerEditor.alignAmounts": {
    message: "Alinear imports",
    description: "Menu item to align amounts in editor",
  },
  "ledgerEditor.deleteFileConfirmation": {
    message:
      'Esteu segur que voleu eliminar "{filename}"? Aquesta acció no es pot desfer.',
    description:
      "Confirmation message for file deletion (contains {filename} placeholder)",
  },
  "ledgerEditor.deleteFileTitle": {
    message: "Eliminar fitxer",
    description: "Dialog title for file deletion",
  },
  "ledgerEditor.deleteFileIncluded": {
    message:
      "El fitxer «{filename}» està inclòs a {includers}. Voleu treure la inclusió i eliminar el fitxer? Aquesta acció no es pot desfer.",
    description:
      "Confirmation shown when a file other ledger files still include is deleted; {filename} is the file, {includers} the files that include it",
  },
  "ledgerEditor.deleteFileRemoveInclude": {
    message: "Treu la inclusió i elimina",
    description:
      "Button that deletes a file and also removes the include lines that point at it",
  },
  "ledgerEditor.failedToLoadFileContent": {
    message: "Error en carregar el contingut del fitxer",
    description: "Error message when file content fails to load",
  },
  "ledgerEditor.fileNotFound": {
    message: "No s'ha trobat el fitxer: {path}",
    description:
      "Missatge quan una ruta de fitxer del llibre no existeix (conté {path})",
  },
  "ledgerEditor.browseParentDirectory": {
    message: "Explora el directori pare",
    description:
      "Botó per obrir el directori Files pare després d'un fitxer inexistent",
  },
  "ledgerEditor.fileDeletedSuccess": {
    message: "Fitxer eliminat correctament",
    description: "Success message when file is deleted",
  },
  "ledgerEditor.fileSavedSuccess": {
    message: "Fitxer guardat correctament",
    description: "Success message when file is saved",
  },
  "ledgerEditor.saveConflict": {
    message:
      "Aquest fitxer ha canviat des que l’heu obert, així que la vostra edició no s’ha desat. Copieu-la, carregueu la versió més recent i apliqueu-la-hi.",
    description:
      "Inline notice when a file save was refused because another write changed the file since it was opened",
  },
  "ledgerEditor.fileDeletedElsewhere": {
    message:
      "Aquest fitxer s’ha suprimit o mogut des que l’heu obert, així que la vostra edició no s’ha desat. Copieu-la o deseu-la com a fitxer nou en aquest camí.",
    description:
      "Inline notice in the file editor when the open file was deleted or moved elsewhere (another tab, a collaborator or an agent) while it had an unsaved edit; Copy my edit and Save as new file follow",
  },
  "ledgerEditor.saveAsNewFile": {
    message: "Desa com a fitxer nou",
    description:
      "Creates the deleted file again at the same path with the unsaved edit",
  },
  "ledgerEditor.copyMyEdit": {
    message: "Copia la meva edició",
    description:
      "Copies the unsaved file edit to the clipboard, after a conflicting save or when the file is gone",
  },
  "ledgerEditor.loadLatest": {
    message: "Carrega la més recent",
    description:
      "Opens a confirmation to replace the unsaved edit with the file's latest revision",
  },
  "ledgerEditor.loadLatestTitle": {
    message: "Voleu substituir la vostra edició per la versió més recent?",
    description:
      "Title of the confirmation before replacing the unsaved edit with the latest revision",
  },
  "ledgerEditor.loadLatestDescription": {
    message:
      "L’editor mostrarà el fitxer tal com és ara. La vostra edició no desada es perdrà si no l’heu copiada.",
    description:
      "Explains that loading the latest revision replaces the unsaved edit",
  },
  "ledgerEditor.loadLatestConfirm": {
    message: "Substitueix la meva edició",
    description: "Confirms replacing the unsaved edit with the latest revision",
  },
  "ledgerEditor.foldAll": {
    message: "Plegar tot",
    description: "Menu item to fold all sections in editor",
  },
  "ledgerEditor.leaveWithoutSaving": {
    message: "Sortir sense guardar",
    description: "Button to leave page without saving changes",
  },
  "ledgerEditor.loadingFileContent": {
    message: "Carregant el contingut del fitxer...",
    description: "Loading message while fetching file content",
  },
  "ledgerEditor.stay": {
    message: "Quedar-se",
    description: "Button to stay on current page with unsaved changes",
  },
  "ledgerEditor.toggleComment": {
    message: "Alternar comentari",
    description: "Menu item to toggle comment in editor",
  },
  "ledgerEditor.unfoldAll": {
    message: "Desplegar tot",
    description: "Menu item to unfold all sections in editor",
  },
  "ledgerEditor.unsavedChanges": {
    message: "Canvis sense guardar",
    description: "Dialog title for unsaved changes warning",
  },
  "ledgerEditor.unsavedChangesMessage": {
    message:
      "Teniu canvis sense guardar. Esteu segur que voleu sortir? Els canvis es perdran.",
    description: "Warning message about losing unsaved changes",
  },
  "ledgerEditor.unsupportedFileFormat": {
    message: "Format de fitxer no compatible",
    description: "Message shown for files that cannot be displayed",
  },
  "ledgerEditor.unsavedChangesInFile": {
    message:
      "Els canvis a {filename} no s'han guardat. Si sortiu ara, es perdran.",
    description:
      "Unsaved-changes dialog text naming the open file; {filename} is its name. Shown with Stay and Leave without saving",
  },
  "ledgerEditor.saved": {
    message: "Guardat",
    description:
      "State of the file editor's Save button when there is nothing left to save; also read out once a save lands",
  },
  "ledgerEditor.doneEditing": {
    message: "Fet",
    description:
      "Button on touch screens that stops editing a file and goes back to reading it",
  },
  "ledgerEditor.discardChanges": {
    message: "Descarta els canvis",
    description:
      "Menu item and confirm button that drop a file's unsaved edits and put its saved text back",
  },
  "ledgerEditor.discardChangesTitle": {
    message: "Voleu descartar els canvis?",
    description:
      "Title of the question asked before a file's unsaved edits are dropped",
  },
  "ledgerEditor.discardChangesDescription": {
    message:
      "Es perdran els canvis fets a {filename} des de l'última vegada que es va guardar.",
    description:
      "Says which edits are lost; {filename} is the open file's name. Shown with Keep editing and Discard Changes",
  },
  "ledgerEditor.leaveEditorHint": {
    message: "Premeu Escape i després Tab per sortir de l'editor.",
    description:
      "Read by a screen reader with the file editor, where Tab indents: how the keyboard leaves it",
  },
  "ledgerEditor.tabLeavesEditor": {
    message: "Ara Tab surt de l'editor",
    description:
      "Shown after Escape in the file editor: the next Tab moves to the next control instead of indenting",
  },
  "ledgerEditor.fileNotSaved": {
    message: "{filename} no s'ha guardat: {reason}",
    description:
      "Shown beside Save when a file could not be saved, until the next try; {filename} is the file and {reason} a sentence saying why",
  },
  "ledgerEditor.fileOverEditLimit": {
    message:
      "Aquest fitxer s’obre en mode de lectura perquè supera el límit d’edició d’1 MiB. Editeu-ne els assentaments al diari o dividiu-lo en fitxers inclosos més petits.",
    description:
      "Shown above a file too large for the editor's whole-file save. Journal entry edits still work. MiB is mebibyte.",
  },
  "ledgerEditor.fileCarriageReturn": {
    message:
      "Aquest fitxer té un retorn de carro dins d'una línia. L'editor el mostra com un salt de línia i, en desar, el substitueix per un salt de línia.",
    description:
      "Warning above the file editor when a line of the file holds a lone carriage return character, for example in an imported narration. The entry editor says the same of an entry.",
  },
  "ledgerEditor.fileSaveUnconfirmed": {
    message:
      "Pot ser que no s’hagi desat {filename}. Comproveu el fitxer abans de tornar-lo a desar.",
    description:
      "Shown when the latest file could not be read to verify a save. {filename} is the file name.",
  },
  "ledgerEditor.lastCommitLink": {
    message: "Obre el commit {sha} a l'Historial de versions",
    description:
      "Accessible name and tooltip of the short hash in a file's footer, a link to the commit that last changed the file in Version History; {sha} is the short commit hash",
  },
};

export default caFileEditor;
