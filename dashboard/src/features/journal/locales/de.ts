export interface TranslationEntry {
  message: string;
  description: string;
}

const deJournal: Record<string, TranslationEntry> = {
  "journal.openEntryWithContext": {
    message: "Eintrag {entry} öffnen (Zeile {position})",
    description:
      "Accessible name for opening Entry Context, including the entry identity and row position",
  },
  "journal.showEntryPostings_one": {
    message: "{count} Buchung für {entry} anzeigen (Zeile {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.showEntryPostings_other": {
    message: "{count} Buchungen für {entry} anzeigen (Zeile {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_one": {
    message: "{count} Buchung für {entry} ausblenden (Zeile {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_other": {
    message: "{count} Buchungen für {entry} ausblenden (Zeile {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.visibleEntryPostings_one": {
    message: "{count} Buchung für {entry} sichtbar (Zeile {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.visibleEntryPostings_other": {
    message: "{count} Buchungen für {entry} sichtbar (Zeile {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.entryCount_one": {
    message: "{shown} Eintrag",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.entryCount_other": {
    message: "{shown} Einträge",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.multiplePostings": {
    message: "Mehrere Buchungen",
    description:
      "In a Journal row's amount column, for an entry no single amount sums up, such as a payroll",
  },
  "journal.entryHeader": {
    message: "Eintrag",
    description:
      "Column header (for screen readers) over each Journal entry's name and details",
  },
  "journal.showLabel": {
    message: "Anzeigen",
    description:
      "Caption before the Journal's display toggles (Metadata, Postings): what each row shows",
  },
  "journal.otherStatus": {
    message: "Andere",
    description:
      "Beside the literal flag on the Journal's third flag filter: transactions with a flag other than cleared (*) or pending (!)",
  },
  "journal.entryTypes": {
    message: "Eintragstypen",
    description:
      "On narrow screens, the Journal's control that lists and opens the entry-type and display choices",
  },
  "journal.allEntryTypes": {
    message: "Alle",
    description:
      "Shown in the Journal's entry-type control when no type is chosen, so every type is listed",
  },
  "journal.editSource": {
    message: "Quelle bearbeiten",
    description:
      "On a phone, the button in an entry's dialog that reveals the entry's source text for editing",
  },
  "journal.balanceMatches": {
    message: "Stimmt",
    description:
      "Beside a balance assertion in the Journal whose asserted amount matches the ledger's balance",
  },
  "journal.balanceNotChecked": {
    message: "Nicht geprüft, weil das Konto noch nicht eröffnet war",
    description:
      "Journal warning for a balance assertion without an account Open directive on or before its date. Links to the ledger errors.",
  },
  "journal.balanceFailed": {
    message: "Fehlgeschlagen",
    description:
      "Status on a Journal balance assertion whose expected and actual balances differ",
  },
  "journal.balanceTooMuch": {
    message: "{amount} zu viel",
    description:
      "The actual balance exceeds the assertion by {amount}, including its unit",
  },
  "journal.balanceTooLittle": {
    message: "{amount} zu wenig",
    description:
      "The actual balance is below the assertion by {amount}, including its unit",
  },
  "journal.balanceOffBy": {
    message: "Abweichung {amount}",
    description:
      "Beside a balance assertion in the Journal that does not match; {amount} is the difference with its currency",
  },
  "journal.layoutLabel": {
    message: "Ansicht",
    description:
      "Name of the Journal's choice between one line per entry and entries grouped by day",
  },
  "journal.densityCompact": {
    message: "Kompakt",
    description:
      "Journal layout: one line per entry with date and status columns, for reconciling",
  },
  "journal.densityComfortable": {
    message: "Großzügig",
    description:
      "Journal layout: entries grouped under their day, two lines each, for reading",
  },
  "journal.statusLabel": {
    message: "Status",
    description:
      "Name of the Journal's group of transaction filters by flag: all, cleared (*), pending (!), other",
  },
  "journal.viewLabel": {
    message: "Anzeige",
    description:
      "Button on the Journal's filter bar, on phones and tablets, that opens what each row shows and the layout",
  },
  "journal.openRegister": {
    message: "{account} mit laufendem Saldo anzeigen",
    description:
      "Link above the Journal when it is filtered to one account, to that account's register, which shows the balance after every entry; {account} is the full account name",
  },
  "journal.readFailedLedgerUnchanged": {
    message:
      "An Ihrem Hauptbuch hat sich nichts geändert. Versuchen Sie es noch einmal oder kommen Sie in einer Minute wieder.",
    description:
      "Under the Journal's error heading when its entries could not be read because of a server error, beside a Try Again button",
  },
  "journal.account": {
    message: "Konto",
    description: "Singular form of account, used as tab label",
  },
  "journal.accountPlaceholder": {
    message: "Konto (z.B. Assets:Bank:Checking)",
    description: "Placeholder for account field",
  },
  "journal.accountRequired": {
    message: "Konto ist erforderlich",
    description: "Validation error when account is missing",
  },
  "journal.addNewJournalEntry": {
    message: "Neuen Journaleintrag hinzufügen",
    description: "Aria label for add new journal entry button",
  },
  "journal.amountMustBeNumber": {
    message: "Betrag muss eine gültige Zahl sein",
    description: "Validation error when amount is not numeric",
  },
  "journal.amountPlaceholder": {
    message: "Betrag (z.B. 100.00)",
    description:
      "Placeholder for amount field. The example 100.00 denotes the amount field's input syntax; its digits and decimal point must stay invariant.",
  },
  "journal.amountRequired": {
    message: "Betrag ist erforderlich",
    description: "Validation error when amount is missing",
  },
  "journal.amountBlankShared": {
    message:
      "Buchungszeile {number} braucht einen Betrag, denn nur eine Buchungszeile darf leer bleiben.",
    description:
      "Shown under a new transaction's blank amount when another posting is blank too, so neither can be balanced automatically; {number} is the posting's position, 1 for the first",
  },
  "journal.amountNothingToBalance": {
    message:
      "Buchungszeile {number} braucht einen Betrag, denn in {currency} bleibt nichts zum Ausgleichen übrig.",
    description:
      "Shown under a new transaction's blank amount when the other postings leave nothing in its currency to balance automatically; {number} is the posting's position, {currency} a currency code such as USD",
  },
  "journal.atLeastTwoPostings": {
    message: "Mindestens zwei Buchungen sind erforderlich",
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
    message: "Salden nach der Buchung",
    description: "Section header showing account balances after transaction",
  },
  "journal.balancesBeforeEntry": {
    message: "Salden vor der Buchung",
    description: "Section header showing account balances before transaction",
  },
  "journal.budget": {
    message: "B",
    description: "Label for budget custom subtype filter",
  },
  "journal.budgetEntries": {
    message: "Budgeteinträge",
    description: "Filter tooltip for budget entries",
  },
  "journal.cleared": {
    message: "*",
    description: "Label for cleared transaction subtype filter",
  },
  "journal.clearedTransactions": {
    message: "Bestätigte Transaktionen",
    description: "Filter tooltip for cleared transactions",
  },
  "journal.close": {
    message: "Schließen",
    description: "Close account entry type filter",
  },
  "journal.createNewJournalEntry": {
    message: "Neuen Journaleintrag für dieses Hauptbuch erstellen",
    description: "Dialog description for new entry",
  },
  "journal.createAccountEntry": {
    message: "Kontoeintrag erstellen",
    description:
      "Button text to create an open account entry in the new directive dialog",
  },
  "journal.createBalanceEntry": {
    message: "Bilanzeintrag erstellen",
    description: "Button text to create balance entry",
  },
  "journal.balanceCheckedAtStartOfDay": {
    message:
      "Ein Saldo wird zu Beginn seines Datums geprüft, vor den Buchungen dieses Tages. Für den Schlusssaldo eines Kontoauszugs verwenden Sie den Tag nach dem Ende des Auszugs.",
    description:
      "Under the New Entry Balance form's fields: when the ledger checks a balance assertion, and which date to give a bank statement's closing balance",
  },
  "journal.balanceUseNextDay": {
    message: "Nächsten Tag verwenden, {date}",
    description:
      "Button beside the ledger's refusal of a balance entry; it changes only the Date field to the following day and sends nothing. {date} is that day as yyyy-MM-dd, e.g. 2026-08-21",
  },
  "journal.createNoteEntry": {
    message: "Notizeintrag erstellen",
    description: "Button text to create note entry",
  },
  "journal.createTransactionEntry": {
    message: "Transaktionseintrag erstellen",
    description: "Button text to create transaction entry",
  },
  "journal.currencyPlaceholder": {
    message: "Währung (z.B. EUR)",
    description: "Placeholder for currency field",
  },
  "journal.currencyRequired": {
    message: "Währung ist erforderlich",
    description: "Validation error when currency is missing",
  },
  "journal.custom": {
    message: "Benutzerdefiniert",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "Ware",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "Ereignis",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "Abfrage",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "Datum",
    description: "Label for date field",
  },
  "journal.discovered": {
    message: "D",
    description: "Label for discovered document subtype filter",
  },
  "journal.discoveredDocuments": {
    message: "Gefundene Dokumente",
    description: "Filter tooltip for discovered documents",
  },
  "journal.copyLink": {
    message: "Link kopieren",
    description: "Button that copies the URL of this ledger entry's page",
  },
  "journal.document": {
    message: "Dokument",
    description: "Document entry type filter",
  },
  "journal.downloadFilteredEntries": {
    message:
      "Lädt Quelltransaktionen und Kontostandsprüfungen herunter, eingeschränkt durch Datum, Konto und Suchausdruck. Eintragsart- und Transaktionsstatusfilter gelten nicht.",
    description: "Honest scope for the plaintext journal export dialog",
  },
  "journal.openEntryPage": {
    message: "Buchungsseite öffnen",
    description: "Link to the standalone page for this ledger entry",
  },
  "journal.entryContext": {
    message: "Eintragskontext",
    description: "Dialog title for entry context",
  },
  "journal.entryNotFound": {
    message: "Eintrag in {ledgerName} nicht gefunden",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "Der Eintrag wurde möglicherweise bearbeitet oder gelöscht. Beim Bearbeiten ändert sich der Link zum Eintrag.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.entryContextDescription": {
    message: "Quelle und Dateiposition für {entry}.",
    description:
      "Screen-reader description of the entry context dialog; {entry} is the entry's date, payee and narration",
  },
  "journal.entryCreatedSuccess": {
    message: "Eintrag erfolgreich erstellt",
    description: "Success message after creating entry",
  },
  "journal.entryHiddenByFilters": {
    message: "Diese Filter blenden den neuen Eintrag aus. {filters}",
    description:
      "Success toast description naming the time or account filters hiding the new entry",
  },
  "journal.clearEntryFilters": {
    message: "Diese Filter löschen",
    description:
      "Success toast action to clear the filters hiding the new entry",
  },
  "journal.entryLocation": {
    message: "Speicherort:",
    description: "Label for entry location in file",
  },
  "journal.entryLocationUnavailable": {
    message: "Quellort nicht verfügbar",
    description:
      "Anzeige, wenn der Eintragskontext keinen navigierbaren Dateinamen/Zeile hat",
  },
  "journal.entrySource": {
    message: "Quelltext der Buchung",
    description: "Accessible name of the journal entry's source editor",
  },
  "journal.openEntrySource": {
    message: "Quelle unter {location} öffnen",
    description: "Accessible name for the entry source location control",
  },
  "journal.errorLoadingJournalEntries": {
    message: "Fehler beim Laden der Journaleinträge",
    description: "Error message prefix for journal loading failures",
  },
  "journal.export": {
    message: "Exportieren",
    description: "Button label to export",
  },
  "journal.exportJournal": {
    message: "Journal exportieren",
    description: "Dialog title for exporting journal",
  },
  "journal.exporting": {
    message: "Wird exportiert...",
    description: "Button state while exporting",
  },
  "journal.failedToCreateBalance": {
    message: "Saldoeintrag konnte nicht erstellt werden",
    description: "Error message when balance entry creation fails",
  },
  "journal.failedToCreateNote": {
    message: "Notizeintrag konnte nicht erstellt werden",
    description: "Error message when note entry creation fails",
  },
  "journal.failedToCreateTransaction": {
    message: "Transaktion konnte nicht erstellt werden",
    description: "Error message when transaction creation fails",
  },
  "journal.failedToExportJournal": {
    message: "Journal konnte nicht exportiert werden",
    description: "Error message when journal export fails",
  },
  "journal.flag": {
    message: "Kennzeichen",
    description: "Accessible name for the journal flag column",
  },
  "journal.notBooked": {
    message: "Nicht gebucht, nicht gezählt",
    description:
      "Badge on a journal transaction the ledger could not book (for example a sale with no matching lot): it is listed so it can be fixed, but no balance counts it",
  },
  "journal.accountJournalTable": {
    message: "Kontenjournal",
    description: "Accessible name for the account journal table",
  },
  "journal.journalTable": {
    message: "Journal",
    description: "Accessible name for the ledger journal table",
  },
  "journal.journal": {
    message: "Journal",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.journalExportedSuccess": {
    message: "Journal erfolgreich exportiert",
    description: "Success message after exporting journal",
  },
  "journal.linked": {
    message: "L",
    description: "Label for linked document subtype filter",
  },
  "journal.linkedDocuments": {
    message: "Verknüpfte Dokumente",
    description: "Filter tooltip for linked documents",
  },
  "journal.loadingEntryContext": {
    message: "Eintragskontext wird geladen...",
    description: "Loading message while fetching entry context",
  },
  "journal.metadata": {
    message: "Metadaten",
    description: "Label for metadata toggle filter",
  },
  "journal.narrationPlaceholder": {
    message: "Beschreibung",
    description: "Placeholder for narration field",
  },
  "journal.narrationTagsAndLinksHint": {
    message:
      "Fügen Sie am Ende Tags ({tagExample}) oder Links ({linkExample}) hinzu.",
    description: "Hint for adding tags and links after transaction narration",
  },
  "journal.newEntry": {
    message: "Neuer Eintrag",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "Keine Währungen gefunden",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "Keine Journaleinträge für die aktuellen Filter gefunden.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noJournalEntriesOfSelectedTypes": {
    message: "Für die ausgewählten Typen gibt es noch keine Journaleinträge.",
    description: "Empty journal message without a scope filter",
  },
  "journal.noNarrationsFound": {
    message: "Keine Beschreibungen gefunden",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "Keine Zahlungsempfänger gefunden",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "Notiz",
    description: "Note entry type",
  },
  "journal.noteContent": {
    message: "Notizinhalt",
    description: "Placeholder for note content field",
  },
  "journal.noteContentRequired": {
    message: "Notizinhalt ist erforderlich",
    description: "Validation error when note content is missing",
  },
  "journal.open": {
    message: "Eröffnen",
    description: "Open account entry type filter",
  },
  "journal.other": {
    message: "x",
    description: "Label for other transaction subtype filter",
  },
  "journal.otherTransactions": {
    message: "Sonstige Transaktionen",
    description: "Filter tooltip for other transactions",
  },
  "journal.pad": {
    message: "Ausgleich",
    description: "Pad entry type filter",
  },
  "journal.payeePlaceholder": {
    message: "Zahlungsempfänger",
    description: "Placeholder for payee field",
  },
  "journal.pending": {
    message: "!",
    description: "Label for pending transaction subtype filter",
  },
  "journal.pendingTransactions": {
    message: "Ausstehende Transaktionen",
    description: "Filter tooltip for pending transactions",
  },
  "journal.postings": {
    message: "Buchungen",
    description: "Label for postings toggle filter",
  },
  "journal.postingCost": {
    message: "Kosten",
    description:
      "Label for the unit lot cost in expanded journal posting details",
  },
  "journal.price": {
    message: "Preis",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "Konto auswählen...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "Währung auswählen...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "Beschreibung auswählen...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "Zahlungsempfänger auswählen...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.toggleMetadata": {
    message: "Metadaten ein-/ausblenden",
    description: "Filter tooltip to show/hide metadata",
  },
  "journal.togglePostings": {
    message: "Buchungen ein-/ausblenden",
    description: "Filter tooltip to show/hide postings",
  },
  "journal.transaction": {
    message: "Transaktion",
    description: "Singular form of transaction",
  },
  "journal.unitsHeader": {
    message: "Einheiten",
    description: "Table header for units column",
  },
  "journal.unknownDirectiveType": {
    message: "Unbekannter Direktiven-Typ",
    description: "Message shown for unrecognized beancount directive types",
  },
  "journal.sourceModified": {
    message: "Quelle wurde geändert",
    description: "Notice that entry source has unsaved changes",
  },
  "journal.sourceCarriageReturn": {
    message:
      "Dieser Eintrag enthält innerhalb einer Zeile einen Wagenrücklauf. Der Editor zeigt ihn als Zeilenumbruch an, und beim Speichern tritt ein Zeilenumbruch an seine Stelle.",
    description:
      "Warning under the entry source editor when a line of the entry holds a lone carriage return character, for example in an imported narration",
  },
  "journal.entrySavedSuccess": {
    message: "Eintrag erfolgreich gespeichert",
    description: "Toast shown after saving an entry",
  },
  "journal.entryDeleteTitle": {
    message: "Eintrag löschen",
    description: "Dialog title for the entry deletion confirmation",
  },
  "journal.entryDeleteDescription": {
    message:
      "Den Eintrag in {location} löschen? Dies entfernt ihn aus dem Hauptbuch und kann in der App nicht rückgängig gemacht werden.",
    description:
      "Confirmation message for deleting a journal entry. {location} is replaced with the entry's source location.",
  },
  "journal.entryDeleteConfirm": {
    message: "Eintrag löschen",
    description: "Confirm button label in the entry deletion confirmation",
  },
  "journal.entryDeleteCancel": {
    message: "Abbrechen",
    description: "Cancel button label in the entry deletion confirmation",
  },
  "journal.entryDeletedSuccess": {
    message: "Eintrag erfolgreich gelöscht",
    description: "Toast shown after deleting an entry",
  },
  "journal.noEntryContext": {
    message: "Keine Eintragskontextdaten verfügbar",
    description: "Empty state for entry context",
  },
  "journal.accumulated": {
    message: "angesammelt",
    description:
      "Label before the account's actual balance on a failed assertion",
  },
  "journal.fromAccount": {
    message: "von",
    description: "Label before a pad source account",
  },
  "journal.clearedStatus": {
    message: "Bestätigt",
    description: "Cleared transaction status",
  },
  "journal.pendingStatus": {
    message: "Ausstehend",
    description: "Pending transaction status",
  },
  "journal.addPosting": {
    message: "Buchungszeile hinzufügen",
    description: "Accessible name for adding a transaction posting row",
  },
  "journal.removePosting": {
    message: "Buchungszeile {number} entfernen",
    description:
      "Accessible name for removing a numbered transaction posting row",
  },
  "journal.payee": {
    message: "Zahlungsempfänger",
    description: "Label for the payee field",
  },
  "journal.accountLabel": {
    message: "Konto",
    description: "Label for the account field of a directive form",
  },
  "journal.amountLabel": {
    message: "Betrag",
    description: "Label for the amount field of a directive form",
  },
  "journal.currencyLabel": {
    message: "Währung",
    description: "Label for the currency field of a directive form",
  },
  "journal.postingAccount": {
    message: "Konto der Buchungszeile {number}",
    description:
      "Accessible label for a numbered transaction posting's account field",
  },
  "journal.postingAmount": {
    message: "Betrag der Buchungszeile {number}",
    description:
      "Accessible label for a numbered transaction posting's amount field",
  },
  "journal.postingCurrency": {
    message: "Währung der Buchungszeile {number}",
    description:
      "Accessible label for a numbered transaction posting's currency field",
  },
  "journal.postingsUnbalanced": {
    message:
      "Die Buchungszeilen sind nicht ausgeglichen: {residual} bleiben übrig. Passen Sie einen Betrag an oder leeren Sie einen, damit er automatisch ausgeglichen wird.",
    description:
      "Shown when a new transaction's postings leave a residual; {residual} is the amount and currency, e.g. 1 USD",
  },
  "journal.accountNotOpen": {
    message: "{account} ist in diesem Hauptbuch nicht eröffnet.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "{account} am {date} ebenfalls eröffnen",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} wurde am {date} geschlossen, vor dieser Buchung.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} wird erst am {date} eröffnet, nach dieser Buchung.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "{account} ist nur für {currencies} eröffnet, daher lehnt das Hauptbuch {currency} ab.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "journal.discardEntryEditTitle": {
    message: "Bearbeitung verwerfen?",
    description:
      "Title of the confirmation shown when leaving Entry Context with unsaved source edits",
  },
  "journal.discardEntryEditDescription": {
    message:
      "Ihre Änderungen am Quelltext dieses Eintrags wurden nicht gespeichert.",
    description: "Body of the Entry Context discard confirmation",
  },
  "journal.keepEditing": {
    message: "Weiter bearbeiten",
    description:
      "Button that returns to the Entry Context editor with the edit intact",
  },
  "journal.discardEntryEdit": {
    message: "Verwerfen",
    description: "Button that discards the Entry Context edit and leaves",
  },
  "journal.entryChangedElsewhere": {
    message:
      "Dieser Eintrag wurde seit dem Öffnen geändert oder entfernt, daher wurde Ihre Bearbeitung nicht gespeichert. Kopieren Sie Ihre Bearbeitung und laden Sie neu, um die aktuelle Fassung zu sehen.",
    description:
      "Entry Context save refused because the entry changed elsewhere since it was opened",
  },
  "journal.entryChangedElsewhereNotDeleted": {
    message:
      "Dieser Eintrag wurde seit dem Öffnen geändert oder entfernt, daher wurde er nicht gelöscht. Laden Sie neu, um die aktuelle Fassung zu sehen.",
    description:
      "Entry Context delete refused because the entry changed or was removed elsewhere since it was opened",
  },
  "journal.entryRefusal.oneAtATime": {
    message:
      "Dieser Editor ändert jeweils nur einen Eintrag. Entfernen Sie den zusätzlichen Eintrag oder bearbeiten Sie stattdessen die Datei.",
    description:
      "Entry Context save refused because the edited source holds more than one entry",
  },
  "journal.entryRefusal.useDelete": {
    message: "Um diesen Eintrag zu entfernen, verwenden Sie „{delete}“.",
    description:
      "Entry Context save refused because the edited source is empty or holds no entry; {delete} is the Delete button's label",
  },
  "journal.entryRefusal.dateIndented": {
    message:
      "Die Datumszeile muss am Zeilenanfang beginnen, ohne Leerzeichen vor dem Datum.",
    description:
      "Entry Context save refused because the entry's date line starts with a space",
  },
  "journal.entryRefusal.indentPostings": {
    message: "Rücken Sie jede Buchung unter ihrer Datumszeile ein.",
    description:
      "Entry Context save refused because a posting line is not indented under the date line",
  },
  "journal.entryRefusal.dashedDate": {
    message:
      "Schreiben Sie das Datum als {date}. Es ist dasselbe Datum in der Form, die dieser Editor speichert.",
    description:
      "Entry Context save refused because the entry's date is written another way Beancount reads, such as 2026/08/25 or 2026-8-25; {date} is the same date as YYYY-MM-DD",
  },
  "journal.entryRefusal.notAnEntry": {
    message:
      "„{keyword}“-Zeilen konfigurieren das Hauptbuch und gehören in die Datei, nicht in einen Eintrag.",
    description:
      "Entry Context save refused because the source holds a ledger configuration line; {keyword} is option, plugin or include",
  },
  "journal.entryRefusal.controlCharacter": {
    message:
      "Diese Bearbeitung fügt ein unsichtbares Steuerzeichen ({code}) ein. Entfernen Sie es und speichern Sie erneut.",
    description:
      "Entry Context save refused because the edit adds a control character; {code} is its U+XXXX code point",
  },
  "journal.copyMyEdit": {
    message: "Meine Bearbeitung kopieren",
    description: "Copies the unsaved Entry Context edit to the clipboard",
  },
  "journal.reloadEntries": {
    message: "Neu laden",
    description:
      "Closes Entry Context and refreshes the journal to show the latest entries",
  },
  "journal.autoAmount": {
    message: "auto",
    description: "Label for an automatically balanced amount",
  },
  "journal.generatedEntryTitle": {
    message: "Generierter Eintrag",
    description:
      "Heading for the read-only panel shown for a generated (padding) entry",
  },
  "journal.generatedConversionExplanation": {
    message:
      "Diese Umrechnung wurde erzeugt, um den verbleibenden Kostensaldo eines zeitlich begrenzten Kontojournals auszugleichen, und hat daher keine Quellzeile zum Ansehen, Bearbeiten oder Löschen.",
    description:
      "Explains that a generated conversion entry has no editable source directive",
  },
  "journal.generatedEntryExplanation": {
    message:
      "Beancount hat diesen Ausgleich für eine Saldoprüfung eingefügt und er kann hier nicht bearbeitet oder gelöscht werden.",
    description: "Explains why a generated padding entry is read-only",
  },
  "journal.generatedOpeningExplanation": {
    message:
      "Dieser Anfangsbestand wurde erzeugt, als das Kontojournal auf einen Zeitraum begrenzt wurde, und hat daher keine Quellzeile zum Ansehen, Bearbeiten oder Löschen.",
    description:
      "Explains that a generated opening-balance entry has no editable source directive",
  },
  "journal.narration": {
    message: "Beschreibung",
    description: "Label for narration field",
  },

  "journal.backToJournal": {
    message: "Zurück zum Journal",
    description: "Link from the entry page back to the ledger journal",
  },
  "journal.entryPageTitle": {
    message: "Eintrag",
    description: "Entry page heading for a shared ledger entry URL",
  },
  "journal.entryPageDescription": {
    message: "Quellenkontext für einen Eintrag in {ledgerName}.",
    description:
      "Entry page description; {ledgerName} is the ledger display name",
  },
  "journal.managedPriceEntryExplanation": {
    message:
      "Dieser Preis stammt aus der verwalteten Quelle {source}. Er wird automatisch aktualisiert und kann hier weder bearbeitet noch gelöscht werden; fügen Sie für dieses Datum einen eigenen Preiseintrag hinzu, um ihn zu überschreiben.",
    description:
      "Shown on a price entry that comes from a managed price include. {source} is the feed URL.",
  },
  "journal.pluginCopyExplanation": {
    message:
      "Ein Plugin hat diesen Eintrag aus einem anderen erzeugt; er kann hier nicht bearbeitet oder gelöscht werden. Ändern Sie stattdessen den Quelleintrag.",
    description:
      "Shown on an entry a plugin generated as a copy of another one.",
  },
  "journal.openSourceEntry": {
    message: "Quelleintrag öffnen",
    description: "Link from a plugin copy to the entry it was made from.",
  },
  "journal.openPad": {
    message: "pad-Direktive öffnen",
    description: "Link from a generated padding entry to its pad directive",
  },
  "journal.discoveredDocumentExplanation": {
    message:
      "Dieses Dokument stammt aus dem Dokumentenordner des Hauptbuchs. Es hat keine Zeile in den Dateien des Hauptbuchs und kann daher hier weder bearbeitet noch gelöscht werden; es ändert sich, wenn die Datei umbenannt, verschoben oder gelöscht wird.",
    description:
      'Shown in Entry Context on a document that Beancount\'s option "documents" found in a folder, instead of the source editor.',
  },
  "journal.discoveredDocumentFile": {
    message: "Datei",
    description:
      "Label for the repository path of a document found in the ledger's documents folder.",
  },
  "journal.openDocumentInFiles": {
    message: "{file} in Dateien öffnen",
    description:
      "Accessible name of the link that opens a discovered document's file in the Files page. {file} is the file's repository path.",
  },
};

export default deJournal;
