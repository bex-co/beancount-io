export interface TranslationEntry {
  message: string;
  description: string;
}

const zhJournal: Record<string, TranslationEntry> = {
  "journal.openEntryWithContext": {
    message: "打开分录 {entry}（第 {position} 行）",
    description:
      "Accessible name for opening Entry Context, including the entry identity and row position",
  },
  "journal.showEntryPostings_other": {
    message: "显示 {entry} 的 {count} 条过账记录（第 {position} 行）",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_other": {
    message: "隐藏 {entry} 的 {count} 条过账记录（第 {position} 行）",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.visibleEntryPostings_other": {
    message: "{entry} 的 {count} 条过账记录已显示（第 {position} 行）",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.entryCount_other": {
    message: "{shown} 个条目",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.multiplePostings": {
    message: "多笔分录",
    description:
      "In a Journal row's amount column, for an entry no single amount sums up, such as a payroll",
  },
  "journal.entryHeader": {
    message: "条目",
    description:
      "Column header (for screen readers) over each Journal entry's name and details",
  },
  "journal.showLabel": {
    message: "显示",
    description:
      "Caption before the Journal's display toggles (Metadata, Postings): what each row shows",
  },
  "journal.otherStatus": {
    message: "其他",
    description:
      "Beside the literal flag on the Journal's third flag filter: transactions with a flag other than cleared (*) or pending (!)",
  },
  "journal.entryTypes": {
    message: "条目类型",
    description:
      "On narrow screens, the Journal's control that lists and opens the entry-type and display choices",
  },
  "journal.allEntryTypes": {
    message: "全部",
    description:
      "Shown in the Journal's entry-type control when no type is chosen, so every type is listed",
  },
  "journal.editSource": {
    message: "编辑源文本",
    description:
      "On a phone, the button in an entry's dialog that reveals the entry's source text for editing",
  },
  "journal.balanceMatches": {
    message: "相符",
    description:
      "Beside a balance assertion in the Journal whose asserted amount matches the ledger's balance",
  },
  "journal.balanceNotChecked": {
    message: "该账户当时尚未开立，因此未检查余额",
    description:
      "Journal warning for a balance assertion without an account Open directive on or before its date. Links to the ledger errors.",
  },
  "journal.balanceFailed": {
    message: "未通过",
    description:
      "Status on a Journal balance assertion whose expected and actual balances differ",
  },
  "journal.balanceTooMuch": {
    message: "多 {amount}",
    description:
      "The actual balance exceeds the assertion by {amount}, including its unit",
  },
  "journal.balanceTooLittle": {
    message: "少 {amount}",
    description:
      "The actual balance is below the assertion by {amount}, including its unit",
  },
  "journal.balanceOffBy": {
    message: "差额 {amount}",
    description:
      "Beside a balance assertion in the Journal that does not match; {amount} is the difference with its currency",
  },
  "journal.layoutLabel": {
    message: "布局",
    description:
      "Name of the Journal's choice between one line per entry and entries grouped by day",
  },
  "journal.densityCompact": {
    message: "紧凑",
    description:
      "Journal layout: one line per entry with date and status columns, for reconciling",
  },
  "journal.densityComfortable": {
    message: "宽松",
    description:
      "Journal layout: entries grouped under their day, two lines each, for reading",
  },
  "journal.statusLabel": {
    message: "状态",
    description:
      "Name of the Journal's group of transaction filters by flag: all, cleared (*), pending (!), other",
  },
  "journal.viewLabel": {
    message: "视图",
    description:
      "Button on the Journal's filter bar, on phones and tablets, that opens what each row shows and the layout",
  },
  "journal.openRegister": {
    message: "查看 {account} 的逐笔余额",
    description:
      "Link above the Journal when it is filtered to one account, to that account's register, which shows the balance after every entry; {account} is the full account name",
  },
  "journal.readFailedLedgerUnchanged": {
    message: "账本没有任何改动。请再试一次，或稍后再来。",
    description:
      "Under the Journal's error heading when its entries could not be read because of a server error, beside a Try Again button",
  },
  "journal.account": {
    message: "账户",
    description: "Singular form of account, used as tab label",
  },
  "journal.accountPlaceholder": {
    message: "账户 (e.g., Assets:Bank:Checking)",
    description: "Placeholder for account field",
  },
  "journal.accountRequired": {
    message: "账户为必填项",
    description: "Validation error when account is missing",
  },
  "journal.addNewJournalEntry": {
    message: "添加新日记账条目",
    description: "Aria label for add new journal entry button",
  },
  "journal.amountMustBeNumber": {
    message: "金额必须是有效数字",
    description: "Validation error when amount is not numeric",
  },
  "journal.amountPlaceholder": {
    message: "金额（例如：100.00）",
    description: "Placeholder for amount field",
  },
  "journal.amountRequired": {
    message: "金额为必填项",
    description: "Validation error when amount is missing",
  },
  "journal.amountBlankShared": {
    message: "分录 {number} 需要金额：只能有一项分录留空。",
    description:
      "Shown under a new transaction's blank amount when another posting is blank too, so neither can be balanced automatically; {number} is the posting's position, 1 for the first",
  },
  "journal.amountNothingToBalance": {
    message: "分录 {number} 需要金额：没有剩余的 {currency} 可供平衡。",
    description:
      "Shown under a new transaction's blank amount when the other postings leave nothing in its currency to balance automatically; {number} is the posting's position, {currency} a currency code such as USD",
  },
  "journal.atLeastTwoPostings": {
    message: "至少需要两个分录",
    description: "Validation error when less than two postings exist",
  },
  "journal.balance": {
    message: "余额",
    description: "Balance entry type",
  },
  "journal.balanceHeader": {
    message: "余额",
    description: "Table header for balance column",
  },
  "journal.balancesAfterEntry": {
    message: "交易后余额",
    description: "Section header showing account balances after transaction",
  },
  "journal.balancesBeforeEntry": {
    message: "交易前余额",
    description: "Section header showing account balances before transaction",
  },
  "journal.budget": {
    message: "预算",
    description: "Label for budget custom subtype filter",
  },
  "journal.budgetEntries": {
    message: "预算条目",
    description: "Filter tooltip for budget entries",
  },
  "journal.cleared": {
    message: "*",
    description: "Label for cleared transaction subtype filter",
  },
  "journal.clearedTransactions": {
    message: "已确认的交易",
    description: "Filter tooltip for cleared transactions",
  },
  "journal.close": {
    message: "关闭",
    description: "Close account entry type filter",
  },
  "journal.createNewJournalEntry": {
    message: "为此账本创建新日记账条目",
    description: "Dialog description for new entry",
  },
  "journal.createAccountEntry": {
    message: "创建账户条目",
    description:
      "Button text to create an open account entry in the new directive dialog",
  },
  "journal.createBalanceEntry": {
    message: "创建余额条目",
    description: "Button text to create balance entry",
  },
  "journal.balanceCheckedAtStartOfDay": {
    message:
      "余额在其日期当天开始时检查，早于当天的交易。对账单的期末余额，请使用对账单结束日的次日。",
    description:
      "Under the New Entry Balance form's fields: when the ledger checks a balance assertion, and which date to give a bank statement's closing balance",
  },
  "journal.balanceUseNextDay": {
    message: "使用次日（{date}）",
    description:
      "Button beside the ledger's refusal of a balance entry; it changes only the Date field to the following day and sends nothing. {date} is that day as yyyy-MM-dd, e.g. 2026-08-21",
  },
  "journal.createNoteEntry": {
    message: "创建备注条目",
    description: "Button text to create note entry",
  },
  "journal.createTransactionEntry": {
    message: "创建交易条目",
    description: "Button text to create transaction entry",
  },
  "journal.currencyPlaceholder": {
    message: "货币（例如：USD）",
    description: "Placeholder for currency field",
  },
  "journal.currencyRequired": {
    message: "货币为必填项",
    description: "Validation error when currency is missing",
  },
  "journal.custom": {
    message: "自定义",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "商品",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "事件",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "查询",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "日期",
    description: "Label for date field",
  },
  "journal.discovered": {
    message: "发现",
    description: "Label for discovered document subtype filter",
  },
  "journal.discoveredDocuments": {
    message: "发现的文档",
    description: "Filter tooltip for discovered documents",
  },
  "journal.copyLink": {
    message: "复制链接",
    description: "Button that copies the URL of this ledger entry's page",
  },
  "journal.document": {
    message: "文档",
    description: "Document entry type filter",
  },
  "journal.downloadFilteredEntries": {
    message:
      "下载按所选日期、账户和搜索表达式筛选的源交易与余额断言。分录类型与交易状态筛选器不适用。",
    description: "Honest scope for the plaintext journal export dialog",
  },
  "journal.openEntryPage": {
    message: "打开分录页面",
    description: "Link to the standalone page for this ledger entry",
  },
  "journal.entryContext": {
    message: "条目上下文",
    description: "Dialog title for entry context",
  },
  "journal.entryNotFound": {
    message: "在 {ledgerName} 中找不到条目",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message: "该条目可能已被编辑或删除。编辑条目会更改其链接。",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.entryContextDescription": {
    message: "{entry} 的源文本和文件位置。",
    description:
      "Screen-reader description of the entry context dialog; {entry} is the entry's date, payee and narration",
  },
  "journal.entryCreatedSuccess": {
    message: "条目创建成功",
    description: "Success message after creating entry",
  },
  "journal.entryHiddenByFilters": {
    message: "以下筛选条件隐藏了新记录。{filters}",
    description:
      "Success toast description naming the time or account filters hiding the new entry",
  },
  "journal.clearEntryFilters": {
    message: "清除这些筛选条件",
    description:
      "Success toast action to clear the filters hiding the new entry",
  },
  "journal.entryLocation": {
    message: "位置：",
    description: "Label for entry location in file",
  },
  "journal.entryLocationUnavailable": {
    message: "无法定位源文件",
    description: "当分录上下文没有可导航的文件名/行号时显示",
  },
  "journal.entrySource": {
    message: "分录源文本",
    description: "Accessible name of the journal entry's source editor",
  },
  "journal.openEntrySource": {
    message: "打开源文件 {location}",
    description: "Accessible name for the entry source location control",
  },
  "journal.errorLoadingJournalEntries": {
    message: "加载日记账条目时出错",
    description: "Error message prefix for journal loading failures",
  },
  "journal.export": {
    message: "导出",
    description: "Button label to export",
  },
  "journal.exportJournal": {
    message: "导出日记账",
    description: "Dialog title for exporting journal",
  },
  "journal.exporting": {
    message: "导出中...",
    description: "Button state while exporting",
  },
  "journal.failedToCreateBalance": {
    message: "创建余额条目失败",
    description: "Error message when balance entry creation fails",
  },
  "journal.failedToCreateNote": {
    message: "创建备注条目失败",
    description: "Error message when note entry creation fails",
  },
  "journal.failedToCreateTransaction": {
    message: "创建交易失败",
    description: "Error message when transaction creation fails",
  },
  "journal.failedToExportJournal": {
    message: "导出日记账失败",
    description: "Error message when journal export fails",
  },
  "journal.flag": {
    message: "标记",
    description: "Accessible name for the journal flag column",
  },
  "journal.notBooked": {
    message: "未入账，不计入余额",
    description:
      "Badge on a journal transaction the ledger could not book (for example a sale with no matching lot): it is listed so it can be fixed, but no balance counts it",
  },
  "journal.accountJournalTable": {
    message: "账户日记账",
    description: "Accessible name for the account journal table",
  },
  "journal.journalTable": {
    message: "日记账",
    description: "Accessible name for the ledger journal table",
  },
  "journal.journal": {
    message: "日记账",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.journalExportedSuccess": {
    message: "日记账导出成功",
    description: "Success message after exporting journal",
  },
  "journal.linked": {
    message: "链接",
    description: "Label for linked document subtype filter",
  },
  "journal.linkedDocuments": {
    message: "链接的文档",
    description: "Filter tooltip for linked documents",
  },
  "journal.loadingEntryContext": {
    message: "加载条目上下文...",
    description: "Loading message while fetching entry context",
  },
  "journal.metadata": {
    message: "元数据",
    description: "Label for metadata toggle filter",
  },
  "journal.narrationPlaceholder": {
    message: "备注",
    description: "Placeholder for narration field",
  },
  "journal.narrationTagsAndLinksHint": {
    message: "在末尾添加标签（{tagExample}）或链接（{linkExample}）。",
    description: "Hint for adding tags and links after transaction narration",
  },
  "journal.newEntry": {
    message: "新建条目",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "未找到货币",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "未找到符合当前筛选条件的日记账条目。",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noJournalEntriesOfSelectedTypes": {
    message: "尚无所选类型的日记账条目。",
    description: "Empty journal message without a scope filter",
  },
  "journal.noNarrationsFound": {
    message: "未找到备注",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "未找到收款人",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "备注",
    description: "Note entry type",
  },
  "journal.noteContent": {
    message: "备注内容",
    description: "Placeholder for note content field",
  },
  "journal.noteContentRequired": {
    message: "备注内容为必填项",
    description: "Validation error when note content is missing",
  },
  "journal.open": {
    message: "开立",
    description: "Open account entry type filter",
  },
  "journal.other": {
    message: "其他",
    description: "Label for other transaction subtype filter",
  },
  "journal.otherTransactions": {
    message: "其他交易",
    description: "Filter tooltip for other transactions",
  },
  "journal.pad": {
    message: "补平",
    description: "Pad entry type filter",
  },
  "journal.payeePlaceholder": {
    message: "收款人",
    description: "Placeholder for payee field",
  },
  "journal.pending": {
    message: "!",
    description: "Label for pending transaction subtype filter",
  },
  "journal.pendingTransactions": {
    message: "待处理的交易",
    description: "Filter tooltip for pending transactions",
  },
  "journal.postings": {
    message: "过账条目",
    description: "Label for postings toggle filter",
  },
  "journal.postingCost": {
    message: "成本",
    description:
      "Label for the unit lot cost in expanded journal posting details",
  },
  "journal.price": {
    message: "价格",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "选择账户...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "选择货币...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "选择描述...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "选择收款人...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.toggleMetadata": {
    message: "切换元数据",
    description: "Filter tooltip to show/hide metadata",
  },
  "journal.togglePostings": {
    message: "切换过账",
    description: "Filter tooltip to show/hide postings",
  },
  "journal.transaction": {
    message: "交易",
    description: "Singular form of transaction",
  },
  "journal.unitsHeader": {
    message: "单位",
    description: "Table header for units column",
  },
  "journal.unknownDirectiveType": {
    message: "未知指令类型",
    description: "Message shown for unrecognized beancount directive types",
  },
  "journal.sourceModified": {
    message: "源已被修改",
    description: "Notice that entry source has unsaved changes",
  },
  "journal.sourceCarriageReturn": {
    message:
      "此条目的某一行中含有回车符。编辑器将其显示为换行，保存后会以换行符取代。",
    description:
      "Warning under the entry source editor when a line of the entry holds a lone carriage return character, for example in an imported narration",
  },
  "journal.entrySavedSuccess": {
    message: "条目保存成功",
    description: "Toast shown after saving an entry",
  },
  "journal.entryDeleteTitle": {
    message: "删除条目",
    description: "Dialog title for the entry deletion confirmation",
  },
  "journal.entryDeleteDescription": {
    message:
      "要删除位于 {location} 的条目吗？该条目将从账本中移除，且无法在应用内撤销。",
    description:
      "Confirmation message for deleting a journal entry. {location} is replaced with the entry's source location.",
  },
  "journal.entryDeleteConfirm": {
    message: "删除条目",
    description: "Confirm button label in the entry deletion confirmation",
  },
  "journal.entryDeleteCancel": {
    message: "取消",
    description: "Cancel button label in the entry deletion confirmation",
  },
  "journal.entryDeletedSuccess": {
    message: "条目删除成功",
    description: "Toast shown after deleting an entry",
  },
  "journal.noEntryContext": {
    message: "没有可用的条目上下文数据",
    description: "Empty state for entry context",
  },
  "journal.accumulated": {
    message: "累计",
    description:
      "Label before the account's actual balance on a failed assertion",
  },
  "journal.fromAccount": {
    message: "来自",
    description: "Label before a pad source account",
  },
  "journal.clearedStatus": {
    message: "已确认",
    description: "Cleared transaction status",
  },
  "journal.pendingStatus": {
    message: "待定",
    description: "Pending transaction status",
  },
  "journal.addPosting": {
    message: "添加分录",
    description: "Accessible name for adding a transaction posting row",
  },
  "journal.removePosting": {
    message: "删除分录 {number}",
    description:
      "Accessible name for removing a numbered transaction posting row",
  },
  "journal.payee": {
    message: "收款人",
    description: "Label for the payee field",
  },
  "journal.accountLabel": {
    message: "账户",
    description: "Label for the account field of a directive form",
  },
  "journal.amountLabel": {
    message: "金额",
    description: "Label for the amount field of a directive form",
  },
  "journal.currencyLabel": {
    message: "货币",
    description: "Label for the currency field of a directive form",
  },
  "journal.postingAccount": {
    message: "分录 {number} 账户",
    description:
      "Accessible label for a numbered transaction posting's account field",
  },
  "journal.postingAmount": {
    message: "分录 {number} 金额",
    description:
      "Accessible label for a numbered transaction posting's amount field",
  },
  "journal.postingCurrency": {
    message: "分录 {number} 货币",
    description:
      "Accessible label for a numbered transaction posting's currency field",
  },
  "journal.postingsUnbalanced": {
    message:
      "分录不平衡：相差 {residual}。请调整金额，或清空其中一项以自动平衡。",
    description:
      "Shown when a new transaction's postings leave a residual; {residual} is the amount and currency, e.g. 1 USD",
  },
  "journal.accountNotOpen": {
    message: "{account} 在此账本中未开立。",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "同时在 {date} 开立 {account}",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} 已于 {date} 关闭，早于此分录。",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} 于 {date} 开立，晚于此分录。",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message: "{account} 仅为 {currencies} 开立，账本将拒绝 {currency}。",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "journal.discardEntryEditTitle": {
    message: "放弃编辑？",
    description:
      "Title of the confirmation shown when leaving Entry Context with unsaved source edits",
  },
  "journal.discardEntryEditDescription": {
    message: "对此分录源文本的更改尚未保存。",
    description: "Body of the Entry Context discard confirmation",
  },
  "journal.keepEditing": {
    message: "继续编辑",
    description:
      "Button that returns to the Entry Context editor with the edit intact",
  },
  "journal.discardEntryEdit": {
    message: "放弃",
    description: "Button that discards the Entry Context edit and leaves",
  },
  "journal.entryChangedElsewhere": {
    message:
      "此分录在你打开后已被更改或删除，因此你的编辑未保存。请复制你的编辑，然后重新加载以查看最新版本。",
    description:
      "Entry Context save refused because the entry changed elsewhere since it was opened",
  },
  "journal.entryChangedElsewhereNotDeleted": {
    message:
      "此分录在你打开后已被更改或删除，因此未能删除。请重新加载以查看最新版本。",
    description:
      "Entry Context delete refused because the entry changed or was removed elsewhere since it was opened",
  },
  "journal.entryRefusal.oneAtATime": {
    message: "此编辑器一次只能修改一条分录。请删除多出的分录，或改为编辑文件。",
    description:
      "Entry Context save refused because the edited source holds more than one entry",
  },
  "journal.entryRefusal.useDelete": {
    message: "要删除此分录，请使用“{delete}”。",
    description:
      "Entry Context save refused because the edited source is empty or holds no entry; {delete} is the Delete button's label",
  },
  "journal.entryRefusal.dateIndented": {
    message: "日期行必须从行首开始，日期前不能有空格。",
    description:
      "Entry Context save refused because the entry's date line starts with a space",
  },
  "journal.entryRefusal.indentPostings": {
    message: "请将每条过账记录缩进写在日期行下方。",
    description:
      "Entry Context save refused because a posting line is not indented under the date line",
  },
  "journal.entryRefusal.dashedDate": {
    message: "请将日期写作 {date}。这是同一日期，采用此编辑器保存的格式。",
    description:
      "Entry Context save refused because the entry's date is written another way Beancount reads, such as 2026/08/25 or 2026-8-25; {date} is the same date as YYYY-MM-DD",
  },
  "journal.entryRefusal.notAnEntry": {
    message: "“{keyword}”行用于配置账本，应写在文件中，而不是分录里。",
    description:
      "Entry Context save refused because the source holds a ledger configuration line; {keyword} is option, plugin or include",
  },
  "journal.entryRefusal.controlCharacter": {
    message: "此编辑会添加一个不可见的控制字符（{code}）。请将其删除后再保存。",
    description:
      "Entry Context save refused because the edit adds a control character; {code} is its U+XXXX code point",
  },
  "journal.copyMyEdit": {
    message: "复制我的编辑",
    description: "Copies the unsaved Entry Context edit to the clipboard",
  },
  "journal.reloadEntries": {
    message: "重新加载",
    description:
      "Closes Entry Context and refreshes the journal to show the latest entries",
  },
  "journal.autoAmount": {
    message: "汽车",
    description: "Label for an automatically balanced amount",
  },
  "journal.generatedEntryTitle": {
    message: "自动生成的条目",
    description:
      "Heading for the read-only panel shown for a generated (padding) entry",
  },
  "journal.generatedConversionExplanation": {
    message:
      "该换算是为了清除按时间限定的账户日记账中的残余成本余额而生成的，因此没有可查看、编辑或删除的源代码行。",
    description:
      "Explains that a generated conversion entry has no editable source directive",
  },
  "journal.generatedEntryExplanation": {
    message: "Beancount 为余额检查插入了此补差条目，因此无法在此编辑或删除。",
    description: "Explains why a generated padding entry is read-only",
  },
  "journal.generatedOpeningExplanation": {
    message:
      "该期初余额是在将账户日记账限定到某个时间范围时生成的，因此没有可查看、编辑或删除的源代码行。",
    description:
      "Explains that a generated opening-balance entry has no editable source directive",
  },
  "journal.narration": {
    message: "摘要",
    description: "Label for narration field",
  },

  "journal.backToJournal": {
    message: "返回日记账",
    description: "Link from the entry page back to the ledger journal",
  },
  "journal.entryPageTitle": {
    message: "分录",
    description: "Entry page heading for a shared ledger entry URL",
  },
  "journal.entryPageDescription": {
    message: "{ledgerName} 中分录的源上下文。",
    description:
      "Entry page description; {ledgerName} is the ledger display name",
  },
  "journal.managedPriceEntryExplanation": {
    message:
      "此价格来自托管数据源 {source}。它会自动更新，无法在此编辑或删除；如需覆盖，请为该日期添加你自己的价格条目。",
    description:
      "Shown on a price entry that comes from a managed price include. {source} is the feed URL.",
  },
  "journal.pluginCopyExplanation": {
    message:
      "此条目由插件根据另一条目生成，因此无法在此编辑或删除。请改为修改源条目。",
    description:
      "Shown on an entry a plugin generated as a copy of another one.",
  },
  "journal.openSourceEntry": {
    message: "打开源条目",
    description: "Link from a plugin copy to the entry it was made from.",
  },
  "journal.openPad": {
    message: "打开 pad 指令",
    description: "Link from a generated padding entry to its pad directive",
  },
  "journal.discoveredDocumentExplanation": {
    message:
      "此文档来自账本的文档文件夹。它在账本文件中没有对应的行，因此无法在此编辑或删除；重命名、移动或删除该文件会改变它。",
    description:
      'Shown in Entry Context on a document that Beancount\'s option "documents" found in a folder, instead of the source editor.',
  },
  "journal.discoveredDocumentFile": {
    message: "文件",
    description:
      "Label for the repository path of a document found in the ledger's documents folder.",
  },
  "journal.openDocumentInFiles": {
    message: "在文件中打开 {file}",
    description:
      "Accessible name of the link that opens a discovered document's file in the Files page. {file} is the file's repository path.",
  },
};

export default zhJournal;
