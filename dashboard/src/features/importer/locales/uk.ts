export interface TranslationEntry {
  message: string;
  description: string;
}

const ukImporter: Record<string, TranslationEntry> = {
  "importer.access.signedOut": {
    message: "Увійдіть, щоб імпортувати транзакції до цієї книги.",
    description: "Explanation when a signed-out visitor opens the importer",
  },
  "importer.access.title": {
    message: "Імпорт недоступний",
    description: "Title when the importer cannot be used",
  },
  "importer.access.readOnly": {
    message:
      "Ця книга доступна вам лише для читання. Для імпорту транзакцій потрібні права на запис. Ви й надалі можете переглядати журнал, файли та запити.",
    description: "Explanation when the user cannot write to the ledger",
  },
  "importer.access.unresolved": {
    message:
      "Не вдалося підтвердити права на запис. Імпорт недоступний, доки ваші права доступу до книги не буде визначено.",
    description: "Explanation when ledger write permissions are unavailable",
  },
  // Premium Banner

  // File Upload
  "importer.upload.fileSizeError": {
    message:
      "Цей файл перевищує ліміт у 10 МБ. Будь ласка, спробуйте менший файл.",
    description: "Error message when file size exceeds limit",
  },
  "importer.upload.unsupportedFormatError": {
    message:
      "Цей тип файлу не підтримується. Будь ласка, використовуйте CSV, PDF, OFX або зображення (JPEG, PNG, GIF, WebP).",
    description: "Error message for unsupported file format",
  },
  "importer.upload.unsupportedImageError": {
    message:
      "Зображення у форматі {format} не вдається прочитати. Збережіть або експортуйте зображення як JPEG або PNG і завантажте цей файл.",
    description:
      "Refusal of an image the AI parser cannot read, such as an iPhone photo; {format} is its format such as HEIC, TIFF or SVG",
  },
  "importer.upload.spreadsheetFormatError": {
    message:
      "Файли таблиць ({extension}) поки не підтримуються. У табличному редакторі збережіть або експортуйте аркуш як CSV UTF-8 і завантажте цей файл.",
    description:
      "Refusal of a spreadsheet upload, with how to save it as CSV; {extension} is the file's extension such as .xlsx",
  },
  "importer.upload.parsingFile": {
    message: "Читання вашого файлу\u2026",
    description: "Loading message while parsing file",
  },
  "importer.upload.chooseDifferentFile": {
    message: "Вибрати інший файл",
    description: "Button to select a different file",
  },
  "importer.upload.dragAndDrop": {
    message: "Покладіть файл сюди",
    description: "Instructions for drag and drop upload",
  },
  "importer.upload.supportedFormats": {
    message: "Підтримує CSV, PDF, OFX та зображення до 10 МБ",
    description: "Supported file formats hint",
  },
  "importer.upload.csvRowLimit_one": {
    message: "CSV-файл може містити не більше {count} рядка",
    description:
      "Upload hint: the most rows one CSV import takes, plural form one",
  },
  "importer.upload.csvRowLimit_few": {
    message: "CSV-файл може містити не більше {count} рядків",
    description:
      "Upload hint: the most rows one CSV import takes, plural form few",
  },
  "importer.upload.csvRowLimit_many": {
    message: "CSV-файл може містити не більше {count} рядків",
    description:
      "Upload hint: the most rows one CSV import takes, plural form many",
  },
  "importer.upload.csvRowLimit_other": {
    message: "CSV-файл може містити не більше {count} рядка",
    description:
      "Upload hint: the most rows one CSV import takes, plural form other",
  },
  "importer.upload.chooseFile": {
    message: "Огляд файлів",
    description: "Button to open file picker",
  },
  "importer.upload.csvFormatExample": {
    message: "Довідка формату CSV",
    description: "Label for CSV format example section",
  },
  "importer.upload.csvFormatHint": {
    message:
      "Використовуйте стовпці «Дата», «Опис» і «Сума», а також «Отримувач», якщо він є у файлі; інші стовпці, наприклад «Залишок», ігноруються. Рядки над рядком заголовка, наприклад назва рахунку або період виписки, пропускаються. Стовпець дати може також називатися «Transaction Date», «Posting Date», «Post Date» або «Booking Date». Дати можна записувати як 2026-08-25, 08/25/2026, 25/08/2026 або 25.08.2026, а те, що йде першим — день чи місяць, визначається за файлом. Від'ємні значення позначають витрати. Суми мають імпортуватися точно — значення, які втратили б цифри, позначаються, щоб ви могли скоротити їх перед продовженням.",
    description: "Instructions for CSV file format",
  },
  "importer.upload.aiProcessingHint": {
    message:
      "PDF, OFX-файли та зображення аналізуються автоматично за допомогою ШІ — без ручного форматування.",
    description: "Hint about AI processing for non-CSV files",
  },

  // Parsing Progress
  "importer.parsing.detectingFormat": {
    message: "Визначення формату файлу...",
    description: "Message while detecting file format",
  },
  "importer.parsing.clientParsing": {
    message: "Аналіз CSV на вашому пристрої...",
    description: "Message during client-side CSV parsing",
  },
  "importer.parsing.serverParsing": {
    message: "Обробка за допомогою ШІ (це може зайняти 5-15 секунд)...",
    description: "Message during server-side AI parsing",
  },
  "importer.parsing.processing": {
    message: "Обробка...",
    description: "Generic processing message",
  },
  "importer.parsing.serverParsingDescription": {
    message: "Використання ШІ для вилучення даних транзакцій з вашого файлу",
    description: "Description of AI parsing process",
  },
  "importer.parsing.clientParsingDescription": {
    message: "Швидка локальна обробка для стандартного формату CSV",
    description: "Description of local CSV parsing",
  },

  // Parse Errors
  "importer.error.uploadDifferentFile": {
    message: "Завантажити інший файл",
    description: "Button to upload a different file after error",
  },
  "importer.aiOffer.title": {
    message: "Не вдалося прочитати стовпці цього CSV",
    description:
      "Title when a CSV's columns could not be read by the free client parser",
  },
  "importer.aiOffer.description": {
    message:
      "Розумний імпорт безкоштовно читає CSV-файли зі стовпцями «Дата», «Опис» і «Сума», а також «Отримувач», якщо він є. Цей файл можна прочитати за допомогою ШІ — це витрачає ваші ШІ-токени.",
    description:
      "Explains the free CSV format and that AI parsing spends AI tokens",
  },
  "importer.aiOffer.reason.malformed": {
    message:
      "Запис {record} не є коректним CSV: лапки не закрито або після закривних лапок іде текст.",
    description:
      "Why the free reading refused a CSV: a record breaks CSV quoting; {record} is the record's number in the file",
  },
  "importer.aiOffer.reason.columns": {
    message:
      "Рядок заголовка не називає рівно по одному разу кожен зі стовпців «Дата», «Опис» і «Сума» або називає більше ніж один стовпець «Отримувач».",
    description:
      "Why the free reading refused a CSV: its header lacks a date, description or amount column, names one twice, or names more than one payee column",
  },
  "importer.aiOffer.reason.columnsOnLine": {
    message:
      "Заголовок у рядку {line} не називає рівно по одному разу кожен зі стовпців «Дата», «Опис» і «Сума» або називає більше ніж один стовпець «Отримувач».",
    description:
      "Why the free reading refused a CSV: its header row, found below lines it skipped, lacks a date, description or amount column, names one twice, or names more than one payee column; {line} is the header's line number in the file",
  },
  "importer.aiOffer.reason.unknownHeader": {
    message:
      "Рядок {line} схожий на рядок заголовка, але розумний імпорт не знає таких назв стовпців: {columns}.",
    description:
      "Why the free reading refused a CSV: the line above its transactions names columns, but in words Smart Import does not read; {line} is that line's number in the file and {columns} its cells as a list",
  },
  "importer.aiOffer.reason.currencyColumn": {
    message:
      "Стовпець «{column}» задає кожному рядку власну валюту, а безкоштовний імпорт проводить усі рядки в одній валюті, яку ви оберете.",
    description:
      "Why the free reading refused a CSV: it has a currency column; {column} is the column's name as the file writes it",
  },
  "importer.aiOffer.reason.directionColumn": {
    message:
      "Стовпець «{column}» вказує, дебет чи кредит кожен рядок, а безкоштовний імпорт бере це зі знака суми.",
    description:
      "Why the free reading refused a CSV: a column of DEBIT/CREDIT words beside unsigned amounts; {column} is the column's name",
  },
  "importer.aiOffer.reason.unnamedDirectionColumn": {
    message:
      "Стовпець {position} без назви вказує, дебет чи кредит кожен рядок, а безкоштовний імпорт бере це зі знака суми.",
    description:
      "Why the free reading refused a CSV: a column with a blank header holding debit/credit words (such as S/H) beside unsigned amounts; {position} is the column's place in the header, counting from 1",
  },
  "importer.aiOffer.reason.amountColumn": {
    message:
      "Стовпець «{column}» містить ще одну суму, а безкоштовний імпорт бере суму кожного рядка лише зі стовпця «Сума».",
    description:
      "Why the free reading refused a CSV: a second amount column such as Debit, Credit or Withdrawals; {column} is the column's name",
  },
  "importer.aiOffer.parseWithAi": {
    message: "Розібрати за допомогою ШІ (витрачає ШІ-токени)",
    description:
      "Button that parses the unreadable CSV with AI, spending AI tokens",
  },
  "importer.error.aiQuotaReached": {
    message: "Ви витратили ШІ-токени цього місяця",
    description:
      "Title when AI parsing of a CSV is refused because the month's AI tokens are used up",
  },
  "importer.error.aiQuotaReachedCsv": {
    message:
      "Розбір за допомогою ШІ знову буде доступний наступного місяця або з Premium. CSV зі стовпцями «Дата», «Отримувач», «Опис» і «Сума» і далі імпортується безкоштовно.",
    description:
      "Explains when AI parsing returns and that a well-formed CSV still imports for free",
  },
  "importer.error.premiumRequired": {
    message: "Потрібна преміум-функція",
    description: "Title for premium required error",
  },
  "importer.error.premiumRequiredDescription": {
    message: "Поточний тип файлу потребує аналізу за допомогою ШІ",
    description: "Description of why premium is required",
  },
  "importer.error.upgradeToPlan": {
    message: "Перейти на {plan}",
    description:
      "Heading over the paywall's upgrade button; {plan} is the plan the button recommends (the next tier up).",
  },
  "importer.error.upgradePlan": {
    message: "Підвищити тариф",
    description:
      "Heading over the paywall's upgrade button when no higher self-serve plan exists.",
  },
  "importer.error.upgradeDescription": {
    message: "Автоматично аналізуйте PDF, OFX та зображення за допомогою ШІ",
    description: "Description of premium parsing features",
  },
  "importer.error.upgradeNow": {
    message: "Оновити зараз",
    description: "Button text to start upgrade process",
  },
  "importer.error.or": {
    message: "Або",
    description: "Separator between upgrade and CSV options",
  },
  "importer.error.useCsvFormat": {
    message: "Використовувати формат CSV",
    description: "Label for CSV alternative option",
  },
  "importer.error.csvFreeAccess": {
    message: "CSV файли можна аналізувати безкоштовно без преміум доступу",
    description: "Description of free CSV parsing",
  },
  "importer.error.downloadCsvExample": {
    message: "Завантажити приклад CSV",
    description: "Button text to download CSV example file",
  },
  "importer.error.failedToParse": {
    message: "Не вдалося проаналізувати файл",
    description: "Title for parse failure error",
  },
  "importer.error.notUtf8": {
    message: "Файл не є текстом UTF-8",
    description: "Title when an uploaded CSV is not UTF-8 text",
  },
  "importer.error.notUtf8Description": {
    message:
      "Цей CSV містить символи, які не є коректним UTF-8, тож імпорт змінив би текст отримувачів і описів. Збережіть файл знову як CSV UTF-8 у банку чи табличному редакторі та завантажте його.",
    description: "How to re-save a CSV that is not UTF-8 text",
  },
  "importer.error.emptyFile": {
    message: "Файл порожній",
    description: "Title when an uploaded CSV is empty",
  },
  "importer.error.emptyFileDescription": {
    message:
      "У цьому CSV немає що імпортувати. Експортуйте виписку з банку знову й завантажте новий файл.",
    description: "What to do when an uploaded CSV has nothing in it",
  },
  "importer.error.tooManyRows": {
    message: "У цьому файлі забагато рядків",
    description: "Title when a CSV has more rows than one import takes",
  },
  "importer.error.tooManyRowsDescription_one": {
    message:
      "Розумний імпорт читає не більше {count} рядка з одного CSV. Розділіть виписку на менші файли, наприклад по одному на квартал, і завантажте їх по черзі.",
    description:
      "How to import a CSV past the row limit {count}, plural form one",
  },
  "importer.error.tooManyRowsDescription_few": {
    message:
      "Розумний імпорт читає не більше {count} рядків з одного CSV. Розділіть виписку на менші файли, наприклад по одному на квартал, і завантажте їх по черзі.",
    description:
      "How to import a CSV past the row limit {count}, plural form few",
  },
  "importer.error.tooManyRowsDescription_many": {
    message:
      "Розумний імпорт читає не більше {count} рядків з одного CSV. Розділіть виписку на менші файли, наприклад по одному на квартал, і завантажте їх по черзі.",
    description:
      "How to import a CSV past the row limit {count}, plural form many",
  },
  "importer.error.tooManyRowsDescription_other": {
    message:
      "Розумний імпорт читає не більше {count} рядка з одного CSV. Розділіть виписку на менші файли, наприклад по одному на квартал, і завантажте їх по черзі.",
    description:
      "How to import a CSV past the row limit {count}, plural form other",
  },
  "importer.error.tooManyRowsForAi": {
    message:
      "ШІ не може вивести всі рядки цього файлу за один імпорт. Розділіть виписку на менші файли, наприклад по одному на місяць, і завантажте їх по черзі.",
    description:
      "How to import a PDF, OFX or image statement with more rows than AI parsing can return at once; the title is importer.error.tooManyRows",
  },
  "importer.error.unreadableFile": {
    message: "Не вдається прочитати цей файл",
    description:
      "Title when the server refuses the uploaded file itself, such as an image format the AI cannot read",
  },
  "importer.error.unreadableFileDescription": {
    message:
      "Розумний імпорт не може прочитати цей файл як виписку. Завантажте експорт CSV, PDF або OFX зі свого банку або збережіть фото виписки як JPEG або PNG і завантажте його.",
    description:
      "What to upload instead when the server refuses the file itself; trying again would not help",
  },
  "importer.error.serverError": {
    message:
      "Сталася помилка сервера під час обробки вашого файлу. Будь ласка, спробуйте знову через кілька секунд.",
    description: "Description of server error",
  },
  // Preview Table
  "importer.preview.title": {
    message: "Попередній перегляд імпортованих даних",
    description: "Title for preview table",
  },
  "importer.preview.description": {
    message: "Перевірте проаналізовані транзакції перед налаштуванням рахунків",
    description: "Description for preview table",
  },
  "importer.preview.validCount": {
    message: "{count} Дійсні",
    description: "Badge label for valid transaction count ({count} rows)",
  },
  "importer.preview.validCount_one": {
    message: "{count} Дійсна",
    description:
      "Badge label for valid transaction count, plural form for count category one",
  },
  "importer.preview.validCount_few": {
    message: "{count} Дійсні",
    description:
      "Badge label for valid transaction count, plural form for count category few",
  },
  "importer.preview.validCount_many": {
    message: "{count} Дійсних",
    description:
      "Badge label for valid transaction count, plural form for count category many",
  },
  "importer.preview.validCount_other": {
    message: "{count} Дійсні",
    description:
      "Badge label for valid transaction count, plural form for count category other",
  },
  "importer.preview.errorsCount": {
    message: "{count} помилки",
    description: "Badge label for error transaction count ({count} rows)",
  },
  "importer.preview.errorsCount_one": {
    message: "{count} помилка",
    description:
      "Badge label for error transaction count, plural form for count category one",
  },
  "importer.preview.errorsCount_few": {
    message: "{count} помилки",
    description:
      "Badge label for error transaction count, plural form for count category few",
  },
  "importer.preview.errorsCount_many": {
    message: "{count} помилок",
    description:
      "Badge label for error transaction count, plural form for count category many",
  },
  "importer.preview.errorsCount_other": {
    message: "{count} помилки",
    description:
      "Badge label for error transaction count, plural form for count category other",
  },
  "importer.preview.errorsListedFirst": {
    message: "Рядки з помилками показано першими.",
    description: "Note above a Preview of several pages",
  },
  "importer.preview.row": {
    message: "Рядок",
    description: "Table header for row number column",
  },
  "importer.preview.fieldError": {
    message: "{field}: {message}",
    description:
      "Invalid preview row diagnostic: the localized column label, then its validation message",
  },
  "importer.configure.alreadyInLedger": {
    message: "Уже в книзі на {date}",
    description:
      "Shown under an import row that matches an existing transaction on the same day, source account, amount and currency; {date} is the row's date",
  },
  "importer.configure.duplicatesFound_one": {
    message:
      "{count} рядок збігається із записом, який уже є в книзі, і його не вибрано. Виберіть його, щоб усе одно імпортувати.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_few": {
    message:
      "{count} рядки збігаються із записами, які вже є в книзі, і їх не вибрано. Виберіть їх, щоб усе одно імпортувати.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_many": {
    message:
      "{count} рядків збігаються із записами, які вже є в книзі, і їх не вибрано. Виберіть їх, щоб усе одно імпортувати.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_other": {
    message:
      "{count} рядка збігаються із записами, які вже є в книзі, і їх не вибрано. Виберіть їх, щоб усе одно імпортувати.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.maybeInLedger_one": {
    message: "{count} вибрана транзакція, можливо, вже є у вашій книзі",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_few": {
    message: "{count} вибрані транзакції, можливо, вже є у вашій книзі",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_many": {
    message: "{count} вибраних транзакцій, можливо, вже є у вашій книзі",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_other": {
    message: "{count} вибраної транзакції, можливо, вже є у вашій книзі",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.notCheckedDescription": {
    message:
      "Не вдалося перевірити вашу книгу. Спробуйте ще раз трохи згодом. Якщо все одно імпортувати, те, що вже є у вашій книзі, буде враховано двічі.",
    description:
      "What the question beside Import says when the ledger did not answer whether it has the selected rows. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.stillOpenDescription": {
    message:
      "Попередній імпорт залишився без відповіді, і його транзакції ще можуть бути додані. Спробуйте ще раз трохи згодом. Якщо все одно імпортувати, те, що буде додано, врахується двічі.",
    description:
      "What the question beside Import (importer.configure.maybeInLedger) says when an earlier import of some of the selected rows got no answer and the ledger does not show them yet. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.importAnyway": {
    message: "Усе одно імпортувати",
    description:
      "Button that imports all selected rows, also those that were not checked against the ledger",
  },
  "importer.configure.importAnywayHint": {
    message:
      "Якщо транзакції правильні в такому вигляді, їх усе одно можна імпортувати.",
    description:
      "Follows common.errors.wouldBreakLedger beside Import, where the ledger refused the transactions for errors they would add. The button importer.configure.importAnyway follows",
  },
  "importer.configure.notChecked": {
    message: "Не перевірено у вашій книзі",
    description:
      "Mark on an import row (a transaction) of which the ledger did not say whether it has it, in place of importer.configure.alreadyInLedger",
  },
  "importer.configure.sourceOpensAfterRow": {
    message:
      "Рахунок {account} відкривається {openedAt}, після рядка {row} ({date}).",
    description:
      "Shown under Source Account when the ledger opens it after a selected row's date; {openedAt} is its open date, {row} the row number and {date} that row's date",
  },
  "importer.configure.sourceClosedBeforeRow": {
    message: "Рахунок {account} закрито {closedAt}, до рядка {row} ({date}).",
    description:
      "Shown under Source Account when the ledger closed it before a selected row's date; {closedAt} is its close date, {row} the row number and {date} that row's date",
  },
  "importer.preview.date": {
    message: "Дата",
    description: "Table header for date column",
  },
  "importer.preview.payee": {
    message: "Одержувач",
    description: "Table header for payee column",
  },
  "importer.preview.description_column": {
    message: "Опис",
    description: "Table header for description column",
  },
  "importer.preview.amount": {
    message: "Сума",
    description: "Table header for amount column",
  },
  "importer.preview.noData": {
    message: "Немає даних для відображення",
    description: "Empty state message when no transactions",
  },
  "importer.preview.validationErrorsTitle": {
    message: "Виявлено помилки перевірки",
    description: "Alert title for validation errors",
  },
  "importer.preview.skippedLines": {
    message: "Пропущено {count} рядків над рядком заголовка.",
    description:
      "Preview notice: the file's header row was below its first line, and this many lines of text above it (an account name, a statement period, Excel's sep= line) were left out of the rows ({count} lines)",
  },
  "importer.preview.skippedLines_one": {
    message: "Пропущено {count} рядок над рядком заголовка.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category one",
  },
  "importer.preview.skippedLines_few": {
    message: "Пропущено {count} рядки над рядком заголовка.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category few",
  },
  "importer.preview.skippedLines_many": {
    message: "Пропущено {count} рядків над рядком заголовка.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category many",
  },
  "importer.preview.skippedLines_other": {
    message: "Пропущено {count} рядка над рядком заголовка.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category other",
  },
  "importer.preview.recordWidthError": {
    message:
      "Кількість полів у цьому записі не збігається з кількістю стовпців файлу. Видаліть рядок або виправте файл і завантажте його знову.",
    description:
      "Shown on a preview row whose CSV record has more or fewer fields than the file's header (four without one); editing its cells cannot fix it",
  },
  "importer.preview.dateOrder.dayFirst": {
    message:
      "У жодній даті цього файлу день не більший за 12, тому дати прочитано як «спершу день»: {example} — це {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.monthFirst": {
    message:
      "У жодній даті цього файлу день не більший за 12, тому дати прочитано як «спершу місяць»: {example} — це {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.readDayFirst": {
    message: "Читати спершу день",
    description: "Button that re-reads the file's dates with the day first",
  },
  "importer.preview.dateOrder.readMonthFirst": {
    message: "Читати спершу місяць",
    description: "Button that re-reads the file's dates with the month first",
  },
  "importer.preview.validationErrorsMessage": {
    message:
      "Деякі рядки містять помилки перевірки. Будь ласка, виправте їх перед продовженням, інакше вони будуть пропущені під час імпорту.",
    description: "Alert message explaining validation errors",
  },
  "importer.preview.uploadDifferentFile": {
    message: "Завантажити інший файл",
    description: "Button to go back to upload step",
  },
  "importer.preview.continueToConfig": {
    message: "Перейти до налаштування",
    description: "Button to proceed to configuration step",
  },
  "importer.preview.dateFormat": {
    message: "РРРР-ММ-ДД",
    description: "Placeholder for date input format",
  },
  "importer.preview.payeePlaceholder": {
    message: "Ім'я одержувача",
    description: "Placeholder for payee input",
  },
  "importer.preview.descriptionPlaceholder": {
    message: "Опис",
    description: "Placeholder for description input",
  },
  "importer.preview.amountPlaceholder": {
    message: "0.00",
    description: "Placeholder for amount input",
  },
  "importer.preview.clickToEdit": {
    message: "Натисніть для редагування",
    description: "Placeholder text for editable cells",
  },
  "importer.preview.multilineHint": {
    message: "Enter зберігає. Shift+Enter додає рядок.",
    description:
      "Hint under a multiline editable cell explaining the commit shortcut",
  },
  "importer.preview.actions": {
    message: "Дії",
    description: "Table header for actions column",
  },
  "importer.preview.deleteRow": {
    message: "Видалити рядок {row}",
    description: "Aria label for delete row button",
  },
  "importer.preview.emptyFileTitle": {
    message: "Транзакції не знайдено",
    description: "Title when file is parsed but contains no data",
  },
  "importer.preview.emptyFileDescription": {
    message:
      "Файл був успішно проаналізований, але дані про транзакції не знайдено. Будь ласка, перевірте ваш файл і спробуйте знову.",
    description: "Description when file is parsed but contains no data",
  },
  "importer.preview.retryUpload": {
    message: "Спробувати інший файл",
    description: "Button text to retry file upload",
  },

  // Configure Step
  "importer.configure.title": {
    message: "Налаштувати параметри імпорту",
    description: "Title for configuration step",
  },
  "importer.configure.description": {
    message:
      "Встановіть вихідний рахунок і валюту для всіх транзакцій, потім призначте цільові рахунки для кожного рядка",
    description: "Description for configuration step",
  },
  "importer.configure.sourceAccount": {
    message: "Вихідний рахунок",
    description: "Label for source account field",
  },
  "importer.configure.sourceAccountPlaceholder": {
    message: "Виберіть вихідний рахунок...",
    description: "Placeholder for source account selector",
  },
  "importer.configure.sourceAccountHint": {
    message: "Банківський рахунок, з якого надійшли ці транзакції",
    description: "Hint text for source account field",
  },
  "importer.configure.purchasesPositive": {
    message: "У цьому файлі покупки записані додатними сумами",
    description:
      "Label of a switch under Source Account, shown for a credit card or other liability account: the uploaded file writes a purchase as 40.00 instead of -40.00",
  },
  "importer.configure.purchasesPositiveHint": {
    message:
      "Якщо ввімкнути, знак кожної суми зміниться, і покупка збільшуватиме ваш борг.",
    description:
      "Hint under the switch 'This file lists purchases as positive amounts'",
  },
  "importer.configure.looksReversed": {
    message:
      "Схоже, знаки обернені. Чи є нижче покупки з додатною сумою або платежі з від’ємною? Якщо так, увімкніть цей параметр.",
    description:
      "Question under the switch 'This file lists purchases as positive amounts' when the rows look signed the other way round; 'below' is the table of rows",
  },
  "importer.configure.currency": {
    message: "Валюта",
    description: "Label for currency field",
  },
  "importer.configure.currencyHint": {
    message: "Валюта для всіх транзакцій",
    description: "Hint text for currency field",
  },
  "importer.configure.currencyConflict_one": {
    message:
      "{count} рядок ({rows}) вказано в {symbol} ({currencies}), але цей імпорт провів би його як {currency}.",
    description:
      "Import refusal: a selected row's amount carries a currency symbol that is not the chosen import currency. {count} is 1, {rows} the row number, {symbol} the symbol from the bank file (€, £…), {currencies} the currencies it can mean, {currency} the selected currency code",
  },
  "importer.configure.currencyConflict_few": {
    message:
      "{count} рядки ({rows}) вказано в {symbol} ({currencies}), але цей імпорт провів би їх як {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyConflict_many": {
    message:
      "{count} рядків ({rows}) вказано в {symbol} ({currencies}), але цей імпорт провів би їх як {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyConflict_other": {
    message:
      "{count} рядка ({rows}) вказано в {symbol} ({currencies}), але цей імпорт провів би їх як {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_one": {
    message:
      "{count} рядок ({rows}) вказано в {code}, але цей імпорт провів би його як {currency}.",
    description:
      "Import refusal: a selected row's amount carries an ISO currency code beside the number, as mBank's -1 234,56 PLN does, and it is not the chosen import currency. {count} is 1, {rows} the row number, {code} the code from the bank file (EUR, PLN…), {currency} the selected currency code",
  },
  "importer.configure.currencyCodeConflict_few": {
    message:
      "{count} рядки ({rows}) вказано в {code}, але цей імпорт провів би їх як {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_many": {
    message:
      "{count} рядків ({rows}) вказано в {code}, але цей імпорт провів би їх як {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_other": {
    message:
      "{count} рядка ({rows}) вказано в {code}, але цей імпорт провів би їх як {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.headerCurrencyConflict": {
    message:
      "Заголовок стовпця «{column}» вказує, що суми в ньому в {headerCurrency}, але цей імпорт провів би їх як {currency}.",
    description:
      "Import refusal: the bank file's amount column names its currency in its header, as N26's Amount (EUR) does, and the chosen import currency is another. {column} is the column's name as the file writes it, {headerCurrency} the currency its code names, or the currencies its symbol (€, £…) can mean as a localized or-list, {currency} the selected currency code",
  },
  "importer.configure.currencyConflictRemedy": {
    message:
      "Один імпорт проводить лише одну валюту. Виберіть валюту цих рядків або зніміть із них вибір та імпортуйте їх окремо. Нічого не імпортовано.",
    description:
      "How to resolve a currency conflict before importing: no conversion happens, so the user picks the matching currency or splits the file",
  },
  "importer.configure.assignTargetAccounts": {
    message: "Призначити цільові рахунки",
    description: "Heading for account mapping section",
  },
  "importer.configure.back": {
    message: "Назад",
    description: "Button to go back to previous step",
  },
  "importer.configure.importing": {
    message: "Імпорт...",
    description: "Button text while importing",
  },
  "importer.configure.importButton": {
    message: "Імпортувати {count} транзакцій",
    description:
      "Button text to import transactions with count (base key for pluralization)",
  },
  "importer.configure.importButton_one": {
    message: "Імпортувати {count} транзакцію",
    description: "Button text to import single transaction with count",
  },
  "importer.configure.importButton_few": {
    message: "Імпортувати {count} транзакції",
    description: "Button text to import 2\u20134 transactions with count",
  },
  "importer.configure.importButton_many": {
    message: "Імпортувати {count} транзакцій",
    description: "Button text to import multiple transactions with count",
  },
  "importer.configure.importButton_other": {
    message: "Імпортувати {count} транзакції",
    description: "Button text to import fractional transactions with count",
  },
  "importer.configure.partiallyImported_one": {
    message:
      "Першу {count} транзакцію імпортовано, і її більше не вибрано. Решту не імпортовано: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form one",
  },
  "importer.configure.partiallyImported_few": {
    message:
      "Перші {count} транзакції імпортовано, і їх більше не вибрано. Решту не імпортовано: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form few",
  },
  "importer.configure.partiallyImported_many": {
    message:
      "Перші {count} транзакцій імпортовано, і їх більше не вибрано. Решту не імпортовано: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form many",
  },
  "importer.configure.partiallyImported_other": {
    message:
      "Перші {count} транзакції імпортовано, і їх більше не вибрано. Решту не імпортовано: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form other",
  },
  "importer.configure.partiallyUnconfirmed_one": {
    message:
      "Першу {count} транзакцію імпортовано, і її більше не вибрано. Решту не підтверджено: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form one",
  },
  "importer.configure.partiallyUnconfirmed_few": {
    message:
      "Перші {count} транзакції імпортовано, і їх більше не вибрано. Решту не підтверджено: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form few",
  },
  "importer.configure.partiallyUnconfirmed_many": {
    message:
      "Перші {count} транзакцій імпортовано, і їх більше не вибрано. Решту не підтверджено: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form many",
  },
  "importer.configure.partiallyUnconfirmed_other": {
    message:
      "Перші {count} транзакції імпортовано, і їх більше не вибрано. Решту не підтверджено: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form other",
  },
  "importer.configure.unconfirmedTitle": {
    message: "Імпорт не підтверджено",
    description:
      "Title of the message beside Import when no answer came back, so that the transactions may or may not be in the ledger",
  },
  "importer.configure.importUnconfirmed": {
    message:
      "Можливо, транзакції все ж додано — перевірте Журнал, перш ніж імпортувати їх знову.",
    description:
      "Follows the reason an import failed when no answer came back from the ledger, so that the transactions may have been added. Shown beside Import, also alone",
  },
  "importer.configure.landedAfterAll": {
    message:
      "Імпорт залишився без відповіді, але позначені рядки є у вашій книзі.",
    description:
      "Takes the place of importer.configure.unconfirmedTitle and its text once the ledger shows the transactions of that import. The marks on the rows are importer.configure.alreadyInLedger, and the rows are no longer selected: avoid a word that also means selected",
  },
  "importer.configure.sourceAccountRequired": {
    message: "Вихідний рахунок обов'язковий",
    description: "Validation error for missing source account",
  },
  "importer.configure.currencyRequired": {
    message: "Валюта обов'язкова",
    description: "Validation error for missing currency",
  },
  "importer.configure.atLeastOneTransaction": {
    message: "Потрібна принаймні одна транзакція",
    description: "Validation error when no transactions",
  },
  "importer.configure.allSelectedNeedAccount": {
    message: "Всі вибрані транзакції повинні мати цільовий рахунок",
    description: "Validation error for selected transactions without account",
  },
  "importer.configure.atLeastOneSelected": {
    message: "Має бути вибрана принаймні одна транзакція",
    description: "Validation error when no transactions selected",
  },

  // Account Mapping Table
  "importer.accountMapping.searchPlaceholder": {
    message: "Пошук за описом...",
    description: "Placeholder for search input",
  },
  "importer.accountMapping.filterByAmount": {
    message: "Фільтр за сумою",
    description: "Placeholder for amount filter",
  },
  "importer.accountMapping.allAmounts": {
    message: "Всі суми",
    description: "Filter option for all amounts",
  },
  "importer.accountMapping.positiveOnly": {
    message: "Нульові або позитивні",
    description:
      "Filter option for amounts of zero or more: zero amounts are included, negative ones are not",
  },
  "importer.accountMapping.negativeOnly": {
    message: "Тільки негативні",
    description: "Filter option for negative amounts",
  },
  "importer.accountMapping.selectAll": {
    message: "Вибрати всі видимі рядки",
    description: "Aria label for select all checkbox",
  },
  "importer.accountMapping.targetAccount": {
    message: "Цільовий рахунок",
    description: "Table header for target account column",
  },
  "importer.accountMapping.categorizing": {
    message: "Категоризація...",
    description: "Button text while AI is categorizing",
  },
  "importer.accountMapping.aiFill": {
    message: "Заповнення ШІ",
    description: "Button text for AI categorization",
  },
  "importer.accountMapping.noMatch": {
    message: "Немає транзакцій, що відповідають вашим фільтрам",
    description: "Empty state when filters return no results",
  },
  "importer.accountMapping.noConfigure": {
    message: "Немає транзакцій для налаштування",
    description: "Empty state when no transactions available",
  },
  "importer.accountMapping.selectTransaction": {
    message: "Вибрати транзакцію",
    description:
      "Aria label for transaction checkbox (number will be appended)",
  },
  "importer.accountMapping.selectAccountPlaceholder": {
    message: "Вибрати рахунок...",
    description: "Placeholder for account selector",
  },
  "importer.accountMapping.requiredForSelected": {
    message: "Обов'язково для вибраних рядків",
    description: "Validation error for missing target account",
  },
  "importer.accountMapping.missingAccountAlert": {
    message:
      "{count} транзакцій не мають цільових рахунків. Будь ласка, призначте цільові рахунки для всіх вибраних рядків перед імпортом.",
    description:
      "Alert message for transactions missing target accounts (base key for pluralization)",
  },
  "importer.accountMapping.missingAccountAlert_one": {
    message:
      "{count} транзакція не має цільового рахунку. Будь ласка, призначте цільові рахунки для всіх вибраних рядків перед імпортом.",
    description: "Alert message for single transaction missing target account",
  },
  "importer.accountMapping.missingAccountAlert_few": {
    message:
      "{count} транзакції не мають цільових рахунків. Будь ласка, призначте цільові рахунки для всіх вибраних рядків перед імпортом.",
    description:
      "Alert message for 2\u20134 transactions missing target accounts",
  },
  "importer.accountMapping.missingAccountAlert_many": {
    message:
      "{count} транзакцій не мають цільових рахунків. Будь ласка, призначте цільові рахунки для всіх вибраних рядків перед імпортом.",
    description:
      "Alert message for multiple transactions missing target accounts",
  },
  "importer.accountMapping.missingAccountAlert_other": {
    message:
      "{count} транзакції не мають цільових рахунків. Будь ласка, призначте цільові рахунки для всіх вибраних рядків перед імпортом.",
    description:
      "Alert message for fractional transactions missing target accounts",
  },
  "importer.accountMapping.unavailableAccountAlert_one": {
    message:
      "{count} рядок використовує рахунок, на який книга не може проводити записи в його дату. Змініть рахунок або зніміть вибір із рядка перед імпортом.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_few": {
    message:
      "{count} рядки використовують рахунки, на які книга не може проводити записи в їхні дати. Змініть рахунки або зніміть вибір із рядків перед імпортом.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_many": {
    message:
      "{count} рядків використовують рахунки, на які книга не може проводити записи в їхні дати. Змініть рахунки або зніміть вибір із рядків перед імпортом.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_other": {
    message:
      "{count} рядка використовують рахунки, на які книга не може проводити записи в їхні дати. Змініть рахунки або зніміть вибір із рядків перед імпортом.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.aiSuccess": {
    message: "Категоризація ШІ завершена!",
    description: "Toast title for successful AI categorization",
  },
  "importer.accountMapping.aiSuccessDescription": {
    message: "{count} транзакцій успішно категоризовані",
    description:
      "Toast description for AI categorization (base key for pluralization)",
  },
  "importer.accountMapping.aiSuccessDescription_one": {
    message: "{count} транзакція успішно категоризована",
    description: "Toast description for single transaction categorization",
  },
  "importer.accountMapping.aiSuccessDescription_few": {
    message: "{count} транзакції успішно категоризовані",
    description: "Toast description for 2\u20134 transactions categorization",
  },
  "importer.accountMapping.aiSuccessDescription_many": {
    message: "{count} транзакцій успішно категоризовані",
    description: "Toast description for multiple transactions categorization",
  },
  "importer.accountMapping.aiSuccessDescription_other": {
    message: "{count} транзакції успішно категоризовані",
    description: "Toast description for fractional transactions categorization",
  },
  "importer.accountMapping.aiNoneApplied": {
    message:
      "Жодна пропозиція не була достатньо впевненою, щоб заповнити цільовий рахунок.",
    description:
      "Toast description when AI Fill completed but no suggestion was confident enough to fill a target",
  },
  "importer.accountMapping.aiFailed": {
    message: "Категоризація ШІ не вдалася",
    description: "Toast title for failed AI categorization",
  },

  // Importing Step
  "importer.importing.title": {
    message: "Імпорт транзакцій...",
    description: "Title shown during import process",
  },
  "importer.importing.description": {
    message:
      "Будь ласка, зачекайте, поки ми додаємо ваші транзакції до головної книги",
    description: "Description shown during import process",
  },

  // Finish Step
  "importer.finish.successTitle": {
    message: "Імпорт виконано успішно!",
    description: "Title for successful import",
  },
  "importer.finish.successMessage": {
    message: "{count} транзакцій успішно імпортовані",
    description:
      "Success message for transactions with count (base key for pluralization)",
  },
  "importer.finish.successMessage_one": {
    message: "{count} транзакція успішно імпортована",
    description: "Success message for single transaction with count",
  },
  "importer.finish.successMessage_few": {
    message: "{count} транзакції успішно імпортовані",
    description: "Success message for 2\u20134 transactions with count",
  },
  "importer.finish.successMessage_many": {
    message: "{count} транзакцій успішно імпортовані",
    description: "Success message for multiple transactions with count",
  },
  "importer.finish.successMessage_other": {
    message: "{count} транзакції успішно імпортовані",
    description: "Success message for fractional transactions with count",
  },
  "importer.finish.viewJournal": {
    message: "Переглянути журнал",
    description: "Button to view journal after import",
  },
  "importer.finish.importMore": {
    message: "Імпортувати більше",
    description: "Button to import more transactions",
  },
  "importer.finish.failedTitle": {
    message: "Імпорт не вдався",
    description: "Title for failed import",
  },
  "importer.finish.failedMessage": {
    message: "Сталася помилка під час імпорту транзакцій",
    description: "Default error message for failed import",
  },
  "page.importer.title": {
    message: "Розумний імпорт",
    description: "Page title for the importer page",
  },
  "importer.preview.editCellLabel": {
    message: "Редагувати {field}, рядок {row}. Поточне значення: {value}",
    description: "Accessible label for an editable import cell",
  },
  "importer.preview.editFieldLabel": {
    message: "{field}, рядок {row}",
    description: "Accessible label for the open editor of an import cell",
  },
  "importer.validation.dateRequired": {
    message: "Дата обов'язкова",
    description: "Validation error for a missing import date",
  },
  "importer.validation.invalidDateFormat": {
    message: "Недійсний формат дати. Очікується РРРР-ММ-ДД",
    description: "Validation error for an invalid import date",
  },
  "importer.validation.dateMixedOrder": {
    message:
      "У цьому стовпці є дати, де спершу день ({dayFirst}), і дати, де спершу місяць ({monthFirst}). Введіть цю дату як РРРР-ММ-ДД або використовуйте у файлі один порядок і завантажте його знову.",
    description:
      "Validation error when a date column proves both day-first and month-first order; {dayFirst} and {monthFirst} are dates from the file proving each",
  },
  "importer.validation.invalidDateValue": {
    message: "Такої дати немає в календарі. Перевірте місяць і день",
    description:
      "Validation error when a date is written YYYY-MM-DD but is not a calendar day, such as 2026-02-30",
  },
  "importer.validation.payeeRequired": {
    message: "Потрібен одержувач",
    description: "Validation error for a missing import payee",
  },
  "importer.validation.descriptionRequired": {
    message: "Потрібен опис",
    description: "Validation error for a missing import description",
  },
  "importer.validation.amountRequired": {
    message: "Необхідна сума",
    description: "Validation error for a missing import amount",
  },
  "importer.validation.amountInvalid": {
    message: "Сума має бути дійсним числом",
    description: "Validation error for an invalid import amount",
  },
  "importer.validation.amountMixedDecimals": {
    message:
      "У цьому стовпці змішано десяткові крапки (1,234.56) і десяткові коми (1.234,56). Використовуйте один формат у стовпці.",
    description:
      "Validation error when an import amount column mixes point and comma decimal marks",
  },
  "importer.validation.amountUnsupportedPrecision": {
    message:
      "Цю суму неможливо імпортувати точно — скоротіть її, щоб зберегти всі цифри",
    description:
      "Validation error when Number conversion would change the exact decimal value",
  },
};

export default ukImporter;
