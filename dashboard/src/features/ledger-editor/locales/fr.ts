import frDirectoryBrowse from "../directory-browse/locales/fr";
import frFileEditor from "../file-editor/locales/fr";
import frCreateFile from "../create-file/locales/fr";
import frUploadFiles from "../upload-files/locales/fr";

const frLedgerEditor: Record<string, { message: string; description: string }> =
  {
    "ledgerEditor.fileContentsLabel": {
      message: "Contenu de {path}",
      description:
        "Accessible name of the contents editor with the ledger-relative file path",
    },
    "ledgerEditor.createFile": {
      message: "Créer un fichier",
      description: "Button label to create file",
    },
    "ledgerEditor.branchNotFound": {
      message:
        "La branche « {branch} » n'est pas disponible ici. Les fichiers sont affichés depuis {main}.",
      description:
        "404 for a Files URL naming a branch other than the supported one (contains {branch} and {main})",
    },
    "ledgerEditor.browseMainFiles": {
      message: "Parcourir les fichiers de {main}",
      description:
        "Link to the Files root on the supported branch (contains {main})",
    },
    "ledgerEditor.files": {
      message: "Fichiers",
      description: "Ledger files management",
    },
    "ledgerEditor.uploadFiles": {
      message: "Téléverser des fichiers",
      description: "Tooltip for upload files button",
    },
    "ledgerEditor.portableFileName": {
      message:
        'Évitez < > : " | ? *, les noms comme {con} ou {nul}, une partie finissant par un point ou une espace, et les parties de plus de 255 octets',
      description:
        "A new file name the server refuses because a Windows checkout cannot store it (w23-routine/054)",
    },
    "ledgerEditor.backslashFilePath": {
      message:
        "Remplacez les barres obliques inverses (\\) entre les dossiers par des barres obliques (/).",
      description:
        "Validation error for a backslash in a new file or upload path",
    },
    "ledgerEditor.removeUnsafePathFiles": {
      message:
        "Retirez les fichiers dont le chemin est invalide pour lancer l’envoi",
      description:
        "Explains why Upload Files is disabled while staged files have invalid paths",
    },
    "ledgerEditor.fileIsNotFolder": {
      message:
        "{name} est un fichier : il ne peut pas contenir d’autres fichiers",
      description:
        "A new path whose folder part is an existing file; {name} is that file",
    },
    "ledgerEditor.removeNonPortableFiles": {
      message:
        "Retirez les fichiers dont Windows ne peut pas enregistrer le nom pour les envoyer",
      description:
        "Explains why Upload Files is disabled while a staged file has a name Windows cannot store",
    },
    "ledgerEditor.fileExistsAs": {
      message: "Existe déjà dans ce dossier sous le nom {name}",
      description:
        "A new file or upload whose name differs from an existing one only by letter case, Unicode form or an invisible character; {name} is the existing spelling",
    },
    "ledgerEditor.fileErrorCount": {
      message: "{count} erreurs",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors)",
    },
    "ledgerEditor.fileErrorCount_one": {
      message: "{count} erreur",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors), plural form for count category one",
    },
    "ledgerEditor.fileErrorCount_many": {
      message: "{count} erreurs",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors), plural form for count category many",
    },
    "ledgerEditor.fileErrorCount_other": {
      message: "{count} erreurs",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors), plural form for count category other",
    },
    "ledgerEditor.newTransaction": {
      message: "Nouvelle transaction",
      description:
        "Button, menu item and suggestion that start a transaction in a Beancount file, dated today",
    },
    "ledgerEditor.unsavedChangesInFiles_one": {
      message:
        "{count} fichier contient des modifications non enregistrées. Si vous partez maintenant, elles seront perdues.",
      description:
        "Unsaved-changes dialog text above the list of files with unsaved edits; {count} is how many. Shown with Stay and Leave without saving, plural form for count category one",
    },
    "ledgerEditor.unsavedChangesInFiles_many": {
      message:
        "{count} de fichiers contiennent des modifications non enregistrées. Si vous partez maintenant, elles seront perdues.",
      description:
        "Unsaved-changes dialog text above the list of files with unsaved edits; {count} is how many. Shown with Stay and Leave without saving, plural form for count category many",
    },
    "ledgerEditor.unsavedChangesInFiles_other": {
      message:
        "{count} fichiers contiennent des modifications non enregistrées. Si vous partez maintenant, elles seront perdues.",
      description:
        "Unsaved-changes dialog text above the list of files with unsaved edits; {count} is how many. Shown with Stay and Leave without saving, plural form for count category other",
    },
  };

export default {
  ...frDirectoryBrowse,
  ...frFileEditor,
  ...frCreateFile,
  ...frUploadFiles,
  ...frLedgerEditor,
  "ledgerEditor.addFileInclude": {
    message: "Ajouter à {main} pour que ses écritures soient prises en compte",
    description: "Label for including a new file from the entry point",
  },
  "ledgerEditor.fileNotLoaded": {
    message:
      "Aucun fichier chargé n’inclut {path}. Ses écritures ne sont pas prises en compte et n’ont pas été vérifiées.",
    description: "Warning after saving a ledger file outside the loaded files",
  },
  "ledgerEditor.addIncludeFailed": {
    message:
      "{path} a été créé, mais n’a pas pu être ajouté à {main}. Ses écritures ne seront prises en compte qu’une fois le fichier inclus.",
    description:
      "Warning after creating a file when the separate entry point update fails",
  },
  "ledgerEditor.gitClone": {
    message: "Cloner Git",
    description: "Button for opening Git clone options",
  },
  "ledgerEditor.failedToLoadDirectory": {
    message: "Échec du chargement du contenu du répertoire",
    description: "Error shown when a ledger directory cannot load",
  },
  "ledgerEditor.fileContentEmpty": {
    message: "Le contenu du fichier est vide",
    description: "Empty state for a file without content",
  },
  "ledgerEditor.unableToDisplayImage": {
    message: "Impossible d'afficher le contenu de l'image",
    description: "Error shown when image content cannot be displayed",
  },
  "ledgerEditor.unsupportedPreviewWithType": {
    message:
      "Ce type de fichier ({type}) n'est pas pris en charge pour l'aperçu",
    description: "Unsupported preview message including the file type",
  },
  "ledgerEditor.unsupportedPreview": {
    message: "Ce type de fichier n'est pas pris en charge pour l'aperçu",
    description: "Unsupported preview message without a file type",
  },
  "ledgerEditor.notUtf8Text": {
    message:
      "Ce fichier n'est pas du texte UTF-8 : il ne peut pas être affiché ni modifié ici sans changer ses octets. Téléchargez-le pour l'ouvrir ailleurs.",
    description:
      "Shown instead of the editor for a text file whose bytes are not valid UTF-8",
  },
  "ledgerEditor.createFileCommit": {
    message: "Créer le fichier {path}",
    description: "Generated commit message for creating a file",
  },
  "ledgerEditor.updateFileCommit": {
    message: "Mettre à jour le fichier {path}",
    description: "Generated commit message for updating a file",
  },
  "ledgerEditor.deleteFileCommit": {
    message: "Supprimer le fichier {path}",
    description: "Generated commit message for deleting a file",
  },
  "ledgerEditor.folderNamesChecking": {
    message: "Vérification des noms déjà présents dans ce dossier…",
    description:
      "Shown while a create or upload form waits for the target folder's existing names before allowing the write",
  },
  "ledgerEditor.folderNamesFailed": {
    message: "Impossible de vérifier les noms déjà présents dans ce dossier.",
    description:
      "Shown with Try Again when reading the target folder's existing names failed, so a name clash cannot be ruled out",
  },
};
