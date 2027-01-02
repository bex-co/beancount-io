export interface TranslationEntry {
  message: string;
  description: string;
}

const skImporter: Record<string, TranslationEntry> = {
  "importer.access.signedOut": {
    message:
      "Prihláste sa, aby ste mohli importovať transakcie do tejto knihy.",
    description: "Explanation when a signed-out visitor opens the importer",
  },
  "importer.access.title": {
    message: "Import nie je dostupný",
    description: "Title when the importer cannot be used",
  },
  "importer.access.readOnly": {
    message:
      "K tejto účtovnej knihe máte prístup iba na čítanie. Import transakcií vyžaduje oprávnenie na zápis. Denník, súbory a dotazy si môžete naďalej prezerať.",
    description: "Explanation when the user cannot write to the ledger",
  },
  "importer.access.unresolved": {
    message:
      "Oprávnenie na zápis sa nepodarilo potvrdiť. Import nie je dostupný, kým sa neoveria vaše oprávnenia k účtovnej knihe.",
    description: "Explanation when ledger write permissions are unavailable",
  },
  // Premium Banner

  // File Upload
  "importer.upload.fileSizeError": {
    message: "Tento súbor presahuje limit 10 MB. Skúste prosím menší súbor.",
    description: "Error message when file size exceeds limit",
  },
  "importer.upload.unsupportedFormatError": {
    message:
      "Tento typ súboru nie je podporovaný. Prosím, použite súbor CSV, PDF, OFX alebo obrázok (JPEG, PNG, GIF, WebP).",
    description: "Error message for unsupported file format",
  },
  "importer.upload.unsupportedImageError": {
    message:
      "Obrázky {format} sa nedajú prečítať. Uložte alebo exportujte obrázok ako JPEG alebo PNG a nahrajte tento súbor.",
    description:
      "Refusal of an image the AI parser cannot read, such as an iPhone photo; {format} is its format such as HEIC, TIFF or SVG",
  },
  "importer.upload.spreadsheetFormatError": {
    message:
      "Tabuľkové súbory ({extension}) zatiaľ nie sú podporované. V tabuľkovom programe uložte alebo exportujte hárok ako CSV UTF-8 a nahrajte tento súbor.",
    description:
      "Refusal of a spreadsheet upload, with how to save it as CSV; {extension} is the file's extension such as .xlsx",
  },
  "importer.upload.parsingFile": {
    message: "Čítanie vášho súboru\u2026",
    description: "Loading message while parsing file",
  },
  "importer.upload.chooseDifferentFile": {
    message: "Vybrať iný súbor",
    description: "Button to select a different file",
  },
  "importer.upload.dragAndDrop": {
    message: "Pustite súbor sem",
    description: "Instructions for drag and drop upload",
  },
  "importer.upload.supportedFormats": {
    message: "Podporuje CSV, PDF, OFX a obrázky do 10 MB",
    description: "Supported file formats hint",
  },
  "importer.upload.csvRowLimit_one": {
    message: "Súbor CSV môže mať najviac {count} riadok",
    description:
      "Upload hint: the most rows one CSV import takes, plural form one",
  },
  "importer.upload.csvRowLimit_few": {
    message: "Súbor CSV môže mať najviac {count} riadky",
    description:
      "Upload hint: the most rows one CSV import takes, plural form few",
  },
  "importer.upload.csvRowLimit_many": {
    message: "Súbor CSV môže mať najviac {count} riadka",
    description:
      "Upload hint: the most rows one CSV import takes, plural form many",
  },
  "importer.upload.csvRowLimit_other": {
    message: "Súbor CSV môže mať najviac {count} riadkov",
    description:
      "Upload hint: the most rows one CSV import takes, plural form other",
  },
  "importer.upload.chooseFile": {
    message: "Prehľadávať súbory",
    description: "Button to open file picker",
  },
  "importer.upload.csvFormatExample": {
    message: "Referencia formátu CSV",
    description: "Label for CSV format example section",
  },
  "importer.upload.csvFormatHint": {
    message:
      "Použite stĺpce Dátum, Popis a Suma a tiež Príjemca, ak ho váš súbor má; ostatné stĺpce, napríklad Zostatok, sa ignorujú. Riadky nad hlavičkou, napríklad názov účtu alebo obdobie výpisu, sa preskočia. Stĺpec s dátumom sa môže volať aj Transaction Date, Posting Date, Post Date alebo Booking Date. Dátumy môžu byť zapísané ako 2026-08-25, 08/25/2026, 25/08/2026, 25.08.2026 alebo 25 Aug 2026 a to, či je prvý deň alebo mesiac, sa určí zo súboru. Záporné hodnoty predstavujú výdavky. Sumy sa musia importovať presne — hodnoty, ktoré by stratili číslice, sú označené, aby ste ich mohli pred pokračovaním skrátiť.",
    description: "Instructions for CSV file format",
  },
  "importer.upload.aiProcessingHint": {
    message:
      "PDF, OFX súbory a obrázky sa analyzujú automaticky pomocou AI — bez manuálneho formátovania.",
    description: "Hint about AI processing for non-CSV files",
  },

  // Parsing Progress
  "importer.parsing.detectingFormat": {
    message: "Detekuje sa formát súboru...",
    description: "Message while detecting file format",
  },
  "importer.parsing.clientParsing": {
    message: "Analyzuje sa CSV na vašom zariadení...",
    description: "Message during client-side CSV parsing",
  },
  "importer.parsing.serverParsing": {
    message: "Spracováva sa pomocou AI (toto môže trvať 5-15 sekúnd)...",
    description: "Message during server-side AI parsing",
  },
  "importer.parsing.processing": {
    message: "Spracováva sa...",
    description: "Generic processing message",
  },
  "importer.parsing.serverParsingDescription": {
    message: "Používa sa AI na extrakciu údajov transakcií z vášho súboru",
    description: "Description of AI parsing process",
  },
  "importer.parsing.clientParsingDescription": {
    message: "Rýchle lokálne spracovanie pre štandardný CSV formát",
    description: "Description of local CSV parsing",
  },

  // Parse Errors
  "importer.error.uploadDifferentFile": {
    message: "Nahrať iný súbor",
    description: "Button to upload a different file after error",
  },
  "importer.aiOffer.title": {
    message: "Stĺpce tohto CSV sa nepodarilo prečítať",
    description:
      "Title when a CSV's columns could not be read by the free client parser",
  },
  "importer.aiOffer.description": {
    message:
      "Inteligentný import bezplatne číta súbory CSV so stĺpcami Dátum, Popis a Suma, prípadne aj Príjemca. Tento súbor sa dá prečítať pomocou AI, ktorá spotrebúva vaše AI tokeny.",
    description:
      "Explains the free CSV format and that AI parsing spends AI tokens",
  },
  "importer.aiOffer.reason.malformed": {
    message:
      "Záznam {record} nie je platné CSV: úvodzovky nie sú uzavreté alebo za uzatváracími úvodzovkami nasleduje text.",
    description:
      "Why the free reading refused a CSV: a record breaks CSV quoting; {record} is the record's number in the file",
  },
  "importer.aiOffer.reason.columns": {
    message:
      "Hlavička nepomenúva každý zo stĺpcov Dátum, Popis a Suma práve raz alebo pomenúva viac ako jeden stĺpec Príjemca.",
    description:
      "Why the free reading refused a CSV: its header lacks a date, description or amount column, names one twice, or names more than one payee column",
  },
  "importer.aiOffer.reason.columnsOnLine": {
    message:
      "Hlavička na riadku {line} nepomenúva každý zo stĺpcov Dátum, Popis a Suma práve raz alebo pomenúva viac ako jeden stĺpec Príjemca.",
    description:
      "Why the free reading refused a CSV: its header row, found below lines it skipped, lacks a date, description or amount column, names one twice, or names more than one payee column; {line} is the header's line number in the file",
  },
  "importer.aiOffer.reason.unknownHeader": {
    message:
      "Riadok {line} vyzerá ako hlavička, ale inteligentný import tieto názvy stĺpcov nepozná: {columns}.",
    description:
      "Why the free reading refused a CSV: the line above its transactions names columns, but in words Smart Import does not read; {line} is that line's number in the file and {columns} its cells as a list",
  },
  "importer.aiOffer.reason.currencyColumn": {
    message:
      "Stĺpec {column} dáva každému riadku vlastnú menu, ale bezplatný import zaúčtuje všetky riadky v jednej mene, ktorú si zvolíte.",
    description:
      "Why the free reading refused a CSV: it has a currency column; {column} is the column's name as the file writes it",
  },
  "importer.aiOffer.reason.directionColumn": {
    message:
      "Stĺpec {column} udáva, či je každý riadok debet alebo kredit, ale bezplatný import to berie zo znamienka každej sumy.",
    description:
      "Why the free reading refused a CSV: a column of DEBIT/CREDIT words beside unsigned amounts; {column} is the column's name",
  },
  "importer.aiOffer.reason.unnamedDirectionColumn": {
    message:
      "Stĺpec {position}, ktorý nemá názov, udáva, či je každý riadok debet alebo kredit, ale bezplatný import to berie zo znamienka každej sumy.",
    description:
      "Why the free reading refused a CSV: a column with a blank header holding debit/credit words (such as S/H) beside unsigned amounts; {position} is the column's place in the header, counting from 1",
  },
  "importer.aiOffer.reason.amountColumn": {
    message:
      "Stĺpec {column} obsahuje ďalšiu sumu, ale bezplatný import berie sumu každého riadka len zo stĺpca Suma.",
    description:
      "Why the free reading refused a CSV: a second amount column such as Debit, Credit or Withdrawals; {column} is the column's name",
  },
  "importer.aiOffer.parseWithAi": {
    message: "Analyzovať pomocou AI (spotrebúva AI tokeny)",
    description:
      "Button that parses the unreadable CSV with AI, spending AI tokens",
  },
  "importer.error.aiQuotaReached": {
    message: "Minuli ste AI tokeny na tento mesiac",
    description:
      "Title when AI parsing of a CSV is refused because the month's AI tokens are used up",
  },
  "importer.error.aiQuotaReachedCsv": {
    message:
      "Analýza pomocou AI bude opäť dostupná budúci mesiac alebo s Premium. CSV so stĺpcami Dátum, Príjemca, Popis a Suma sa stále importuje bezplatne.",
    description:
      "Explains when AI parsing returns and that a well-formed CSV still imports for free",
  },
  "importer.error.premiumRequired": {
    message: "Vyžaduje sa prémiová funkcia",
    description: "Title for premium required error",
  },
  "importer.error.premiumRequiredDescription": {
    message: "Aktuálny typ súboru vyžaduje AI analýzu",
    description: "Description of why premium is required",
  },
  "importer.error.upgradeToPlan": {
    message: "Prejsť na {plan}",
    description:
      "Heading over the paywall's upgrade button; {plan} is the plan the button recommends (the next tier up).",
  },
  "importer.error.upgradePlan": {
    message: "Prejsť na vyšší plán",
    description:
      "Heading over the paywall's upgrade button when no higher self-serve plan exists.",
  },
  "importer.error.upgradeDescription": {
    message: "Analyzujte PDF, OFX a obrázky automaticky pomocou AI",
    description: "Description of premium parsing features",
  },
  "importer.error.upgradeNow": {
    message: "Aktualizovať teraz",
    description: "Button text to start upgrade process",
  },
  "importer.error.or": {
    message: "Alebo",
    description: "Separator between upgrade and CSV options",
  },
  "importer.error.useCsvFormat": {
    message: "Použiť CSV formát",
    description: "Label for CSV alternative option",
  },
  "importer.error.csvFreeAccess": {
    message: "CSV súbory môžu byť analyzované zadarmo bez prémiového prístupu",
    description: "Description of free CSV parsing",
  },
  "importer.error.downloadCsvExample": {
    message: "Stiahnuť CSV príklad",
    description: "Button text to download CSV example file",
  },
  "importer.error.failedToParse": {
    message: "Nepodarilo sa analyzovať súbor",
    description: "Title for parse failure error",
  },
  "importer.error.notUtf8": {
    message: "Súbor nie je text v UTF-8",
    description: "Title when an uploaded CSV is not UTF-8 text",
  },
  "importer.error.notUtf8Description": {
    message:
      "Tento CSV obsahuje znaky, ktoré nie sú platné UTF-8, takže import by zmenil text príjemcov a popisov. Uložte ho znova ako CSV UTF-8 z banky alebo tabuľkového programu a nahrajte tento súbor.",
    description: "How to re-save a CSV that is not UTF-8 text",
  },
  "importer.error.emptyFile": {
    message: "Tento súbor je prázdny",
    description: "Title when an uploaded CSV is empty",
  },
  "importer.error.emptyFileDescription": {
    message:
      "Tento CSV neobsahuje nič na import. Exportujte výpis z banky znova a nahrajte nový súbor.",
    description: "What to do when an uploaded CSV has nothing in it",
  },
  "importer.error.tooManyRows": {
    message: "Tento súbor má príliš veľa riadkov",
    description: "Title when a CSV has more rows than one import takes",
  },
  "importer.error.tooManyRowsDescription_one": {
    message:
      "Inteligentný import načíta z jedného CSV najviac {count} riadok. Rozdeľte výpis na menšie súbory, napríklad jeden za štvrťrok, a nahrajte ich postupne.",
    description:
      "How to import a CSV past the row limit {count}, plural form one",
  },
  "importer.error.tooManyRowsDescription_few": {
    message:
      "Inteligentný import načíta z jedného CSV najviac {count} riadky. Rozdeľte výpis na menšie súbory, napríklad jeden za štvrťrok, a nahrajte ich postupne.",
    description:
      "How to import a CSV past the row limit {count}, plural form few",
  },
  "importer.error.tooManyRowsDescription_many": {
    message:
      "Inteligentný import načíta z jedného CSV najviac {count} riadka. Rozdeľte výpis na menšie súbory, napríklad jeden za štvrťrok, a nahrajte ich postupne.",
    description:
      "How to import a CSV past the row limit {count}, plural form many",
  },
  "importer.error.tooManyRowsDescription_other": {
    message:
      "Inteligentný import načíta z jedného CSV najviac {count} riadkov. Rozdeľte výpis na menšie súbory, napríklad jeden za štvrťrok, a nahrajte ich postupne.",
    description:
      "How to import a CSV past the row limit {count}, plural form other",
  },
  "importer.error.tooManyRowsForAi": {
    message:
      "AI nedokáže vypísať všetky riadky tohto súboru v jednom importe. Rozdeľte výpis na menšie súbory, napríklad jeden za mesiac, a nahrajte ich postupne.",
    description:
      "How to import a PDF, OFX or image statement with more rows than AI parsing can return at once; the title is importer.error.tooManyRows",
  },
  "importer.error.unreadableFile": {
    message: "Tento súbor sa nedá prečítať",
    description:
      "Title when the server refuses the uploaded file itself, such as an image format the AI cannot read",
  },
  "importer.error.unreadableFileDescription": {
    message:
      "Inteligentný import nedokáže prečítať tento súbor ako výpis. Nahrajte export CSV, PDF alebo OFX zo svojej banky alebo uložte fotku výpisu ako JPEG alebo PNG a nahrajte ju.",
    description:
      "What to upload instead when the server refuses the file itself; trying again would not help",
  },
  "importer.error.serverError": {
    message:
      "Pri spracovaní vášho súboru došlo k chybe servera. Prosím, skúste to znova o niekoľko sekúnd.",
    description: "Description of server error",
  },
  // Preview Table
  "importer.preview.title": {
    message: "Náhľad importovaných údajov",
    description: "Title for preview table",
  },
  "importer.preview.description": {
    message: "Skontrolujte analyzované transakcie pred konfiguráciou účtov",
    description: "Description for preview table",
  },
  "importer.preview.validCount": {
    message: "{count} platné",
    description: "Badge label for valid transaction count ({count} rows)",
  },
  "importer.preview.validCount_one": {
    message: "{count} platná",
    description:
      "Badge label for valid transaction count, plural form for count category one",
  },
  "importer.preview.validCount_few": {
    message: "{count} platné",
    description:
      "Badge label for valid transaction count, plural form for count category few",
  },
  "importer.preview.validCount_many": {
    message: "{count} Platných",
    description:
      "Badge label for valid transaction count, plural form for count category many",
  },
  "importer.preview.validCount_other": {
    message: "{count} platné",
    description:
      "Badge label for valid transaction count, plural form for count category other",
  },
  "importer.preview.errorsCount": {
    message: "{count} chyby",
    description: "Badge label for error transaction count ({count} rows)",
  },
  "importer.preview.errorsCount_one": {
    message: "{count} chyba",
    description:
      "Badge label for error transaction count, plural form for count category one",
  },
  "importer.preview.errorsCount_few": {
    message: "{count} chyby",
    description:
      "Badge label for error transaction count, plural form for count category few",
  },
  "importer.preview.errorsCount_many": {
    message: "{count} Chýb",
    description:
      "Badge label for error transaction count, plural form for count category many",
  },
  "importer.preview.errorsCount_other": {
    message: "{count} chyby",
    description:
      "Badge label for error transaction count, plural form for count category other",
  },
  "importer.preview.errorsListedFirst": {
    message: "Riadky s chybami sú zobrazené ako prvé.",
    description: "Note above a Preview of several pages",
  },
  "importer.preview.row": {
    message: "Riadok",
    description: "Table header for row number column",
  },
  "importer.preview.fieldError": {
    message: "{field}: {message}",
    description:
      "Invalid preview row diagnostic: the localized column label, then its validation message",
  },
  "importer.configure.alreadyInLedger": {
    message: "Už je v knihe k {date}",
    description:
      "Shown under an import row that matches an existing transaction on the same day, source account, amount and currency; {date} is the row's date",
  },
  "importer.configure.duplicatesFound_one": {
    message:
      "{count} riadok sa zhoduje so záznamom, ktorý už je v knihe, a nie je vybraný. Ak ho chcete aj tak importovať, vyberte ho.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_few": {
    message:
      "{count} riadky sa zhodujú so záznamami, ktoré už sú v knihe, a nie sú vybrané. Ak ich chcete aj tak importovať, vyberte ich.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_many": {
    message:
      "{count} riadka sa zhoduje so záznamami, ktoré už sú v knihe, a nie sú vybrané. Ak ich chcete aj tak importovať, vyberte ich.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_other": {
    message:
      "{count} riadkov sa zhoduje so záznamami, ktoré už sú v knihe, a nie sú vybrané. Ak ich chcete aj tak importovať, vyberte ich.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.maybeInLedger_one": {
    message: "{count} vybratá transakcia už možno je vo vašej účtovnej knihe",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_few": {
    message: "{count} vybraté transakcie už možno sú vo vašej účtovnej knihe",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_many": {
    message: "{count} vybratej transakcie už možno je vo vašej účtovnej knihe",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_other": {
    message: "{count} vybratých transakcií už možno je vo vašej účtovnej knihe",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.notCheckedDescription": {
    message:
      "Vašu účtovnú knihu sa nepodarilo skontrolovať. O chvíľu to skúste znova. Ak napriek tomu importujete, čo už vo vašej účtovnej knihe je, započíta sa dvakrát.",
    description:
      "What the question beside Import says when the ledger did not answer whether it has the selected rows. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.stillOpenDescription": {
    message:
      "Predchádzajúci import zostal bez odpovede a jeho transakcie sa ešte môžu pridať. O chvíľu to skúste znova. Ak napriek tomu importujete, čo sa pridá, započíta sa dvakrát.",
    description:
      "What the question beside Import (importer.configure.maybeInLedger) says when an earlier import of some of the selected rows got no answer and the ledger does not show them yet. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.importAnyway": {
    message: "Napriek tomu importovať",
    description:
      "Button that imports all selected rows, also those that were not checked against the ledger",
  },
  "importer.configure.importAnywayHint": {
    message:
      "Ak sú transakcie správne tak, ako sú, môžete ich napriek tomu importovať.",
    description:
      "Follows common.errors.wouldBreakLedger beside Import, where the ledger refused the transactions for errors they would add. The button importer.configure.importAnyway follows",
  },
  "importer.configure.notChecked": {
    message: "Neskontrolovaná vo vašej účtovnej knihe",
    description:
      "Mark on an import row (a transaction) of which the ledger did not say whether it has it, in place of importer.configure.alreadyInLedger",
  },
  "importer.configure.sourceOpensAfterRow": {
    message: "Účet {account} sa otvára {openedAt}, po riadku {row} ({date}).",
    description:
      "Shown under Source Account when the ledger opens it after a selected row's date; {openedAt} is its open date, {row} the row number and {date} that row's date",
  },
  "importer.configure.sourceClosedBeforeRow": {
    message:
      "Účet {account} bol zatvorený {closedAt}, pred riadkom {row} ({date}).",
    description:
      "Shown under Source Account when the ledger closed it before a selected row's date; {closedAt} is its close date, {row} the row number and {date} that row's date",
  },
  "importer.preview.date": {
    message: "Dátum",
    description: "Table header for date column",
  },
  "importer.preview.payee": {
    message: "Príjemca",
    description: "Table header for payee column",
  },
  "importer.preview.description_column": {
    message: "Popis",
    description: "Table header for description column",
  },
  "importer.preview.amount": {
    message: "Suma",
    description: "Table header for amount column",
  },
  "importer.preview.noData": {
    message: "Žiadne údaje na zobrazenie",
    description: "Empty state message when no transactions",
  },
  "importer.preview.validationErrorsTitle": {
    message: "Nájdené chyby validácie",
    description: "Alert title for validation errors",
  },
  "importer.preview.skippedLines": {
    message: "{count} riadkov nad hlavičkou bolo preskočených.",
    description:
      "Preview notice: the file's header row was below its first line, and this many lines of text above it (an account name, a statement period, Excel's sep= line) were left out of the rows ({count} lines)",
  },
  "importer.preview.skippedLines_one": {
    message: "{count} riadok nad hlavičkou bol preskočený.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category one",
  },
  "importer.preview.skippedLines_few": {
    message: "{count} riadky nad hlavičkou boli preskočené.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category few",
  },
  "importer.preview.skippedLines_many": {
    message: "{count} riadka nad hlavičkou bolo preskočených.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category many",
  },
  "importer.preview.skippedLines_other": {
    message: "{count} riadkov nad hlavičkou bolo preskočených.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category other",
  },
  "importer.preview.recordWidthError": {
    message:
      "Tento záznam má iný počet polí ako stĺpce súboru. Odstráňte riadok alebo opravte súbor a nahrajte ho znova.",
    description:
      "Shown on a preview row whose CSV record has more or fewer fields than the file's header (four without one); editing its cells cannot fix it",
  },
  "importer.preview.dateOrder.dayFirst": {
    message:
      "Žiadny dátum v tomto súbore nemá deň väčší ako 12, preto sa dátumy prečítali s dňom na prvom mieste: {example} je {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.monthFirst": {
    message:
      "Žiadny dátum v tomto súbore nemá deň väčší ako 12, preto sa dátumy prečítali s mesiacom na prvom mieste: {example} je {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.readDayFirst": {
    message: "Čítať s dňom na prvom mieste",
    description: "Button that re-reads the file's dates with the day first",
  },
  "importer.preview.dateOrder.readMonthFirst": {
    message: "Čítať s mesiacom na prvom mieste",
    description: "Button that re-reads the file's dates with the month first",
  },
  "importer.preview.validationErrorsMessage": {
    message:
      "Niektoré riadky majú chyby validácie. Prosím, opravte ich pred pokračovaním alebo budú počas importu preskočené.",
    description: "Alert message explaining validation errors",
  },
  "importer.preview.uploadDifferentFile": {
    message: "Nahrať iný súbor",
    description: "Button to go back to upload step",
  },
  "importer.preview.continueToConfig": {
    message: "Pokračovať na konfiguráciu",
    description: "Button to proceed to configuration step",
  },
  "importer.preview.dateFormat": {
    message: "RRRR-MM-DD",
    description: "Placeholder for date input format",
  },
  "importer.preview.payeePlaceholder": {
    message: "Meno príjemcu",
    description: "Placeholder for payee input",
  },
  "importer.preview.descriptionPlaceholder": {
    message: "Popis",
    description: "Placeholder for description input",
  },
  "importer.preview.amountPlaceholder": {
    message: "0.00",
    description: "Placeholder for amount input",
  },
  "importer.preview.clickToEdit": {
    message: "Kliknite na úpravu",
    description: "Placeholder text for editable cells",
  },
  "importer.preview.multilineHint": {
    message: "Enter uloží. Shift+Enter pridá riadok.",
    description:
      "Hint under a multiline editable cell explaining the commit shortcut",
  },
  "importer.preview.actions": {
    message: "Akcie",
    description: "Table header for actions column",
  },
  "importer.preview.deleteRow": {
    message: "Odstrániť riadok {row}",
    description: "Aria label for delete row button",
  },
  "importer.preview.emptyFileTitle": {
    message: "Nenašli sa žiadne transakcie",
    description: "Title when file is parsed but contains no data",
  },
  "importer.preview.emptyFileDescription": {
    message:
      "Súbor bol úspešne analyzovaný, ale nenašli sa žiadne údaje o transakciách. Skontrolujte svoj súbor a skúste to znova.",
    description: "Description when file is parsed but contains no data",
  },
  "importer.preview.retryUpload": {
    message: "Skúsiť iný súbor",
    description: "Button text to retry file upload",
  },

  // Configure Step
  "importer.configure.title": {
    message: "Konfigurovať nastavenia importu",
    description: "Title for configuration step",
  },
  "importer.configure.description": {
    message:
      "Nastavte zdrojový účet a menu pre všetky transakcie, potom priraďte cieľové účty pre každý riadok",
    description: "Description for configuration step",
  },
  "importer.configure.sourceAccount": {
    message: "Zdrojový účet",
    description: "Label for source account field",
  },
  "importer.configure.sourceAccountPlaceholder": {
    message: "Vyberte zdrojový účet...",
    description: "Placeholder for source account selector",
  },
  "importer.configure.sourceAccountHint": {
    message: "Bankový účet, z ktorého pochádzajú tieto transakcie",
    description: "Hint text for source account field",
  },
  "importer.configure.purchasesPositive": {
    message: "Tento súbor uvádza nákupy ako kladné sumy",
    description:
      "Label of a switch under Source Account, shown for a credit card or other liability account: the uploaded file writes a purchase as 40.00 instead of -40.00",
  },
  "importer.configure.purchasesPositiveHint": {
    message:
      "Zapnutím sa zmení znamienko každej sumy, takže nákup zvýši to, čo dlhujete.",
    description:
      "Hint under the switch 'This file lists purchases as positive amounts'",
  },
  "importer.configure.looksReversed": {
    message:
      "Znamienka vyzerajú opačne. Sú nižšie nákupy kladné alebo platby záporné? Ak áno, zapnite túto možnosť.",
    description:
      "Question under the switch 'This file lists purchases as positive amounts' when the rows look signed the other way round; 'below' is the table of rows",
  },
  "importer.configure.currency": {
    message: "Mena",
    description: "Label for currency field",
  },
  "importer.configure.currencyHint": {
    message: "Mena pre všetky transakcie",
    description: "Hint text for currency field",
  },
  "importer.configure.currencyConflict_one": {
    message:
      "{count} riadok ({rows}) je v {symbol} ({currencies}), ale tento import by ho zaúčtoval ako {currency}.",
    description:
      "Import refusal: a selected row's amount carries a currency symbol that is not the chosen import currency. {count} is 1, {rows} the row number, {symbol} the symbol from the bank file (€, £…), {currencies} the currencies it can mean, {currency} the selected currency code",
  },
  "importer.configure.currencyConflict_few": {
    message:
      "{count} riadky ({rows}) sú v {symbol} ({currencies}), ale tento import by ich zaúčtoval ako {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyConflict_many": {
    message:
      "{count} riadka ({rows}) je v {symbol} ({currencies}), ale tento import by ich zaúčtoval ako {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyConflict_other": {
    message:
      "{count} riadkov ({rows}) je v {symbol} ({currencies}), ale tento import by ich zaúčtoval ako {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_one": {
    message:
      "{count} riadok ({rows}) je v {code}, ale tento import by ho zaúčtoval ako {currency}.",
    description:
      "Import refusal: a selected row's amount carries an ISO currency code beside the number, as mBank's -1 234,56 PLN does, and it is not the chosen import currency. {count} is 1, {rows} the row number, {code} the code from the bank file (EUR, PLN…), {currency} the selected currency code",
  },
  "importer.configure.currencyCodeConflict_few": {
    message:
      "{count} riadky ({rows}) sú v {code}, ale tento import by ich zaúčtoval ako {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_many": {
    message:
      "{count} riadka ({rows}) je v {code}, ale tento import by ich zaúčtoval ako {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_other": {
    message:
      "{count} riadkov ({rows}) je v {code}, ale tento import by ich zaúčtoval ako {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.headerCurrencyConflict": {
    message:
      "Hlavička stĺpca {column} uvádza, že jeho sumy sú v {headerCurrency}, ale tento import by ich zaúčtoval ako {currency}.",
    description:
      "Import refusal: the bank file's amount column names its currency in its header, as N26's Amount (EUR) does, and the chosen import currency is another. {column} is the column's name as the file writes it, {headerCurrency} the currency its code names, or the currencies its symbol (€, £…) can mean as a localized or-list, {currency} the selected currency code",
  },
  "importer.configure.currencyConflictRemedy": {
    message:
      "Jeden import účtuje iba jednu menu. Vyberte menu týchto riadkov alebo zrušte ich výber a importujte ich samostatne. Nič sa neimportovalo.",
    description:
      "How to resolve a currency conflict before importing: no conversion happens, so the user picks the matching currency or splits the file",
  },
  "importer.configure.assignTargetAccounts": {
    message: "Priradiť cieľové účty",
    description: "Heading for account mapping section",
  },
  "importer.configure.back": {
    message: "Späť",
    description: "Button to go back to previous step",
  },
  "importer.configure.importing": {
    message: "Importuje sa...",
    description: "Button text while importing",
  },
  "importer.configure.importButton": {
    message: "Importovať {count} transakcií",
    description:
      "Button text to import transactions with count (base key for pluralization)",
  },
  "importer.configure.importButton_one": {
    message: "Importovať {count} transakciu",
    description: "Button text to import single transaction with count",
  },
  "importer.configure.importButton_few": {
    message: "Importovať {count} transakcie",
    description: "Button text to import 2\u20134 transactions with count",
  },
  "importer.configure.importButton_many": {
    message: "Importovať {count} transakcie",
    description: "Button text to import fractional transactions with count",
  },
  "importer.configure.importButton_other": {
    message: "Importovať {count} transakcií",
    description: "Button text to import multiple transactions with count",
  },
  "importer.configure.partiallyImported_one": {
    message:
      "Prvá {count} transakcia bola importovaná a už nie je vybraná. Ostatné neboli importované: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form one",
  },
  "importer.configure.partiallyImported_few": {
    message:
      "Prvé {count} transakcie boli importované a už nie sú vybrané. Ostatné neboli importované: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form few",
  },
  "importer.configure.partiallyImported_many": {
    message:
      "Prvé {count} transakcie boli importované a už nie sú vybrané. Ostatné neboli importované: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form many",
  },
  "importer.configure.partiallyImported_other": {
    message:
      "Prvých {count} transakcií bolo importovaných a už nie sú vybrané. Ostatné neboli importované: {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form other",
  },
  "importer.configure.partiallyUnconfirmed_one": {
    message:
      "Prvá {count} transakcia bola importovaná a už nie je vybraná. Ostatné nie sú potvrdené: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form one",
  },
  "importer.configure.partiallyUnconfirmed_few": {
    message:
      "Prvé {count} transakcie boli importované a už nie sú vybrané. Ostatné nie sú potvrdené: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form few",
  },
  "importer.configure.partiallyUnconfirmed_many": {
    message:
      "Prvé {count} transakcie boli importované a už nie sú vybrané. Ostatné nie sú potvrdené: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form many",
  },
  "importer.configure.partiallyUnconfirmed_other": {
    message:
      "Prvých {count} transakcií bolo importovaných a už nie sú vybrané. Ostatné nie sú potvrdené: {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form other",
  },
  "importer.configure.unconfirmedTitle": {
    message: "Import nie je potvrdený",
    description:
      "Title of the message beside Import when no answer came back, so that the transactions may or may not be in the ledger",
  },
  "importer.configure.importUnconfirmed": {
    message:
      "Transakcie sa možno aj tak pridali, preto pred opätovným importom skontrolujte Denník.",
    description:
      "Follows the reason an import failed when no answer came back from the ledger, so that the transactions may have been added. Shown beside Import, also alone",
  },
  "importer.configure.landedAfterAll": {
    message:
      "Import zostal bez odpovede, ale vyznačené riadky sú vo vašej účtovnej knihe.",
    description:
      "Takes the place of importer.configure.unconfirmedTitle and its text once the ledger shows the transactions of that import. The marks on the rows are importer.configure.alreadyInLedger, and the rows are no longer selected: avoid a word that also means selected",
  },
  "importer.configure.sourceAccountRequired": {
    message: "Zdrojový účet je povinný",
    description: "Validation error for missing source account",
  },
  "importer.configure.currencyRequired": {
    message: "Mena je povinná",
    description: "Validation error for missing currency",
  },
  "importer.configure.atLeastOneTransaction": {
    message: "Vyžaduje sa aspoň jedna transakcia",
    description: "Validation error when no transactions",
  },
  "importer.configure.allSelectedNeedAccount": {
    message: "Všetky vybrané transakcie musia mať cieľový účet",
    description: "Validation error for selected transactions without account",
  },
  "importer.configure.atLeastOneSelected": {
    message: "Musí byť vybratá aspoň jedna transakcia",
    description: "Validation error when no transactions selected",
  },

  // Account Mapping Table
  "importer.accountMapping.searchPlaceholder": {
    message: "Vyhľadať podľa popisu...",
    description: "Placeholder for search input",
  },
  "importer.accountMapping.filterByAmount": {
    message: "Filtrovať podľa sumy",
    description: "Placeholder for amount filter",
  },
  "importer.accountMapping.allAmounts": {
    message: "Všetky sumy",
    description: "Filter option for all amounts",
  },
  "importer.accountMapping.positiveOnly": {
    message: "Nulové alebo kladné",
    description:
      "Filter option for amounts of zero or more: zero amounts are included, negative ones are not",
  },
  "importer.accountMapping.negativeOnly": {
    message: "Len záporné",
    description: "Filter option for negative amounts",
  },
  "importer.accountMapping.selectAll": {
    message: "Vybrať všetky viditeľné riadky",
    description: "Aria label for select all checkbox",
  },
  "importer.accountMapping.targetAccount": {
    message: "Cieľový účet",
    description: "Table header for target account column",
  },
  "importer.accountMapping.categorizing": {
    message: "Kategorizuje sa...",
    description: "Button text while AI is categorizing",
  },
  "importer.accountMapping.aiFill": {
    message: "AI vyplnenie",
    description: "Button text for AI categorization",
  },
  "importer.accountMapping.noMatch": {
    message: "Žiadne transakcie nezodpovedajú vašim filtrom",
    description: "Empty state when filters return no results",
  },
  "importer.accountMapping.noConfigure": {
    message: "Žiadne transakcie na konfiguráciu",
    description: "Empty state when no transactions available",
  },
  "importer.accountMapping.selectTransaction": {
    message: "Vybrať transakciu",
    description:
      "Aria label for transaction checkbox (number will be appended)",
  },
  "importer.accountMapping.selectAccountPlaceholder": {
    message: "Vybrať účet...",
    description: "Placeholder for account selector",
  },
  "importer.accountMapping.requiredForSelected": {
    message: "Povinné pre vybrané riadky",
    description: "Validation error for missing target account",
  },
  "importer.accountMapping.missingAccountAlert": {
    message:
      "{count} transakciám chýbajú cieľové účty. Prosím, priraďte cieľové účty všetkým vybraným riadkom pred importom.",
    description:
      "Alert message for transactions missing target accounts (base key for pluralization)",
  },
  "importer.accountMapping.missingAccountAlert_one": {
    message:
      "{count} transakcii chýba cieľový účet. Prosím, priraďte cieľové účty všetkým vybraným riadkom pred importom.",
    description: "Alert message for single transaction missing target account",
  },
  "importer.accountMapping.missingAccountAlert_few": {
    message:
      "{count} transakciám chýbajú cieľové účty. Prosím, priraďte cieľové účty všetkým vybraným riadkom pred importom.",
    description:
      "Alert message for 2\u20134 transactions missing target accounts",
  },
  "importer.accountMapping.missingAccountAlert_many": {
    message:
      "{count} transakciám chýbajú cieľové účty. Prosím, priraďte cieľové účty všetkým vybraným riadkom pred importom.",
    description:
      "Alert message for fractional transactions missing target accounts",
  },
  "importer.accountMapping.missingAccountAlert_other": {
    message:
      "{count} transakciám chýbajú cieľové účty. Prosím, priraďte cieľové účty všetkým vybraným riadkom pred importom.",
    description:
      "Alert message for multiple transactions missing target accounts",
  },
  "importer.accountMapping.unavailableAccountAlert_one": {
    message:
      "{count} riadok používa účet, na ktorý kniha v jeho dátume nemôže účtovať. Pred importom zmeňte účet alebo zrušte výber riadka.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_few": {
    message:
      "{count} riadky používajú účty, na ktoré kniha v ich dátumoch nemôže účtovať. Pred importom zmeňte účty alebo zrušte výber riadkov.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_many": {
    message:
      "{count} riadka používa účty, na ktoré kniha v ich dátumoch nemôže účtovať. Pred importom zmeňte účty alebo zrušte výber riadkov.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_other": {
    message:
      "{count} riadkov používa účty, na ktoré kniha v ich dátumoch nemôže účtovať. Pred importom zmeňte účty alebo zrušte výber riadkov.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.aiSuccess": {
    message: "AI kategorizácia dokončená!",
    description: "Toast title for successful AI categorization",
  },
  "importer.accountMapping.aiSuccessDescription": {
    message: "Úspešne kategorizovaných {count} transakcií",
    description:
      "Toast description for AI categorization (base key for pluralization)",
  },
  "importer.accountMapping.aiSuccessDescription_one": {
    message: "Úspešne kategorizovaná {count} transakcia",
    description: "Toast description for single transaction categorization",
  },
  "importer.accountMapping.aiSuccessDescription_few": {
    message: "Úspešne kategorizované {count} transakcie",
    description: "Toast description for 2\u20134 transactions categorization",
  },
  "importer.accountMapping.aiSuccessDescription_many": {
    message: "Úspešne kategorizované {count} transakcie",
    description: "Toast description for fractional transactions categorization",
  },
  "importer.accountMapping.aiSuccessDescription_other": {
    message: "Úspešne kategorizovaných {count} transakcií",
    description: "Toast description for multiple transactions categorization",
  },
  "importer.accountMapping.aiNoneApplied": {
    message: "Žiadny návrh nebol dosť spoľahlivý na vyplnenie cieľového účtu.",
    description:
      "Toast description when AI Fill completed but no suggestion was confident enough to fill a target",
  },
  "importer.accountMapping.aiFailed": {
    message: "AI kategorizácia zlyhala",
    description: "Toast title for failed AI categorization",
  },

  // Importing Step
  "importer.importing.title": {
    message: "Importujú sa transakcie...",
    description: "Title shown during import process",
  },
  "importer.importing.description": {
    message: "Prosím, počkajte, kým pridávame vaše transakcie do hlavnej knihy",
    description: "Description shown during import process",
  },

  // Finish Step
  "importer.finish.successTitle": {
    message: "Import úspešný!",
    description: "Title for successful import",
  },
  "importer.finish.successMessage": {
    message: "Úspešne importovaných {count} transakcií",
    description:
      "Success message for transactions with count (base key for pluralization)",
  },
  "importer.finish.successMessage_one": {
    message: "Úspešne importovaná {count} transakcia",
    description: "Success message for single transaction with count",
  },
  "importer.finish.successMessage_few": {
    message: "Úspešne importované {count} transakcie",
    description: "Success message for 2\u20134 transactions with count",
  },
  "importer.finish.successMessage_many": {
    message: "Úspešne importované {count} transakcie",
    description: "Success message for fractional transactions with count",
  },
  "importer.finish.successMessage_other": {
    message: "Úspešne importovaných {count} transakcií",
    description: "Success message for multiple transactions with count",
  },
  "importer.finish.viewJournal": {
    message: "Zobraziť denník",
    description: "Button to view journal after import",
  },
  "importer.finish.importMore": {
    message: "Importovať viac",
    description: "Button to import more transactions",
  },
  "importer.finish.failedTitle": {
    message: "Import zlyhal",
    description: "Title for failed import",
  },
  "importer.finish.failedMessage": {
    message: "Pri importovaní transakcií došlo k chybe",
    description: "Default error message for failed import",
  },
  "page.importer.title": {
    message: "Inteligentný import",
    description: "Page title for the importer page",
  },
  "importer.preview.editCellLabel": {
    message: "Upraviť {field}, riadok {row}. Aktuálna hodnota: {value}",
    description: "Accessible label for an editable import cell",
  },
  "importer.preview.editFieldLabel": {
    message: "{field}, riadok {row}",
    description: "Accessible label for the open editor of an import cell",
  },
  "importer.validation.dateRequired": {
    message: "Vyžaduje sa dátum",
    description: "Validation error for a missing import date",
  },
  "importer.validation.invalidDateFormat": {
    message: "Neplatný formát dátumu. Očakáva sa RRRR-MM-DD",
    description: "Validation error for an invalid import date",
  },
  "importer.validation.dateMixedOrder": {
    message:
      "Tento stĺpec má dátumy s dňom na prvom mieste ({dayFirst}) aj s mesiacom na prvom mieste ({monthFirst}). Zadajte tento dátum ako RRRR-MM-DD alebo v súbore použite jedno poradie a nahrajte ho znova.",
    description:
      "Validation error when a date column proves both day-first and month-first order; {dayFirst} and {monthFirst} are dates from the file proving each",
  },
  "importer.validation.invalidDateValue": {
    message: "Tento dátum v kalendári neexistuje. Skontrolujte mesiac a deň",
    description:
      "Validation error when a date is written YYYY-MM-DD but is not a calendar day, such as 2026-02-30",
  },
  "importer.validation.payeeRequired": {
    message: "Vyžaduje sa príjemca platby",
    description: "Validation error for a missing import payee",
  },
  "importer.validation.descriptionRequired": {
    message: "Vyžaduje sa popis",
    description: "Validation error for a missing import description",
  },
  "importer.validation.amountRequired": {
    message: "Vyžaduje sa suma",
    description: "Validation error for a missing import amount",
  },
  "importer.validation.amountInvalid": {
    message: "Čiastka musí byť platné číslo",
    description: "Validation error for an invalid import amount",
  },
  "importer.validation.amountMixedDecimals": {
    message:
      "Tento stĺpec mieša desatinné bodky (1,234.56) a desatinné čiarky (1.234,56). V jednom stĺpci použite jeden zápis.",
    description:
      "Validation error when an import amount column mixes point and comma decimal marks",
  },
  "importer.validation.amountUnsupportedPrecision": {
    message:
      "Túto sumu nemožno importovať presne — skráťte ju, aby sa zachovali všetky číslice",
    description:
      "Validation error when Number conversion would change the exact decimal value",
  },
};

export default skImporter;
