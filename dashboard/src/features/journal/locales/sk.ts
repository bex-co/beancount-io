export interface TranslationEntry {
  message: string;
  description: string;
}

const skJournal: Record<string, TranslationEntry> = {
  "journal.openEntryWithContext": {
    message: "Otvoriť záznam {entry} (riadok {position})",
    description:
      "Accessible name for opening Entry Context, including the entry identity and row position",
  },
  "journal.showEntryPostings_one": {
    message: "Zobraziť {count} zápis pre {entry} (riadok {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.showEntryPostings_few": {
    message: "Zobraziť {count} zápisy pre {entry} (riadok {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.showEntryPostings_many": {
    message: "Zobraziť {count} zápisu pre {entry} (riadok {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.showEntryPostings_other": {
    message: "Zobraziť {count} zápisov pre {entry} (riadok {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_one": {
    message: "Skryť {count} zápis pre {entry} (riadok {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_few": {
    message: "Skryť {count} zápisy pre {entry} (riadok {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_many": {
    message: "Skryť {count} zápisu pre {entry} (riadok {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_other": {
    message: "Skryť {count} zápisov pre {entry} (riadok {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.visibleEntryPostings_one": {
    message: "Zobrazuje sa {count} zápis pre {entry} (riadok {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.visibleEntryPostings_few": {
    message: "Zobrazujú sa {count} zápisy pre {entry} (riadok {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.visibleEntryPostings_many": {
    message: "Zobrazuje sa {count} zápisu pre {entry} (riadok {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.visibleEntryPostings_other": {
    message: "Zobrazuje sa {count} zápisov pre {entry} (riadok {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.entryCount_one": {
    message: "{shown} záznam",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.entryCount_few": {
    message: "{shown} záznamy",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.entryCount_many": {
    message: "{shown} záznamu",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.entryCount_other": {
    message: "{shown} záznamov",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.multiplePostings": {
    message: "Viacero zápisov",
    description:
      "In a Journal row's amount column, for an entry no single amount sums up, such as a payroll",
  },
  "journal.entryHeader": {
    message: "Záznam",
    description:
      "Column header (for screen readers) over each Journal entry's name and details",
  },
  "journal.showLabel": {
    message: "Zobraziť",
    description:
      "Caption before the Journal's display toggles (Metadata, Postings): what each row shows",
  },
  "journal.otherStatus": {
    message: "Ostatné",
    description:
      "Beside the literal flag on the Journal's third flag filter: transactions with a flag other than cleared (*) or pending (!)",
  },
  "journal.entryTypes": {
    message: "Typy záznamov",
    description:
      "On narrow screens, the Journal's control that lists and opens the entry-type and display choices",
  },
  "journal.allEntryTypes": {
    message: "Všetky",
    description:
      "Shown in the Journal's entry-type control when no type is chosen, so every type is listed",
  },
  "journal.editSource": {
    message: "Upraviť zdroj",
    description:
      "On a phone, the button in an entry's dialog that reveals the entry's source text for editing",
  },
  "journal.balanceMatches": {
    message: "Sedí",
    description:
      "Beside a balance assertion in the Journal whose asserted amount matches the ledger's balance",
  },
  "journal.balanceNotChecked": {
    message: "Neoverené, pretože účet ešte nebol otvorený",
    description:
      "Journal warning for a balance assertion without an account Open directive on or before its date. Links to the ledger errors.",
  },
  "journal.balanceFailed": {
    message: "Neúspešné",
    description:
      "Status on a Journal balance assertion whose expected and actual balances differ",
  },
  "journal.balanceTooMuch": {
    message: "O {amount} viac",
    description:
      "The actual balance exceeds the assertion by {amount}, including its unit",
  },
  "journal.balanceTooLittle": {
    message: "O {amount} menej",
    description:
      "The actual balance is below the assertion by {amount}, including its unit",
  },
  "journal.balanceOffBy": {
    message: "Rozdiel {amount}",
    description:
      "Beside a balance assertion in the Journal that does not match; {amount} is the difference with its currency",
  },
  "journal.layoutLabel": {
    message: "Rozloženie",
    description:
      "Name of the Journal's choice between one line per entry and entries grouped by day",
  },
  "journal.densityCompact": {
    message: "Kompaktné",
    description:
      "Journal layout: one line per entry with date and status columns, for reconciling",
  },
  "journal.densityComfortable": {
    message: "Priestranné",
    description:
      "Journal layout: entries grouped under their day, two lines each, for reading",
  },
  "journal.statusLabel": {
    message: "Stav",
    description:
      "Name of the Journal's group of transaction filters by flag: all, cleared (*), pending (!), other",
  },
  "journal.viewLabel": {
    message: "Zobrazenie",
    description:
      "Button on the Journal's filter bar, on phones and tablets, that opens what each row shows and the layout",
  },
  "journal.openRegister": {
    message: "Zobraziť {account} s priebežným zostatkom",
    description:
      "Link above the Journal when it is filtered to one account, to that account's register, which shows the balance after every entry; {account} is the full account name",
  },
  "journal.readFailedLedgerUnchanged": {
    message:
      "Vo vašej knihe sa nič nezmenilo. Skúste to znova alebo sa vráťte o minútu.",
    description:
      "Under the Journal's error heading when its entries could not be read because of a server error, beside a Try Again button",
  },
  "journal.account": {
    message: "Účet",
    description: "Singular form of account, used as tab label",
  },
  "journal.accountPlaceholder": {
    message: "Účet (napr. Assets:Bank:Checking)",
    description: "Placeholder for account field",
  },
  "journal.accountRequired": {
    message: "Účet je povinný",
    description: "Validation error when account is missing",
  },
  "journal.addNewJournalEntry": {
    message: "Pridať nový záznam do denníka",
    description: "Aria label for add new journal entry button",
  },
  "journal.amountMustBeNumber": {
    message: "Suma musí byť platné číslo",
    description: "Validation error when amount is not numeric",
  },
  "journal.amountPlaceholder": {
    message: "Suma (napr. 100.00)",
    description: "Placeholder for amount field",
  },
  "journal.amountRequired": {
    message: "Suma je povinná",
    description: "Validation error when amount is missing",
  },
  "journal.amountBlankShared": {
    message:
      "Položka {number} potrebuje sumu: prázdna môže zostať iba jedna položka.",
    description:
      "Shown under a new transaction's blank amount when another posting is blank too, so neither can be balanced automatically; {number} is the posting's position, 1 for the first",
  },
  "journal.amountNothingToBalance": {
    message:
      "Položka {number} potrebuje sumu: v {currency} nezostáva nič na vyrovnanie.",
    description:
      "Shown under a new transaction's blank amount when the other postings leave nothing in its currency to balance automatically; {number} is the posting's position, {currency} a currency code such as USD",
  },
  "journal.atLeastTwoPostings": {
    message: "Vyžadujú sa aspoň dva záznamy",
    description: "Validation error when less than two postings exist",
  },
  "journal.balance": {
    message: "Zostatok",
    description: "Table column header for balance",
  },
  "journal.balanceHeader": {
    message: "Zostatok",
    description: "Table header for balance column",
  },
  "journal.balancesAfterEntry": {
    message: "Zostatky po zápise",
    description: "Section header showing account balances after transaction",
  },
  "journal.balancesBeforeEntry": {
    message: "Zostatky pred zápisom",
    description: "Section header showing account balances before transaction",
  },
  "journal.budget": {
    message: "B",
    description: "Label for budget custom subtype filter",
  },
  "journal.budgetEntries": {
    message: "Rozpočtové záznamy",
    description: "Filter tooltip for budget entries",
  },
  "journal.cleared": {
    message: "*",
    description: "Label for cleared transaction subtype filter",
  },
  "journal.clearedTransactions": {
    message: "Potvrdené transakcie",
    description: "Filter tooltip for cleared transactions",
  },
  "journal.close": {
    message: "Zatvoriť",
    description: "Close account entry type filter",
  },
  "journal.createNewJournalEntry": {
    message: "Vytvorte nový záznam v denníku pre túto knihu",
    description: "Dialog description for new entry",
  },
  "journal.createAccountEntry": {
    message: "Vytvoriť záznam účtu",
    description:
      "Button text to create an open account entry in the new directive dialog",
  },
  "journal.createBalanceEntry": {
    message: "Vytvoriť záznam zostatku",
    description: "Button text to create balance entry",
  },
  "journal.balanceCheckedAtStartOfDay": {
    message:
      "Zostatok sa kontroluje na začiatku svojho dátumu, pred transakciami toho dňa. Pre konečný zostatok z výpisu použite deň po skončení výpisu.",
    description:
      "Under the New Entry Balance form's fields: when the ledger checks a balance assertion, and which date to give a bank statement's closing balance",
  },
  "journal.balanceUseNextDay": {
    message: "Použiť nasledujúci deň, {date}",
    description:
      "Button beside the ledger's refusal of a balance entry; it changes only the Date field to the following day and sends nothing. {date} is that day as yyyy-MM-dd, e.g. 2026-08-21",
  },
  "journal.createNoteEntry": {
    message: "Vytvoriť záznam poznámky",
    description: "Button text to create note entry",
  },
  "journal.createTransactionEntry": {
    message: "Vytvoriť záznam transakcie",
    description: "Button text to create transaction entry",
  },
  "journal.currencyPlaceholder": {
    message: "Mena (napr. USD)",
    description: "Placeholder for currency field",
  },
  "journal.currencyRequired": {
    message: "Mena je povinná",
    description: "Validation error when currency is missing",
  },
  "journal.custom": {
    message: "Vlastné",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "Komodita",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "Udalosť",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "Dotaz",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "Dátum",
    description: "Label for date field",
  },
  "journal.discovered": {
    message: "D",
    description: "Label for discovered document subtype filter",
  },
  "journal.discoveredDocuments": {
    message: "Objavené dokumenty",
    description: "Filter tooltip for discovered documents",
  },
  "journal.copyLink": {
    message: "Kopírovať odkaz",
    description: "Button that copies the URL of this ledger entry's page",
  },
  "journal.document": {
    message: "Dokument",
    description: "Document entry type filter",
  },
  "journal.downloadFilteredEntries": {
    message:
      "Stiahne zdrojové transakcie a kontrolné zostatky obmedzené vybraným dátumom, účtom a vyhľadávacím výrazom. Filtre typu záznamu a stavu transakcie sa neuplatňujú.",
    description: "Honest scope for the plaintext journal export dialog",
  },
  "journal.openEntryPage": {
    message: "Otvoriť stránku účtovného zápisu",
    description: "Link to the standalone page for this ledger entry",
  },
  "journal.entryContext": {
    message: "Kontext záznamu",
    description: "Dialog title for entry context",
  },
  "journal.entryNotFound": {
    message: "Záznam sa v účtovnej knihe {ledgerName} nenašiel",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "Záznam mohol byť upravený alebo odstránený. Pri úprave záznamu sa jeho odkaz zmení.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.entryContextDescription": {
    message: "Zdroj a umiestnenie v súbore pre {entry}.",
    description:
      "Screen-reader description of the entry context dialog; {entry} is the entry's date, payee and narration",
  },
  "journal.entryCreatedSuccess": {
    message: "Záznam bol úspešne vytvorený",
    description: "Success message after creating entry",
  },
  "journal.entryHiddenByFilters": {
    message: "Tieto filtre skrývajú nový zápis. {filters}",
    description:
      "Success toast description naming the time or account filters hiding the new entry",
  },
  "journal.clearEntryFilters": {
    message: "Vymazať tieto filtre",
    description:
      "Success toast action to clear the filters hiding the new entry",
  },
  "journal.entryLocation": {
    message: "Umiestnenie:",
    description: "Label for entry location in file",
  },
  "journal.entryLocationUnavailable": {
    message: "Umiestnenie zdroja nie je dostupné",
    description:
      "Zobrazí sa, keď kontext záznamu nemá navigovateľný súbor/riadok",
  },
  "journal.entrySource": {
    message: "Zdrojový text účtovného zápisu",
    description: "Accessible name of the journal entry's source editor",
  },
  "journal.openEntrySource": {
    message: "Otvoriť zdroj na {location}",
    description: "Accessible name for the entry source location control",
  },
  "journal.errorLoadingJournalEntries": {
    message: "Chyba pri načítaní záznamov denníka",
    description: "Error message prefix for journal loading failures",
  },
  "journal.export": {
    message: "Exportovať",
    description: "Button label to export",
  },
  "journal.exportJournal": {
    message: "Exportovať denník",
    description: "Dialog title for exporting journal",
  },
  "journal.exporting": {
    message: "Exportujem...",
    description: "Button state while exporting",
  },
  "journal.failedToCreateBalance": {
    message: "Vytvorenie záznamu zostatku zlyhalo",
    description: "Error message when balance entry creation fails",
  },
  "journal.failedToCreateNote": {
    message: "Vytvorenie poznámky zlyhalo",
    description: "Error message when note entry creation fails",
  },
  "journal.failedToCreateTransaction": {
    message: "Vytvorenie transakcie zlyhalo",
    description: "Error message when transaction creation fails",
  },
  "journal.failedToExportJournal": {
    message: "Export denníka zlyhal",
    description: "Error message when journal export fails",
  },
  "journal.flag": {
    message: "Príznak",
    description: "Accessible name for the journal flag column",
  },
  "journal.notBooked": {
    message: "Nezaúčtovaná, nezapočítava sa",
    description:
      "Badge on a journal transaction the ledger could not book (for example a sale with no matching lot): it is listed so it can be fixed, but no balance counts it",
  },
  "journal.accountJournalTable": {
    message: "Denník účtu",
    description: "Accessible name for the account journal table",
  },
  "journal.journalTable": {
    message: "Denník",
    description: "Accessible name for the ledger journal table",
  },
  "journal.journal": {
    message: "Denník",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.journalExportedSuccess": {
    message: "Denník bol úspešne exportovaný",
    description: "Success message after exporting journal",
  },
  "journal.linked": {
    message: "L",
    description: "Label for linked document subtype filter",
  },
  "journal.linkedDocuments": {
    message: "Prepojené dokumenty",
    description: "Filter tooltip for linked documents",
  },
  "journal.loadingEntryContext": {
    message: "Načítavam kontext záznamu...",
    description: "Loading message while fetching entry context",
  },
  "journal.metadata": {
    message: "Metadáta",
    description: "Label for metadata toggle filter",
  },
  "journal.narrationPlaceholder": {
    message: "Popis",
    description: "Placeholder for narration field",
  },
  "journal.narrationTagsAndLinksHint": {
    message:
      "Na koniec pridajte značky ({tagExample}) alebo odkazy ({linkExample}).",
    description: "Hint for adding tags and links after transaction narration",
  },
  "journal.newEntry": {
    message: "Nový záznam",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "Nenašli sa žiadne meny",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "Pre aktuálne filtre neboli nájdené žiadne záznamy v denníku.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noJournalEntriesOfSelectedTypes": {
    message: "V denníku zatiaľ nie sú záznamy vybraných typov.",
    description: "Empty journal message without a scope filter",
  },
  "journal.noNarrationsFound": {
    message: "Nenašli sa žiadne popisy",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "Nenašli sa žiadni príjemcovia",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "Poznámka",
    description: "Note entry type",
  },
  "journal.noteContent": {
    message: "Obsah poznámky",
    description: "Placeholder for note content field",
  },
  "journal.noteContentRequired": {
    message: "Obsah poznámky je povinný",
    description: "Validation error when note content is missing",
  },
  "journal.open": {
    message: "Otvoriť",
    description: "Open account entry type filter",
  },
  "journal.other": {
    message: "x",
    description: "Label for other transaction subtype filter",
  },
  "journal.otherTransactions": {
    message: "Ostatné transakcie",
    description: "Filter tooltip for other transactions",
  },
  "journal.pad": {
    message: "Vyrovnanie",
    description: "Pad entry type filter",
  },
  "journal.payeePlaceholder": {
    message: "Príjemca",
    description: "Placeholder for payee field",
  },
  "journal.pending": {
    message: "!",
    description: "Label for pending transaction subtype filter",
  },
  "journal.pendingTransactions": {
    message: "Čakajúce transakcie",
    description: "Filter tooltip for pending transactions",
  },
  "journal.postings": {
    message: "Zápisy",
    description: "Label for postings toggle filter",
  },
  "journal.postingCost": {
    message: "Obstarávacia cena",
    description:
      "Label for the unit lot cost in expanded journal posting details",
  },
  "journal.price": {
    message: "Cena",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "Vyberte účet...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "Vyberte menu...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "Vyberte popis...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "Vyberte príjemcu...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.toggleMetadata": {
    message: "Prepnúť metadáta",
    description: "Filter tooltip to show/hide metadata",
  },
  "journal.togglePostings": {
    message: "Prepnúť zápisy",
    description: "Filter tooltip to show/hide postings",
  },
  "journal.transaction": {
    message: "Transakcia",
    description: "Singular form of transaction",
  },
  "journal.unitsHeader": {
    message: "Jednotky",
    description: "Table header for units column",
  },
  "journal.unknownDirectiveType": {
    message: "Neznámy typ direktívy",
    description: "Message shown for unrecognized beancount directive types",
  },
  "journal.sourceModified": {
    message: "Zdroj bol upravený",
    description: "Notice that entry source has unsaved changes",
  },
  "journal.sourceCarriageReturn": {
    message:
      "Tento záznam obsahuje vnútri riadka znak návratu vozíka. Editor ho zobrazuje ako zalomenie riadka a pri uložení ho ním nahradí.",
    description:
      "Warning under the entry source editor when a line of the entry holds a lone carriage return character, for example in an imported narration",
  },
  "journal.entrySavedSuccess": {
    message: "Záznam bol úspešne uložený",
    description: "Toast shown after saving an entry",
  },
  "journal.entryDeleteTitle": {
    message: "Odstrániť záznam",
    description: "Dialog title for the entry deletion confirmation",
  },
  "journal.entryDeleteDescription": {
    message:
      "Odstrániť záznam v {location}? Záznam sa odstráni z účtovnej knihy a v aplikácii sa nedá vrátiť späť.",
    description:
      "Confirmation message for deleting a journal entry. {location} is replaced with the entry's source location.",
  },
  "journal.entryDeleteConfirm": {
    message: "Odstrániť záznam",
    description: "Confirm button label in the entry deletion confirmation",
  },
  "journal.entryDeleteCancel": {
    message: "Zrušiť",
    description: "Cancel button label in the entry deletion confirmation",
  },
  "journal.entryDeletedSuccess": {
    message: "Záznam bol úspešne odstránený",
    description: "Toast shown after deleting an entry",
  },
  "journal.noEntryContext": {
    message: "Nie sú k dispozícii žiadne kontextové údaje",
    description: "Empty state for entry context",
  },
  "journal.accumulated": {
    message: "nahromadených",
    description:
      "Label before the account's actual balance on a failed assertion",
  },
  "journal.fromAccount": {
    message: "od",
    description: "Label before a pad source account",
  },
  "journal.clearedStatus": {
    message: "Potvrdená",
    description: "Cleared transaction status",
  },
  "journal.pendingStatus": {
    message: "Čaká sa",
    description: "Pending transaction status",
  },
  "journal.addPosting": {
    message: "Pridať položku",
    description: "Accessible name for adding a transaction posting row",
  },
  "journal.removePosting": {
    message: "Odstrániť položku {number}",
    description:
      "Accessible name for removing a numbered transaction posting row",
  },
  "journal.payee": {
    message: "Príjemca",
    description: "Label for the payee field",
  },
  "journal.accountLabel": {
    message: "Účet",
    description: "Label for the account field of a directive form",
  },
  "journal.amountLabel": {
    message: "Suma",
    description: "Label for the amount field of a directive form",
  },
  "journal.currencyLabel": {
    message: "Mena",
    description: "Label for the currency field of a directive form",
  },
  "journal.postingAccount": {
    message: "Účet položky {number}",
    description:
      "Accessible label for a numbered transaction posting's account field",
  },
  "journal.postingAmount": {
    message: "Suma položky {number}",
    description:
      "Accessible label for a numbered transaction posting's amount field",
  },
  "journal.postingCurrency": {
    message: "Mena položky {number}",
    description:
      "Accessible label for a numbered transaction posting's currency field",
  },
  "journal.postingsUnbalanced": {
    message:
      "Položky nie sú vyrovnané: zostáva {residual}. Upravte sumu alebo jednu vymažte, aby sa dopočítala automaticky.",
    description:
      "Shown when a new transaction's postings leave a residual; {residual} is the amount and currency, e.g. 1 USD",
  },
  "journal.accountNotOpen": {
    message: "Účet {account} nie je v tejto knihe otvorený.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "Otvoriť aj {account} k {date}",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "Účet {account} bol zatvorený {date}, pred týmto záznamom.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "Účet {account} sa otvára {date}, po tomto zázname.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "Účet {account} je otvorený len pre {currencies}, preto kniha odmietne {currency}.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "journal.discardEntryEditTitle": {
    message: "Zahodiť úpravu?",
    description:
      "Title of the confirmation shown when leaving Entry Context with unsaved source edits",
  },
  "journal.discardEntryEditDescription": {
    message: "Zmeny zdroja tohto záznamu neboli uložené.",
    description: "Body of the Entry Context discard confirmation",
  },
  "journal.keepEditing": {
    message: "Pokračovať v úprave",
    description:
      "Button that returns to the Entry Context editor with the edit intact",
  },
  "journal.discardEntryEdit": {
    message: "Zahodiť",
    description: "Button that discards the Entry Context edit and leaves",
  },
  "journal.entryChangedElsewhere": {
    message:
      "Tento záznam sa od otvorenia zmenil alebo bol odstránený, preto sa vaša úprava neuložila. Skopírujte si úpravu a znova načítajte najnovšiu verziu.",
    description:
      "Entry Context save refused because the entry changed elsewhere since it was opened",
  },
  "journal.entryChangedElsewhereNotDeleted": {
    message:
      "Tento záznam sa od otvorenia zmenil alebo už bol odstránený, preto sa neodstránil. Znova načítajte najnovšiu verziu.",
    description:
      "Entry Context delete refused because the entry changed or was removed elsewhere since it was opened",
  },
  "journal.entryRefusal.oneAtATime": {
    message:
      "Tento editor mení naraz iba jeden záznam. Odstráňte nadbytočný záznam alebo upravte priamo súbor.",
    description:
      "Entry Context save refused because the edited source holds more than one entry",
  },
  "journal.entryRefusal.useDelete": {
    message: "Ak chcete tento záznam odstrániť, použite „{delete}“.",
    description:
      "Entry Context save refused because the edited source is empty or holds no entry; {delete} is the Delete button's label",
  },
  "journal.entryRefusal.dateIndented": {
    message:
      "Riadok s dátumom musí začínať na začiatku riadka, bez medzery pred dátumom.",
    description:
      "Entry Context save refused because the entry's date line starts with a space",
  },
  "journal.entryRefusal.indentPostings": {
    message: "Odsaďte každý zápis pod riadkom s dátumom.",
    description:
      "Entry Context save refused because a posting line is not indented under the date line",
  },
  "journal.entryRefusal.dashedDate": {
    message:
      "Zapíšte dátum ako {date}. Je to ten istý dátum v tvare, v akom ho tento editor ukladá.",
    description:
      "Entry Context save refused because the entry's date is written another way Beancount reads, such as 2026/08/25 or 2026-8-25; {date} is the same date as YYYY-MM-DD",
  },
  "journal.entryRefusal.notAnEntry": {
    message:
      "Riadky „{keyword}“ nastavujú knihu a patria do súboru, nie do záznamu.",
    description:
      "Entry Context save refused because the source holds a ledger configuration line; {keyword} is option, plugin or include",
  },
  "journal.entryRefusal.controlCharacter": {
    message:
      "Táto úprava pridáva neviditeľný riadiaci znak ({code}). Odstráňte ho a uložte znova.",
    description:
      "Entry Context save refused because the edit adds a control character; {code} is its U+XXXX code point",
  },
  "journal.copyMyEdit": {
    message: "Kopírovať moju úpravu",
    description: "Copies the unsaved Entry Context edit to the clipboard",
  },
  "journal.reloadEntries": {
    message: "Znova načítať",
    description:
      "Closes Entry Context and refreshes the journal to show the latest entries",
  },
  "journal.autoAmount": {
    message: "auto",
    description: "Label for an automatically balanced amount",
  },
  "journal.generatedEntryTitle": {
    message: "Vygenerovaný záznam",
    description:
      "Heading for the read-only panel shown for a generated (padding) entry",
  },
  "journal.generatedConversionExplanation": {
    message:
      "Tento prepočet vznikol na vyrovnanie zvyškového nákladového zostatku časovo obmedzeného denníka, preto nemá zdrojový riadok na zobrazenie, úpravu ani vymazanie.",
    description:
      "Explains that a generated conversion entry has no editable source directive",
  },
  "journal.generatedEntryExplanation": {
    message:
      "Beancount vložil toto vyrovnanie na kontrolu zostatku, preto ho tu nemožno upraviť ani odstrániť.",
    description: "Explains why a generated padding entry is read-only",
  },
  "journal.generatedOpeningExplanation": {
    message:
      "Tento počiatočný zostatok vznikol pri obmedzení účtovného denníka na časový rozsah, preto nemá zdrojový riadok na zobrazenie, úpravu ani vymazanie.",
    description:
      "Explains that a generated opening-balance entry has no editable source directive",
  },
  "journal.narration": {
    message: "Popis",
    description: "Label for narration field",
  },

  "journal.backToJournal": {
    message: "Späť do denníka",
    description: "Link from the entry page back to the ledger journal",
  },
  "journal.entryPageTitle": {
    message: "Záznam",
    description: "Entry page heading for a shared ledger entry URL",
  },
  "journal.entryPageDescription": {
    message: "Zdrojový kontext záznamu v {ledgerName}.",
    description:
      "Entry page description; {ledgerName} is the ledger display name",
  },
  "journal.managedPriceEntryExplanation": {
    message:
      "Táto cena pochádza zo spravovaného zdroja {source}. Aktualizuje sa automaticky a nedá sa tu upraviť ani odstrániť; ak ju chcete nahradiť, pridajte vlastný cenový záznam pre tento dátum.",
    description:
      "Shown on a price entry that comes from a managed price include. {source} is the feed URL.",
  },
  "journal.pluginCopyExplanation": {
    message:
      "Plugin vytvoril tento záznam z iného, preto ho tu nemožno upraviť ani odstrániť. Upravte namiesto toho zdrojový záznam.",
    description:
      "Shown on an entry a plugin generated as a copy of another one.",
  },
  "journal.openSourceEntry": {
    message: "Otvoriť zdrojový záznam",
    description: "Link from a plugin copy to the entry it was made from.",
  },
  "journal.openPad": {
    message: "Otvoriť direktívu pad",
    description: "Link from a generated padding entry to its pad directive",
  },
  "journal.discoveredDocumentExplanation": {
    message:
      "Tento dokument pochádza z priečinka dokumentov knihy. Nemá žiadny riadok v súboroch knihy, preto ho tu nemožno upraviť ani odstrániť; zmení sa premenovaním, presunutím alebo odstránením súboru.",
    description:
      'Shown in Entry Context on a document that Beancount\'s option "documents" found in a folder, instead of the source editor.',
  },
  "journal.discoveredDocumentFile": {
    message: "Súbor",
    description:
      "Label for the repository path of a document found in the ledger's documents folder.",
  },
  "journal.openDocumentInFiles": {
    message: "Otvoriť {file} v Súboroch",
    description:
      "Accessible name of the link that opens a discovered document's file in the Files page. {file} is the file's repository path.",
  },
};

export default skJournal;
