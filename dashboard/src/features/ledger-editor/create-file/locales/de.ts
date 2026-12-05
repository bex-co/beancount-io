const deCreateFile: Record<string, { message: string; description: string }> = {
  "ledgerEditor.nameYourFile": {
    message: "Benennen Sie Ihre Datei...",
    description: "Placeholder for file name input",
  },
  "ledgerEditor.invalidFilePath": {
    message: "Geben Sie einen gültigen Dateipfad ohne . oder .. Segmente ein",
    description: "Validation error for unsafe create-file paths",
  },
  "ledgerEditor.emptyFilePathSegment": {
    message:
      "Entfernen Sie den leeren Ordnernamen (// oder ein abschließendes /)",
    description: "Validation error for empty folder names in create-file paths",
  },
  "ledgerEditor.gitFilePathNotAllowed": {
    message: "Dateien innerhalb von .git können nicht bearbeitet werden",
    description: "Validation error for reserved .git path segments",
  },
  "ledgerEditor.fileAlreadyExists": {
    message: "Eine Datei mit diesem Namen existiert bereits",
    description: "Validation error when create-file name collides",
  },
  "ledgerEditor.nameNewFileHint": {
    message:
      "Geben Sie den Namen der neuen Datei im Dateibaum ein und drücken Sie die Eingabetaste, um mit dem Schreiben zu beginnen.",
    description:
      "Shown in the editor pane while a new file is named in the Files tree, VS Code style; Enter there opens the draft",
  },
  "ledgerEditor.fileNotCreated": {
    message: "{filename} wurde nicht erstellt: {reason}",
    description:
      "Shown beside Create File when a new file could not be created, until the next try; {filename} is its name and {reason} a sentence saying why",
  },
  "ledgerEditor.creatingFile": {
    message: "Wird erstellt...",
    description: "The Create File button while the new file is being created",
  },
};

export default deCreateFile;
