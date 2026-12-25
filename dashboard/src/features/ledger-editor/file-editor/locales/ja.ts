const jaFileEditor: Record<string, { message: string; description: string }> = {
  "ledgerEditor.rootFileCannotBeDeleted": {
    message: "{filename} は元帳のルートファイルのため削除できません",
    description:
      "Why Delete is unavailable for the ledger's root file, which the server refuses to delete; {filename} is main.bean",
  },
  "ledgerEditor.fileDownloadFailed": {
    message:
      "{filename} のダウンロードを準備できませんでした。もう一度お試しください。",
    description:
      "Error toast when the browser could not generate a file's local download; the file is unchanged and Download can be tried again. {filename} is the file's name",
  },
  "ledgerEditor.alignAmounts": {
    message: "金額を整列",
    description: "Menu item to align amounts in editor",
  },
  "ledgerEditor.deleteFileConfirmation": {
    message: '"{filename}"を削除しますか？この操作は元に戻せません。',
    description:
      "Confirmation message for file deletion (contains {filename} placeholder)",
  },
  "ledgerEditor.deleteFileTitle": {
    message: "ファイルを削除",
    description: "Dialog title for file deletion",
  },
  "ledgerEditor.deleteFileIncluded": {
    message:
      "ファイル「{filename}」は {includers} から読み込まれています。読み込みを削除してファイルも削除しますか？この操作は元に戻せません。",
    description:
      "Confirmation shown when a file other ledger files still include is deleted; {filename} is the file, {includers} the files that include it",
  },
  "ledgerEditor.deleteFileRemoveInclude": {
    message: "読み込みを削除して削除",
    description:
      "Button that deletes a file and also removes the include lines that point at it",
  },
  "ledgerEditor.failedToLoadFileContent": {
    message: "ファイルの内容の読み込みに失敗しました",
    description: "Error message when file content fails to load",
  },
  "ledgerEditor.fileNotFound": {
    message: "ファイルが見つかりません: {path}",
    description:
      "台帳のファイルパスが存在しないときのメッセージ（{path} を含む）",
  },
  "ledgerEditor.browseParentDirectory": {
    message: "親ディレクトリを開く",
    description: "欠落ファイルの後に親の Files ディレクトリを開くボタン",
  },
  "ledgerEditor.fileDeletedSuccess": {
    message: "ファイルが正常に削除されました",
    description: "Success message when file is deleted",
  },
  "ledgerEditor.fileSavedSuccess": {
    message: "ファイルが正常に保存されました",
    description: "Success message when file is saved",
  },
  "ledgerEditor.saveConflict": {
    message:
      "開いた後にこのファイルが変更されたため、編集は保存されませんでした。編集内容をコピーしてから最新版を読み込み、そこに反映してください。",
    description:
      "Inline notice when a file save was refused because another write changed the file since it was opened",
  },
  "ledgerEditor.fileDeletedElsewhere": {
    message:
      "開いた後にこのファイルが削除または移動されたため、編集は保存されていません。編集内容をコピーするか、同じパスに新しいファイルとして保存してください。",
    description:
      "Inline notice in the file editor when the open file was deleted or moved elsewhere (another tab, a collaborator or an agent) while it had an unsaved edit; Copy my edit and Save as new file follow",
  },
  "ledgerEditor.saveAsNewFile": {
    message: "新しいファイルとして保存",
    description:
      "Creates the deleted file again at the same path with the unsaved edit",
  },
  "ledgerEditor.copyMyEdit": {
    message: "編集内容をコピー",
    description:
      "Copies the unsaved file edit to the clipboard, after a conflicting save or when the file is gone",
  },
  "ledgerEditor.loadLatest": {
    message: "最新版を読み込む",
    description:
      "Opens a confirmation to replace the unsaved edit with the file's latest revision",
  },
  "ledgerEditor.loadLatestTitle": {
    message: "編集内容を最新版で置き換えますか？",
    description:
      "Title of the confirmation before replacing the unsaved edit with the latest revision",
  },
  "ledgerEditor.loadLatestDescription": {
    message:
      "エディターには現在のファイルが表示されます。コピーしていない場合、保存していない編集内容は失われます。",
    description:
      "Explains that loading the latest revision replaces the unsaved edit",
  },
  "ledgerEditor.loadLatestConfirm": {
    message: "編集内容を置き換える",
    description: "Confirms replacing the unsaved edit with the latest revision",
  },
  "ledgerEditor.foldAll": {
    message: "すべて折りたたむ",
    description: "Menu item to fold all sections in editor",
  },
  "ledgerEditor.leaveWithoutSaving": {
    message: "保存せずに移動",
    description: "Button to leave page without saving changes",
  },
  "ledgerEditor.loadingFileContent": {
    message: "ファイルの内容を読み込み中...",
    description: "Loading message while fetching file content",
  },
  "ledgerEditor.stay": {
    message: "留まる",
    description: "Button to stay on current page with unsaved changes",
  },
  "ledgerEditor.toggleComment": {
    message: "コメントの切り替え",
    description: "Menu item to toggle comment in editor",
  },
  "ledgerEditor.unfoldAll": {
    message: "すべて展開",
    description: "Menu item to unfold all sections in editor",
  },
  "ledgerEditor.unsavedChanges": {
    message: "未保存の変更",
    description: "Dialog title for unsaved changes warning",
  },
  "ledgerEditor.unsavedChangesMessage": {
    message: "未保存の変更があります。移動しますか？変更は失われます。",
    description: "Warning message about losing unsaved changes",
  },
  "ledgerEditor.unsupportedFileFormat": {
    message: "サポートされていないファイル形式",
    description: "Message shown for files that cannot be displayed",
  },
  "ledgerEditor.unsavedChangesInFile": {
    message:
      "{filename} の変更は保存されていません。今移動すると、変更は失われます。",
    description:
      "Unsaved-changes dialog text naming the open file; {filename} is its name. Shown with Stay and Leave without saving",
  },
  "ledgerEditor.saved": {
    message: "保存済み",
    description:
      "State of the file editor's Save button when there is nothing left to save; also read out once a save lands",
  },
  "ledgerEditor.doneEditing": {
    message: "完了",
    description:
      "Button on touch screens that stops editing a file and goes back to reading it",
  },
  "ledgerEditor.discardChanges": {
    message: "変更を破棄",
    description:
      "Menu item and confirm button that drop a file's unsaved edits and put its saved text back",
  },
  "ledgerEditor.discardChangesTitle": {
    message: "変更を破棄しますか？",
    description:
      "Title of the question asked before a file's unsaved edits are dropped",
  },
  "ledgerEditor.discardChangesDescription": {
    message: "前回の保存以降に {filename} に加えた変更は失われます。",
    description:
      "Says which edits are lost; {filename} is the open file's name. Shown with Keep editing and Discard Changes",
  },
  "ledgerEditor.leaveEditorHint": {
    message: "エディターから移動するには、Esc を押してから Tab を押します。",
    description:
      "Read by a screen reader with the file editor, where Tab indents: how the keyboard leaves it",
  },
  "ledgerEditor.tabLeavesEditor": {
    message: "次の Tab でエディターから移動します",
    description:
      "Shown after Escape in the file editor: the next Tab moves to the next control instead of indenting",
  },
  "ledgerEditor.fileNotSaved": {
    message: "{filename} は保存されませんでした：{reason}",
    description:
      "Shown beside Save when a file could not be saved, until the next try; {filename} is the file and {reason} a sentence saying why",
  },
  "ledgerEditor.fileOverEditLimit": {
    message:
      "このファイルは編集上限の 1 メビバイト を超えているため、読み取り専用で開きます。仕訳帳で仕訳を編集するか、小さなファイルに分割して読み込んでください。",
    description:
      "Shown above a file too large for the editor's whole-file save. Journal entry edits still work. MiB is mebibyte.",
  },
  "ledgerEditor.fileCarriageReturn": {
    message:
      "このファイルには、行の途中に復帰文字（キャリッジリターン）が含まれています。エディターでは改行として表示され、保存すると改行に置き換わります。",
    description:
      "Warning above the file editor when a line of the file holds a lone carriage return character, for example in an imported narration. The entry editor says the same of an entry.",
  },
  "ledgerEditor.fileSaveUnconfirmed": {
    message:
      "{filename} が保存されていない可能性があります。もう一度保存する前に、ファイルを確認してください。",
    description:
      "Shown when the latest file could not be read to verify a save. {filename} is the file name.",
  },
  "ledgerEditor.lastCommitLink": {
    message: "コミット {sha} をバージョン履歴で開く",
    description:
      "Accessible name and tooltip of the short hash in a file's footer, a link to the commit that last changed the file in Version History; {sha} is the short commit hash",
  },
};

export default jaFileEditor;
