const frFileEditor: Record<string, { message: string; description: string }> = {
  "ledgerEditor.rootFileCannotBeDeleted": {
    message:
      "{filename} est le fichier racine du grand livre et ne peut pas être supprimé",
    description:
      "Why Delete is unavailable for the ledger's root file, which the server refuses to delete; {filename} is main.bean",
  },
  "ledgerEditor.fileDownloadFailed": {
    message:
      "Impossible de préparer {filename} pour le téléchargement. Veuillez réessayer.",
    description:
      "Error toast when the browser could not generate a file's local download; the file is unchanged and Download can be tried again. {filename} is the file's name",
  },
  "ledgerEditor.alignAmounts": {
    message: "Aligner les montants",
    description: "Menu item to align amounts in editor",
  },
  "ledgerEditor.deleteFileConfirmation": {
    message:
      'Êtes-vous sûr de vouloir supprimer "{filename}" ? Cette action ne peut pas être annulée.',
    description:
      "Confirmation message for file deletion (contains {filename} placeholder)",
  },
  "ledgerEditor.deleteFileTitle": {
    message: "Supprimer le fichier",
    description: "Dialog title for file deletion",
  },
  "ledgerEditor.deleteFileIncluded": {
    message:
      "Le fichier « {filename} » est inclus par {includers}. Retirer l’inclusion et supprimer le fichier ? Cette action est irréversible.",
    description:
      "Confirmation shown when a file other ledger files still include is deleted; {filename} is the file, {includers} the files that include it",
  },
  "ledgerEditor.deleteFileRemoveInclude": {
    message: "Retirer l’inclusion et supprimer",
    description:
      "Button that deletes a file and also removes the include lines that point at it",
  },
  "ledgerEditor.failedToLoadFileContent": {
    message: "Échec du chargement du contenu du fichier",
    description: "Error message when file content fails to load",
  },
  "ledgerEditor.fileNotFound": {
    message: "Fichier introuvable : {path}",
    description:
      "Message lorsqu'un chemin de fichier du grand livre n'existe pas (contient {path})",
  },
  "ledgerEditor.browseParentDirectory": {
    message: "Parcourir le dossier parent",
    description:
      "Bouton pour ouvrir le dossier Files parent après un fichier manquant",
  },
  "ledgerEditor.fileDeletedSuccess": {
    message: "Fichier supprimé avec succès",
    description: "Success message when file is deleted",
  },
  "ledgerEditor.fileSavedSuccess": {
    message: "Fichier enregistré avec succès",
    description: "Success message when file is saved",
  },
  "ledgerEditor.saveConflict": {
    message:
      "Ce fichier a changé depuis que vous l’avez ouvert : votre modification n’a donc pas été enregistrée. Copiez-la, puis chargez la dernière version et appliquez-la dessus.",
    description:
      "Inline notice when a file save was refused because another write changed the file since it was opened",
  },
  "ledgerEditor.fileDeletedElsewhere": {
    message:
      "Ce fichier a été supprimé ou déplacé depuis que vous l’avez ouvert : votre modification n’a donc pas été enregistrée. Copiez-la, ou enregistrez-la comme nouveau fichier à cet emplacement.",
    description:
      "Inline notice in the file editor when the open file was deleted or moved elsewhere (another tab, a collaborator or an agent) while it had an unsaved edit; Copy my edit and Save as new file follow",
  },
  "ledgerEditor.saveAsNewFile": {
    message: "Enregistrer comme nouveau fichier",
    description:
      "Creates the deleted file again at the same path with the unsaved edit",
  },
  "ledgerEditor.copyMyEdit": {
    message: "Copier ma modification",
    description:
      "Copies the unsaved file edit to the clipboard, after a conflicting save or when the file is gone",
  },
  "ledgerEditor.loadLatest": {
    message: "Charger la dernière version",
    description:
      "Opens a confirmation to replace the unsaved edit with the file's latest revision",
  },
  "ledgerEditor.loadLatestTitle": {
    message: "Remplacer votre modification par la dernière version ?",
    description:
      "Title of the confirmation before replacing the unsaved edit with the latest revision",
  },
  "ledgerEditor.loadLatestDescription": {
    message:
      "L’éditeur affichera le fichier tel qu’il est maintenant. Votre modification non enregistrée sera perdue si vous ne l’avez pas copiée.",
    description:
      "Explains that loading the latest revision replaces the unsaved edit",
  },
  "ledgerEditor.loadLatestConfirm": {
    message: "Remplacer ma modification",
    description: "Confirms replacing the unsaved edit with the latest revision",
  },
  "ledgerEditor.foldAll": {
    message: "Replier tout",
    description: "Menu item to fold all sections in editor",
  },
  "ledgerEditor.leaveWithoutSaving": {
    message: "Quitter sans enregistrer",
    description: "Button to leave page without saving changes",
  },
  "ledgerEditor.loadingFileContent": {
    message: "Chargement du contenu du fichier...",
    description: "Loading message while fetching file content",
  },
  "ledgerEditor.stay": {
    message: "Rester",
    description: "Button to stay on current page with unsaved changes",
  },
  "ledgerEditor.toggleComment": {
    message: "Basculer le commentaire",
    description: "Menu item to toggle comment in editor",
  },
  "ledgerEditor.unfoldAll": {
    message: "Déplier tout",
    description: "Menu item to unfold all sections in editor",
  },
  "ledgerEditor.unsavedChanges": {
    message: "Modifications non enregistrées",
    description: "Dialog title for unsaved changes warning",
  },
  "ledgerEditor.unsavedChangesMessage": {
    message:
      "Vous avez des modifications non enregistrées. Êtes-vous sûr de vouloir quitter ? Vos modifications seront perdues.",
    description: "Warning message about losing unsaved changes",
  },
  "ledgerEditor.unsupportedFileFormat": {
    message: "Format de fichier non pris en charge",
    description: "Message shown for files that cannot be displayed",
  },
  "ledgerEditor.unsavedChangesInFile": {
    message:
      "Vos modifications de {filename} ne sont pas enregistrées. Si vous partez maintenant, elles seront perdues.",
    description:
      "Unsaved-changes dialog text naming the open file; {filename} is its name. Shown with Stay and Leave without saving",
  },
  "ledgerEditor.saved": {
    message: "Enregistré",
    description:
      "State of the file editor's Save button when there is nothing left to save; also read out once a save lands",
  },
  "ledgerEditor.doneEditing": {
    message: "Terminé",
    description:
      "Button on touch screens that stops editing a file and goes back to reading it",
  },
  "ledgerEditor.discardChanges": {
    message: "Abandonner les modifications",
    description:
      "Menu item and confirm button that drop a file's unsaved edits and put its saved text back",
  },
  "ledgerEditor.discardChangesTitle": {
    message: "Abandonner vos modifications ?",
    description:
      "Title of the question asked before a file's unsaved edits are dropped",
  },
  "ledgerEditor.discardChangesDescription": {
    message:
      "Vos modifications de {filename} depuis le dernier enregistrement seront perdues.",
    description:
      "Says which edits are lost; {filename} is the open file's name. Shown with Keep editing and Discard Changes",
  },
  "ledgerEditor.leaveEditorHint": {
    message: "Appuyez sur Échap, puis sur Tab, pour quitter l'éditeur.",
    description:
      "Read by a screen reader with the file editor, where Tab indents: how the keyboard leaves it",
  },
  "ledgerEditor.tabLeavesEditor": {
    message: "Tab quitte maintenant l'éditeur",
    description:
      "Shown after Escape in the file editor: the next Tab moves to the next control instead of indenting",
  },
  "ledgerEditor.fileNotSaved": {
    message: "{filename} n'a pas été enregistré : {reason}",
    description:
      "Shown beside Save when a file could not be saved, until the next try; {filename} is the file and {reason} a sentence saying why",
  },
  "ledgerEditor.fileOverEditLimit": {
    message:
      "Ce fichier s’ouvre en lecture seule, car il dépasse la limite de modification de 1 Mio. Modifiez ses écritures dans le journal ou divisez-le en fichiers inclus plus petits.",
    description:
      "Shown above a file too large for the editor's whole-file save. Journal entry edits still work. MiB is mebibyte.",
  },
  "ledgerEditor.fileCarriageReturn": {
    message:
      "Ce fichier contient un retour chariot à l'intérieur d'une ligne. L'éditeur l'affiche comme un saut de ligne et l'enregistrement le remplace par un saut de ligne.",
    description:
      "Warning above the file editor when a line of the file holds a lone carriage return character, for example in an imported narration. The entry editor says the same of an entry.",
  },
  "ledgerEditor.fileSaveUnconfirmed": {
    message:
      "Le fichier {filename} n’a peut-être pas été enregistré. Vérifiez-le avant de l’enregistrer de nouveau.",
    description:
      "Shown when the latest file could not be read to verify a save. {filename} is the file name.",
  },
  "ledgerEditor.lastCommitLink": {
    message: "Ouvrir le commit {sha} dans l'Historique des versions",
    description:
      "Accessible name and tooltip of the short hash in a file's footer, a link to the commit that last changed the file in Version History; {sha} is the short commit hash",
  },
};

export default frFileEditor;
