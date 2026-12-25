export interface TranslationEntry {
  message: string;
  description: string;
}

const bgJournal: Record<string, TranslationEntry> = {
  "journal.openEntryWithContext": {
    message: "Отваряне на запис {entry} (ред {position})",
    description:
      "Accessible name for opening Entry Context, including the entry identity and row position",
  },
  "journal.showEntryPostings_one": {
    message: "Показване на {count} проводка за {entry} (ред {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.showEntryPostings_other": {
    message: "Показване на {count} проводки за {entry} (ред {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_one": {
    message: "Скриване на {count} проводка за {entry} (ред {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_other": {
    message: "Скриване на {count} проводки за {entry} (ред {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.visibleEntryPostings_one": {
    message: "{count} проводка е показана за {entry} (ред {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.visibleEntryPostings_other": {
    message: "{count} проводки са показани за {entry} (ред {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.entryCount_one": {
    message: "{shown} запис",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.entryCount_other": {
    message: "{shown} записа",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.multiplePostings": {
    message: "Няколко осчетоводявания",
    description:
      "In a Journal row's amount column, for an entry no single amount sums up, such as a payroll",
  },
  "journal.entryHeader": {
    message: "Запис",
    description:
      "Column header (for screen readers) over each Journal entry's name and details",
  },
  "journal.showLabel": {
    message: "Показване",
    description:
      "Caption before the Journal's display toggles (Metadata, Postings): what each row shows",
  },
  "journal.otherStatus": {
    message: "Други",
    description:
      "Beside the literal flag on the Journal's third flag filter: transactions with a flag other than cleared (*) or pending (!)",
  },
  "journal.entryTypes": {
    message: "Видове записи",
    description:
      "On narrow screens, the Journal's control that lists and opens the entry-type and display choices",
  },
  "journal.allEntryTypes": {
    message: "Всички",
    description:
      "Shown in the Journal's entry-type control when no type is chosen, so every type is listed",
  },
  "journal.editSource": {
    message: "Редактиране на източника",
    description:
      "On a phone, the button in an entry's dialog that reveals the entry's source text for editing",
  },
  "journal.balanceMatches": {
    message: "Съвпада",
    description:
      "Beside a balance assertion in the Journal whose asserted amount matches the ledger's balance",
  },
  "journal.balanceNotChecked": {
    message: "Проверката не е извършена, защото сметката не е била открита",
    description:
      "Journal warning for a balance assertion without an account Open directive on or before its date. Links to the ledger errors.",
  },
  "journal.balanceFailed": {
    message: "Неуспешна проверка",
    description:
      "Status on a Journal balance assertion whose expected and actual balances differ",
  },
  "journal.balanceTooMuch": {
    message: "С {amount} повече",
    description:
      "The actual balance exceeds the assertion by {amount}, including its unit",
  },
  "journal.balanceTooLittle": {
    message: "С {amount} по-малко",
    description:
      "The actual balance is below the assertion by {amount}, including its unit",
  },
  "journal.balanceOffBy": {
    message: "Разлика {amount}",
    description:
      "Beside a balance assertion in the Journal that does not match; {amount} is the difference with its currency",
  },
  "journal.layoutLabel": {
    message: "Изглед",
    description:
      "Name of the Journal's choice between one line per entry and entries grouped by day",
  },
  "journal.densityCompact": {
    message: "Компактно",
    description:
      "Journal layout: one line per entry with date and status columns, for reconciling",
  },
  "journal.densityComfortable": {
    message: "Просторно",
    description:
      "Journal layout: entries grouped under their day, two lines each, for reading",
  },
  "journal.statusLabel": {
    message: "Статус",
    description:
      "Name of the Journal's group of transaction filters by flag: all, cleared (*), pending (!), other",
  },
  "journal.viewLabel": {
    message: "Преглед",
    description:
      "Button on the Journal's filter bar, on phones and tablets, that opens what each row shows and the layout",
  },
  "journal.openRegister": {
    message: "Вижте {account} с текущото салдо",
    description:
      "Link above the Journal when it is filtered to one account, to that account's register, which shows the balance after every entry; {account} is the full account name",
  },
  "journal.readFailedLedgerUnchanged": {
    message:
      "В книгата ви нищо не е променено. Опитайте отново или се върнете след минута.",
    description:
      "Under the Journal's error heading when its entries could not be read because of a server error, beside a Try Again button",
  },
  "journal.account": {
    message: "Сметка",
    description: "Singular form of account, used as tab label",
  },
  "journal.accountPlaceholder": {
    message: "Сметка (напр., Активи:Банка:Разплащателна)",
    description: "Placeholder for account field",
  },
  "journal.accountRequired": {
    message: "Сметката е задължителна",
    description: "Validation error when account is missing",
  },
  "journal.addNewJournalEntry": {
    message: "Добавяне на нов запис в журнала",
    description: "Aria label for add new journal entry button",
  },
  "journal.amountMustBeNumber": {
    message: "Сумата трябва да бъде валидно число",
    description: "Validation error when amount is not numeric",
  },
  "journal.amountPlaceholder": {
    message: "Сума (напр., 100.00)",
    description: "Placeholder for amount field",
  },
  "journal.amountRequired": {
    message: "Сумата е задължителна",
    description: "Validation error when amount is missing",
  },
  "journal.amountBlankShared": {
    message:
      "Запис {number} се нуждае от сума: само един запис може да остане празен.",
    description:
      "Shown under a new transaction's blank amount when another posting is blank too, so neither can be balanced automatically; {number} is the posting's position, 1 for the first",
  },
  "journal.amountNothingToBalance": {
    message:
      "Запис {number} се нуждае от сума: не остава нищо в {currency}, което да балансира.",
    description:
      "Shown under a new transaction's blank amount when the other postings leave nothing in its currency to balance automatically; {number} is the posting's position, {currency} a currency code such as USD",
  },
  "journal.atLeastTwoPostings": {
    message: "Изискват се поне две проводки",
    description: "Validation error when less than two postings exist",
  },
  "journal.balance": {
    message: "Баланс",
    description: "Balance entry type",
  },
  "journal.balanceHeader": {
    message: "Баланс",
    description: "Table header for balance column",
  },
  "journal.balancesAfterEntry": {
    message: "Баланси след записа",
    description: "Section header showing account balances after transaction",
  },
  "journal.balancesBeforeEntry": {
    message: "Баланси преди записа",
    description: "Section header showing account balances before transaction",
  },
  "journal.budget": {
    message: "Б",
    description: "Label for budget custom subtype filter",
  },
  "journal.budgetEntries": {
    message: "Бюджетни записи",
    description: "Filter tooltip for budget entries",
  },
  "journal.cleared": {
    message: "*",
    description: "Label for cleared transaction subtype filter",
  },
  "journal.clearedTransactions": {
    message: "Потвърдени транзакции",
    description: "Filter tooltip for cleared transactions",
  },
  "journal.close": {
    message: "Затваряне",
    description: "Close account entry type filter",
  },
  "journal.createNewJournalEntry": {
    message: "Създаване на нов запис в журнала за тази книга",
    description: "Dialog description for new entry",
  },
  "journal.createAccountEntry": {
    message: "Създаване на запис за сметка",
    description:
      "Button text to create an open account entry in the new directive dialog",
  },
  "journal.createBalanceEntry": {
    message: "Създаване на запис за баланс",
    description: "Button text to create balance entry",
  },
  "journal.balanceCheckedAtStartOfDay": {
    message:
      "Балансът се проверява в началото на датата си, преди операциите от този ден. За крайното салдо по извлечение използвайте деня след края на извлечението.",
    description:
      "Under the New Entry Balance form's fields: when the ledger checks a balance assertion, and which date to give a bank statement's closing balance",
  },
  "journal.balanceUseNextDay": {
    message: "Използване на следващия ден, {date}",
    description:
      "Button beside the ledger's refusal of a balance entry; it changes only the Date field to the following day and sends nothing. {date} is that day as yyyy-MM-dd, e.g. 2026-08-21",
  },
  "journal.createNoteEntry": {
    message: "Създаване на запис за бележка",
    description: "Button text to create note entry",
  },
  "journal.createTransactionEntry": {
    message: "Създаване на запис за транзакция",
    description: "Button text to create transaction entry",
  },
  "journal.currencyPlaceholder": {
    message: "Валута (напр., USD)",
    description: "Placeholder for currency field",
  },
  "journal.currencyRequired": {
    message: "Валутата е задължителна",
    description: "Validation error when currency is missing",
  },
  "journal.custom": {
    message: "Потребителски",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "Стока",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "Събитие",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "Търсене",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "Дата",
    description: "Label for date field",
  },
  "journal.discovered": {
    message: "О",
    description: "Label for discovered document subtype filter",
  },
  "journal.discoveredDocuments": {
    message: "Открити документи",
    description: "Filter tooltip for discovered documents",
  },
  "journal.copyLink": {
    message: "Копиране на връзката",
    description: "Button that copies the URL of this ledger entry's page",
  },
  "journal.document": {
    message: "Документ",
    description: "Document entry type filter",
  },
  "journal.downloadFilteredEntries": {
    message:
      "Изтегля изходни транзакции и балансови проверки, ограничени по избраната дата, сметка и израз за търсене. Филтрите за тип запис и статус на транзакция не важат.",
    description: "Honest scope for the plaintext journal export dialog",
  },
  "journal.openEntryPage": {
    message: "Отваряне на страницата на записа",
    description: "Link to the standalone page for this ledger entry",
  },
  "journal.entryContext": {
    message: "Контекст на запис",
    description: "Dialog title for entry context",
  },
  "journal.entryNotFound": {
    message: "Записът не е намерен в {ledgerName}",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "Записът може да е бил редактиран или изтрит. При редактиране на запис връзката към него се променя.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.entryContextDescription": {
    message: "Източник и местоположение във файла за {entry}.",
    description:
      "Screen-reader description of the entry context dialog; {entry} is the entry's date, payee and narration",
  },
  "journal.entryCreatedSuccess": {
    message: "Записът е създаден успешно",
    description: "Success message after creating entry",
  },
  "journal.entryHiddenByFilters": {
    message: "Тези филтри скриват новия запис. {filters}",
    description:
      "Success toast description naming the time or account filters hiding the new entry",
  },
  "journal.clearEntryFilters": {
    message: "Изчистете тези филтри",
    description:
      "Success toast action to clear the filters hiding the new entry",
  },
  "journal.entryLocation": {
    message: "Местоположение:",
    description: "Label for entry location in file",
  },
  "journal.entryLocationUnavailable": {
    message: "Местоположението на източника е недостъпно",
    description:
      "Показано, когато контекстът на записа няма навигируем файл/ред",
  },
  "journal.entrySource": {
    message: "Изходен текст на записа",
    description: "Accessible name of the journal entry's source editor",
  },
  "journal.openEntrySource": {
    message: "Отвори източника на {location}",
    description: "Accessible name for the entry source location control",
  },
  "journal.errorLoadingJournalEntries": {
    message: "Грешка при зареждане на записите в журнала",
    description: "Error message prefix for journal loading failures",
  },
  "journal.export": {
    message: "Експорт",
    description: "Button label to export",
  },
  "journal.exportJournal": {
    message: "Експорт на журнал",
    description: "Dialog title for exporting journal",
  },
  "journal.exporting": {
    message: "Експортиране...",
    description: "Button state while exporting",
  },
  "journal.failedToCreateBalance": {
    message: "Неуспешно създаване на запис за баланс",
    description: "Error message when balance entry creation fails",
  },
  "journal.failedToCreateNote": {
    message: "Неуспешно създаване на запис за бележка",
    description: "Error message when note entry creation fails",
  },
  "journal.failedToCreateTransaction": {
    message: "Неуспешно създаване на транзакция",
    description: "Error message when transaction creation fails",
  },
  "journal.failedToExportJournal": {
    message: "Неуспешен експорт на журнал",
    description: "Error message when journal export fails",
  },
  "journal.flag": {
    message: "Флаг",
    description: "Accessible name for the journal flag column",
  },
  "journal.notBooked": {
    message: "Не е осчетоводена, не се брои",
    description:
      "Badge on a journal transaction the ledger could not book (for example a sale with no matching lot): it is listed so it can be fixed, but no balance counts it",
  },
  "journal.accountJournalTable": {
    message: "Журнал на сметката",
    description: "Accessible name for the account journal table",
  },
  "journal.journalTable": {
    message: "Журнал",
    description: "Accessible name for the ledger journal table",
  },
  "journal.journal": {
    message: "Журнал",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.journalExportedSuccess": {
    message: "Журналът е експортиран успешно",
    description: "Success message after exporting journal",
  },
  "journal.linked": {
    message: "С",
    description: "Label for linked document subtype filter",
  },
  "journal.linkedDocuments": {
    message: "Свързани документи",
    description: "Filter tooltip for linked documents",
  },
  "journal.loadingEntryContext": {
    message: "Зареждане на контекста на запис...",
    description: "Loading message while fetching entry context",
  },
  "journal.metadata": {
    message: "Метаданни",
    description: "Label for metadata toggle filter",
  },
  "journal.narrationPlaceholder": {
    message: "Описание",
    description: "Placeholder for narration field",
  },
  "journal.narrationTagsAndLinksHint": {
    message:
      "Добавете етикети ({tagExample}) или връзки ({linkExample}) в края.",
    description: "Hint for adding tags and links after transaction narration",
  },
  "journal.newEntry": {
    message: "Нов запис",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "Няма намерени валути",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "Няма намерени записи в журнала за текущите филтри.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noJournalEntriesOfSelectedTypes": {
    message: "Все още няма записи в журнала от избраните типове.",
    description: "Empty journal message without a scope filter",
  },
  "journal.noNarrationsFound": {
    message: "Няма намерени описания",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "Няма намерени получатели",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "Бележка",
    description: "Note entry type",
  },
  "journal.noteContent": {
    message: "Съдържание на бележката",
    description: "Placeholder for note content field",
  },
  "journal.noteContentRequired": {
    message: "Съдържанието на бележката е задължително",
    description: "Validation error when note content is missing",
  },
  "journal.open": {
    message: "Отваряне",
    description: "Open account entry type filter",
  },
  "journal.other": {
    message: "д",
    description: "Label for other transaction subtype filter",
  },
  "journal.otherTransactions": {
    message: "Други транзакции",
    description: "Filter tooltip for other transactions",
  },
  "journal.pad": {
    message: "Попълване",
    description: "Pad entry type filter",
  },
  "journal.payeePlaceholder": {
    message: "Получател",
    description: "Placeholder for payee field",
  },
  "journal.pending": {
    message: "!",
    description: "Label for pending transaction subtype filter",
  },
  "journal.pendingTransactions": {
    message: "Висящи транзакции",
    description: "Filter tooltip for pending transactions",
  },
  "journal.postings": {
    message: "Публикации",
    description: "Label for postings toggle filter",
  },
  "journal.postingCost": {
    message: "Себестойност",
    description:
      "Label for the unit lot cost in expanded journal posting details",
  },
  "journal.price": {
    message: "Цена",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "Изберете сметка...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "Изберете валута...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "Изберете описание...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "Изберете получател...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.toggleMetadata": {
    message: "Превключване на метаданни",
    description: "Filter tooltip to show/hide metadata",
  },
  "journal.togglePostings": {
    message: "Превключване на проводки",
    description: "Filter tooltip to show/hide postings",
  },
  "journal.transaction": {
    message: "Транзакция",
    description: "Singular form of transaction",
  },
  "journal.unitsHeader": {
    message: "Единици",
    description: "Table header for units column",
  },
  "journal.unknownDirectiveType": {
    message: "Неизвестен тип директива",
    description: "Message shown for unrecognized beancount directive types",
  },
  "journal.sourceModified": {
    message: "Източникът е променен",
    description: "Notice that entry source has unsaved changes",
  },
  "journal.sourceCarriageReturn": {
    message:
      "Този запис има знак за връщане на каретката вътре в ред. Редакторът го показва като нов ред и при запазване на негово място остава нов ред.",
    description:
      "Warning under the entry source editor when a line of the entry holds a lone carriage return character, for example in an imported narration",
  },
  "journal.entrySavedSuccess": {
    message: "Записът е запазен успешно",
    description: "Toast shown after saving an entry",
  },
  "journal.entryDeleteTitle": {
    message: "Изтриване на записа",
    description: "Dialog title for the entry deletion confirmation",
  },
  "journal.entryDeleteDescription": {
    message:
      "Да се изтрие ли записът в {location}? Той ще бъде премахнат от счетоводната книга и не може да бъде отменен от приложението.",
    description:
      "Confirmation message for deleting a journal entry. {location} is replaced with the entry's source location.",
  },
  "journal.entryDeleteConfirm": {
    message: "Изтриване на записа",
    description: "Confirm button label in the entry deletion confirmation",
  },
  "journal.entryDeleteCancel": {
    message: "Отказ",
    description: "Cancel button label in the entry deletion confirmation",
  },
  "journal.entryDeletedSuccess": {
    message: "Записът е изтрит успешно",
    description: "Toast shown after deleting an entry",
  },
  "journal.noEntryContext": {
    message: "Няма налични данни за контекста на въвеждане",
    description: "Empty state for entry context",
  },
  "journal.accumulated": {
    message: "натрупани",
    description:
      "Label before the account's actual balance on a failed assertion",
  },
  "journal.fromAccount": {
    message: "от",
    description: "Label before a pad source account",
  },
  "journal.clearedStatus": {
    message: "Потвърдена",
    description: "Cleared transaction status",
  },
  "journal.pendingStatus": {
    message: "В очакване",
    description: "Pending transaction status",
  },
  "journal.addPosting": {
    message: "Добави запис",
    description: "Accessible name for adding a transaction posting row",
  },
  "journal.removePosting": {
    message: "Премахни запис {number}",
    description:
      "Accessible name for removing a numbered transaction posting row",
  },
  "journal.payee": {
    message: "Получател",
    description: "Label for the payee field",
  },
  "journal.accountLabel": {
    message: "Сметка",
    description: "Label for the account field of a directive form",
  },
  "journal.amountLabel": {
    message: "Сума",
    description: "Label for the amount field of a directive form",
  },
  "journal.currencyLabel": {
    message: "Валута",
    description: "Label for the currency field of a directive form",
  },
  "journal.postingAccount": {
    message: "Сметка на запис {number}",
    description:
      "Accessible label for a numbered transaction posting's account field",
  },
  "journal.postingAmount": {
    message: "Сума на запис {number}",
    description:
      "Accessible label for a numbered transaction posting's amount field",
  },
  "journal.postingCurrency": {
    message: "Валута на запис {number}",
    description:
      "Accessible label for a numbered transaction posting's currency field",
  },
  "journal.postingsUnbalanced": {
    message:
      "Записите не са балансирани: остават {residual}. Коригирайте сума или изчистете една, за да се балансира автоматично.",
    description:
      "Shown when a new transaction's postings leave a residual; {residual} is the amount and currency, e.g. 1 USD",
  },
  "journal.accountNotOpen": {
    message: "{account} не е открита в тази книга.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "Открий и {account} на {date}",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} е закрита на {date}, преди този запис.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} се открива на {date}, след този запис.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "{account} е открита само за {currencies}, затова книгата ще откаже {currency}.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "journal.discardEntryEditTitle": {
    message: "Да се отхвърли ли редакцията?",
    description:
      "Title of the confirmation shown when leaving Entry Context with unsaved source edits",
  },
  "journal.discardEntryEditDescription": {
    message: "Промените в изходния текст на този запис не са запазени.",
    description: "Body of the Entry Context discard confirmation",
  },
  "journal.keepEditing": {
    message: "Продължи редактирането",
    description:
      "Button that returns to the Entry Context editor with the edit intact",
  },
  "journal.discardEntryEdit": {
    message: "Отхвърли",
    description: "Button that discards the Entry Context edit and leaves",
  },
  "journal.entryChangedElsewhere": {
    message:
      "Този запис е променен или премахнат, откакто го отворихте, затова редакцията ви не е запазена. Копирайте редакцията си и презаредете, за да видите последната версия.",
    description:
      "Entry Context save refused because the entry changed elsewhere since it was opened",
  },
  "journal.entryChangedElsewhereNotDeleted": {
    message:
      "Този запис е променен или премахнат, откакто го отворихте, затова не е изтрит. Презаредете, за да видите последната версия.",
    description:
      "Entry Context delete refused because the entry changed or was removed elsewhere since it was opened",
  },
  "journal.entryRefusal.oneAtATime": {
    message:
      "Този редактор променя по един запис наведнъж. Премахнете допълнителния запис или редактирайте файла.",
    description:
      "Entry Context save refused because the edited source holds more than one entry",
  },
  "journal.entryRefusal.useDelete": {
    message: "За да премахнете този запис, използвайте „{delete}“.",
    description:
      "Entry Context save refused because the edited source is empty or holds no entry; {delete} is the Delete button's label",
  },
  "journal.entryRefusal.dateIndented": {
    message:
      "Редът с датата трябва да започва от началото на реда, без интервал преди датата.",
    description:
      "Entry Context save refused because the entry's date line starts with a space",
  },
  "journal.entryRefusal.indentPostings": {
    message: "Отместете всяка проводка навътре под реда с датата.",
    description:
      "Entry Context save refused because a posting line is not indented under the date line",
  },
  "journal.entryRefusal.dashedDate": {
    message:
      "Запишете датата като {date}. Това е същата дата във вида, в който този редактор я записва.",
    description:
      "Entry Context save refused because the entry's date is written another way Beancount reads, such as 2026/08/25 or 2026-8-25; {date} is the same date as YYYY-MM-DD",
  },
  "journal.entryRefusal.notAnEntry": {
    message:
      "Редовете „{keyword}“ настройват книгата; мястото им е във файла, а не в запис.",
    description:
      "Entry Context save refused because the source holds a ledger configuration line; {keyword} is option, plugin or include",
  },
  "journal.entryRefusal.controlCharacter": {
    message:
      "Тази редакция добавя невидим управляващ символ ({code}). Премахнете го и запазете отново.",
    description:
      "Entry Context save refused because the edit adds a control character; {code} is its U+XXXX code point",
  },
  "journal.copyMyEdit": {
    message: "Копирай моята редакция",
    description: "Copies the unsaved Entry Context edit to the clipboard",
  },
  "journal.reloadEntries": {
    message: "Презареди",
    description:
      "Closes Entry Context and refreshes the journal to show the latest entries",
  },
  "journal.autoAmount": {
    message: "авто",
    description: "Label for an automatically balanced amount",
  },
  "journal.generatedEntryTitle": {
    message: "Генериран запис",
    description:
      "Heading for the read-only panel shown for a generated (padding) entry",
  },
  "journal.generatedConversionExplanation": {
    message:
      "Това преобразуване е генерирано, за да изчисти остатъчното салдо по себестойност на ограничен във времето журнал, затова няма изходен ред за преглед, редакция или изтриване.",
    description:
      "Explains that a generated conversion entry has no editable source directive",
  },
  "journal.generatedEntryExplanation": {
    message:
      "Beancount добави това изравняване за проверка на баланса, затова не може да се редактира или изтрива тук.",
    description: "Explains why a generated padding entry is read-only",
  },
  "journal.generatedOpeningExplanation": {
    message:
      "Това начално салдо е генерирано при ограничаване на журнала до времеви диапазон, затова няма изходен ред за преглед, редакция или изтриване.",
    description:
      "Explains that a generated opening-balance entry has no editable source directive",
  },
  "journal.narration": {
    message: "Описание",
    description: "Label for narration field",
  },

  "journal.backToJournal": {
    message: "Назад към журнала",
    description: "Link from the entry page back to the ledger journal",
  },
  "journal.entryPageTitle": {
    message: "Запис",
    description: "Entry page heading for a shared ledger entry URL",
  },
  "journal.entryPageDescription": {
    message: "Изходен контекст за запис в {ledgerName}.",
    description:
      "Entry page description; {ledgerName} is the ledger display name",
  },
  "journal.managedPriceEntryExplanation": {
    message:
      "Тази цена идва от управлявания източник {source}. Обновява се автоматично и не може да се редактира или изтрива тук; добавете собствен запис за цена за тази дата, за да я замените.",
    description:
      "Shown on a price entry that comes from a managed price include. {source} is the feed URL.",
  },
  "journal.pluginCopyExplanation": {
    message:
      "Тази позиция е генерирана от добавка от друга, затова не може да се редактира или изтрива тук. Променете изходната позиция.",
    description:
      "Shown on an entry a plugin generated as a copy of another one.",
  },
  "journal.openSourceEntry": {
    message: "Отваряне на изходната позиция",
    description: "Link from a plugin copy to the entry it was made from.",
  },
  "journal.openPad": {
    message: "Отваряне на директивата pad",
    description: "Link from a generated padding entry to its pad directive",
  },
  "journal.discoveredDocumentExplanation": {
    message:
      "Този документ идва от папката с документи на счетоводната книга. Той няма ред във файловете на книгата, затова не може да се редактира или изтрие тук; преименуването, преместването или изтриването на файла го променя.",
    description:
      'Shown in Entry Context on a document that Beancount\'s option "documents" found in a folder, instead of the source editor.',
  },
  "journal.discoveredDocumentFile": {
    message: "Файл",
    description:
      "Label for the repository path of a document found in the ledger's documents folder.",
  },
  "journal.openDocumentInFiles": {
    message: "Отваряне на {file} във Файлове",
    description:
      "Accessible name of the link that opens a discovered document's file in the Files page. {file} is the file's repository path.",
  },
};

export default bgJournal;
