export interface TranslationEntry {
  message: string;
  description: string;
}

const bgImporter: Record<string, TranslationEntry> = {
  "importer.access.signedOut": {
    message: "Влезте, за да импортирате трансакции в тази книга.",
    description: "Explanation when a signed-out visitor opens the importer",
  },
  "importer.access.title": {
    message: "Импортирането не е налично",
    description: "Title when the importer cannot be used",
  },
  "importer.access.readOnly": {
    message:
      "Имате достъп само за четене до тази книга. Импортирането на транзакции изисква достъп за запис. Можете да разглеждате журнала, файловете и заявките.",
    description: "Explanation when the user cannot write to the ledger",
  },
  "importer.access.unresolved": {
    message:
      "Достъпът за запис не може да бъде потвърден. Импортирането не е налично, докато не бъдат установени правата ви за книгата.",
    description: "Explanation when ledger write permissions are unavailable",
  },
  // Premium Banner

  // File Upload
  "importer.upload.fileSizeError": {
    message:
      "Този файл надвишава лимита от 10 MB. Моля, опитайте с по-малък файл.",
    description: "Error message when file size exceeds limit",
  },
  "importer.upload.unsupportedFormatError": {
    message:
      "Този тип файл не се поддържа. Моля, използвайте CSV, PDF, OFX или изображение (JPEG, PNG, GIF, WebP).",
    description: "Error message for unsupported file format",
  },
  "importer.upload.unsupportedImageError": {
    message:
      "Изображения във формат {format} не могат да бъдат прочетени. Запазете или експортирайте изображението като JPEG или PNG и качете този файл.",
    description:
      "Refusal of an image the AI parser cannot read, such as an iPhone photo; {format} is its format such as HEIC, TIFF or SVG",
  },
  "importer.upload.spreadsheetFormatError": {
    message:
      "Файловете с таблици ({extension}) все още не се поддържат. В програмата за таблици запазете или експортирайте листа като CSV UTF-8 и качете този файл.",
    description:
      "Refusal of a spreadsheet upload, with how to save it as CSV; {extension} is the file's extension such as .xlsx",
  },
  "importer.upload.parsingFile": {
    message: "Четене на вашия файл\u2026",
    description: "Loading message while parsing file",
  },
  "importer.upload.chooseDifferentFile": {
    message: "Избери друг файл",
    description: "Button to select a different file",
  },
  "importer.upload.dragAndDrop": {
    message: "Пуснете файла си тук",
    description: "Instructions for drag and drop upload",
  },
  "importer.upload.supportedFormats": {
    message: "Поддържа CSV, PDF, OFX и изображения до 10 MB",
    description: "Supported file formats hint",
  },
  "importer.upload.csvRowLimit_one": {
    message: "CSV файловете могат да имат до {count} ред",
    description:
      "Upload hint: the most rows one CSV import takes, plural form one",
  },
  "importer.upload.csvRowLimit_other": {
    message: "CSV файловете могат да имат до {count} реда",
    description:
      "Upload hint: the most rows one CSV import takes, plural form other",
  },
  "importer.upload.chooseFile": {
    message: "Преглед на файлове",
    description: "Button to open file picker",
  },
  "importer.upload.csvFormatExample": {
    message: "Справка за CSV формат",
    description: "Label for CSV format example section",
  },
  "importer.upload.csvFormatHint": {
    message:
      "Използвайте колони за Дата, Описание и Сума, както и Получател, ако файлът ви има такава; другите колони, например Салдо, се пренебрегват. Редовете над заглавния ред, например името на сметката или периодът на извлечението, се пропускат. Колоната с датата може да се казва и „Transaction Date“, „Posting Date“, „Post Date“ или „Booking Date“. Датите може да са записани като 2026-08-25, 08/25/2026, 25/08/2026 или 25.08.2026, а дали първо е денят или месецът, се определя от файла. Отрицателните стойности представляват разходи. Сумите трябва да се импортират точно — стойностите, които биха загубили цифри, се отбелязват, за да можете да ги съкратите, преди да продължите.",
    description: "Instructions for CSV file format",
  },
  "importer.upload.aiProcessingHint": {
    message:
      "PDF, OFX файлове и изображения се анализират автоматично с AI — без ръчно форматиране.",
    description: "Hint about AI processing for non-CSV files",
  },

  // Parsing Progress
  "importer.parsing.detectingFormat": {
    message: "Откриване на формата на файла...",
    description: "Message while detecting file format",
  },
  "importer.parsing.clientParsing": {
    message: "Анализиране на CSV на вашето устройство...",
    description: "Message during client-side CSV parsing",
  },
  "importer.parsing.serverParsing": {
    message: "Обработка с AI (това може да отнеме 5-15 секунди)...",
    description: "Message during server-side AI parsing",
  },
  "importer.parsing.processing": {
    message: "Обработка...",
    description: "Generic processing message",
  },
  "importer.parsing.serverParsingDescription": {
    message:
      "Използване на AI за извличане на данни за транзакции от вашия файл",
    description: "Description of AI parsing process",
  },
  "importer.parsing.clientParsingDescription": {
    message: "Бърза локална обработка за стандартен CSV формат",
    description: "Description of local CSV parsing",
  },

  // Parse Errors
  "importer.error.uploadDifferentFile": {
    message: "Качи друг файл",
    description: "Button to upload a different file after error",
  },
  "importer.aiOffer.title": {
    message: "Не успяхме да прочетем колоните на този CSV",
    description:
      "Title when a CSV's columns could not be read by the free client parser",
  },
  "importer.aiOffer.description": {
    message:
      "Интелигентният импорт чете безплатно CSV файлове с колони Дата, Описание и Сума, както и Получател, ако има такава. Този файл може да бъде прочетен с ИИ, което използва вашите ИИ токени.",
    description:
      "Explains the free CSV format and that AI parsing spends AI tokens",
  },
  "importer.aiOffer.reason.malformed": {
    message:
      "Запис {record} не е валиден CSV: кавичка е останала отворена или след затваряща кавичка има текст.",
    description:
      "Why the free reading refused a CSV: a record breaks CSV quoting; {record} is the record's number in the file",
  },
  "importer.aiOffer.reason.columns": {
    message:
      "Заглавният ред не назовава точно по веднъж всяка от колоните Дата, Описание и Сума или назовава повече от една колона Получател.",
    description:
      "Why the free reading refused a CSV: its header lacks a date, description or amount column, names one twice, or names more than one payee column",
  },
  "importer.aiOffer.reason.columnsOnLine": {
    message:
      "Заглавието на ред {line} не назовава точно по веднъж всяка от колоните Дата, Описание и Сума или назовава повече от една колона Получател.",
    description:
      "Why the free reading refused a CSV: its header row, found below lines it skipped, lacks a date, description or amount column, names one twice, or names more than one payee column; {line} is the header's line number in the file",
  },
  "importer.aiOffer.reason.unknownHeader": {
    message:
      "Ред {line} изглежда като заглавен ред, но интелигентният импорт не познава тези имена на колони: {columns}.",
    description:
      "Why the free reading refused a CSV: the line above its transactions names columns, but in words Smart Import does not read; {line} is that line's number in the file and {columns} its cells as a list",
  },
  "importer.aiOffer.reason.currencyColumn": {
    message:
      "Колоната {column} задава на всеки ред собствена валута, а безплатният импорт осчетоводява всички редове в една валута, която изберете.",
    description:
      "Why the free reading refused a CSV: it has a currency column; {column} is the column's name as the file writes it",
  },
  "importer.aiOffer.reason.directionColumn": {
    message:
      "Колоната {column} показва дали всеки ред е дебит или кредит, а безплатният импорт взема това от знака на сумата.",
    description:
      "Why the free reading refused a CSV: a column of DEBIT/CREDIT words beside unsigned amounts; {column} is the column's name",
  },
  "importer.aiOffer.reason.unnamedDirectionColumn": {
    message:
      "Колона {position}, която няма име, показва дали всеки ред е дебит или кредит, а безплатният импорт взема това от знака на сумата.",
    description:
      "Why the free reading refused a CSV: a column with a blank header holding debit/credit words (such as S/H) beside unsigned amounts; {position} is the column's place in the header, counting from 1",
  },
  "importer.aiOffer.reason.amountColumn": {
    message:
      "Колоната {column} съдържа още една сума, а безплатният импорт взема сумата на всеки ред само от колоната Сума.",
    description:
      "Why the free reading refused a CSV: a second amount column such as Debit, Credit or Withdrawals; {column} is the column's name",
  },
  "importer.aiOffer.parseWithAi": {
    message: "Анализирай с ИИ (използва ИИ токени)",
    description:
      "Button that parses the unreadable CSV with AI, spending AI tokens",
  },
  "importer.error.aiQuotaReached": {
    message: "Използвахте ИИ токените си за този месец",
    description:
      "Title when AI parsing of a CSV is refused because the month's AI tokens are used up",
  },
  "importer.error.aiQuotaReachedCsv": {
    message:
      "Анализът с ИИ е отново достъпен следващия месец или с Premium. CSV с колони Дата, Получател, Описание и Сума все още се импортира безплатно.",
    description:
      "Explains when AI parsing returns and that a well-formed CSV still imports for free",
  },
  "importer.error.premiumRequired": {
    message: "Изисква се премиум функция",
    description: "Title for premium required error",
  },
  "importer.error.premiumRequiredDescription": {
    message: "Текущият тип файл изисква AI анализ",
    description: "Description of why premium is required",
  },
  "importer.error.upgradeToPlan": {
    message: "Надградете до {plan}",
    description:
      "Heading over the paywall's upgrade button; {plan} is the plan the button recommends (the next tier up).",
  },
  "importer.error.upgradePlan": {
    message: "Надградете плана си",
    description:
      "Heading over the paywall's upgrade button when no higher self-serve plan exists.",
  },
  "importer.error.upgradeDescription": {
    message: "Анализирайте PDF, OFX и изображения автоматично с AI",
    description: "Description of premium parsing features",
  },
  "importer.error.upgradeNow": {
    message: "Надградете сега",
    description: "Button text to start upgrade process",
  },
  "importer.error.or": {
    message: "Или",
    description: "Separator between upgrade and CSV options",
  },
  "importer.error.useCsvFormat": {
    message: "Използвайте CSV формат",
    description: "Label for CSV alternative option",
  },
  "importer.error.csvFreeAccess": {
    message:
      "CSV файловете могат да бъдат анализирани безплатно без премиум достъп",
    description: "Description of free CSV parsing",
  },
  "importer.error.downloadCsvExample": {
    message: "Изтегли CSV пример",
    description: "Button text to download CSV example file",
  },
  "importer.error.failedToParse": {
    message: "Неуспешен анализ на файла",
    description: "Title for parse failure error",
  },
  "importer.error.notUtf8": {
    message: "Файлът не е текст в UTF-8",
    description: "Title when an uploaded CSV is not UTF-8 text",
  },
  "importer.error.notUtf8Description": {
    message:
      "Този CSV съдържа знаци, които не са валиден UTF-8, затова импортирането му би променило текста на получателите и описанията. Запазете го отново като CSV UTF-8 от банката или програмата за таблици и качете този файл.",
    description: "How to re-save a CSV that is not UTF-8 text",
  },
  "importer.error.emptyFile": {
    message: "Файлът е празен",
    description: "Title when an uploaded CSV is empty",
  },
  "importer.error.emptyFileDescription": {
    message:
      "В този CSV няма какво да се импортира. Експортирайте извлечението от банката отново и качете новия файл.",
    description: "What to do when an uploaded CSV has nothing in it",
  },
  "importer.error.tooManyRows": {
    message: "Този файл има твърде много редове",
    description: "Title when a CSV has more rows than one import takes",
  },
  "importer.error.tooManyRowsDescription_one": {
    message:
      "Умният импорт чете до {count} ред от един CSV. Разделете извлечението на по-малки файлове, например по един на тримесечие, и ги качете един след друг.",
    description:
      "How to import a CSV past the row limit {count}, plural form one",
  },
  "importer.error.tooManyRowsDescription_other": {
    message:
      "Умният импорт чете до {count} реда от един CSV. Разделете извлечението на по-малки файлове, например по един на тримесечие, и ги качете един след друг.",
    description:
      "How to import a CSV past the row limit {count}, plural form other",
  },
  "importer.error.tooManyRowsForAi": {
    message:
      "ИИ не може да изведе всички редове от този файл в един импорт. Разделете извлечението на по-малки файлове, например по един на месец, и ги качете един след друг.",
    description:
      "How to import a PDF, OFX or image statement with more rows than AI parsing can return at once; the title is importer.error.tooManyRows",
  },
  "importer.error.unreadableFile": {
    message: "Този файл не може да бъде прочетен",
    description:
      "Title when the server refuses the uploaded file itself, such as an image format the AI cannot read",
  },
  "importer.error.unreadableFileDescription": {
    message:
      "Умният импорт не може да прочете този файл като извлечение. Качете CSV, PDF или OFX експорт от банката си или запазете снимка на извлечението като JPEG или PNG и я качете.",
    description:
      "What to upload instead when the server refuses the file itself; trying again would not help",
  },
  "importer.error.serverError": {
    message:
      "Възникна сървърна грешка при обработката на вашия файл. Моля, опитайте отново след няколко секунди.",
    description: "Description of server error",
  },
  // Preview Table
  "importer.preview.title": {
    message: "Преглед на импортираните данни",
    description: "Title for preview table",
  },
  "importer.preview.description": {
    message:
      "Прегледайте анализираните транзакции преди конфигуриране на сметките",
    description: "Description for preview table",
  },
  "importer.preview.validCount": {
    message: "{count} Валидни",
    description: "Badge label for valid transaction count ({count} rows)",
  },
  "importer.preview.validCount_one": {
    message: "{count} Валидна",
    description:
      "Badge label for valid transaction count, plural form for count category one",
  },
  "importer.preview.validCount_other": {
    message: "{count} Валидни",
    description:
      "Badge label for valid transaction count, plural form for count category other",
  },
  "importer.preview.errorsCount": {
    message: "{count} Грешки",
    description: "Badge label for error transaction count ({count} rows)",
  },
  "importer.preview.errorsCount_one": {
    message: "{count} Грешка",
    description:
      "Badge label for error transaction count, plural form for count category one",
  },
  "importer.preview.errorsCount_other": {
    message: "{count} Грешки",
    description:
      "Badge label for error transaction count, plural form for count category other",
  },
  "importer.preview.errorsListedFirst": {
    message: "Редовете с грешки са показани първи.",
    description: "Note above a Preview of several pages",
  },
  "importer.preview.row": {
    message: "Ред",
    description: "Table header for row number column",
  },
  "importer.preview.fieldError": {
    message: "{field}: {message}",
    description:
      "Invalid preview row diagnostic: the localized column label, then its validation message",
  },
  "importer.configure.alreadyInLedger": {
    message: "Вече е в книгата на {date}",
    description:
      "Shown under an import row that matches an existing transaction on the same day, source account, amount and currency; {date} is the row's date",
  },
  "importer.configure.duplicatesFound_one": {
    message:
      "{count} ред съвпада със запис, който вече е в книгата, и не е избран. Изберете го, за да го импортирате въпреки това.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_other": {
    message:
      "{count} реда съвпадат със записи, които вече са в книгата, и не са избрани. Изберете ги, за да ги импортирате въпреки това.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.maybeInLedger_one": {
    message: "{count} избрана транзакция може вече да е в главната ви книга",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_other": {
    message: "{count} избрани транзакции може вече да са в главната ви книга",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.notCheckedDescription": {
    message:
      "Главната ви книга не можа да бъде проверена. Опитайте отново след малко. Ако импортирате въпреки това, каквото вече е в главната ви книга, ще се отчете два пъти.",
    description:
      "What the question beside Import says when the ledger did not answer whether it has the selected rows. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.stillOpenDescription": {
    message:
      "Предишно импортиране остана без отговор и транзакциите му може все още да бъдат добавени. Опитайте отново след малко. Ако импортирате въпреки това, добавеното ще се отчете два пъти.",
    description:
      "What the question beside Import (importer.configure.maybeInLedger) says when an earlier import of some of the selected rows got no answer and the ledger does not show them yet. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.importAnyway": {
    message: "Импортирай въпреки това",
    description:
      "Button that imports all selected rows, also those that were not checked against the ledger",
  },
  "importer.configure.importAnywayHint": {
    message:
      "Ако транзакциите са верни така, както са, можете да ги импортирате въпреки това.",
    description:
      "Follows common.errors.wouldBreakLedger beside Import, where the ledger refused the transactions for errors they would add. The button importer.configure.importAnyway follows",
  },
  "importer.configure.notChecked": {
    message: "Непроверена в главната ви книга",
    description:
      "Mark on an import row (a transaction) of which the ledger did not say whether it has it, in place of importer.configure.alreadyInLedger",
  },
  "importer.configure.sourceOpensAfterRow": {
    message: "{account} се открива на {openedAt}, след ред {row} ({date}).",
    description:
      "Shown under Source Account when the ledger opens it after a selected row's date; {openedAt} is its open date, {row} the row number and {date} that row's date",
  },
  "importer.configure.sourceClosedBeforeRow": {
    message: "{account} е закрита на {closedAt}, преди ред {row} ({date}).",
    description:
      "Shown under Source Account when the ledger closed it before a selected row's date; {closedAt} is its close date, {row} the row number and {date} that row's date",
  },
  "importer.preview.date": {
    message: "Дата",
    description: "Table header for date column",
  },
  "importer.preview.payee": {
    message: "Получател",
    description: "Table header for payee column",
  },
  "importer.preview.description_column": {
    message: "Описание",
    description: "Table header for description column",
  },
  "importer.preview.amount": {
    message: "Сума",
    description: "Table header for amount column",
  },
  "importer.preview.noData": {
    message: "Няма данни за показване",
    description: "Empty state message when no transactions",
  },
  "importer.preview.validationErrorsTitle": {
    message: "Открити грешки при валидацията",
    description: "Alert title for validation errors",
  },
  "importer.preview.skippedLines": {
    message: "Пропуснати са {count} реда над заглавния ред.",
    description:
      "Preview notice: the file's header row was below its first line, and this many lines of text above it (an account name, a statement period, Excel's sep= line) were left out of the rows ({count} lines)",
  },
  "importer.preview.skippedLines_one": {
    message: "Пропуснат е {count} ред над заглавния ред.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category one",
  },
  "importer.preview.skippedLines_other": {
    message: "Пропуснати са {count} реда над заглавния ред.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category other",
  },
  "importer.preview.recordWidthError": {
    message:
      "Този запис има различен брой полета от колоните на файла. Изтрийте реда или поправете файла и го качете отново.",
    description:
      "Shown on a preview row whose CSV record has more or fewer fields than the file's header (four without one); editing its cells cannot fix it",
  },
  "importer.preview.dateOrder.dayFirst": {
    message:
      "Нито една дата в този файл няма ден над 12, затова датите са прочетени с деня първо: {example} е {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.monthFirst": {
    message:
      "Нито една дата в този файл няма ден над 12, затова датите са прочетени с месеца първо: {example} е {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.readDayFirst": {
    message: "Прочети с деня първо",
    description: "Button that re-reads the file's dates with the day first",
  },
  "importer.preview.dateOrder.readMonthFirst": {
    message: "Прочети с месеца първо",
    description: "Button that re-reads the file's dates with the month first",
  },
  "importer.preview.validationErrorsMessage": {
    message:
      "Някои редове имат грешки при валидацията. Моля, коригирайтеги преди да продължите или те ще бъдат пропуснати при импортирането.",
    description: "Alert message explaining validation errors",
  },
  "importer.preview.uploadDifferentFile": {
    message: "Качи друг файл",
    description: "Button to go back to upload step",
  },
  "importer.preview.continueToConfig": {
    message: "Продължи към конфигуриране",
    description: "Button to proceed to configuration step",
  },
  "importer.preview.dateFormat": {
    message: "ГГГГ-ММ-ДД",
    description: "Placeholder for date input format",
  },
  "importer.preview.payeePlaceholder": {
    message: "Име на получател",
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
    message: "Кликнете за редактиране",
    description: "Placeholder text for editable cells",
  },
  "importer.preview.multilineHint": {
    message: "Enter запазва. Shift+Enter добавя нов ред.",
    description:
      "Hint under a multiline editable cell explaining the commit shortcut",
  },
  "importer.preview.actions": {
    message: "Действия",
    description: "Table header for actions column",
  },
  "importer.preview.deleteRow": {
    message: "Изтрий ред {row}",
    description: "Aria label for delete row button",
  },
  "importer.preview.emptyFileTitle": {
    message: "Не са намерени транзакции",
    description: "Title when file is parsed but contains no data",
  },
  "importer.preview.emptyFileDescription": {
    message:
      "Файлът беше успешно анализиран, но не бяха намерени данни за транзакции. Моля, проверете файла си и опитайте отново.",
    description: "Description when file is parsed but contains no data",
  },
  "importer.preview.retryUpload": {
    message: "Опитайте друг файл",
    description: "Button text to retry file upload",
  },

  // Configure Step
  "importer.configure.title": {
    message: "Конфигуриране на настройките за импорт",
    description: "Title for configuration step",
  },
  "importer.configure.description": {
    message:
      "Задайте изходната сметка и валута за всички транзакции, след това назначете целеви сметки за всеки ред",
    description: "Description for configuration step",
  },
  "importer.configure.sourceAccount": {
    message: "Изходна сметка",
    description: "Label for source account field",
  },
  "importer.configure.sourceAccountPlaceholder": {
    message: "Изберете изходна сметка...",
    description: "Placeholder for source account selector",
  },
  "importer.configure.sourceAccountHint": {
    message: "Банковата сметка, от която са тези транзакции",
    description: "Hint text for source account field",
  },
  "importer.configure.purchasesPositive": {
    message: "В този файл покупките са записани като положителни суми",
    description:
      "Label of a switch under Source Account, shown for a credit card or other liability account: the uploaded file writes a purchase as 40.00 instead of -40.00",
  },
  "importer.configure.purchasesPositiveHint": {
    message:
      "Ако включите това, знакът на всяка сума се обръща и покупката увеличава дълга ви.",
    description:
      "Hint under the switch 'This file lists purchases as positive amounts'",
  },
  "importer.configure.looksReversed": {
    message:
      "Знаците изглеждат обърнати. Има ли по-долу положителни покупки или отрицателни плащания? Ако да, включете това.",
    description:
      "Question under the switch 'This file lists purchases as positive amounts' when the rows look signed the other way round; 'below' is the table of rows",
  },
  "importer.configure.currency": {
    message: "Валута",
    description: "Label for currency field",
  },
  "importer.configure.currencyHint": {
    message: "Валута за всички транзакции",
    description: "Hint text for currency field",
  },
  "importer.configure.currencyConflict_one": {
    message:
      "{count} ред ({rows}) е в {symbol} ({currencies}), но този импорт би го осчетоводил като {currency}.",
    description:
      "Import refusal: a selected row's amount carries a currency symbol that is not the chosen import currency. {count} is 1, {rows} the row number, {symbol} the symbol from the bank file (€, £…), {currencies} the currencies it can mean, {currency} the selected currency code",
  },
  "importer.configure.currencyConflict_other": {
    message:
      "{count} реда ({rows}) са в {symbol} ({currencies}), но този импорт би ги осчетоводил като {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_one": {
    message:
      "{count} ред ({rows}) е в {code}, но този импорт би го осчетоводил като {currency}.",
    description:
      "Import refusal: a selected row's amount carries an ISO currency code beside the number, as mBank's -1 234,56 PLN does, and it is not the chosen import currency. {count} is 1, {rows} the row number, {code} the code from the bank file (EUR, PLN…), {currency} the selected currency code",
  },
  "importer.configure.currencyCodeConflict_other": {
    message:
      "{count} реда ({rows}) са в {code}, но този импорт би ги осчетоводил като {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.headerCurrencyConflict": {
    message:
      "Заглавието на колоната {column} посочва, че сумите в нея са в {headerCurrency}, но този импорт би ги осчетоводил като {currency}.",
    description:
      "Import refusal: the bank file's amount column names its currency in its header, as N26's Amount (EUR) does, and the chosen import currency is another. {column} is the column's name as the file writes it, {headerCurrency} the currency its code names, or the currencies its symbol (€, £…) can mean as a localized or-list, {currency} the selected currency code",
  },
  "importer.configure.currencyConflictRemedy": {
    message:
      "Един импорт осчетоводява само една валута. Изберете валутата на тези редове или премахнете избора им и ги импортирайте отделно. Нищо не е импортирано.",
    description:
      "How to resolve a currency conflict before importing: no conversion happens, so the user picks the matching currency or splits the file",
  },
  "importer.configure.assignTargetAccounts": {
    message: "Назначаване на целеви сметки",
    description: "Heading for account mapping section",
  },
  "importer.configure.back": {
    message: "Назад",
    description: "Button to go back to previous step",
  },
  "importer.configure.importing": {
    message: "Импортиране...",
    description: "Button text while importing",
  },
  "importer.configure.importButton": {
    message: "Импортирай {count} транзакции",
    description:
      "Button text to import transactions with count (base key for pluralization)",
  },
  "importer.configure.importButton_one": {
    message: "Импортирай {count} транзакция",
    description: "Button text to import single transaction with count",
  },
  "importer.configure.importButton_other": {
    message: "Импортирай {count} транзакции",
    description: "Button text to import multiple transactions with count",
  },
  "importer.configure.partiallyImported_one": {
    message:
      "Първата {count} транзакция е импортирана и вече не е избрана. Останалите не са импортирани: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form one",
  },
  "importer.configure.partiallyImported_other": {
    message:
      "Първите {count} транзакции са импортирани и вече не са избрани. Останалите не са импортирани: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form other",
  },
  "importer.configure.partiallyUnconfirmed_one": {
    message:
      "Първата {count} транзакция е импортирана и вече не е избрана. Останалите не са потвърдени: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form one",
  },
  "importer.configure.partiallyUnconfirmed_other": {
    message:
      "Първите {count} транзакции са импортирани и вече не са избрани. Останалите не са потвърдени: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form other",
  },
  "importer.configure.unconfirmedTitle": {
    message: "Импортирането не е потвърдено",
    description:
      "Title of the message beside Import when no answer came back, so that the transactions may or may not be in the ledger",
  },
  "importer.configure.importUnconfirmed": {
    message:
      "Възможно е транзакциите все пак да са добавени, затова проверете журнала, преди да ги импортирате отново.",
    description:
      "Follows the reason an import failed when no answer came back from the ledger, so that the transactions may have been added. Shown beside Import, also alone",
  },
  "importer.configure.landedAfterAll": {
    message:
      "Импортирането остана без отговор, но обозначените редове са в главната ви книга.",
    description:
      "Takes the place of importer.configure.unconfirmedTitle and its text once the ledger shows the transactions of that import. The marks on the rows are importer.configure.alreadyInLedger, and the rows are no longer selected: avoid a word that also means selected",
  },
  "importer.configure.sourceAccountRequired": {
    message: "Изходната сметка е задължителна",
    description: "Validation error for missing source account",
  },
  "importer.configure.currencyRequired": {
    message: "Валутата е задължителна",
    description: "Validation error for missing currency",
  },
  "importer.configure.atLeastOneTransaction": {
    message: "Изисква се поне една транзакция",
    description: "Validation error when no transactions",
  },
  "importer.configure.allSelectedNeedAccount": {
    message: "Всички избрани транзакции трябва да имат целева сметка",
    description: "Validation error for selected transactions without account",
  },
  "importer.configure.atLeastOneSelected": {
    message: "Трябва да бъде избрана поне една транзакция",
    description: "Validation error when no transactions selected",
  },

  // Account Mapping Table
  "importer.accountMapping.searchPlaceholder": {
    message: "Търсене по описание...",
    description: "Placeholder for search input",
  },
  "importer.accountMapping.filterByAmount": {
    message: "Филтриране по сума",
    description: "Placeholder for amount filter",
  },
  "importer.accountMapping.allAmounts": {
    message: "Всички суми",
    description: "Filter option for all amounts",
  },
  "importer.accountMapping.positiveOnly": {
    message: "Нулеви или положителни",
    description:
      "Filter option for amounts of zero or more: zero amounts are included, negative ones are not",
  },
  "importer.accountMapping.negativeOnly": {
    message: "Само отрицателни",
    description: "Filter option for negative amounts",
  },
  "importer.accountMapping.selectAll": {
    message: "Избери всички видими редове",
    description: "Aria label for select all checkbox",
  },
  "importer.accountMapping.targetAccount": {
    message: "Целева сметка",
    description: "Table header for target account column",
  },
  "importer.accountMapping.categorizing": {
    message: "Категоризиране...",
    description: "Button text while AI is categorizing",
  },
  "importer.accountMapping.aiFill": {
    message: "AI попълване",
    description: "Button text for AI categorization",
  },
  "importer.accountMapping.noMatch": {
    message: "Няма транзакции, отговарящи на вашите филтри",
    description: "Empty state when filters return no results",
  },
  "importer.accountMapping.noConfigure": {
    message: "Няма транзакции за конфигуриране",
    description: "Empty state when no transactions available",
  },
  "importer.accountMapping.selectTransaction": {
    message: "Избери транзакция",
    description:
      "Aria label for transaction checkbox (number will be appended)",
  },
  "importer.accountMapping.selectAccountPlaceholder": {
    message: "Избери сметка...",
    description: "Placeholder for account selector",
  },
  "importer.accountMapping.requiredForSelected": {
    message: "Задължително за избраните редове",
    description: "Validation error for missing target account",
  },
  "importer.accountMapping.missingAccountAlert": {
    message:
      "{count} транзакции нямат целеви сметки. Моля, назначете целеви сметки за всички избрани редове преди импортиране.",
    description:
      "Alert message for transactions missing target accounts (base key for pluralization)",
  },
  "importer.accountMapping.missingAccountAlert_one": {
    message:
      "{count} транзакция няма целева сметка. Моля, назначете целеви сметки за всички избрани редове преди импортиране.",
    description: "Alert message for single transaction missing target account",
  },
  "importer.accountMapping.missingAccountAlert_other": {
    message:
      "{count} транзакции нямат целеви сметки. Моля, назначете целеви сметки за всички избрани редове преди импортиране.",
    description:
      "Alert message for multiple transactions missing target accounts",
  },
  "importer.accountMapping.unavailableAccountAlert_one": {
    message:
      "{count} ред използва сметка, по която книгата не може да осчетоводява на датата му. Променете сметката или премахнете избора на реда, преди да импортирате.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_other": {
    message:
      "{count} реда използват сметки, по които книгата не може да осчетоводява на датите им. Променете сметките или премахнете избора на редовете, преди да импортирате.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.aiSuccess": {
    message: "AI категоризацията завърши!",
    description: "Toast title for successful AI categorization",
  },
  "importer.accountMapping.aiSuccessDescription": {
    message: "Успешно категоризирани {count} транзакции",
    description:
      "Toast description for AI categorization (base key for pluralization)",
  },
  "importer.accountMapping.aiSuccessDescription_one": {
    message: "Успешно категоризирана {count} транзакция",
    description: "Toast description for single transaction categorization",
  },
  "importer.accountMapping.aiSuccessDescription_other": {
    message: "Успешно категоризирани {count} транзакции",
    description: "Toast description for multiple transactions categorization",
  },
  "importer.accountMapping.aiNoneApplied": {
    message:
      "Нито едно предложение не беше достатъчно сигурно, за да попълни целева сметка.",
    description:
      "Toast description when AI Fill completed but no suggestion was confident enough to fill a target",
  },
  "importer.accountMapping.aiFailed": {
    message: "AI категоризацията се провали",
    description: "Toast title for failed AI categorization",
  },

  // Importing Step
  "importer.importing.title": {
    message: "Импортиране на транзакции...",
    description: "Title shown during import process",
  },
  "importer.importing.description": {
    message:
      "Моля, изчакайте, докато добавяме вашите транзакции към главната книга",
    description: "Description shown during import process",
  },

  // Finish Step
  "importer.finish.successTitle": {
    message: "Импортирането е успешно!",
    description: "Title for successful import",
  },
  "importer.finish.successMessage": {
    message: "Успешно импортирани {count} транзакции",
    description:
      "Success message for transactions with count (base key for pluralization)",
  },
  "importer.finish.successMessage_one": {
    message: "Успешно импортирана {count} транзакция",
    description: "Success message for single transaction with count",
  },
  "importer.finish.successMessage_other": {
    message: "Успешно импортирани {count} транзакции",
    description: "Success message for multiple transactions with count",
  },
  "importer.finish.viewJournal": {
    message: "Виж журнала",
    description: "Button to view journal after import",
  },
  "importer.finish.importMore": {
    message: "Импортирай още",
    description: "Button to import more transactions",
  },
  "importer.finish.failedTitle": {
    message: "Импортирането се провали",
    description: "Title for failed import",
  },
  "importer.finish.failedMessage": {
    message: "Възникна грешка при импортирането на транзакции",
    description: "Default error message for failed import",
  },
  "page.importer.title": {
    message: "Умен импорт",
    description: "Page title for the importer page",
  },
  "importer.preview.editCellLabel": {
    message: "Редактиране на {field}, ред {row}. Текуща стойност: {value}",
    description: "Accessible label for an editable import cell",
  },
  "importer.preview.editFieldLabel": {
    message: "{field}, ред {row}",
    description: "Accessible label for the open editor of an import cell",
  },
  "importer.validation.dateRequired": {
    message: "Датата е задължителна",
    description: "Validation error for a missing import date",
  },
  "importer.validation.invalidDateFormat": {
    message: "Невалиден формат на датата. Очаква се ГГГГ-ММ-ДД",
    description: "Validation error for an invalid import date",
  },
  "importer.validation.dateMixedOrder": {
    message:
      "Тази колона има дати с деня първо ({dayFirst}) и с месеца първо ({monthFirst}). Въведете тази дата като ГГГГ-ММ-ДД или използвайте една подредба във файла и го качете отново.",
    description:
      "Validation error when a date column proves both day-first and month-first order; {dayFirst} and {monthFirst} are dates from the file proving each",
  },
  "importer.validation.invalidDateValue": {
    message: "Такава дата не съществува в календара. Проверете месеца и деня",
    description:
      "Validation error when a date is written YYYY-MM-DD but is not a calendar day, such as 2026-02-30",
  },
  "importer.validation.payeeRequired": {
    message: "Изисква се получател",
    description: "Validation error for a missing import payee",
  },
  "importer.validation.descriptionRequired": {
    message: "Изисква се описание",
    description: "Validation error for a missing import description",
  },
  "importer.validation.amountRequired": {
    message: "Изисква се сума",
    description: "Validation error for a missing import amount",
  },
  "importer.validation.amountInvalid": {
    message: "Сумата трябва да е валидно число",
    description: "Validation error for an invalid import amount",
  },
  "importer.validation.amountMixedDecimals": {
    message:
      "Тази колона смесва десетична точка (1,234.56) и десетична запетая (1.234,56). Използвайте един формат за колона.",
    description:
      "Validation error when an import amount column mixes point and comma decimal marks",
  },
  "importer.validation.amountUnsupportedPrecision": {
    message:
      "Тази сума не може да бъде импортирана точно — съкратете я, за да се запазят всички цифри",
    description:
      "Validation error when Number conversion would change the exact decimal value",
  },
};

export default bgImporter;
