export interface TranslationEntry {
  message: string;
  description: string;
}

const ruJournal: Record<string, TranslationEntry> = {
  "journal.openEntryWithContext": {
    message: "Открыть запись {entry} (строка {position})",
    description:
      "Accessible name for opening Entry Context, including the entry identity and row position",
  },
  "journal.showEntryPostings_one": {
    message: "Показать {count} проводку для {entry} (строка {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.showEntryPostings_few": {
    message: "Показать {count} проводки для {entry} (строка {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.showEntryPostings_many": {
    message: "Показать {count} проводок для {entry} (строка {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.showEntryPostings_other": {
    message: "Показать {count} проводки для {entry} (строка {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_one": {
    message: "Скрыть {count} проводку для {entry} (строка {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_few": {
    message: "Скрыть {count} проводки для {entry} (строка {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_many": {
    message: "Скрыть {count} проводок для {entry} (строка {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_other": {
    message: "Скрыть {count} проводки для {entry} (строка {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.visibleEntryPostings_one": {
    message: "Показана {count} проводка для {entry} (строка {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.visibleEntryPostings_few": {
    message: "Показаны {count} проводки для {entry} (строка {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.visibleEntryPostings_many": {
    message: "Показано {count} проводок для {entry} (строка {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.visibleEntryPostings_other": {
    message: "Показано {count} проводки для {entry} (строка {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.entryCount_one": {
    message: "{shown} запись",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.entryCount_few": {
    message: "{shown} записи",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.entryCount_many": {
    message: "{shown} записей",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.entryCount_other": {
    message: "{shown} записи",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.multiplePostings": {
    message: "Несколько проводок",
    description:
      "In a Journal row's amount column, for an entry no single amount sums up, such as a payroll",
  },
  "journal.entryHeader": {
    message: "Запись",
    description:
      "Column header (for screen readers) over each Journal entry's name and details",
  },
  "journal.showLabel": {
    message: "Показать",
    description:
      "Caption before the Journal's display toggles (Metadata, Postings): what each row shows",
  },
  "journal.otherStatus": {
    message: "Прочие",
    description:
      "Beside the literal flag on the Journal's third flag filter: transactions with a flag other than cleared (*) or pending (!)",
  },
  "journal.entryTypes": {
    message: "Типы записей",
    description:
      "On narrow screens, the Journal's control that lists and opens the entry-type and display choices",
  },
  "journal.allEntryTypes": {
    message: "Все",
    description:
      "Shown in the Journal's entry-type control when no type is chosen, so every type is listed",
  },
  "journal.editSource": {
    message: "Изменить исходный текст",
    description:
      "On a phone, the button in an entry's dialog that reveals the entry's source text for editing",
  },
  "journal.balanceMatches": {
    message: "Сходится",
    description:
      "Beside a balance assertion in the Journal whose asserted amount matches the ledger's balance",
  },
  "journal.balanceNotChecked": {
    message: "Проверка не выполнена, потому что счёт ещё не был открыт",
    description:
      "Journal warning for a balance assertion without an account Open directive on or before its date. Links to the ledger errors.",
  },
  "journal.balanceFailed": {
    message: "Не совпадает",
    description:
      "Status on a Journal balance assertion whose expected and actual balances differ",
  },
  "journal.balanceTooMuch": {
    message: "На {amount} больше",
    description:
      "The actual balance exceeds the assertion by {amount}, including its unit",
  },
  "journal.balanceTooLittle": {
    message: "На {amount} меньше",
    description:
      "The actual balance is below the assertion by {amount}, including its unit",
  },
  "journal.balanceOffBy": {
    message: "Расхождение {amount}",
    description:
      "Beside a balance assertion in the Journal that does not match; {amount} is the difference with its currency",
  },
  "journal.layoutLabel": {
    message: "Макет",
    description:
      "Name of the Journal's choice between one line per entry and entries grouped by day",
  },
  "journal.densityCompact": {
    message: "Компактно",
    description:
      "Journal layout: one line per entry with date and status columns, for reconciling",
  },
  "journal.densityComfortable": {
    message: "Свободно",
    description:
      "Journal layout: entries grouped under their day, two lines each, for reading",
  },
  "journal.statusLabel": {
    message: "Статус",
    description:
      "Name of the Journal's group of transaction filters by flag: all, cleared (*), pending (!), other",
  },
  "journal.viewLabel": {
    message: "Вид",
    description:
      "Button on the Journal's filter bar, on phones and tablets, that opens what each row shows and the layout",
  },
  "journal.openRegister": {
    message: "Открыть {account} с текущим остатком",
    description:
      "Link above the Journal when it is filtered to one account, to that account's register, which shows the balance after every entry; {account} is the full account name",
  },
  "journal.readFailedLedgerUnchanged": {
    message:
      "В вашей книге ничего не изменилось. Попробуйте ещё раз или вернитесь через минуту.",
    description:
      "Under the Journal's error heading when its entries could not be read because of a server error, beside a Try Again button",
  },
  "journal.account": {
    message: "Счёт",
    description: "Singular form of account, used as tab label",
  },
  "journal.accountPlaceholder": {
    message: "Счёт (например, Assets:Bank:Checking)",
    description: "Placeholder for account field",
  },
  "journal.accountRequired": {
    message: "Счёт обязателен",
    description: "Validation error when account is missing",
  },
  "journal.addNewJournalEntry": {
    message: "Добавить новую запись в журнал",
    description: "Aria label for add new journal entry button",
  },
  "journal.amountMustBeNumber": {
    message: "Сумма должна быть допустимым числом",
    description: "Validation error when amount is not numeric",
  },
  "journal.amountPlaceholder": {
    message: "Сумма (например, 100.00)",
    description: "Placeholder for amount field",
  },
  "journal.amountRequired": {
    message: "Сумма обязательна",
    description: "Validation error when amount is missing",
  },
  "journal.amountBlankShared": {
    message:
      "Для проводки {number} нужна сумма: пустой можно оставить только одну проводку.",
    description:
      "Shown under a new transaction's blank amount when another posting is blank too, so neither can be balanced automatically; {number} is the posting's position, 1 for the first",
  },
  "journal.amountNothingToBalance": {
    message:
      "Для проводки {number} нужна сумма: в {currency} нет остатка для балансировки.",
    description:
      "Shown under a new transaction's blank amount when the other postings leave nothing in its currency to balance automatically; {number} is the posting's position, {currency} a currency code such as USD",
  },
  "journal.atLeastTwoPostings": {
    message: "Требуется минимум две проводки",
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
    message: "Балансы после записи",
    description: "Section header showing account balances after transaction",
  },
  "journal.balancesBeforeEntry": {
    message: "Балансы до записи",
    description: "Section header showing account balances before transaction",
  },
  "journal.budget": {
    message: "B",
    description: "Label for budget custom subtype filter",
  },
  "journal.budgetEntries": {
    message: "Записи бюджета",
    description: "Filter tooltip for budget entries",
  },
  "journal.cleared": {
    message: "*",
    description: "Label for cleared transaction subtype filter",
  },
  "journal.clearedTransactions": {
    message: "Проведённые транзакции",
    description: "Filter tooltip for cleared transactions",
  },
  "journal.close": {
    message: "Закрыть",
    description: "Close account entry type filter",
  },
  "journal.createNewJournalEntry": {
    message: "Создать новую запись в журнале для этой главной книги",
    description: "Dialog description for new entry",
  },
  "journal.createAccountEntry": {
    message: "Создать запись счёта",
    description:
      "Button text to create an open account entry in the new directive dialog",
  },
  "journal.createBalanceEntry": {
    message: "Создать запись баланса",
    description: "Button text to create balance entry",
  },
  "journal.balanceCheckedAtStartOfDay": {
    message:
      "Баланс проверяется на начало своей даты, до операций этого дня. Для конечного остатка по выписке укажите день после окончания выписки.",
    description:
      "Under the New Entry Balance form's fields: when the ledger checks a balance assertion, and which date to give a bank statement's closing balance",
  },
  "journal.balanceUseNextDay": {
    message: "Использовать следующий день, {date}",
    description:
      "Button beside the ledger's refusal of a balance entry; it changes only the Date field to the following day and sends nothing. {date} is that day as yyyy-MM-dd, e.g. 2026-08-21",
  },
  "journal.createNoteEntry": {
    message: "Создать запись заметки",
    description: "Button text to create note entry",
  },
  "journal.createTransactionEntry": {
    message: "Создать запись транзакции",
    description: "Button text to create transaction entry",
  },
  "journal.currencyPlaceholder": {
    message: "Валюта (например, USD)",
    description: "Placeholder for currency field",
  },
  "journal.currencyRequired": {
    message: "Валюта обязательна",
    description: "Validation error when currency is missing",
  },
  "journal.custom": {
    message: "Произвольный",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "Товар",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "Событие",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "Запрос",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "Дата",
    description: "Label for date field",
  },
  "journal.discovered": {
    message: "D",
    description: "Label for discovered document subtype filter",
  },
  "journal.discoveredDocuments": {
    message: "Обнаруженные документы",
    description: "Filter tooltip for discovered documents",
  },
  "journal.copyLink": {
    message: "Копировать ссылку",
    description: "Button that copies the URL of this ledger entry's page",
  },
  "journal.document": {
    message: "Документ",
    description: "Document entry type filter",
  },
  "journal.downloadFilteredEntries": {
    message:
      "Скачивает исходные транзакции и проверки баланса, ограниченные выбранной датой, счётом и поисковым выражением. Фильтры типа записи и статуса транзакции не применяются.",
    description: "Honest scope for the plaintext journal export dialog",
  },
  "journal.openEntryPage": {
    message: "Открыть страницу записи",
    description: "Link to the standalone page for this ledger entry",
  },
  "journal.entryContext": {
    message: "Контекст записи",
    description: "Dialog title for entry context",
  },
  "journal.entryNotFound": {
    message: "Запись не найдена в книге {ledgerName}",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "Возможно, запись изменили или удалили. При редактировании записи ссылка на неё меняется.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.entryContextDescription": {
    message: "Исходный текст и расположение в файле для {entry}.",
    description:
      "Screen-reader description of the entry context dialog; {entry} is the entry's date, payee and narration",
  },
  "journal.entryCreatedSuccess": {
    message: "Запись успешно создана",
    description: "Success message after creating entry",
  },
  "journal.entryHiddenByFilters": {
    message: "Эти фильтры скрывают новую запись. {filters}",
    description:
      "Success toast description naming the time or account filters hiding the new entry",
  },
  "journal.clearEntryFilters": {
    message: "Сбросить эти фильтры",
    description:
      "Success toast action to clear the filters hiding the new entry",
  },
  "journal.entryLocation": {
    message: "Расположение:",
    description: "Label for entry location in file",
  },
  "journal.entryLocationUnavailable": {
    message: "Расположение источника недоступно",
    description:
      "Показывается, когда у контекста записи нет файла/строки для перехода",
  },
  "journal.entrySource": {
    message: "Исходный текст записи",
    description: "Accessible name of the journal entry's source editor",
  },
  "journal.openEntrySource": {
    message: "Открыть источник в {location}",
    description: "Accessible name for the entry source location control",
  },
  "journal.errorLoadingJournalEntries": {
    message: "Ошибка загрузки записей журнала",
    description: "Error message prefix for journal loading failures",
  },
  "journal.export": {
    message: "Экспорт",
    description: "Button label to export",
  },
  "journal.exportJournal": {
    message: "Экспорт журнала",
    description: "Dialog title for exporting journal",
  },
  "journal.exporting": {
    message: "Экспортирование...",
    description: "Button state while exporting",
  },
  "journal.failedToCreateBalance": {
    message: "Не удалось создать запись баланса",
    description: "Error message when balance entry creation fails",
  },
  "journal.failedToCreateNote": {
    message: "Не удалось создать заметку",
    description: "Error message when note entry creation fails",
  },
  "journal.failedToCreateTransaction": {
    message: "Не удалось создать транзакцию",
    description: "Error message when transaction creation fails",
  },
  "journal.failedToExportJournal": {
    message: "Не удалось экспортировать журнал",
    description: "Error message when journal export fails",
  },
  "journal.flag": {
    message: "Флаг",
    description: "Accessible name for the journal flag column",
  },
  "journal.notBooked": {
    message: "Не проведена, не учитывается",
    description:
      "Badge on a journal transaction the ledger could not book (for example a sale with no matching lot): it is listed so it can be fixed, but no balance counts it",
  },
  "journal.accountJournalTable": {
    message: "Журнал счёта",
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
    message: "Журнал успешно экспортирован",
    description: "Success message after exporting journal",
  },
  "journal.linked": {
    message: "L",
    description: "Label for linked document subtype filter",
  },
  "journal.linkedDocuments": {
    message: "Связанные документы",
    description: "Filter tooltip for linked documents",
  },
  "journal.loadingEntryContext": {
    message: "Загрузка контекста записи...",
    description: "Loading message while fetching entry context",
  },
  "journal.metadata": {
    message: "Метаданные",
    description: "Label for metadata toggle filter",
  },
  "journal.narrationPlaceholder": {
    message: "Описание",
    description: "Placeholder for narration field",
  },
  "journal.narrationTagsAndLinksHint": {
    message: "Добавьте теги ({tagExample}) или ссылки ({linkExample}) в конце.",
    description: "Hint for adding tags and links after transaction narration",
  },
  "journal.newEntry": {
    message: "Новая запись",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "Валюты не найдены",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "Записи журнала не найдены для текущих фильтров.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noJournalEntriesOfSelectedTypes": {
    message: "В журнале пока нет записей выбранных типов.",
    description: "Empty journal message without a scope filter",
  },
  "journal.noNarrationsFound": {
    message: "Описания не найдены",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "Получатели платежей не найдены",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "Заметка",
    description: "Note entry type",
  },
  "journal.noteContent": {
    message: "Содержание заметки",
    description: "Placeholder for note content field",
  },
  "journal.noteContentRequired": {
    message: "Содержание заметки обязательно",
    description: "Validation error when note content is missing",
  },
  "journal.open": {
    message: "Открыть",
    description: "Open account entry type filter",
  },
  "journal.other": {
    message: "x",
    description: "Label for other transaction subtype filter",
  },
  "journal.otherTransactions": {
    message: "Прочие транзакции",
    description: "Filter tooltip for other transactions",
  },
  "journal.pad": {
    message: "Заполнение",
    description: "Pad entry type filter",
  },
  "journal.payeePlaceholder": {
    message: "Получатель",
    description: "Placeholder for payee field",
  },
  "journal.pending": {
    message: "!",
    description: "Label for pending transaction subtype filter",
  },
  "journal.pendingTransactions": {
    message: "Ожидающие транзакции",
    description: "Filter tooltip for pending transactions",
  },
  "journal.postings": {
    message: "Проводки",
    description: "Label for postings toggle filter",
  },
  "journal.postingCost": {
    message: "Себестоимость",
    description:
      "Label for the unit lot cost in expanded journal posting details",
  },
  "journal.price": {
    message: "Цена",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "Выберите счёт...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "Выберите валюту...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "Выберите описание...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "Выберите получателя платежа...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.toggleMetadata": {
    message: "Переключить метаданные",
    description: "Filter tooltip to show/hide metadata",
  },
  "journal.togglePostings": {
    message: "Переключить проводки",
    description: "Filter tooltip to show/hide postings",
  },
  "journal.transaction": {
    message: "Транзакция",
    description: "Singular form of transaction",
  },
  "journal.unitsHeader": {
    message: "Единицы",
    description: "Table header for units column",
  },
  "journal.unknownDirectiveType": {
    message: "Неизвестный тип директивы",
    description: "Message shown for unrecognized beancount directive types",
  },
  "journal.sourceModified": {
    message: "Источник изменен.",
    description: "Notice that entry source has unsaved changes",
  },
  "journal.sourceCarriageReturn": {
    message:
      "В этой записи внутри строки есть символ возврата каретки. Редактор показывает его как перенос строки, и при сохранении на его месте останется перенос строки.",
    description:
      "Warning under the entry source editor when a line of the entry holds a lone carriage return character, for example in an imported narration",
  },
  "journal.entrySavedSuccess": {
    message: "Запись успешно сохранена",
    description: "Toast shown after saving an entry",
  },
  "journal.entryDeleteTitle": {
    message: "Удалить запись",
    description: "Dialog title for the entry deletion confirmation",
  },
  "journal.entryDeleteDescription": {
    message:
      "Удалить запись в {location}? Она будет удалена из книги, и это действие нельзя отменить в приложении.",
    description:
      "Confirmation message for deleting a journal entry. {location} is replaced with the entry's source location.",
  },
  "journal.entryDeleteConfirm": {
    message: "Удалить запись",
    description: "Confirm button label in the entry deletion confirmation",
  },
  "journal.entryDeleteCancel": {
    message: "Отмена",
    description: "Cancel button label in the entry deletion confirmation",
  },
  "journal.entryDeletedSuccess": {
    message: "Запись успешно удалена",
    description: "Toast shown after deleting an entry",
  },
  "journal.noEntryContext": {
    message: "Данные контекста ввода недоступны.",
    description: "Empty state for entry context",
  },
  "journal.accumulated": {
    message: "накопилось",
    description:
      "Label before the account's actual balance on a failed assertion",
  },
  "journal.fromAccount": {
    message: "из",
    description: "Label before a pad source account",
  },
  "journal.clearedStatus": {
    message: "Проведена",
    description: "Cleared transaction status",
  },
  "journal.pendingStatus": {
    message: "Ожидается",
    description: "Pending transaction status",
  },
  "journal.addPosting": {
    message: "Добавить проводку",
    description: "Accessible name for adding a transaction posting row",
  },
  "journal.removePosting": {
    message: "Удалить проводку {number}",
    description:
      "Accessible name for removing a numbered transaction posting row",
  },
  "journal.payee": {
    message: "Получатель",
    description: "Label for the payee field",
  },
  "journal.accountLabel": {
    message: "Счёт",
    description: "Label for the account field of a directive form",
  },
  "journal.amountLabel": {
    message: "Сумма",
    description: "Label for the amount field of a directive form",
  },
  "journal.currencyLabel": {
    message: "Валюта",
    description: "Label for the currency field of a directive form",
  },
  "journal.postingAccount": {
    message: "Счёт проводки {number}",
    description:
      "Accessible label for a numbered transaction posting's account field",
  },
  "journal.postingAmount": {
    message: "Сумма проводки {number}",
    description:
      "Accessible label for a numbered transaction posting's amount field",
  },
  "journal.postingCurrency": {
    message: "Валюта проводки {number}",
    description:
      "Accessible label for a numbered transaction posting's currency field",
  },
  "journal.postingsUnbalanced": {
    message:
      "Проводки не сбалансированы: остаток {residual}. Измените сумму или очистите одну, чтобы она рассчиталась автоматически.",
    description:
      "Shown when a new transaction's postings leave a residual; {residual} is the amount and currency, e.g. 1 USD",
  },
  "journal.accountNotOpen": {
    message: "Счёт {account} не открыт в этой книге.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "Также открыть {account} {date}",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "Счёт {account} закрыт {date}, до этой записи.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "Счёт {account} открывается {date}, после этой записи.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "Счёт {account} открыт только для {currencies}, поэтому книга отклонит {currency}.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "journal.discardEntryEditTitle": {
    message: "Отменить правку?",
    description:
      "Title of the confirmation shown when leaving Entry Context with unsaved source edits",
  },
  "journal.discardEntryEditDescription": {
    message: "Изменения исходного текста этой записи не сохранены.",
    description: "Body of the Entry Context discard confirmation",
  },
  "journal.keepEditing": {
    message: "Продолжить правку",
    description:
      "Button that returns to the Entry Context editor with the edit intact",
  },
  "journal.discardEntryEdit": {
    message: "Отменить",
    description: "Button that discards the Entry Context edit and leaves",
  },
  "journal.entryChangedElsewhere": {
    message:
      "Эта запись изменена или удалена с момента открытия, поэтому правка не сохранена. Скопируйте правку и перезагрузите, чтобы увидеть последнюю версию.",
    description:
      "Entry Context save refused because the entry changed elsewhere since it was opened",
  },
  "journal.entryChangedElsewhereNotDeleted": {
    message:
      "Эта запись изменилась или уже удалена с момента открытия, поэтому удалить её не удалось. Перезагрузите, чтобы увидеть последнюю версию.",
    description:
      "Entry Context delete refused because the entry changed or was removed elsewhere since it was opened",
  },
  "journal.entryRefusal.oneAtATime": {
    message:
      "Этот редактор изменяет только одну запись за раз. Удалите лишнюю запись или отредактируйте файл.",
    description:
      "Entry Context save refused because the edited source holds more than one entry",
  },
  "journal.entryRefusal.useDelete": {
    message: "Чтобы удалить эту запись, используйте «{delete}».",
    description:
      "Entry Context save refused because the edited source is empty or holds no entry; {delete} is the Delete button's label",
  },
  "journal.entryRefusal.dateIndented": {
    message:
      "Строка с датой должна начинаться с начала строки, без пробела перед датой.",
    description:
      "Entry Context save refused because the entry's date line starts with a space",
  },
  "journal.entryRefusal.indentPostings": {
    message: "Сделайте отступ для каждой проводки под строкой с датой.",
    description:
      "Entry Context save refused because a posting line is not indented under the date line",
  },
  "journal.entryRefusal.dashedDate": {
    message:
      "Запишите дату как {date}. Это та же дата в том виде, в котором её сохраняет редактор.",
    description:
      "Entry Context save refused because the entry's date is written another way Beancount reads, such as 2026/08/25 or 2026-8-25; {date} is the same date as YYYY-MM-DD",
  },
  "journal.entryRefusal.notAnEntry": {
    message:
      "Строки «{keyword}» настраивают книгу и должны быть в файле, а не в записи.",
    description:
      "Entry Context save refused because the source holds a ledger configuration line; {keyword} is option, plugin or include",
  },
  "journal.entryRefusal.controlCharacter": {
    message:
      "Эта правка добавляет невидимый управляющий символ ({code}). Удалите его и сохраните снова.",
    description:
      "Entry Context save refused because the edit adds a control character; {code} is its U+XXXX code point",
  },
  "journal.copyMyEdit": {
    message: "Скопировать мою правку",
    description: "Copies the unsaved Entry Context edit to the clipboard",
  },
  "journal.reloadEntries": {
    message: "Перезагрузить",
    description:
      "Closes Entry Context and refreshes the journal to show the latest entries",
  },
  "journal.autoAmount": {
    message: "авто",
    description: "Label for an automatically balanced amount",
  },
  "journal.generatedEntryTitle": {
    message: "Сгенерированная запись",
    description:
      "Heading for the read-only panel shown for a generated (padding) entry",
  },
  "journal.generatedConversionExplanation": {
    message:
      "Это преобразование создано, чтобы закрыть остаточное сальдо по себестоимости в журнале, ограниченном по времени, поэтому у него нет исходной строки для просмотра, изменения или удаления.",
    description:
      "Explains that a generated conversion entry has no editable source directive",
  },
  "journal.generatedEntryExplanation": {
    message:
      "Beancount добавил эту корректировку для проверки баланса, поэтому её нельзя изменить или удалить здесь.",
    description: "Explains why a generated padding entry is read-only",
  },
  "journal.generatedOpeningExplanation": {
    message:
      "Это начальное сальдо создано при ограничении журнала счёта временным диапазоном, поэтому у него нет исходной строки для просмотра, изменения или удаления.",
    description:
      "Explains that a generated opening-balance entry has no editable source directive",
  },
  "journal.narration": {
    message: "Описание",
    description: "Label for narration field",
  },

  "journal.backToJournal": {
    message: "Назад к журналу",
    description: "Link from the entry page back to the ledger journal",
  },
  "journal.entryPageTitle": {
    message: "Запись",
    description: "Entry page heading for a shared ledger entry URL",
  },
  "journal.entryPageDescription": {
    message: "Исходный контекст записи в {ledgerName}.",
    description:
      "Entry page description; {ledgerName} is the ledger display name",
  },
  "journal.managedPriceEntryExplanation": {
    message:
      "Эта цена получена из управляемого источника {source}. Она обновляется автоматически и не может быть изменена или удалена здесь; чтобы заменить её, добавьте собственную запись цены на эту дату.",
    description:
      "Shown on a price entry that comes from a managed price include. {source} is the feed URL.",
  },
  "journal.pluginCopyExplanation": {
    message:
      "Плагин создал эту запись из другой, поэтому её нельзя изменить или удалить здесь. Измените исходную запись.",
    description:
      "Shown on an entry a plugin generated as a copy of another one.",
  },
  "journal.openSourceEntry": {
    message: "Открыть исходную запись",
    description: "Link from a plugin copy to the entry it was made from.",
  },
  "journal.openPad": {
    message: "Открыть директиву pad",
    description: "Link from a generated padding entry to its pad directive",
  },
  "journal.discoveredDocumentExplanation": {
    message:
      "Этот документ взят из папки документов книги. У него нет строки в файлах книги, поэтому его нельзя изменить или удалить здесь; он меняется при переименовании, перемещении или удалении файла.",
    description:
      'Shown in Entry Context on a document that Beancount\'s option "documents" found in a folder, instead of the source editor.',
  },
  "journal.discoveredDocumentFile": {
    message: "Файл",
    description:
      "Label for the repository path of a document found in the ledger's documents folder.",
  },
  "journal.openDocumentInFiles": {
    message: "Открыть {file} в разделе «Файлы»",
    description:
      "Accessible name of the link that opens a discovered document's file in the Files page. {file} is the file's repository path.",
  },
};

export default ruJournal;
