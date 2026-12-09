import zhDirectoryBrowse from "../directory-browse/locales/zh";
import zhFileEditor from "../file-editor/locales/zh";
import zhCreateFile from "../create-file/locales/zh";
import zhUploadFiles from "../upload-files/locales/zh";

const zhLedgerEditor: Record<string, { message: string; description: string }> =
  {
    "ledgerEditor.fileContentsLabel": {
      message: "{path} 的内容",
      description:
        "Accessible name of the contents editor with the ledger-relative file path",
    },
    "ledgerEditor.createFile": {
      message: "创建文件",
      description: "Button label to create file",
    },
    "ledgerEditor.branchNotFound": {
      message: "此处无法使用分支“{branch}”。文件显示自 {main}。",
      description:
        "404 for a Files URL naming a branch other than the supported one (contains {branch} and {main})",
    },
    "ledgerEditor.browseMainFiles": {
      message: "浏览 {main} 中的文件",
      description:
        "Link to the Files root on the supported branch (contains {main})",
    },
    "ledgerEditor.files": {
      message: "文件",
      description: "Ledger files management",
    },
    "ledgerEditor.uploadFiles": {
      message: "上传文件",
      description: "Tooltip for upload files button",
    },
    "ledgerEditor.portableFileName": {
      message:
        '请避免使用 < > : " | ? *、{con} 或 {nul} 之类的名称、以点或空格结尾的部分，以及超过 255 字节的部分',
      description:
        "A new file name the server refuses because a Windows checkout cannot store it (w23-routine/054)",
    },
    "ledgerEditor.backslashFilePath": {
      message: "请将文件夹之间的反斜杠（\\）替换为斜杠（/）。",
      description:
        "Validation error for a backslash in a new file or upload path",
    },
    "ledgerEditor.removeUnsafePathFiles": {
      message: "请移除路径无效的文件，再上传其余文件",
      description:
        "Explains why Upload Files is disabled while staged files have invalid paths",
    },
    "ledgerEditor.fileIsNotFolder": {
      message: "{name} 是文件，不能包含其他文件",
      description:
        "A new path whose folder part is an existing file; {name} is that file",
    },
    "ledgerEditor.removeNonPortableFiles": {
      message: "要上传，请移除名称无法在 Windows 中保存的文件",
      description:
        "Explains why Upload Files is disabled while a staged file has a name Windows cannot store",
    },
    "ledgerEditor.fileExistsAs": {
      message: "此文件夹中已有名为 {name} 的同名文件",
      description:
        "A new file or upload whose name differs from an existing one only by letter case, Unicode form or an invisible character; {name} is the existing spelling",
    },
    "ledgerEditor.fileErrorCount": {
      message: "{count} 个错误",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors)",
    },
    "ledgerEditor.fileErrorCount_other": {
      message: "{count} 个错误",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors), plural form for count category other",
    },
    "ledgerEditor.newTransaction": {
      message: "新建交易",
      description:
        "Button, menu item and suggestion that start a transaction in a Beancount file, dated today",
    },
    "ledgerEditor.unsavedChangesInFiles_other": {
      message: "{count} 个文件有未保存的更改。现在离开，这些更改将会丢失。",
      description:
        "Unsaved-changes dialog text above the list of files with unsaved edits; {count} is how many. Shown with Stay and Leave without saving, plural form for count category other",
    },
  };

export default {
  ...zhDirectoryBrowse,
  ...zhFileEditor,
  ...zhCreateFile,
  ...zhUploadFiles,
  ...zhLedgerEditor,
  "ledgerEditor.addFileInclude": {
    message: "加入 {main}，使其中的记录被计入",
    description: "Label for including a new file from the entry point",
  },
  "ledgerEditor.fileNotLoaded": {
    message: "已加载的文件均未包含 {path}。其中的记录不会计入，也未经过检查。",
    description: "Warning after saving a ledger file outside the loaded files",
  },
  "ledgerEditor.addIncludeFailed": {
    message:
      "已创建 {path}，但未能将其加入 {main}。包含该文件后，其中的记录才会计入。",
    description:
      "Warning after creating a file when the separate entry point update fails",
  },
  "ledgerEditor.gitClone": {
    message: "Git 克隆",
    description: "Button for opening Git clone options",
  },
  "ledgerEditor.failedToLoadDirectory": {
    message: "加载目录内容失败",
    description: "Error shown when a ledger directory cannot load",
  },
  "ledgerEditor.fileContentEmpty": {
    message: "文件内容为空",
    description: "Empty state for a file without content",
  },
  "ledgerEditor.unableToDisplayImage": {
    message: "无法显示图像内容",
    description: "Error shown when image content cannot be displayed",
  },
  "ledgerEditor.unsupportedPreviewWithType": {
    message: "预览不支持此文件类型 ({type})",
    description: "Unsupported preview message including the file type",
  },
  "ledgerEditor.unsupportedPreview": {
    message: "该文件类型不支持预览",
    description: "Unsupported preview message without a file type",
  },
  "ledgerEditor.notUtf8Text": {
    message:
      "此文件不是 UTF-8 文本，无法在不改变其字节的情况下在这里显示或编辑。请下载后用其他程序打开。",
    description:
      "Shown instead of the editor for a text file whose bytes are not valid UTF-8",
  },
  "ledgerEditor.createFileCommit": {
    message: "创建文件 {path}",
    description: "Generated commit message for creating a file",
  },
  "ledgerEditor.updateFileCommit": {
    message: "更新文件 {path}",
    description: "Generated commit message for updating a file",
  },
  "ledgerEditor.deleteFileCommit": {
    message: "删除文件 {path}",
    description: "Generated commit message for deleting a file",
  },
  "ledgerEditor.folderNamesChecking": {
    message: "正在检查此文件夹中已有的名称…",
    description:
      "Shown while a create or upload form waits for the target folder's existing names before allowing the write",
  },
  "ledgerEditor.folderNamesFailed": {
    message: "无法检查此文件夹中已有的名称。",
    description:
      "Shown with Try Again when reading the target folder's existing names failed, so a name clash cannot be ruled out",
  },
};
