export interface TranslationEntry {
  message: string;
  description: string;
}

const frImporter: Record<string, TranslationEntry> = {
  "importer.access.signedOut": {
    message: "Connectez-vous pour importer des transactions dans ce registre.",
    description: "Explanation when a signed-out visitor opens the importer",
  },
  "importer.access.title": {
    message: "Importation indisponible",
    description: "Title when the importer cannot be used",
  },
  "importer.access.readOnly": {
    message:
      "Vous avez un accès en lecture seule à ce livre. L’importation de transactions nécessite un accès en écriture. Vous pouvez toujours consulter le journal, les fichiers et les requêtes.",
    description: "Explanation when the user cannot write to the ledger",
  },
  "importer.access.unresolved": {
    message:
      "L’accès en écriture n’a pas pu être confirmé. L’importation reste indisponible tant que vos autorisations sur le livre ne sont pas établies.",
    description: "Explanation when ledger write permissions are unavailable",
  },
  // Premium Banner

  // File Upload
  "importer.upload.fileSizeError": {
    message:
      "Ce fichier dépasse la limite de 10 Mo. Veuillez essayer un fichier plus petit.",
    description: "Error message when file size exceeds limit",
  },
  "importer.upload.unsupportedFormatError": {
    message:
      "Ce type de fichier n'est pas pris en charge. Veuillez utiliser un fichier CSV, PDF, OFX ou image (JPEG, PNG, GIF, WebP).",
    description: "Error message for unsupported file format",
  },
  "importer.upload.unsupportedImageError": {
    message:
      "Les images {format} ne peuvent pas être lues. Enregistrez ou exportez l'image en JPEG ou PNG, puis importez ce fichier.",
    description:
      "Refusal of an image the AI parser cannot read, such as an iPhone photo; {format} is its format such as HEIC, TIFF or SVG",
  },
  "importer.upload.spreadsheetFormatError": {
    message:
      "Les fichiers de tableur ({extension}) ne sont pas encore pris en charge. Dans votre tableur, enregistrez ou exportez la feuille au format CSV UTF-8, puis importez ce fichier.",
    description:
      "Refusal of a spreadsheet upload, with how to save it as CSV; {extension} is the file's extension such as .xlsx",
  },
  "importer.upload.parsingFile": {
    message: "Lecture de votre fichier\u2026",
    description: "Loading message while parsing file",
  },
  "importer.upload.chooseDifferentFile": {
    message: "Choisir un autre fichier",
    description: "Button to select a different file",
  },
  "importer.upload.dragAndDrop": {
    message: "Déposez votre fichier ici",
    description: "Instructions for drag and drop upload",
  },
  "importer.upload.supportedFormats": {
    message: "Compatible avec CSV, PDF, OFX et images jusqu'à 10 Mo",
    description: "Supported file formats hint",
  },
  "importer.upload.csvRowLimit_one": {
    message: "Les fichiers CSV peuvent contenir jusqu’à {count} ligne",
    description:
      "Upload hint: the most rows one CSV import takes, plural form one",
  },
  "importer.upload.csvRowLimit_many": {
    message: "Les fichiers CSV peuvent contenir jusqu’à {count} lignes",
    description:
      "Upload hint: the most rows one CSV import takes, plural form many",
  },
  "importer.upload.csvRowLimit_other": {
    message: "Les fichiers CSV peuvent contenir jusqu’à {count} lignes",
    description:
      "Upload hint: the most rows one CSV import takes, plural form other",
  },
  "importer.upload.chooseFile": {
    message: "Parcourir les fichiers",
    description: "Button to open file picker",
  },
  "importer.upload.csvFormatExample": {
    message: "Référence de format CSV",
    description: "Label for CSV format example section",
  },
  "importer.upload.csvFormatHint": {
    message:
      "Utilisez des colonnes pour Date, Description et Montant, ainsi que Bénéficiaire si votre fichier en a une ; les autres colonnes, comme Solde, sont ignorées. Les lignes au-dessus de la ligne d'en-tête, comme le nom du compte ou la période du relevé, sont ignorées. La colonne de date peut aussi s'intituler Transaction Date, Posting Date, Post Date ou Booking Date. Les dates peuvent s'écrire 2026-08-25, 08/25/2026, 25/08/2026, 25.08.2026 ou 25 Aug 2026, et l'ordre du jour et du mois est déduit du fichier. Les valeurs négatives représentent les dépenses. Les montants doivent être importés exactement — les valeurs qui perdraient des chiffres sont signalées pour que vous puissiez les raccourcir avant de continuer.",
    description: "Instructions for CSV file format",
  },
  "importer.upload.aiProcessingHint": {
    message:
      "Les PDF, fichiers OFX et images sont analysés automatiquement par l'IA — aucun formatage manuel nécessaire.",
    description: "Hint about AI processing for non-CSV files",
  },

  // Parsing Progress
  "importer.parsing.detectingFormat": {
    message: "Détection du format du fichier...",
    description: "Message while detecting file format",
  },
  "importer.parsing.clientParsing": {
    message: "Analyse du CSV sur votre appareil...",
    description: "Message during client-side CSV parsing",
  },
  "importer.parsing.serverParsing": {
    message: "Traitement par l'IA (cela peut prendre 5 à 15 secondes)...",
    description: "Message during server-side AI parsing",
  },
  "importer.parsing.processing": {
    message: "Traitement en cours...",
    description: "Generic processing message",
  },
  "importer.parsing.serverParsingDescription": {
    message:
      "Utilisation de l'IA pour extraire les données de transaction de votre fichier",
    description: "Description of AI parsing process",
  },
  "importer.parsing.clientParsingDescription": {
    message: "Traitement local rapide pour le format CSV standard",
    description: "Description of local CSV parsing",
  },

  // Parse Errors
  "importer.error.uploadDifferentFile": {
    message: "Télécharger un autre fichier",
    description: "Button to upload a different file after error",
  },
  "importer.aiOffer.title": {
    message: "Nous n'avons pas pu lire les colonnes de ce CSV",
    description:
      "Title when a CSV's columns could not be read by the free client parser",
  },
  "importer.aiOffer.description": {
    message:
      "L'import intelligent lit gratuitement les fichiers CSV avec les colonnes Date, Description et Montant, et éventuellement Bénéficiaire. Ce fichier peut être lu par l'IA, ce qui utilise vos jetons d'IA.",
    description:
      "Explains the free CSV format and that AI parsing spends AI tokens",
  },
  "importer.aiOffer.reason.malformed": {
    message:
      "L'enregistrement {record} n'est pas un CSV valide : un guillemet reste ouvert, ou du texte suit un guillemet fermant.",
    description:
      "Why the free reading refused a CSV: a record breaks CSV quoting; {record} is the record's number in the file",
  },
  "importer.aiOffer.reason.columns": {
    message:
      "La ligne d'en-tête ne nomme pas exactement une fois chacune des colonnes Date, Description et Montant, ou elle nomme plus d'une colonne Bénéficiaire.",
    description:
      "Why the free reading refused a CSV: its header lacks a date, description or amount column, names one twice, or names more than one payee column",
  },
  "importer.aiOffer.reason.columnsOnLine": {
    message:
      "La ligne d'en-tête (ligne {line}) ne nomme pas exactement une fois chacune des colonnes Date, Description et Montant, ou elle nomme plus d'une colonne Bénéficiaire.",
    description:
      "Why the free reading refused a CSV: its header row, found below lines it skipped, lacks a date, description or amount column, names one twice, or names more than one payee column; {line} is the header's line number in the file",
  },
  "importer.aiOffer.reason.unknownHeader": {
    message:
      "La ligne {line} ressemble à une ligne d'en-tête, mais l'import intelligent ne connaît pas ces noms de colonnes : {columns}.",
    description:
      "Why the free reading refused a CSV: the line above its transactions names columns, but in words Smart Import does not read; {line} is that line's number in the file and {columns} its cells as a list",
  },
  "importer.aiOffer.reason.currencyColumn": {
    message:
      "La colonne {column} donne à chaque ligne sa propre devise, mais l'import gratuit comptabilise chaque ligne dans la seule devise que vous choisissez.",
    description:
      "Why the free reading refused a CSV: it has a currency column; {column} is the column's name as the file writes it",
  },
  "importer.aiOffer.reason.directionColumn": {
    message:
      "La colonne {column} indique si chaque ligne est un débit ou un crédit, mais l'import gratuit le déduit du signe de chaque montant.",
    description:
      "Why the free reading refused a CSV: a column of DEBIT/CREDIT words beside unsigned amounts; {column} is the column's name",
  },
  "importer.aiOffer.reason.unnamedDirectionColumn": {
    message:
      "La colonne {position}, qui n'a pas de nom, indique si chaque ligne est un débit ou un crédit, mais l'import gratuit le déduit du signe de chaque montant.",
    description:
      "Why the free reading refused a CSV: a column with a blank header holding debit/credit words (such as S/H) beside unsigned amounts; {position} is the column's place in the header, counting from 1",
  },
  "importer.aiOffer.reason.amountColumn": {
    message:
      "La colonne {column} contient un autre montant, mais l'import gratuit prend le montant de chaque ligne dans la seule colonne Montant.",
    description:
      "Why the free reading refused a CSV: a second amount column such as Debit, Credit or Withdrawals; {column} is the column's name",
  },
  "importer.aiOffer.parseWithAi": {
    message: "Analyser avec l'IA (utilise des jetons d'IA)",
    description:
      "Button that parses the unreadable CSV with AI, spending AI tokens",
  },
  "importer.error.aiQuotaReached": {
    message: "Vous avez utilisé les jetons d'IA de ce mois-ci",
    description:
      "Title when AI parsing of a CSV is refused because the month's AI tokens are used up",
  },
  "importer.error.aiQuotaReachedCsv": {
    message:
      "L'analyse par l'IA sera de nouveau disponible le mois prochain ou avec Premium. Un CSV avec les colonnes Date, Bénéficiaire, Description et Montant s'importe toujours gratuitement.",
    description:
      "Explains when AI parsing returns and that a well-formed CSV still imports for free",
  },
  "importer.error.premiumRequired": {
    message: "Fonction premium requise",
    description: "Title for premium required error",
  },
  "importer.error.premiumRequiredDescription": {
    message: "Le type de fichier actuel nécessite une analyse par IA",
    description: "Description of why premium is required",
  },
  "importer.error.upgradeToPlan": {
    message: "Passer à {plan}",
    description:
      "Heading over the paywall's upgrade button; {plan} is the plan the button recommends (the next tier up).",
  },
  "importer.error.upgradePlan": {
    message: "Changer d'offre",
    description:
      "Heading over the paywall's upgrade button when no higher self-serve plan exists.",
  },
  "importer.error.upgradeDescription": {
    message:
      "Analysez automatiquement les fichiers PDF, OFX et images avec l'IA",
    description: "Description of premium parsing features",
  },
  "importer.error.upgradeNow": {
    message: "Mettre à niveau maintenant",
    description: "Button text to start upgrade process",
  },
  "importer.error.or": {
    message: "Ou",
    description: "Separator between upgrade and CSV options",
  },
  "importer.error.useCsvFormat": {
    message: "Utiliser le format CSV",
    description: "Label for CSV alternative option",
  },
  "importer.error.csvFreeAccess": {
    message:
      "Les fichiers CSV peuvent être analysés gratuitement sans accès premium",
    description: "Description of free CSV parsing",
  },
  "importer.error.downloadCsvExample": {
    message: "Télécharger un exemple CSV",
    description: "Button text to download CSV example file",
  },
  "importer.error.failedToParse": {
    message: "Échec de l'analyse du fichier",
    description: "Title for parse failure error",
  },
  "importer.error.notUtf8": {
    message: "Le fichier n'est pas du texte UTF-8",
    description: "Title when an uploaded CSV is not UTF-8 text",
  },
  "importer.error.notUtf8Description": {
    message:
      "Ce CSV contient des caractères qui ne sont pas de l'UTF-8 valide : l'importer modifierait le texte des bénéficiaires et des descriptions. Enregistrez-le à nouveau au format CSV UTF-8 depuis votre banque ou votre tableur, puis importez ce fichier.",
    description: "How to re-save a CSV that is not UTF-8 text",
  },
  "importer.error.emptyFile": {
    message: "Ce fichier est vide",
    description: "Title when an uploaded CSV is empty",
  },
  "importer.error.emptyFileDescription": {
    message:
      "Ce CSV ne contient rien à importer. Exportez de nouveau le relevé depuis votre banque, puis importez le nouveau fichier.",
    description: "What to do when an uploaded CSV has nothing in it",
  },
  "importer.error.tooManyRows": {
    message: "Ce fichier contient trop de lignes",
    description: "Title when a CSV has more rows than one import takes",
  },
  "importer.error.tooManyRowsDescription_one": {
    message:
      "L’import intelligent lit au plus {count} ligne par fichier CSV. Divisez le relevé en fichiers plus petits, par exemple un par trimestre, puis importez-les l’un après l’autre.",
    description:
      "How to import a CSV past the row limit {count}, plural form one",
  },
  "importer.error.tooManyRowsDescription_many": {
    message:
      "L’import intelligent lit au plus {count} lignes par fichier CSV. Divisez le relevé en fichiers plus petits, par exemple un par trimestre, puis importez-les l’un après l’autre.",
    description:
      "How to import a CSV past the row limit {count}, plural form many",
  },
  "importer.error.tooManyRowsDescription_other": {
    message:
      "L’import intelligent lit au plus {count} lignes par fichier CSV. Divisez le relevé en fichiers plus petits, par exemple un par trimestre, puis importez-les l’un après l’autre.",
    description:
      "How to import a CSV past the row limit {count}, plural form other",
  },
  "importer.error.tooManyRowsForAi": {
    message:
      "L’IA ne peut pas lister toutes les lignes de ce fichier en un seul import. Divisez le relevé en fichiers plus petits, par exemple un par mois, puis importez-les l’un après l’autre.",
    description:
      "How to import a PDF, OFX or image statement with more rows than AI parsing can return at once; the title is importer.error.tooManyRows",
  },
  "importer.error.unreadableFile": {
    message: "Ce fichier ne peut pas être lu",
    description:
      "Title when the server refuses the uploaded file itself, such as an image format the AI cannot read",
  },
  "importer.error.unreadableFileDescription": {
    message:
      "L'import intelligent ne peut pas lire ce fichier comme un relevé. Importez un export CSV, PDF ou OFX de votre banque, ou enregistrez une photo du relevé en JPEG ou PNG et importez-la.",
    description:
      "What to upload instead when the server refuses the file itself; trying again would not help",
  },
  "importer.error.serverError": {
    message:
      "Une erreur serveur s'est produite lors du traitement de votre fichier. Veuillez réessayer dans quelques secondes.",
    description: "Description of server error",
  },
  // Preview Table
  "importer.preview.title": {
    message: "Aperçu des données importées",
    description: "Title for preview table",
  },
  "importer.preview.description": {
    message:
      "Examinez les transactions analysées avant de configurer les comptes",
    description: "Description for preview table",
  },
  "importer.preview.validCount": {
    message: "{count} valides",
    description: "Badge label for valid transaction count ({count} rows)",
  },
  "importer.preview.validCount_one": {
    message: "{count} valide",
    description:
      "Badge label for valid transaction count, plural form for count category one",
  },
  "importer.preview.validCount_many": {
    message: "{count} valides",
    description:
      "Badge label for valid transaction count, plural form for count category many",
  },
  "importer.preview.validCount_other": {
    message: "{count} valides",
    description:
      "Badge label for valid transaction count, plural form for count category other",
  },
  "importer.preview.errorsCount": {
    message: "{count} erreurs",
    description: "Badge label for error transaction count ({count} rows)",
  },
  "importer.preview.errorsCount_one": {
    message: "{count} erreur",
    description:
      "Badge label for error transaction count, plural form for count category one",
  },
  "importer.preview.errorsCount_many": {
    message: "{count} erreurs",
    description:
      "Badge label for error transaction count, plural form for count category many",
  },
  "importer.preview.errorsCount_other": {
    message: "{count} erreurs",
    description:
      "Badge label for error transaction count, plural form for count category other",
  },
  "importer.preview.errorsListedFirst": {
    message: "Les lignes contenant des erreurs sont affichées en premier.",
    description: "Note above a Preview of several pages",
  },
  "importer.preview.row": {
    message: "Ligne",
    description: "Table header for row number column",
  },
  "importer.preview.fieldError": {
    message: "{field} : {message}",
    description:
      "Invalid preview row diagnostic: the localized column label, then its validation message",
  },
  "importer.configure.alreadyInLedger": {
    message: "Déjà dans le grand livre le {date}",
    description:
      "Shown under an import row that matches an existing transaction on the same day, source account, amount and currency; {date} is the row's date",
  },
  "importer.configure.duplicatesFound_one": {
    message:
      "{count} ligne correspond à une écriture déjà présente dans le grand livre et a été désélectionnée. Sélectionnez-la pour l’importer quand même.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_many": {
    message:
      "{count} lignes correspondent à des écritures déjà présentes dans le grand livre et ont été désélectionnées. Sélectionnez-les pour les importer quand même.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.duplicatesFound_other": {
    message:
      "{count} lignes correspondent à des écritures déjà présentes dans le grand livre et ont été désélectionnées. Sélectionnez-les pour les importer quand même.",
    description:
      "Status above the import table counting rows that match existing entries and were left unselected",
  },
  "importer.configure.maybeInLedger_one": {
    message:
      "{count} transaction sélectionnée est peut-être déjà dans votre livre de comptes",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_many": {
    message:
      "{count} transactions sélectionnées sont peut-être déjà dans votre livre de comptes",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.maybeInLedger_other": {
    message:
      "{count} transactions sélectionnées sont peut-être déjà dans votre livre de comptes",
    description:
      "Title of the question beside Import about selected rows of which the ledger did not say whether it has them - interpolation: {count} is how many",
  },
  "importer.configure.notCheckedDescription": {
    message:
      "Votre livre de comptes n'a pas pu être vérifié. Réessayez dans un instant. Si vous importez quand même, ce qui est déjà dans votre livre de comptes comptera deux fois.",
    description:
      "What the question beside Import says when the ledger did not answer whether it has the selected rows. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.stillOpenDescription": {
    message:
      "Une importation précédente est restée sans réponse et ses transactions peuvent encore être ajoutées. Réessayez dans un instant. Si vous importez quand même, ce qui sera ajouté comptera deux fois.",
    description:
      "What the question beside Import (importer.configure.maybeInLedger) says when an earlier import of some of the selected rows got no answer and the ledger does not show them yet. The buttons common.tryAgain, which checks again, and importer.configure.importAnyway follow",
  },
  "importer.configure.importAnyway": {
    message: "Importer quand même",
    description:
      "Button that imports all selected rows, also those that were not checked against the ledger",
  },
  "importer.configure.importAnywayHint": {
    message:
      "Si les transactions sont correctes telles quelles, vous pouvez les importer quand même.",
    description:
      "Follows common.errors.wouldBreakLedger beside Import, where the ledger refused the transactions for errors they would add. The button importer.configure.importAnyway follows",
  },
  "importer.configure.notChecked": {
    message: "Non vérifiée dans votre livre de comptes",
    description:
      "Mark on an import row (a transaction) of which the ledger did not say whether it has it, in place of importer.configure.alreadyInLedger",
  },
  "importer.configure.sourceOpensAfterRow": {
    message: "{account} ouvre le {openedAt}, après la ligne {row} ({date}).",
    description:
      "Shown under Source Account when the ledger opens it after a selected row's date; {openedAt} is its open date, {row} the row number and {date} that row's date",
  },
  "importer.configure.sourceClosedBeforeRow": {
    message:
      "{account} a été clôturé le {closedAt}, avant la ligne {row} ({date}).",
    description:
      "Shown under Source Account when the ledger closed it before a selected row's date; {closedAt} is its close date, {row} the row number and {date} that row's date",
  },
  "importer.preview.date": {
    message: "Date",
    description: "Table header for date column",
  },
  "importer.preview.payee": {
    message: "Bénéficiaire",
    description: "Table header for payee column",
  },
  "importer.preview.description_column": {
    message: "Description",
    description: "Table header for description column",
  },
  "importer.preview.amount": {
    message: "Montant",
    description: "Table header for amount column",
  },
  "importer.preview.noData": {
    message: "Aucune donnée à afficher",
    description: "Empty state message when no transactions",
  },
  "importer.preview.validationErrorsTitle": {
    message: "Erreurs de validation détectées",
    description: "Alert title for validation errors",
  },
  "importer.preview.skippedLines": {
    message: "{count} lignes au-dessus de la ligne d'en-tête ont été ignorées.",
    description:
      "Preview notice: the file's header row was below its first line, and this many lines of text above it (an account name, a statement period, Excel's sep= line) were left out of the rows ({count} lines)",
  },
  "importer.preview.skippedLines_one": {
    message: "{count} ligne au-dessus de la ligne d'en-tête a été ignorée.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category one",
  },
  "importer.preview.skippedLines_many": {
    message: "{count} lignes au-dessus de la ligne d'en-tête ont été ignorées.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category many",
  },
  "importer.preview.skippedLines_other": {
    message: "{count} lignes au-dessus de la ligne d'en-tête ont été ignorées.",
    description:
      "Preview notice that lines of text above the header row were skipped, plural form for count category other",
  },
  "importer.preview.recordWidthError": {
    message:
      "Cet enregistrement n’a pas le même nombre de champs que les colonnes du fichier. Supprimez la ligne, ou corrigez le fichier et importez-le à nouveau.",
    description:
      "Shown on a preview row whose CSV record has more or fewer fields than the file's header (four without one); editing its cells cannot fix it",
  },
  "importer.preview.dateOrder.dayFirst": {
    message:
      "Aucune date de ce fichier n'a un jour supérieur à 12, donc ses dates ont été lues avec le jour en premier : {example} correspond au {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.monthFirst": {
    message:
      "Aucune date de ce fichier n'a un jour supérieur à 12, donc ses dates ont été lues avec le mois en premier : {example} correspond au {date}.",
    description:
      "When no date decides day or month first, the order used; {example} is a date as the file writes it, {date} that date written out",
  },
  "importer.preview.dateOrder.readDayFirst": {
    message: "Lire le jour en premier",
    description: "Button that re-reads the file's dates with the day first",
  },
  "importer.preview.dateOrder.readMonthFirst": {
    message: "Lire le mois en premier",
    description: "Button that re-reads the file's dates with the month first",
  },
  "importer.preview.validationErrorsMessage": {
    message:
      "Certaines lignes contiennent des erreurs de validation. Veuillez les corriger avant de continuer, sinon elles seront ignorées lors de l'importation.",
    description: "Alert message explaining validation errors",
  },
  "importer.preview.uploadDifferentFile": {
    message: "Télécharger un autre fichier",
    description: "Button to go back to upload step",
  },
  "importer.preview.continueToConfig": {
    message: "Continuer la configuration",
    description: "Button to proceed to configuration step",
  },
  "importer.preview.dateFormat": {
    message: "AAAA-MM-JJ",
    description: "Placeholder for date input format",
  },
  "importer.preview.payeePlaceholder": {
    message: "Nom du bénéficiaire",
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
    message: "Cliquer pour modifier",
    description: "Placeholder text for editable cells",
  },
  "importer.preview.multilineHint": {
    message: "Entrée enregistre. Maj+Entrée ajoute une ligne.",
    description:
      "Hint under a multiline editable cell explaining the commit shortcut",
  },
  "importer.preview.actions": {
    message: "Actions",
    description: "Table header for actions column",
  },
  "importer.preview.deleteRow": {
    message: "Supprimer la ligne {row}",
    description: "Aria label for delete row button",
  },
  "importer.preview.emptyFileTitle": {
    message: "Aucune transaction trouvée",
    description: "Title when file is parsed but contains no data",
  },
  "importer.preview.emptyFileDescription": {
    message:
      "Le fichier a été analysé avec succès, mais aucune donnée de transaction n'a été trouvée. Veuillez vérifier votre fichier et réessayer.",
    description: "Description when file is parsed but contains no data",
  },
  "importer.preview.retryUpload": {
    message: "Essayer un autre fichier",
    description: "Button text to retry file upload",
  },

  // Configure Step
  "importer.configure.title": {
    message: "Configurer les paramètres d'importation",
    description: "Title for configuration step",
  },
  "importer.configure.description": {
    message:
      "Définissez le compte source et la devise pour toutes les transactions, puis attribuez des comptes cibles pour chaque ligne",
    description: "Description for configuration step",
  },
  "importer.configure.sourceAccount": {
    message: "Compte source",
    description: "Label for source account field",
  },
  "importer.configure.sourceAccountPlaceholder": {
    message: "Sélectionner le compte source...",
    description: "Placeholder for source account selector",
  },
  "importer.configure.sourceAccountHint": {
    message: "Le compte bancaire d'où proviennent ces transactions",
    description: "Hint text for source account field",
  },
  "importer.configure.purchasesPositive": {
    message: "Ce fichier affiche les achats en montants positifs",
    description:
      "Label of a switch under Source Account, shown for a credit card or other liability account: the uploaded file writes a purchase as 40.00 instead of -40.00",
  },
  "importer.configure.purchasesPositiveHint": {
    message:
      "Activer cette option inverse le signe de chaque montant : un achat augmente alors ce que vous devez.",
    description:
      "Hint under the switch 'This file lists purchases as positive amounts'",
  },
  "importer.configure.looksReversed": {
    message:
      "Les signes semblent inversés. Voyez-vous ci-dessous des achats positifs ou des paiements négatifs ? Si oui, activez cette option.",
    description:
      "Question under the switch 'This file lists purchases as positive amounts' when the rows look signed the other way round; 'below' is the table of rows",
  },
  "importer.configure.currency": {
    message: "Devise",
    description: "Label for currency field",
  },
  "importer.configure.currencyHint": {
    message: "Devise pour toutes les transactions",
    description: "Hint text for currency field",
  },
  "importer.configure.currencyConflict_one": {
    message:
      "{count} ligne ({rows}) est libellée en {symbol} ({currencies}), mais cette importation la comptabiliserait en {currency}.",
    description:
      "Import refusal: a selected row's amount carries a currency symbol that is not the chosen import currency. {count} is 1, {rows} the row number, {symbol} the symbol from the bank file (€, £…), {currencies} the currencies it can mean, {currency} the selected currency code",
  },
  "importer.configure.currencyConflict_many": {
    message:
      "{count} lignes ({rows}) sont libellées en {symbol} ({currencies}), mais cette importation les comptabiliserait en {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyConflict_other": {
    message:
      "{count} lignes ({rows}) sont libellées en {symbol} ({currencies}), mais cette importation les comptabiliserait en {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry a currency symbol other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_one": {
    message:
      "{count} ligne ({rows}) est libellée en {code}, mais cette importation la comptabiliserait en {currency}.",
    description:
      "Import refusal: a selected row's amount carries an ISO currency code beside the number, as mBank's -1 234,56 PLN does, and it is not the chosen import currency. {count} is 1, {rows} the row number, {code} the code from the bank file (EUR, PLN…), {currency} the selected currency code",
  },
  "importer.configure.currencyCodeConflict_many": {
    message:
      "{count} lignes ({rows}) sont libellées en {code}, mais cette importation les comptabiliserait en {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.currencyCodeConflict_other": {
    message:
      "{count} lignes ({rows}) sont libellées en {code}, mais cette importation les comptabiliserait en {currency}.",
    description:
      "Import refusal for several selected rows whose amounts carry an ISO currency code other than the chosen import currency. {rows} lists their row numbers, possibly ending in …",
  },
  "importer.configure.headerCurrencyConflict": {
    message:
      "L'en-tête de la colonne {column} indique que ses montants sont en {headerCurrency}, mais cette importation les comptabiliserait en {currency}.",
    description:
      "Import refusal: the bank file's amount column names its currency in its header, as N26's Amount (EUR) does, and the chosen import currency is another. {column} is the column's name as the file writes it, {headerCurrency} the currency its code names, or the currencies its symbol (€, £…) can mean as a localized or-list, {currency} the selected currency code",
  },
  "importer.configure.currencyConflictRemedy": {
    message:
      "Une importation ne comptabilise qu’une seule devise. Choisissez la devise de ces lignes, ou désélectionnez-les et importez-les séparément. Rien n’a été importé.",
    description:
      "How to resolve a currency conflict before importing: no conversion happens, so the user picks the matching currency or splits the file",
  },
  "importer.configure.assignTargetAccounts": {
    message: "Attribuer des comptes cibles",
    description: "Heading for account mapping section",
  },
  "importer.configure.back": {
    message: "Retour",
    description: "Button to go back to previous step",
  },
  "importer.configure.importing": {
    message: "Importation en cours...",
    description: "Button text while importing",
  },
  "importer.configure.importButton": {
    message: "Importer {count} transactions",
    description:
      "Button text to import transactions with count (base key for pluralization)",
  },
  "importer.configure.importButton_one": {
    message: "Importer {count} transaction",
    description: "Button text to import single transaction with count",
  },
  "importer.configure.importButton_other": {
    message: "Importer {count} transactions",
    description: "Button text to import multiple transactions with count",
  },
  "importer.configure.importButton_many": {
    message: "Importer {count} transactions",
    description: "Button text to import multiple transactions with count",
  },
  "importer.configure.partiallyImported_one": {
    message:
      "{count} transaction, la première, a été importée et n’est plus sélectionnée. Les autres n’ont pas été importées : {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form one",
  },
  "importer.configure.partiallyImported_many": {
    message:
      "Les {count} premières transactions ont été importées et ne sont plus sélectionnées. Les autres n’ont pas été importées : {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form many",
  },
  "importer.configure.partiallyImported_other": {
    message:
      "Les {count} premières transactions ont été importées et ne sont plus sélectionnées. Les autres n’ont pas été importées : {message}",
    description:
      "A later import batch was refused after {count} rows landed, plural form other",
  },
  "importer.configure.partiallyUnconfirmed_one": {
    message:
      "{count} transaction, la première, a été importée et n’est plus sélectionnée. Les autres ne sont pas confirmées : {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form one",
  },
  "importer.configure.partiallyUnconfirmed_many": {
    message:
      "Les {count} premières transactions ont été importées et ne sont plus sélectionnées. Les autres ne sont pas confirmées : {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form many",
  },
  "importer.configure.partiallyUnconfirmed_other": {
    message:
      "Les {count} premières transactions ont été importées et ne sont plus sélectionnées. Les autres ne sont pas confirmées : {message}",
    description:
      "An import got no answer after {count} rows landed; {message} is the reason and importer.configure.importUnconfirmed, plural form other",
  },
  "importer.configure.unconfirmedTitle": {
    message: "Importation non confirmée",
    description:
      "Title of the message beside Import when no answer came back, so that the transactions may or may not be in the ledger",
  },
  "importer.configure.importUnconfirmed": {
    message:
      "Les transactions ont peut-être quand même été ajoutées : vérifiez le Journal avant de les importer à nouveau.",
    description:
      "Follows the reason an import failed when no answer came back from the ledger, so that the transactions may have been added. Shown beside Import, also alone",
  },
  "importer.configure.landedAfterAll": {
    message:
      "L'importation est restée sans réponse, mais les lignes signalées sont dans votre livre de comptes.",
    description:
      "Takes the place of importer.configure.unconfirmedTitle and its text once the ledger shows the transactions of that import. The marks on the rows are importer.configure.alreadyInLedger, and the rows are no longer selected: avoid a word that also means selected",
  },
  "importer.configure.sourceAccountRequired": {
    message: "Le compte source est obligatoire",
    description: "Validation error for missing source account",
  },
  "importer.configure.currencyRequired": {
    message: "La devise est obligatoire",
    description: "Validation error for missing currency",
  },
  "importer.configure.atLeastOneTransaction": {
    message: "Au moins une transaction est requise",
    description: "Validation error when no transactions",
  },
  "importer.configure.allSelectedNeedAccount": {
    message:
      "Toutes les transactions sélectionnées doivent avoir un compte cible",
    description: "Validation error for selected transactions without account",
  },
  "importer.configure.atLeastOneSelected": {
    message: "Au moins une transaction doit être sélectionnée",
    description: "Validation error when no transactions selected",
  },

  // Account Mapping Table
  "importer.accountMapping.searchPlaceholder": {
    message: "Rechercher par description...",
    description: "Placeholder for search input",
  },
  "importer.accountMapping.filterByAmount": {
    message: "Filtrer par montant",
    description: "Placeholder for amount filter",
  },
  "importer.accountMapping.allAmounts": {
    message: "Tous les montants",
    description: "Filter option for all amounts",
  },
  "importer.accountMapping.positiveOnly": {
    message: "Nuls ou positifs",
    description:
      "Filter option for amounts of zero or more: zero amounts are included, negative ones are not",
  },
  "importer.accountMapping.negativeOnly": {
    message: "Négatifs uniquement",
    description: "Filter option for negative amounts",
  },
  "importer.accountMapping.selectAll": {
    message: "Sélectionner toutes les lignes visibles",
    description: "Aria label for select all checkbox",
  },
  "importer.accountMapping.targetAccount": {
    message: "Compte cible",
    description: "Table header for target account column",
  },
  "importer.accountMapping.categorizing": {
    message: "Catégorisation en cours...",
    description: "Button text while AI is categorizing",
  },
  "importer.accountMapping.aiFill": {
    message: "Remplissage IA",
    description: "Button text for AI categorization",
  },
  "importer.accountMapping.noMatch": {
    message: "Aucune transaction ne correspond à vos filtres",
    description: "Empty state when filters return no results",
  },
  "importer.accountMapping.noConfigure": {
    message: "Aucune transaction à configurer",
    description: "Empty state when no transactions available",
  },
  "importer.accountMapping.selectTransaction": {
    message: "Sélectionner la transaction",
    description:
      "Aria label for transaction checkbox (number will be appended)",
  },
  "importer.accountMapping.selectAccountPlaceholder": {
    message: "Sélectionner un compte...",
    description: "Placeholder for account selector",
  },
  "importer.accountMapping.requiredForSelected": {
    message: "Obligatoire pour les lignes sélectionnées",
    description: "Validation error for missing target account",
  },
  "importer.accountMapping.missingAccountAlert": {
    message:
      "{count} transactions n'ont pas de comptes cibles. Veuillez attribuer des comptes cibles à toutes les lignes sélectionnées avant d'importer.",
    description:
      "Alert message for transactions missing target accounts (base key for pluralization)",
  },
  "importer.accountMapping.missingAccountAlert_one": {
    message:
      "{count} transaction n'a pas de compte cible. Veuillez attribuer des comptes cibles à toutes les lignes sélectionnées avant d'importer.",
    description: "Alert message for single transaction missing target account",
  },
  "importer.accountMapping.missingAccountAlert_other": {
    message:
      "{count} transactions n'ont pas de comptes cibles. Veuillez attribuer des comptes cibles à toutes les lignes sélectionnées avant d'importer.",
    description:
      "Alert message for multiple transactions missing target accounts",
  },
  "importer.accountMapping.unavailableAccountAlert_one": {
    message:
      "{count} ligne utilise un compte sur lequel le grand livre ne peut pas comptabiliser à sa date. Changez le compte ou désélectionnez la ligne avant d’importer.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_many": {
    message:
      "{count} lignes utilisent des comptes sur lesquels le grand livre ne peut pas comptabiliser à leurs dates. Changez les comptes ou désélectionnez les lignes avant d’importer.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.unavailableAccountAlert_other": {
    message:
      "{count} lignes utilisent des comptes sur lesquels le grand livre ne peut pas comptabiliser à leurs dates. Changez les comptes ou désélectionnez les lignes avant d’importer.",
    description:
      "Alert counting selected rows whose source or target account is not open on the row's date, so the ledger would refuse the import",
  },
  "importer.accountMapping.missingAccountAlert_many": {
    message:
      "{count} transactions n'ont pas de comptes cibles. Veuillez attribuer des comptes cibles à toutes les lignes sélectionnées avant d'importer.",
    description:
      "Alert message for multiple transactions missing target accounts",
  },
  "importer.accountMapping.aiSuccess": {
    message: "Catégorisation IA terminée !",
    description: "Toast title for successful AI categorization",
  },
  "importer.accountMapping.aiSuccessDescription": {
    message: "{count} transactions catégorisées avec succès",
    description:
      "Toast description for AI categorization (base key for pluralization)",
  },
  "importer.accountMapping.aiSuccessDescription_one": {
    message: "{count} transaction catégorisée avec succès",
    description: "Toast description for single transaction categorization",
  },
  "importer.accountMapping.aiSuccessDescription_other": {
    message: "{count} transactions catégorisées avec succès",
    description: "Toast description for multiple transactions categorization",
  },
  "importer.accountMapping.aiSuccessDescription_many": {
    message: "{count} transactions catégorisées avec succès",
    description: "Toast description for multiple transactions categorization",
  },
  "importer.accountMapping.aiNoneApplied": {
    message:
      "Aucune suggestion n'était assez fiable pour remplir un compte de destination.",
    description:
      "Toast description when AI Fill completed but no suggestion was confident enough to fill a target",
  },
  "importer.accountMapping.aiFailed": {
    message: "Échec de la catégorisation IA",
    description: "Toast title for failed AI categorization",
  },

  // Importing Step
  "importer.importing.title": {
    message: "Importation des transactions en cours...",
    description: "Title shown during import process",
  },
  "importer.importing.description": {
    message:
      "Veuillez patienter pendant que nous ajoutons vos transactions au grand livre",
    description: "Description shown during import process",
  },

  // Finish Step
  "importer.finish.successTitle": {
    message: "Importation réussie !",
    description: "Title for successful import",
  },
  "importer.finish.successMessage": {
    message: "{count} transactions importées avec succès",
    description:
      "Success message for transactions with count (base key for pluralization)",
  },
  "importer.finish.successMessage_one": {
    message: "{count} transaction importée avec succès",
    description: "Success message for single transaction with count",
  },
  "importer.finish.successMessage_other": {
    message: "{count} transactions importées avec succès",
    description: "Success message for multiple transactions with count",
  },
  "importer.finish.successMessage_many": {
    message: "{count} transactions importées avec succès",
    description: "Success message for multiple transactions with count",
  },
  "importer.finish.viewJournal": {
    message: "Voir le journal",
    description: "Button to view journal after import",
  },
  "importer.finish.importMore": {
    message: "Importer plus",
    description: "Button to import more transactions",
  },
  "importer.finish.failedTitle": {
    message: "Échec de l'importation",
    description: "Title for failed import",
  },
  "importer.finish.failedMessage": {
    message: "Une erreur s'est produite lors de l'importation des transactions",
    description: "Default error message for failed import",
  },
  "page.importer.title": {
    message: "Import intelligent",
    description: "Page title for the importer page",
  },
  "importer.preview.editCellLabel": {
    message: "Modifiez {field}, ligne {row}. Valeur actuelle : {value}",
    description: "Accessible label for an editable import cell",
  },
  "importer.preview.editFieldLabel": {
    message: "{field}, ligne {row}",
    description: "Accessible label for the open editor of an import cell",
  },
  "importer.validation.dateRequired": {
    message: "La date est requise",
    description: "Validation error for a missing import date",
  },
  "importer.validation.invalidDateFormat": {
    message: "Format de date invalide. Prévu AAAA-MM-JJ",
    description: "Validation error for an invalid import date",
  },
  "importer.validation.dateMixedOrder": {
    message:
      "Cette colonne contient des dates avec le jour en premier ({dayFirst}) et avec le mois en premier ({monthFirst}). Saisissez cette date au format AAAA-MM-JJ, ou utilisez un seul ordre dans le fichier et importez-le à nouveau.",
    description:
      "Validation error when a date column proves both day-first and month-first order; {dayFirst} and {monthFirst} are dates from the file proving each",
  },
  "importer.validation.invalidDateValue": {
    message:
      "Cette date n’existe pas dans le calendrier. Vérifiez le mois et le jour",
    description:
      "Validation error when a date is written YYYY-MM-DD but is not a calendar day, such as 2026-02-30",
  },
  "importer.validation.payeeRequired": {
    message: "Le bénéficiaire est requis",
    description: "Validation error for a missing import payee",
  },
  "importer.validation.descriptionRequired": {
    message: "Une description est requise",
    description: "Validation error for a missing import description",
  },
  "importer.validation.amountRequired": {
    message: "Un montant est requis",
    description: "Validation error for a missing import amount",
  },
  "importer.validation.amountInvalid": {
    message: "Le montant doit être un nombre valide",
    description: "Validation error for an invalid import amount",
  },
  "importer.validation.amountMixedDecimals": {
    message:
      "Cette colonne mélange des décimales à point (1,234.56) et à virgule (1.234,56). Utilisez une seule convention par colonne.",
    description:
      "Validation error when an import amount column mixes point and comma decimal marks",
  },
  "importer.validation.amountUnsupportedPrecision": {
    message:
      "Ce montant ne peut pas être importé exactement — raccourcissez-le pour conserver chaque chiffre",
    description:
      "Validation error when Number conversion would change the exact decimal value",
  },
};

export default frImporter;
