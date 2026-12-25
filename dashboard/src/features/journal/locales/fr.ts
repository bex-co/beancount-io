export interface TranslationEntry {
  message: string;
  description: string;
}

const frJournal: Record<string, TranslationEntry> = {
  "journal.openEntryWithContext": {
    message: "Ouvrir l’écriture {entry} (ligne {position})",
    description:
      "Accessible name for opening Entry Context, including the entry identity and row position",
  },
  "journal.showEntryPostings_one": {
    message: "Afficher {count} écriture pour {entry} (ligne {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.showEntryPostings_many": {
    message: "Afficher {count} écritures pour {entry} (ligne {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.showEntryPostings_other": {
    message: "Afficher {count} écritures pour {entry} (ligne {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_one": {
    message: "Masquer {count} écriture pour {entry} (ligne {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_many": {
    message: "Masquer {count} écritures pour {entry} (ligne {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_other": {
    message: "Masquer {count} écritures pour {entry} (ligne {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.visibleEntryPostings_one": {
    message: "{count} écriture affichée pour {entry} (ligne {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.visibleEntryPostings_many": {
    message: "{count} écritures affichées pour {entry} (ligne {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.visibleEntryPostings_other": {
    message: "{count} écritures affichées pour {entry} (ligne {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.entryCount_one": {
    message: "{shown} écriture",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.entryCount_many": {
    message: "{shown} écritures",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.entryCount_other": {
    message: "{shown} écritures",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.multiplePostings": {
    message: "Plusieurs écritures",
    description:
      "In a Journal row's amount column, for an entry no single amount sums up, such as a payroll",
  },
  "journal.entryHeader": {
    message: "Écriture",
    description:
      "Column header (for screen readers) over each Journal entry's name and details",
  },
  "journal.showLabel": {
    message: "Afficher",
    description:
      "Caption before the Journal's display toggles (Metadata, Postings): what each row shows",
  },
  "journal.otherStatus": {
    message: "Autres",
    description:
      "Beside the literal flag on the Journal's third flag filter: transactions with a flag other than cleared (*) or pending (!)",
  },
  "journal.entryTypes": {
    message: "Types d'écriture",
    description:
      "On narrow screens, the Journal's control that lists and opens the entry-type and display choices",
  },
  "journal.allEntryTypes": {
    message: "Tous",
    description:
      "Shown in the Journal's entry-type control when no type is chosen, so every type is listed",
  },
  "journal.editSource": {
    message: "Modifier la source",
    description:
      "On a phone, the button in an entry's dialog that reveals the entry's source text for editing",
  },
  "journal.balanceMatches": {
    message: "Concorde",
    description:
      "Beside a balance assertion in the Journal whose asserted amount matches the ledger's balance",
  },
  "journal.balanceNotChecked": {
    message: "Non vérifié, car le compte n’avait pas encore été ouvert",
    description:
      "Journal warning for a balance assertion without an account Open directive on or before its date. Links to the ledger errors.",
  },
  "journal.balanceFailed": {
    message: "Échec",
    description:
      "Status on a Journal balance assertion whose expected and actual balances differ",
  },
  "journal.balanceTooMuch": {
    message: "{amount} de trop",
    description:
      "The actual balance exceeds the assertion by {amount}, including its unit",
  },
  "journal.balanceTooLittle": {
    message: "{amount} en moins",
    description:
      "The actual balance is below the assertion by {amount}, including its unit",
  },
  "journal.balanceOffBy": {
    message: "Écart de {amount}",
    description:
      "Beside a balance assertion in the Journal that does not match; {amount} is the difference with its currency",
  },
  "journal.layoutLabel": {
    message: "Disposition",
    description:
      "Name of the Journal's choice between one line per entry and entries grouped by day",
  },
  "journal.densityCompact": {
    message: "Condensé",
    description:
      "Journal layout: one line per entry with date and status columns, for reconciling",
  },
  "journal.densityComfortable": {
    message: "Aéré",
    description:
      "Journal layout: entries grouped under their day, two lines each, for reading",
  },
  "journal.statusLabel": {
    message: "Statut",
    description:
      "Name of the Journal's group of transaction filters by flag: all, cleared (*), pending (!), other",
  },
  "journal.viewLabel": {
    message: "Affichage",
    description:
      "Button on the Journal's filter bar, on phones and tablets, that opens what each row shows and the layout",
  },
  "journal.openRegister": {
    message: "Voir {account} avec son solde courant",
    description:
      "Link above the Journal when it is filtered to one account, to that account's register, which shows the balance after every entry; {account} is the full account name",
  },
  "journal.readFailedLedgerUnchanged": {
    message:
      "Votre registre n'a pas changé. Réessayez, ou revenez dans une minute.",
    description:
      "Under the Journal's error heading when its entries could not be read because of a server error, beside a Try Again button",
  },
  "journal.account": {
    message: "Compte",
    description: "Singular form of account, used as tab label",
  },
  "journal.accountPlaceholder": {
    message: "Compte (e.g., Assets:Bank:Checking)",
    description: "Placeholder for account field",
  },
  "journal.accountRequired": {
    message: "Le compte est requis",
    description: "Validation error when account is missing",
  },
  "journal.addNewJournalEntry": {
    message: "Ajouter une nouvelle écriture de journal",
    description: "Aria label for add new journal entry button",
  },
  "journal.amountMustBeNumber": {
    message: "Le montant doit être un nombre valide",
    description: "Validation error when amount is not numeric",
  },
  "journal.amountPlaceholder": {
    message: "Montant (ex: 100.00)",
    description: "Placeholder for amount field",
  },
  "journal.amountRequired": {
    message: "Le montant est requis",
    description: "Validation error when amount is missing",
  },
  "journal.amountBlankShared": {
    message:
      "L'écriture {number} doit avoir un montant : une seule écriture peut rester vide.",
    description:
      "Shown under a new transaction's blank amount when another posting is blank too, so neither can be balanced automatically; {number} is the posting's position, 1 for the first",
  },
  "journal.amountNothingToBalance": {
    message:
      "L'écriture {number} doit avoir un montant : il ne reste rien en {currency} à équilibrer.",
    description:
      "Shown under a new transaction's blank amount when the other postings leave nothing in its currency to balance automatically; {number} is the posting's position, {currency} a currency code such as USD",
  },
  "journal.atLeastTwoPostings": {
    message: "Au moins deux écritures sont requises",
    description: "Validation error when less than two postings exist",
  },
  "journal.balance": {
    message: "Solde",
    description: "Balance entry type",
  },
  "journal.balanceHeader": {
    message: "Solde",
    description: "Table header for balance column",
  },
  "journal.balancesAfterEntry": {
    message: "Soldes après l'écriture",
    description: "Section header showing account balances after transaction",
  },
  "journal.balancesBeforeEntry": {
    message: "Soldes avant l'écriture",
    description: "Section header showing account balances before transaction",
  },
  "journal.budget": {
    message: "B",
    description: "Label for budget custom subtype filter",
  },
  "journal.budgetEntries": {
    message: "Écritures budgétaires",
    description: "Filter tooltip for budget entries",
  },
  "journal.cleared": {
    message: "*",
    description: "Label for cleared transaction subtype filter",
  },
  "journal.clearedTransactions": {
    message: "Transactions validées",
    description: "Filter tooltip for cleared transactions",
  },
  "journal.close": {
    message: "Fermer",
    description: "Close account entry type filter",
  },
  "journal.createNewJournalEntry": {
    message: "Créer une nouvelle écriture de journal pour ce grand livre",
    description: "Dialog description for new entry",
  },
  "journal.createAccountEntry": {
    message: "Créer une écriture de compte",
    description:
      "Button text to create an open account entry in the new directive dialog",
  },
  "journal.createBalanceEntry": {
    message: "Créer une écriture de bilan",
    description: "Button text to create balance entry",
  },
  "journal.balanceCheckedAtStartOfDay": {
    message:
      "Un solde est vérifié au début de sa date, avant les opérations de ce jour. Pour le solde de clôture d’un relevé, utilisez le lendemain de la fin du relevé.",
    description:
      "Under the New Entry Balance form's fields: when the ledger checks a balance assertion, and which date to give a bank statement's closing balance",
  },
  "journal.balanceUseNextDay": {
    message: "Utiliser le lendemain, {date}",
    description:
      "Button beside the ledger's refusal of a balance entry; it changes only the Date field to the following day and sends nothing. {date} is that day as yyyy-MM-dd, e.g. 2026-08-21",
  },
  "journal.createNoteEntry": {
    message: "Créer une écriture de note",
    description: "Button text to create note entry",
  },
  "journal.createTransactionEntry": {
    message: "Créer une écriture de transaction",
    description: "Button text to create transaction entry",
  },
  "journal.currencyPlaceholder": {
    message: "Devise (ex: USD)",
    description: "Placeholder for currency field",
  },
  "journal.currencyRequired": {
    message: "La devise est requise",
    description: "Validation error when currency is missing",
  },
  "journal.custom": {
    message: "Personnalisé",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "Marchandise",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "Événement",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "Requête",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "Date",
    description: "Label for date field",
  },
  "journal.discovered": {
    message: "D",
    description: "Label for discovered document subtype filter",
  },
  "journal.discoveredDocuments": {
    message: "Documents découverts",
    description: "Filter tooltip for discovered documents",
  },
  "journal.copyLink": {
    message: "Copier le lien",
    description: "Button that copies the URL of this ledger entry's page",
  },
  "journal.document": {
    message: "Document",
    description: "Document entry type filter",
  },
  "journal.downloadFilteredEntries": {
    message:
      "Télécharge les transactions sources et les assertions de solde restreintes par la date, le compte et l'expression de recherche sélectionnés. Les filtres de type d'écriture et de statut de transaction ne s'appliquent pas.",
    description: "Honest scope for the plaintext journal export dialog",
  },
  "journal.openEntryPage": {
    message: "Ouvrir la page de l’écriture",
    description: "Link to the standalone page for this ledger entry",
  },
  "journal.entryContext": {
    message: "Contexte de l'écriture",
    description: "Dialog title for entry context",
  },
  "journal.entryNotFound": {
    message: "Écriture introuvable dans {ledgerName}",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "L’écriture a peut-être été modifiée ou supprimée. Modifier une écriture change son lien.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.entryContextDescription": {
    message: "Source et emplacement dans le fichier pour {entry}.",
    description:
      "Screen-reader description of the entry context dialog; {entry} is the entry's date, payee and narration",
  },
  "journal.entryCreatedSuccess": {
    message: "Écriture créée avec succès",
    description: "Success message after creating entry",
  },
  "journal.entryHiddenByFilters": {
    message: "Ces filtres masquent la nouvelle écriture. {filters}",
    description:
      "Success toast description naming the time or account filters hiding the new entry",
  },
  "journal.clearEntryFilters": {
    message: "Effacer ces filtres",
    description:
      "Success toast action to clear the filters hiding the new entry",
  },
  "journal.entryLocation": {
    message: "Emplacement :",
    description: "Label for entry location in file",
  },
  "journal.entryLocationUnavailable": {
    message: "Emplacement source indisponible",
    description:
      "Affiché lorsque le contexte de l'écriture n'a pas de fichier/ligne navigables",
  },
  "journal.entrySource": {
    message: "Texte source de l’écriture",
    description: "Accessible name of the journal entry's source editor",
  },
  "journal.openEntrySource": {
    message: "Ouvrir la source à {location}",
    description: "Accessible name for the entry source location control",
  },
  "journal.errorLoadingJournalEntries": {
    message: "Erreur lors du chargement des écritures de journal",
    description: "Error message prefix for journal loading failures",
  },
  "journal.export": {
    message: "Exporter",
    description: "Button label to export",
  },
  "journal.exportJournal": {
    message: "Exporter le journal",
    description: "Dialog title for exporting journal",
  },
  "journal.exporting": {
    message: "Exportation en cours...",
    description: "Button state while exporting",
  },
  "journal.failedToCreateBalance": {
    message: "Échec de la création de l'écriture de solde",
    description: "Error message when balance entry creation fails",
  },
  "journal.failedToCreateNote": {
    message: "Échec de la création de la note",
    description: "Error message when note entry creation fails",
  },
  "journal.failedToCreateTransaction": {
    message: "Échec de la création de la transaction",
    description: "Error message when transaction creation fails",
  },
  "journal.failedToExportJournal": {
    message: "Échec de l'exportation du journal",
    description: "Error message when journal export fails",
  },
  "journal.flag": {
    message: "Indicateur",
    description: "Accessible name for the journal flag column",
  },
  "journal.notBooked": {
    message: "Non comptabilisée, non comptée",
    description:
      "Badge on a journal transaction the ledger could not book (for example a sale with no matching lot): it is listed so it can be fixed, but no balance counts it",
  },
  "journal.accountJournalTable": {
    message: "Journal du compte",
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
    message: "Journal exporté avec succès",
    description: "Success message after exporting journal",
  },
  "journal.linked": {
    message: "L",
    description: "Label for linked document subtype filter",
  },
  "journal.linkedDocuments": {
    message: "Documents liés",
    description: "Filter tooltip for linked documents",
  },
  "journal.loadingEntryContext": {
    message: "Chargement du contexte de l'écriture...",
    description: "Loading message while fetching entry context",
  },
  "journal.metadata": {
    message: "Métadonnées",
    description: "Label for metadata toggle filter",
  },
  "journal.narrationPlaceholder": {
    message: "Libellé",
    description: "Placeholder for narration field",
  },
  "journal.narrationTagsAndLinksHint": {
    message:
      "Ajoutez les étiquettes ({tagExample}) ou les liens ({linkExample}) à la fin.",
    description: "Hint for adding tags and links after transaction narration",
  },
  "journal.newEntry": {
    message: "Nouvelle écriture",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "Aucune devise trouvée",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "Aucune écriture de journal trouvée pour les filtres actuels.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noJournalEntriesOfSelectedTypes": {
    message:
      "Aucune écriture de journal des types sélectionnés pour le moment.",
    description: "Empty journal message without a scope filter",
  },
  "journal.noNarrationsFound": {
    message: "Aucun libellé trouvé",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "Aucun bénéficiaire trouvé",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "Note",
    description: "Note entry type",
  },
  "journal.noteContent": {
    message: "Contenu de la note",
    description: "Placeholder for note content field",
  },
  "journal.noteContentRequired": {
    message: "Le contenu de la note est requis",
    description: "Validation error when note content is missing",
  },
  "journal.open": {
    message: "Ouverture",
    description: "Open account entry type filter",
  },
  "journal.other": {
    message: "x",
    description: "Label for other transaction subtype filter",
  },
  "journal.otherTransactions": {
    message: "Autres transactions",
    description: "Filter tooltip for other transactions",
  },
  "journal.pad": {
    message: "Ajustement",
    description: "Pad entry type filter",
  },
  "journal.payeePlaceholder": {
    message: "Bénéficiaire",
    description: "Placeholder for payee field",
  },
  "journal.pending": {
    message: "!",
    description: "Label for pending transaction subtype filter",
  },
  "journal.pendingTransactions": {
    message: "Transactions en attente",
    description: "Filter tooltip for pending transactions",
  },
  "journal.postings": {
    message: "Écritures",
    description: "Label for postings toggle filter",
  },
  "journal.postingCost": {
    message: "Coût",
    description:
      "Label for the unit lot cost in expanded journal posting details",
  },
  "journal.price": {
    message: "Prix",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "Sélectionner un compte...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "Sélectionner une devise...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "Sélectionner un libellé...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "Sélectionner un bénéficiaire...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.toggleMetadata": {
    message: "Basculer les métadonnées",
    description: "Filter tooltip to show/hide metadata",
  },
  "journal.togglePostings": {
    message: "Basculer les écritures",
    description: "Filter tooltip to show/hide postings",
  },
  "journal.transaction": {
    message: "Transaction",
    description: "Singular form of transaction",
  },
  "journal.unitsHeader": {
    message: "Unités",
    description: "Table header for units column",
  },
  "journal.unknownDirectiveType": {
    message: "Type de directive inconnu",
    description: "Message shown for unrecognized beancount directive types",
  },
  "journal.sourceModified": {
    message: "La source a été modifiée",
    description: "Notice that entry source has unsaved changes",
  },
  "journal.sourceCarriageReturn": {
    message:
      "Cette écriture contient un retour chariot à l'intérieur d'une ligne. L'éditeur l'affiche comme un saut de ligne et l'enregistrement le remplace par un saut de ligne.",
    description:
      "Warning under the entry source editor when a line of the entry holds a lone carriage return character, for example in an imported narration",
  },
  "journal.entrySavedSuccess": {
    message: "Entrée enregistrée avec succès",
    description: "Toast shown after saving an entry",
  },
  "journal.entryDeleteTitle": {
    message: "Supprimer l'écriture",
    description: "Dialog title for the entry deletion confirmation",
  },
  "journal.entryDeleteDescription": {
    message:
      "Supprimer l'écriture située à {location} ? Elle sera retirée du registre et cette action ne peut pas être annulée depuis l'application.",
    description:
      "Confirmation message for deleting a journal entry. {location} is replaced with the entry's source location.",
  },
  "journal.entryDeleteConfirm": {
    message: "Supprimer l'écriture",
    description: "Confirm button label in the entry deletion confirmation",
  },
  "journal.entryDeleteCancel": {
    message: "Annuler",
    description: "Cancel button label in the entry deletion confirmation",
  },
  "journal.entryDeletedSuccess": {
    message: "Entrée supprimée avec succès",
    description: "Toast shown after deleting an entry",
  },
  "journal.noEntryContext": {
    message: "Aucune donnée de contexte d'entrée disponible",
    description: "Empty state for entry context",
  },
  "journal.accumulated": {
    message: "accumulés",
    description:
      "Label before the account's actual balance on a failed assertion",
  },
  "journal.fromAccount": {
    message: "de",
    description: "Label before a pad source account",
  },
  "journal.clearedStatus": {
    message: "Validée",
    description: "Cleared transaction status",
  },
  "journal.pendingStatus": {
    message: "En attente",
    description: "Pending transaction status",
  },
  "journal.addPosting": {
    message: "Ajouter une écriture",
    description: "Accessible name for adding a transaction posting row",
  },
  "journal.removePosting": {
    message: "Supprimer l'écriture {number}",
    description:
      "Accessible name for removing a numbered transaction posting row",
  },
  "journal.payee": {
    message: "Bénéficiaire",
    description: "Label for the payee field",
  },
  "journal.accountLabel": {
    message: "Compte",
    description: "Label for the account field of a directive form",
  },
  "journal.amountLabel": {
    message: "Montant",
    description: "Label for the amount field of a directive form",
  },
  "journal.currencyLabel": {
    message: "Devise",
    description: "Label for the currency field of a directive form",
  },
  "journal.postingAccount": {
    message: "Compte de l'écriture {number}",
    description:
      "Accessible label for a numbered transaction posting's account field",
  },
  "journal.postingAmount": {
    message: "Montant de l'écriture {number}",
    description:
      "Accessible label for a numbered transaction posting's amount field",
  },
  "journal.postingCurrency": {
    message: "Devise de l'écriture {number}",
    description:
      "Accessible label for a numbered transaction posting's currency field",
  },
  "journal.postingsUnbalanced": {
    message:
      "Les écritures ne sont pas équilibrées : il reste {residual}. Ajustez un montant ou videz-en un pour l'équilibrer automatiquement.",
    description:
      "Shown when a new transaction's postings leave a residual; {residual} is the amount and currency, e.g. 1 USD",
  },
  "journal.accountNotOpen": {
    message: "{account} n'est pas ouvert dans ce grand livre.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "Ouvrir aussi {account} le {date}",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} a été clôturé le {date}, avant cette écriture.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} ouvre le {date}, après cette écriture.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "{account} n'est ouvert que pour {currencies}, donc le grand livre refusera {currency}.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "journal.discardEntryEditTitle": {
    message: "Abandonner la modification ?",
    description:
      "Title of the confirmation shown when leaving Entry Context with unsaved source edits",
  },
  "journal.discardEntryEditDescription": {
    message:
      "Vos modifications de la source de cette écriture n'ont pas été enregistrées.",
    description: "Body of the Entry Context discard confirmation",
  },
  "journal.keepEditing": {
    message: "Continuer la modification",
    description:
      "Button that returns to the Entry Context editor with the edit intact",
  },
  "journal.discardEntryEdit": {
    message: "Abandonner",
    description: "Button that discards the Entry Context edit and leaves",
  },
  "journal.entryChangedElsewhere": {
    message:
      "Cette écriture a été modifiée ou supprimée depuis son ouverture, votre modification n'a donc pas été enregistrée. Copiez votre modification, puis rechargez pour voir la dernière version.",
    description:
      "Entry Context save refused because the entry changed elsewhere since it was opened",
  },
  "journal.entryChangedElsewhereNotDeleted": {
    message:
      "Cette écriture a été modifiée ou retirée depuis son ouverture, elle n'a donc pas été supprimée. Rechargez pour voir la dernière version.",
    description:
      "Entry Context delete refused because the entry changed or was removed elsewhere since it was opened",
  },
  "journal.entryRefusal.oneAtATime": {
    message:
      "Cet éditeur modifie une seule écriture à la fois. Retirez l’écriture en trop ou modifiez plutôt le fichier.",
    description:
      "Entry Context save refused because the edited source holds more than one entry",
  },
  "journal.entryRefusal.useDelete": {
    message: "Pour supprimer cette écriture, utilisez « {delete} ».",
    description:
      "Entry Context save refused because the edited source is empty or holds no entry; {delete} is the Delete button's label",
  },
  "journal.entryRefusal.dateIndented": {
    message:
      "La ligne de date doit commencer en début de ligne, sans espace avant la date.",
    description:
      "Entry Context save refused because the entry's date line starts with a space",
  },
  "journal.entryRefusal.indentPostings": {
    message: "Indentez chaque ligne d’écriture sous sa ligne de date.",
    description:
      "Entry Context save refused because a posting line is not indented under the date line",
  },
  "journal.entryRefusal.dashedDate": {
    message:
      "Écrivez la date sous la forme {date}. C’est la même date, dans la forme qu’enregistre cet éditeur.",
    description:
      "Entry Context save refused because the entry's date is written another way Beancount reads, such as 2026/08/25 or 2026-8-25; {date} is the same date as YYYY-MM-DD",
  },
  "journal.entryRefusal.notAnEntry": {
    message:
      "Les lignes « {keyword} » configurent le grand livre et vont dans le fichier, pas dans une écriture.",
    description:
      "Entry Context save refused because the source holds a ledger configuration line; {keyword} is option, plugin or include",
  },
  "journal.entryRefusal.controlCharacter": {
    message:
      "Cette modification ajoute un caractère de contrôle invisible ({code}). Supprimez-le et enregistrez à nouveau.",
    description:
      "Entry Context save refused because the edit adds a control character; {code} is its U+XXXX code point",
  },
  "journal.copyMyEdit": {
    message: "Copier ma modification",
    description: "Copies the unsaved Entry Context edit to the clipboard",
  },
  "journal.reloadEntries": {
    message: "Recharger",
    description:
      "Closes Entry Context and refreshes the journal to show the latest entries",
  },
  "journal.autoAmount": {
    message: "automatique",
    description: "Label for an automatically balanced amount",
  },
  "journal.generatedEntryTitle": {
    message: "Écriture générée",
    description:
      "Heading for the read-only panel shown for a generated (padding) entry",
  },
  "journal.generatedConversionExplanation": {
    message:
      "Cette conversion a été générée pour solder le coût résiduel d'un journal de compte limité dans le temps, elle n'a donc aucune ligne source à consulter, modifier ou supprimer.",
    description:
      "Explains that a generated conversion entry has no editable source directive",
  },
  "journal.generatedEntryExplanation": {
    message:
      "Beancount a inséré cet ajustement pour une vérification de solde. Cette écriture ne peut pas être modifiée ni supprimée ici.",
    description: "Explains why a generated padding entry is read-only",
  },
  "journal.generatedOpeningExplanation": {
    message:
      "Ce solde d'ouverture a été généré lorsque le journal du compte a été limité à une période, il n'a donc aucune ligne source à consulter, modifier ou supprimer.",
    description:
      "Explains that a generated opening-balance entry has no editable source directive",
  },
  "journal.narration": {
    message: "Libellé",
    description: "Label for narration field",
  },

  "journal.backToJournal": {
    message: "Retour au journal",
    description: "Link from the entry page back to the ledger journal",
  },
  "journal.entryPageTitle": {
    message: "Écriture",
    description: "Entry page heading for a shared ledger entry URL",
  },
  "journal.entryPageDescription": {
    message: "Contexte source d'une écriture dans {ledgerName}.",
    description:
      "Entry page description; {ledgerName} is the ledger display name",
  },
  "journal.managedPriceEntryExplanation": {
    message:
      "Ce prix provient de la source gérée {source}. Il se met à jour automatiquement et ne peut pas être modifié ni supprimé ici ; ajoutez votre propre entrée de prix pour cette date pour le remplacer.",
    description:
      "Shown on a price entry that comes from a managed price include. {source} is the feed URL.",
  },
  "journal.pluginCopyExplanation": {
    message:
      "Un plugin a généré cette écriture à partir d'une autre ; elle ne peut donc pas être modifiée ni supprimée ici. Modifiez plutôt l'écriture source.",
    description:
      "Shown on an entry a plugin generated as a copy of another one.",
  },
  "journal.openSourceEntry": {
    message: "Ouvrir l'écriture source",
    description: "Link from a plugin copy to the entry it was made from.",
  },
  "journal.openPad": {
    message: "Ouvrir la directive pad",
    description: "Link from a generated padding entry to its pad directive",
  },
  "journal.discoveredDocumentExplanation": {
    message:
      "Ce document provient du dossier de documents du registre. Il n'a aucune ligne dans les fichiers du registre ; il ne peut donc pas être modifié ni supprimé ici. Renommer, déplacer ou supprimer le fichier le modifie.",
    description:
      'Shown in Entry Context on a document that Beancount\'s option "documents" found in a folder, instead of the source editor.',
  },
  "journal.discoveredDocumentFile": {
    message: "Fichier",
    description:
      "Label for the repository path of a document found in the ledger's documents folder.",
  },
  "journal.openDocumentInFiles": {
    message: "Ouvrir {file} dans Fichiers",
    description:
      "Accessible name of the link that opens a discovered document's file in the Files page. {file} is the file's repository path.",
  },
};

export default frJournal;
