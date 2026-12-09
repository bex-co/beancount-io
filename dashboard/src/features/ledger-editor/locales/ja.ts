import jaDirectoryBrowse from "../directory-browse/locales/ja";
import jaFileEditor from "../file-editor/locales/ja";
import jaCreateFile from "../create-file/locales/ja";
import jaUploadFiles from "../upload-files/locales/ja";

const jaLedgerEditor: Record<string, { message: string; description: string }> =
  {
    "ledgerEditor.fileContentsLabel": {
      message: "{path} の内容",
      description:
        "Accessible name of the contents editor with the ledger-relative file path",
    },
    "ledgerEditor.createFile": {
      message: "ファイルを作成",
      description: "Button label to create file",
    },
    "ledgerEditor.branchNotFound": {
      message:
        "ブランチ「{branch}」はここでは利用できません。ファイルは {main} から表示されます。",
      description:
        "404 for a Files URL naming a branch other than the supported one (contains {branch} and {main})",
    },
    "ledgerEditor.browseMainFiles": {
      message: "{main} のファイルを表示",
      description:
        "Link to the Files root on the supported branch (contains {main})",
    },
    "ledgerEditor.files": {
      message: "ファイル",
      description: "Ledger files management",
    },
    "ledgerEditor.uploadFiles": {
      message: "ファイルをアップロード",
      description: "Button label to upload files",
    },
    "ledgerEditor.portableFileName": {
      message:
        '< > : " | ? *、{con} や {nul} のような名前、ドットや空白で終わる部分、255 バイトを超える部分は使えません',
      description:
        "A new file name the server refuses because a Windows checkout cannot store it (w23-routine/054)",
    },
    "ledgerEditor.backslashFilePath": {
      message:
        "フォルダーを区切るバックスラッシュ（\\）はスラッシュ（/）に置き換えてください。",
      description:
        "Validation error for a backslash in a new file or upload path",
    },
    "ledgerEditor.removeUnsafePathFiles": {
      message:
        "アップロードするには、パスが無効なファイルを選択から外してください",
      description:
        "Explains why Upload Files is disabled while staged files have invalid paths",
    },
    "ledgerEditor.fileIsNotFolder": {
      message: "{name} はファイルのため、ほかのファイルを入れられません",
      description:
        "A new path whose folder part is an existing file; {name} is that file",
    },
    "ledgerEditor.removeNonPortableFiles": {
      message:
        "アップロードするには、Windows が保存できない名前のファイルを外してください",
      description:
        "Explains why Upload Files is disabled while a staged file has a name Windows cannot store",
    },
    "ledgerEditor.fileExistsAs": {
      message: "このフォルダーに {name} として既に存在します",
      description:
        "A new file or upload whose name differs from an existing one only by letter case, Unicode form or an invisible character; {name} is the existing spelling",
    },
    "ledgerEditor.fileErrorCount": {
      message: "{count} 件のエラー",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors)",
    },
    "ledgerEditor.fileErrorCount_other": {
      message: "{count} 件のエラー",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors), plural form for count category other",
    },
    "ledgerEditor.newTransaction": {
      message: "新しい取引",
      description:
        "Button, menu item and suggestion that start a transaction in a Beancount file, dated today",
    },
    "ledgerEditor.unsavedChangesInFiles_other": {
      message:
        "{count} 件のファイルに未保存の変更があります。今移動すると、変更は失われます。",
      description:
        "Unsaved-changes dialog text above the list of files with unsaved edits; {count} is how many. Shown with Stay and Leave without saving, plural form for count category other",
    },
  };

export default {
  ...jaDirectoryBrowse,
  ...jaFileEditor,
  ...jaCreateFile,
  ...jaUploadFiles,
  ...jaLedgerEditor,
  "ledgerEditor.addFileInclude": {
    message: "記録が集計されるように {main} に追加する",
    description: "Label for including a new file from the entry point",
  },
  "ledgerEditor.fileNotLoaded": {
    message:
      "読み込まれたファイルに {path} が含まれていません。このファイルの記録は集計されず、検証も行われていません。",
    description: "Warning after saving a ledger file outside the loaded files",
  },
  "ledgerEditor.addIncludeFailed": {
    message:
      "{path} は作成されましたが、{main} に追加できませんでした。このファイルが含まれるまで、記録は集計されません。",
    description:
      "Warning after creating a file when the separate entry point update fails",
  },
  "ledgerEditor.gitClone": {
    message: "Git クローン",
    description: "Button for opening Git clone options",
  },
  "ledgerEditor.failedToLoadDirectory": {
    message: "ディレクトリの内容をロードできませんでした",
    description: "Error shown when a ledger directory cannot load",
  },
  "ledgerEditor.fileContentEmpty": {
    message: "ファイルの内容が空です",
    description: "Empty state for a file without content",
  },
  "ledgerEditor.unableToDisplayImage": {
    message: "画像コンテンツを表示できません",
    description: "Error shown when image content cannot be displayed",
  },
  "ledgerEditor.unsupportedPreviewWithType": {
    message:
      "このファイル タイプ ({type}) はプレビューではサポートされていません",
    description: "Unsupported preview message including the file type",
  },
  "ledgerEditor.unsupportedPreview": {
    message: "このファイル タイプはプレビューではサポートされていません",
    description: "Unsupported preview message without a file type",
  },
  "ledgerEditor.notUtf8Text": {
    message:
      "このファイルは UTF-8 テキストではないため、バイトを変更せずにここで表示・編集することはできません。ダウンロードして別のアプリで開いてください。",
    description:
      "Shown instead of the editor for a text file whose bytes are not valid UTF-8",
  },
  "ledgerEditor.createFileCommit": {
    message: "ファイル {path} を作成します",
    description: "Generated commit message for creating a file",
  },
  "ledgerEditor.updateFileCommit": {
    message: "ファイル {path} を更新します",
    description: "Generated commit message for updating a file",
  },
  "ledgerEditor.deleteFileCommit": {
    message: "ファイル {path} を削除します",
    description: "Generated commit message for deleting a file",
  },
  "ledgerEditor.folderNamesChecking": {
    message: "このフォルダーにある名前を確認しています…",
    description:
      "Shown while a create or upload form waits for the target folder's existing names before allowing the write",
  },
  "ledgerEditor.folderNamesFailed": {
    message: "このフォルダーにある名前を確認できませんでした。",
    description:
      "Shown with Try Again when reading the target folder's existing names failed, so a name clash cannot be ruled out",
  },
};
