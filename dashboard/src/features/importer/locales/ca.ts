export interface TranslationEntry {
  message: string;
  description: string;
}

const caImporter: Record<string, TranslationEntry> = {
  "importer.access.signedOut": {
    message:
      "Inicieu la sessió per importar transaccions a aquest llibre comptable.",
    description: "Explanation when a signed-out visitor opens the importer",
  },
  "importer.access.title": {
    message: "Importació no disponible",
    description: "Title when the importer cannot be used",
  },
  "importer.access.readOnly": {
    message:
      "Aquest llibre és de només lectura per a vós. Importar transaccions requereix accés d’escriptura. Podeu continuar explorant el diari, els fitxers i les consultes.",
    description: "Explanation when the user cannot write to the ledger",
  },
  "importer.access.unresolved": {
    message:
      "No s’ha pogut confirmar l’accés d’escriptura. La importació no està disponible fins que es resolguin els vostres permisos del llibre.",
    description: "Explanation when ledger write permissions are unavailable",
  },
  // Premium Banner

  // File Upload
  "importer.upload.fileSizeError": {
    message:
      "Aquest fitxer supera el límit de 10 MB. Proveu amb un fitxer més petit.",
    description: "Error message when file size exceeds limit",
  },
  "importer.upload.unsupportedFormatError": {
    message:
      "Aquest tipus de fitxer no és compatible. Utilitzeu un fitxer CSV, PDF, OFX o imatge (JPEG, PNG, GIF, WebP).",
    description: "Error message for unsupported file format",
  },
  "importer.upload.unsupportedImageError": {
    message:
      "Les imatges {format} no es poden llegir. Deseu o exporteu la imatge com a JPEG o PNG i pengeu aquest fitxer.",
    description:
      "Refusal of an image the AI parser cannot read, such as an iPhone photo; {format} is its format such as HEIC, TIFF or SVG",
  },
  "importer.upload.spreadsheetFormatError": {
    message:
      "Els fitxers de full de càlcul ({extension}) encara no són compatibles. Al full de càlcul, deseu o exporteu el full com a CSV UTF-8 i pengeu aquest fitxer.",
    description:
      "Refusal of a spreadsheet upload, with how to save it as CSV; {extension} is the file's extension such as .xlsx",
  },
  "importer.upload.parsingFile": {
    message: "Llegint el vostre fitxer\u2026",
    description: "Loading message while parsing file",
  },
  "importer.upload.chooseDifferentFile": {
    message: "Tria un altre fitxer",
    description: "Button to select a different file",
  },
  "importer.upload.dragAndDrop": {
    message: "Deixeu anar el fitxer aquí",
    description: "Instructions for drag and drop upload",
  },
  "importer.upload.supportedFormats": {
    message: "Compatible amb CSV, PDF, OFX i imatges fins a 10 MB",
    description: "Supported file formats hint",
  },
  "importer.upload.csvRowLimit_one": {
    message: "Els fitxers CSV poden tenir fins a {count} fila",
    description:
      "Upload hint: the most rows one CSV import takes, plural form one",
  },
  "importer.upload.csvRowLimit_many": {
    message: "Els fitxers CSV poden tenir fins a {count} files",
    description:
      "Upload hint: the most rows one CSV import takes, plural form many",
  },
  "importer.upload.csvRowLimit_other": {
    message: "Els fitxers CSV poden tenir fins a {count} files",
    description:
      "Upload hint: the most rows one CSV import takes, plural form other",
  },
  "importer.upload.chooseFile": {
    message: "Explorar fitxers",
    description: "Button to open file picker",
  },
  "importer.upload.csvFormatExample": {
    message: "Referència de format CSV",
    description: "Label for CSV format example section",
  },
  "importer.upload.csvFormatHint": {
    message:
      "Utilitzeu columnes per a Data, Descripció i Import, i Beneficiari si el vostre fitxer en té; les altres columnes, com ara Saldo, s'ignoren. Les línies per sobre de la fila de capçalera, com ara el nom del compte o el període de l'extracte, s'ometen. La columna de data també es pot dir Transaction Date, Posting Date, Post Date o Booking Date. Les dates es poden escriure 2026-08-25, 08/25/2026, 25/08/2026, 25.08.2026 o 25 Aug 2026, i si va primer el dia o el mes es dedueix del fitxer. Els valors negatius representen despeses. Els imports s'han d'importar exactament: els valors que perdrien dígits es marquen perquè els pugueu escurçar abans de continuar.",
    description: "Instructions for CSV file format",
  },
  "importer.upload.aiProcessingHint": {
    message:
      "Els PDF, fitxers OFX i imatges s'analitzen automàticament amb IA — sense formatació manual.",
    description: "Hint about AI processing for non-CSV files",
  },

  // Parsing Progress
  "importer.parsing.detectingFormat": {
    message: "Detectant format del fitxer...",
    description: "Message while detecting file format",
  },
  "importer.parsing.clientParsing": {
    message: "Analitzant CSV al vostre dispositiu...",
    description: "Message during client-side CSV parsing",
  },
  "importer.parsing.serverParsing": {
    message: "Processant amb IA (això pot trigar 5-15 segons)...",
    description: "Message during server-side AI parsing",
  },
  "importer.parsing.processing": {
    message: "Processant...",
    description: "Generic processing message",
  },
  "importer.parsing.serverParsingDescription": {
    message:
      "Utilitzant IA per extreure dades de transaccions del vostre fitxer",
    description: "Description of AI parsing process",
  },
  "importer.parsing.clientParsingDescription": {
    message: "Processament local ràpid per a format CSV estàndard",
    description: "Description of local CSV parsing",
  },

  // Parse Errors
  "importer.error.uploadDifferentFile": {
    message: "Pujar un altre fitxer",
    description: "Button to upload a different file after error",
  },
  "importer.aiOffer.title": {
    message: "No hem pogut llegir les columnes d'aquest CSV",
    description:
      "Title when a CSV's columns could not be read by the free client parser",
  },
  "importer.aiOffer.description": {
    message:
      "La importació intel·ligent llegeix gratuïtament fitxers CSV amb columnes Data, Descripció i Import, i Beneficiari si n'hi ha. Aquest fitxer es pot llegir amb IA, cosa que fa servir els vostres tokens d'IA.",
    description:
      "Explains the free CSV format and that AI parsing spends AI tokens",
  },
  "importer.aiOffer.reason.malformed": {
    message:
      "El registre {record} no és un CSV vàlid: hi ha unes cometes sense tancar o text després d'unes cometes de tancament.",
    description:
      "Why the free reading refused a CSV: a record breaks CSV quoting; {record} is the record's number in the file",
  },
  "importer.aiOffer.reason.columns": {
    message:
      "La fila de capçalera no anomena exactament una vegada cadascuna de les columnes Data, Descripció i Import, o anomena més d'una columna Beneficiari.",
    description:
      "Why the free reading refused a CSV: its header lacks a date, description or amount column, names one twice, or names more than one payee column",
  },
  "importer.aiOffer.reason.columnsOnLine": {
    message:
      "La fila de capçalera de la línia {line} no anomena exactament una vegada cadascuna de les columnes Data, Descripció i Import, o anomena més d'una columna Beneficiari.",
    description:
      "Why the free reading refused a CSV: its header row, found below lines it skipped, lacks a date, description or amount column, names one twice, or names more than one payee column; {line} is the header's line number in the file",
  },
  "importer.aiOffer.reason.unknownHeader": {
    message:
      "La línia {line} sembla una fila de capçalera, però la importació intel·ligent no coneix aquests noms de columna: {columns}.",
    description:
      "Why the free reading refused a CSV: the line above its transactions names columns, but in words Smart Import does not read; {line} is that line's number in the file and {columns} its cells as a list",
  },
  "importer.aiOffer.reason.currencyColumn": {
    message:
      "La columna {column} dona a cada fila la seva pròpia moneda, però la importació gratuïta registra totes les files en l'única moneda que trieu.",
    description:
      "Why the free reading refused a CSV: it has a currency column; {column} is the column's name as the file writes it",
  },
  "importer.aiOffer.reason.directionColumn": {
    message:
      "La columna {column} indica si cada fila és un dèbit o un crèdit, però la importació gratuïta ho pren del signe de cada import.",
    description:
      "Why the free reading refused a CSV: a column of DEBIT/CREDIT words beside unsigned amounts; {column} is the column's name",
  },
  "importer.aiOffer.reason.unnamedDirectionColumn": {
    message:
      "La columna {position}, que no té nom, indica si cada fila és un dèbit o un crèdit, però la importació gratuïta ho pren del signe de cada import.",
    description:
      "Why the free reading refused a CSV: a column with a blank header holding debit/credit words (such as S/H) beside unsigned amounts; {position} is the column's place in the header, counting from 1",
  },
  "importer.aiOffer.reason.amountColumn": {
    message:
      "La columna {column} conté un altre import, però la importació gratuïta pren l'import de cada fila només de la columna Import.",
    description:
      "Why the free reading refused a CSV: a second amount column such as Debit, Credit or Withdrawals; {column} is the column's name",
  },
  "importer.aiOffer.parseWithAi": {
    message: "Analitza amb IA (fa servir tokens d'IA)",
    description:
      "Button that parses the unreadable CSV with AI, spending AI tokens",
  },
  "importer.error.aiQuotaReached": {
    message: "Heu esgotat els tokens d'IA d'aquest mes",
    description:
      "Title when AI parsing of a CSV is refused because the month's AI tokens are used up",
  },
  "importer.error.aiQuotaReachedCsv": {
    message:
      "L'anàlisi amb IA tornarà a estar disponible el mes vinent o amb Premium. Un CSV amb columnes Data, Beneficiari, Descripció i Import encara s'importa gratuïtament.",
    description:
      "Explains when AI parsing returns and that a well-formed CSV still imports for free",
  },
  "importer.error.premiumRequired": {
    message: "Es requereix funció premium",
    description: "Title for premium required error",
  },
  "importer.error.premiumRequiredDescription": {
    message: "El tipus de fitxer actual requereix anàlisi amb IA",
    description: "Description of why premium is required",
  },
  "importer.error.upgradeToPlan": {
    message: "Actualitzar a {plan}",
    description:
      "Heading over the paywall's upgrade button; {plan} is the plan the button recommends (the next tier up).",
  },
  "importer.error.upgradePlan": {
    message: "Actualitzar el pla",
    description:
      "Heading over the paywall's upgrade button when no higher self-serve plan exists.",
  },
  "importer.error.upgradeDescription": {
    message: "Analitzeu fitxers PDF, OFX i imatges automàticament amb IA",
    description: "Description of premium parsing features",
  },
  "importer.error.upgradeNow": {
    message: "Actualitzar ara",
    description: "Button text to start upgrade process",
  },
  "importer.error.or": {
    message: "O",
    description: "Separator between upgrade and CSV options",
  },
  "importer.error.useCsvFormat": {
    message: "Utilitzar format CSV",
    description: "Label for CSV alternative option",
  },
  "importer.error.csvFreeAccess": {
    message:
      "Els fitxers CSV es poden analitzar gratuïtament sense accés premium",
    description: "Description of free CSV parsing",
  },
  "importer.error.downloadCsvExample": {
    message: "Descarregar exemple CSV",
    description: "Button text to download CSV example file",
  },
  "importer.error.failedToParse": {
    message: "No s'ha pogut analitzar el fitxer",
    description: "Title for parse failure error",
  },
  "importer.error.notUtf8": {
    message: "El fitxer no és text UTF-8",
    description: "Title when an uploaded CSV is not UTF-8 text",
  },
  "importer.error.notUtf8Description": {
    message:
      "Aquest CSV conté caràcters que no són UTF-8 vàlid, de manera que importar-lo canviaria el text dels beneficiaris i les descripcions. Torneu-lo a desar com a CSV UTF-8 des del banc o del full de càlcul i pengeu aquest fitxer.",
    description: "How to re-save a CSV that is not UTF-8 text",
  },
  "importer.error.emptyFile": {
    message: "Aquest fitxer és buit",
    description: "Title when an uploaded CSV is empty",
  },
  "importer.error.emptyFileDescription": {
    message:
      "Aquest CSV no conté res per importar. Torneu a exportar l'extracte des del banc i pengeu el fitxer nou.",
    description: "What to do when an uploaded CSV has nothing in it",
  },
  "importer.error.tooManyRows": {
    message: "Aquest fitxer té massa files",
    description: "Title when a CSV has more rows than one import takes",
  },
  "importer.error.tooManyRowsDescription_one": {
    message:
      "La importació intel·ligent llegeix fins a {count} fila d’un sol CSV. Dividiu l’extracte en fitxers més petits, per exemple un per trimestre, i pengeu-los un darrere l’altre.",
    description:
      "How to import a CSV past the row limit {count}, plural form one",
  },
  "importer.error.tooManyRowsDescription_many": {
    message:
      "La importació intel·ligent llegeix fins a {count} files d’un sol CSV. Dividiu l’extracte en fitxers més petits, per exemple un per trimestre, i pengeu-los un darrere l’altre.",
    description:
      "How to import a CSV past the row limit {count}, plural form many",
  },
  "importer.error.tooManyRowsDescription_other": {
    message:
      "La importació intel·ligent llegeix fins a {count} files d’un sol CSV. Dividiu l’extracte en fitxers més petits, per exemple un per trimestre, i pengeu-los un darrere l’altre.",
    description:
      "How to import a CSV past the row limit {count}, plural form other",
  },
  "importer.error.tooManyRowsForAi": {
    message:
      "La IA no pot llistar totes les files d’aquest fitxer en una sola importació. Dividiu l’extracte en fitxers més petits, per exemple un per mes, i pengeu-los un darrere l’altre.",
    description:
      "How to import a PDF, OFX or image statement with more rows than AI parsing can return at once; the title is importer.error.tooManyRows",
  },
  "importer.error.unreadableFile": {
    message: "No es pot llegir aquest fitxer",
    description:
      "Title when the server refuses the uploaded file itself, such as an image format the AI cannot read",
  },
  "importer.error.unreadableFileDescription": {
    message:
      "La importació intel·ligent no pot llegir aquest fitxer com un extracte. Pengeu una exportació CSV, PDF o OFX del vostre banc, o deseu una foto de l'extracte com a JPEG o PNG i pengeu-la.",
    description:
      "What to upload instead when the server refuses the file itself; trying again would not help",
  },
  "importer.error.serverError": {
    message:
      "S'ha produït un error del servidor en processar el vostre fitxer. Torneu-ho a provar en uns segons.",
    description: "Description of server error",
  },
  // Preview Table
  "importer.preview.title": {
    message: "Vista prèvia de les dades importades",
    description: "Title for preview table",
  },
  "importer.preview.description": {
    message:
      "Reviseu les transaccions analitzades abans de configurar els comptes",
    description: "Description for preview table",
  },
  "importer.preview.validCount": {
    message: "{count} vàlides",
    description: "Badge label for valid transaction count ({count} rows)",
  },
  "importer.preview.validCount_one": {
    message: "{count} vàlida",
    description:
      "Badge label for valid transaction count, plural form for count category one",
  },
  "importer.preview.validCount_many": {
    message: "{count} vàlides",
    description:
      "Badge label for valid transaction count, plural form for count category many",
  },
  "importer.preview.validCount_other": {
    message: "{count} vàlides",
    description:
      "Badge label for valid transaction count, plural form for count category other",
  },
  "importer.preview.errorsCount": {
    message: "{count} errors",
    description: "Badge label for error transaction count ({count} rows)",
  },
  "importer.preview.errorsCount_one": {
    message: "{count} error",
    description:
      "Badge label for error transaction count, plural form for count category one",
  },
  "importer.preview.errorsCount_many": {
    message: "{count} errors",
    description:
      "Badge label for error transaction count, plural form for count category many",
  },
  "importer.preview.errorsCount_other": {
    message: "{count} errors",
    description:
      "Badge label for error transaction count, plural form for count category other",
  },
  "importer.preview.errorsListedFirst": {
    message: "Les files amb errors es mostren primer.",
    description: "Note above a Preview of several pages",
  },
  "importer.preview.row": {
    message: "Fila",
    description: "Table header for row number column",
  },
  "importer.preview.fieldError": {
    message: "{field}: {message}",
    description:
      "Invalid preview row diagnostic: the localized column label, then its validation message",
  },
  "importer.configure.alreadyInLedger": {
    message: "Ja és al llibre el {date}",
    description:
      "Shown under an import row that matches an existing transaction on the same day, source account, amount and currency; {date} is the row's date",
  },
  "importer.configure.duplicatesFound_one": {
    message:
      "{count} fila coincideix amb un apunt que ja és al llibre i s’ha deixat sense seleccionar. Seleccioneu-la per importar-la igualment.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_many": {
    message:
      "{count} files coincideixen amb apunts que ja són al llibre i s’han deixat sense seleccionar. Seleccioneu-les per importar-les igualment.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_other": {
    message:
      "{count} files coincideixen amb apunts que ja són al llibre i s’han deixat sense seleccionar. Seleccioneu-les per importar-les igualment.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.maybeInLedger_one": {
    message:
      "Potser {count} transacció seleccionada ja és al vostre llibre major",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_many": {
    message:
      "Potser {count} transaccions seleccionades ja són al vostre llibre major",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_other": {
    message:
      "Potser {count} transaccions seleccionades ja són al vostre llibre major",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.notCheckedDescription": {
    message:
      "No s'ha pogut comprovar el vostre llibre major. Torneu-ho a provar d'aquí a un moment. Si importeu igualment, el que ja sigui al vostre llibre major es comptarà dues vegades.",
    description:
      "What the question beside Import says when the ledger did not answer whether it has the selected rows. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.stillOpenDescription": {
    message:
      "Una importació anterior no ha rebut resposta i les seves transaccions encara es poden afegir. Torneu-ho a provar d'aquí a un moment. Si importeu igualment, el que s'afegeixi es comptarà dues vegades.",
    description:
      "What the question beside Import (importer.configure.maybeInLedger) says when an earlier import of some of the selected rows got no answer and the ledger does not show them yet. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.importAnyway": {
    message: "Importa igualment",
    description:
      "Button that imports all selected rows, also those that were not checked against the ledger",
  },
  "importer.configure.importAnywayHint": {
    message:
      "Si les transaccions són correctes tal com són, les podeu importar igualment.",
    description:
      "Follows common.errors.wouldBreakLedger beside Import, where the ledger refused the transactions for errors they would add. The button importer.configure.importAnyway follows",
  },
  "importer.configure.notChecked": {
    message: "Sense comprovar al vostre llibre major",
    description:
      "Mark on an import row (a transaction) of which the ledger did not say whether it has it, in place of importer.configure.alreadyInLedger",
  },
  "importer.configure.sourceOpensAfterRow": {
    message:
      "{account} s’obre el {openedAt}, després de la fila {row} ({date}).",
    description:
      "Shown under Source Account when the ledger opens it after a selected row's date; {openedAt} is its open date, {row} the row number and {date} that row's date",
  },
  "importer.configure.sourceClosedBeforeRow": {
    message:
      "{account} es va tancar el {closedAt}, abans de la fila {row} ({date}).",
    description:
      "Shown under Source Account when the ledger closed it before a selected row's date; {closedAt} is its close date, {row} the row number and {date} that row's date",
  },
  "importer.preview.date": {
    message: "Data",
    description: "Table header for date column",
  },
  "importer.preview.payee": {
    message: "Beneficiari",
    description: "Table header for payee column",
  },
  "importer.preview.description_column": {
    message: "Descripció",
    description: "Table header for description column",
  },
  "importer.preview.amount": {
    message: "Import",
    description: "Table header for amount column",
  },
  "importer.preview.noData": {
    message: "No hi ha dades per mostrar",
    description: "Empty state message when no transactions",
  },
  "importer.preview.validationErrorsTitle": {
    message: "S'han trobat errors de validació",
    description: "Alert title for validation errors",
  },
  "importer.preview.skippedLines": {
    message: "S'han omès {count} línies per sobre de la fila de capçalera.",
    description:
      "Preview notice: the file's header row was below its first line, and this many lines of text above it (an account name, a statement period, Excel's sep= line) were left out of the rows ({count} lines)",
  },
  "importer.preview.skippedLines_one": {
    message: "S'ha omès {count} línia per sobre de la fila de capçalera.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category one",
  },
  "importer.preview.skippedLines_many": {
    message: "S'han omès {count} línies per sobre de la fila de capçalera.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category many",
  },
  "importer.preview.skippedLines_other": {
    message: "S'han omès {count} línies per sobre de la fila de capçalera.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category other",
  },
  "importer.preview.recordWidthError": {
    message:
      "Aquest registre té un nombre de camps diferent del de les columnes del fitxer. Suprimiu la fila o corregiu el fitxer i torneu-lo a pujar.",
    description:
      "Shown on a preview row whose CSV record has more or fewer fields than the file's header (four without one); editing its cells cannot fix it",
  },
  "importer.preview.dateOrder.dayFirst": {
    message:
      "Cap data d'aquest fitxer no té un dia superior a 12, així que les dates s'han llegit amb el dia primer: {example} és el {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.monthFirst": {
    message:
      "Cap data d'aquest fitxer no té un dia superior a 12, així que les dates s'han llegit amb el mes primer: {example} és el {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.readDayFirst": {
    message: "Llegeix amb el dia primer",
    description: "Button that re-reads the file's dates with the day first",
  },
  "importer.preview.dateOrder.readMonthFirst": {
    message: "Llegeix amb el mes primer",
    description: "Button that re-reads the file's dates with the month first",
  },
  "importer.preview.validationErrorsMessage": {
    message:
      "Algunes files tenen errors de validació. Corregiu-los abans de continuar o s'ometran durant la importació.",
    description: "Alert message explaining validation errors",
  },
  "importer.preview.uploadDifferentFile": {
    message: "Pujar un altre fitxer",
    description: "Button to go back to upload step",
  },
  "importer.preview.continueToConfig": {
    message: "Continuar a configurar",
    description: "Button to proceed to configuration step",
  },
  "importer.preview.dateFormat": {
    message: "AAAA-MM-DD",
    description: "Placeholder for date input format",
  },
  "importer.preview.payeePlaceholder": {
    message: "Nom del beneficiari",
    description: "Placeholder for payee input",
  },
  "importer.preview.descriptionPlaceholder": {
    message: "Descripció",
    description: "Placeholder for description input",
  },
  "importer.preview.amountPlaceholder": {
    message: "0.00",
    description: "Placeholder for amount input",
  },
  "importer.preview.clickToEdit": {
    message: "Feu clic per editar",
    description: "Placeholder text for editable cells",
  },
  "importer.preview.multilineHint": {
    message: "Enter desa. Shift+Enter afegeix una línia.",
    description:
      "Hint under a multiline editable cell explaining the commit shortcut",
  },
  "importer.preview.actions": {
    message: "Accions",
    description: "Table header for actions column",
  },
  "importer.preview.deleteRow": {
    message: "Elimina la fila {row}",
    description: "Aria label for delete row button",
  },
  "importer.preview.emptyFileTitle": {
    message: "No s'han trobat transaccions",
    description: "Title when file is parsed but contains no data",
  },
  "importer.preview.emptyFileDescription": {
    message:
      "El fitxer s'ha analitzat correctament, però no s'han trobat dades de transaccions. Si us plau, reviseu el vostre fitxer i torneu-ho a intentar.",
    description: "Description when file is parsed but contains no data",
  },
  "importer.preview.retryUpload": {
    message: "Proveu un altre fitxer",
    description: "Button text to retry file upload",
  },

  // Configure Step
  "importer.configure.title": {
    message: "Configurar els paràmetres d'importació",
    description: "Title for configuration step",
  },
  "importer.configure.description": {
    message:
      "Establiu el compte d'origen i la moneda per a totes les transaccions, després assigneu comptes de destí per a cada fila",
    description: "Description for configuration step",
  },
  "importer.configure.sourceAccount": {
    message: "Compte d'origen",
    description: "Label for source account field",
  },
  "importer.configure.sourceAccountPlaceholder": {
    message: "Seleccioneu el compte d'origen...",
    description: "Placeholder for source account selector",
  },
  "importer.configure.sourceAccountHint": {
    message: "El compte bancari del qual provenen aquestes transaccions",
    description: "Hint text for source account field",
  },
  "importer.configure.purchasesPositive": {
    message: "Aquest fitxer mostra les compres com a imports positius",
    description:
      "Label of a switch under Source Account, shown for a credit card or other liability account: the uploaded file writes a purchase as 40.00 instead of -40.00",
  },
  "importer.configure.purchasesPositiveHint": {
    message:
      "En activar aquesta opció canvia el signe de cada import, de manera que una compra augmenta el que deveu.",
    description:
      "Hint under the switch 'This file lists purchases as positive amounts'",
  },
  "importer.configure.looksReversed": {
    message:
      "Els signes semblen invertits. Veieu a sota compres positives o pagaments negatius? Si és així, activeu aquesta opció.",
    description:
      "Question under the switch 'This file lists purchases as positive amounts' when the rows look signed the other way round; 'below' is the table of rows",
  },
  "importer.configure.currency": {
    message: "Moneda",
    description: "Label for currency field",
  },
  "importer.configure.currencyHint": {
    message: "Moneda per a totes les transaccions",
    description: "Hint text for currency field",
  },
  "importer.configure.currencyConflict_one": {
    message:
      "{count} fila ({rows}) és en {symbol} ({currencies}), però aquesta importació la registraria en {currency}.",
    description:
      "Import refusal: a selected row's amount carries a currency symbol that is not the chosen import currency. {count} is 1, {rows} the row number, {symbol} the symbol from the bank file (€, £…), {currencies} the currencies it can mean, {currency} the selected currency code",
  },
  "importer.configure.currencyConflict_many": {
    message:
      "{count} files ({rows}) són en {symbol} ({currencies}), però aquesta importació les registraria en {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyConflict_other": {
    message:
      "{count} files ({rows}) són en {symbol} ({currencies}), però aquesta importació les registraria en {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_one": {
    message:
      "{count} fila ({rows}) és en {code}, però aquesta importació la registraria en {currency}.",
    description:
      "Import refusal: a selected row's amount carries an ISO currency code beside the number, as mBank's -1 234,56 PLN does, and it is not the chosen import currency. {count} is 1, {rows} the row number, {code} the code from the bank file (EUR, PLN…), {currency} the selected currency code",
  },
  "importer.configure.currencyCodeConflict_many": {
    message:
      "{count} files ({rows}) són en {code}, però aquesta importació les registraria en {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_other": {
    message:
      "{count} files ({rows}) són en {code}, però aquesta importació les registraria en {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.headerCurrencyConflict": {
    message:
      "La capçalera de la columna {column} indica que els seus imports són en {headerCurrency}, però aquesta importació els registraria en {currency}.",
    description:
      "Import refusal: the bank file's amount column names its currency in its header, as N26's Amount (EUR) does, and the chosen import currency is another. {column} is the column's name as the file writes it, {headerCurrency} the currency its code names, or the currencies its symbol (€, £…) can mean as a localized or-list, {currency} the selected currency code",
  },
  "importer.configure.currencyConflictRemedy": {
    message:
      "Una importació registra una sola moneda. Trieu la moneda d’aquestes files, o desmarqueu-les i importeu-les per separat. No s’ha importat res.",
    description:
      "How to resolve a currency conflict before importing: no conversion happens, so the user picks the matching currency or splits the file",
  },
  "importer.configure.assignTargetAccounts": {
    message: "Assignar comptes de destí",
    description: "Heading for account mapping section",
  },
  "importer.configure.back": {
    message: "Enrere",
    description: "Button to go back to previous step",
  },
  "importer.configure.importing": {
    message: "Important...",
    description: "Button text while importing",
  },
  "importer.configure.importButton": {
    message: "Importar {count} transaccions",
    description:
      "Button text to import transactions with count (base key for pluralization)",
  },
  "importer.configure.importButton_one": {
    message: "Importar {count} transacció",
    description: "Button text to import single transaction with count",
  },
  "importer.configure.importButton_other": {
    message: "Importar {count} transaccions",
    description: "Button text to import multiple transactions with count",
  },
  "importer.configure.importButton_many": {
    message: "Importar {count} transaccions",
    description: "Button text to import multiple transactions with count",
  },
  "importer.configure.partiallyImported_one": {
    message:
      "S’ha importat {count} transacció, la primera, i ja no està seleccionada. La resta no s’ha importat: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form one",
  },
  "importer.configure.partiallyImported_many": {
    message:
      "S’han importat les {count} primeres transaccions i ja no estan seleccionades. La resta no s’ha importat: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form many",
  },
  "importer.configure.partiallyImported_other": {
    message:
      "S’han importat les {count} primeres transaccions i ja no estan seleccionades. La resta no s’ha importat: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form other",
  },
  "importer.configure.partiallyUnconfirmed_one": {
    message:
      "S’ha importat {count} transacció, la primera, i ja no està seleccionada. La resta no s’ha confirmat: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form one",
  },
  "importer.configure.partiallyUnconfirmed_many": {
    message:
      "S’han importat les {count} primeres transaccions i ja no estan seleccionades. La resta no s’ha confirmat: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form many",
  },
  "importer.configure.partiallyUnconfirmed_other": {
    message:
      "S’han importat les {count} primeres transaccions i ja no estan seleccionades. La resta no s’ha confirmat: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form other",
  },
  "importer.configure.unconfirmedTitle": {
    message: "Importació sense confirmar",
    description:
      "Title of the message beside Import when no answer came back, so that the transactions may or may not be in the ledger",
  },
  "importer.configure.importUnconfirmed": {
    message:
      "És possible que les transaccions s'hagin afegit igualment; comproveu el Diari abans de tornar-les a importar.",
    description:
      "Follows the reason an import failed when no answer came back from the ledger, so that the transactions may have been added. Shown beside Import, also alone",
  },
  "importer.configure.landedAfterAll": {
    message:
      "La importació no ha rebut resposta, però les files assenyalades són al vostre llibre major.",
    description:
      "Takes the place of importer.configure.unconfirmedTitle and its text once the ledger shows the transactions of that import. The marks on the rows are importer.configure.alreadyInLedger, and the rows are no longer selected: avoid a word that also means selected",
  },
  "importer.configure.sourceAccountRequired": {
    message: "El compte d'origen és obligatori",
    description: "Validation error for missing source account",
  },
  "importer.configure.currencyRequired": {
    message: "La moneda és obligatòria",
    description: "Validation error for missing currency",
  },
  "importer.configure.atLeastOneTransaction": {
    message: "Es requereix almenys una transacció",
    description: "Validation error when no transactions",
  },
  "importer.configure.allSelectedNeedAccount": {
    message:
      "Totes les transaccions seleccionades han de tenir un compte de destí",
    description: "Validation error for selected transactions without account",
  },
  "importer.configure.atLeastOneSelected": {
    message: "S'ha de seleccionar almenys una transacció",
    description: "Validation error when no transactions selected",
  },

  // Account Mapping Table
  "importer.accountMapping.searchPlaceholder": {
    message: "Cercar per descripció...",
    description: "Placeholder for search input",
  },
  "importer.accountMapping.filterByAmount": {
    message: "Filtrar per import",
    description: "Placeholder for amount filter",
  },
  "importer.accountMapping.allAmounts": {
    message: "Tots els imports",
    description: "Filter option for all amounts",
  },
  "importer.accountMapping.positiveOnly": {
    message: "Zero o positius",
    description:
      "Filter option for amounts of zero or more: zero amounts are included, negative ones are not",
  },
  "importer.accountMapping.negativeOnly": {
    message: "Només negatius",
    description: "Filter option for negative amounts",
  },
  "importer.accountMapping.selectAll": {
    message: "Seleccionar totes les files visibles",
    description: "Aria label for select all checkbox",
  },
  "importer.accountMapping.targetAccount": {
    message: "Compte de destí",
    description: "Table header for target account column",
  },
  "importer.accountMapping.categorizing": {
    message: "Categoritzant...",
    description: "Button text while AI is categorizing",
  },
  "importer.accountMapping.aiFill": {
    message: "Emplenar amb IA",
    description: "Button text for AI categorization",
  },
  "importer.accountMapping.noMatch": {
    message: "No hi ha transaccions que coincideixin amb els vostres filtres",
    description: "Empty state when filters return no results",
  },
  "importer.accountMapping.noConfigure": {
    message: "No hi ha transaccions per configurar",
    description: "Empty state when no transactions available",
  },
  "importer.accountMapping.selectTransaction": {
    message: "Seleccionar transacció",
    description:
      "Aria label for transaction checkbox (number will be appended)",
  },
  "importer.accountMapping.selectAccountPlaceholder": {
    message: "Seleccionar compte...",
    description: "Placeholder for account selector",
  },
  "importer.accountMapping.requiredForSelected": {
    message: "Obligatori per a les files seleccionades",
    description: "Validation error for missing target account",
  },
  "importer.accountMapping.missingAccountAlert": {
    message:
      "{count} transaccions no tenen comptes de destí. Assigneu comptes de destí a totes les files seleccionades abans d'importar.",
    description:
      "Alert message for transactions missing target accounts (base key for pluralization)",
  },
  "importer.accountMapping.missingAccountAlert_one": {
    message:
      "{count} transacció no té un compte de destí. Assigneu comptes de destí a totes les files seleccionades abans d'importar.",
    description: "Alert message for single transaction missing target account",
  },
  "importer.accountMapping.missingAccountAlert_other": {
    message:
      "{count} transaccions no tenen comptes de destí. Assigneu comptes de destí a totes les files seleccionades abans d'importar.",
    description:
      "Alert message for multiple transactions missing target accounts",
  },
  "importer.accountMapping.unavailableAccountAlert_one": {
    message:
      "{count} fila fa servir un compte en què el llibre no pot registrar en la seva data. Canvieu el compte o desmarqueu la fila abans d’importar.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_many": {
    message:
      "{count} files fan servir comptes en què el llibre no pot registrar en les seves dates. Canvieu els comptes o desmarqueu les files abans d’importar.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_other": {
    message:
      "{count} files fan servir comptes en què el llibre no pot registrar en les seves dates. Canvieu els comptes o desmarqueu les files abans d’importar.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.missingAccountAlert_many": {
    message:
      "{count} transaccions no tenen comptes de destí. Assigneu comptes de destí a totes les files seleccionades abans d'importar.",
    description:
      "Alert message for multiple transactions missing target accounts",
  },
  "importer.accountMapping.aiSuccess": {
    message: "Categorització amb IA completada!",
    description: "Toast title for successful AI categorization",
  },
  "importer.accountMapping.aiSuccessDescription": {
    message: "S'han categoritzat correctament {count} transaccions",
    description:
      "Toast description for AI categorization (base key for pluralization)",
  },
  "importer.accountMapping.aiSuccessDescription_one": {
    message: "S'ha categoritzat correctament {count} transacció",
    description: "Toast description for single transaction categorization",
  },
  "importer.accountMapping.aiSuccessDescription_other": {
    message: "S'han categoritzat correctament {count} transaccions",
    description: "Toast description for multiple transactions categorization",
  },
  "importer.accountMapping.aiSuccessDescription_many": {
    message: "S'han categoritzat correctament {count} transaccions",
    description: "Toast description for multiple transactions categorization",
  },
  "importer.accountMapping.aiNoneApplied": {
    message:
      "Cap suggeriment no era prou fiable per omplir un compte de destinació.",
    description:
      "Toast description when AI Fill completed but no suggestion was confident enough to fill a target",
  },
  "importer.accountMapping.aiFailed": {
    message: "La categorització amb IA ha fallat",
    description: "Toast title for failed AI categorization",
  },

  // Importing Step
  "importer.importing.title": {
    message: "Important transaccions...",
    description: "Title shown during import process",
  },
  "importer.importing.description": {
    message: "Espereu mentre afegim les vostres transaccions al llibre major",
    description: "Description shown during import process",
  },

  // Finish Step
  "importer.finish.successTitle": {
    message: "Importació correcta!",
    description: "Title for successful import",
  },
  "importer.finish.successMessage": {
    message: "S'han importat correctament {count} transaccions",
    description:
      "Success message for transactions with count (base key for pluralization)",
  },
  "importer.finish.successMessage_one": {
    message: "S'ha importat correctament {count} transacció",
    description: "Success message for single transaction with count",
  },
  "importer.finish.successMessage_other": {
    message: "S'han importat correctament {count} transaccions",
    description: "Success message for multiple transactions with count",
  },
  "importer.finish.successMessage_many": {
    message: "S'han importat correctament {count} transaccions",
    description: "Success message for multiple transactions with count",
  },
  "importer.finish.viewJournal": {
    message: "Veure diari",
    description: "Button to view journal after import",
  },
  "importer.finish.importMore": {
    message: "Importar més",
    description: "Button to import more transactions",
  },
  "importer.finish.failedTitle": {
    message: "Importació fallida",
    description: "Title for failed import",
  },
  "importer.finish.failedMessage": {
    message: "S'ha produït un error en importar les transaccions",
    description: "Default error message for failed import",
  },
  "page.importer.title": {
    message: "Importació intel·ligent",
    description: "Page title for the importer page",
  },
  "importer.preview.editCellLabel": {
    message: "Edita {field}, fila {row}. Valor actual: {value}",
    description: "Accessible label for an editable import cell",
  },
  "importer.preview.editFieldLabel": {
    message: "{field}, fila {row}",
    description: "Accessible label for the open editor of an import cell",
  },
  "importer.validation.dateRequired": {
    message: "La data és necessària",
    description: "Validation error for a missing import date",
  },
  "importer.validation.invalidDateFormat": {
    message: "Format de data no vàlid. S'esperava AAAA-MM-DD",
    description: "Validation error for an invalid import date",
  },
  "importer.validation.dateMixedOrder": {
    message:
      "Aquesta columna té dates amb el dia primer ({dayFirst}) i amb el mes primer ({monthFirst}). Introduïu aquesta data com a AAAA-MM-DD, o feu servir un sol ordre al fitxer i torneu-lo a pujar.",
    description:
      "Validation error when a date column proves both day-first and month-first order; {dayFirst} and {monthFirst} are dates from the file proving each",
  },
  "importer.validation.invalidDateValue": {
    message: "Aquesta data no existeix al calendari. Comproveu el mes i el dia",
    description:
      "Validation error when a date is written YYYY-MM-DD but is not a calendar day, such as 2026-02-30",
  },
  "importer.validation.payeeRequired": {
    message: "Cal el beneficiari",
    description: "Validation error for a missing import payee",
  },
  "importer.validation.descriptionRequired": {
    message: "És necessària la descripció",
    description: "Validation error for a missing import description",
  },
  "importer.validation.amountRequired": {
    message: "La quantitat és necessària",
    description: "Validation error for a missing import amount",
  },
  "importer.validation.amountInvalid": {
    message: "L'import ha de ser un número vàlid",
    description: "Validation error for an invalid import amount",
  },
  "importer.validation.amountMixedDecimals": {
    message:
      "Aquesta columna barreja decimals amb punt (1,234.56) i amb coma (1.234,56). Feu servir una sola convenció per columna.",
    description:
      "Validation error when an import amount column mixes point and comma decimal marks",
  },
  "importer.validation.amountUnsupportedPrecision": {
    message:
      "Aquesta quantitat no es pot importar exactament: escurceu-la perquè es conservin tots els dígits",
    description:
      "Validation error when Number conversion would change the exact decimal value",
  },
};

export default caImporter;
