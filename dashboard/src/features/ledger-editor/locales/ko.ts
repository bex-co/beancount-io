import koDirectoryBrowse from "../directory-browse/locales/ko";
import koFileEditor from "../file-editor/locales/ko";
import koCreateFile from "../create-file/locales/ko";
import koUploadFiles from "../upload-files/locales/ko";

const koLedgerEditor: Record<string, { message: string; description: string }> =
  {
    "ledgerEditor.fileContentsLabel": {
      message: "{path}의 내용",
      description:
        "Accessible name of the contents editor with the ledger-relative file path",
    },
    "ledgerEditor.createFile": {
      message: "파일 생성",
      description: "Button label to create file",
    },
    "ledgerEditor.branchNotFound": {
      message:
        "브랜치 “{branch}”은(는) 여기에서 사용할 수 없습니다. 파일은 {main}에서 표시됩니다.",
      description:
        "404 for a Files URL naming a branch other than the supported one (contains {branch} and {main})",
    },
    "ledgerEditor.browseMainFiles": {
      message: "{main}의 파일 보기",
      description:
        "Link to the Files root on the supported branch (contains {main})",
    },
    "ledgerEditor.files": {
      message: "파일",
      description: "Ledger files management",
    },
    "ledgerEditor.uploadFiles": {
      message: "파일 업로드",
      description: "Button label to upload files",
    },
    "ledgerEditor.portableFileName": {
      message:
        '< > : " | ? *, {con}이나 {nul} 같은 이름, 마침표나 공백으로 끝나는 부분, 255바이트를 넘는 부분은 피하세요',
      description:
        "A new file name the server refuses because a Windows checkout cannot store it (w23-routine/054)",
    },
    "ledgerEditor.backslashFilePath": {
      message: "폴더 사이의 역슬래시(\\)를 슬래시(/)로 바꾸세요.",
      description:
        "Validation error for a backslash in a new file or upload path",
    },
    "ledgerEditor.removeUnsafePathFiles": {
      message: "업로드하려면 경로가 올바르지 않은 파일을 목록에서 제거하세요",
      description:
        "Explains why Upload Files is disabled while staged files have invalid paths",
    },
    "ledgerEditor.fileIsNotFolder": {
      message: "{name}은(는) 파일이므로 다른 파일을 담을 수 없습니다",
      description:
        "A new path whose folder part is an existing file; {name} is that file",
    },
    "ledgerEditor.removeNonPortableFiles": {
      message:
        "업로드하려면 Windows에서 저장할 수 없는 이름의 파일을 제거하세요",
      description:
        "Explains why Upload Files is disabled while a staged file has a name Windows cannot store",
    },
    "ledgerEditor.fileExistsAs": {
      message: "이 폴더에 {name}(으)로 이미 있습니다",
      description:
        "A new file or upload whose name differs from an existing one only by letter case, Unicode form or an invisible character; {name} is the existing spelling",
    },
    "ledgerEditor.fileErrorCount": {
      message: "오류 {count}개",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors)",
    },
    "ledgerEditor.fileErrorCount_other": {
      message: "오류 {count}개",
      description:
        "Count of ledger errors in a file or folder, read with its Files tree row, folder row or the editor's error list ({count} errors), plural form for count category other",
    },
    "ledgerEditor.newTransaction": {
      message: "새 거래",
      description:
        "Button, menu item and suggestion that start a transaction in a Beancount file, dated today",
    },
    "ledgerEditor.unsavedChangesInFiles_other": {
      message:
        "파일 {count}개에 저장되지 않은 변경 사항이 있습니다. 지금 떠나면 변경 사항이 손실됩니다.",
      description:
        "Unsaved-changes dialog text above the list of files with unsaved edits; {count} is how many. Shown with Stay and Leave without saving, plural form for count category other",
    },
  };

export default {
  ...koDirectoryBrowse,
  ...koFileEditor,
  ...koCreateFile,
  ...koUploadFiles,
  ...koLedgerEditor,
  "ledgerEditor.addFileInclude": {
    message: "기록이 집계되도록 {main}에 추가",
    description: "Label for including a new file from the entry point",
  },
  "ledgerEditor.fileNotLoaded": {
    message:
      "불러온 파일에 {path}가 포함되어 있지 않습니다. 이 파일의 기록은 집계되지 않으며 검사도 이루어지지 않았습니다.",
    description: "Warning after saving a ledger file outside the loaded files",
  },
  "ledgerEditor.addIncludeFailed": {
    message:
      "{path} 파일을 만들었지만 {main}에 추가할 수 없었습니다. 파일이 포함되기 전까지는 기록이 집계되지 않습니다.",
    description:
      "Warning after creating a file when the separate entry point update fails",
  },
  "ledgerEditor.gitClone": {
    message: "Git 복제",
    description: "Button for opening Git clone options",
  },
  "ledgerEditor.failedToLoadDirectory": {
    message: "디렉터리 내용을 로드하지 못했습니다.",
    description: "Error shown when a ledger directory cannot load",
  },
  "ledgerEditor.fileContentEmpty": {
    message: "파일 내용이 비어 있습니다.",
    description: "Empty state for a file without content",
  },
  "ledgerEditor.unableToDisplayImage": {
    message: "이미지 콘텐츠를 표시할 수 없습니다",
    description: "Error shown when image content cannot be displayed",
  },
  "ledgerEditor.unsupportedPreviewWithType": {
    message: "이 파일 형식({type})은 미리보기가 지원되지 않습니다.",
    description: "Unsupported preview message including the file type",
  },
  "ledgerEditor.unsupportedPreview": {
    message: "이 파일 형식은 미리보기가 지원되지 않습니다.",
    description: "Unsupported preview message without a file type",
  },
  "ledgerEditor.notUtf8Text": {
    message:
      "이 파일은 UTF-8 텍스트가 아니어서 바이트를 바꾸지 않고는 여기서 표시하거나 편집할 수 없습니다. 다운로드해서 다른 프로그램에서 여세요.",
    description:
      "Shown instead of the editor for a text file whose bytes are not valid UTF-8",
  },
  "ledgerEditor.createFileCommit": {
    message: "파일 만들기 {path}",
    description: "Generated commit message for creating a file",
  },
  "ledgerEditor.updateFileCommit": {
    message: "업데이트 파일 {path}",
    description: "Generated commit message for updating a file",
  },
  "ledgerEditor.deleteFileCommit": {
    message: "파일 삭제 {path}",
    description: "Generated commit message for deleting a file",
  },
  "ledgerEditor.folderNamesChecking": {
    message: "이 폴더에 이미 있는 이름을 확인하는 중…",
    description:
      "Shown while a create or upload form waits for the target folder's existing names before allowing the write",
  },
  "ledgerEditor.folderNamesFailed": {
    message: "이 폴더에 이미 있는 이름을 확인하지 못했습니다.",
    description:
      "Shown with Try Again when reading the target folder's existing names failed, so a name clash cannot be ruled out",
  },
};
