export interface TranslationEntry {
  message: string;
  description: string;
}

const nlImporter: Record<string, TranslationEntry> = {
  "importer.access.signedOut": {
    message: "Meld je aan om transacties in dit grootboek te importeren.",
    description: "Explanation when a signed-out visitor opens the importer",
  },
  "importer.access.title": {
    message: "Importeren niet beschikbaar",
    description: "Title when the importer cannot be used",
  },
  "importer.access.readOnly": {
    message:
      "Je hebt alleen leestoegang tot dit grootboek. Voor het importeren van transacties heb je schrijftoegang nodig. Je kunt het journaal, de bestanden en de query’s blijven bekijken.",
    description: "Explanation when the user cannot write to the ledger",
  },
  "importer.access.unresolved": {
    message:
      "Schrijftoegang kon niet worden bevestigd. Importeren is niet beschikbaar totdat je grootboekrechten zijn vastgesteld.",
    description: "Explanation when ledger write permissions are unavailable",
  },
  // Premium Banner

  // File Upload
  "importer.upload.fileSizeError": {
    message:
      "Dit bestand overschrijdt de limiet van 10 MB. Probeer een kleiner bestand.",
    description: "Error message when file size exceeds limit",
  },
  "importer.upload.unsupportedFormatError": {
    message:
      "Dit bestandstype wordt niet ondersteund. Gebruik een CSV-, PDF-, OFX- of afbeeldingsbestand (JPEG, PNG, GIF, WebP).",
    description: "Error message for unsupported file format",
  },
  "importer.upload.unsupportedImageError": {
    message:
      "{format}-afbeeldingen kunnen niet worden gelezen. Sla de afbeelding op of exporteer hem als JPEG of PNG en upload dat bestand.",
    description:
      "Refusal of an image the AI parser cannot read, such as an iPhone photo; {format} is its format such as HEIC, TIFF or SVG",
  },
  "importer.upload.spreadsheetFormatError": {
    message:
      "Spreadsheetbestanden ({extension}) worden nog niet ondersteund. Sla het blad in je spreadsheet-app op of exporteer het als CSV UTF-8 en upload dat bestand.",
    description:
      "Refusal of a spreadsheet upload, with how to save it as CSV; {extension} is the file's extension such as .xlsx",
  },
  "importer.upload.parsingFile": {
    message: "Je bestand wordt gelezen\u2026",
    description: "Loading message while parsing file",
  },
  "importer.upload.chooseDifferentFile": {
    message: "Kies een ander bestand",
    description: "Button to select a different file",
  },
  "importer.upload.dragAndDrop": {
    message: "Laat je bestand hier vallen",
    description: "Instructions for drag and drop upload",
  },
  "importer.upload.supportedFormats": {
    message: "Ondersteunt CSV, PDF, OFX en afbeeldingen tot 10 MB",
    description: "Supported file formats hint",
  },
  "importer.upload.csvRowLimit_one": {
    message: "CSV-bestanden mogen maximaal {count} rij bevatten",
    description:
      "Upload hint: the most rows one CSV import takes, plural form one",
  },
  "importer.upload.csvRowLimit_other": {
    message: "CSV-bestanden mogen maximaal {count} rijen bevatten",
    description:
      "Upload hint: the most rows one CSV import takes, plural form other",
  },
  "importer.upload.chooseFile": {
    message: "Bestanden bladeren",
    description: "Button to open file picker",
  },
  "importer.upload.csvFormatExample": {
    message: "CSV-formaat referentie",
    description: "Label for CSV format example section",
  },
  "importer.upload.csvFormatHint": {
    message:
      "Gebruik kolommen voor Datum, Omschrijving en Bedrag, en Begunstigde als je bestand die heeft; andere kolommen, zoals Saldo, worden genegeerd. Regels boven de kopregel, zoals een rekeningnaam of afschriftperiode, worden overgeslagen. De datumkolom mag ook Transaction Date, Posting Date, Post Date of Booking Date heten. Datums kunnen als 2026-08-25, 08/25/2026, 25/08/2026, 25.08.2026 of 25 Aug 2026 geschreven zijn; of de dag of de maand eerst komt, wordt uit het bestand afgeleid. Negatieve waarden staan voor uitgaven. Bedragen moeten exact worden geïmporteerd — waarden die cijfers zouden verliezen, worden gemarkeerd zodat je ze kunt inkorten voordat je verdergaat.",
    description: "Instructions for CSV file format",
  },
  "importer.upload.aiProcessingHint": {
    message:
      "PDF's, OFX-bestanden en afbeeldingen worden automatisch geanalyseerd met AI — geen handmatige opmaak nodig.",
    description: "Hint about AI processing for non-CSV files",
  },

  // Parsing Progress
  "importer.parsing.detectingFormat": {
    message: "Bestandsformaat detecteren...",
    description: "Message while detecting file format",
  },
  "importer.parsing.clientParsing": {
    message: "CSV wordt geanalyseerd op je apparaat...",
    description: "Message during client-side CSV parsing",
  },
  "importer.parsing.serverParsing": {
    message: "Verwerken met AI (dit kan 5-15 seconden duren)...",
    description: "Message during server-side AI parsing",
  },
  "importer.parsing.processing": {
    message: "Verwerken...",
    description: "Generic processing message",
  },
  "importer.parsing.serverParsingDescription": {
    message: "AI gebruiken om transactiegegevens uit je bestand te extraheren",
    description: "Description of AI parsing process",
  },
  "importer.parsing.clientParsingDescription": {
    message: "Snelle lokale verwerking voor standaard CSV-formaat",
    description: "Description of local CSV parsing",
  },

  // Parse Errors
  "importer.error.uploadDifferentFile": {
    message: "Upload een ander bestand",
    description: "Button to upload a different file after error",
  },
  "importer.aiOffer.title": {
    message: "We konden de kolommen van deze CSV niet lezen",
    description:
      "Title when a CSV's columns could not be read by the free client parser",
  },
  "importer.aiOffer.description": {
    message:
      "Slim importeren leest CSV-bestanden met de kolommen Datum, Omschrijving en Bedrag, en eventueel Begunstigde, gratis. Dit bestand kan in plaats daarvan met AI worden gelezen, wat je AI-tokens verbruikt.",
    description:
      "Explains the free CSV format and that AI parsing spends AI tokens",
  },
  "importer.aiOffer.reason.malformed": {
    message:
      "Record {record} is geen geldige CSV: een aanhalingsteken wordt niet gesloten, of er staat tekst na een sluitend aanhalingsteken.",
    description:
      "Why the free reading refused a CSV: a record breaks CSV quoting; {record} is the record's number in the file",
  },
  "importer.aiOffer.reason.columns": {
    message:
      "De kopregel noemt niet elk van de kolommen Datum, Omschrijving en Bedrag precies één keer, of noemt meer dan één kolom Begunstigde.",
    description:
      "Why the free reading refused a CSV: its header lacks a date, description or amount column, names one twice, or names more than one payee column",
  },
  "importer.aiOffer.reason.columnsOnLine": {
    message:
      "De kopregel op regel {line} noemt niet elk van de kolommen Datum, Omschrijving en Bedrag precies één keer, of noemt meer dan één kolom Begunstigde.",
    description:
      "Why the free reading refused a CSV: its header row, found below lines it skipped, lacks a date, description or amount column, names one twice, or names more than one payee column; {line} is the header's line number in the file",
  },
  "importer.aiOffer.reason.unknownHeader": {
    message:
      "Regel {line} lijkt een kopregel, maar Slim importeren kent deze kolomnamen niet: {columns}.",
    description:
      "Why the free reading refused a CSV: the line above its transactions names columns, but in words Smart Import does not read; {line} is that line's number in the file and {columns} its cells as a list",
  },
  "importer.aiOffer.reason.currencyColumn": {
    message:
      "De kolom {column} geeft elke rij een eigen valuta, maar het gratis importeren boekt elke rij in de ene valuta die je kiest.",
    description:
      "Why the free reading refused a CSV: it has a currency column; {column} is the column's name as the file writes it",
  },
  "importer.aiOffer.reason.directionColumn": {
    message:
      "De kolom {column} geeft aan of elke rij een debet of een credit is, maar het gratis importeren haalt dat uit het teken van elk bedrag.",
    description:
      "Why the free reading refused a CSV: a column of DEBIT/CREDIT words beside unsigned amounts; {column} is the column's name",
  },
  "importer.aiOffer.reason.unnamedDirectionColumn": {
    message:
      "Kolom {position}, die geen naam heeft, geeft aan of elke rij een debet of een credit is, maar het gratis importeren haalt dat uit het teken van elk bedrag.",
    description:
      "Why the free reading refused a CSV: a column with a blank header holding debit/credit words (such as S/H) beside unsigned amounts; {position} is the column's place in the header, counting from 1",
  },
  "importer.aiOffer.reason.amountColumn": {
    message:
      "De kolom {column} bevat nog een bedrag, maar het gratis importeren haalt het bedrag van elke rij alleen uit de kolom Bedrag.",
    description:
      "Why the free reading refused a CSV: a second amount column such as Debit, Credit or Withdrawals; {column} is the column's name",
  },
  "importer.aiOffer.parseWithAi": {
    message: "Met AI uitlezen (verbruikt AI-tokens)",
    description:
      "Button that parses the unreadable CSV with AI, spending AI tokens",
  },
  "importer.error.aiQuotaReached": {
    message: "Je hebt de AI-tokens van deze maand verbruikt",
    description:
      "Title when AI parsing of a CSV is refused because the month's AI tokens are used up",
  },
  "importer.error.aiQuotaReachedCsv": {
    message:
      "Uitlezen met AI is volgende maand of met Premium weer beschikbaar. Een CSV met de kolommen Datum, Begunstigde, Omschrijving en Bedrag wordt nog steeds gratis geïmporteerd.",
    description:
      "Explains when AI parsing returns and that a well-formed CSV still imports for free",
  },
  "importer.error.premiumRequired": {
    message: "Premiumfunctie vereist",
    description: "Title for premium required error",
  },
  "importer.error.premiumRequiredDescription": {
    message: "Het huidige bestandstype vereist AI-analyse",
    description: "Description of why premium is required",
  },
  "importer.error.upgradeToPlan": {
    message: "Upgrade naar {plan}",
    description:
      "Heading over the paywall's upgrade button; {plan} is the plan the button recommends (the next tier up).",
  },
  "importer.error.upgradePlan": {
    message: "Upgrade je abonnement",
    description:
      "Heading over the paywall's upgrade button when no higher self-serve plan exists.",
  },
  "importer.error.upgradeDescription": {
    message: "Analyseer PDF-, OFX- en afbeeldingsbestanden automatisch met AI",
    description: "Description of premium parsing features",
  },
  "importer.error.upgradeNow": {
    message: "Nu upgraden",
    description: "Button text to start upgrade process",
  },
  "importer.error.or": {
    message: "Of",
    description: "Separator between upgrade and CSV options",
  },
  "importer.error.useCsvFormat": {
    message: "Gebruik CSV-formaat",
    description: "Label for CSV alternative option",
  },
  "importer.error.csvFreeAccess": {
    message:
      "CSV-bestanden kunnen gratis worden geanalyseerd zonder premiumtoegang",
    description: "Description of free CSV parsing",
  },
  "importer.error.downloadCsvExample": {
    message: "Download CSV-voorbeeld",
    description: "Button text to download CSV example file",
  },
  "importer.error.failedToParse": {
    message: "Kon bestand niet analyseren",
    description: "Title for parse failure error",
  },
  "importer.error.notUtf8": {
    message: "Bestand is geen UTF-8-tekst",
    description: "Title when an uploaded CSV is not UTF-8 text",
  },
  "importer.error.notUtf8Description": {
    message:
      "Deze CSV bevat tekens die geen geldige UTF-8 zijn, dus importeren zou de tekst van begunstigden en omschrijvingen veranderen. Sla het bestand opnieuw op als CSV UTF-8 vanuit je bank of spreadsheet-app en upload dat bestand.",
    description: "How to re-save a CSV that is not UTF-8 text",
  },
  "importer.error.emptyFile": {
    message: "Dit bestand is leeg",
    description: "Title when an uploaded CSV is empty",
  },
  "importer.error.emptyFileDescription": {
    message:
      "Deze CSV bevat niets om te importeren. Exporteer het afschrift opnieuw bij je bank en upload het nieuwe bestand.",
    description: "What to do when an uploaded CSV has nothing in it",
  },
  "importer.error.tooManyRows": {
    message: "Dit bestand heeft te veel rijen",
    description: "Title when a CSV has more rows than one import takes",
  },
  "importer.error.tooManyRowsDescription_one": {
    message:
      "Slim importeren leest maximaal {count} rij uit één CSV. Splits het afschrift in kleinere bestanden, bijvoorbeeld één per kwartaal, en upload ze een voor een.",
    description:
      "How to import a CSV past the row limit {count}, plural form one",
  },
  "importer.error.tooManyRowsDescription_other": {
    message:
      "Slim importeren leest maximaal {count} rijen uit één CSV. Splits het afschrift in kleinere bestanden, bijvoorbeeld één per kwartaal, en upload ze een voor een.",
    description:
      "How to import a CSV past the row limit {count}, plural form other",
  },
  "importer.error.tooManyRowsForAi": {
    message:
      "AI kan niet alle rijen van dit bestand in één import uitlezen. Splits het afschrift in kleinere bestanden, bijvoorbeeld één per maand, en upload ze een voor een.",
    description:
      "How to import a PDF, OFX or image statement with more rows than AI parsing can return at once; the title is importer.error.tooManyRows",
  },
  "importer.error.unreadableFile": {
    message: "Dit bestand kan niet worden gelezen",
    description:
      "Title when the server refuses the uploaded file itself, such as an image format the AI cannot read",
  },
  "importer.error.unreadableFileDescription": {
    message:
      "Slim importeren kan dit bestand niet als afschrift lezen. Upload een CSV-, PDF- of OFX-export van je bank, of sla een foto van het afschrift op als JPEG of PNG en upload die.",
    description:
      "What to upload instead when the server refuses the file itself; trying again would not help",
  },
  "importer.error.serverError": {
    message:
      "Er is een serverfout opgetreden tijdens het verwerken van je bestand. Probeer het over een paar seconden opnieuw.",
    description: "Description of server error",
  },
  // Preview Table
  "importer.preview.title": {
    message: "Voorbeeld van geïmporteerde gegevens",
    description: "Title for preview table",
  },
  "importer.preview.description": {
    message:
      "Controleer de geanalyseerde transacties voordat je accounts configureert",
    description: "Description for preview table",
  },
  "importer.preview.validCount": {
    message: "{count} geldig",
    description: "Badge label for valid transaction count ({count} rows)",
  },
  "importer.preview.validCount_one": {
    message: "{count} geldig",
    description:
      "Badge label for valid transaction count, plural form for count category one",
  },
  "importer.preview.validCount_other": {
    message: "{count} geldig",
    description:
      "Badge label for valid transaction count, plural form for count category other",
  },
  "importer.preview.errorsCount": {
    message: "{count} fouten",
    description: "Badge label for error transaction count ({count} rows)",
  },
  "importer.preview.errorsCount_one": {
    message: "{count} fout",
    description:
      "Badge label for error transaction count, plural form for count category one",
  },
  "importer.preview.errorsCount_other": {
    message: "{count} fouten",
    description:
      "Badge label for error transaction count, plural form for count category other",
  },
  "importer.preview.errorsListedFirst": {
    message: "Rijen met fouten staan bovenaan.",
    description: "Note above a Preview of several pages",
  },
  "importer.preview.row": {
    message: "Rij",
    description: "Table header for row number column",
  },
  "importer.preview.fieldError": {
    message: "{field}: {message}",
    description:
      "Invalid preview row diagnostic: the localized column label, then its validation message",
  },
  "importer.configure.alreadyInLedger": {
    message: "Al in het grootboek op {date}",
    description:
      "Shown under an import row that matches an existing transaction on the same day, source account, amount and currency; {date} is the row's date",
  },
  "importer.configure.duplicatesFound_one": {
    message:
      "{count} rij komt overeen met een boeking die al in het grootboek staat en is niet geselecteerd. Selecteer haar om haar toch te importeren.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_other": {
    message:
      "{count} rijen komen overeen met boekingen die al in het grootboek staan en zijn niet geselecteerd. Selecteer ze om ze toch te importeren.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.maybeInLedger_one": {
    message:
      "{count} geselecteerde transactie staat misschien al in je grootboek",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_other": {
    message:
      "{count} geselecteerde transacties staan misschien al in je grootboek",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.notCheckedDescription": {
    message:
      "Je grootboek kon niet worden gecontroleerd. Probeer het over een ogenblik opnieuw. Als je toch importeert, telt dubbel wat al in je grootboek staat.",
    description:
      "What the question beside Import says when the ledger did not answer whether it has the selected rows. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.stillOpenDescription": {
    message:
      "Een eerdere import kreeg geen antwoord en de transacties ervan kunnen nog worden toegevoegd. Probeer het over een ogenblik opnieuw. Als je toch importeert, telt dubbel wat er nog bij komt.",
    description:
      "What the question beside Import (importer.configure.maybeInLedger) says when an earlier import of some of the selected rows got no answer and the ledger does not show them yet. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.importAnyway": {
    message: "Toch importeren",
    description:
      "Button that imports all selected rows, also those that were not checked against the ledger",
  },
  "importer.configure.importAnywayHint": {
    message: "Als de transacties zo kloppen, kun je ze toch importeren.",
    description:
      "Follows common.errors.wouldBreakLedger beside Import, where the ledger refused the transactions for errors they would add. The button importer.configure.importAnyway follows",
  },
  "importer.configure.notChecked": {
    message: "Niet gecontroleerd in je grootboek",
    description:
      "Mark on an import row (a transaction) of which the ledger did not say whether it has it, in place of importer.configure.alreadyInLedger",
  },
  "importer.configure.sourceOpensAfterRow": {
    message:
      "{account} wordt pas op {openedAt} geopend, na rij {row} ({date}).",
    description:
      "Shown under Source Account when the ledger opens it after a selected row's date; {openedAt} is its open date, {row} the row number and {date} that row's date",
  },
  "importer.configure.sourceClosedBeforeRow": {
    message: "{account} is op {closedAt} gesloten, vóór rij {row} ({date}).",
    description:
      "Shown under Source Account when the ledger closed it before a selected row's date; {closedAt} is its close date, {row} the row number and {date} that row's date",
  },
  "importer.preview.date": {
    message: "Datum",
    description: "Table header for date column",
  },
  "importer.preview.payee": {
    message: "Begunstigde",
    description: "Table header for payee column",
  },
  "importer.preview.description_column": {
    message: "Beschrijving",
    description: "Table header for description column",
  },
  "importer.preview.amount": {
    message: "Bedrag",
    description: "Table header for amount column",
  },
  "importer.preview.noData": {
    message: "Geen gegevens om weer te geven",
    description: "Empty state message when no transactions",
  },
  "importer.preview.validationErrorsTitle": {
    message: "Validatiefouten gevonden",
    description: "Alert title for validation errors",
  },
  "importer.preview.skippedLines": {
    message: "{count} regels boven de kopregel zijn overgeslagen.",
    description:
      "Preview notice: the file's header row was below its first line, and this many lines of text above it (an account name, a statement period, Excel's sep= line) were left out of the rows ({count} lines)",
  },
  "importer.preview.skippedLines_one": {
    message: "{count} regel boven de kopregel is overgeslagen.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category one",
  },
  "importer.preview.skippedLines_other": {
    message: "{count} regels boven de kopregel zijn overgeslagen.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category other",
  },
  "importer.preview.recordWidthError": {
    message:
      "Dit record heeft een ander aantal velden dan de kolommen van het bestand. Verwijder de rij, of corrigeer het bestand en upload het opnieuw.",
    description:
      "Shown on a preview row whose CSV record has more or fewer fields than the file's header (four without one); editing its cells cannot fix it",
  },
  "importer.preview.dateOrder.dayFirst": {
    message:
      "Geen enkele datum in dit bestand heeft een dag boven 12, dus de datums zijn met de dag eerst gelezen: {example} is {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.monthFirst": {
    message:
      "Geen enkele datum in dit bestand heeft een dag boven 12, dus de datums zijn met de maand eerst gelezen: {example} is {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.readDayFirst": {
    message: "Lees met de dag eerst",
    description: "Button that re-reads the file's dates with the day first",
  },
  "importer.preview.dateOrder.readMonthFirst": {
    message: "Lees met de maand eerst",
    description: "Button that re-reads the file's dates with the month first",
  },
  "importer.preview.validationErrorsMessage": {
    message:
      "Sommige rijen bevatten validatiefouten. Corrigeer deze voordat je doorgaat, anders worden ze overgeslagen tijdens het importeren.",
    description: "Alert message explaining validation errors",
  },
  "importer.preview.uploadDifferentFile": {
    message: "Upload een ander bestand",
    description: "Button to go back to upload step",
  },
  "importer.preview.continueToConfig": {
    message: "Ga door naar configureren",
    description: "Button to proceed to configuration step",
  },
  "importer.preview.dateFormat": {
    message: "JJJJ-MM-DD",
    description: "Placeholder for date input format",
  },
  "importer.preview.payeePlaceholder": {
    message: "Naam begunstigde",
    description: "Placeholder for payee input",
  },
  "importer.preview.descriptionPlaceholder": {
    message: "Beschrijving",
    description: "Placeholder for description input",
  },
  "importer.preview.amountPlaceholder": {
    message: "0.00",
    description: "Placeholder for amount input",
  },
  "importer.preview.clickToEdit": {
    message: "Klik om te bewerken",
    description: "Placeholder text for editable cells",
  },
  "importer.preview.multilineHint": {
    message: "Enter slaat op. Shift+Enter voegt een regel toe.",
    description:
      "Hint under a multiline editable cell explaining the commit shortcut",
  },
  "importer.preview.actions": {
    message: "Acties",
    description: "Table header for actions column",
  },
  "importer.preview.deleteRow": {
    message: "Rij {row} verwijderen",
    description: "Aria label for delete row button",
  },
  "importer.preview.emptyFileTitle": {
    message: "Geen transacties gevonden",
    description: "Title when file is parsed but contains no data",
  },
  "importer.preview.emptyFileDescription": {
    message:
      "Het bestand is succesvol geparseerd, maar er zijn geen transactiegegevens gevonden. Controleer je bestand en probeer het opnieuw.",
    description: "Description when file is parsed but contains no data",
  },
  "importer.preview.retryUpload": {
    message: "Probeer een ander bestand",
    description: "Button text to retry file upload",
  },

  // Configure Step
  "importer.configure.title": {
    message: "Importinstellingen configureren",
    description: "Title for configuration step",
  },
  "importer.configure.description": {
    message:
      "Stel de bronrekening en valuta in voor alle transacties en wijs vervolgens doelrekeningen toe voor elke rij",
    description: "Description for configuration step",
  },
  "importer.configure.sourceAccount": {
    message: "Bronrekening",
    description: "Label for source account field",
  },
  "importer.configure.sourceAccountPlaceholder": {
    message: "Selecteer bronrekening...",
    description: "Placeholder for source account selector",
  },
  "importer.configure.sourceAccountHint": {
    message: "De bankrekening waar deze transacties vandaan komen",
    description: "Hint text for source account field",
  },
  "importer.configure.purchasesPositive": {
    message: "Dit bestand toont aankopen als positieve bedragen",
    description:
      "Label of a switch under Source Account, shown for a credit card or other liability account: the uploaded file writes a purchase as 40.00 instead of -40.00",
  },
  "importer.configure.purchasesPositiveHint": {
    message:
      "Als je dit inschakelt, keert het teken van elk bedrag om, zodat een aankoop je schuld verhoogt.",
    description:
      "Hint under the switch 'This file lists purchases as positive amounts'",
  },
  "importer.configure.looksReversed": {
    message:
      "De tekens lijken omgekeerd. Zie je hieronder positieve aankopen of negatieve betalingen? Schakel dit dan in.",
    description:
      "Question under the switch 'This file lists purchases as positive amounts' when the rows look signed the other way round; 'below' is the table of rows",
  },
  "importer.configure.currency": {
    message: "Valuta",
    description: "Label for currency field",
  },
  "importer.configure.currencyHint": {
    message: "Valuta voor alle transacties",
    description: "Hint text for currency field",
  },
  "importer.configure.currencyConflict_one": {
    message:
      "{count} rij ({rows}) staat in {symbol} ({currencies}), maar deze import zou hem boeken als {currency}.",
    description:
      "Import refusal: a selected row's amount carries a currency symbol that is not the chosen import currency. {count} is 1, {rows} the row number, {symbol} the symbol from the bank file (€, £…), {currencies} the currencies it can mean, {currency} the selected currency code",
  },
  "importer.configure.currencyConflict_other": {
    message:
      "{count} rijen ({rows}) staan in {symbol} ({currencies}), maar deze import zou ze boeken als {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_one": {
    message:
      "{count} rij ({rows}) staat in {code}, maar deze import zou hem boeken als {currency}.",
    description:
      "Import refusal: a selected row's amount carries an ISO currency code beside the number, as mBank's -1 234,56 PLN does, and it is not the chosen import currency. {count} is 1, {rows} the row number, {code} the code from the bank file (EUR, PLN…), {currency} the selected currency code",
  },
  "importer.configure.currencyCodeConflict_other": {
    message:
      "{count} rijen ({rows}) staan in {code}, maar deze import zou ze boeken als {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.headerCurrencyConflict": {
    message:
      "Volgens de kop van de kolom {column} staan de bedragen in {headerCurrency}, maar deze import zou ze boeken als {currency}.",
    description:
      "Import refusal: the bank file's amount column names its currency in its header, as N26's Amount (EUR) does, and the chosen import currency is another. {column} is the column's name as the file writes it, {headerCurrency} the currency its code names, or the currencies its symbol (€, £…) can mean as a localized or-list, {currency} the selected currency code",
  },
  "importer.configure.currencyConflictRemedy": {
    message:
      "Eén import boekt één valuta. Kies de valuta van die rijen, of deselecteer ze en importeer ze apart. Er is niets geïmporteerd.",
    description:
      "How to resolve a currency conflict before importing: no conversion happens, so the user picks the matching currency or splits the file",
  },
  "importer.configure.assignTargetAccounts": {
    message: "Doelrekeningen toewijzen",
    description: "Heading for account mapping section",
  },
  "importer.configure.back": {
    message: "Terug",
    description: "Button to go back to previous step",
  },
  "importer.configure.importing": {
    message: "Importeren...",
    description: "Button text while importing",
  },
  "importer.configure.importButton": {
    message: "Importeer {count} transacties",
    description:
      "Button text to import transactions with count (base key for pluralization)",
  },
  "importer.configure.importButton_one": {
    message: "Importeer {count} transactie",
    description: "Button text to import single transaction with count",
  },
  "importer.configure.importButton_other": {
    message: "Importeer {count} transacties",
    description: "Button text to import multiple transactions with count",
  },
  "importer.configure.partiallyImported_one": {
    message:
      "De eerste {count} transactie is geïmporteerd en niet meer geselecteerd. De rest is niet geïmporteerd: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form one",
  },
  "importer.configure.partiallyImported_other": {
    message:
      "De eerste {count} transacties zijn geïmporteerd en niet meer geselecteerd. De rest is niet geïmporteerd: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form other",
  },
  "importer.configure.partiallyUnconfirmed_one": {
    message:
      "De eerste {count} transactie is geïmporteerd en niet meer geselecteerd. De rest is niet bevestigd: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form one",
  },
  "importer.configure.partiallyUnconfirmed_other": {
    message:
      "De eerste {count} transacties zijn geïmporteerd en niet meer geselecteerd. De rest is niet bevestigd: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form other",
  },
  "importer.configure.unconfirmedTitle": {
    message: "Import niet bevestigd",
    description:
      "Title of the message beside Import when no answer came back, so that the transactions may or may not be in the ledger",
  },
  "importer.configure.importUnconfirmed": {
    message:
      "Mogelijk zijn de transacties toch toegevoegd. Controleer het journaal voordat je ze opnieuw importeert.",
    description:
      "Follows the reason an import failed when no answer came back from the ledger, so that the transactions may have been added. Shown beside Import, also alone",
  },
  "importer.configure.landedAfterAll": {
    message:
      "De import kreeg geen antwoord, maar de gemarkeerde rijen staan in je grootboek.",
    description:
      "Takes the place of importer.configure.unconfirmedTitle and its text once the ledger shows the transactions of that import. The marks on the rows are importer.configure.alreadyInLedger, and the rows are no longer selected: avoid a word that also means selected",
  },
  "importer.configure.sourceAccountRequired": {
    message: "Bronrekening is verplicht",
    description: "Validation error for missing source account",
  },
  "importer.configure.currencyRequired": {
    message: "Valuta is verplicht",
    description: "Validation error for missing currency",
  },
  "importer.configure.atLeastOneTransaction": {
    message: "Minimaal één transactie is vereist",
    description: "Validation error when no transactions",
  },
  "importer.configure.allSelectedNeedAccount": {
    message: "Alle geselecteerde transacties moeten een doelrekening hebben",
    description: "Validation error for selected transactions without account",
  },
  "importer.configure.atLeastOneSelected": {
    message: "Minimaal één transactie moet zijn geselecteerd",
    description: "Validation error when no transactions selected",
  },

  // Account Mapping Table
  "importer.accountMapping.searchPlaceholder": {
    message: "Zoeken op beschrijving...",
    description: "Placeholder for search input",
  },
  "importer.accountMapping.filterByAmount": {
    message: "Filteren op bedrag",
    description: "Placeholder for amount filter",
  },
  "importer.accountMapping.allAmounts": {
    message: "Alle bedragen",
    description: "Filter option for all amounts",
  },
  "importer.accountMapping.positiveOnly": {
    message: "Nul of positief",
    description:
      "Filter option for amounts of zero or more: zero amounts are included, negative ones are not",
  },
  "importer.accountMapping.negativeOnly": {
    message: "Alleen negatief",
    description: "Filter option for negative amounts",
  },
  "importer.accountMapping.selectAll": {
    message: "Selecteer alle zichtbare rijen",
    description: "Aria label for select all checkbox",
  },
  "importer.accountMapping.targetAccount": {
    message: "Doelrekening",
    description: "Table header for target account column",
  },
  "importer.accountMapping.categorizing": {
    message: "Categoriseren...",
    description: "Button text while AI is categorizing",
  },
  "importer.accountMapping.aiFill": {
    message: "AI-vulling",
    description: "Button text for AI categorization",
  },
  "importer.accountMapping.noMatch": {
    message: "Geen transacties komen overeen met je filters",
    description: "Empty state when filters return no results",
  },
  "importer.accountMapping.noConfigure": {
    message: "Geen transacties om te configureren",
    description: "Empty state when no transactions available",
  },
  "importer.accountMapping.selectTransaction": {
    message: "Selecteer transactie",
    description:
      "Aria label for transaction checkbox (number will be appended)",
  },
  "importer.accountMapping.selectAccountPlaceholder": {
    message: "Selecteer rekening...",
    description: "Placeholder for account selector",
  },
  "importer.accountMapping.requiredForSelected": {
    message: "Verplicht voor geselecteerde rijen",
    description: "Validation error for missing target account",
  },
  "importer.accountMapping.missingAccountAlert": {
    message:
      "{count} transacties missen doelrekeningen. Wijs doelrekeningen toe aan alle geselecteerde rijen voordat je importeert.",
    description:
      "Alert message for transactions missing target accounts (base key for pluralization)",
  },
  "importer.accountMapping.missingAccountAlert_one": {
    message:
      "{count} transactie mist een doelrekening. Wijs doelrekeningen toe aan alle geselecteerde rijen voordat je importeert.",
    description: "Alert message for single transaction missing target account",
  },
  "importer.accountMapping.missingAccountAlert_other": {
    message:
      "{count} transacties missen doelrekeningen. Wijs doelrekeningen toe aan alle geselecteerde rijen voordat je importeert.",
    description:
      "Alert message for multiple transactions missing target accounts",
  },
  "importer.accountMapping.unavailableAccountAlert_one": {
    message:
      "{count} rij gebruikt een rekening waarop het grootboek op die datum niet kan boeken. Wijzig de rekening of deselecteer de rij voordat je importeert.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_other": {
    message:
      "{count} rijen gebruiken rekeningen waarop het grootboek op hun datum niet kan boeken. Wijzig de rekeningen of deselecteer de rijen voordat je importeert.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.aiSuccess": {
    message: "AI-categorisering voltooid!",
    description: "Toast title for successful AI categorization",
  },
  "importer.accountMapping.aiSuccessDescription": {
    message: "{count} transacties succesvol gecategoriseerd",
    description:
      "Toast description for AI categorization (base key for pluralization)",
  },
  "importer.accountMapping.aiSuccessDescription_one": {
    message: "{count} transactie succesvol gecategoriseerd",
    description: "Toast description for single transaction categorization",
  },
  "importer.accountMapping.aiSuccessDescription_other": {
    message: "{count} transacties succesvol gecategoriseerd",
    description: "Toast description for multiple transactions categorization",
  },
  "importer.accountMapping.aiNoneApplied": {
    message:
      "Geen enkele suggestie was zeker genoeg om een doelrekening in te vullen.",
    description:
      "Toast description when AI Fill completed but no suggestion was confident enough to fill a target",
  },
  "importer.accountMapping.aiFailed": {
    message: "AI-categorisering mislukt",
    description: "Toast title for failed AI categorization",
  },

  // Importing Step
  "importer.importing.title": {
    message: "Transacties importeren...",
    description: "Title shown during import process",
  },
  "importer.importing.description": {
    message:
      "Even geduld terwijl we je transacties aan het grootboek toevoegen",
    description: "Description shown during import process",
  },

  // Finish Step
  "importer.finish.successTitle": {
    message: "Importeren geslaagd!",
    description: "Title for successful import",
  },
  "importer.finish.successMessage": {
    message: "{count} transacties succesvol geïmporteerd",
    description:
      "Success message for transactions with count (base key for pluralization)",
  },
  "importer.finish.successMessage_one": {
    message: "{count} transactie succesvol geïmporteerd",
    description: "Success message for single transaction with count",
  },
  "importer.finish.successMessage_other": {
    message: "{count} transacties succesvol geïmporteerd",
    description: "Success message for multiple transactions with count",
  },
  "importer.finish.viewJournal": {
    message: "Bekijk journaal",
    description: "Button to view journal after import",
  },
  "importer.finish.importMore": {
    message: "Meer importeren",
    description: "Button to import more transactions",
  },
  "importer.finish.failedTitle": {
    message: "Importeren mislukt",
    description: "Title for failed import",
  },
  "importer.finish.failedMessage": {
    message: "Er is een fout opgetreden tijdens het importeren van transacties",
    description: "Default error message for failed import",
  },
  "page.importer.title": {
    message: "Slim importeren",
    description: "Page title for the importer page",
  },
  "importer.preview.editCellLabel": {
    message: "Bewerk {field}, rij {row}. Huidige waarde: {value}",
    description: "Accessible label for an editable import cell",
  },
  "importer.preview.editFieldLabel": {
    message: "{field}, rij {row}",
    description: "Accessible label for the open editor of an import cell",
  },
  "importer.validation.dateRequired": {
    message: "Datum is vereist",
    description: "Validation error for a missing import date",
  },
  "importer.validation.invalidDateFormat": {
    message: "Ongeldig datumformaat. Verwacht JJJJ-MM-DD",
    description: "Validation error for an invalid import date",
  },
  "importer.validation.dateMixedOrder": {
    message:
      "Deze kolom heeft datums met de dag eerst ({dayFirst}) en met de maand eerst ({monthFirst}). Voer deze datum in als JJJJ-MM-DD, of gebruik één volgorde in het bestand en upload het opnieuw.",
    description:
      "Validation error when a date column proves both day-first and month-first order; {dayFirst} and {monthFirst} are dates from the file proving each",
  },
  "importer.validation.invalidDateValue": {
    message:
      "Deze datum bestaat niet in de kalender. Controleer de maand en de dag",
    description:
      "Validation error when a date is written YYYY-MM-DD but is not a calendar day, such as 2026-02-30",
  },
  "importer.validation.payeeRequired": {
    message: "Begunstigde is vereist",
    description: "Validation error for a missing import payee",
  },
  "importer.validation.descriptionRequired": {
    message: "Beschrijving is vereist",
    description: "Validation error for a missing import description",
  },
  "importer.validation.amountRequired": {
    message: "Bedrag is vereist",
    description: "Validation error for a missing import amount",
  },
  "importer.validation.amountInvalid": {
    message: "Bedrag moet een geldig getal zijn",
    description: "Validation error for an invalid import amount",
  },
  "importer.validation.amountMixedDecimals": {
    message:
      "Deze kolom mengt decimale punten (1,234.56) en decimale komma's (1.234,56). Gebruik één notatie per kolom.",
    description:
      "Validation error when an import amount column mixes point and comma decimal marks",
  },
  "importer.validation.amountUnsupportedPrecision": {
    message:
      "Dit bedrag kan niet exact worden geïmporteerd — verkort het zodat elk cijfer behouden blijft",
    description:
      "Validation error when Number conversion would change the exact decimal value",
  },
};

export default nlImporter;
