export interface TranslationEntry {
  message: string;
  description: string;
}

const deImporter: Record<string, TranslationEntry> = {
  "importer.access.signedOut": {
    message:
      "Melden Sie sich an, um Buchungen in dieses Hauptbuch zu importieren.",
    description: "Explanation when a signed-out visitor opens the importer",
  },
  "importer.access.title": {
    message: "Import nicht verfügbar",
    description: "Title when the importer cannot be used",
  },
  "importer.access.readOnly": {
    message:
      "Sie haben nur Lesezugriff auf dieses Hauptbuch. Zum Importieren von Transaktionen brauchen Sie Schreibzugriff. Sie können weiterhin Journal, Dateien und Abfragen ansehen.",
    description: "Explanation when the user cannot write to the ledger",
  },
  "importer.access.unresolved": {
    message:
      "Der Schreibzugriff konnte nicht bestätigt werden. Der Import ist erst verfügbar, wenn Ihre Hauptbuchberechtigungen feststehen.",
    description: "Explanation when ledger write permissions are unavailable",
  },
  // Premium Banner

  // File Upload
  "importer.upload.fileSizeError": {
    message:
      "Diese Datei überschreitet das Limit von 10 MB. Bitte versuchen Sie eine kleinere Datei.",
    description: "Error message when file size exceeds limit",
  },
  "importer.upload.unsupportedFormatError": {
    message:
      "Dieser Dateityp wird nicht unterstützt. Bitte verwenden Sie eine CSV-, PDF-, OFX- oder Bilddatei (JPEG, PNG, GIF, WebP).",
    description: "Error message for unsupported file format",
  },
  "importer.upload.unsupportedImageError": {
    message:
      "{format}-Bilder können nicht gelesen werden. Speichern oder exportieren Sie das Bild als JPEG oder PNG und laden Sie diese Datei hoch.",
    description:
      "Refusal of an image the AI parser cannot read, such as an iPhone photo; {format} is its format such as HEIC, TIFF or SVG",
  },
  "importer.upload.spreadsheetFormatError": {
    message:
      "Tabellendateien ({extension}) werden noch nicht unterstützt. Speichern oder exportieren Sie das Blatt in Ihrer Tabellen-App als CSV UTF-8 und laden Sie diese Datei hoch.",
    description:
      "Refusal of a spreadsheet upload, with how to save it as CSV; {extension} is the file's extension such as .xlsx",
  },
  "importer.upload.parsingFile": {
    message: "Ihre Datei wird gelesen\u2026",
    description: "Loading message while parsing file",
  },
  "importer.upload.chooseDifferentFile": {
    message: "Andere Datei wählen",
    description: "Button to select a different file",
  },
  "importer.upload.dragAndDrop": {
    message: "Datei hier ablegen",
    description: "Instructions for drag and drop upload",
  },
  "importer.upload.supportedFormats": {
    message: "Unterstützt CSV, PDF, OFX und Bilddateien bis 10 MB",
    description: "Supported file formats hint",
  },
  "importer.upload.csvRowLimit_one": {
    message: "CSV-Dateien können bis zu {count} Zeile enthalten",
    description:
      "Upload hint: the most rows one CSV import takes, plural form one",
  },
  "importer.upload.csvRowLimit_other": {
    message: "CSV-Dateien können bis zu {count} Zeilen enthalten",
    description:
      "Upload hint: the most rows one CSV import takes, plural form other",
  },
  "importer.upload.chooseFile": {
    message: "Dateien durchsuchen",
    description: "Button to open file picker",
  },
  "importer.upload.csvFormatExample": {
    message: "CSV-Format-Referenz",
    description: "Label for CSV format example section",
  },
  "importer.upload.csvFormatHint": {
    message:
      "Verwenden Sie Spalten für Datum, Beschreibung und Betrag, dazu Empfänger, falls Ihre Datei diese Spalte hat; andere Spalten wie Saldo werden ignoriert. Zeilen über der Kopfzeile, etwa ein Kontoname oder der Auszugszeitraum, werden übersprungen. Die Datumsspalte darf auch Transaction Date, Posting Date, Post Date oder Booking Date heißen. Datumsangaben können als 2026-08-25, 08/25/2026, 25/08/2026, 25.08.2026 oder 25 Aug 2026 geschrieben sein; ob Tag oder Monat zuerst steht, wird aus der Datei gelesen. Negative Werte stehen für Ausgaben. Beträge müssen exakt importiert werden – Werte, die Ziffern verlieren würden, werden markiert, damit Sie sie vor dem Fortfahren kürzen können.",
    description: "Instructions for CSV file format",
  },
  "importer.upload.aiProcessingHint": {
    message:
      "PDFs, OFX-Dateien und Bilder werden automatisch mit KI analysiert — keine manuelle Formatierung nötig.",
    description: "Hint about AI processing for non-CSV files",
  },

  // Parsing Progress
  "importer.parsing.detectingFormat": {
    message: "Dateiformat wird erkannt...",
    description: "Message while detecting file format",
  },
  "importer.parsing.clientParsing": {
    message: "CSV wird auf Ihrem Gerät analysiert...",
    description: "Message during client-side CSV parsing",
  },
  "importer.parsing.serverParsing": {
    message: "Verarbeitung mit KI (dies kann 5-15 Sekunden dauern)...",
    description: "Message during server-side AI parsing",
  },
  "importer.parsing.processing": {
    message: "Wird verarbeitet...",
    description: "Generic processing message",
  },
  "importer.parsing.serverParsingDescription": {
    message:
      "KI wird verwendet, um Transaktionsdaten aus Ihrer Datei zu extrahieren",
    description: "Description of AI parsing process",
  },
  "importer.parsing.clientParsingDescription": {
    message: "Schnelle lokale Verarbeitung für Standard-CSV-Format",
    description: "Description of local CSV parsing",
  },

  // Parse Errors
  "importer.error.uploadDifferentFile": {
    message: "Andere Datei hochladen",
    description: "Button to upload a different file after error",
  },
  "importer.aiOffer.title": {
    message: "Die Spalten dieser CSV-Datei konnten nicht gelesen werden",
    description:
      "Title when a CSV's columns could not be read by the free client parser",
  },
  "importer.aiOffer.description": {
    message:
      "Der Smart Import liest CSV-Dateien mit den Spalten Datum, Beschreibung und Betrag, dazu Empfänger, falls vorhanden, kostenlos. Diese Datei kann stattdessen mit KI gelesen werden, was Ihre KI-Tokens verbraucht.",
    description:
      "Explains the free CSV format and that AI parsing spends AI tokens",
  },
  "importer.aiOffer.reason.malformed": {
    message:
      "Datensatz {record} ist kein gültiges CSV: Ein Anführungszeichen ist nicht geschlossen, oder auf ein schließendes Anführungszeichen folgt Text.",
    description:
      "Why the free reading refused a CSV: a record breaks CSV quoting; {record} is the record's number in the file",
  },
  "importer.aiOffer.reason.columns": {
    message:
      "Die Kopfzeile nennt nicht jede der Spalten Datum, Beschreibung und Betrag genau einmal, oder sie nennt mehr als eine Empfängerspalte.",
    description:
      "Why the free reading refused a CSV: its header lacks a date, description or amount column, names one twice, or names more than one payee column",
  },
  "importer.aiOffer.reason.columnsOnLine": {
    message:
      "Die Kopfzeile in Zeile {line} nennt nicht jede der Spalten Datum, Beschreibung und Betrag genau einmal, oder sie nennt mehr als eine Empfängerspalte.",
    description:
      "Why the free reading refused a CSV: its header row, found below lines it skipped, lacks a date, description or amount column, names one twice, or names more than one payee column; {line} is the header's line number in the file",
  },
  "importer.aiOffer.reason.unknownHeader": {
    message:
      "Zeile {line} sieht wie eine Kopfzeile aus, aber der Smart Import kennt diese Spaltennamen nicht: {columns}.",
    description:
      "Why the free reading refused a CSV: the line above its transactions names columns, but in words Smart Import does not read; {line} is that line's number in the file and {columns} its cells as a list",
  },
  "importer.aiOffer.reason.currencyColumn": {
    message:
      "Die Spalte {column} gibt jeder Zeile eine eigene Währung, aber der kostenlose Import bucht jede Zeile in der einen Währung, die Sie wählen.",
    description:
      "Why the free reading refused a CSV: it has a currency column; {column} is the column's name as the file writes it",
  },
  "importer.aiOffer.reason.directionColumn": {
    message:
      "Die Spalte {column} gibt an, ob jede Zeile eine Belastung oder eine Gutschrift ist, aber der kostenlose Import entnimmt das dem Vorzeichen des Betrags.",
    description:
      "Why the free reading refused a CSV: a column of DEBIT/CREDIT words beside unsigned amounts; {column} is the column's name",
  },
  "importer.aiOffer.reason.unnamedDirectionColumn": {
    message:
      "Spalte {position}, die keinen Namen hat, gibt an, ob jede Zeile eine Belastung oder eine Gutschrift ist, aber der kostenlose Import entnimmt das dem Vorzeichen des Betrags.",
    description:
      "Why the free reading refused a CSV: a column with a blank header holding debit/credit words (such as S/H) beside unsigned amounts; {position} is the column's place in the header, counting from 1",
  },
  "importer.aiOffer.reason.amountColumn": {
    message:
      "Die Spalte {column} enthält einen weiteren Betrag, aber der kostenlose Import nimmt den Betrag jeder Zeile nur aus der Spalte Betrag.",
    description:
      "Why the free reading refused a CSV: a second amount column such as Debit, Credit or Withdrawals; {column} is the column's name",
  },
  "importer.aiOffer.parseWithAi": {
    message: "Mit KI auslesen (verbraucht KI-Tokens)",
    description:
      "Button that parses the unreadable CSV with AI, spending AI tokens",
  },
  "importer.error.aiQuotaReached": {
    message: "Sie haben die KI-Tokens dieses Monats aufgebraucht",
    description:
      "Title when AI parsing of a CSV is refused because the month's AI tokens are used up",
  },
  "importer.error.aiQuotaReachedCsv": {
    message:
      "KI-Auslesen ist ab nächstem Monat oder mit Premium wieder verfügbar. Eine CSV-Datei mit den Spalten Datum, Empfänger, Beschreibung und Betrag wird weiterhin kostenlos importiert.",
    description:
      "Explains when AI parsing returns and that a well-formed CSV still imports for free",
  },
  "importer.error.premiumRequired": {
    message: "Premium-Funktion erforderlich",
    description: "Title for premium required error",
  },
  "importer.error.premiumRequiredDescription": {
    message: "Der aktuelle Dateityp erfordert KI-gestützte Analyse",
    description: "Description of why premium is required",
  },
  "importer.error.upgradeToPlan": {
    message: "Auf {plan} upgraden",
    description:
      "Heading over the paywall's upgrade button; {plan} is the plan the button recommends (the next tier up).",
  },
  "importer.error.upgradePlan": {
    message: "Tarif upgraden",
    description:
      "Heading over the paywall's upgrade button when no higher self-serve plan exists.",
  },
  "importer.error.upgradeDescription": {
    message: "PDF-, OFX- und Bilddateien automatisch mit KI analysieren",
    description: "Description of premium parsing features",
  },
  "importer.error.upgradeNow": {
    message: "Jetzt upgraden",
    description: "Button text to start upgrade process",
  },
  "importer.error.or": {
    message: "Oder",
    description: "Separator between upgrade and CSV options",
  },
  "importer.error.useCsvFormat": {
    message: "CSV-Format verwenden",
    description: "Label for CSV alternative option",
  },
  "importer.error.csvFreeAccess": {
    message:
      "CSV-Dateien können kostenlos ohne Premium-Zugang analysiert werden",
    description: "Description of free CSV parsing",
  },
  "importer.error.downloadCsvExample": {
    message: "CSV-Beispiel herunterladen",
    description: "Button text to download CSV example file",
  },
  "importer.error.failedToParse": {
    message: "Datei konnte nicht analysiert werden",
    description: "Title for parse failure error",
  },
  "importer.error.notUtf8": {
    message: "Datei ist kein UTF-8-Text",
    description: "Title when an uploaded CSV is not UTF-8 text",
  },
  "importer.error.notUtf8Description": {
    message:
      "Diese CSV enthält Zeichen, die kein gültiges UTF-8 sind; ein Import würde Empfänger- und Beschreibungstexte verändern. Speichern Sie sie in Ihrer Bank- oder Tabellen-App erneut als CSV UTF-8 und laden Sie diese Datei hoch.",
    description: "How to re-save a CSV that is not UTF-8 text",
  },
  "importer.error.emptyFile": {
    message: "Diese Datei ist leer",
    description: "Title when an uploaded CSV is empty",
  },
  "importer.error.emptyFileDescription": {
    message:
      "Diese CSV enthält nichts zum Importieren. Exportieren Sie den Kontoauszug erneut bei Ihrer Bank und laden Sie die neue Datei hoch.",
    description: "What to do when an uploaded CSV has nothing in it",
  },
  "importer.error.tooManyRows": {
    message: "Diese Datei hat zu viele Zeilen",
    description: "Title when a CSV has more rows than one import takes",
  },
  "importer.error.tooManyRowsDescription_one": {
    message:
      "Der intelligente Import liest bis zu {count} Zeile aus einer CSV-Datei. Teilen Sie den Kontoauszug in kleinere Dateien auf, etwa eine pro Quartal, und laden Sie diese nacheinander hoch.",
    description:
      "How to import a CSV past the row limit {count}, plural form one",
  },
  "importer.error.tooManyRowsDescription_other": {
    message:
      "Der intelligente Import liest bis zu {count} Zeilen aus einer CSV-Datei. Teilen Sie den Kontoauszug in kleinere Dateien auf, etwa eine pro Quartal, und laden Sie diese nacheinander hoch.",
    description:
      "How to import a CSV past the row limit {count}, plural form other",
  },
  "importer.error.tooManyRowsForAi": {
    message:
      "Die KI kann nicht alle Zeilen dieser Datei in einem Import auflisten. Teilen Sie den Kontoauszug in kleinere Dateien auf, etwa eine pro Monat, und laden Sie diese nacheinander hoch.",
    description:
      "How to import a PDF, OFX or image statement with more rows than AI parsing can return at once; the title is importer.error.tooManyRows",
  },
  "importer.error.unreadableFile": {
    message: "Diese Datei kann nicht gelesen werden",
    description:
      "Title when the server refuses the uploaded file itself, such as an image format the AI cannot read",
  },
  "importer.error.unreadableFileDescription": {
    message:
      "Der intelligente Import kann diese Datei nicht als Kontoauszug lesen. Laden Sie einen CSV-, PDF- oder OFX-Export Ihrer Bank hoch, oder speichern Sie ein Foto des Kontoauszugs als JPEG oder PNG und laden Sie dieses hoch.",
    description:
      "What to upload instead when the server refuses the file itself; trying again would not help",
  },
  "importer.error.serverError": {
    message:
      "Bei der Verarbeitung Ihrer Datei ist ein Serverfehler aufgetreten. Bitte versuchen Sie es in einigen Sekunden erneut.",
    description: "Description of server error",
  },
  // Preview Table
  "importer.preview.title": {
    message: "Vorschau der importierten Daten",
    description: "Title for preview table",
  },
  "importer.preview.description": {
    message:
      "Überprüfen Sie die analysierten Transaktionen vor der Konfiguration der Konten",
    description: "Description for preview table",
  },
  "importer.preview.validCount": {
    message: "{count} gültig",
    description: "Badge label for valid transaction count ({count} rows)",
  },
  "importer.preview.validCount_one": {
    message: "{count} gültig",
    description:
      "Badge label for valid transaction count, plural form for count category one",
  },
  "importer.preview.validCount_other": {
    message: "{count} gültig",
    description:
      "Badge label for valid transaction count, plural form for count category other",
  },
  "importer.preview.errorsCount": {
    message: "{count} Fehler",
    description: "Badge label for error transaction count ({count} rows)",
  },
  "importer.preview.errorsCount_one": {
    message: "{count} Fehler",
    description:
      "Badge label for error transaction count, plural form for count category one",
  },
  "importer.preview.errorsCount_other": {
    message: "{count} Fehler",
    description:
      "Badge label for error transaction count, plural form for count category other",
  },
  "importer.preview.errorsListedFirst": {
    message: "Zeilen mit Fehlern werden zuerst angezeigt.",
    description: "Note above a Preview of several pages",
  },
  "importer.preview.row": {
    message: "Zeile",
    description: "Table header for row number column",
  },
  "importer.preview.fieldError": {
    message: "{field}: {message}",
    description:
      "Invalid preview row diagnostic: the localized column label, then its validation message",
  },
  "importer.configure.alreadyInLedger": {
    message: "Bereits am {date} im Hauptbuch",
    description:
      "Shown under an import row that matches an existing transaction on the same day, source account, amount and currency; {date} is the row's date",
  },
  "importer.configure.duplicatesFound_one": {
    message:
      "{count} Zeile entspricht einem Eintrag, der bereits im Hauptbuch steht, und wurde abgewählt. Wählen Sie sie aus, um sie trotzdem zu importieren.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_other": {
    message:
      "{count} Zeilen entsprechen Einträgen, die bereits im Hauptbuch stehen, und wurden abgewählt. Wählen Sie sie aus, um sie trotzdem zu importieren.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.maybeInLedger_one": {
    message:
      "{count} ausgewählte Transaktion ist vielleicht schon in Ihrem Hauptbuch",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_other": {
    message:
      "{count} ausgewählte Transaktionen sind vielleicht schon in Ihrem Hauptbuch",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.notCheckedDescription": {
    message:
      "Ihr Hauptbuch konnte nicht geprüft werden. Versuchen Sie es in einem Moment noch einmal. Wenn Sie trotzdem importieren, zählt doppelt, was schon in Ihrem Hauptbuch ist.",
    description:
      "What the question beside Import says when the ledger did not answer whether it has the selected rows. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.stillOpenDescription": {
    message:
      "Ein früherer Import hat keine Antwort erhalten, und seine Transaktionen kommen vielleicht noch hinzu. Versuchen Sie es in einem Moment noch einmal. Wenn Sie trotzdem importieren, zählt doppelt, was noch hinzukommt.",
    description:
      "What the question beside Import (importer.configure.maybeInLedger) says when an earlier import of some of the selected rows got no answer and the ledger does not show them yet. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.importAnyway": {
    message: "Trotzdem importieren",
    description:
      "Button that imports all selected rows, also those that were not checked against the ledger",
  },
  "importer.configure.importAnywayHint": {
    message:
      "Wenn die Transaktionen so stimmen, können Sie sie trotzdem importieren.",
    description:
      "Follows common.errors.wouldBreakLedger beside Import, where the ledger refused the transactions for errors they would add. The button importer.configure.importAnyway follows",
  },
  "importer.configure.notChecked": {
    message: "Nicht mit Ihrem Hauptbuch abgeglichen",
    description:
      "Mark on an import row (a transaction) of which the ledger did not say whether it has it, in place of importer.configure.alreadyInLedger",
  },
  "importer.configure.sourceOpensAfterRow": {
    message:
      "{account} wird erst am {openedAt} eröffnet, nach Zeile {row} ({date}).",
    description:
      "Shown under Source Account when the ledger opens it after a selected row's date; {openedAt} is its open date, {row} the row number and {date} that row's date",
  },
  "importer.configure.sourceClosedBeforeRow": {
    message:
      "{account} wurde am {closedAt} geschlossen, vor Zeile {row} ({date}).",
    description:
      "Shown under Source Account when the ledger closed it before a selected row's date; {closedAt} is its close date, {row} the row number and {date} that row's date",
  },
  "importer.preview.date": {
    message: "Datum",
    description: "Table header for date column",
  },
  "importer.preview.payee": {
    message: "Zahlungsempfänger",
    description: "Table header for payee column",
  },
  "importer.preview.description_column": {
    message: "Beschreibung",
    description: "Table header for description column",
  },
  "importer.preview.amount": {
    message: "Betrag",
    description: "Table header for amount column",
  },
  "importer.preview.noData": {
    message: "Keine Daten zum Anzeigen",
    description: "Empty state message when no transactions",
  },
  "importer.preview.validationErrorsTitle": {
    message: "Validierungsfehler gefunden",
    description: "Alert title for validation errors",
  },
  "importer.preview.skippedLines": {
    message: "{count} Zeilen über der Kopfzeile wurden übersprungen.",
    description:
      "Preview notice: the file's header row was below its first line, and this many lines of text above it (an account name, a statement period, Excel's sep= line) were left out of the rows ({count} lines)",
  },
  "importer.preview.skippedLines_one": {
    message: "{count} Zeile über der Kopfzeile wurde übersprungen.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category one",
  },
  "importer.preview.skippedLines_other": {
    message: "{count} Zeilen über der Kopfzeile wurden übersprungen.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category other",
  },
  "importer.preview.recordWidthError": {
    message:
      "Dieser Datensatz hat eine andere Anzahl von Feldern als die Spalten der Datei. Löschen Sie die Zeile oder korrigieren Sie die Datei und laden Sie sie erneut hoch.",
    description:
      "Shown on a preview row whose CSV record has more or fewer fields than the file's header (four without one); editing its cells cannot fix it",
  },
  "importer.preview.dateOrder.dayFirst": {
    message:
      "Kein Datum in dieser Datei hat einen Tag größer als 12, daher wurden die Datumsangaben mit dem Tag zuerst gelesen: {example} bedeutet {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.monthFirst": {
    message:
      "Kein Datum in dieser Datei hat einen Tag größer als 12, daher wurden die Datumsangaben mit dem Monat zuerst gelesen: {example} bedeutet {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.readDayFirst": {
    message: "Tag zuerst lesen",
    description: "Button that re-reads the file's dates with the day first",
  },
  "importer.preview.dateOrder.readMonthFirst": {
    message: "Monat zuerst lesen",
    description: "Button that re-reads the file's dates with the month first",
  },
  "importer.preview.validationErrorsMessage": {
    message:
      "Einige Zeilen haben Validierungsfehler. Bitte korrigieren Sie diese, bevor Sie fortfahren, oder sie werden beim Import übersprungen.",
    description: "Alert message explaining validation errors",
  },
  "importer.preview.uploadDifferentFile": {
    message: "Andere Datei hochladen",
    description: "Button to go back to upload step",
  },
  "importer.preview.continueToConfig": {
    message: "Weiter zur Konfiguration",
    description: "Button to proceed to configuration step",
  },
  "importer.preview.dateFormat": {
    message: "JJJJ-MM-TT",
    description: "Placeholder for date input format",
  },
  "importer.preview.payeePlaceholder": {
    message: "Name des Zahlungsempfängers",
    description: "Placeholder for payee input",
  },
  "importer.preview.descriptionPlaceholder": {
    message: "Beschreibung",
    description: "Placeholder for description input",
  },
  "importer.preview.amountPlaceholder": {
    message: "0.00",
    description: "Placeholder for amount input",
  },
  "importer.preview.clickToEdit": {
    message: "Zum Bearbeiten klicken",
    description: "Placeholder text for editable cells",
  },
  "importer.preview.multilineHint": {
    message: "Enter speichert. Shift+Enter fügt eine Zeile hinzu.",
    description:
      "Hint under a multiline editable cell explaining the commit shortcut",
  },
  "importer.preview.actions": {
    message: "Aktionen",
    description: "Table header for actions column",
  },
  "importer.preview.deleteRow": {
    message: "Zeile {row} löschen",
    description: "Aria label for delete row button",
  },
  "importer.preview.emptyFileTitle": {
    message: "Keine Transaktionen gefunden",
    description: "Title when file is parsed but contains no data",
  },
  "importer.preview.emptyFileDescription": {
    message:
      "Die Datei wurde erfolgreich analysiert, aber es wurden keine Transaktionsdaten gefunden. Bitte überprüfen Sie Ihre Datei und versuchen Sie es erneut.",
    description: "Description when file is parsed but contains no data",
  },
  "importer.preview.retryUpload": {
    message: "Andere Datei versuchen",
    description: "Button text to retry file upload",
  },

  // Configure Step
  "importer.configure.title": {
    message: "Import-Einstellungen konfigurieren",
    description: "Title for configuration step",
  },
  "importer.configure.description": {
    message:
      "Legen Sie das Quellkonto und die Währung für alle Transaktionen fest und weisen Sie dann Zielkonten für jede Zeile zu",
    description: "Description for configuration step",
  },
  "importer.configure.sourceAccount": {
    message: "Quellkonto",
    description: "Label for source account field",
  },
  "importer.configure.sourceAccountPlaceholder": {
    message: "Quellkonto auswählen...",
    description: "Placeholder for source account selector",
  },
  "importer.configure.sourceAccountHint": {
    message: "Das Bankkonto, von dem diese Transaktionen stammen",
    description: "Hint text for source account field",
  },
  "importer.configure.purchasesPositive": {
    message: "Diese Datei führt Käufe als positive Beträge auf",
    description:
      "Label of a switch under Source Account, shown for a credit card or other liability account: the uploaded file writes a purchase as 40.00 instead of -40.00",
  },
  "importer.configure.purchasesPositiveHint": {
    message:
      "Wenn Sie dies einschalten, kehrt sich das Vorzeichen jedes Betrags um, sodass ein Kauf Ihre Schuld erhöht.",
    description:
      "Hint under the switch 'This file lists purchases as positive amounts'",
  },
  "importer.configure.looksReversed": {
    message:
      "Die Vorzeichen wirken vertauscht. Sind unten die Käufe positiv oder die Zahlungen negativ? Dann schalten Sie dies ein.",
    description:
      "Question under the switch 'This file lists purchases as positive amounts' when the rows look signed the other way round; 'below' is the table of rows",
  },
  "importer.configure.currency": {
    message: "Währung",
    description: "Label for currency field",
  },
  "importer.configure.currencyHint": {
    message: "Währung für alle Transaktionen",
    description: "Hint text for currency field",
  },
  "importer.configure.currencyConflict_one": {
    message:
      "{count} Zeile ({rows}) ist in {symbol} ({currencies}) angegeben, dieser Import würde sie aber als {currency} buchen.",
    description:
      "Import refusal: a selected row's amount carries a currency symbol that is not the chosen import currency. {count} is 1, {rows} the row number, {symbol} the symbol from the bank file (€, £…), {currencies} the currencies it can mean, {currency} the selected currency code",
  },
  "importer.configure.currencyConflict_other": {
    message:
      "{count} Zeilen ({rows}) sind in {symbol} ({currencies}) angegeben, dieser Import würde sie aber als {currency} buchen.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_one": {
    message:
      "{count} Zeile ({rows}) ist in {code} angegeben, dieser Import würde sie aber als {currency} buchen.",
    description:
      "Import refusal: a selected row's amount carries an ISO currency code beside the number, as mBank's -1 234,56 PLN does, and it is not the chosen import currency. {count} is 1, {rows} the row number, {code} the code from the bank file (EUR, PLN…), {currency} the selected currency code",
  },
  "importer.configure.currencyCodeConflict_other": {
    message:
      "{count} Zeilen ({rows}) sind in {code} angegeben, dieser Import würde sie aber als {currency} buchen.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.headerCurrencyConflict": {
    message:
      "Laut Kopfzeile der Spalte {column} sind ihre Beträge in {headerCurrency} angegeben, dieser Import würde sie aber als {currency} buchen.",
    description:
      "Import refusal: the bank file's amount column names its currency in its header, as N26's Amount (EUR) does, and the chosen import currency is another. {column} is the column's name as the file writes it, {headerCurrency} the currency its code names, or the currencies its symbol (€, £…) can mean as a localized or-list, {currency} the selected currency code",
  },
  "importer.configure.currencyConflictRemedy": {
    message:
      "Ein Import bucht nur eine Währung. Wählen Sie die Währung dieser Zeilen oder heben Sie ihre Auswahl auf und importieren Sie sie separat. Es wurde nichts importiert.",
    description:
      "How to resolve a currency conflict before importing: no conversion happens, so the user picks the matching currency or splits the file",
  },
  "importer.configure.assignTargetAccounts": {
    message: "Zielkonten zuweisen",
    description: "Heading for account mapping section",
  },
  "importer.configure.back": {
    message: "Zurück",
    description: "Button to go back to previous step",
  },
  "importer.configure.importing": {
    message: "Wird importiert...",
    description: "Button text while importing",
  },
  "importer.configure.importButton": {
    message: "{count} Transaktionen importieren",
    description:
      "Button text to import transactions with count (base key for pluralization)",
  },
  "importer.configure.importButton_one": {
    message: "{count} Transaktion importieren",
    description: "Button text to import single transaction with count",
  },
  "importer.configure.importButton_other": {
    message: "{count} Transaktionen importieren",
    description: "Button text to import multiple transactions with count",
  },
  "importer.configure.partiallyImported_one": {
    message:
      "Die erste {count} Transaktion wurde importiert und ist nicht mehr ausgewählt. Der Rest wurde nicht importiert: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form one",
  },
  "importer.configure.partiallyImported_other": {
    message:
      "Die ersten {count} Transaktionen wurden importiert und sind nicht mehr ausgewählt. Der Rest wurde nicht importiert: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form other",
  },
  "importer.configure.partiallyUnconfirmed_one": {
    message:
      "Die erste {count} Transaktion wurde importiert und ist nicht mehr ausgewählt. Der Rest ist nicht bestätigt: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form one",
  },
  "importer.configure.partiallyUnconfirmed_other": {
    message:
      "Die ersten {count} Transaktionen wurden importiert und sind nicht mehr ausgewählt. Der Rest ist nicht bestätigt: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form other",
  },
  "importer.configure.unconfirmedTitle": {
    message: "Import nicht bestätigt",
    description:
      "Title of the message beside Import when no answer came back, so that the transactions may or may not be in the ledger",
  },
  "importer.configure.importUnconfirmed": {
    message:
      "Möglicherweise wurden die Transaktionen trotzdem hinzugefügt. Prüfen Sie das Journal, bevor Sie sie erneut importieren.",
    description:
      "Follows the reason an import failed when no answer came back from the ledger, so that the transactions may have been added. Shown beside Import, also alone",
  },
  "importer.configure.landedAfterAll": {
    message:
      "Der Import hat keine Antwort erhalten, aber die gekennzeichneten Zeilen stehen in Ihrem Hauptbuch.",
    description:
      "Takes the place of importer.configure.unconfirmedTitle and its text once the ledger shows the transactions of that import. The marks on the rows are importer.configure.alreadyInLedger, and the rows are no longer selected: avoid a word that also means selected",
  },
  "importer.configure.sourceAccountRequired": {
    message: "Quellkonto ist erforderlich",
    description: "Validation error for missing source account",
  },
  "importer.configure.currencyRequired": {
    message: "Währung ist erforderlich",
    description: "Validation error for missing currency",
  },
  "importer.configure.atLeastOneTransaction": {
    message: "Mindestens eine Transaktion ist erforderlich",
    description: "Validation error when no transactions",
  },
  "importer.configure.allSelectedNeedAccount": {
    message: "Alle ausgewählten Transaktionen müssen ein Zielkonto haben",
    description: "Validation error for selected transactions without account",
  },
  "importer.configure.atLeastOneSelected": {
    message: "Mindestens eine Transaktion muss ausgewählt sein",
    description: "Validation error when no transactions selected",
  },

  // Account Mapping Table
  "importer.accountMapping.searchPlaceholder": {
    message: "Nach Beschreibung suchen...",
    description: "Placeholder for search input",
  },
  "importer.accountMapping.filterByAmount": {
    message: "Nach Betrag filtern",
    description: "Placeholder for amount filter",
  },
  "importer.accountMapping.allAmounts": {
    message: "Alle Beträge",
    description: "Filter option for all amounts",
  },
  "importer.accountMapping.positiveOnly": {
    message: "Null oder positiv",
    description:
      "Filter option for amounts of zero or more: zero amounts are included, negative ones are not",
  },
  "importer.accountMapping.negativeOnly": {
    message: "Nur negative",
    description: "Filter option for negative amounts",
  },
  "importer.accountMapping.selectAll": {
    message: "Alle sichtbaren Zeilen auswählen",
    description: "Aria label for select all checkbox",
  },
  "importer.accountMapping.targetAccount": {
    message: "Zielkonto",
    description: "Table header for target account column",
  },
  "importer.accountMapping.categorizing": {
    message: "Wird kategorisiert...",
    description: "Button text while AI is categorizing",
  },
  "importer.accountMapping.aiFill": {
    message: "KI-Ausfüllung",
    description: "Button text for AI categorization",
  },
  "importer.accountMapping.noMatch": {
    message: "Keine Transaktionen entsprechen Ihren Filtern",
    description: "Empty state when filters return no results",
  },
  "importer.accountMapping.noConfigure": {
    message: "Keine Transaktionen zu konfigurieren",
    description: "Empty state when no transactions available",
  },
  "importer.accountMapping.selectTransaction": {
    message: "Transaktion auswählen",
    description:
      "Aria label for transaction checkbox (number will be appended)",
  },
  "importer.accountMapping.selectAccountPlaceholder": {
    message: "Konto auswählen...",
    description: "Placeholder for account selector",
  },
  "importer.accountMapping.requiredForSelected": {
    message: "Erforderlich für ausgewählte Zeilen",
    description: "Validation error for missing target account",
  },
  "importer.accountMapping.missingAccountAlert": {
    message:
      "{count} Transaktionen fehlen Zielkonten. Bitte weisen Sie allen ausgewählten Zeilen Zielkonten zu, bevor Sie importieren.",
    description:
      "Alert message for transactions missing target accounts (base key for pluralization)",
  },
  "importer.accountMapping.missingAccountAlert_one": {
    message:
      "{count} Transaktion fehlt ein Zielkonto. Bitte weisen Sie allen ausgewählten Zeilen Zielkonten zu, bevor Sie importieren.",
    description: "Alert message for single transaction missing target account",
  },
  "importer.accountMapping.missingAccountAlert_other": {
    message:
      "{count} Transaktionen fehlen Zielkonten. Bitte weisen Sie allen ausgewählten Zeilen Zielkonten zu, bevor Sie importieren.",
    description:
      "Alert message for multiple transactions missing target accounts",
  },
  "importer.accountMapping.unavailableAccountAlert_one": {
    message:
      "{count} Zeile verwendet ein Konto, auf das das Hauptbuch an ihrem Datum nicht buchen kann. Ändern Sie das Konto oder heben Sie die Auswahl der Zeile auf, bevor Sie importieren.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_other": {
    message:
      "{count} Zeilen verwenden Konten, auf die das Hauptbuch an ihrem Datum nicht buchen kann. Ändern Sie die Konten oder heben Sie die Auswahl der Zeilen auf, bevor Sie importieren.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.aiSuccess": {
    message: "KI-Kategorisierung abgeschlossen!",
    description: "Toast title for successful AI categorization",
  },
  "importer.accountMapping.aiSuccessDescription": {
    message: "{count} Transaktionen erfolgreich kategorisiert",
    description:
      "Toast description for AI categorization (base key for pluralization)",
  },
  "importer.accountMapping.aiSuccessDescription_one": {
    message: "{count} Transaktion erfolgreich kategorisiert",
    description: "Toast description for single transaction categorization",
  },
  "importer.accountMapping.aiSuccessDescription_other": {
    message: "{count} Transaktionen erfolgreich kategorisiert",
    description: "Toast description for multiple transactions categorization",
  },
  "importer.accountMapping.aiNoneApplied": {
    message: "Kein Vorschlag war sicher genug, um ein Zielkonto auszufüllen.",
    description:
      "Toast description when AI Fill completed but no suggestion was confident enough to fill a target",
  },
  "importer.accountMapping.aiFailed": {
    message: "KI-Kategorisierung fehlgeschlagen",
    description: "Toast title for failed AI categorization",
  },

  // Importing Step
  "importer.importing.title": {
    message: "Transaktionen werden importiert...",
    description: "Title shown during import process",
  },
  "importer.importing.description": {
    message:
      "Bitte warten Sie, während wir Ihre Transaktionen zum Hauptbuch hinzufügen",
    description: "Description shown during import process",
  },

  // Finish Step
  "importer.finish.successTitle": {
    message: "Import erfolgreich!",
    description: "Title for successful import",
  },
  "importer.finish.successMessage": {
    message: "{count} Transaktionen erfolgreich importiert",
    description:
      "Success message for transactions with count (base key for pluralization)",
  },
  "importer.finish.successMessage_one": {
    message: "{count} Transaktion erfolgreich importiert",
    description: "Success message for single transaction with count",
  },
  "importer.finish.successMessage_other": {
    message: "{count} Transaktionen erfolgreich importiert",
    description: "Success message for multiple transactions with count",
  },
  "importer.finish.viewJournal": {
    message: "Journal anzeigen",
    description: "Button to view journal after import",
  },
  "importer.finish.importMore": {
    message: "Mehr importieren",
    description: "Button to import more transactions",
  },
  "importer.finish.failedTitle": {
    message: "Import fehlgeschlagen",
    description: "Title for failed import",
  },
  "importer.finish.failedMessage": {
    message: "Beim Importieren von Transaktionen ist ein Fehler aufgetreten",
    description: "Default error message for failed import",
  },
  "page.importer.title": {
    message: "Intelligenter Import",
    description: "Page title for the importer page",
  },
  "importer.preview.editCellLabel": {
    message: "Bearbeiten Sie {field}, Zeile {row}. Aktueller Wert: {value}",
    description: "Accessible label for an editable import cell",
  },
  "importer.preview.editFieldLabel": {
    message: "{field}, Zeile {row}",
    description: "Accessible label for the open editor of an import cell",
  },
  "importer.validation.dateRequired": {
    message: "Datum ist erforderlich",
    description: "Validation error for a missing import date",
  },
  "importer.validation.invalidDateFormat": {
    message: "Ungültiges Datumsformat. Voraussichtlich JJJJ-MM-TT",
    description: "Validation error for an invalid import date",
  },
  "importer.validation.dateMixedOrder": {
    message:
      "Diese Spalte enthält Datumsangaben mit dem Tag zuerst ({dayFirst}) und mit dem Monat zuerst ({monthFirst}). Geben Sie dieses Datum als JJJJ-MM-TT ein, oder verwenden Sie in der Datei eine einzige Reihenfolge und laden Sie sie erneut hoch.",
    description:
      "Validation error when a date column proves both day-first and month-first order; {dayFirst} and {monthFirst} are dates from the file proving each",
  },
  "importer.validation.invalidDateValue": {
    message: "Dieses Datum gibt es im Kalender nicht. Prüfen Sie Monat und Tag",
    description:
      "Validation error when a date is written YYYY-MM-DD but is not a calendar day, such as 2026-02-30",
  },
  "importer.validation.payeeRequired": {
    message: "Zahlungsempfänger ist erforderlich",
    description: "Validation error for a missing import payee",
  },
  "importer.validation.descriptionRequired": {
    message: "Beschreibung ist erforderlich",
    description: "Validation error for a missing import description",
  },
  "importer.validation.amountRequired": {
    message: "Betrag ist erforderlich",
    description: "Validation error for a missing import amount",
  },
  "importer.validation.amountInvalid": {
    message: "Betrag muss eine gültige Zahl sein",
    description: "Validation error for an invalid import amount",
  },
  "importer.validation.amountMixedDecimals": {
    message:
      "Diese Spalte mischt Dezimalpunkte (1,234.56) und Dezimalkommas (1.234,56). Verwenden Sie eine Schreibweise pro Spalte.",
    description:
      "Validation error when an import amount column mixes point and comma decimal marks",
  },
  "importer.validation.amountUnsupportedPrecision": {
    message:
      "Dieser Betrag kann nicht exakt importiert werden — kürzen Sie ihn, damit jede Ziffer erhalten bleibt",
    description:
      "Validation error when Number conversion would change the exact decimal value",
  },
};

export default deImporter;
