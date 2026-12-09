import esDirectoryBrowse from "../directory-browse/locales/es";
import esFileEditor from "../file-editor/locales/es";
import esCreateFile from "../create-file/locales/es";
import esUploadFiles from "../upload-files/locales/es";

const esLedgerEditor: Record<string, { message: string; description: string }> =
  {
    "ledgerEditor.fileContentsLabel": {
      message: "Contenido de {path}",
      description:
        "Accessible name of the contents editor with the ledger-relative file path",
    },
    "ledgerEditor.createFile": {
      message: "Crear archivo",
      description: "Button label to create file",
    },
    "ledgerEditor.branchNotFound": {
      message:
        "La rama «{branch}» no está disponible aquí. Los archivos se muestran desde {main}.",
      description:
        "404 for a Files URL naming a branch other than the supported one (contains {branch} and {main})",
    },
    "ledgerEditor.browseMainFiles": {
      message: "Explorar archivos en {main}",
      description:
        "Link to the Files root on the supported branch (contains {main})",
    },
    "ledgerEditor.files": {
      message: "Archivos",
      description: "Ledger files management",
    },
    "ledgerEditor.uploadFiles": {
      message: "Cargar archivos",
      description: "Tooltip for upload files button",
    },
    "ledgerEditor.portableFileName": {
      message:
        'Evita < > : " | ? *, nombres como {con} o {nul}, una parte que termine en punto o espacio y partes de más de 255 bytes',
      description:
        "A new file name the server refuses because a Windows checkout cannot store it (w23-routine/054)",
    },
    "ledgerEditor.backslashFilePath": {
      message:
        "Reemplaza las barras inversas (\\) entre carpetas por barras diagonales (/).",
      description:
        "Validation error for a backslash in a new file or upload path",
    },
    "ledgerEditor.removeUnsafePathFiles": {
      message: "Quita los archivos con rutas no válidas para subir los demás",
      description:
        "Explains why Upload Files is disabled while staged files have invalid paths",
    },
    "ledgerEditor.fileIsNotFolder": {
      message: "{name} es un archivo, así que no puede contener otros archivos",
      description:
        "A new path whose folder part is an existing file; {name} is that file",
    },
    "ledgerEditor.removeNonPortableFiles": {
      message:
        "Quita los archivos cuyos nombres Windows no puede guardar para subirlos",
      description:
        "Explains why Upload Files is disabled while a staged file has a name Windows cannot store",
    },
    "ledgerEditor.fileExistsAs": {
      message: "Ya existe en esta carpeta como {name}",
      description:
        "A new file or upload whose name differs from an existing one only by letter case, Unicode form or an invisible character; {name} is the existing spelling",
    },
    "ledgerEditor.fileErrorCount": {
      message: "{count} errores",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors)",
    },
    "ledgerEditor.fileErrorCount_one": {
      message: "{count} error",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors), plural form for count category one",
    },
    "ledgerEditor.fileErrorCount_many": {
      message: "{count} errores",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors), plural form for count category many",
    },
    "ledgerEditor.fileErrorCount_other": {
      message: "{count} errores",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors), plural form for count category other",
    },
    "ledgerEditor.newTransaction": {
      message: "Nueva transacción",
      description:
        "Button, menu item and suggestion that start a transaction in a Beancount file, dated today",
    },
    "ledgerEditor.unsavedChangesInFiles_one": {
      message:
        "{count} archivo tiene cambios sin guardar. Si sales ahora, se perderán.",
      description:
        "Unsaved-changes dialog text above the list of files with unsaved edits; {count} is how many. Shown with Stay and Leave without saving, plural form for count category one",
    },
    "ledgerEditor.unsavedChangesInFiles_many": {
      message:
        "{count} de archivos tienen cambios sin guardar. Si sales ahora, se perderán.",
      description:
        "Unsaved-changes dialog text above the list of files with unsaved edits; {count} is how many. Shown with Stay and Leave without saving, plural form for count category many",
    },
    "ledgerEditor.unsavedChangesInFiles_other": {
      message:
        "{count} archivos tienen cambios sin guardar. Si sales ahora, se perderán.",
      description:
        "Unsaved-changes dialog text above the list of files with unsaved edits; {count} is how many. Shown with Stay and Leave without saving, plural form for count category other",
    },
  };

export default {
  ...esDirectoryBrowse,
  ...esFileEditor,
  ...esCreateFile,
  ...esUploadFiles,
  ...esLedgerEditor,
  "ledgerEditor.addFileInclude": {
    message: "Añadir a {main} para que sus asientos cuenten",
    description: "Label for including a new file from the entry point",
  },
  "ledgerEditor.fileNotLoaded": {
    message:
      "Ningún archivo cargado incluye {path}. Sus asientos no cuentan y no se han comprobado.",
    description: "Warning after saving a ledger file outside the loaded files",
  },
  "ledgerEditor.addIncludeFailed": {
    message:
      "Se creó {path}, pero no se pudo añadir a {main}. Sus asientos no contarán hasta que se incluya el archivo.",
    description:
      "Warning after creating a file when the separate entry point update fails",
  },
  "ledgerEditor.gitClone": {
    message: "Clon de Git",
    description: "Button for opening Git clone options",
  },
  "ledgerEditor.failedToLoadDirectory": {
    message: "No se pudo cargar el contenido del directorio",
    description: "Error shown when a ledger directory cannot load",
  },
  "ledgerEditor.fileContentEmpty": {
    message: "El contenido del archivo está vacío.",
    description: "Empty state for a file without content",
  },
  "ledgerEditor.unableToDisplayImage": {
    message: "No se puede mostrar el contenido de la imagen",
    description: "Error shown when image content cannot be displayed",
  },
  "ledgerEditor.unsupportedPreviewWithType": {
    message:
      "Este tipo de archivo ({type}) no es compatible con la vista previa",
    description: "Unsupported preview message including the file type",
  },
  "ledgerEditor.unsupportedPreview": {
    message: "Este tipo de archivo no es compatible con la vista previa",
    description: "Unsupported preview message without a file type",
  },
  "ledgerEditor.notUtf8Text": {
    message:
      "Este archivo no es texto UTF-8, así que no se puede mostrar ni editar aquí sin cambiar sus bytes. Descárgalo para abrirlo en otro programa.",
    description:
      "Shown instead of the editor for a text file whose bytes are not valid UTF-8",
  },
  "ledgerEditor.createFileCommit": {
    message: "Crear archivo {path}",
    description: "Generated commit message for creating a file",
  },
  "ledgerEditor.updateFileCommit": {
    message: "Actualizar archivo {path}",
    description: "Generated commit message for updating a file",
  },
  "ledgerEditor.deleteFileCommit": {
    message: "Eliminar archivo {path}",
    description: "Generated commit message for deleting a file",
  },
  "ledgerEditor.folderNamesChecking": {
    message: "Comprobando los nombres que ya hay en esta carpeta…",
    description:
      "Shown while a create or upload form waits for the target folder's existing names before allowing the write",
  },
  "ledgerEditor.folderNamesFailed": {
    message: "No se pudieron comprobar los nombres que ya hay en esta carpeta.",
    description:
      "Shown with Try Again when reading the target folder's existing names failed, so a name clash cannot be ruled out",
  },
};
