export interface TranslationEntry {
  message: string;
  description: string;
}

const ruImporter: Record<string, TranslationEntry> = {
  "importer.access.signedOut": {
    message: "Войдите, чтобы импортировать транзакции в эту книгу.",
    description: "Explanation when a signed-out visitor opens the importer",
  },
  "importer.access.title": {
    message: "Импорт недоступен",
    description: "Title when the importer cannot be used",
  },
  "importer.access.readOnly": {
    message:
      "Эта книга доступна вам только для чтения. Для импорта транзакций нужны права на запись. Вы по-прежнему можете просматривать журнал, файлы и запросы.",
    description: "Explanation when the user cannot write to the ledger",
  },
  "importer.access.unresolved": {
    message:
      "Не удалось подтвердить права на запись. Импорт недоступен, пока ваши права доступа к книге не будут определены.",
    description: "Explanation when ledger write permissions are unavailable",
  },
  // Premium Banner

  // File Upload
  "importer.upload.fileSizeError": {
    message:
      "Этот файл превышает лимит в 10 МБ. Пожалуйста, попробуйте файл поменьше.",
    description: "Error message when file size exceeds limit",
  },
  "importer.upload.unsupportedFormatError": {
    message:
      "Этот тип файла не поддерживается. Пожалуйста, используйте CSV, PDF, OFX или изображение (JPEG, PNG, GIF, WebP).",
    description: "Error message for unsupported file format",
  },
  "importer.upload.unsupportedImageError": {
    message:
      "Изображения в формате {format} нельзя прочитать. Сохраните или экспортируйте изображение в JPEG или PNG и загрузите этот файл.",
    description:
      "Refusal of an image the AI parser cannot read, such as an iPhone photo; {format} is its format such as HEIC, TIFF or SVG",
  },
  "importer.upload.spreadsheetFormatError": {
    message:
      "Файлы таблиц ({extension}) пока не поддерживаются. В табличном редакторе сохраните или экспортируйте лист как CSV UTF-8 и загрузите этот файл.",
    description:
      "Refusal of a spreadsheet upload, with how to save it as CSV; {extension} is the file's extension such as .xlsx",
  },
  "importer.upload.parsingFile": {
    message: "Чтение вашего файла\u2026",
    description: "Loading message while parsing file",
  },
  "importer.upload.chooseDifferentFile": {
    message: "Выбрать другой файл",
    description: "Button to select a different file",
  },
  "importer.upload.dragAndDrop": {
    message: "Поместите файл сюда",
    description: "Instructions for drag and drop upload",
  },
  "importer.upload.supportedFormats": {
    message: "Поддерживает CSV, PDF, OFX и изображения до 10 МБ",
    description: "Supported file formats hint",
  },
  "importer.upload.csvRowLimit_one": {
    message: "CSV-файл может содержать не более {count} строки",
    description:
      "Upload hint: the most rows one CSV import takes, plural form one",
  },
  "importer.upload.csvRowLimit_few": {
    message: "CSV-файл может содержать не более {count} строк",
    description:
      "Upload hint: the most rows one CSV import takes, plural form few",
  },
  "importer.upload.csvRowLimit_many": {
    message: "CSV-файл может содержать не более {count} строк",
    description:
      "Upload hint: the most rows one CSV import takes, plural form many",
  },
  "importer.upload.csvRowLimit_other": {
    message: "CSV-файл может содержать не более {count} строки",
    description:
      "Upload hint: the most rows one CSV import takes, plural form other",
  },
  "importer.upload.chooseFile": {
    message: "Обзор файлов",
    description: "Button to open file picker",
  },
  "importer.upload.csvFormatExample": {
    message: "Справка по формату CSV",
    description: "Label for CSV format example section",
  },
  "importer.upload.csvFormatHint": {
    message:
      "Используйте столбцы «Дата», «Описание» и «Сумма», а также «Получатель», если он есть в файле; другие столбцы, например «Остаток», игнорируются. Строки над строкой заголовка, например название счёта или период выписки, пропускаются. Столбец даты может также называться «Transaction Date», «Posting Date», «Post Date» или «Booking Date». Даты можно записывать как 2026-08-25, 08/25/2026, 25/08/2026 или 25.08.2026, а то, что идёт первым — день или месяц, определяется по файлу. Отрицательные значения обозначают расходы. Суммы должны импортироваться точно — значения, которые потеряли бы цифры, помечаются, чтобы вы могли сократить их перед продолжением.",
    description: "Instructions for CSV file format",
  },
  "importer.upload.aiProcessingHint": {
    message:
      "PDF, OFX-файлы и изображения анализируются автоматически с помощью ИИ — без ручного форматирования.",
    description: "Hint about AI processing for non-CSV files",
  },

  // Parsing Progress
  "importer.parsing.detectingFormat": {
    message: "Определение формата файла...",
    description: "Message while detecting file format",
  },
  "importer.parsing.clientParsing": {
    message: "Анализ CSV на вашем устройстве...",
    description: "Message during client-side CSV parsing",
  },
  "importer.parsing.serverParsing": {
    message: "Обработка с помощью ИИ (это может занять 5-15 секунд)...",
    description: "Message during server-side AI parsing",
  },
  "importer.parsing.processing": {
    message: "Обработка...",
    description: "Generic processing message",
  },
  "importer.parsing.serverParsingDescription": {
    message:
      "Использование ИИ для извлечения данных транзакций из вашего файла",
    description: "Description of AI parsing process",
  },
  "importer.parsing.clientParsingDescription": {
    message: "Быстрая локальная обработка для стандартного формата CSV",
    description: "Description of local CSV parsing",
  },

  // Parse Errors
  "importer.error.uploadDifferentFile": {
    message: "Загрузить другой файл",
    description: "Button to upload a different file after error",
  },
  "importer.aiOffer.title": {
    message: "Не удалось прочитать столбцы этого CSV",
    description:
      "Title when a CSV's columns could not be read by the free client parser",
  },
  "importer.aiOffer.description": {
    message:
      "Умный импорт бесплатно читает CSV-файлы со столбцами «Дата», «Описание» и «Сумма», а также «Получатель», если он есть. Этот файл можно прочитать с помощью ИИ — это расходует ваши ИИ-токены.",
    description:
      "Explains the free CSV format and that AI parsing spends AI tokens",
  },
  "importer.aiOffer.reason.malformed": {
    message:
      "Запись {record} не является корректным CSV: кавычка не закрыта или после закрывающей кавычки идёт текст.",
    description:
      "Why the free reading refused a CSV: a record breaks CSV quoting; {record} is the record's number in the file",
  },
  "importer.aiOffer.reason.columns": {
    message:
      "Строка заголовка не называет ровно по одному разу каждый из столбцов «Дата», «Описание» и «Сумма» или называет больше одного столбца «Получатель».",
    description:
      "Why the free reading refused a CSV: its header lacks a date, description or amount column, names one twice, or names more than one payee column",
  },
  "importer.aiOffer.reason.columnsOnLine": {
    message:
      "Заголовок в строке {line} не называет ровно по одному разу каждый из столбцов «Дата», «Описание» и «Сумма» или называет больше одного столбца «Получатель».",
    description:
      "Why the free reading refused a CSV: its header row, found below lines it skipped, lacks a date, description or amount column, names one twice, or names more than one payee column; {line} is the header's line number in the file",
  },
  "importer.aiOffer.reason.unknownHeader": {
    message:
      "Строка {line} похожа на строку заголовка, но умный импорт не знает таких названий столбцов: {columns}.",
    description:
      "Why the free reading refused a CSV: the line above its transactions names columns, but in words Smart Import does not read; {line} is that line's number in the file and {columns} its cells as a list",
  },
  "importer.aiOffer.reason.currencyColumn": {
    message:
      "Столбец «{column}» задаёт каждой строке свою валюту, а бесплатный импорт проводит все строки в одной валюте, которую вы выберете.",
    description:
      "Why the free reading refused a CSV: it has a currency column; {column} is the column's name as the file writes it",
  },
  "importer.aiOffer.reason.directionColumn": {
    message:
      "Столбец «{column}» указывает, дебет или кредит каждая строка, а бесплатный импорт берёт это из знака суммы.",
    description:
      "Why the free reading refused a CSV: a column of DEBIT/CREDIT words beside unsigned amounts; {column} is the column's name",
  },
  "importer.aiOffer.reason.unnamedDirectionColumn": {
    message:
      "Столбец {position} без названия указывает, дебет или кредит каждая строка, а бесплатный импорт берёт это из знака суммы.",
    description:
      "Why the free reading refused a CSV: a column with a blank header holding debit/credit words (such as S/H) beside unsigned amounts; {position} is the column's place in the header, counting from 1",
  },
  "importer.aiOffer.reason.amountColumn": {
    message:
      "Столбец «{column}» содержит ещё одну сумму, а бесплатный импорт берёт сумму каждой строки только из столбца «Сумма».",
    description:
      "Why the free reading refused a CSV: a second amount column such as Debit, Credit or Withdrawals; {column} is the column's name",
  },
  "importer.aiOffer.parseWithAi": {
    message: "Разобрать с ИИ (расходует ИИ-токены)",
    description:
      "Button that parses the unreadable CSV with AI, spending AI tokens",
  },
  "importer.error.aiQuotaReached": {
    message: "Вы израсходовали ИИ-токены этого месяца",
    description:
      "Title when AI parsing of a CSV is refused because the month's AI tokens are used up",
  },
  "importer.error.aiQuotaReachedCsv": {
    message:
      "Разбор с ИИ снова станет доступен в следующем месяце или с Premium. CSV со столбцами «Дата», «Получатель», «Описание» и «Сумма» по-прежнему импортируется бесплатно.",
    description:
      "Explains when AI parsing returns and that a well-formed CSV still imports for free",
  },
  "importer.error.premiumRequired": {
    message: "Требуется премиум-функция",
    description: "Title for premium required error",
  },
  "importer.error.premiumRequiredDescription": {
    message: "Текущий тип файла требует анализа с помощью ИИ",
    description: "Description of why premium is required",
  },
  "importer.error.upgradeToPlan": {
    message: "Перейти на {plan}",
    description:
      "Heading over the paywall's upgrade button; {plan} is the plan the button recommends (the next tier up).",
  },
  "importer.error.upgradePlan": {
    message: "Повысить тариф",
    description:
      "Heading over the paywall's upgrade button when no higher self-serve plan exists.",
  },
  "importer.error.upgradeDescription": {
    message: "Автоматически анализируйте PDF, OFX и изображения с помощью ИИ",
    description: "Description of premium parsing features",
  },
  "importer.error.upgradeNow": {
    message: "Обновить сейчас",
    description: "Button text to start upgrade process",
  },
  "importer.error.or": {
    message: "Или",
    description: "Separator between upgrade and CSV options",
  },
  "importer.error.useCsvFormat": {
    message: "Использовать формат CSV",
    description: "Label for CSV alternative option",
  },
  "importer.error.csvFreeAccess": {
    message: "CSV файлы можно анализировать бесплатно без премиум доступа",
    description: "Description of free CSV parsing",
  },
  "importer.error.downloadCsvExample": {
    message: "Скачать пример CSV",
    description: "Button text to download CSV example file",
  },
  "importer.error.failedToParse": {
    message: "Не удалось проанализировать файл",
    description: "Title for parse failure error",
  },
  "importer.error.notUtf8": {
    message: "Файл не в кодировке UTF-8",
    description: "Title when an uploaded CSV is not UTF-8 text",
  },
  "importer.error.notUtf8Description": {
    message:
      "В этом CSV есть символы, недопустимые в UTF-8, поэтому импорт изменил бы текст получателей и описаний. Сохраните файл заново как CSV UTF-8 в банке или табличном редакторе и загрузите его.",
    description: "How to re-save a CSV that is not UTF-8 text",
  },
  "importer.error.emptyFile": {
    message: "Файл пуст",
    description: "Title when an uploaded CSV is empty",
  },
  "importer.error.emptyFileDescription": {
    message:
      "В этом CSV нечего импортировать. Экспортируйте выписку из банка заново и загрузите новый файл.",
    description: "What to do when an uploaded CSV has nothing in it",
  },
  "importer.error.tooManyRows": {
    message: "В этом файле слишком много строк",
    description: "Title when a CSV has more rows than one import takes",
  },
  "importer.error.tooManyRowsDescription_one": {
    message:
      "Умный импорт читает не более {count} строки из одного CSV. Разделите выписку на файлы поменьше, например по одному на квартал, и загрузите их по очереди.",
    description:
      "How to import a CSV past the row limit {count}, plural form one",
  },
  "importer.error.tooManyRowsDescription_few": {
    message:
      "Умный импорт читает не более {count} строк из одного CSV. Разделите выписку на файлы поменьше, например по одному на квартал, и загрузите их по очереди.",
    description:
      "How to import a CSV past the row limit {count}, plural form few",
  },
  "importer.error.tooManyRowsDescription_many": {
    message:
      "Умный импорт читает не более {count} строк из одного CSV. Разделите выписку на файлы поменьше, например по одному на квартал, и загрузите их по очереди.",
    description:
      "How to import a CSV past the row limit {count}, plural form many",
  },
  "importer.error.tooManyRowsDescription_other": {
    message:
      "Умный импорт читает не более {count} строки из одного CSV. Разделите выписку на файлы поменьше, например по одному на квартал, и загрузите их по очереди.",
    description:
      "How to import a CSV past the row limit {count}, plural form other",
  },
  "importer.error.tooManyRowsForAi": {
    message:
      "ИИ не может вывести все строки этого файла за один импорт. Разделите выписку на файлы поменьше, например по одному на месяц, и загрузите их по очереди.",
    description:
      "How to import a PDF, OFX or image statement with more rows than AI parsing can return at once; the title is importer.error.tooManyRows",
  },
  "importer.error.unreadableFile": {
    message: "Не удаётся прочитать этот файл",
    description:
      "Title when the server refuses the uploaded file itself, such as an image format the AI cannot read",
  },
  "importer.error.unreadableFileDescription": {
    message:
      "Умный импорт не может прочитать этот файл как выписку. Загрузите выгрузку CSV, PDF или OFX из своего банка или сохраните фото выписки в JPEG или PNG и загрузите его.",
    description:
      "What to upload instead when the server refuses the file itself; trying again would not help",
  },
  "importer.error.serverError": {
    message:
      "Произошла ошибка сервера при обработке вашего файла. Пожалуйста, повторите попытку через несколько секунд.",
    description: "Description of server error",
  },
  // Preview Table
  "importer.preview.title": {
    message: "Предварительный просмотр импортированных данных",
    description: "Title for preview table",
  },
  "importer.preview.description": {
    message: "Проверьте проанализированные транзакции перед настройкой счетов",
    description: "Description for preview table",
  },
  "importer.preview.validCount": {
    message: "{count} Действительные",
    description: "Badge label for valid transaction count ({count} rows)",
  },
  "importer.preview.validCount_one": {
    message: "{count} Действительная",
    description:
      "Badge label for valid transaction count, plural form for count category one",
  },
  "importer.preview.validCount_few": {
    message: "{count} Действительные",
    description:
      "Badge label for valid transaction count, plural form for count category few",
  },
  "importer.preview.validCount_many": {
    message: "{count} Действительных",
    description:
      "Badge label for valid transaction count, plural form for count category many",
  },
  "importer.preview.validCount_other": {
    message: "{count} Действительные",
    description:
      "Badge label for valid transaction count, plural form for count category other",
  },
  "importer.preview.errorsCount": {
    message: "{count} ошибки",
    description: "Badge label for error transaction count ({count} rows)",
  },
  "importer.preview.errorsCount_one": {
    message: "{count} ошибка",
    description:
      "Badge label for error transaction count, plural form for count category one",
  },
  "importer.preview.errorsCount_few": {
    message: "{count} ошибки",
    description:
      "Badge label for error transaction count, plural form for count category few",
  },
  "importer.preview.errorsCount_many": {
    message: "{count} ошибок",
    description:
      "Badge label for error transaction count, plural form for count category many",
  },
  "importer.preview.errorsCount_other": {
    message: "{count} ошибки",
    description:
      "Badge label for error transaction count, plural form for count category other",
  },
  "importer.preview.errorsListedFirst": {
    message: "Строки с ошибками показаны первыми.",
    description: "Note above a Preview of several pages",
  },
  "importer.preview.row": {
    message: "Строка",
    description: "Table header for row number column",
  },
  "importer.preview.fieldError": {
    message: "{field}: {message}",
    description:
      "Invalid preview row diagnostic: the localized column label, then its validation message",
  },
  "importer.configure.alreadyInLedger": {
    message: "Уже в книге на {date}",
    description:
      "Shown under an import row that matches an existing transaction on the same day, source account, amount and currency; {date} is the row's date",
  },
  "importer.configure.duplicatesFound_one": {
    message:
      "{count} строка совпадает с записью, которая уже есть в книге, и снята с выбора. Выберите её, чтобы всё равно импортировать.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_few": {
    message:
      "{count} строки совпадают с записями, которые уже есть в книге, и сняты с выбора. Выберите их, чтобы всё равно импортировать.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_many": {
    message:
      "{count} строк совпадают с записями, которые уже есть в книге, и сняты с выбора. Выберите их, чтобы всё равно импортировать.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_other": {
    message:
      "{count} строки совпадают с записями, которые уже есть в книге, и сняты с выбора. Выберите их, чтобы всё равно импортировать.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.maybeInLedger_one": {
    message: "{count} выбранная транзакция, возможно, уже есть в вашей книге",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_few": {
    message: "{count} выбранные транзакции, возможно, уже есть в вашей книге",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_many": {
    message: "{count} выбранных транзакций, возможно, уже есть в вашей книге",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_other": {
    message: "{count} выбранной транзакции, возможно, уже есть в вашей книге",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.notCheckedDescription": {
    message:
      "Не удалось проверить вашу книгу. Попробуйте ещё раз чуть позже. Если всё равно импортировать, то, что уже есть в вашей книге, будет учтено дважды.",
    description:
      "What the question beside Import says when the ledger did not answer whether it has the selected rows. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.stillOpenDescription": {
    message:
      "Предыдущий импорт остался без ответа, и его транзакции ещё могут быть добавлены. Попробуйте ещё раз чуть позже. Если всё равно импортировать, то, что будет добавлено, учтётся дважды.",
    description:
      "What the question beside Import (importer.configure.maybeInLedger) says when an earlier import of some of the selected rows got no answer and the ledger does not show them yet. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.importAnyway": {
    message: "Всё равно импортировать",
    description:
      "Button that imports all selected rows, also those that were not checked against the ledger",
  },
  "importer.configure.importAnywayHint": {
    message:
      "Если транзакции верны в таком виде, их всё равно можно импортировать.",
    description:
      "Follows common.errors.wouldBreakLedger beside Import, where the ledger refused the transactions for errors they would add. The button importer.configure.importAnyway follows",
  },
  "importer.configure.notChecked": {
    message: "Не проверена по вашей книге",
    description:
      "Mark on an import row (a transaction) of which the ledger did not say whether it has it, in place of importer.configure.alreadyInLedger",
  },
  "importer.configure.sourceOpensAfterRow": {
    message:
      "Счёт {account} открывается {openedAt}, после строки {row} ({date}).",
    description:
      "Shown under Source Account when the ledger opens it after a selected row's date; {openedAt} is its open date, {row} the row number and {date} that row's date",
  },
  "importer.configure.sourceClosedBeforeRow": {
    message: "Счёт {account} закрыт {closedAt}, до строки {row} ({date}).",
    description:
      "Shown under Source Account when the ledger closed it before a selected row's date; {closedAt} is its close date, {row} the row number and {date} that row's date",
  },
  "importer.preview.date": {
    message: "Дата",
    description: "Table header for date column",
  },
  "importer.preview.payee": {
    message: "Получатель",
    description: "Table header for payee column",
  },
  "importer.preview.description_column": {
    message: "Описание",
    description: "Table header for description column",
  },
  "importer.preview.amount": {
    message: "Сумма",
    description: "Table header for amount column",
  },
  "importer.preview.noData": {
    message: "Нет данных для отображения",
    description: "Empty state message when no transactions",
  },
  "importer.preview.validationErrorsTitle": {
    message: "Обнаружены ошибки проверки",
    description: "Alert title for validation errors",
  },
  "importer.preview.skippedLines": {
    message: "Пропущено {count} строк над строкой заголовка.",
    description:
      "Preview notice: the file's header row was below its first line, and this many lines of text above it (an account name, a statement period, Excel's sep= line) were left out of the rows ({count} lines)",
  },
  "importer.preview.skippedLines_one": {
    message: "Пропущена {count} строка над строкой заголовка.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category one",
  },
  "importer.preview.skippedLines_few": {
    message: "Пропущены {count} строки над строкой заголовка.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category few",
  },
  "importer.preview.skippedLines_many": {
    message: "Пропущено {count} строк над строкой заголовка.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category many",
  },
  "importer.preview.skippedLines_other": {
    message: "Пропущено {count} строки над строкой заголовка.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category other",
  },
  "importer.preview.recordWidthError": {
    message:
      "Число полей в этой записи не совпадает с числом столбцов файла. Удалите строку или исправьте файл и загрузите его снова.",
    description:
      "Shown on a preview row whose CSV record has more or fewer fields than the file's header (four without one); editing its cells cannot fix it",
  },
  "importer.preview.dateOrder.dayFirst": {
    message:
      "Ни в одной дате этого файла день не больше 12, поэтому даты прочитаны как «сначала день»: {example} — это {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.monthFirst": {
    message:
      "Ни в одной дате этого файла день не больше 12, поэтому даты прочитаны как «сначала месяц»: {example} — это {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.readDayFirst": {
    message: "Читать сначала день",
    description: "Button that re-reads the file's dates with the day first",
  },
  "importer.preview.dateOrder.readMonthFirst": {
    message: "Читать сначала месяц",
    description: "Button that re-reads the file's dates with the month first",
  },
  "importer.preview.validationErrorsMessage": {
    message:
      "Некоторые строки содержат ошибки проверки. Пожалуйста, исправьте их перед продолжением, иначе они будут пропущены при импорте.",
    description: "Alert message explaining validation errors",
  },
  "importer.preview.uploadDifferentFile": {
    message: "Загрузить другой файл",
    description: "Button to go back to upload step",
  },
  "importer.preview.continueToConfig": {
    message: "Перейти к настройке",
    description: "Button to proceed to configuration step",
  },
  "importer.preview.dateFormat": {
    message: "ГГГГ-ММ-ДД",
    description: "Placeholder for date input format",
  },
  "importer.preview.payeePlaceholder": {
    message: "Имя получателя",
    description: "Placeholder for payee input",
  },
  "importer.preview.descriptionPlaceholder": {
    message: "Описание",
    description: "Placeholder for description input",
  },
  "importer.preview.amountPlaceholder": {
    message: "0.00",
    description: "Placeholder for amount input",
  },
  "importer.preview.clickToEdit": {
    message: "Нажмите для редактирования",
    description: "Placeholder text for editable cells",
  },
  "importer.preview.multilineHint": {
    message: "Enter сохраняет. Shift+Enter добавляет строку.",
    description:
      "Hint under a multiline editable cell explaining the commit shortcut",
  },
  "importer.preview.actions": {
    message: "Действия",
    description: "Table header for actions column",
  },
  "importer.preview.deleteRow": {
    message: "Удалить строку {row}",
    description: "Aria label for delete row button",
  },
  "importer.preview.emptyFileTitle": {
    message: "Транзакции не найдены",
    description: "Title when file is parsed but contains no data",
  },
  "importer.preview.emptyFileDescription": {
    message:
      "Файл был успешно проанализирован, но данные о транзакциях не найдены. Пожалуйста, проверьте ваш файл и попробуйте снова.",
    description: "Description when file is parsed but contains no data",
  },
  "importer.preview.retryUpload": {
    message: "Попробовать другой файл",
    description: "Button text to retry file upload",
  },

  // Configure Step
  "importer.configure.title": {
    message: "Настроить параметры импорта",
    description: "Title for configuration step",
  },
  "importer.configure.description": {
    message:
      "Установите исходный счет и валюту для всех транзакций, затем назначьте целевые счета для каждой строки",
    description: "Description for configuration step",
  },
  "importer.configure.sourceAccount": {
    message: "Исходный счет",
    description: "Label for source account field",
  },
  "importer.configure.sourceAccountPlaceholder": {
    message: "Выберите исходный счет...",
    description: "Placeholder for source account selector",
  },
  "importer.configure.sourceAccountHint": {
    message: "Банковский счет, с которого пришли эти транзакции",
    description: "Hint text for source account field",
  },
  "importer.configure.purchasesPositive": {
    message: "В этом файле покупки записаны положительными суммами",
    description:
      "Label of a switch under Source Account, shown for a credit card or other liability account: the uploaded file writes a purchase as 40.00 instead of -40.00",
  },
  "importer.configure.purchasesPositiveHint": {
    message:
      "Если включить, знак каждой суммы изменится, и покупка будет увеличивать ваш долг.",
    description:
      "Hint under the switch 'This file lists purchases as positive amounts'",
  },
  "importer.configure.looksReversed": {
    message:
      "Похоже, знаки перевёрнуты. Есть ли ниже покупки с положительной суммой или платежи с отрицательной? Если да, включите этот параметр.",
    description:
      "Question under the switch 'This file lists purchases as positive amounts' when the rows look signed the other way round; 'below' is the table of rows",
  },
  "importer.configure.currency": {
    message: "Валюта",
    description: "Label for currency field",
  },
  "importer.configure.currencyHint": {
    message: "Валюта для всех транзакций",
    description: "Hint text for currency field",
  },
  "importer.configure.currencyConflict_one": {
    message:
      "{count} строка ({rows}) указана в {symbol} ({currencies}), но этот импорт провёл бы её как {currency}.",
    description:
      "Import refusal: a selected row's amount carries a currency symbol that is not the chosen import currency. {count} is 1, {rows} the row number, {symbol} the symbol from the bank file (€, £…), {currencies} the currencies it can mean, {currency} the selected currency code",
  },
  "importer.configure.currencyConflict_few": {
    message:
      "{count} строки ({rows}) указаны в {symbol} ({currencies}), но этот импорт провёл бы их как {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyConflict_many": {
    message:
      "{count} строк ({rows}) указаны в {symbol} ({currencies}), но этот импорт провёл бы их как {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyConflict_other": {
    message:
      "{count} строки ({rows}) указаны в {symbol} ({currencies}), но этот импорт провёл бы их как {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_one": {
    message:
      "{count} строка ({rows}) указана в {code}, но этот импорт провёл бы её как {currency}.",
    description:
      "Import refusal: a selected row's amount carries an ISO currency code beside the number, as mBank's -1 234,56 PLN does, and it is not the chosen import currency. {count} is 1, {rows} the row number, {code} the code from the bank file (EUR, PLN…), {currency} the selected currency code",
  },
  "importer.configure.currencyCodeConflict_few": {
    message:
      "{count} строки ({rows}) указаны в {code}, но этот импорт провёл бы их как {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_many": {
    message:
      "{count} строк ({rows}) указаны в {code}, но этот импорт провёл бы их как {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_other": {
    message:
      "{count} строки ({rows}) указаны в {code}, но этот импорт провёл бы их как {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.headerCurrencyConflict": {
    message:
      "Заголовок столбца «{column}» указывает, что суммы в нём в {headerCurrency}, но этот импорт провёл бы их как {currency}.",
    description:
      "Import refusal: the bank file's amount column names its currency in its header, as N26's Amount (EUR) does, and the chosen import currency is another. {column} is the column's name as the file writes it, {headerCurrency} the currency its code names, or the currencies its symbol (€, £…) can mean as a localized or-list, {currency} the selected currency code",
  },
  "importer.configure.currencyConflictRemedy": {
    message:
      "Один импорт проводит только одну валюту. Выберите валюту этих строк или снимите с них выбор и импортируйте их отдельно. Ничего не импортировано.",
    description:
      "How to resolve a currency conflict before importing: no conversion happens, so the user picks the matching currency or splits the file",
  },
  "importer.configure.assignTargetAccounts": {
    message: "Назначить целевые счета",
    description: "Heading for account mapping section",
  },
  "importer.configure.back": {
    message: "Назад",
    description: "Button to go back to previous step",
  },
  "importer.configure.importing": {
    message: "Импорт...",
    description: "Button text while importing",
  },
  "importer.configure.importButton": {
    message: "Импортировать {count} транзакций",
    description:
      "Button text to import transactions with count (base key for pluralization)",
  },
  "importer.configure.importButton_one": {
    message: "Импортировать {count} транзакцию",
    description: "Button text to import single transaction with count",
  },
  "importer.configure.importButton_few": {
    message: "Импортировать {count} транзакции",
    description: "Button text to import 2\u20134 transactions with count",
  },
  "importer.configure.importButton_many": {
    message: "Импортировать {count} транзакций",
    description: "Button text to import multiple transactions with count",
  },
  "importer.configure.importButton_other": {
    message: "Импортировать {count} транзакции",
    description: "Button text to import fractional transactions with count",
  },
  "importer.configure.partiallyImported_one": {
    message:
      "Первая {count} транзакция импортирована и снята с выбора. Остальные не импортированы: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form one",
  },
  "importer.configure.partiallyImported_few": {
    message:
      "Первые {count} транзакции импортированы и сняты с выбора. Остальные не импортированы: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form few",
  },
  "importer.configure.partiallyImported_many": {
    message:
      "Первые {count} транзакций импортированы и сняты с выбора. Остальные не импортированы: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form many",
  },
  "importer.configure.partiallyImported_other": {
    message:
      "Первые {count} транзакции импортированы и сняты с выбора. Остальные не импортированы: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form other",
  },
  "importer.configure.partiallyUnconfirmed_one": {
    message:
      "Первая {count} транзакция импортирована и снята с выбора. Остальные не подтверждены: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form one",
  },
  "importer.configure.partiallyUnconfirmed_few": {
    message:
      "Первые {count} транзакции импортированы и сняты с выбора. Остальные не подтверждены: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form few",
  },
  "importer.configure.partiallyUnconfirmed_many": {
    message:
      "Первые {count} транзакций импортированы и сняты с выбора. Остальные не подтверждены: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form many",
  },
  "importer.configure.partiallyUnconfirmed_other": {
    message:
      "Первые {count} транзакции импортированы и сняты с выбора. Остальные не подтверждены: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form other",
  },
  "importer.configure.unconfirmedTitle": {
    message: "Импорт не подтверждён",
    description:
      "Title of the message beside Import when no answer came back, so that the transactions may or may not be in the ledger",
  },
  "importer.configure.importUnconfirmed": {
    message:
      "Возможно, транзакции всё же были добавлены — проверьте Журнал, прежде чем импортировать их снова.",
    description:
      "Follows the reason an import failed when no answer came back from the ledger, so that the transactions may have been added. Shown beside Import, also alone",
  },
  "importer.configure.landedAfterAll": {
    message:
      "Импорт остался без ответа, но помеченные строки есть в вашей книге.",
    description:
      "Takes the place of importer.configure.unconfirmedTitle and its text once the ledger shows the transactions of that import. The marks on the rows are importer.configure.alreadyInLedger, and the rows are no longer selected: avoid a word that also means selected",
  },
  "importer.configure.sourceAccountRequired": {
    message: "Исходный счет обязателен",
    description: "Validation error for missing source account",
  },
  "importer.configure.currencyRequired": {
    message: "Валюта обязательна",
    description: "Validation error for missing currency",
  },
  "importer.configure.atLeastOneTransaction": {
    message: "Требуется хотя бы одна транзакция",
    description: "Validation error when no transactions",
  },
  "importer.configure.allSelectedNeedAccount": {
    message: "Все выбранные транзакции должны иметь целевой счет",
    description: "Validation error for selected transactions without account",
  },
  "importer.configure.atLeastOneSelected": {
    message: "Должна быть выбрана хотя бы одна транзакция",
    description: "Validation error when no transactions selected",
  },

  // Account Mapping Table
  "importer.accountMapping.searchPlaceholder": {
    message: "Поиск по описанию...",
    description: "Placeholder for search input",
  },
  "importer.accountMapping.filterByAmount": {
    message: "Фильтр по сумме",
    description: "Placeholder for amount filter",
  },
  "importer.accountMapping.allAmounts": {
    message: "Все суммы",
    description: "Filter option for all amounts",
  },
  "importer.accountMapping.positiveOnly": {
    message: "Нулевые или положительные",
    description:
      "Filter option for amounts of zero or more: zero amounts are included, negative ones are not",
  },
  "importer.accountMapping.negativeOnly": {
    message: "Только отрицательные",
    description: "Filter option for negative amounts",
  },
  "importer.accountMapping.selectAll": {
    message: "Выбрать все видимые строки",
    description: "Aria label for select all checkbox",
  },
  "importer.accountMapping.targetAccount": {
    message: "Целевой счет",
    description: "Table header for target account column",
  },
  "importer.accountMapping.categorizing": {
    message: "Категоризация...",
    description: "Button text while AI is categorizing",
  },
  "importer.accountMapping.aiFill": {
    message: "Заполнение ИИ",
    description: "Button text for AI categorization",
  },
  "importer.accountMapping.noMatch": {
    message: "Нет транзакций, соответствующих вашим фильтрам",
    description: "Empty state when filters return no results",
  },
  "importer.accountMapping.noConfigure": {
    message: "Нет транзакций для настройки",
    description: "Empty state when no transactions available",
  },
  "importer.accountMapping.selectTransaction": {
    message: "Выбрать транзакцию",
    description:
      "Aria label for transaction checkbox (number will be appended)",
  },
  "importer.accountMapping.selectAccountPlaceholder": {
    message: "Выбрать счет...",
    description: "Placeholder for account selector",
  },
  "importer.accountMapping.requiredForSelected": {
    message: "Обязательно для выбранных строк",
    description: "Validation error for missing target account",
  },
  "importer.accountMapping.missingAccountAlert": {
    message:
      "{count} транзакций не имеют целевых счетов. Пожалуйста, назначьте целевые счета для всех выбранных строк перед импортом.",
    description:
      "Alert message for transactions missing target accounts (base key for pluralization)",
  },
  "importer.accountMapping.missingAccountAlert_one": {
    message:
      "{count} транзакция не имеет целевого счета. Пожалуйста, назначьте целевые счета для всех выбранных строк перед импортом.",
    description: "Alert message for single transaction missing target account",
  },
  "importer.accountMapping.missingAccountAlert_few": {
    message:
      "{count} транзакции не имеют целевых счетов. Пожалуйста, назначьте целевые счета для всех выбранных строк перед импортом.",
    description:
      "Alert message for 2\u20134 transactions missing target accounts",
  },
  "importer.accountMapping.missingAccountAlert_many": {
    message:
      "{count} транзакций не имеют целевых счетов. Пожалуйста, назначьте целевые счета для всех выбранных строк перед импортом.",
    description:
      "Alert message for multiple transactions missing target accounts",
  },
  "importer.accountMapping.missingAccountAlert_other": {
    message:
      "{count} транзакции не имеют целевых счетов. Пожалуйста, назначьте целевые счета для всех выбранных строк перед импортом.",
    description:
      "Alert message for fractional transactions missing target accounts",
  },
  "importer.accountMapping.unavailableAccountAlert_one": {
    message:
      "{count} строка использует счёт, на который книга не может проводить записи в её дату. Измените счёт или снимите выбор со строки перед импортом.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_few": {
    message:
      "{count} строки используют счета, на которые книга не может проводить записи в их даты. Измените счета или снимите выбор со строк перед импортом.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_many": {
    message:
      "{count} строк используют счета, на которые книга не может проводить записи в их даты. Измените счета или снимите выбор со строк перед импортом.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_other": {
    message:
      "{count} строки используют счета, на которые книга не может проводить записи в их даты. Измените счета или снимите выбор со строк перед импортом.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.aiSuccess": {
    message: "Категоризация ИИ завершена!",
    description: "Toast title for successful AI categorization",
  },
  "importer.accountMapping.aiSuccessDescription": {
    message: "{count} транзакций успешно категоризированы",
    description:
      "Toast description for AI categorization (base key for pluralization)",
  },
  "importer.accountMapping.aiSuccessDescription_one": {
    message: "{count} транзакция успешно категоризирована",
    description: "Toast description for single transaction categorization",
  },
  "importer.accountMapping.aiSuccessDescription_few": {
    message: "{count} транзакции успешно категоризированы",
    description: "Toast description for 2\u20134 transactions categorization",
  },
  "importer.accountMapping.aiSuccessDescription_many": {
    message: "{count} транзакций успешно категоризированы",
    description: "Toast description for multiple transactions categorization",
  },
  "importer.accountMapping.aiSuccessDescription_other": {
    message: "{count} транзакции успешно категоризированы",
    description: "Toast description for fractional transactions categorization",
  },
  "importer.accountMapping.aiNoneApplied": {
    message:
      "Ни одно предложение не было достаточно уверенным, чтобы заполнить целевой счёт.",
    description:
      "Toast description when AI Fill completed but no suggestion was confident enough to fill a target",
  },
  "importer.accountMapping.aiFailed": {
    message: "Категоризация ИИ не удалась",
    description: "Toast title for failed AI categorization",
  },

  // Importing Step
  "importer.importing.title": {
    message: "Импорт транзакций...",
    description: "Title shown during import process",
  },
  "importer.importing.description": {
    message:
      "Пожалуйста, подождите, пока мы добавляем ваши транзакции в главную книгу",
    description: "Description shown during import process",
  },

  // Finish Step
  "importer.finish.successTitle": {
    message: "Импорт выполнен успешно!",
    description: "Title for successful import",
  },
  "importer.finish.successMessage": {
    message: "{count} транзакций успешно импортированы",
    description:
      "Success message for transactions with count (base key for pluralization)",
  },
  "importer.finish.successMessage_one": {
    message: "{count} транзакция успешно импортирована",
    description: "Success message for single transaction with count",
  },
  "importer.finish.successMessage_few": {
    message: "{count} транзакции успешно импортированы",
    description: "Success message for 2\u20134 transactions with count",
  },
  "importer.finish.successMessage_many": {
    message: "{count} транзакций успешно импортированы",
    description: "Success message for multiple transactions with count",
  },
  "importer.finish.successMessage_other": {
    message: "{count} транзакции успешно импортированы",
    description: "Success message for fractional transactions with count",
  },
  "importer.finish.viewJournal": {
    message: "Посмотреть журнал",
    description: "Button to view journal after import",
  },
  "importer.finish.importMore": {
    message: "Импортировать еще",
    description: "Button to import more transactions",
  },
  "importer.finish.failedTitle": {
    message: "Импорт не удался",
    description: "Title for failed import",
  },
  "importer.finish.failedMessage": {
    message: "Произошла ошибка при импорте транзакций",
    description: "Default error message for failed import",
  },
  "page.importer.title": {
    message: "Умный импорт",
    description: "Page title for the importer page",
  },
  "importer.preview.editCellLabel": {
    message: "Изменить {field}, строка {row}. Текущее значение: {value}",
    description: "Accessible label for an editable import cell",
  },
  "importer.preview.editFieldLabel": {
    message: "{field}, строка {row}",
    description: "Accessible label for the open editor of an import cell",
  },
  "importer.validation.dateRequired": {
    message: "Укажите дату",
    description: "Validation error for a missing import date",
  },
  "importer.validation.invalidDateFormat": {
    message: "Неверный формат даты. Ожидаемый ГГГГ-ММ-ДД",
    description: "Validation error for an invalid import date",
  },
  "importer.validation.dateMixedOrder": {
    message:
      "В этом столбце есть даты, где сначала день ({dayFirst}), и даты, где сначала месяц ({monthFirst}). Введите эту дату как ГГГГ-ММ-ДД или используйте в файле один порядок и загрузите его снова.",
    description:
      "Validation error when a date column proves both day-first and month-first order; {dayFirst} and {monthFirst} are dates from the file proving each",
  },
  "importer.validation.invalidDateValue": {
    message: "Такой даты нет в календаре. Проверьте месяц и день",
    description:
      "Validation error when a date is written YYYY-MM-DD but is not a calendar day, such as 2026-02-30",
  },
  "importer.validation.payeeRequired": {
    message: "Необходимо указать получателя платежа.",
    description: "Validation error for a missing import payee",
  },
  "importer.validation.descriptionRequired": {
    message: "Требуется описание",
    description: "Validation error for a missing import description",
  },
  "importer.validation.amountRequired": {
    message: "Требуется сумма",
    description: "Validation error for a missing import amount",
  },
  "importer.validation.amountInvalid": {
    message: "Сумма должна быть действительным числом.",
    description: "Validation error for an invalid import amount",
  },
  "importer.validation.amountMixedDecimals": {
    message:
      "В этом столбце смешаны десятичные точки (1,234.56) и десятичные запятые (1.234,56). Используйте один формат в столбце.",
    description:
      "Validation error when an import amount column mixes point and comma decimal marks",
  },
  "importer.validation.amountUnsupportedPrecision": {
    message:
      "Эту сумму нельзя импортировать точно — сократите её, чтобы сохранить все цифры",
    description:
      "Validation error when Number conversion would change the exact decimal value",
  },
};

export default ruImporter;
