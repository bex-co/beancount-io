const koFileEditor: Record<string, { message: string; description: string }> = {
  "ledgerEditor.rootFileCannotBeDeleted": {
    message: "{filename}은 원장의 루트 파일이므로 삭제할 수 없습니다",
    description:
      "Why Delete is unavailable for the ledger's root file, which the server refuses to delete; {filename} is main.bean",
  },
  "ledgerEditor.fileDownloadFailed": {
    message: "{filename} 다운로드를 준비할 수 없습니다. 다시 시도해 주세요.",
    description:
      "Error toast when the browser could not generate a file's local download; the file is unchanged and Download can be tried again. {filename} is the file's name",
  },
  "ledgerEditor.alignAmounts": {
    message: "금액 정렬",
    description: "Menu item to align amounts in editor",
  },
  "ledgerEditor.deleteFileConfirmation": {
    message:
      '"{filename}"을(를) 삭제하시겠습니까? 이 작업은 되돌릴 수 없습니다.',
    description:
      "Confirmation message for file deletion (contains {filename} placeholder)",
  },
  "ledgerEditor.deleteFileTitle": {
    message: "파일 삭제",
    description: "Dialog title for file deletion",
  },
  "ledgerEditor.deleteFileIncluded": {
    message:
      '"{filename}" 파일은 {includers}에서 포함됩니다. 포함을 제거하고 파일을 삭제할까요? 이 작업은 되돌릴 수 없습니다.',
    description:
      "Confirmation shown when a file other ledger files still include is deleted; {filename} is the file, {includers} the files that include it",
  },
  "ledgerEditor.deleteFileRemoveInclude": {
    message: "포함 제거 후 삭제",
    description:
      "Button that deletes a file and also removes the include lines that point at it",
  },
  "ledgerEditor.failedToLoadFileContent": {
    message: "파일 내용 불러오기 실패",
    description: "Error message when file content fails to load",
  },
  "ledgerEditor.fileNotFound": {
    message: "파일을 찾을 수 없음: {path}",
    description: "원장 파일 경로가 없을 때 메시지({path} 포함)",
  },
  "ledgerEditor.browseParentDirectory": {
    message: "상위 디렉터리 열기",
    description: "없는 파일 이후 상위 Files 디렉터리를 여는 버튼",
  },
  "ledgerEditor.fileDeletedSuccess": {
    message: "파일이 성공적으로 삭제되었습니다",
    description: "Success message when file is deleted",
  },
  "ledgerEditor.fileSavedSuccess": {
    message: "파일이 성공적으로 저장되었습니다",
    description: "Success message when file is saved",
  },
  "ledgerEditor.saveConflict": {
    message:
      "파일을 연 뒤에 이 파일이 변경되어 편집 내용이 저장되지 않았습니다. 편집 내용을 복사한 다음 최신 버전을 불러와 그곳에 적용하세요.",
    description:
      "Inline notice when a file save was refused because another write changed the file since it was opened",
  },
  "ledgerEditor.fileDeletedElsewhere": {
    message:
      "파일을 연 뒤에 이 파일이 삭제되거나 이동되어 편집 내용이 저장되지 않았습니다. 편집 내용을 복사하거나 같은 경로에 새 파일로 저장하세요.",
    description:
      "Inline notice in the file editor when the open file was deleted or moved elsewhere (another tab, a collaborator or an agent) while it had an unsaved edit; Copy my edit and Save as new file follow",
  },
  "ledgerEditor.saveAsNewFile": {
    message: "새 파일로 저장",
    description:
      "Creates the deleted file again at the same path with the unsaved edit",
  },
  "ledgerEditor.copyMyEdit": {
    message: "내 편집 내용 복사",
    description:
      "Copies the unsaved file edit to the clipboard, after a conflicting save or when the file is gone",
  },
  "ledgerEditor.loadLatest": {
    message: "최신 버전 불러오기",
    description:
      "Opens a confirmation to replace the unsaved edit with the file's latest revision",
  },
  "ledgerEditor.loadLatestTitle": {
    message: "편집 내용을 최신 버전으로 바꿀까요?",
    description:
      "Title of the confirmation before replacing the unsaved edit with the latest revision",
  },
  "ledgerEditor.loadLatestDescription": {
    message:
      "편집기에 현재 상태의 파일이 표시됩니다. 복사하지 않았다면 저장하지 않은 편집 내용은 사라집니다.",
    description:
      "Explains that loading the latest revision replaces the unsaved edit",
  },
  "ledgerEditor.loadLatestConfirm": {
    message: "내 편집 내용 바꾸기",
    description: "Confirms replacing the unsaved edit with the latest revision",
  },
  "ledgerEditor.foldAll": {
    message: "모두 접기",
    description: "Menu item to fold all sections in editor",
  },
  "ledgerEditor.leaveWithoutSaving": {
    message: "저장하지 않고 떠나기",
    description: "Button to leave page without saving changes",
  },
  "ledgerEditor.loadingFileContent": {
    message: "파일 내용 불러오는 중...",
    description: "Loading message while fetching file content",
  },
  "ledgerEditor.stay": {
    message: "머물기",
    description: "Button to stay on current page with unsaved changes",
  },
  "ledgerEditor.toggleComment": {
    message: "주석 전환",
    description: "Menu item to toggle comment in editor",
  },
  "ledgerEditor.unfoldAll": {
    message: "모두 펼치기",
    description: "Menu item to unfold all sections in editor",
  },
  "ledgerEditor.unsavedChanges": {
    message: "저장되지 않은 변경 사항",
    description: "Dialog title for unsaved changes warning",
  },
  "ledgerEditor.unsavedChangesMessage": {
    message:
      "저장되지 않은 변경 사항이 있습니다. 정말 떠나시겠습니까? 변경 사항이 손실됩니다.",
    description: "Warning message about losing unsaved changes",
  },
  "ledgerEditor.unsupportedFileFormat": {
    message: "지원되지 않는 파일 형식",
    description: "Message shown for files that cannot be displayed",
  },
  "ledgerEditor.unsavedChangesInFile": {
    message:
      "{filename}의 변경 사항이 저장되지 않았습니다. 지금 떠나면 변경 사항이 손실됩니다.",
    description:
      "Unsaved-changes dialog text naming the open file; {filename} is its name. Shown with Stay and Leave without saving",
  },
  "ledgerEditor.saved": {
    message: "저장됨",
    description:
      "State of the file editor's Save button when there is nothing left to save; also read out once a save lands",
  },
  "ledgerEditor.doneEditing": {
    message: "완료",
    description:
      "Button on touch screens that stops editing a file and goes back to reading it",
  },
  "ledgerEditor.discardChanges": {
    message: "변경 사항 버리기",
    description:
      "Menu item and confirm button that drop a file's unsaved edits and put its saved text back",
  },
  "ledgerEditor.discardChangesTitle": {
    message: "변경 사항을 버릴까요?",
    description:
      "Title of the question asked before a file's unsaved edits are dropped",
  },
  "ledgerEditor.discardChangesDescription": {
    message: "마지막 저장 이후 {filename}에서 변경한 내용이 손실됩니다.",
    description:
      "Says which edits are lost; {filename} is the open file's name. Shown with Keep editing and Discard Changes",
  },
  "ledgerEditor.leaveEditorHint": {
    message: "편집기에서 나가려면 Esc를 누른 다음 Tab을 누르세요.",
    description:
      "Read by a screen reader with the file editor, where Tab indents: how the keyboard leaves it",
  },
  "ledgerEditor.tabLeavesEditor": {
    message: "이제 Tab을 누르면 편집기에서 나갑니다",
    description:
      "Shown after Escape in the file editor: the next Tab moves to the next control instead of indenting",
  },
  "ledgerEditor.fileNotSaved": {
    message: "{filename}을(를) 저장하지 못했습니다: {reason}",
    description:
      "Shown beside Save when a file could not be saved, until the next try; {filename} is the file and {reason} a sentence saying why",
  },
  "ledgerEditor.fileOverEditLimit": {
    message:
      "이 파일은 편집 한도인 1 메비바이트를 초과하여 읽기 전용으로 열립니다. 분개장에서 항목을 수정하거나 파일을 더 작게 나누어 포함하세요.",
    description:
      "Shown above a file too large for the editor's whole-file save. Journal entry edits still work. MiB is mebibyte.",
  },
  "ledgerEditor.fileCarriageReturn": {
    message:
      "이 파일에는 줄 중간에 캐리지 리턴 문자가 있습니다. 편집기에서는 줄바꿈으로 표시되며, 저장하면 줄바꿈으로 바뀝니다.",
    description:
      "Warning above the file editor when a line of the file holds a lone carriage return character, for example in an imported narration. The entry editor says the same of an entry.",
  },
  "ledgerEditor.fileSaveUnconfirmed": {
    message:
      "{filename} 파일이 저장되지 않았을 수 있습니다. 다시 저장하기 전에 파일을 확인하세요.",
    description:
      "Shown when the latest file could not be read to verify a save. {filename} is the file name.",
  },
  "ledgerEditor.lastCommitLink": {
    message: "버전 기록에서 커밋 {sha} 열기",
    description:
      "Accessible name and tooltip of the short hash in a file's footer, a link to the commit that last changed the file in Version History; {sha} is the short commit hash",
  },
};

export default koFileEditor;
