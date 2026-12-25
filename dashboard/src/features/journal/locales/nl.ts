export interface TranslationEntry {
  message: string;
  description: string;
}

const nlJournal: Record<string, TranslationEntry> = {
  "journal.openEntryWithContext": {
    message: "Boeking {entry} openen (rij {position})",
    description:
      "Accessible name for opening Entry Context, including the entry identity and row position",
  },
  "journal.showEntryPostings_one": {
    message: "{count} boeking voor {entry} tonen (rij {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.showEntryPostings_other": {
    message: "{count} boekingen voor {entry} tonen (rij {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_one": {
    message: "{count} boeking voor {entry} verbergen (rij {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_other": {
    message: "{count} boekingen voor {entry} verbergen (rij {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.visibleEntryPostings_one": {
    message: "{count} boeking getoond voor {entry} (rij {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.visibleEntryPostings_other": {
    message: "{count} boekingen getoond voor {entry} (rij {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.entryCount_one": {
    message: "{shown} boeking",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.entryCount_other": {
    message: "{shown} boekingen",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.multiplePostings": {
    message: "Meerdere boekingen",
    description:
      "In a Journal row's amount column, for an entry no single amount sums up, such as a payroll",
  },
  "journal.entryHeader": {
    message: "Boeking",
    description:
      "Column header (for screen readers) over each Journal entry's name and details",
  },
  "journal.showLabel": {
    message: "Tonen",
    description:
      "Caption before the Journal's display toggles (Metadata, Postings): what each row shows",
  },
  "journal.otherStatus": {
    message: "Overige",
    description:
      "Beside the literal flag on the Journal's third flag filter: transactions with a flag other than cleared (*) or pending (!)",
  },
  "journal.entryTypes": {
    message: "Boekingstypen",
    description:
      "On narrow screens, the Journal's control that lists and opens the entry-type and display choices",
  },
  "journal.allEntryTypes": {
    message: "Alle",
    description:
      "Shown in the Journal's entry-type control when no type is chosen, so every type is listed",
  },
  "journal.editSource": {
    message: "Bron bewerken",
    description:
      "On a phone, the button in an entry's dialog that reveals the entry's source text for editing",
  },
  "journal.balanceMatches": {
    message: "Klopt",
    description:
      "Beside a balance assertion in the Journal whose asserted amount matches the ledger's balance",
  },
  "journal.balanceNotChecked": {
    message: "Niet gecontroleerd omdat de rekening nog niet geopend was",
    description:
      "Journal warning for a balance assertion without an account Open directive on or before its date. Links to the ledger errors.",
  },
  "journal.balanceFailed": {
    message: "Mislukt",
    description:
      "Status on a Journal balance assertion whose expected and actual balances differ",
  },
  "journal.balanceTooMuch": {
    message: "{amount} te veel",
    description:
      "The actual balance exceeds the assertion by {amount}, including its unit",
  },
  "journal.balanceTooLittle": {
    message: "{amount} te weinig",
    description:
      "The actual balance is below the assertion by {amount}, including its unit",
  },
  "journal.balanceOffBy": {
    message: "Wijkt {amount} af",
    description:
      "Beside a balance assertion in the Journal that does not match; {amount} is the difference with its currency",
  },
  "journal.layoutLabel": {
    message: "Indeling",
    description:
      "Name of the Journal's choice between one line per entry and entries grouped by day",
  },
  "journal.densityCompact": {
    message: "Beknopt",
    description:
      "Journal layout: one line per entry with date and status columns, for reconciling",
  },
  "journal.densityComfortable": {
    message: "Ruim",
    description:
      "Journal layout: entries grouped under their day, two lines each, for reading",
  },
  "journal.statusLabel": {
    message: "Status",
    description:
      "Name of the Journal's group of transaction filters by flag: all, cleared (*), pending (!), other",
  },
  "journal.viewLabel": {
    message: "Weergave",
    description:
      "Button on the Journal's filter bar, on phones and tablets, that opens what each row shows and the layout",
  },
  "journal.openRegister": {
    message: "{account} bekijken met lopend saldo",
    description:
      "Link above the Journal when it is filtered to one account, to that account's register, which shows the balance after every entry; {account} is the full account name",
  },
  "journal.readFailedLedgerUnchanged": {
    message:
      "Er is niets veranderd in je grootboek. Probeer het opnieuw of kom over een minuut terug.",
    description:
      "Under the Journal's error heading when its entries could not be read because of a server error, beside a Try Again button",
  },
  "journal.account": {
    message: "Rekening",
    description: "Singular form of account, used as tab label",
  },
  "journal.accountPlaceholder": {
    message: "Rekening (e.g., Assets:Bank:Checking)",
    description: "Placeholder for account field",
  },
  "journal.accountRequired": {
    message: "Rekening is vereist",
    description: "Validation error when account is missing",
  },
  "journal.addNewJournalEntry": {
    message: "Nieuwe journaalpost toevoegen",
    description: "Aria label for add new journal entry button",
  },
  "journal.amountMustBeNumber": {
    message: "Bedrag moet een geldig getal zijn",
    description: "Validation error when amount is not numeric",
  },
  "journal.amountPlaceholder": {
    message: "Bedrag (bijv. 100.00)",
    description:
      "Placeholder for amount field. The example 100.00 denotes the amount field's input syntax; its digits and decimal point must stay invariant.",
  },
  "journal.amountRequired": {
    message: "Bedrag is verplicht",
    description: "Validation error when amount is missing",
  },
  "journal.amountBlankShared": {
    message:
      "Boekingsregel {number} heeft een bedrag nodig: maar één boekingsregel mag leeg blijven.",
    description:
      "Shown under a new transaction's blank amount when another posting is blank too, so neither can be balanced automatically; {number} is the posting's position, 1 for the first",
  },
  "journal.amountNothingToBalance": {
    message:
      "Boekingsregel {number} heeft een bedrag nodig: er blijft niets in {currency} over om te verrekenen.",
    description:
      "Shown under a new transaction's blank amount when the other postings leave nothing in its currency to balance automatically; {number} is the posting's position, {currency} a currency code such as USD",
  },
  "journal.atLeastTwoPostings": {
    message: "Er zijn minstens twee boekingen vereist",
    description: "Validation error when less than two postings exist",
  },
  "journal.balance": {
    message: "Saldo",
    description: "Balance entry type",
  },
  "journal.balanceHeader": {
    message: "Saldo",
    description: "Table header for balance column",
  },
  "journal.balancesAfterEntry": {
    message: "Saldi na boeking",
    description: "Section header showing account balances after transaction",
  },
  "journal.balancesBeforeEntry": {
    message: "Saldi voor boeking",
    description: "Section header showing account balances before transaction",
  },
  "journal.budget": {
    message: "B",
    description: "Label for budget custom subtype filter",
  },
  "journal.budgetEntries": {
    message: "Budgetposten",
    description: "Filter tooltip for budget entries",
  },
  "journal.cleared": {
    message: "*",
    description: "Label for cleared transaction subtype filter",
  },
  "journal.clearedTransactions": {
    message: "Bevestigde transacties",
    description: "Filter tooltip for cleared transactions",
  },
  "journal.close": {
    message: "Sluiten",
    description: "Close account entry type filter",
  },
  "journal.createNewJournalEntry": {
    message: "Maak een nieuwe journaalpost voor dit grootboek",
    description: "Dialog description for new entry",
  },
  "journal.createAccountEntry": {
    message: "Accountvermelding aanmaken",
    description:
      "Button text to create an open account entry in the new directive dialog",
  },
  "journal.createBalanceEntry": {
    message: "Balansregel aanmaken",
    description: "Button text to create balance entry",
  },
  "journal.balanceCheckedAtStartOfDay": {
    message:
      "Een saldo wordt gecontroleerd aan het begin van de datum, vóór de transacties van die dag. Gebruik voor het eindsaldo van een afschrift de dag na het einde van het afschrift.",
    description:
      "Under the New Entry Balance form's fields: when the ledger checks a balance assertion, and which date to give a bank statement's closing balance",
  },
  "journal.balanceUseNextDay": {
    message: "Volgende dag gebruiken, {date}",
    description:
      "Button beside the ledger's refusal of a balance entry; it changes only the Date field to the following day and sends nothing. {date} is that day as yyyy-MM-dd, e.g. 2026-08-21",
  },
  "journal.createNoteEntry": {
    message: "Notitievermelding aanmaken",
    description: "Button text to create note entry",
  },
  "journal.createTransactionEntry": {
    message: "Transactie aanmaken",
    description: "Button text to create transaction entry",
  },
  "journal.currencyPlaceholder": {
    message: "Valuta (bijv. EUR)",
    description: "Placeholder for currency field",
  },
  "journal.currencyRequired": {
    message: "Valuta is verplicht",
    description: "Validation error when currency is missing",
  },
  "journal.custom": {
    message: "Aangepast",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "Goed",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "Gebeurtenis",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "Zoekopdracht",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "Datum",
    description: "Label for date field",
  },
  "journal.discovered": {
    message: "O",
    description: "Label for discovered document subtype filter",
  },
  "journal.discoveredDocuments": {
    message: "Ontdekte documenten",
    description: "Filter tooltip for discovered documents",
  },
  "journal.copyLink": {
    message: "Link kopiëren",
    description: "Button that copies the URL of this ledger entry's page",
  },
  "journal.document": {
    message: "Document",
    description: "Document entry type filter",
  },
  "journal.downloadFilteredEntries": {
    message:
      "Downloadt brontransacties en saldoassertions beperkt door de geselecteerde datum, rekening en zoekexpressie. Filters voor boekingstype en transactiestatus gelden niet.",
    description: "Honest scope for the plaintext journal export dialog",
  },
  "journal.openEntryPage": {
    message: "Boekingspagina openen",
    description: "Link to the standalone page for this ledger entry",
  },
  "journal.entryContext": {
    message: "Context van boeking",
    description: "Dialog title for entry context",
  },
  "journal.entryNotFound": {
    message: "Boeking niet gevonden in {ledgerName}",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "De boeking is mogelijk gewijzigd of verwijderd. Bij het wijzigen van een boeking verandert de link ernaartoe.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.entryContextDescription": {
    message: "Bron en bestandslocatie voor {entry}.",
    description:
      "Screen-reader description of the entry context dialog; {entry} is the entry's date, payee and narration",
  },
  "journal.entryCreatedSuccess": {
    message: "Boeking succesvol aangemaakt",
    description: "Success message after creating entry",
  },
  "journal.entryHiddenByFilters": {
    message: "Deze filters verbergen de nieuwe boeking. {filters}",
    description:
      "Success toast description naming the time or account filters hiding the new entry",
  },
  "journal.clearEntryFilters": {
    message: "Deze filters wissen",
    description:
      "Success toast action to clear the filters hiding the new entry",
  },
  "journal.entryLocation": {
    message: "Locatie:",
    description: "Label for entry location in file",
  },
  "journal.entryLocationUnavailable": {
    message: "Bronlocatie niet beschikbaar",
    description:
      "Getoond wanneer de entry-context geen navigeerbaar bestand/regel heeft",
  },
  "journal.entrySource": {
    message: "Brontekst van de boeking",
    description: "Accessible name of the journal entry's source editor",
  },
  "journal.openEntrySource": {
    message: "Bron openen op {location}",
    description: "Accessible name for the entry source location control",
  },
  "journal.errorLoadingJournalEntries": {
    message: "Fout bij laden journaalposten",
    description: "Error message prefix for journal loading failures",
  },
  "journal.export": {
    message: "Exporteren",
    description: "Button label to export",
  },
  "journal.exportJournal": {
    message: "Journaal exporteren",
    description: "Dialog title for exporting journal",
  },
  "journal.exporting": {
    message: "Exporteren...",
    description: "Button state while exporting",
  },
  "journal.failedToCreateBalance": {
    message: "Saldo aanmaken mislukt",
    description: "Error message when balance entry creation fails",
  },
  "journal.failedToCreateNote": {
    message: "Notitie aanmaken mislukt",
    description: "Error message when note entry creation fails",
  },
  "journal.failedToCreateTransaction": {
    message: "Transactie aanmaken mislukt",
    description: "Error message when transaction creation fails",
  },
  "journal.failedToExportJournal": {
    message: "Journaal exporteren mislukt",
    description: "Error message when journal export fails",
  },
  "journal.flag": {
    message: "Vlag",
    description: "Accessible name for the journal flag column",
  },
  "journal.notBooked": {
    message: "Niet geboekt, telt niet mee",
    description:
      "Badge on a journal transaction the ledger could not book (for example a sale with no matching lot): it is listed so it can be fixed, but no balance counts it",
  },
  "journal.accountJournalTable": {
    message: "Rekeningjournaal",
    description: "Accessible name for the account journal table",
  },
  "journal.journalTable": {
    message: "Journaal",
    description: "Accessible name for the ledger journal table",
  },
  "journal.journal": {
    message: "Journaal",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.journalExportedSuccess": {
    message: "Journaal succesvol geëxporteerd",
    description: "Success message after exporting journal",
  },
  "journal.linked": {
    message: "G",
    description: "Label for linked document subtype filter",
  },
  "journal.linkedDocuments": {
    message: "Gekoppelde documenten",
    description: "Filter tooltip for linked documents",
  },
  "journal.loadingEntryContext": {
    message: "Context laden...",
    description: "Loading message while fetching entry context",
  },
  "journal.metadata": {
    message: "Metadata",
    description: "Label for metadata toggle filter",
  },
  "journal.narrationPlaceholder": {
    message: "Omschrijving",
    description: "Placeholder for narration field",
  },
  "journal.narrationTagsAndLinksHint": {
    message:
      "Voeg tags ({tagExample}) of links ({linkExample}) toe aan het einde.",
    description: "Hint for adding tags and links after transaction narration",
  },
  "journal.newEntry": {
    message: "Nieuwe boeking",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "Geen valuta's gevonden",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "Geen journaalposten gevonden voor de huidige filters.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noJournalEntriesOfSelectedTypes": {
    message: "Er zijn nog geen journaalposten van de geselecteerde typen.",
    description: "Empty journal message without a scope filter",
  },
  "journal.noNarrationsFound": {
    message: "Geen omschrijvingen gevonden",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "Geen begunstigden gevonden",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "Notitie",
    description: "Note entry type",
  },
  "journal.noteContent": {
    message: "Notitie-inhoud",
    description: "Placeholder for note content field",
  },
  "journal.noteContentRequired": {
    message: "Notitie-inhoud is verplicht",
    description: "Validation error when note content is missing",
  },
  "journal.open": {
    message: "Openen",
    description: "Open account entry type filter",
  },
  "journal.other": {
    message: "x",
    description: "Label for other transaction subtype filter",
  },
  "journal.otherTransactions": {
    message: "Overige transacties",
    description: "Filter tooltip for other transactions",
  },
  "journal.pad": {
    message: "Pad",
    description: "Pad entry type filter",
  },
  "journal.payeePlaceholder": {
    message: "Begunstigde",
    description: "Placeholder for payee field",
  },
  "journal.pending": {
    message: "!",
    description: "Label for pending transaction subtype filter",
  },
  "journal.pendingTransactions": {
    message: "In behandeling transacties",
    description: "Filter tooltip for pending transactions",
  },
  "journal.postings": {
    message: "Boekingen",
    description: "Label for postings toggle filter",
  },
  "journal.postingCost": {
    message: "Kostprijs",
    description:
      "Label for the unit lot cost in expanded journal posting details",
  },
  "journal.price": {
    message: "Prijs",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "Selecteer rekening...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "Selecteer valuta...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "Selecteer omschrijving...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "Selecteer begunstigde...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.toggleMetadata": {
    message: "Metadata aan/uit",
    description: "Filter tooltip to show/hide metadata",
  },
  "journal.togglePostings": {
    message: "Boekingen aan/uit",
    description: "Filter tooltip to show/hide postings",
  },
  "journal.transaction": {
    message: "Transactie",
    description: "Singular form of transaction",
  },
  "journal.unitsHeader": {
    message: "Eenheden",
    description: "Table header for units column",
  },
  "journal.unknownDirectiveType": {
    message: "Onbekend directieftype",
    description: "Message shown for unrecognized beancount directive types",
  },
  "journal.sourceModified": {
    message: "Bron is aangepast",
    description: "Notice that entry source has unsaved changes",
  },
  "journal.sourceCarriageReturn": {
    message:
      "Deze boeking heeft binnen een regel een carriage return. De editor toont die als regeleinde en bij het opslaan komt er een regeleinde voor in de plaats.",
    description:
      "Warning under the entry source editor when a line of the entry holds a lone carriage return character, for example in an imported narration",
  },
  "journal.entrySavedSuccess": {
    message: "Invoer succesvol opgeslagen",
    description: "Toast shown after saving an entry",
  },
  "journal.entryDeleteTitle": {
    message: "Boeking verwijderen",
    description: "Dialog title for the entry deletion confirmation",
  },
  "journal.entryDeleteDescription": {
    message:
      "De boeking op {location} verwijderen? Deze wordt uit het grootboek verwijderd en kan niet ongedaan worden gemaakt in de app.",
    description:
      "Confirmation message for deleting a journal entry. {location} is replaced with the entry's source location.",
  },
  "journal.entryDeleteConfirm": {
    message: "Boeking verwijderen",
    description: "Confirm button label in the entry deletion confirmation",
  },
  "journal.entryDeleteCancel": {
    message: "Annuleren",
    description: "Cancel button label in the entry deletion confirmation",
  },
  "journal.entryDeletedSuccess": {
    message: "Invoer succesvol verwijderd",
    description: "Toast shown after deleting an entry",
  },
  "journal.noEntryContext": {
    message: "Geen invoercontextgegevens beschikbaar",
    description: "Empty state for entry context",
  },
  "journal.accumulated": {
    message: "verzameld",
    description:
      "Label before the account's actual balance on a failed assertion",
  },
  "journal.fromAccount": {
    message: "vanaf",
    description: "Label before a pad source account",
  },
  "journal.clearedStatus": {
    message: "Bevestigd",
    description: "Cleared transaction status",
  },
  "journal.pendingStatus": {
    message: "In behandeling",
    description: "Pending transaction status",
  },
  "journal.addPosting": {
    message: "Boekingsregel toevoegen",
    description: "Accessible name for adding a transaction posting row",
  },
  "journal.removePosting": {
    message: "Boekingsregel {number} verwijderen",
    description:
      "Accessible name for removing a numbered transaction posting row",
  },
  "journal.payee": {
    message: "Begunstigde",
    description: "Label for the payee field",
  },
  "journal.accountLabel": {
    message: "Rekening",
    description: "Label for the account field of a directive form",
  },
  "journal.amountLabel": {
    message: "Bedrag",
    description: "Label for the amount field of a directive form",
  },
  "journal.currencyLabel": {
    message: "Valuta",
    description: "Label for the currency field of a directive form",
  },
  "journal.postingAccount": {
    message: "Rekening van boekingsregel {number}",
    description:
      "Accessible label for a numbered transaction posting's account field",
  },
  "journal.postingAmount": {
    message: "Bedrag van boekingsregel {number}",
    description:
      "Accessible label for a numbered transaction posting's amount field",
  },
  "journal.postingCurrency": {
    message: "Valuta van boekingsregel {number}",
    description:
      "Accessible label for a numbered transaction posting's currency field",
  },
  "journal.postingsUnbalanced": {
    message:
      "De boekingsregels zijn niet in balans: er blijft {residual} over. Pas een bedrag aan of maak er een leeg om het automatisch te laten berekenen.",
    description:
      "Shown when a new transaction's postings leave a residual; {residual} is the amount and currency, e.g. 1 USD",
  },
  "journal.accountNotOpen": {
    message: "{account} is niet geopend in dit grootboek.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "{account} ook openen op {date}",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} is op {date} gesloten, vóór deze boeking.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} wordt pas op {date} geopend, na deze boeking.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "{account} is alleen geopend voor {currencies}, dus het grootboek weigert {currency}.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "journal.discardEntryEditTitle": {
    message: "Bewerking verwerpen?",
    description:
      "Title of the confirmation shown when leaving Entry Context with unsaved source edits",
  },
  "journal.discardEntryEditDescription": {
    message: "Je wijzigingen in de bron van deze boeking zijn niet opgeslagen.",
    description: "Body of the Entry Context discard confirmation",
  },
  "journal.keepEditing": {
    message: "Verder bewerken",
    description:
      "Button that returns to the Entry Context editor with the edit intact",
  },
  "journal.discardEntryEdit": {
    message: "Verwerpen",
    description: "Button that discards the Entry Context edit and leaves",
  },
  "journal.entryChangedElsewhere": {
    message:
      "Deze boeking is gewijzigd of verwijderd sinds je hem opende, dus je bewerking is niet opgeslagen. Kopieer je bewerking en laad opnieuw om de nieuwste versie te zien.",
    description:
      "Entry Context save refused because the entry changed elsewhere since it was opened",
  },
  "journal.entryChangedElsewhereNotDeleted": {
    message:
      "Deze boeking is gewijzigd of al verwijderd sinds je hem opende, dus je verwijdering is niet uitgevoerd. Laad opnieuw om de nieuwste versie te zien.",
    description:
      "Entry Context delete refused because the entry changed or was removed elsewhere since it was opened",
  },
  "journal.entryRefusal.oneAtATime": {
    message:
      "Deze editor wijzigt één boeking tegelijk. Verwijder de extra boeking of bewerk in plaats daarvan het bestand.",
    description:
      "Entry Context save refused because the edited source holds more than one entry",
  },
  "journal.entryRefusal.useDelete": {
    message: "Gebruik ‘{delete}’ om deze boeking te verwijderen.",
    description:
      "Entry Context save refused because the edited source is empty or holds no entry; {delete} is the Delete button's label",
  },
  "journal.entryRefusal.dateIndented": {
    message:
      "De datumregel moet aan het begin van de regel beginnen, zonder spatie vóór de datum.",
    description:
      "Entry Context save refused because the entry's date line starts with a space",
  },
  "journal.entryRefusal.indentPostings": {
    message: "Laat elke boekingsregel onder de datumregel inspringen.",
    description:
      "Entry Context save refused because a posting line is not indented under the date line",
  },
  "journal.entryRefusal.dashedDate": {
    message:
      "Schrijf de datum als {date}. Het is dezelfde datum, in de vorm die deze editor opslaat.",
    description:
      "Entry Context save refused because the entry's date is written another way Beancount reads, such as 2026/08/25 or 2026-8-25; {date} is the same date as YYYY-MM-DD",
  },
  "journal.entryRefusal.notAnEntry": {
    message:
      "‘{keyword}’-regels configureren het grootboek en horen in het bestand, niet in een boeking.",
    description:
      "Entry Context save refused because the source holds a ledger configuration line; {keyword} is option, plugin or include",
  },
  "journal.entryRefusal.controlCharacter": {
    message:
      "Deze bewerking voegt een onzichtbaar stuurteken ({code}) toe. Verwijder het en sla opnieuw op.",
    description:
      "Entry Context save refused because the edit adds a control character; {code} is its U+XXXX code point",
  },
  "journal.copyMyEdit": {
    message: "Mijn bewerking kopiëren",
    description: "Copies the unsaved Entry Context edit to the clipboard",
  },
  "journal.reloadEntries": {
    message: "Opnieuw laden",
    description:
      "Closes Entry Context and refreshes the journal to show the latest entries",
  },
  "journal.autoAmount": {
    message: "automatisch",
    description: "Label for an automatically balanced amount",
  },
  "journal.generatedEntryTitle": {
    message: "Gegenereerde boeking",
    description:
      "Heading for the read-only panel shown for a generated (padding) entry",
  },
  "journal.generatedConversionExplanation": {
    message:
      "Deze omrekening is gegenereerd om het resterende kostensaldo van een in tijd beperkt rekeningjournaal weg te werken en heeft daarom geen bronregel om te bekijken, bewerken of verwijderen.",
    description:
      "Explains that a generated conversion entry has no editable source directive",
  },
  "journal.generatedEntryExplanation": {
    message:
      "Beancount heeft deze correctie ingevoegd voor een saldocontrole, dus ze kan hier niet worden bewerkt of verwijderd.",
    description: "Explains why a generated padding entry is read-only",
  },
  "journal.generatedOpeningExplanation": {
    message:
      "Dit beginsaldo is gegenereerd toen het rekeningjournaal tot een periode werd beperkt en heeft daarom geen bronregel om te bekijken, bewerken of verwijderen.",
    description:
      "Explains that a generated opening-balance entry has no editable source directive",
  },
  "journal.narration": {
    message: "Omschrijving",
    description: "Label for narration field",
  },

  "journal.backToJournal": {
    message: "Terug naar journaal",
    description: "Link from the entry page back to the ledger journal",
  },
  "journal.entryPageTitle": {
    message: "Boeking",
    description: "Entry page heading for a shared ledger entry URL",
  },
  "journal.entryPageDescription": {
    message: "Broncontext voor een boeking in {ledgerName}.",
    description:
      "Entry page description; {ledgerName} is the ledger display name",
  },
  "journal.managedPriceEntryExplanation": {
    message:
      "Deze prijs komt uit de beheerde bron {source}. Hij wordt automatisch bijgewerkt en kan hier niet worden bewerkt of verwijderd; voeg voor deze datum een eigen prijsboeking toe om hem te overschrijven.",
    description:
      "Shown on a price entry that comes from a managed price include. {source} is the feed URL.",
  },
  "journal.pluginCopyExplanation": {
    message:
      "Een plug-in heeft deze boeking uit een andere gemaakt, dus ze kan hier niet worden bewerkt of verwijderd. Wijzig in plaats daarvan de brongeboeking.",
    description:
      "Shown on an entry a plugin generated as a copy of another one.",
  },
  "journal.openSourceEntry": {
    message: "Brongeboeking openen",
    description: "Link from a plugin copy to the entry it was made from.",
  },
  "journal.openPad": {
    message: "pad-richtlijn openen",
    description: "Link from a generated padding entry to its pad directive",
  },
  "journal.discoveredDocumentExplanation": {
    message:
      "Dit document komt uit de documentenmap van het grootboek. Het heeft geen regel in de bestanden van het grootboek, dus het kan hier niet worden bewerkt of verwijderd; het verandert als het bestand wordt hernoemd, verplaatst of verwijderd.",
    description:
      'Shown in Entry Context on a document that Beancount\'s option "documents" found in a folder, instead of the source editor.',
  },
  "journal.discoveredDocumentFile": {
    message: "Bestand",
    description:
      "Label for the repository path of a document found in the ledger's documents folder.",
  },
  "journal.openDocumentInFiles": {
    message: "{file} openen in Bestanden",
    description:
      "Accessible name of the link that opens a discovered document's file in the Files page. {file} is the file's repository path.",
  },
};

export default nlJournal;
