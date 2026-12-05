const nlCreateFile: Record<string, { message: string; description: string }> = {
  "ledgerEditor.nameYourFile": {
    message: "Naam your file...",
    description: "Placeholder for file name input",
  },
  "ledgerEditor.invalidFilePath": {
    message: "Voer een geldig bestandspad in zonder . of .. segmenten",
    description: "Validation error for unsafe create-file paths",
  },
  "ledgerEditor.emptyFilePathSegment": {
    message: "Verwijder de lege mapnaam (// of een / aan het einde)",
    description: "Validation error for empty folder names in create-file paths",
  },
  "ledgerEditor.gitFilePathNotAllowed": {
    message: "Bestanden in .git kunnen niet worden bewerkt",
    description: "Validation error for reserved .git path segments",
  },
  "ledgerEditor.fileAlreadyExists": {
    message: "Er bestaat al een bestand met deze naam",
    description: "Validation error when create-file name collides",
  },
  "ledgerEditor.nameNewFileHint": {
    message:
      "Typ de naam van het nieuwe bestand in de bestandsboom en druk op Enter om te beginnen met schrijven.",
    description:
      "Shown in the editor pane while a new file is named in the Files tree, VS Code style; Enter there opens the draft",
  },
  "ledgerEditor.fileNotCreated": {
    message: "{filename} is niet aangemaakt: {reason}",
    description:
      "Shown beside Create File when a new file could not be created, until the next try; {filename} is its name and {reason} a sentence saying why",
  },
  "ledgerEditor.creatingFile": {
    message: "Bezig met aanmaken...",
    description: "The Create File button while the new file is being created",
  },
};

export default nlCreateFile;
