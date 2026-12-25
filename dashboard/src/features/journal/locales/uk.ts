export interface TranslationEntry {
  message: string;
  description: string;
}

const ukJournal: Record<string, TranslationEntry> = {
  "journal.openEntryWithContext": {
    message: "Відкрити запис {entry} (рядок {position})",
    description:
      "Accessible name for opening Entry Context, including the entry identity and row position",
  },
  "journal.showEntryPostings_one": {
    message: "Показати {count} проведення для {entry} (рядок {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.showEntryPostings_few": {
    message: "Показати {count} проведення для {entry} (рядок {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.showEntryPostings_many": {
    message: "Показати {count} проведень для {entry} (рядок {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.showEntryPostings_other": {
    message: "Показати {count} проведення для {entry} (рядок {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_one": {
    message: "Сховати {count} проведення для {entry} (рядок {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_few": {
    message: "Сховати {count} проведення для {entry} (рядок {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_many": {
    message: "Сховати {count} проведень для {entry} (рядок {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_other": {
    message: "Сховати {count} проведення для {entry} (рядок {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.visibleEntryPostings_one": {
    message: "Показано {count} проведення для {entry} (рядок {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.visibleEntryPostings_few": {
    message: "Показано {count} проведення для {entry} (рядок {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.visibleEntryPostings_many": {
    message: "Показано {count} проведень для {entry} (рядок {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.visibleEntryPostings_other": {
    message: "Показано {count} проведення для {entry} (рядок {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.entryCount_one": {
    message: "{shown} запис",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.entryCount_few": {
    message: "{shown} записи",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.entryCount_many": {
    message: "{shown} записів",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.entryCount_other": {
    message: "{shown} запису",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.multiplePostings": {
    message: "Кілька проведень",
    description:
      "In a Journal row's amount column, for an entry no single amount sums up, such as a payroll",
  },
  "journal.entryHeader": {
    message: "Запис",
    description:
      "Column header (for screen readers) over each Journal entry's name and details",
  },
  "journal.showLabel": {
    message: "Показати",
    description:
      "Caption before the Journal's display toggles (Metadata, Postings): what each row shows",
  },
  "journal.otherStatus": {
    message: "Інші",
    description:
      "Beside the literal flag on the Journal's third flag filter: transactions with a flag other than cleared (*) or pending (!)",
  },
  "journal.entryTypes": {
    message: "Типи записів",
    description:
      "On narrow screens, the Journal's control that lists and opens the entry-type and display choices",
  },
  "journal.allEntryTypes": {
    message: "Усі",
    description:
      "Shown in the Journal's entry-type control when no type is chosen, so every type is listed",
  },
  "journal.editSource": {
    message: "Редагувати джерело",
    description:
      "On a phone, the button in an entry's dialog that reveals the entry's source text for editing",
  },
  "journal.balanceMatches": {
    message: "Збігається",
    description:
      "Beside a balance assertion in the Journal whose asserted amount matches the ledger's balance",
  },
  "journal.balanceNotChecked": {
    message: "Перевірку не виконано, бо рахунок ще не було відкрито",
    description:
      "Journal warning for a balance assertion without an account Open directive on or before its date. Links to the ledger errors.",
  },
  "journal.balanceFailed": {
    message: "Не збігається",
    description:
      "Status on a Journal balance assertion whose expected and actual balances differ",
  },
  "journal.balanceTooMuch": {
    message: "На {amount} більше",
    description:
      "The actual balance exceeds the assertion by {amount}, including its unit",
  },
  "journal.balanceTooLittle": {
    message: "На {amount} менше",
    description:
      "The actual balance is below the assertion by {amount}, including its unit",
  },
  "journal.balanceOffBy": {
    message: "Розбіжність {amount}",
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
    message: "Просторо",
    description:
      "Journal layout: entries grouped under their day, two lines each, for reading",
  },
  "journal.statusLabel": {
    message: "Статус",
    description:
      "Name of the Journal's group of transaction filters by flag: all, cleared (*), pending (!), other",
  },
  "journal.viewLabel": {
    message: "Вигляд",
    description:
      "Button on the Journal's filter bar, on phones and tablets, that opens what each row shows and the layout",
  },
  "journal.openRegister": {
    message: "Відкрити {account} з поточним залишком",
    description:
      "Link above the Journal when it is filtered to one account, to that account's register, which shows the balance after every entry; {account} is the full account name",
  },
  "journal.readFailedLedgerUnchanged": {
    message:
      "У вашій книзі нічого не змінилося. Спробуйте ще раз або поверніться за хвилину.",
    description:
      "Under the Journal's error heading when its entries could not be read because of a server error, beside a Try Again button",
  },
  "journal.account": {
    message: "Рахунок",
    description: "Singular form of account, used as tab label",
  },
  "journal.accountPlaceholder": {
    message: "Рахунок (напр., Assets:Bank:Checking)",
    description: "Placeholder for account field",
  },
  "journal.accountRequired": {
    message: "Рахунок обов'язковий",
    description: "Validation error when account is missing",
  },
  "journal.addNewJournalEntry": {
    message: "Додати новий запис журналу",
    description: "Aria label for add new journal entry button",
  },
  "journal.amountMustBeNumber": {
    message: "Сума має бути дійсним числом",
    description: "Validation error when amount is not numeric",
  },
  "journal.amountPlaceholder": {
    message: "Сума (напр., 100.00)",
    description: "Placeholder for amount field",
  },
  "journal.amountRequired": {
    message: "Сума обов'язкова",
    description: "Validation error when amount is missing",
  },
  "journal.amountBlankShared": {
    message:
      "Для проводки {number} потрібна сума: порожньою можна залишити лише одну проводку.",
    description:
      "Shown under a new transaction's blank amount when another posting is blank too, so neither can be balanced automatically; {number} is the posting's position, 1 for the first",
  },
  "journal.amountNothingToBalance": {
    message:
      "Для проводки {number} потрібна сума: у {currency} немає залишку для балансування.",
    description:
      "Shown under a new transaction's blank amount when the other postings leave nothing in its currency to balance automatically; {number} is the posting's position, {currency} a currency code such as USD",
  },
  "journal.atLeastTwoPostings": {
    message: "Потрібно щонайменше дві проводки",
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
    message: "Баланси після запису",
    description: "Section header showing account balances after transaction",
  },
  "journal.balancesBeforeEntry": {
    message: "Баланси до запису",
    description: "Section header showing account balances before transaction",
  },
  "journal.budget": {
    message: "Б",
    description: "Label for budget custom subtype filter",
  },
  "journal.budgetEntries": {
    message: "Записи бюджету",
    description: "Filter tooltip for budget entries",
  },
  "journal.cleared": {
    message: "*",
    description: "Label for cleared transaction subtype filter",
  },
  "journal.clearedTransactions": {
    message: "Проведені транзакції",
    description: "Filter tooltip for cleared transactions",
  },
  "journal.close": {
    message: "Закрити",
    description: "Close account entry type filter",
  },
  "journal.createNewJournalEntry": {
    message: "Створити новий запис журналу для цієї книги",
    description: "Dialog description for new entry",
  },
  "journal.createAccountEntry": {
    message: "Створити запис рахунку",
    description:
      "Button text to create an open account entry in the new directive dialog",
  },
  "journal.createBalanceEntry": {
    message: "Створити запис балансу",
    description: "Button text to create balance entry",
  },
  "journal.balanceCheckedAtStartOfDay": {
    message:
      "Баланс перевіряється на початок своєї дати, до операцій цього дня. Для кінцевого залишку з виписки вкажіть день після закінчення виписки.",
    description:
      "Under the New Entry Balance form's fields: when the ledger checks a balance assertion, and which date to give a bank statement's closing balance",
  },
  "journal.balanceUseNextDay": {
    message: "Використати наступний день, {date}",
    description:
      "Button beside the ledger's refusal of a balance entry; it changes only the Date field to the following day and sends nothing. {date} is that day as yyyy-MM-dd, e.g. 2026-08-21",
  },
  "journal.createNoteEntry": {
    message: "Створити запис нотатки",
    description: "Button text to create note entry",
  },
  "journal.createTransactionEntry": {
    message: "Створити запис транзакції",
    description: "Button text to create transaction entry",
  },
  "journal.currencyPlaceholder": {
    message: "Валюта (напр., USD)",
    description: "Placeholder for currency field",
  },
  "journal.currencyRequired": {
    message: "Валюта обов'язкова",
    description: "Validation error when currency is missing",
  },
  "journal.custom": {
    message: "Власний",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "Товар",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "Подія",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "Запит",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "Дата",
    description: "Label for date field",
  },
  "journal.discovered": {
    message: "В",
    description: "Label for discovered document subtype filter",
  },
  "journal.discoveredDocuments": {
    message: "Виявлені документи",
    description: "Filter tooltip for discovered documents",
  },
  "journal.copyLink": {
    message: "Копіювати посилання",
    description: "Button that copies the URL of this ledger entry's page",
  },
  "journal.document": {
    message: "Документ",
    description: "Document entry type filter",
  },
  "journal.downloadFilteredEntries": {
    message:
      "Завантажує вихідні транзакції та перевірки балансу, обмежені вибраною датою, рахунком і пошуковим виразом. Фільтри типу запису та статусу транзакції не застосовуються.",
    description: "Honest scope for the plaintext journal export dialog",
  },
  "journal.openEntryPage": {
    message: "Відкрити сторінку запису",
    description: "Link to the standalone page for this ledger entry",
  },
  "journal.entryContext": {
    message: "Контекст запису",
    description: "Dialog title for entry context",
  },
  "journal.entryNotFound": {
    message: "Запис не знайдено в книзі {ledgerName}",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "Можливо, запис відредагували або видалили. Після редагування запису посилання на нього змінюється.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.entryContextDescription": {
    message: "Джерело та розташування у файлі для {entry}.",
    description:
      "Screen-reader description of the entry context dialog; {entry} is the entry's date, payee and narration",
  },
  "journal.entryCreatedSuccess": {
    message: "Запис успішно створено",
    description: "Success message after creating entry",
  },
  "journal.entryHiddenByFilters": {
    message: "Ці фільтри приховують новий запис. {filters}",
    description:
      "Success toast description naming the time or account filters hiding the new entry",
  },
  "journal.clearEntryFilters": {
    message: "Очистити ці фільтри",
    description:
      "Success toast action to clear the filters hiding the new entry",
  },
  "journal.entryLocation": {
    message: "Розташування:",
    description: "Label for entry location in file",
  },
  "journal.entryLocationUnavailable": {
    message: "Розташування джерела недоступне",
    description:
      "Показується, коли в контексті запису немає файлу/рядка для переходу",
  },
  "journal.entrySource": {
    message: "Вихідний текст запису",
    description: "Accessible name of the journal entry's source editor",
  },
  "journal.openEntrySource": {
    message: "Відкрити джерело в {location}",
    description: "Accessible name for the entry source location control",
  },
  "journal.errorLoadingJournalEntries": {
    message: "Помилка завантаження записів журналу",
    description: "Error message prefix for journal loading failures",
  },
  "journal.export": {
    message: "Експорт",
    description: "Button label to export",
  },
  "journal.exportJournal": {
    message: "Експорт журналу",
    description: "Dialog title for exporting journal",
  },
  "journal.exporting": {
    message: "Експортування...",
    description: "Button state while exporting",
  },
  "journal.failedToCreateBalance": {
    message: "Не вдалося створити запис балансу",
    description: "Error message when balance entry creation fails",
  },
  "journal.failedToCreateNote": {
    message: "Не вдалося створити запис примітки",
    description: "Error message when note entry creation fails",
  },
  "journal.failedToCreateTransaction": {
    message: "Не вдалося створити транзакцію",
    description: "Error message when transaction creation fails",
  },
  "journal.failedToExportJournal": {
    message: "Не вдалося експортувати журнал",
    description: "Error message when journal export fails",
  },
  "journal.flag": {
    message: "Прапорець",
    description: "Accessible name for the journal flag column",
  },
  "journal.notBooked": {
    message: "Не проведена, не враховується",
    description:
      "Badge on a journal transaction the ledger could not book (for example a sale with no matching lot): it is listed so it can be fixed, but no balance counts it",
  },
  "journal.accountJournalTable": {
    message: "Журнал рахунку",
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
    message: "Журнал успішно експортовано",
    description: "Success message after exporting journal",
  },
  "journal.linked": {
    message: "П",
    description: "Label for linked document subtype filter",
  },
  "journal.linkedDocuments": {
    message: "Пов'язані документи",
    description: "Filter tooltip for linked documents",
  },
  "journal.loadingEntryContext": {
    message: "Завантаження контексту запису...",
    description: "Loading message while fetching entry context",
  },
  "journal.metadata": {
    message: "Метадані",
    description: "Label for metadata toggle filter",
  },
  "journal.narrationPlaceholder": {
    message: "Опис",
    description: "Placeholder for narration field",
  },
  "journal.narrationTagsAndLinksHint": {
    message:
      "Додайте теги ({tagExample}) або посилання ({linkExample}) в кінці.",
    description: "Hint for adding tags and links after transaction narration",
  },
  "journal.newEntry": {
    message: "Новий запис",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "Валют не знайдено",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "Записів журналу для поточних фільтрів не знайдено.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noJournalEntriesOfSelectedTypes": {
    message: "У журналі поки немає записів вибраних типів.",
    description: "Empty journal message without a scope filter",
  },
  "journal.noNarrationsFound": {
    message: "Описів не знайдено",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "Отримувачів не знайдено",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "Примітка",
    description: "Note entry type",
  },
  "journal.noteContent": {
    message: "Вміст примітки",
    description: "Placeholder for note content field",
  },
  "journal.noteContentRequired": {
    message: "Вміст примітки обов'язковий",
    description: "Validation error when note content is missing",
  },
  "journal.open": {
    message: "Відкрити",
    description: "Open account entry type filter",
  },
  "journal.other": {
    message: "х",
    description: "Label for other transaction subtype filter",
  },
  "journal.otherTransactions": {
    message: "Інші транзакції",
    description: "Filter tooltip for other transactions",
  },
  "journal.pad": {
    message: "Заповнення",
    description: "Pad entry type filter",
  },
  "journal.payeePlaceholder": {
    message: "Отримувач",
    description: "Placeholder for payee field",
  },
  "journal.pending": {
    message: "!",
    description: "Label for pending transaction subtype filter",
  },
  "journal.pendingTransactions": {
    message: "Очікувані транзакції",
    description: "Filter tooltip for pending transactions",
  },
  "journal.postings": {
    message: "Проведення",
    description: "Label for postings toggle filter",
  },
  "journal.postingCost": {
    message: "Собівартість",
    description:
      "Label for the unit lot cost in expanded journal posting details",
  },
  "journal.price": {
    message: "Ціна",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "Виберіть рахунок...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "Виберіть валюту...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "Виберіть опис...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "Виберіть отримувача...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.toggleMetadata": {
    message: "Перемкнути метадані",
    description: "Filter tooltip to show/hide metadata",
  },
  "journal.togglePostings": {
    message: "Перемкнути проведення",
    description: "Filter tooltip to show/hide postings",
  },
  "journal.transaction": {
    message: "Транзакція",
    description: "Singular form of transaction",
  },
  "journal.unitsHeader": {
    message: "Одиниці",
    description: "Table header for units column",
  },
  "journal.unknownDirectiveType": {
    message: "Невідомий тип директиви",
    description: "Message shown for unrecognized beancount directive types",
  },
  "journal.sourceModified": {
    message: "Джерело змінено",
    description: "Notice that entry source has unsaved changes",
  },
  "journal.sourceCarriageReturn": {
    message:
      "Цей запис містить усередині рядка символ повернення каретки. Редактор показує його як розрив рядка, і після збереження на його місці залишиться розрив рядка.",
    description:
      "Warning under the entry source editor when a line of the entry holds a lone carriage return character, for example in an imported narration",
  },
  "journal.entrySavedSuccess": {
    message: "Запис успішно збережено",
    description: "Toast shown after saving an entry",
  },
  "journal.entryDeleteTitle": {
    message: "Видалити запис",
    description: "Dialog title for the entry deletion confirmation",
  },
  "journal.entryDeleteDescription": {
    message:
      "Видалити запис у {location}? Його буде вилучено з книги, і цю дію не можна скасувати в застосунку.",
    description:
      "Confirmation message for deleting a journal entry. {location} is replaced with the entry's source location.",
  },
  "journal.entryDeleteConfirm": {
    message: "Видалити запис",
    description: "Confirm button label in the entry deletion confirmation",
  },
  "journal.entryDeleteCancel": {
    message: "Скасувати",
    description: "Cancel button label in the entry deletion confirmation",
  },
  "journal.entryDeletedSuccess": {
    message: "Запис успішно видалено",
    description: "Toast shown after deleting an entry",
  },
  "journal.noEntryContext": {
    message: "Немає даних про контекст запису",
    description: "Empty state for entry context",
  },
  "journal.accumulated": {
    message: "накопичено",
    description:
      "Label before the account's actual balance on a failed assertion",
  },
  "journal.fromAccount": {
    message: "від",
    description: "Label before a pad source account",
  },
  "journal.clearedStatus": {
    message: "Проведена",
    description: "Cleared transaction status",
  },
  "journal.pendingStatus": {
    message: "Очікує на розгляд",
    description: "Pending transaction status",
  },
  "journal.addPosting": {
    message: "Додати проводку",
    description: "Accessible name for adding a transaction posting row",
  },
  "journal.removePosting": {
    message: "Видалити проводку {number}",
    description:
      "Accessible name for removing a numbered transaction posting row",
  },
  "journal.payee": {
    message: "Отримувач",
    description: "Label for the payee field",
  },
  "journal.accountLabel": {
    message: "Рахунок",
    description: "Label for the account field of a directive form",
  },
  "journal.amountLabel": {
    message: "Сума",
    description: "Label for the amount field of a directive form",
  },
  "journal.currencyLabel": {
    message: "Валюта",
    description: "Label for the currency field of a directive form",
  },
  "journal.postingAccount": {
    message: "Рахунок проводки {number}",
    description:
      "Accessible label for a numbered transaction posting's account field",
  },
  "journal.postingAmount": {
    message: "Сума проводки {number}",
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
      "Проводки не збалансовані: залишок {residual}. Змініть суму або очистьте одну, щоб її було розраховано автоматично.",
    description:
      "Shown when a new transaction's postings leave a residual; {residual} is the amount and currency, e.g. 1 USD",
  },
  "journal.accountNotOpen": {
    message: "Рахунок {account} не відкрито в цій книзі.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "Також відкрити {account} {date}",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "Рахунок {account} закрито {date}, до цього запису.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "Рахунок {account} відкривається {date}, після цього запису.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "Рахунок {account} відкрито лише для {currencies}, тому книга відхилить {currency}.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "journal.discardEntryEditTitle": {
    message: "Скасувати редагування?",
    description:
      "Title of the confirmation shown when leaving Entry Context with unsaved source edits",
  },
  "journal.discardEntryEditDescription": {
    message: "Зміни вихідного тексту цього запису не збережено.",
    description: "Body of the Entry Context discard confirmation",
  },
  "journal.keepEditing": {
    message: "Продовжити редагування",
    description:
      "Button that returns to the Entry Context editor with the edit intact",
  },
  "journal.discardEntryEdit": {
    message: "Скасувати",
    description: "Button that discards the Entry Context edit and leaves",
  },
  "journal.entryChangedElsewhere": {
    message:
      "Цей запис змінено або видалено відтоді, як ви його відкрили, тому редагування не збережено. Скопіюйте редагування та перезавантажте, щоб побачити останню версію.",
    description:
      "Entry Context save refused because the entry changed elsewhere since it was opened",
  },
  "journal.entryChangedElsewhereNotDeleted": {
    message:
      "Цей запис змінено або вже видалено відтоді, як ви його відкрили, тому його не видалено. Перезавантажте, щоб побачити останню версію.",
    description:
      "Entry Context delete refused because the entry changed or was removed elsewhere since it was opened",
  },
  "journal.entryRefusal.oneAtATime": {
    message:
      "Цей редактор змінює лише один запис за раз. Видаліть зайвий запис або відредагуйте файл.",
    description:
      "Entry Context save refused because the edited source holds more than one entry",
  },
  "journal.entryRefusal.useDelete": {
    message: "Щоб видалити цей запис, скористайтеся «{delete}».",
    description:
      "Entry Context save refused because the edited source is empty or holds no entry; {delete} is the Delete button's label",
  },
  "journal.entryRefusal.dateIndented": {
    message:
      "Рядок із датою має починатися з початку рядка, без пробілу перед датою.",
    description:
      "Entry Context save refused because the entry's date line starts with a space",
  },
  "journal.entryRefusal.indentPostings": {
    message: "Зробіть відступ для кожного проведення під рядком із датою.",
    description:
      "Entry Context save refused because a posting line is not indented under the date line",
  },
  "journal.entryRefusal.dashedDate": {
    message:
      "Запишіть дату як {date}. Це та сама дата у вигляді, у якому її зберігає редактор.",
    description:
      "Entry Context save refused because the entry's date is written another way Beancount reads, such as 2026/08/25 or 2026-8-25; {date} is the same date as YYYY-MM-DD",
  },
  "journal.entryRefusal.notAnEntry": {
    message:
      "Рядки «{keyword}» налаштовують книгу й мають бути у файлі, а не в записі.",
    description:
      "Entry Context save refused because the source holds a ledger configuration line; {keyword} is option, plugin or include",
  },
  "journal.entryRefusal.controlCharacter": {
    message:
      "Ця правка додає невидимий керівний символ ({code}). Видаліть його та збережіть знову.",
    description:
      "Entry Context save refused because the edit adds a control character; {code} is its U+XXXX code point",
  },
  "journal.copyMyEdit": {
    message: "Скопіювати моє редагування",
    description: "Copies the unsaved Entry Context edit to the clipboard",
  },
  "journal.reloadEntries": {
    message: "Перезавантажити",
    description:
      "Closes Entry Context and refreshes the journal to show the latest entries",
  },
  "journal.autoAmount": {
    message: "авто",
    description: "Label for an automatically balanced amount",
  },
  "journal.generatedEntryTitle": {
    message: "Згенерований запис",
    description:
      "Heading for the read-only panel shown for a generated (padding) entry",
  },
  "journal.generatedConversionExplanation": {
    message:
      "Це перетворення створено, щоб закрити залишкове сальдо собівартості в журналі, обмеженому за часом, тож у нього немає вихідного рядка для перегляду, редагування чи видалення.",
    description:
      "Explains that a generated conversion entry has no editable source directive",
  },
  "journal.generatedEntryExplanation": {
    message:
      "Beancount додав це вирівнювання для перевірки балансу, тому його не можна змінити чи видалити тут.",
    description: "Explains why a generated padding entry is read-only",
  },
  "journal.generatedOpeningExplanation": {
    message:
      "Це початкове сальдо створено під час обмеження журналу рахунку часовим діапазоном, тож у нього немає вихідного рядка для перегляду, редагування чи видалення.",
    description:
      "Explains that a generated opening-balance entry has no editable source directive",
  },
  "journal.narration": {
    message: "Опис",
    description: "Label for narration field",
  },

  "journal.backToJournal": {
    message: "Назад до журналу",
    description: "Link from the entry page back to the ledger journal",
  },
  "journal.entryPageTitle": {
    message: "Запис",
    description: "Entry page heading for a shared ledger entry URL",
  },
  "journal.entryPageDescription": {
    message: "Вихідний контекст запису в {ledgerName}.",
    description:
      "Entry page description; {ledgerName} is the ledger display name",
  },
  "journal.managedPriceEntryExplanation": {
    message:
      "Ця ціна надходить із керованого джерела {source}. Вона оновлюється автоматично й не може бути змінена чи видалена тут; щоб замінити її, додайте власний запис ціни на цю дату.",
    description:
      "Shown on a price entry that comes from a managed price include. {source} is the feed URL.",
  },
  "journal.pluginCopyExplanation": {
    message:
      "Плагін створив цей запис з іншого, тому його не можна змінити чи видалити тут. Змініть натомість вихідний запис.",
    description:
      "Shown on an entry a plugin generated as a copy of another one.",
  },
  "journal.openSourceEntry": {
    message: "Відкрити вихідний запис",
    description: "Link from a plugin copy to the entry it was made from.",
  },
  "journal.openPad": {
    message: "Відкрити директиву pad",
    description: "Link from a generated padding entry to its pad directive",
  },
  "journal.discoveredDocumentExplanation": {
    message:
      "Цей документ походить із папки документів книги. Він не має рядка у файлах книги, тому його не можна змінити чи видалити тут; він змінюється, коли файл перейменовують, переміщують або видаляють.",
    description:
      'Shown in Entry Context on a document that Beancount\'s option "documents" found in a folder, instead of the source editor.',
  },
  "journal.discoveredDocumentFile": {
    message: "Файл",
    description:
      "Label for the repository path of a document found in the ledger's documents folder.",
  },
  "journal.openDocumentInFiles": {
    message: "Відкрити {file} у розділі «Файли»",
    description:
      "Accessible name of the link that opens a discovered document's file in the Files page. {file} is the file's repository path.",
  },
};

export default ukJournal;
