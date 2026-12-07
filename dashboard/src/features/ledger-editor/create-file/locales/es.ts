const esCreateFile: Record<string, { message: string; description: string }> = {
  "ledgerEditor.nameYourFile": {
    message: "Nombre your file...",
    description: "Placeholder for file name input",
  },
  "ledgerEditor.invalidFilePath": {
    message: "Introduce una ruta de archivo válida sin segmentos . o ..",
    description: "Validation error for unsafe create-file paths",
  },
  "ledgerEditor.emptyFilePathSegment": {
    message: "Elimina el nombre de carpeta vacío (// o una / al final)",
    description: "Validation error for empty folder names in create-file paths",
  },
  "ledgerEditor.gitFilePathNotAllowed": {
    message: "Los archivos dentro de .git no se pueden editar",
    description: "Validation error for reserved .git path segments",
  },
  "ledgerEditor.fileAlreadyExists": {
    message: "Ya existe un archivo con este nombre",
    description: "Validation error when create-file name collides",
  },
  "ledgerEditor.nameNewFileHint": {
    message:
      "Escribe el nombre del archivo nuevo en el árbol de archivos y pulsa Intro para empezar a escribir.",
    description:
      "Shown in the editor pane while a new file is named in the Files tree, VS Code style; Enter there opens the draft",
  },
  "ledgerEditor.fileNotCreated": {
    message: "{filename} no se creó: {reason}",
    description:
      "Shown beside Create File when a new file could not be created, until the next try; {filename} is its name and {reason} a sentence saying why",
  },
  "ledgerEditor.creatingFile": {
    message: "Creando...",
    description: "The Create File button while the new file is being created",
  },
};

export default esCreateFile;
