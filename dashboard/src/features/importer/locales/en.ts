export interface TranslationEntry {
  message: string;
  description: string;
}

const enImporter: Record<string, TranslationEntry> = {
  "importer.access.signedOut": {
    message: "Sign in to import transactions into this ledger.",
    description: "Explanation when a signed-out visitor opens the importer",
  },
  "importer.access.title": {
    message: "Import unavailable",
    description: "Title when the importer cannot be used",
  },
  "importer.access.readOnly": {
    message:
      "This ledger is read-only for you. Importing transactions requires write access. You can still explore its journal, files, and queries.",
    description: "Explanation when the user cannot write to the ledger",
  },
  "importer.access.unresolved": {
    message:
      "Write access could not be confirmed. Import is unavailable until your ledger permissions are resolved.",
    description: "Explanation when ledger write permissions are unavailable",
  },
  "page.importer.title": {
    message: "Smart Import",
    description: "Page title for the importer page",
  },

  // Premium Banner

  // File Upload
  "importer.upload.fileSizeError": {
    message: "This file exceeds the 10 MB limit. Please try a smaller file.",
    description: "Error message when file size exceeds limit",
  },
  "importer.upload.unsupportedFormatError": {
    message:
      "This file type isn't supported. Please use a CSV, PDF, OFX, or image file (JPEG, PNG, GIF, WebP).",
    description: "Error message for unsupported file format",
  },
  "importer.upload.unsupportedImageError": {
    message:
      "{format} images can't be read. Save or export the image as JPEG or PNG, then upload that file.",
    description:
      "Refusal of an image the AI parser cannot read, such as an iPhone photo; {format} is its format such as HEIC, TIFF or SVG",
  },
  "importer.upload.spreadsheetFormatError": {
    message:
      "Spreadsheet files ({extension}) aren't supported yet. In your spreadsheet app, save or export the sheet as CSV UTF-8, then upload that file.",
    description:
      "Refusal of a spreadsheet upload, with how to save it as CSV; {extension} is the file's extension such as .xlsx",
  },
  "importer.upload.parsingFile": {
    message: "Reading your file\u2026",
    description: "Loading message while parsing file",
  },
  "importer.upload.chooseDifferentFile": {
    message: "Choose Different File",
    description: "Button to select a different file",
  },
  "importer.upload.dragAndDrop": {
    message: "Drop your file here",
    description: "Instructions for drag and drop upload",
  },
  "importer.upload.supportedFormats": {
    message: "Supports CSV, PDF, OFX, and image files up to 10 MB",
    description: "Supported file formats hint",
  },
  "importer.upload.csvRowLimit_one": {
    message: "CSV files can have up to {count} row",
    description:
      "Upload hint: the most rows one CSV import takes, plural form one",
  },
  "importer.upload.csvRowLimit_other": {
    message: "CSV files can have up to {count} rows",
    description:
      "Upload hint: the most rows one CSV import takes, plural form other",
  },
  "importer.upload.chooseFile": {
    message: "Browse files",
    description: "Button to open file picker",
  },
  "importer.upload.csvFormatExample": {
    message: "CSV format reference",
    description: "Label for CSV format example section",
  },
  "importer.upload.csvFormatHint": {
    message:
      "Use columns for Date, Description and Amount, plus Payee if your file has one; other columns, such as Balance, are ignored. Lines above the header row, such as an account name or statement period, are skipped. The date column can also be headed Transaction Date, Posting Date, Post Date or Booking Date. Dates can be written 2026-08-25, 08/25/2026, 25/08/2026, 25.08.2026 or 25 Aug 2026, and whether the day or the month comes first is read from the file. Negative values represent expenses. Amounts must import exactly — values that would lose digits are flagged so you can shorten them before continuing.",
    description: "Instructions for CSV file format",
  },
  "importer.upload.aiProcessingHint": {
    message:
      "PDFs, OFX files, and images are parsed automatically with AI \u2014 no manual formatting needed.",
    description: "Hint about AI processing for non-CSV files",
  },

  // Parsing Progress
  "importer.parsing.detectingFormat": {
    message: "Detecting file format...",
    description: "Message while detecting file format",
  },
  "importer.parsing.clientParsing": {
    message: "Parsing CSV on your device...",
    description: "Message during client-side CSV parsing",
  },
  "importer.parsing.serverParsing": {
    message: "Processing with AI (this may take 5-15 seconds)...",
    description: "Message during server-side AI parsing",
  },
  "importer.parsing.processing": {
    message: "Processing...",
    description: "Generic processing message",
  },
  "importer.parsing.serverParsingDescription": {
    message: "Using AI to extract transaction data from your file",
    description: "Description of AI parsing process",
  },
  "importer.parsing.clientParsingDescription": {
    message: "Fast local processing for standard CSV format",
    description: "Description of local CSV parsing",
  },

  // Parse Errors
  "importer.error.uploadDifferentFile": {
    message: "Upload Different File",
    description: "Button to upload a different file after error",
  },
  "importer.aiOffer.title": {
    message: "We couldn't read this CSV's columns",
    description:
      "Title when a CSV's columns could not be read by the free client parser",
  },
  "importer.aiOffer.description": {
    message:
      "Smart Import reads CSV files with Date, Description and Amount columns, and Payee if there is one, for free. This file can be read with AI instead, which uses your AI tokens.",
    description:
      "Explains the free CSV format and that AI parsing spends AI tokens",
  },
  "importer.aiOffer.reason.malformed": {
    message:
      "Record {record} isn't valid CSV: a quote is left open, or text follows a closing quote.",
    description:
      "Why the free reading refused a CSV: a record breaks CSV quoting; {record} is the record's number in the file",
  },
  "importer.aiOffer.reason.columns": {
    message:
      "The header row doesn't name each of Date, Description (or Narration) and Amount exactly once, or it names more than one Payee.",
    description:
      "Why the free reading refused a CSV: its header lacks a date, description or amount column, names one twice, or names more than one payee column",
  },
  "importer.aiOffer.reason.columnsOnLine": {
    message:
      "The header row on line {line} doesn't name each of Date, Description (or Narration) and Amount exactly once, or it names more than one Payee.",
    description:
      "Why the free reading refused a CSV: its header row, found below lines it skipped, lacks a date, description or amount column, names one twice, or names more than one payee column; {line} is the header's line number in the file",
  },
  "importer.aiOffer.reason.unknownHeader": {
    message:
      "Line {line} looks like a header row, but Smart Import doesn't know these column names: {columns}.",
    description:
      "Why the free reading refused a CSV: the line above its transactions names columns, but in words Smart Import does not read; {line} is that line's number in the file and {columns} its cells as a list",
  },
  "importer.aiOffer.reason.currencyColumn": {
    message:
      "The {column} column gives each row its own currency, but the free import posts every row in the one currency you choose.",
    description:
      "Why the free reading refused a CSV: it has a currency column; {column} is the column's name as the file writes it",
  },
  "importer.aiOffer.reason.directionColumn": {
    message:
      "The {column} column says whether each row is a debit or a credit, but the free import takes that from each amount's sign.",
    description:
      "Why the free reading refused a CSV: a column of DEBIT/CREDIT words beside unsigned amounts; {column} is the column's name",
  },
  "importer.aiOffer.reason.unnamedDirectionColumn": {
    message:
      "Column {position}, which has no name, says whether each row is a debit or a credit, but the free import takes that from each amount's sign.",
    description:
      "Why the free reading refused a CSV: a column with a blank header holding debit/credit words (such as S/H) beside unsigned amounts; {position} is the column's place in the header, counting from 1",
  },
  "importer.aiOffer.reason.amountColumn": {
    message:
      "The {column} column holds another amount, but the free import takes each row's amount from the Amount column only.",
    description:
      "Why the free reading refused a CSV: a second amount column such as Debit, Credit or Withdrawals; {column} is the column's name",
  },
  "importer.aiOffer.parseWithAi": {
    message: "Parse with AI (uses AI tokens)",
    description:
      "Button that parses the unreadable CSV with AI, spending AI tokens",
  },
  "importer.error.aiQuotaReached": {
    message: "You've used this month's AI tokens",
    description:
      "Title when AI parsing of a CSV is refused because the month's AI tokens are used up",
  },
  "importer.error.aiQuotaReachedCsv": {
    message:
      "AI parsing is available again next month or with Premium. A CSV with Date, Payee, Description and Amount columns still imports for free.",
    description:
      "Explains when AI parsing returns and that a well-formed CSV still imports for free",
  },
  "importer.error.premiumRequired": {
    message: "Premium Feature Required",
    description: "Title for premium required error",
  },
  "importer.error.premiumRequiredDescription": {
    message: "Current file type requires AI-powered parsing",
    description: "Description of why premium is required",
  },
  "importer.error.upgradeToPlan": {
    message: "Upgrade to {plan}",
    description:
      "Heading over the paywall's upgrade button; {plan} is the plan the button recommends (the next tier up).",
  },
  "importer.error.upgradePlan": {
    message: "Upgrade your plan",
    description:
      "Heading over the paywall's upgrade button when no higher self-serve plan exists.",
  },
  "importer.error.upgradeDescription": {
    message: "Parse PDF, OFX, and image files automatically with AI",
    description: "Description of premium parsing features",
  },
  "importer.error.upgradeNow": {
    message: "Upgrade Now",
    description: "Button text to start upgrade process",
  },
  "importer.error.or": {
    message: "Or",
    description: "Separator between upgrade and CSV options",
  },
  "importer.error.useCsvFormat": {
    message: "Use CSV Format",
    description: "Label for CSV alternative option",
  },
  "importer.error.csvFreeAccess": {
    message: "CSV files can be parsed for free without premium access",
    description: "Description of free CSV parsing",
  },
  "importer.error.downloadCsvExample": {
    message: "Download CSV Example",
    description: "Button text to download CSV example file",
  },
  "importer.error.failedToParse": {
    message: "Failed to Parse File",
    description: "Title for parse failure error",
  },
  "importer.error.notUtf8": {
    message: "File isn't UTF-8 text",
    description: "Title when an uploaded CSV is not UTF-8 text",
  },
  "importer.error.notUtf8Description": {
    message:
      "This CSV has characters that aren't valid UTF-8, so importing it would change your payee and description text. Save it again as CSV UTF-8 from your bank or spreadsheet app, then upload that file.",
    description: "How to re-save a CSV that is not UTF-8 text",
  },
  "importer.error.emptyFile": {
    message: "This file is empty",
    description: "Title when an uploaded CSV is empty",
  },
  "importer.error.emptyFileDescription": {
    message:
      "There's nothing in this CSV to import. Export the statement from your bank again and upload the new file.",
    description: "What to do when an uploaded CSV has nothing in it",
  },
  "importer.error.tooManyRows": {
    message: "This file has too many rows",
    description: "Title when a CSV has more rows than one import takes",
  },
  "importer.error.tooManyRowsDescription_one": {
    message:
      "Smart Import reads up to {count} row from one CSV. Split the statement into smaller files, such as one per quarter, and upload each in turn.",
    description:
      "How to import a CSV past the row limit {count}, plural form one",
  },
  "importer.error.tooManyRowsDescription_other": {
    message:
      "Smart Import reads up to {count} rows from one CSV. Split the statement into smaller files, such as one per quarter, and upload each in turn.",
    description:
      "How to import a CSV past the row limit {count}, plural form other",
  },
  "importer.error.tooManyRowsForAi": {
    message:
      "AI can't list all the rows of this file in one import. Split the statement into smaller files, such as one per month, and upload each in turn.",
    description:
      "How to import a PDF, OFX or image statement with more rows than AI parsing can return at once; the title is importer.error.tooManyRows",
  },
  "importer.error.unreadableFile": {
    message: "This file can't be read",
    description:
      "Title when the server refuses the uploaded file itself, such as an image format the AI cannot read",
  },
  "importer.error.unreadableFileDescription": {
    message:
      "Smart Import can't read this file as a statement. Upload a CSV, PDF or OFX export from your bank, or save a photo of the statement as JPEG or PNG and upload that.",
    description:
      "What to upload instead when the server refuses the file itself; trying again would not help",
  },
  "importer.error.serverError": {
    message:
      "A server error occurred while processing your file. Please try again in a few seconds.",
    description: "Description of server error",
  },
  // Preview Table
  "importer.preview.title": {
    message: "Preview Imported Data",
    description: "Title for preview table",
  },
  "importer.preview.description": {
    message: "Review the parsed transactions before configuring accounts",
    description: "Description for preview table",
  },
  "importer.preview.validCount": {
    message: "{count} Valid",
    description: "Badge label for valid transaction count ({count} rows)",
  },
  "importer.preview.validCount_one": {
    message: "{count} Valid",
    description:
      "Badge label for valid transaction count, plural form for count category one",
  },
  "importer.preview.validCount_other": {
    message: "{count} Valid",
    description:
      "Badge label for valid transaction count, plural form for count category other",
  },
  "importer.preview.errorsCount": {
    message: "{count} Errors",
    description: "Badge label for error transaction count ({count} rows)",
  },
  "importer.preview.errorsCount_one": {
    message: "{count} Error",
    description:
      "Badge label for error transaction count, plural form for count category one",
  },
  "importer.preview.errorsCount_other": {
    message: "{count} Errors",
    description:
      "Badge label for error transaction count, plural form for count category other",
  },
  "importer.preview.errorsListedFirst": {
    message: "Rows with errors are listed first.",
    description: "Note above a Preview of several pages",
  },
  "importer.preview.row": {
    message: "Row",
    description: "Table header for row number column",
  },
  "importer.preview.fieldError": {
    message: "{field}: {message}",
    description:
      "Invalid preview row diagnostic: the localized column label, then its validation message",
  },
  "importer.configure.alreadyInLedger": {
    message: "Already in the ledger on {date}",
    description:
      "Shown under an import row that matches an existing transaction on the same day, source account, amount and currency; {date} is the row's date",
  },
  "importer.configure.duplicatesFound_one": {
    message:
      "{count} row matches an entry already in the ledger and was left unselected. Select it to import it anyway.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_other": {
    message:
      "{count} rows match entries already in the ledger and were left unselected. Select them to import them anyway.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.maybeInLedger_one": {
    message: "{count} selected transaction may already be in your ledger",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_other": {
    message: "{count} selected transactions may already be in your ledger",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.notCheckedDescription": {
    message:
      "Your ledger could not be checked. Try again in a moment. If you import anyway, whatever is in your ledger already will count twice.",
    description:
      "What the question beside Import says when the ledger did not answer whether it has the selected rows. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.stillOpenDescription": {
    message:
      "An earlier import got no answer, and its transactions may still be added. Try again in a moment. If you import anyway, whatever is added will count twice.",
    description:
      "What the question beside Import (importer.configure.maybeInLedger) says when an earlier import of some of the selected rows got no answer and the ledger does not show them yet. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.importAnyway": {
    message: "Import anyway",
    description:
      "Button that imports all selected rows, also those that were not checked against the ledger",
  },
  "importer.configure.importAnywayHint": {
    message:
      "If the transactions are right as they are, you can import them anyway.",
    description:
      "Follows common.errors.wouldBreakLedger beside Import, where the ledger refused the transactions for errors they would add. The button importer.configure.importAnyway follows",
  },
  "importer.configure.notChecked": {
    message: "Not checked against your ledger",
    description:
      "Mark on an import row (a transaction) of which the ledger did not say whether it has it, in place of importer.configure.alreadyInLedger",
  },
  "importer.configure.sourceOpensAfterRow": {
    message: "{account} opens on {openedAt}, after row {row} ({date}).",
    description:
      "Shown under Source Account when the ledger opens it after a selected row's date; {openedAt} is its open date, {row} the row number and {date} that row's date",
  },
  "importer.configure.sourceClosedBeforeRow": {
    message: "{account} was closed on {closedAt}, before row {row} ({date}).",
    description:
      "Shown under Source Account when the ledger closed it before a selected row's date; {closedAt} is its close date, {row} the row number and {date} that row's date",
  },
  "importer.preview.date": {
    message: "Date",
    description: "Table header for date column",
  },
  "importer.preview.payee": {
    message: "Payee",
    description: "Table header for payee column",
  },
  "importer.preview.description_column": {
    message: "Description",
    description: "Table header for description column",
  },
  "importer.preview.amount": {
    message: "Amount",
    description: "Table header for amount column",
  },
  "importer.preview.noData": {
    message: "No data to display",
    description: "Empty state message when no transactions",
  },
  "importer.preview.validationErrorsTitle": {
    message: "Validation Errors Found",
    description: "Alert title for validation errors",
  },
  "importer.preview.skippedLines": {
    message: "{count} lines above the header row were skipped.",
    description:
      "Preview notice: the file's header row was below its first line, and this many lines of text above it (an account name, a statement period, Excel's sep= line) were left out of the rows ({count} lines)",
  },
  "importer.preview.skippedLines_one": {
    message: "{count} line above the header row was skipped.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category one",
  },
  "importer.preview.skippedLines_other": {
    message: "{count} lines above the header row were skipped.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category other",
  },
  "importer.preview.recordWidthError": {
    message:
      "This record has a different number of fields from the file’s columns. Delete the row, or correct the file and upload it again.",
    description:
      "Shown on a preview row whose CSV record has more or fewer fields than the file's header (four without one); editing its cells cannot fix it",
  },
  "importer.preview.dateOrder.dayFirst": {
    message:
      "No date in this file has a day over 12, so its dates were read day first: {example} is {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.monthFirst": {
    message:
      "No date in this file has a day over 12, so its dates were read month first: {example} is {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.readDayFirst": {
    message: "Read Dates Day First",
    description: "Button that re-reads the file's dates with the day first",
  },
  "importer.preview.dateOrder.readMonthFirst": {
    message: "Read Dates Month First",
    description: "Button that re-reads the file's dates with the month first",
  },
  "importer.preview.validationErrorsMessage": {
    message:
      "Some rows have validation errors. Please fix them before proceeding, or they will be skipped during import.",
    description: "Alert message explaining validation errors",
  },
  "importer.preview.uploadDifferentFile": {
    message: "Upload Different File",
    description: "Button to go back to upload step",
  },
  "importer.preview.continueToConfig": {
    message: "Continue to Configure",
    description: "Button to proceed to configuration step",
  },
  "importer.preview.dateFormat": {
    message: "YYYY-MM-DD",
    description: "Placeholder for date input format",
  },
  "importer.preview.payeePlaceholder": {
    message: "Payee name",
    description: "Placeholder for payee input",
  },
  "importer.preview.descriptionPlaceholder": {
    message: "Description",
    description: "Placeholder for description input",
  },
  "importer.preview.amountPlaceholder": {
    message: "0.00",
    description: "Placeholder for amount input",
  },
  "importer.preview.clickToEdit": {
    message: "Click to edit",
    description: "Placeholder text for editable cells",
  },
  "importer.preview.multilineHint": {
    message: "Enter saves. Shift+Enter adds a line.",
    description:
      "Hint under a multiline editable cell explaining the commit shortcut",
  },
  "importer.preview.actions": {
    message: "Actions",
    description: "Table header for actions column",
  },
  "importer.preview.deleteRow": {
    message: "Delete row {row}",
    description: "Aria label for delete row button",
  },
  "importer.preview.emptyFileTitle": {
    message: "No Transactions Found",
    description: "Title when file is parsed but contains no data",
  },
  "importer.preview.emptyFileDescription": {
    message:
      "The file was successfully parsed, but no transaction data was found. Please check your file and try again.",
    description: "Description when file is parsed but contains no data",
  },
  "importer.preview.retryUpload": {
    message: "Try Another File",
    description: "Button text to retry file upload",
  },

  // Configure Step
  "importer.configure.title": {
    message: "Configure Import Settings",
    description: "Title for configuration step",
  },
  "importer.configure.description": {
    message:
      "Set the source account and currency for all transactions, then assign target accounts for each row",
    description: "Description for configuration step",
  },
  "importer.configure.sourceAccount": {
    message: "Source Account",
    description: "Label for source account field",
  },
  "importer.configure.sourceAccountPlaceholder": {
    message: "Select source account...",
    description: "Placeholder for source account selector",
  },
  "importer.configure.sourceAccountHint": {
    message: "The bank account these transactions came from",
    description: "Hint text for source account field",
  },
  "importer.configure.purchasesPositive": {
    message: "This file lists purchases as positive amounts",
    description:
      "Label of a switch under Source Account, shown for a credit card or other liability account: the uploaded file writes a purchase as 40.00 instead of -40.00",
  },
  "importer.configure.purchasesPositiveHint": {
    message:
      "Turning this on changes the sign of every amount, so a purchase adds to what you owe.",
    description:
      "Hint under the switch 'This file lists purchases as positive amounts'",
  },
  "importer.configure.looksReversed": {
    message:
      "The signs look reversed. Are purchases positive below, or payments negative? If so, turn this on.",
    description:
      "Question under the switch 'This file lists purchases as positive amounts' when the rows look signed the other way round; 'below' is the table of rows",
  },
  "importer.configure.currency": {
    message: "Currency",
    description: "Label for currency field",
  },
  "importer.configure.currencyHint": {
    message: "Currency for all transactions",
    description: "Hint text for currency field",
  },
  "importer.configure.currencyConflict_one": {
    message:
      "{count} row ({rows}) is written in {symbol} ({currencies}), but this import would post it as {currency}.",
    description:
      "Import refusal: a selected row's amount carries a currency symbol that is not the chosen import currency. {count} is 1, {rows} the row number, {symbol} the symbol from the bank file (€, £…), {currencies} the currencies it can mean, {currency} the selected currency code",
  },
  "importer.configure.currencyConflict_other": {
    message:
      "{count} rows ({rows}) are written in {symbol} ({currencies}), but this import would post them as {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_one": {
    message:
      "{count} row ({rows}) is written in {code}, but this import would post it as {currency}.",
    description:
      "Import refusal: a selected row's amount carries an ISO currency code beside the number, as mBank's -1 234,56 PLN does, and it is not the chosen import currency. {count} is 1, {rows} the row number, {code} the code from the bank file (EUR, PLN…), {currency} the selected currency code",
  },
  "importer.configure.currencyCodeConflict_other": {
    message:
      "{count} rows ({rows}) are written in {code}, but this import would post them as {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.headerCurrencyConflict": {
    message:
      "The {column} column's header says its amounts are in {headerCurrency}, but this import would post them as {currency}.",
    description:
      "Import refusal: the bank file's amount column names its currency in its header, as N26's Amount (EUR) does, and the chosen import currency is another. {column} is the column's name as the file writes it, {headerCurrency} the currency its code names, or the currencies its symbol (€, £…) can mean as a localized or-list, {currency} the selected currency code",
  },
  "importer.configure.currencyConflictRemedy": {
    message:
      "One import posts a single currency. Choose the currency those rows are written in, or deselect them and import them separately. Nothing has been imported.",
    description:
      "How to resolve a currency conflict before importing: no conversion happens, so the user picks the matching currency or splits the file",
  },
  "importer.configure.assignTargetAccounts": {
    message: "Assign Target Accounts",
    description: "Heading for account mapping section",
  },
  "importer.configure.back": {
    message: "Back",
    description: "Button to go back to previous step",
  },
  "importer.configure.importing": {
    message: "Importing...",
    description: "Button text while importing",
  },
  "importer.configure.importButton": {
    message: "Import {count} Transactions",
    description:
      "Button text to import transactions with count (base key for pluralization)",
  },
  "importer.configure.importButton_one": {
    message: "Import {count} Transaction",
    description: "Button text to import single transaction with count",
  },
  "importer.configure.importButton_other": {
    message: "Import {count} Transactions",
    description: "Button text to import multiple transactions with count",
  },
  "importer.configure.partiallyImported_one": {
    message:
      "The first {count} transaction was imported and is now unselected. The rest were not imported: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form one",
  },
  "importer.configure.partiallyImported_other": {
    message:
      "The first {count} transactions were imported and are now unselected. The rest were not imported: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form other",
  },
  "importer.configure.partiallyUnconfirmed_one": {
    message:
      "The first {count} transaction was imported and is now unselected. The rest are not confirmed: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form one",
  },
  "importer.configure.partiallyUnconfirmed_other": {
    message:
      "The first {count} transactions were imported and are now unselected. The rest are not confirmed: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form other",
  },
  "importer.configure.unconfirmedTitle": {
    message: "Import not confirmed",
    description:
      "Title of the message beside Import when no answer came back, so that the transactions may or may not be in the ledger",
  },
  "importer.configure.importUnconfirmed": {
    message:
      "The transactions may have been added anyway, so check the Journal before importing them again.",
    description:
      "Follows the reason an import failed when no answer came back from the ledger, so that the transactions may have been added. Shown beside Import, also alone",
  },
  "importer.configure.landedAfterAll": {
    message:
      "The import got no answer, but the marked rows are in your ledger.",
    description:
      "Takes the place of importer.configure.unconfirmedTitle and its text once the ledger shows the transactions of that import. The marks on the rows are importer.configure.alreadyInLedger, and the rows are no longer selected: avoid a word that also means selected",
  },
  "importer.configure.sourceAccountRequired": {
    message: "Source account is required",
    description: "Validation error for missing source account",
  },
  "importer.configure.currencyRequired": {
    message: "Currency is required",
    description: "Validation error for missing currency",
  },
  "importer.configure.atLeastOneTransaction": {
    message: "At least one transaction is required",
    description: "Validation error when no transactions",
  },
  "importer.configure.allSelectedNeedAccount": {
    message: "All selected transactions must have a target account",
    description: "Validation error for selected transactions without account",
  },
  "importer.configure.atLeastOneSelected": {
    message: "At least one transaction must be selected",
    description: "Validation error when no transactions selected",
  },

  // Account Mapping Table
  "importer.accountMapping.searchPlaceholder": {
    message: "Search by description...",
    description: "Placeholder for search input",
  },
  "importer.accountMapping.filterByAmount": {
    message: "Filter by amount",
    description: "Placeholder for amount filter",
  },
  "importer.accountMapping.allAmounts": {
    message: "All amounts",
    description: "Filter option for all amounts",
  },
  "importer.accountMapping.positiveOnly": {
    message: "Zero or positive",
    description:
      "Filter option for amounts of zero or more: zero amounts are included, negative ones are not",
  },
  "importer.accountMapping.negativeOnly": {
    message: "Negative only",
    description: "Filter option for negative amounts",
  },
  "importer.accountMapping.selectAll": {
    message: "Select all visible rows",
    description: "Aria label for select all checkbox",
  },
  "importer.accountMapping.targetAccount": {
    message: "Target Account",
    description: "Table header for target account column",
  },
  "importer.accountMapping.categorizing": {
    message: "Categorizing...",
    description: "Button text while AI is categorizing",
  },
  "importer.accountMapping.aiFill": {
    message: "AI Fill",
    description: "Button text for AI categorization",
  },
  "importer.accountMapping.noMatch": {
    message: "No transactions match your filters",
    description: "Empty state when filters return no results",
  },
  "importer.accountMapping.noConfigure": {
    message: "No transactions to configure",
    description: "Empty state when no transactions available",
  },
  "importer.accountMapping.selectTransaction": {
    message: "Select transaction",
    description:
      "Aria label for transaction checkbox (number will be appended)",
  },
  "importer.accountMapping.selectAccountPlaceholder": {
    message: "Select account...",
    description: "Placeholder for account selector",
  },
  "importer.accountMapping.requiredForSelected": {
    message: "Required for selected rows",
    description: "Validation error for missing target account",
  },
  "importer.accountMapping.missingAccountAlert": {
    message:
      "{count} transactions are missing target accounts. Please assign target accounts to all selected rows before importing.",
    description:
      "Alert message for transactions missing target accounts (base key for pluralization)",
  },
  "importer.accountMapping.missingAccountAlert_one": {
    message:
      "{count} transaction is missing a target account. Please assign target accounts to all selected rows before importing.",
    description: "Alert message for single transaction missing target account",
  },
  "importer.accountMapping.missingAccountAlert_other": {
    message:
      "{count} transactions are missing target accounts. Please assign target accounts to all selected rows before importing.",
    description:
      "Alert message for multiple transactions missing target accounts",
  },
  "importer.accountMapping.unavailableAccountAlert_one": {
    message:
      "{count} row uses an account the ledger can't post to on its date. Change the account or deselect the row before importing.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_other": {
    message:
      "{count} rows use accounts the ledger can't post to on their dates. Change the accounts or deselect the rows before importing.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.aiSuccess": {
    message: "AI categorization complete!",
    description: "Toast title for successful AI categorization",
  },
  "importer.accountMapping.aiSuccessDescription": {
    message: "Successfully categorized {count} transactions",
    description:
      "Toast description for AI categorization (base key for pluralization)",
  },
  "importer.accountMapping.aiSuccessDescription_one": {
    message: "Successfully categorized {count} transaction",
    description: "Toast description for single transaction categorization",
  },
  "importer.accountMapping.aiSuccessDescription_other": {
    message: "Successfully categorized {count} transactions",
    description: "Toast description for multiple transactions categorization",
  },
  "importer.accountMapping.aiNoneApplied": {
    message: "No suggestion was confident enough to fill a target account.",
    description:
      "Toast description when AI Fill completed but no suggestion was confident enough to fill a target",
  },
  "importer.accountMapping.aiFailed": {
    message: "AI categorization failed",
    description: "Toast title for failed AI categorization",
  },

  // Importing Step
  "importer.importing.title": {
    message: "Importing transactions...",
    description: "Title shown during import process",
  },
  "importer.importing.description": {
    message: "Please wait while we add your transactions to the ledger",
    description: "Description shown during import process",
  },

  // Finish Step
  "importer.finish.successTitle": {
    message: "Import Successful!",
    description: "Title for successful import",
  },
  "importer.finish.successMessage": {
    message: "Successfully imported {count} transactions",
    description:
      "Success message for transactions with count (base key for pluralization)",
  },
  "importer.finish.successMessage_one": {
    message: "Successfully imported {count} transaction",
    description: "Success message for single transaction with count",
  },
  "importer.finish.successMessage_other": {
    message: "Successfully imported {count} transactions",
    description: "Success message for multiple transactions with count",
  },
  "importer.finish.viewJournal": {
    message: "View Journal",
    description: "Button to view journal after import",
  },
  "importer.finish.importMore": {
    message: "Import More",
    description: "Button to import more transactions",
  },
  "importer.finish.failedTitle": {
    message: "Import Failed",
    description: "Title for failed import",
  },
  "importer.finish.failedMessage": {
    message: "An error occurred while importing transactions",
    description: "Default error message for failed import",
  },
  "importer.preview.editCellLabel": {
    message: "Edit {field}, row {row}. Current value: {value}",
    description: "Accessible label for an editable import cell",
  },
  "importer.preview.editFieldLabel": {
    message: "{field}, row {row}",
    description: "Accessible label for the open editor of an import cell",
  },
  "importer.validation.dateRequired": {
    message: "Date is required",
    description: "Validation error for a missing import date",
  },
  "importer.validation.invalidDateFormat": {
    message: "Invalid date format. Expected YYYY-MM-DD",
    description: "Validation error for an invalid import date",
  },
  "importer.validation.dateMixedOrder": {
    message:
      "This column has day-first dates ({dayFirst}) and month-first dates ({monthFirst}). Enter this date as YYYY-MM-DD, or use one order in the file and upload it again.",
    description:
      "Validation error when a date column proves both day-first and month-first order; {dayFirst} and {monthFirst} are dates from the file proving each",
  },
  "importer.validation.invalidDateValue": {
    message: "Not a real calendar date. Check the month and day",
    description:
      "Validation error when a date is written YYYY-MM-DD but is not a calendar day, such as 2026-02-30",
  },
  "importer.validation.payeeRequired": {
    message: "Payee is required",
    description: "Validation error for a missing import payee",
  },
  "importer.validation.descriptionRequired": {
    message: "Description is required",
    description: "Validation error for a missing import description",
  },
  "importer.validation.amountRequired": {
    message: "Amount is required",
    description: "Validation error for a missing import amount",
  },
  "importer.validation.amountInvalid": {
    message: "Amount must be a valid number",
    description: "Validation error for an invalid import amount",
  },
  "importer.validation.amountMixedDecimals": {
    message:
      "This column mixes point decimals (1,234.56) and comma decimals (1.234,56). Use one convention per column.",
    description:
      "Validation error when an import amount column mixes point and comma decimal marks",
  },
  "importer.validation.amountUnsupportedPrecision": {
    message:
      "This amount cannot be imported exactly — shorten it so every digit is kept",
    description:
      "Validation error when Number conversion would change the exact decimal value",
  },
};

export default enImporter;
