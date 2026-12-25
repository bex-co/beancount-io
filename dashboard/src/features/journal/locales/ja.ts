import type { TranslationEntry } from "@/i18n";

const jaJournal: Record<string, TranslationEntry> = {
  "journal.openEntryWithContext": {
    message: "エントリ {entry} を開く（行 {position}）",
    description:
      "Accessible name for opening Entry Context, including the entry identity and row position",
  },
  "journal.showEntryPostings_other": {
    message: "{entry} の仕訳明細 {count} 件を表示（行 {position}）",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_other": {
    message: "{entry} の仕訳明細 {count} 件を非表示（行 {position}）",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.visibleEntryPostings_other": {
    message: "{entry} の仕訳明細 {count} 件を表示中（行 {position}）",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.entryCount_other": {
    message: "{shown} 件のエントリ",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.multiplePostings": {
    message: "複数の仕訳",
    description:
      "In a Journal row's amount column, for an entry no single amount sums up, such as a payroll",
  },
  "journal.entryHeader": {
    message: "エントリ",
    description:
      "Column header (for screen readers) over each Journal entry's name and details",
  },
  "journal.showLabel": {
    message: "表示",
    description:
      "Caption before the Journal's display toggles (Metadata, Postings): what each row shows",
  },
  "journal.otherStatus": {
    message: "その他",
    description:
      "Beside the literal flag on the Journal's third flag filter: transactions with a flag other than cleared (*) or pending (!)",
  },
  "journal.entryTypes": {
    message: "エントリの種類",
    description:
      "On narrow screens, the Journal's control that lists and opens the entry-type and display choices",
  },
  "journal.allEntryTypes": {
    message: "すべて",
    description:
      "Shown in the Journal's entry-type control when no type is chosen, so every type is listed",
  },
  "journal.editSource": {
    message: "ソースを編集",
    description:
      "On a phone, the button in an entry's dialog that reveals the entry's source text for editing",
  },
  "journal.balanceMatches": {
    message: "一致",
    description:
      "Beside a balance assertion in the Journal whose asserted amount matches the ledger's balance",
  },
  "journal.balanceNotChecked": {
    message: "口座がまだ開設されていなかったため、確認されていません",
    description:
      "Journal warning for a balance assertion without an account Open directive on or before its date. Links to the ledger errors.",
  },
  "journal.balanceFailed": {
    message: "不一致",
    description:
      "Status on a Journal balance assertion whose expected and actual balances differ",
  },
  "journal.balanceTooMuch": {
    message: "{amount} 過剰",
    description:
      "The actual balance exceeds the assertion by {amount}, including its unit",
  },
  "journal.balanceTooLittle": {
    message: "{amount} 不足",
    description:
      "The actual balance is below the assertion by {amount}, including its unit",
  },
  "journal.balanceOffBy": {
    message: "{amount} の差異",
    description:
      "Beside a balance assertion in the Journal that does not match; {amount} is the difference with its currency",
  },
  "journal.layoutLabel": {
    message: "表示形式",
    description:
      "Name of the Journal's choice between one line per entry and entries grouped by day",
  },
  "journal.densityCompact": {
    message: "コンパクト",
    description:
      "Journal layout: one line per entry with date and status columns, for reconciling",
  },
  "journal.densityComfortable": {
    message: "ゆったり",
    description:
      "Journal layout: entries grouped under their day, two lines each, for reading",
  },
  "journal.statusLabel": {
    message: "状態",
    description:
      "Name of the Journal's group of transaction filters by flag: all, cleared (*), pending (!), other",
  },
  "journal.viewLabel": {
    message: "表示",
    description:
      "Button on the Journal's filter bar, on phones and tablets, that opens what each row shows and the layout",
  },
  "journal.openRegister": {
    message: "{account} を残高の推移とともに表示",
    description:
      "Link above the Journal when it is filtered to one account, to that account's register, which shows the balance after every entry; {account} is the full account name",
  },
  "journal.readFailedLedgerUnchanged": {
    message:
      "台帳には何も変更はありません。もう一度試すか、少し待ってから開き直してください。",
    description:
      "Under the Journal's error heading when its entries could not be read because of a server error, beside a Try Again button",
  },
  "journal.account": {
    message: "勘定科目",
    description: "Singular form of account, used as tab label",
  },
  "journal.accountPlaceholder": {
    message: "勘定科目（例：Assets:Bank:Checking）",
    description: "Placeholder for account field",
  },
  "journal.accountRequired": {
    message: "勘定科目は必須です",
    description: "Validation error when account is missing",
  },
  "journal.addNewJournalEntry": {
    message: "仕訳帳に新しいエントリを追加",
    description: "Aria label for add new journal entry button",
  },
  "journal.amountMustBeNumber": {
    message: "金額は有効な数値でなければなりません",
    description: "Validation error when amount is not numeric",
  },
  "journal.amountPlaceholder": {
    message: "金額（例：100.00）",
    description: "Placeholder for amount field",
  },
  "journal.amountRequired": {
    message: "金額は必須です",
    description: "Validation error when amount is missing",
  },
  "journal.amountBlankShared": {
    message:
      "仕訳行 {number} に金額を入力してください。空欄にできる仕訳行は 1 つだけです。",
    description:
      "Shown under a new transaction's blank amount when another posting is blank too, so neither can be balanced automatically; {number} is the posting's position, 1 for the first",
  },
  "journal.amountNothingToBalance": {
    message:
      "仕訳行 {number} に金額を入力してください。調整できる {currency} の差額がありません。",
    description:
      "Shown under a new transaction's blank amount when the other postings leave nothing in its currency to balance automatically; {number} is the posting's position, {currency} a currency code such as USD",
  },
  "journal.atLeastTwoPostings": {
    message: "少なくとも2つのポスティングが必要です",
    description: "Validation error when less than two postings exist",
  },
  "journal.balance": {
    message: "残高",
    description: "Balance entry type",
  },
  "journal.balanceHeader": {
    message: "残高",
    description: "Table header for balance column",
  },
  "journal.balancesAfterEntry": {
    message: "エントリ後の残高",
    description: "Section header showing account balances after transaction",
  },
  "journal.balancesBeforeEntry": {
    message: "エントリ前の残高",
    description: "Section header showing account balances before transaction",
  },
  "journal.budget": {
    message: "B",
    description: "Label for budget custom subtype filter",
  },
  "journal.budgetEntries": {
    message: "予算エントリ",
    description: "Filter tooltip for budget entries",
  },
  "journal.cleared": {
    message: "*",
    description: "Label for cleared transaction subtype filter",
  },
  "journal.clearedTransactions": {
    message: "確定済みの取引",
    description: "Filter tooltip for cleared transactions",
  },
  "journal.close": {
    message: "クローズ",
    description: "Close account entry type filter",
  },
  "journal.createNewJournalEntry": {
    message: "この台帳の仕訳帳に新しいエントリを作成",
    description: "Dialog description for new entry",
  },
  "journal.createAccountEntry": {
    message: "勘定科目エントリを作成",
    description:
      "Button text to create an open account entry in the new directive dialog",
  },
  "journal.createBalanceEntry": {
    message: "残高エントリを作成",
    description: "Button text to create balance entry",
  },
  "journal.balanceCheckedAtStartOfDay": {
    message:
      "残高はその日付の始まり、つまりその日の取引より前の時点で照合されます。明細書の締め残高には、明細書の最終日の翌日を使ってください。",
    description:
      "Under the New Entry Balance form's fields: when the ledger checks a balance assertion, and which date to give a bank statement's closing balance",
  },
  "journal.balanceUseNextDay": {
    message: "翌日（{date}）を使う",
    description:
      "Button beside the ledger's refusal of a balance entry; it changes only the Date field to the following day and sends nothing. {date} is that day as yyyy-MM-dd, e.g. 2026-08-21",
  },
  "journal.createNoteEntry": {
    message: "メモエントリを作成",
    description: "Button text to create note entry",
  },
  "journal.createTransactionEntry": {
    message: "取引エントリを作成",
    description: "Button text to create transaction entry",
  },
  "journal.currencyPlaceholder": {
    message: "通貨（例：USD）",
    description: "Placeholder for currency field",
  },
  "journal.currencyRequired": {
    message: "通貨は必須です",
    description: "Validation error when currency is missing",
  },
  "journal.custom": {
    message: "カスタム",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "商品",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "イベント",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "クエリ",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "日付",
    description: "Label for date field",
  },
  "journal.discovered": {
    message: "D",
    description: "Label for discovered document subtype filter",
  },
  "journal.discoveredDocuments": {
    message: "発見されたドキュメント",
    description: "Filter tooltip for discovered documents",
  },
  "journal.copyLink": {
    message: "リンクをコピー",
    description: "Button that copies the URL of this ledger entry's page",
  },
  "journal.document": {
    message: "ドキュメント",
    description: "Document entry type filter",
  },
  "journal.downloadFilteredEntries": {
    message:
      "選択した日付・口座・検索式で絞り込んだ元の取引と残高アサーションをダウンロードします。エントリ種別と取引ステータスのフィルタは適用されません。",
    description: "Honest scope for the plaintext journal export dialog",
  },
  "journal.openEntryPage": {
    message: "仕訳ページを開く",
    description: "Link to the standalone page for this ledger entry",
  },
  "journal.entryContext": {
    message: "エントリコンテキスト",
    description: "Dialog title for entry context",
  },
  "journal.entryNotFound": {
    message: "{ledgerName} にエントリが見つかりません",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "エントリは編集または削除された可能性があります。エントリを編集すると、そのリンクが変わります。",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.entryContextDescription": {
    message: "{entry} のソースとファイル内の位置。",
    description:
      "Screen-reader description of the entry context dialog; {entry} is the entry's date, payee and narration",
  },
  "journal.entryCreatedSuccess": {
    message: "エントリが正常に作成されました",
    description: "Success message after creating entry",
  },
  "journal.entryHiddenByFilters": {
    message:
      "これらのフィルターにより、新しい仕訳が表示されていません。{filters}",
    description:
      "Success toast description naming the time or account filters hiding the new entry",
  },
  "journal.clearEntryFilters": {
    message: "これらのフィルターをクリア",
    description:
      "Success toast action to clear the filters hiding the new entry",
  },
  "journal.entryLocation": {
    message: "場所：",
    description: "Label for entry location in file",
  },
  "journal.entryLocationUnavailable": {
    message: "ソースの場所を利用できません",
    description:
      "エントリコンテキストに移動可能なファイル名/行がない場合に表示",
  },
  "journal.entrySource": {
    message: "仕訳のソース",
    description: "Accessible name of the journal entry's source editor",
  },
  "journal.openEntrySource": {
    message: "{location} のソースを開く",
    description: "Accessible name for the entry source location control",
  },
  "journal.errorLoadingJournalEntries": {
    message: "仕訳帳のエントリの読み込みエラー",
    description: "Error message prefix for journal loading failures",
  },
  "journal.export": {
    message: "エクスポート",
    description: "Button label to export",
  },
  "journal.exportJournal": {
    message: "仕訳帳をエクスポート",
    description: "Dialog title for exporting journal",
  },
  "journal.exporting": {
    message: "エクスポート中...",
    description: "Button state while exporting",
  },
  "journal.failedToCreateBalance": {
    message: "残高エントリの作成に失敗しました",
    description: "Error message when balance entry creation fails",
  },
  "journal.failedToCreateNote": {
    message: "メモエントリの作成に失敗しました",
    description: "Error message when note entry creation fails",
  },
  "journal.failedToCreateTransaction": {
    message: "取引の作成に失敗しました",
    description: "Error message when transaction creation fails",
  },
  "journal.failedToExportJournal": {
    message: "仕訳帳のエクスポートに失敗しました",
    description: "Error message when journal export fails",
  },
  "journal.flag": {
    message: "フラグ",
    description: "Accessible name for the journal flag column",
  },
  "journal.notBooked": {
    message: "未記帳・残高に含まれません",
    description:
      "Badge on a journal transaction the ledger could not book (for example a sale with no matching lot): it is listed so it can be fixed, but no balance counts it",
  },
  "journal.accountJournalTable": {
    message: "勘定仕訳帳",
    description: "Accessible name for the account journal table",
  },
  "journal.journalTable": {
    message: "仕訳帳",
    description: "Accessible name for the ledger journal table",
  },
  "journal.journal": {
    message: "仕訳帳",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.journalExportedSuccess": {
    message: "仕訳帳が正常にエクスポートされました",
    description: "Success message after exporting journal",
  },
  "journal.linked": {
    message: "L",
    description: "Label for linked document subtype filter",
  },
  "journal.linkedDocuments": {
    message: "リンクされたドキュメント",
    description: "Filter tooltip for linked documents",
  },
  "journal.loadingEntryContext": {
    message: "エントリコンテキストを読み込み中...",
    description: "Loading message while fetching entry context",
  },
  "journal.metadata": {
    message: "メタデータ",
    description: "Label for metadata toggle filter",
  },
  "journal.narrationPlaceholder": {
    message: "説明",
    description: "Placeholder for narration field",
  },
  "journal.narrationTagsAndLinksHint": {
    message:
      "末尾にタグ（{tagExample}）やリンク（{linkExample}）を追加できます。",
    description: "Hint for adding tags and links after transaction narration",
  },
  "journal.newEntry": {
    message: "新しいエントリ",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "通貨が見つかりません",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "現在のフィルターに一致する仕訳帳のエントリが見つかりません。",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noJournalEntriesOfSelectedTypes": {
    message: "選択した種類の仕訳帳エントリはまだありません。",
    description: "Empty journal message without a scope filter",
  },
  "journal.noNarrationsFound": {
    message: "説明が見つかりません",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "支払先が見つかりません",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "メモ",
    description: "Note entry type",
  },
  "journal.noteContent": {
    message: "メモの内容",
    description: "Placeholder for note content field",
  },
  "journal.noteContentRequired": {
    message: "メモの内容は必須です",
    description: "Validation error when note content is missing",
  },
  "journal.open": {
    message: "オープン",
    description: "Open account entry type filter",
  },
  "journal.other": {
    message: "x",
    description: "Label for other transaction subtype filter",
  },
  "journal.otherTransactions": {
    message: "その他の取引",
    description: "Filter tooltip for other transactions",
  },
  "journal.pad": {
    message: "パッド",
    description: "Pad entry type filter",
  },
  "journal.payeePlaceholder": {
    message: "支払先",
    description: "Placeholder for payee field",
  },
  "journal.pending": {
    message: "!",
    description: "Label for pending transaction subtype filter",
  },
  "journal.pendingTransactions": {
    message: "保留中の取引",
    description: "Filter tooltip for pending transactions",
  },
  "journal.postings": {
    message: "ポスティング",
    description: "Label for postings toggle filter",
  },
  "journal.postingCost": {
    message: "取得原価",
    description:
      "Label for the unit lot cost in expanded journal posting details",
  },
  "journal.price": {
    message: "価格",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "勘定科目を選択...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "通貨を選択...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "説明を選択...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "支払先を選択...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.toggleMetadata": {
    message: "メタデータを切り替え",
    description: "Filter tooltip to show/hide metadata",
  },
  "journal.togglePostings": {
    message: "ポスティングを切り替え",
    description: "Filter tooltip to show/hide postings",
  },
  "journal.transaction": {
    message: "取引",
    description: "Singular form of transaction",
  },
  "journal.unitsHeader": {
    message: "単位",
    description: "Table header for units column",
  },
  "journal.unknownDirectiveType": {
    message: "不明なディレクティブタイプ",
    description: "Message shown for unrecognized beancount directive types",
  },
  "journal.sourceModified": {
    message: "ソースが変更されました",
    description: "Notice that entry source has unsaved changes",
  },
  "journal.sourceCarriageReturn": {
    message:
      "このエントリには、行の途中に復帰文字（キャリッジリターン）が含まれています。エディターでは改行として表示され、保存すると改行に置き換わります。",
    description:
      "Warning under the entry source editor when a line of the entry holds a lone carriage return character, for example in an imported narration",
  },
  "journal.entrySavedSuccess": {
    message: "エントリは正常に保存されました",
    description: "Toast shown after saving an entry",
  },
  "journal.entryDeleteTitle": {
    message: "エントリを削除",
    description: "Dialog title for the entry deletion confirmation",
  },
  "journal.entryDeleteDescription": {
    message:
      "{location} のエントリを削除しますか？台帳から削除され、アプリからは元に戻せません。",
    description:
      "Confirmation message for deleting a journal entry. {location} is replaced with the entry's source location.",
  },
  "journal.entryDeleteConfirm": {
    message: "エントリを削除",
    description: "Confirm button label in the entry deletion confirmation",
  },
  "journal.entryDeleteCancel": {
    message: "キャンセル",
    description: "Cancel button label in the entry deletion confirmation",
  },
  "journal.entryDeletedSuccess": {
    message: "エントリは正常に削除されました",
    description: "Toast shown after deleting an entry",
  },
  "journal.noEntryContext": {
    message: "使用可能なエントリ コンテキスト データがありません",
    description: "Empty state for entry context",
  },
  "journal.accumulated": {
    message: "が蓄積されました",
    description:
      "Label before the account's actual balance on a failed assertion",
  },
  "journal.fromAccount": {
    message: "から",
    description: "Label before a pad source account",
  },
  "journal.clearedStatus": {
    message: "確定済み",
    description: "Cleared transaction status",
  },
  "journal.pendingStatus": {
    message: "保留中",
    description: "Pending transaction status",
  },
  "journal.addPosting": {
    message: "仕訳行を追加",
    description: "Accessible name for adding a transaction posting row",
  },
  "journal.removePosting": {
    message: "仕訳行 {number} を削除",
    description:
      "Accessible name for removing a numbered transaction posting row",
  },
  "journal.payee": {
    message: "支払先",
    description: "Label for the payee field",
  },
  "journal.accountLabel": {
    message: "勘定科目",
    description: "Label for the account field of a directive form",
  },
  "journal.amountLabel": {
    message: "金額",
    description: "Label for the amount field of a directive form",
  },
  "journal.currencyLabel": {
    message: "通貨",
    description: "Label for the currency field of a directive form",
  },
  "journal.postingAccount": {
    message: "仕訳行 {number} の勘定科目",
    description:
      "Accessible label for a numbered transaction posting's account field",
  },
  "journal.postingAmount": {
    message: "仕訳行 {number} の金額",
    description:
      "Accessible label for a numbered transaction posting's amount field",
  },
  "journal.postingCurrency": {
    message: "仕訳行 {number} の通貨",
    description:
      "Accessible label for a numbered transaction posting's currency field",
  },
  "journal.postingsUnbalanced": {
    message:
      "仕訳行の貸借が一致しません：{residual} の差額があります。金額を修正するか、1 つを空欄にして自動で調整してください。",
    description:
      "Shown when a new transaction's postings leave a residual; {residual} is the amount and currency, e.g. 1 USD",
  },
  "journal.accountNotOpen": {
    message: "{account} はこの元帳で開設されていません。",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "{account} を {date} に開設する",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} はこの仕訳より前の {date} に閉鎖されています。",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} はこの仕訳より後の {date} に開設されます。",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "{account} は {currencies} のみで開設されているため、元帳は {currency} を拒否します。",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "journal.discardEntryEditTitle": {
    message: "編集を破棄しますか？",
    description:
      "Title of the confirmation shown when leaving Entry Context with unsaved source edits",
  },
  "journal.discardEntryEditDescription": {
    message: "この仕訳のソースへの変更は保存されていません。",
    description: "Body of the Entry Context discard confirmation",
  },
  "journal.keepEditing": {
    message: "編集を続ける",
    description:
      "Button that returns to the Entry Context editor with the edit intact",
  },
  "journal.discardEntryEdit": {
    message: "破棄",
    description: "Button that discards the Entry Context edit and leaves",
  },
  "journal.entryChangedElsewhere": {
    message:
      "この仕訳は開いた後に変更または削除されたため、編集は保存されませんでした。編集内容をコピーしてから再読み込みし、最新の版を確認してください。",
    description:
      "Entry Context save refused because the entry changed elsewhere since it was opened",
  },
  "journal.entryChangedElsewhereNotDeleted": {
    message:
      "この仕訳は開いた後に変更されたか、すでに削除されているため、削除できませんでした。再読み込みして最新の版を確認してください。",
    description:
      "Entry Context delete refused because the entry changed or was removed elsewhere since it was opened",
  },
  "journal.entryRefusal.oneAtATime": {
    message:
      "このエディターでは一度に 1 件の仕訳だけを変更できます。余分な仕訳を削除するか、ファイルを直接編集してください。",
    description:
      "Entry Context save refused because the edited source holds more than one entry",
  },
  "journal.entryRefusal.useDelete": {
    message: "この仕訳を削除するには「{delete}」を使用してください。",
    description:
      "Entry Context save refused because the edited source is empty or holds no entry; {delete} is the Delete button's label",
  },
  "journal.entryRefusal.dateIndented": {
    message: "日付の行は、日付の前に空白を入れず行頭から始める必要があります。",
    description:
      "Entry Context save refused because the entry's date line starts with a space",
  },
  "journal.entryRefusal.indentPostings": {
    message: "各仕訳明細は日付の行の下にインデントしてください。",
    description:
      "Entry Context save refused because a posting line is not indented under the date line",
  },
  "journal.entryRefusal.dashedDate": {
    message:
      "日付を {date} と書いてください。同じ日付を、このエディターが保存する形式で書いたものです。",
    description:
      "Entry Context save refused because the entry's date is written another way Beancount reads, such as 2026/08/25 or 2026-8-25; {date} is the same date as YYYY-MM-DD",
  },
  "journal.entryRefusal.notAnEntry": {
    message:
      "「{keyword}」行は台帳を設定するもので、仕訳ではなくファイルに記述します。",
    description:
      "Entry Context save refused because the source holds a ledger configuration line; {keyword} is option, plugin or include",
  },
  "journal.entryRefusal.controlCharacter": {
    message:
      "この編集で目に見えない制御文字（{code}）が追加されます。削除してから保存し直してください。",
    description:
      "Entry Context save refused because the edit adds a control character; {code} is its U+XXXX code point",
  },
  "journal.copyMyEdit": {
    message: "編集内容をコピー",
    description: "Copies the unsaved Entry Context edit to the clipboard",
  },
  "journal.reloadEntries": {
    message: "再読み込み",
    description:
      "Closes Entry Context and refreshes the journal to show the latest entries",
  },
  "journal.autoAmount": {
    message: "自動",
    description: "Label for an automatically balanced amount",
  },
  "journal.generatedEntryTitle": {
    message: "自動生成されたエントリ",
    description:
      "Heading for the read-only panel shown for a generated (padding) entry",
  },
  "journal.generatedConversionExplanation": {
    message:
      "この換算は期間を絞った勘定元帳の残存原価残高を消すために生成されたため、表示・編集・削除できるソース行はありません。",
    description:
      "Explains that a generated conversion entry has no editable source directive",
  },
  "journal.generatedEntryExplanation": {
    message:
      "残高の確認のため、Beancount がこの調整エントリを追加しました。ここでは編集・削除できません。",
    description: "Explains why a generated padding entry is read-only",
  },
  "journal.generatedOpeningExplanation": {
    message:
      "この期首残高は勘定元帳を期間で絞り込んだときに生成されたため、表示・編集・削除できるソース行はありません。",
    description:
      "Explains that a generated opening-balance entry has no editable source directive",
  },
  "journal.narration": {
    message: "摘要",
    description: "Label for narration field",
  },

  "journal.backToJournal": {
    message: "仕訳帳に戻る",
    description: "Link from the entry page back to the ledger journal",
  },
  "journal.entryPageTitle": {
    message: "エントリ",
    description: "Entry page heading for a shared ledger entry URL",
  },
  "journal.entryPageDescription": {
    message: "{ledgerName} のエントリのソースコンテキスト。",
    description:
      "Entry page description; {ledgerName} is the ledger display name",
  },
  "journal.managedPriceEntryExplanation": {
    message:
      "この価格は管理されたフィード {source} からのものです。自動的に更新され、ここで編集や削除はできません。上書きするには、この日付の価格エントリをご自身で追加してください。",
    description:
      "Shown on a price entry that comes from a managed price include. {source} is the feed URL.",
  },
  "journal.pluginCopyExplanation": {
    message:
      "このエントリはプラグインが別のエントリから生成したもので、ここでは編集も削除もできません。元のエントリを変更してください。",
    description:
      "Shown on an entry a plugin generated as a copy of another one.",
  },
  "journal.openSourceEntry": {
    message: "元のエントリを開く",
    description: "Link from a plugin copy to the entry it was made from.",
  },
  "journal.openPad": {
    message: "pad ディレクティブを開く",
    description: "Link from a generated padding entry to its pad directive",
  },
  "journal.discoveredDocumentExplanation": {
    message:
      "このドキュメントは台帳のドキュメントフォルダーから取り込まれています。台帳のファイルに行がないため、ここでは編集も削除もできません。ファイルの名前変更、移動、削除によって変わります。",
    description:
      'Shown in Entry Context on a document that Beancount\'s option "documents" found in a folder, instead of the source editor.',
  },
  "journal.discoveredDocumentFile": {
    message: "ファイル",
    description:
      "Label for the repository path of a document found in the ledger's documents folder.",
  },
  "journal.openDocumentInFiles": {
    message: "{file} をファイルで開く",
    description:
      "Accessible name of the link that opens a discovered document's file in the Files page. {file} is the file's repository path.",
  },
};

export default jaJournal;
