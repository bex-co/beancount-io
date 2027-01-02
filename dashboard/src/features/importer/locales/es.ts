export interface TranslationEntry {
  message: string;
  description: string;
}

const esImporter: Record<string, TranslationEntry> = {
  "importer.access.signedOut": {
    message: "Inicia sesión para importar transacciones a este libro contable.",
    description: "Explanation when a signed-out visitor opens the importer",
  },
  "importer.access.title": {
    message: "Importación no disponible",
    description: "Title when the importer cannot be used",
  },
  "importer.access.readOnly": {
    message:
      "Tienes acceso de solo lectura a este libro. Importar transacciones requiere acceso de escritura. Puedes seguir explorando el diario, los archivos y las consultas.",
    description: "Explanation when the user cannot write to the ledger",
  },
  "importer.access.unresolved": {
    message:
      "No se pudo confirmar el acceso de escritura. La importación no está disponible hasta que se resuelvan tus permisos del libro.",
    description: "Explanation when ledger write permissions are unavailable",
  },
  // Premium Banner

  // File Upload
  "importer.upload.fileSizeError": {
    message:
      "Este archivo supera el límite de 10 MB. Por favor, intenta con un archivo más pequeño.",
    description: "Error message when file size exceeds limit",
  },
  "importer.upload.unsupportedFormatError": {
    message:
      "Este tipo de archivo no es compatible. Por favor, usa un archivo CSV, PDF, OFX o imagen (JPEG, PNG, GIF, WebP).",
    description: "Error message for unsupported file format",
  },
  "importer.upload.unsupportedImageError": {
    message:
      "Las imágenes {format} no se pueden leer. Guarda o exporta la imagen como JPEG o PNG y sube ese archivo.",
    description:
      "Refusal of an image the AI parser cannot read, such as an iPhone photo; {format} is its format such as HEIC, TIFF or SVG",
  },
  "importer.upload.spreadsheetFormatError": {
    message:
      "Los archivos de hoja de cálculo ({extension}) aún no son compatibles. En tu hoja de cálculo, guarda o exporta la hoja como CSV UTF-8 y sube ese archivo.",
    description:
      "Refusal of a spreadsheet upload, with how to save it as CSV; {extension} is the file's extension such as .xlsx",
  },
  "importer.upload.parsingFile": {
    message: "Leyendo tu archivo\u2026",
    description: "Loading message while parsing file",
  },
  "importer.upload.chooseDifferentFile": {
    message: "Elegir otro archivo",
    description: "Button to select a different file",
  },
  "importer.upload.dragAndDrop": {
    message: "Suelta tu archivo aquí",
    description: "Instructions for drag and drop upload",
  },
  "importer.upload.supportedFormats": {
    message: "Compatible con CSV, PDF, OFX e imágenes de hasta 10 MB",
    description: "Supported file formats hint",
  },
  "importer.upload.csvRowLimit_one": {
    message: "Los archivos CSV pueden tener hasta {count} fila",
    description:
      "Upload hint: the most rows one CSV import takes, plural form one",
  },
  "importer.upload.csvRowLimit_many": {
    message: "Los archivos CSV pueden tener hasta {count} filas",
    description:
      "Upload hint: the most rows one CSV import takes, plural form many",
  },
  "importer.upload.csvRowLimit_other": {
    message: "Los archivos CSV pueden tener hasta {count} filas",
    description:
      "Upload hint: the most rows one CSV import takes, plural form other",
  },
  "importer.upload.chooseFile": {
    message: "Explorar archivos",
    description: "Button to open file picker",
  },
  "importer.upload.csvFormatExample": {
    message: "Referencia de formato CSV",
    description: "Label for CSV format example section",
  },
  "importer.upload.csvFormatHint": {
    message:
      "Usa columnas para Fecha, Descripción e Importe, y Beneficiario si tu archivo la tiene; las demás columnas, como Saldo, se ignoran. Las líneas encima de la fila de encabezado, como el nombre de la cuenta o el periodo del extracto, se omiten. La columna de fecha también puede llamarse Transaction Date, Posting Date, Post Date o Booking Date. Las fechas pueden escribirse 2026-08-25, 08/25/2026, 25/08/2026, 25.08.2026 o 25 Aug 2026, y si va primero el día o el mes se deduce del archivo. Los valores negativos representan gastos. Los importes deben importarse con exactitud: los valores que perderían dígitos se marcan para que puedas acortarlos antes de continuar.",
    description: "Instructions for CSV file format",
  },
  "importer.upload.aiProcessingHint": {
    message:
      "Los PDF, archivos OFX e imágenes se analizan automáticamente con IA — sin formateo manual.",
    description: "Hint about AI processing for non-CSV files",
  },

  // Parsing Progress
  "importer.parsing.detectingFormat": {
    message: "Detectando formato del archivo...",
    description: "Message while detecting file format",
  },
  "importer.parsing.clientParsing": {
    message: "Analizando CSV en tu dispositivo...",
    description: "Message during client-side CSV parsing",
  },
  "importer.parsing.serverParsing": {
    message: "Procesando con IA (esto puede tomar 5-15 segundos)...",
    description: "Message during server-side AI parsing",
  },
  "importer.parsing.processing": {
    message: "Procesando...",
    description: "Generic processing message",
  },
  "importer.parsing.serverParsingDescription": {
    message: "Usando IA para extraer datos de transacciones de tu archivo",
    description: "Description of AI parsing process",
  },
  "importer.parsing.clientParsingDescription": {
    message: "Procesamiento local rápido para formato CSV estándar",
    description: "Description of local CSV parsing",
  },

  // Parse Errors
  "importer.error.uploadDifferentFile": {
    message: "Subir otro archivo",
    description: "Button to upload a different file after error",
  },
  "importer.aiOffer.title": {
    message: "No pudimos leer las columnas de este CSV",
    description:
      "Title when a CSV's columns could not be read by the free client parser",
  },
  "importer.aiOffer.description": {
    message:
      "La importación inteligente lee gratis archivos CSV con columnas Fecha, Descripción e Importe, y Beneficiario si lo hay. Este archivo puede leerse con IA, lo que usa tus tokens de IA.",
    description:
      "Explains the free CSV format and that AI parsing spends AI tokens",
  },
  "importer.aiOffer.reason.malformed": {
    message:
      "El registro {record} no es un CSV válido: hay unas comillas sin cerrar o texto después de unas comillas de cierre.",
    description:
      "Why the free reading refused a CSV: a record breaks CSV quoting; {record} is the record's number in the file",
  },
  "importer.aiOffer.reason.columns": {
    message:
      "La fila de encabezado no nombra exactamente una vez cada una de las columnas Fecha, Descripción e Importe, o nombra más de una columna Beneficiario.",
    description:
      "Why the free reading refused a CSV: its header lacks a date, description or amount column, names one twice, or names more than one payee column",
  },
  "importer.aiOffer.reason.columnsOnLine": {
    message:
      "La fila de encabezado de la línea {line} no nombra exactamente una vez cada una de las columnas Fecha, Descripción e Importe, o nombra más de una columna Beneficiario.",
    description:
      "Why the free reading refused a CSV: its header row, found below lines it skipped, lacks a date, description or amount column, names one twice, or names more than one payee column; {line} is the header's line number in the file",
  },
  "importer.aiOffer.reason.unknownHeader": {
    message:
      "La línea {line} parece una fila de encabezado, pero la importación inteligente no conoce estos nombres de columna: {columns}.",
    description:
      "Why the free reading refused a CSV: the line above its transactions names columns, but in words Smart Import does not read; {line} is that line's number in the file and {columns} its cells as a list",
  },
  "importer.aiOffer.reason.currencyColumn": {
    message:
      "La columna {column} da a cada fila su propia moneda, pero la importación gratuita registra todas las filas en la única moneda que elijas.",
    description:
      "Why the free reading refused a CSV: it has a currency column; {column} is the column's name as the file writes it",
  },
  "importer.aiOffer.reason.directionColumn": {
    message:
      "La columna {column} indica si cada fila es un débito o un crédito, pero la importación gratuita lo toma del signo de cada importe.",
    description:
      "Why the free reading refused a CSV: a column of DEBIT/CREDIT words beside unsigned amounts; {column} is the column's name",
  },
  "importer.aiOffer.reason.unnamedDirectionColumn": {
    message:
      "La columna {position}, que no tiene nombre, indica si cada fila es un débito o un crédito, pero la importación gratuita lo toma del signo de cada importe.",
    description:
      "Why the free reading refused a CSV: a column with a blank header holding debit/credit words (such as S/H) beside unsigned amounts; {position} is the column's place in the header, counting from 1",
  },
  "importer.aiOffer.reason.amountColumn": {
    message:
      "La columna {column} contiene otro importe, pero la importación gratuita toma el importe de cada fila solo de la columna Importe.",
    description:
      "Why the free reading refused a CSV: a second amount column such as Debit, Credit or Withdrawals; {column} is the column's name",
  },
  "importer.aiOffer.parseWithAi": {
    message: "Analizar con IA (usa tokens de IA)",
    description:
      "Button that parses the unreadable CSV with AI, spending AI tokens",
  },
  "importer.error.aiQuotaReached": {
    message: "Has usado los tokens de IA de este mes",
    description:
      "Title when AI parsing of a CSV is refused because the month's AI tokens are used up",
  },
  "importer.error.aiQuotaReachedCsv": {
    message:
      "El análisis con IA vuelve a estar disponible el mes que viene o con Premium. Un CSV con columnas Fecha, Beneficiario, Descripción e Importe se sigue importando gratis.",
    description:
      "Explains when AI parsing returns and that a well-formed CSV still imports for free",
  },
  "importer.error.premiumRequired": {
    message: "Función premium requerida",
    description: "Title for premium required error",
  },
  "importer.error.premiumRequiredDescription": {
    message: "El tipo de archivo actual requiere análisis con IA",
    description: "Description of why premium is required",
  },
  "importer.error.upgradeToPlan": {
    message: "Actualizar a {plan}",
    description:
      "Heading over the paywall's upgrade button; {plan} is the plan the button recommends (the next tier up).",
  },
  "importer.error.upgradePlan": {
    message: "Actualizar tu plan",
    description:
      "Heading over the paywall's upgrade button when no higher self-serve plan exists.",
  },
  "importer.error.upgradeDescription": {
    message: "Analiza archivos PDF, OFX e imágenes automáticamente con IA",
    description: "Description of premium parsing features",
  },
  "importer.error.upgradeNow": {
    message: "Actualizar ahora",
    description: "Button text to start upgrade process",
  },
  "importer.error.or": {
    message: "O",
    description: "Separator between upgrade and CSV options",
  },
  "importer.error.useCsvFormat": {
    message: "Usar formato CSV",
    description: "Label for CSV alternative option",
  },
  "importer.error.csvFreeAccess": {
    message: "Los archivos CSV se pueden analizar gratis sin acceso premium",
    description: "Description of free CSV parsing",
  },
  "importer.error.downloadCsvExample": {
    message: "Descargar ejemplo CSV",
    description: "Button text to download CSV example file",
  },
  "importer.error.failedToParse": {
    message: "Error al analizar el archivo",
    description: "Title for parse failure error",
  },
  "importer.error.notUtf8": {
    message: "El archivo no es texto UTF-8",
    description: "Title when an uploaded CSV is not UTF-8 text",
  },
  "importer.error.notUtf8Description": {
    message:
      "Este CSV contiene caracteres que no son UTF-8 válido, así que importarlo cambiaría el texto de beneficiarios y descripciones. Vuelve a guardarlo como CSV UTF-8 desde tu banco o tu hoja de cálculo y sube ese archivo.",
    description: "How to re-save a CSV that is not UTF-8 text",
  },
  "importer.error.emptyFile": {
    message: "Este archivo está vacío",
    description: "Title when an uploaded CSV is empty",
  },
  "importer.error.emptyFileDescription": {
    message:
      "Este CSV no contiene nada que importar. Vuelve a exportar el extracto desde tu banco y sube el archivo nuevo.",
    description: "What to do when an uploaded CSV has nothing in it",
  },
  "importer.error.tooManyRows": {
    message: "Este archivo tiene demasiadas filas",
    description: "Title when a CSV has more rows than one import takes",
  },
  "importer.error.tooManyRowsDescription_one": {
    message:
      "La importación inteligente lee hasta {count} fila de un solo CSV. Divide el extracto en archivos más pequeños, por ejemplo uno por trimestre, y súbelos uno tras otro.",
    description:
      "How to import a CSV past the row limit {count}, plural form one",
  },
  "importer.error.tooManyRowsDescription_many": {
    message:
      "La importación inteligente lee hasta {count} filas de un solo CSV. Divide el extracto en archivos más pequeños, por ejemplo uno por trimestre, y súbelos uno tras otro.",
    description:
      "How to import a CSV past the row limit {count}, plural form many",
  },
  "importer.error.tooManyRowsDescription_other": {
    message:
      "La importación inteligente lee hasta {count} filas de un solo CSV. Divide el extracto en archivos más pequeños, por ejemplo uno por trimestre, y súbelos uno tras otro.",
    description:
      "How to import a CSV past the row limit {count}, plural form other",
  },
  "importer.error.tooManyRowsForAi": {
    message:
      "La IA no puede listar todas las filas de este archivo en una sola importación. Divide el extracto en archivos más pequeños, por ejemplo uno por mes, y súbelos uno tras otro.",
    description:
      "How to import a PDF, OFX or image statement with more rows than AI parsing can return at once; the title is importer.error.tooManyRows",
  },
  "importer.error.unreadableFile": {
    message: "No se puede leer este archivo",
    description:
      "Title when the server refuses the uploaded file itself, such as an image format the AI cannot read",
  },
  "importer.error.unreadableFileDescription": {
    message:
      "La importación inteligente no puede leer este archivo como un extracto. Sube una exportación CSV, PDF u OFX de tu banco, o guarda una foto del extracto como JPEG o PNG y súbela.",
    description:
      "What to upload instead when the server refuses the file itself; trying again would not help",
  },
  "importer.error.serverError": {
    message:
      "Ocurrió un error del servidor al procesar tu archivo. Por favor, inténtalo de nuevo en unos segundos.",
    description: "Description of server error",
  },
  // Preview Table
  "importer.preview.title": {
    message: "Vista previa de datos importados",
    description: "Title for preview table",
  },
  "importer.preview.description": {
    message:
      "Revisa las transacciones analizadas antes de configurar las cuentas",
    description: "Description for preview table",
  },
  "importer.preview.validCount": {
    message: "{count} válidas",
    description: "Badge label for valid transaction count ({count} rows)",
  },
  "importer.preview.validCount_one": {
    message: "{count} válida",
    description:
      "Badge label for valid transaction count, plural form for count category one",
  },
  "importer.preview.validCount_many": {
    message: "{count} válidas",
    description:
      "Badge label for valid transaction count, plural form for count category many",
  },
  "importer.preview.validCount_other": {
    message: "{count} válidas",
    description:
      "Badge label for valid transaction count, plural form for count category other",
  },
  "importer.preview.errorsCount": {
    message: "{count} errores",
    description: "Badge label for error transaction count ({count} rows)",
  },
  "importer.preview.errorsCount_one": {
    message: "{count} error",
    description:
      "Badge label for error transaction count, plural form for count category one",
  },
  "importer.preview.errorsCount_many": {
    message: "{count} errores",
    description:
      "Badge label for error transaction count, plural form for count category many",
  },
  "importer.preview.errorsCount_other": {
    message: "{count} errores",
    description:
      "Badge label for error transaction count, plural form for count category other",
  },
  "importer.preview.errorsListedFirst": {
    message: "Las filas con errores aparecen primero.",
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
    message: "Ya está en el libro el {date}",
    description:
      "Shown under an import row that matches an existing transaction on the same day, source account, amount and currency; {date} is the row's date",
  },
  "importer.configure.duplicatesFound_one": {
    message:
      "{count} fila coincide con un asiento que ya está en el libro y se dejó sin seleccionar. Selecciónala para importarla de todos modos.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_many": {
    message:
      "{count} filas coinciden con asientos que ya están en el libro y se dejaron sin seleccionar. Selecciónalas para importarlas de todos modos.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_other": {
    message:
      "{count} filas coinciden con asientos que ya están en el libro y se dejaron sin seleccionar. Selecciónalas para importarlas de todos modos.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.maybeInLedger_one": {
    message:
      "Puede que {count} transacción seleccionada ya esté en tu libro mayor",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_many": {
    message:
      "Puede que {count} transacciones seleccionadas ya estén en tu libro mayor",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_other": {
    message:
      "Puede que {count} transacciones seleccionadas ya estén en tu libro mayor",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.notCheckedDescription": {
    message:
      "No se pudo comprobar tu libro mayor. Vuelve a intentarlo dentro de un momento. Si importas de todos modos, lo que ya esté en tu libro mayor se contará dos veces.",
    description:
      "What the question beside Import says when the ledger did not answer whether it has the selected rows. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.stillOpenDescription": {
    message:
      "Una importación anterior se quedó sin respuesta y sus transacciones aún podrían añadirse. Vuelve a intentarlo dentro de un momento. Si importas de todos modos, las que lleguen a añadirse se contarán dos veces.",
    description:
      "What the question beside Import (importer.configure.maybeInLedger) says when an earlier import of some of the selected rows got no answer and the ledger does not show them yet. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.importAnyway": {
    message: "Importar de todos modos",
    description:
      "Button that imports all selected rows, also those that were not checked against the ledger",
  },
  "importer.configure.importAnywayHint": {
    message:
      "Si las transacciones son correctas tal como están, puedes importarlas de todos modos.",
    description:
      "Follows common.errors.wouldBreakLedger beside Import, where the ledger refused the transactions for errors they would add. The button importer.configure.importAnyway follows",
  },
  "importer.configure.notChecked": {
    message: "Sin comprobar en tu libro mayor",
    description:
      "Mark on an import row (a transaction) of which the ledger did not say whether it has it, in place of importer.configure.alreadyInLedger",
  },
  "importer.configure.sourceOpensAfterRow": {
    message:
      "{account} se abre el {openedAt}, después de la fila {row} ({date}).",
    description:
      "Shown under Source Account when the ledger opens it after a selected row's date; {openedAt} is its open date, {row} the row number and {date} that row's date",
  },
  "importer.configure.sourceClosedBeforeRow": {
    message:
      "{account} se cerró el {closedAt}, antes de la fila {row} ({date}).",
    description:
      "Shown under Source Account when the ledger closed it before a selected row's date; {closedAt} is its close date, {row} the row number and {date} that row's date",
  },
  "importer.preview.date": {
    message: "Fecha",
    description: "Table header for date column",
  },
  "importer.preview.payee": {
    message: "Beneficiario",
    description: "Table header for payee column",
  },
  "importer.preview.description_column": {
    message: "Descripción",
    description: "Table header for description column",
  },
  "importer.preview.amount": {
    message: "Monto",
    description: "Table header for amount column",
  },
  "importer.preview.noData": {
    message: "No hay datos para mostrar",
    description: "Empty state message when no transactions",
  },
  "importer.preview.validationErrorsTitle": {
    message: "Errores de validación encontrados",
    description: "Alert title for validation errors",
  },
  "importer.preview.skippedLines": {
    message: "Se omitieron {count} líneas encima de la fila de encabezado.",
    description:
      "Preview notice: the file's header row was below its first line, and this many lines of text above it (an account name, a statement period, Excel's sep= line) were left out of the rows ({count} lines)",
  },
  "importer.preview.skippedLines_one": {
    message: "Se omitió {count} línea encima de la fila de encabezado.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category one",
  },
  "importer.preview.skippedLines_many": {
    message: "Se omitieron {count} líneas encima de la fila de encabezado.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category many",
  },
  "importer.preview.skippedLines_other": {
    message: "Se omitieron {count} líneas encima de la fila de encabezado.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category other",
  },
  "importer.preview.recordWidthError": {
    message:
      "Este registro tiene un número de campos distinto al de las columnas del archivo. Elimina la fila o corrige el archivo y vuelve a subirlo.",
    description:
      "Shown on a preview row whose CSV record has more or fewer fields than the file's header (four without one); editing its cells cannot fix it",
  },
  "importer.preview.dateOrder.dayFirst": {
    message:
      "Ninguna fecha de este archivo tiene un día mayor que 12, así que las fechas se leyeron con el día primero: {example} es el {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.monthFirst": {
    message:
      "Ninguna fecha de este archivo tiene un día mayor que 12, así que las fechas se leyeron con el mes primero: {example} es el {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.readDayFirst": {
    message: "Leer con el día primero",
    description: "Button that re-reads the file's dates with the day first",
  },
  "importer.preview.dateOrder.readMonthFirst": {
    message: "Leer con el mes primero",
    description: "Button that re-reads the file's dates with the month first",
  },
  "importer.preview.validationErrorsMessage": {
    message:
      "Algunas filas tienen errores de validación. Por favor, corrígelos antes de continuar o se omitirán durante la importación.",
    description: "Alert message explaining validation errors",
  },
  "importer.preview.uploadDifferentFile": {
    message: "Subir otro archivo",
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
    message: "Nombre del beneficiario",
    description: "Placeholder for payee input",
  },
  "importer.preview.descriptionPlaceholder": {
    message: "Descripción",
    description: "Placeholder for description input",
  },
  "importer.preview.amountPlaceholder": {
    message: "0.00",
    description: "Placeholder for amount input",
  },
  "importer.preview.clickToEdit": {
    message: "Haz clic para editar",
    description: "Placeholder text for editable cells",
  },
  "importer.preview.multilineHint": {
    message: "Enter guarda. Shift+Enter añade una línea.",
    description:
      "Hint under a multiline editable cell explaining the commit shortcut",
  },
  "importer.preview.actions": {
    message: "Acciones",
    description: "Table header for actions column",
  },
  "importer.preview.deleteRow": {
    message: "Eliminar fila {row}",
    description: "Aria label for delete row button",
  },
  "importer.preview.emptyFileTitle": {
    message: "No se encontraron transacciones",
    description: "Title when file is parsed but contains no data",
  },
  "importer.preview.emptyFileDescription": {
    message:
      "El archivo se analizó correctamente, pero no se encontraron datos de transacciones. Por favor, revisa tu archivo e intenta nuevamente.",
    description: "Description when file is parsed but contains no data",
  },
  "importer.preview.retryUpload": {
    message: "Probar otro archivo",
    description: "Button text to retry file upload",
  },

  // Configure Step
  "importer.configure.title": {
    message: "Configurar ajustes de importación",
    description: "Title for configuration step",
  },
  "importer.configure.description": {
    message:
      "Establece la cuenta de origen y la moneda para todas las transacciones, luego asigna cuentas de destino para cada fila",
    description: "Description for configuration step",
  },
  "importer.configure.sourceAccount": {
    message: "Cuenta de origen",
    description: "Label for source account field",
  },
  "importer.configure.sourceAccountPlaceholder": {
    message: "Seleccionar cuenta de origen...",
    description: "Placeholder for source account selector",
  },
  "importer.configure.sourceAccountHint": {
    message: "La cuenta bancaria de la que provienen estas transacciones",
    description: "Hint text for source account field",
  },
  "importer.configure.purchasesPositive": {
    message: "Este archivo muestra las compras como montos positivos",
    description:
      "Label of a switch under Source Account, shown for a credit card or other liability account: the uploaded file writes a purchase as 40.00 instead of -40.00",
  },
  "importer.configure.purchasesPositiveHint": {
    message:
      "Al activar esta opción cambia el signo de cada monto, de modo que una compra aumenta lo que debes.",
    description:
      "Hint under the switch 'This file lists purchases as positive amounts'",
  },
  "importer.configure.looksReversed": {
    message:
      "Los signos parecen invertidos. ¿Ves abajo compras positivas o pagos negativos? Si es así, activa esta opción.",
    description:
      "Question under the switch 'This file lists purchases as positive amounts' when the rows look signed the other way round; 'below' is the table of rows",
  },
  "importer.configure.currency": {
    message: "Moneda",
    description: "Label for currency field",
  },
  "importer.configure.currencyHint": {
    message: "Moneda para todas las transacciones",
    description: "Hint text for currency field",
  },
  "importer.configure.currencyConflict_one": {
    message:
      "{count} fila ({rows}) está en {symbol} ({currencies}), pero esta importación la registraría en {currency}.",
    description:
      "Import refusal: a selected row's amount carries a currency symbol that is not the chosen import currency. {count} is 1, {rows} the row number, {symbol} the symbol from the bank file (€, £…), {currencies} the currencies it can mean, {currency} the selected currency code",
  },
  "importer.configure.currencyConflict_many": {
    message:
      "{count} filas ({rows}) están en {symbol} ({currencies}), pero esta importación las registraría en {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyConflict_other": {
    message:
      "{count} filas ({rows}) están en {symbol} ({currencies}), pero esta importación las registraría en {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_one": {
    message:
      "{count} fila ({rows}) está en {code}, pero esta importación la registraría en {currency}.",
    description:
      "Import refusal: a selected row's amount carries an ISO currency code beside the number, as mBank's -1 234,56 PLN does, and it is not the chosen import currency. {count} is 1, {rows} the row number, {code} the code from the bank file (EUR, PLN…), {currency} the selected currency code",
  },
  "importer.configure.currencyCodeConflict_many": {
    message:
      "{count} filas ({rows}) están en {code}, pero esta importación las registraría en {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_other": {
    message:
      "{count} filas ({rows}) están en {code}, pero esta importación las registraría en {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.headerCurrencyConflict": {
    message:
      "El encabezado de la columna {column} indica que sus importes están en {headerCurrency}, pero esta importación los registraría en {currency}.",
    description:
      "Import refusal: the bank file's amount column names its currency in its header, as N26's Amount (EUR) does, and the chosen import currency is another. {column} is the column's name as the file writes it, {headerCurrency} the currency its code names, or the currencies its symbol (€, £…) can mean as a localized or-list, {currency} the selected currency code",
  },
  "importer.configure.currencyConflictRemedy": {
    message:
      "Una importación registra una sola moneda. Elige la moneda de esas filas, o desmárcalas e impórtalas por separado. No se ha importado nada.",
    description:
      "How to resolve a currency conflict before importing: no conversion happens, so the user picks the matching currency or splits the file",
  },
  "importer.configure.assignTargetAccounts": {
    message: "Asignar cuentas de destino",
    description: "Heading for account mapping section",
  },
  "importer.configure.back": {
    message: "Atrás",
    description: "Button to go back to previous step",
  },
  "importer.configure.importing": {
    message: "Importando...",
    description: "Button text while importing",
  },
  "importer.configure.importButton": {
    message: "Importar {count} transacciones",
    description:
      "Button text to import transactions with count (base key for pluralization)",
  },
  "importer.configure.importButton_one": {
    message: "Importar {count} transacción",
    description: "Button text to import single transaction with count",
  },
  "importer.configure.importButton_other": {
    message: "Importar {count} transacciones",
    description: "Button text to import multiple transactions with count",
  },
  "importer.configure.importButton_many": {
    message: "Importar {count} transacciones",
    description: "Button text to import multiple transactions with count",
  },
  "importer.configure.partiallyImported_one": {
    message:
      "Se importó {count} transacción, la primera, y ya no está seleccionada. El resto no se importó: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form one",
  },
  "importer.configure.partiallyImported_many": {
    message:
      "Se importaron las primeras {count} transacciones y ya no están seleccionadas. El resto no se importó: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form many",
  },
  "importer.configure.partiallyImported_other": {
    message:
      "Se importaron las primeras {count} transacciones y ya no están seleccionadas. El resto no se importó: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form other",
  },
  "importer.configure.partiallyUnconfirmed_one": {
    message:
      "Se importó {count} transacción, la primera, y ya no está seleccionada. El resto no está confirmado: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form one",
  },
  "importer.configure.partiallyUnconfirmed_many": {
    message:
      "Se importaron las primeras {count} transacciones y ya no están seleccionadas. El resto no está confirmado: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form many",
  },
  "importer.configure.partiallyUnconfirmed_other": {
    message:
      "Se importaron las primeras {count} transacciones y ya no están seleccionadas. El resto no está confirmado: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form other",
  },
  "importer.configure.unconfirmedTitle": {
    message: "Importación sin confirmar",
    description:
      "Title of the message beside Import when no answer came back, so that the transactions may or may not be in the ledger",
  },
  "importer.configure.importUnconfirmed": {
    message:
      "Es posible que las transacciones se hayan añadido de todos modos; revisa el Diario antes de volver a importarlas.",
    description:
      "Follows the reason an import failed when no answer came back from the ledger, so that the transactions may have been added. Shown beside Import, also alone",
  },
  "importer.configure.landedAfterAll": {
    message:
      "La importación se quedó sin respuesta, pero las filas señaladas están en tu libro mayor.",
    description:
      "Takes the place of importer.configure.unconfirmedTitle and its text once the ledger shows the transactions of that import. The marks on the rows are importer.configure.alreadyInLedger, and the rows are no longer selected: avoid a word that also means selected",
  },
  "importer.configure.sourceAccountRequired": {
    message: "La cuenta de origen es obligatoria",
    description: "Validation error for missing source account",
  },
  "importer.configure.currencyRequired": {
    message: "La moneda es obligatoria",
    description: "Validation error for missing currency",
  },
  "importer.configure.atLeastOneTransaction": {
    message: "Se requiere al menos una transacción",
    description: "Validation error when no transactions",
  },
  "importer.configure.allSelectedNeedAccount": {
    message:
      "Todas las transacciones seleccionadas deben tener una cuenta de destino",
    description: "Validation error for selected transactions without account",
  },
  "importer.configure.atLeastOneSelected": {
    message: "Debe seleccionarse al menos una transacción",
    description: "Validation error when no transactions selected",
  },

  // Account Mapping Table
  "importer.accountMapping.searchPlaceholder": {
    message: "Buscar por descripción...",
    description: "Placeholder for search input",
  },
  "importer.accountMapping.filterByAmount": {
    message: "Filtrar por monto",
    description: "Placeholder for amount filter",
  },
  "importer.accountMapping.allAmounts": {
    message: "Todos los montos",
    description: "Filter option for all amounts",
  },
  "importer.accountMapping.positiveOnly": {
    message: "Cero o positivos",
    description:
      "Filter option for amounts of zero or more: zero amounts are included, negative ones are not",
  },
  "importer.accountMapping.negativeOnly": {
    message: "Solo negativos",
    description: "Filter option for negative amounts",
  },
  "importer.accountMapping.selectAll": {
    message: "Seleccionar todas las filas visibles",
    description: "Aria label for select all checkbox",
  },
  "importer.accountMapping.targetAccount": {
    message: "Cuenta de destino",
    description: "Table header for target account column",
  },
  "importer.accountMapping.categorizing": {
    message: "Categorizando...",
    description: "Button text while AI is categorizing",
  },
  "importer.accountMapping.aiFill": {
    message: "Rellenar con IA",
    description: "Button text for AI categorization",
  },
  "importer.accountMapping.noMatch": {
    message: "No hay transacciones que coincidan con tus filtros",
    description: "Empty state when filters return no results",
  },
  "importer.accountMapping.noConfigure": {
    message: "No hay transacciones para configurar",
    description: "Empty state when no transactions available",
  },
  "importer.accountMapping.selectTransaction": {
    message: "Seleccionar transacción",
    description:
      "Aria label for transaction checkbox (number will be appended)",
  },
  "importer.accountMapping.selectAccountPlaceholder": {
    message: "Seleccionar cuenta...",
    description: "Placeholder for account selector",
  },
  "importer.accountMapping.requiredForSelected": {
    message: "Requerido para las filas seleccionadas",
    description: "Validation error for missing target account",
  },
  "importer.accountMapping.missingAccountAlert": {
    message:
      "{count} transacciones no tienen cuentas de destino. Por favor, asigna cuentas de destino a todas las filas seleccionadas antes de importar.",
    description:
      "Alert message for transactions missing target accounts (base key for pluralization)",
  },
  "importer.accountMapping.missingAccountAlert_one": {
    message:
      "{count} transacción no tiene cuenta de destino. Por favor, asigna cuentas de destino a todas las filas seleccionadas antes de importar.",
    description: "Alert message for single transaction missing target account",
  },
  "importer.accountMapping.missingAccountAlert_other": {
    message:
      "{count} transacciones no tienen cuentas de destino. Por favor, asigna cuentas de destino a todas las filas seleccionadas antes de importar.",
    description:
      "Alert message for multiple transactions missing target accounts",
  },
  "importer.accountMapping.unavailableAccountAlert_one": {
    message:
      "{count} fila usa una cuenta en la que el libro no puede registrar en su fecha. Cambia la cuenta o desmarca la fila antes de importar.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_many": {
    message:
      "{count} filas usan cuentas en las que el libro no puede registrar en sus fechas. Cambia las cuentas o desmarca las filas antes de importar.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_other": {
    message:
      "{count} filas usan cuentas en las que el libro no puede registrar en sus fechas. Cambia las cuentas o desmarca las filas antes de importar.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.missingAccountAlert_many": {
    message:
      "{count} transacciones no tienen cuentas de destino. Por favor, asigna cuentas de destino a todas las filas seleccionadas antes de importar.",
    description:
      "Alert message for multiple transactions missing target accounts",
  },
  "importer.accountMapping.aiSuccess": {
    message: "¡Categorización con IA completada!",
    description: "Toast title for successful AI categorization",
  },
  "importer.accountMapping.aiSuccessDescription": {
    message: "Se categorizaron exitosamente {count} transacciones",
    description:
      "Toast description for AI categorization (base key for pluralization)",
  },
  "importer.accountMapping.aiSuccessDescription_one": {
    message: "Se categorizó exitosamente {count} transacción",
    description: "Toast description for single transaction categorization",
  },
  "importer.accountMapping.aiSuccessDescription_other": {
    message: "Se categorizaron exitosamente {count} transacciones",
    description: "Toast description for multiple transactions categorization",
  },
  "importer.accountMapping.aiSuccessDescription_many": {
    message: "Se categorizaron exitosamente {count} transacciones",
    description: "Toast description for multiple transactions categorization",
  },
  "importer.accountMapping.aiNoneApplied": {
    message:
      "Ninguna sugerencia era lo bastante fiable para completar una cuenta de destino.",
    description:
      "Toast description when AI Fill completed but no suggestion was confident enough to fill a target",
  },
  "importer.accountMapping.aiFailed": {
    message: "La categorización con IA falló",
    description: "Toast title for failed AI categorization",
  },

  // Importing Step
  "importer.importing.title": {
    message: "Importando transacciones...",
    description: "Title shown during import process",
  },
  "importer.importing.description": {
    message:
      "Por favor, espera mientras agregamos tus transacciones al libro mayor",
    description: "Description shown during import process",
  },

  // Finish Step
  "importer.finish.successTitle": {
    message: "¡Importación exitosa!",
    description: "Title for successful import",
  },
  "importer.finish.successMessage": {
    message: "Se importaron exitosamente {count} transacciones",
    description:
      "Success message for transactions with count (base key for pluralization)",
  },
  "importer.finish.successMessage_one": {
    message: "Se importó exitosamente {count} transacción",
    description: "Success message for single transaction with count",
  },
  "importer.finish.successMessage_other": {
    message: "Se importaron exitosamente {count} transacciones",
    description: "Success message for multiple transactions with count",
  },
  "importer.finish.successMessage_many": {
    message: "Se importaron exitosamente {count} transacciones",
    description: "Success message for multiple transactions with count",
  },
  "importer.finish.viewJournal": {
    message: "Ver diario",
    description: "Button to view journal after import",
  },
  "importer.finish.importMore": {
    message: "Importar más",
    description: "Button to import more transactions",
  },
  "importer.finish.failedTitle": {
    message: "Importación fallida",
    description: "Title for failed import",
  },
  "importer.finish.failedMessage": {
    message: "Ocurrió un error al importar transacciones",
    description: "Default error message for failed import",
  },
  "page.importer.title": {
    message: "Importación inteligente",
    description: "Page title for the importer page",
  },
  "importer.preview.editCellLabel": {
    message: "Editar {field}, fila {row}. Valor actual: {value}",
    description: "Accessible label for an editable import cell",
  },
  "importer.preview.editFieldLabel": {
    message: "{field}, fila {row}",
    description: "Accessible label for the open editor of an import cell",
  },
  "importer.validation.dateRequired": {
    message: "Se requiere fecha",
    description: "Validation error for a missing import date",
  },
  "importer.validation.invalidDateFormat": {
    message: "Formato de fecha no válido. Esperado AAAA-MM-DD",
    description: "Validation error for an invalid import date",
  },
  "importer.validation.dateMixedOrder": {
    message:
      "Esta columna tiene fechas con el día primero ({dayFirst}) y con el mes primero ({monthFirst}). Escribe esta fecha como AAAA-MM-DD, o usa un solo orden en el archivo y vuelve a subirlo.",
    description:
      "Validation error when a date column proves both day-first and month-first order; {dayFirst} and {monthFirst} are dates from the file proving each",
  },
  "importer.validation.invalidDateValue": {
    message: "Esta fecha no existe en el calendario. Revisa el mes y el día",
    description:
      "Validation error when a date is written YYYY-MM-DD but is not a calendar day, such as 2026-02-30",
  },
  "importer.validation.payeeRequired": {
    message: "Se requiere beneficiario",
    description: "Validation error for a missing import payee",
  },
  "importer.validation.descriptionRequired": {
    message: "Se requiere descripción",
    description: "Validation error for a missing import description",
  },
  "importer.validation.amountRequired": {
    message: "Cantidad requerida",
    description: "Validation error for a missing import amount",
  },
  "importer.validation.amountInvalid": {
    message: "El monto debe ser un número válido",
    description: "Validation error for an invalid import amount",
  },
  "importer.validation.amountMixedDecimals": {
    message:
      "Esta columna mezcla decimales con punto (1,234.56) y con coma (1.234,56). Usa una sola convención por columna.",
    description:
      "Validation error when an import amount column mixes point and comma decimal marks",
  },
  "importer.validation.amountUnsupportedPrecision": {
    message:
      "Esta cantidad no se puede importar exactamente: acórtala para conservar todos los dígitos",
    description:
      "Validation error when Number conversion would change the exact decimal value",
  },
};

export default esImporter;
