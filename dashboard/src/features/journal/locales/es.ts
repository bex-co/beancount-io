export interface TranslationEntry {
  message: string;
  description: string;
}

const esJournal: Record<string, TranslationEntry> = {
  "journal.openEntryWithContext": {
    message: "Abrir entrada {entry} (fila {position})",
    description:
      "Accessible name for opening Entry Context, including the entry identity and row position",
  },
  "journal.showEntryPostings_one": {
    message: "Mostrar {count} apunte de {entry} (fila {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.showEntryPostings_many": {
    message: "Mostrar {count} apuntes de {entry} (fila {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.showEntryPostings_other": {
    message: "Mostrar {count} apuntes de {entry} (fila {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_one": {
    message: "Ocultar {count} apunte de {entry} (fila {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_many": {
    message: "Ocultar {count} apuntes de {entry} (fila {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_other": {
    message: "Ocultar {count} apuntes de {entry} (fila {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.visibleEntryPostings_one": {
    message: "Se muestra {count} apunte de {entry} (fila {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.visibleEntryPostings_many": {
    message: "Se muestran {count} apuntes de {entry} (fila {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.visibleEntryPostings_other": {
    message: "Se muestran {count} apuntes de {entry} (fila {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.entryCount_one": {
    message: "{shown} entrada",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.entryCount_many": {
    message: "{shown} entradas",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.entryCount_other": {
    message: "{shown} entradas",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.multiplePostings": {
    message: "Varios asientos",
    description:
      "In a Journal row's amount column, for an entry no single amount sums up, such as a payroll",
  },
  "journal.entryHeader": {
    message: "Entrada",
    description:
      "Column header (for screen readers) over each Journal entry's name and details",
  },
  "journal.showLabel": {
    message: "Mostrar",
    description:
      "Caption before the Journal's display toggles (Metadata, Postings): what each row shows",
  },
  "journal.otherStatus": {
    message: "Otras",
    description:
      "Beside the literal flag on the Journal's third flag filter: transactions with a flag other than cleared (*) or pending (!)",
  },
  "journal.entryTypes": {
    message: "Tipos de entrada",
    description:
      "On narrow screens, the Journal's control that lists and opens the entry-type and display choices",
  },
  "journal.allEntryTypes": {
    message: "Todos",
    description:
      "Shown in the Journal's entry-type control when no type is chosen, so every type is listed",
  },
  "journal.editSource": {
    message: "Editar fuente",
    description:
      "On a phone, the button in an entry's dialog that reveals the entry's source text for editing",
  },
  "journal.balanceMatches": {
    message: "Cuadra",
    description:
      "Beside a balance assertion in the Journal whose asserted amount matches the ledger's balance",
  },
  "journal.balanceNotChecked": {
    message: "No se comprobó porque la cuenta aún no se había abierto",
    description:
      "Journal warning for a balance assertion without an account Open directive on or before its date. Links to the ledger errors.",
  },
  "journal.balanceFailed": {
    message: "Falló",
    description:
      "Status on a Journal balance assertion whose expected and actual balances differ",
  },
  "journal.balanceTooMuch": {
    message: "{amount} de más",
    description:
      "The actual balance exceeds the assertion by {amount}, including its unit",
  },
  "journal.balanceTooLittle": {
    message: "{amount} de menos",
    description:
      "The actual balance is below the assertion by {amount}, including its unit",
  },
  "journal.balanceOffBy": {
    message: "Descuadre de {amount}",
    description:
      "Beside a balance assertion in the Journal that does not match; {amount} is the difference with its currency",
  },
  "journal.layoutLabel": {
    message: "Diseño",
    description:
      "Name of the Journal's choice between one line per entry and entries grouped by day",
  },
  "journal.densityCompact": {
    message: "Compacto",
    description:
      "Journal layout: one line per entry with date and status columns, for reconciling",
  },
  "journal.densityComfortable": {
    message: "Espacioso",
    description:
      "Journal layout: entries grouped under their day, two lines each, for reading",
  },
  "journal.statusLabel": {
    message: "Estado",
    description:
      "Name of the Journal's group of transaction filters by flag: all, cleared (*), pending (!), other",
  },
  "journal.viewLabel": {
    message: "Vista",
    description:
      "Button on the Journal's filter bar, on phones and tablets, that opens what each row shows and the layout",
  },
  "journal.openRegister": {
    message: "Ver {account} con su saldo acumulado",
    description:
      "Link above the Journal when it is filtered to one account, to that account's register, which shows the balance after every entry; {account} is the full account name",
  },
  "journal.readFailedLedgerUnchanged": {
    message:
      "Tu libro no ha cambiado. Inténtalo de nuevo o vuelve en un minuto.",
    description:
      "Under the Journal's error heading when its entries could not be read because of a server error, beside a Try Again button",
  },
  "journal.account": {
    message: "Cuenta",
    description: "Singular form of account, used as tab label",
  },
  "journal.accountPlaceholder": {
    message: "Cuenta (e.g., Assets:Bank:Checking)",
    description: "Placeholder for account field",
  },
  "journal.accountRequired": {
    message: "La cuenta es obligatoria",
    description: "Validation error when account is missing",
  },
  "journal.addNewJournalEntry": {
    message: "Agregar nueva entrada al diario",
    description: "Aria label for add new journal entry button",
  },
  "journal.amountMustBeNumber": {
    message: "El monto debe ser un número válido",
    description: "Validation error when amount is not numeric",
  },
  "journal.amountPlaceholder": {
    message: "Monto (ej., 100.00)",
    description: "Placeholder for amount field",
  },
  "journal.amountRequired": {
    message: "Se requiere el monto",
    description: "Validation error when amount is missing",
  },
  "journal.amountBlankShared": {
    message:
      "El asiento {number} necesita un monto: solo un asiento puede quedar vacío.",
    description:
      "Shown under a new transaction's blank amount when another posting is blank too, so neither can be balanced automatically; {number} is the posting's position, 1 for the first",
  },
  "journal.amountNothingToBalance": {
    message:
      "El asiento {number} necesita un monto: no sobra nada en {currency} para cuadrar.",
    description:
      "Shown under a new transaction's blank amount when the other postings leave nothing in its currency to balance automatically; {number} is the posting's position, {currency} a currency code such as USD",
  },
  "journal.atLeastTwoPostings": {
    message: "Se requieren al menos dos asientos",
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
    message: "Saldos después de la entrada",
    description: "Section header showing account balances after transaction",
  },
  "journal.balancesBeforeEntry": {
    message: "Saldos antes de la entrada",
    description: "Section header showing account balances before transaction",
  },
  "journal.budget": {
    message: "P",
    description: "Label for budget custom subtype filter",
  },
  "journal.budgetEntries": {
    message: "Entradas de presupuesto",
    description: "Filter tooltip for budget entries",
  },
  "journal.cleared": {
    message: "*",
    description: "Label for cleared transaction subtype filter",
  },
  "journal.clearedTransactions": {
    message: "Transacciones confirmadas",
    description: "Filter tooltip for cleared transactions",
  },
  "journal.close": {
    message: "Cerrar",
    description: "Close account entry type filter",
  },
  "journal.createNewJournalEntry": {
    message: "Crear una nueva entrada de diario para este libro mayor",
    description: "Dialog description for new entry",
  },
  "journal.createAccountEntry": {
    message: "Crear entrada de cuenta",
    description:
      "Button text to create an open account entry in the new directive dialog",
  },
  "journal.createBalanceEntry": {
    message: "Crear entrada de balance",
    description: "Button text to create balance entry",
  },
  "journal.balanceCheckedAtStartOfDay": {
    message:
      "Un saldo se comprueba al inicio de su fecha, antes de las transacciones de ese día. Para el saldo de cierre de un extracto, usa el día siguiente al final del extracto.",
    description:
      "Under the New Entry Balance form's fields: when the ledger checks a balance assertion, and which date to give a bank statement's closing balance",
  },
  "journal.balanceUseNextDay": {
    message: "Usar el día siguiente, {date}",
    description:
      "Button beside the ledger's refusal of a balance entry; it changes only the Date field to the following day and sends nothing. {date} is that day as yyyy-MM-dd, e.g. 2026-08-21",
  },
  "journal.createNoteEntry": {
    message: "Crear entrada de nota",
    description: "Button text to create note entry",
  },
  "journal.createTransactionEntry": {
    message: "Crear entrada de transacción",
    description: "Button text to create transaction entry",
  },
  "journal.currencyPlaceholder": {
    message: "Moneda (ej., USD)",
    description: "Placeholder for currency field",
  },
  "journal.currencyRequired": {
    message: "Se requiere la moneda",
    description: "Validation error when currency is missing",
  },
  "journal.custom": {
    message: "Personalizado",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "Materia prima",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "Evento",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "Consulta",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "Fecha",
    description: "Label for date field",
  },
  "journal.discovered": {
    message: "D",
    description: "Label for discovered document subtype filter",
  },
  "journal.discoveredDocuments": {
    message: "Documentos descubiertos",
    description: "Filter tooltip for discovered documents",
  },
  "journal.copyLink": {
    message: "Copiar enlace",
    description: "Button that copies the URL of this ledger entry's page",
  },
  "journal.document": {
    message: "Documento",
    description: "Document entry type filter",
  },
  "journal.downloadFilteredEntries": {
    message:
      "Descarga transacciones de origen y asientos de saldo acotados por la fecha, la cuenta y la expresión de búsqueda seleccionadas. Los filtros de tipo de asiento y estado de transacción no se aplican.",
    description: "Honest scope for the plaintext journal export dialog",
  },
  "journal.openEntryPage": {
    message: "Abrir la página del asiento",
    description: "Link to the standalone page for this ledger entry",
  },
  "journal.entryContext": {
    message: "Contexto de entrada",
    description: "Dialog title for entry context",
  },
  "journal.entryNotFound": {
    message: "No se encontró la entrada en {ledgerName}",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "Es posible que la entrada se haya editado o eliminado. Al editar una entrada, cambia su enlace.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.entryContextDescription": {
    message: "Origen y ubicación en el archivo de {entry}.",
    description:
      "Screen-reader description of the entry context dialog; {entry} is the entry's date, payee and narration",
  },
  "journal.entryCreatedSuccess": {
    message: "Entrada creada exitosamente",
    description: "Success message after creating entry",
  },
  "journal.entryHiddenByFilters": {
    message: "Estos filtros ocultan la nueva entrada. {filters}",
    description:
      "Success toast description naming the time or account filters hiding the new entry",
  },
  "journal.clearEntryFilters": {
    message: "Borrar estos filtros",
    description:
      "Success toast action to clear the filters hiding the new entry",
  },
  "journal.entryLocation": {
    message: "Ubicación:",
    description: "Label for entry location in file",
  },
  "journal.entryLocationUnavailable": {
    message: "Ubicación de origen no disponible",
    description:
      "Se muestra cuando el contexto de la entrada no tiene archivo/línea navegables",
  },
  "journal.entrySource": {
    message: "Texto fuente del asiento",
    description: "Accessible name of the journal entry's source editor",
  },
  "journal.openEntrySource": {
    message: "Abrir origen en {location}",
    description: "Accessible name for the entry source location control",
  },
  "journal.errorLoadingJournalEntries": {
    message: "Error al cargar las entradas del diario",
    description: "Error message prefix for journal loading failures",
  },
  "journal.export": {
    message: "Exportar",
    description: "Button label to export",
  },
  "journal.exportJournal": {
    message: "Exportar diario",
    description: "Dialog title for exporting journal",
  },
  "journal.exporting": {
    message: "Exportando...",
    description: "Button state while exporting",
  },
  "journal.failedToCreateBalance": {
    message: "Error al crear la entrada de saldo",
    description: "Error message when balance entry creation fails",
  },
  "journal.failedToCreateNote": {
    message: "Error al crear la entrada de nota",
    description: "Error message when note entry creation fails",
  },
  "journal.failedToCreateTransaction": {
    message: "Error al crear la transacción",
    description: "Error message when transaction creation fails",
  },
  "journal.failedToExportJournal": {
    message: "Error al exportar el diario",
    description: "Error message when journal export fails",
  },
  "journal.flag": {
    message: "Marca",
    description: "Accessible name for the journal flag column",
  },
  "journal.notBooked": {
    message: "No contabilizada, no cuenta",
    description:
      "Badge on a journal transaction the ledger could not book (for example a sale with no matching lot): it is listed so it can be fixed, but no balance counts it",
  },
  "journal.accountJournalTable": {
    message: "Diario de cuenta",
    description: "Accessible name for the account journal table",
  },
  "journal.journalTable": {
    message: "Diario",
    description: "Accessible name for the ledger journal table",
  },
  "journal.journal": {
    message: "Diario",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.journalExportedSuccess": {
    message: "Diario exportado exitosamente",
    description: "Success message after exporting journal",
  },
  "journal.linked": {
    message: "L",
    description: "Label for linked document subtype filter",
  },
  "journal.linkedDocuments": {
    message: "Documentos vinculados",
    description: "Filter tooltip for linked documents",
  },
  "journal.loadingEntryContext": {
    message: "Cargando contexto de entrada...",
    description: "Loading message while fetching entry context",
  },
  "journal.metadata": {
    message: "Metadatos",
    description: "Label for metadata toggle filter",
  },
  "journal.narrationPlaceholder": {
    message: "Narración",
    description: "Placeholder for narration field",
  },
  "journal.narrationTagsAndLinksHint": {
    message:
      "Añade etiquetas ({tagExample}) o enlaces ({linkExample}) al final.",
    description: "Hint for adding tags and links after transaction narration",
  },
  "journal.newEntry": {
    message: "Nueva entrada",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "No se encontraron monedas",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "No se encontraron entradas de diario para los filtros actuales.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noJournalEntriesOfSelectedTypes": {
    message: "Aún no hay entradas de diario de los tipos seleccionados.",
    description: "Empty journal message without a scope filter",
  },
  "journal.noNarrationsFound": {
    message: "No se encontraron narraciones",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "No se encontraron beneficiarios",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "Nota",
    description: "Note entry type",
  },
  "journal.noteContent": {
    message: "Contenido de la nota",
    description: "Placeholder for note content field",
  },
  "journal.noteContentRequired": {
    message: "Se requiere el contenido de la nota",
    description: "Validation error when note content is missing",
  },
  "journal.open": {
    message: "Abrir",
    description: "Open account entry type filter",
  },
  "journal.other": {
    message: "x",
    description: "Label for other transaction subtype filter",
  },
  "journal.otherTransactions": {
    message: "Otras transacciones",
    description: "Filter tooltip for other transactions",
  },
  "journal.pad": {
    message: "Rellenar",
    description: "Pad entry type filter",
  },
  "journal.payeePlaceholder": {
    message: "Beneficiario",
    description: "Placeholder for payee field",
  },
  "journal.pending": {
    message: "!",
    description: "Label for pending transaction subtype filter",
  },
  "journal.pendingTransactions": {
    message: "Transacciones pendientes",
    description: "Filter tooltip for pending transactions",
  },
  "journal.postings": {
    message: "Asientos",
    description: "Label for postings toggle filter",
  },
  "journal.postingCost": {
    message: "Coste",
    description:
      "Label for the unit lot cost in expanded journal posting details",
  },
  "journal.price": {
    message: "Precio",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "Seleccionar cuenta...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "Seleccionar moneda...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "Seleccionar narración...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "Seleccionar beneficiario...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.toggleMetadata": {
    message: "Alternar metadatos",
    description: "Filter tooltip to show/hide metadata",
  },
  "journal.togglePostings": {
    message: "Alternar asientos",
    description: "Filter tooltip to show/hide postings",
  },
  "journal.transaction": {
    message: "Transacción",
    description: "Singular form of transaction",
  },
  "journal.unitsHeader": {
    message: "Unidades",
    description: "Table header for units column",
  },
  "journal.unknownDirectiveType": {
    message: "Tipo de directiva desconocido",
    description: "Message shown for unrecognized beancount directive types",
  },
  "journal.sourceModified": {
    message: "La fuente ha sido modificada.",
    description: "Notice that entry source has unsaved changes",
  },
  "journal.sourceCarriageReturn": {
    message:
      "Este asiento tiene un retorno de carro dentro de una línea. El editor lo muestra como un salto de línea y, al guardar, lo sustituye por un salto de línea.",
    description:
      "Warning under the entry source editor when a line of the entry holds a lone carriage return character, for example in an imported narration",
  },
  "journal.entrySavedSuccess": {
    message: "Entrada guardada exitosamente",
    description: "Toast shown after saving an entry",
  },
  "journal.entryDeleteTitle": {
    message: "Eliminar el asiento",
    description: "Dialog title for the entry deletion confirmation",
  },
  "journal.entryDeleteDescription": {
    message:
      "¿Eliminar el asiento en {location}? Se quitará del libro y no se puede deshacer desde la aplicación.",
    description:
      "Confirmation message for deleting a journal entry. {location} is replaced with the entry's source location.",
  },
  "journal.entryDeleteConfirm": {
    message: "Eliminar el asiento",
    description: "Confirm button label in the entry deletion confirmation",
  },
  "journal.entryDeleteCancel": {
    message: "Cancelar",
    description: "Cancel button label in the entry deletion confirmation",
  },
  "journal.entryDeletedSuccess": {
    message: "Entrada eliminada exitosamente",
    description: "Toast shown after deleting an entry",
  },
  "journal.noEntryContext": {
    message: "No hay datos de contexto de entrada disponibles",
    description: "Empty state for entry context",
  },
  "journal.accumulated": {
    message: "acumulado",
    description:
      "Label before the account's actual balance on a failed assertion",
  },
  "journal.fromAccount": {
    message: "de",
    description: "Label before a pad source account",
  },
  "journal.clearedStatus": {
    message: "Confirmada",
    description: "Cleared transaction status",
  },
  "journal.pendingStatus": {
    message: "Pendiente",
    description: "Pending transaction status",
  },
  "journal.addPosting": {
    message: "Añadir asiento",
    description: "Accessible name for adding a transaction posting row",
  },
  "journal.removePosting": {
    message: "Eliminar asiento {number}",
    description:
      "Accessible name for removing a numbered transaction posting row",
  },
  "journal.payee": {
    message: "Beneficiario",
    description: "Label for the payee field",
  },
  "journal.accountLabel": {
    message: "Cuenta",
    description: "Label for the account field of a directive form",
  },
  "journal.amountLabel": {
    message: "Monto",
    description: "Label for the amount field of a directive form",
  },
  "journal.currencyLabel": {
    message: "Moneda",
    description: "Label for the currency field of a directive form",
  },
  "journal.postingAccount": {
    message: "Cuenta del asiento {number}",
    description:
      "Accessible label for a numbered transaction posting's account field",
  },
  "journal.postingAmount": {
    message: "Monto del asiento {number}",
    description:
      "Accessible label for a numbered transaction posting's amount field",
  },
  "journal.postingCurrency": {
    message: "Moneda del asiento {number}",
    description:
      "Accessible label for a numbered transaction posting's currency field",
  },
  "journal.postingsUnbalanced": {
    message:
      "Los asientos no cuadran: sobran {residual}. Ajusta un monto o deja uno vacío para cuadrarlo automáticamente.",
    description:
      "Shown when a new transaction's postings leave a residual; {residual} is the amount and currency, e.g. 1 USD",
  },
  "journal.accountNotOpen": {
    message: "{account} no está abierta en este libro.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "Abrir también {account} el {date}",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} se cerró el {date}, antes de este asiento.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} se abre el {date}, después de este asiento.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "{account} está abierta solo para {currencies}, así que el libro rechazará {currency}.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "journal.discardEntryEditTitle": {
    message: "¿Descartar la edición?",
    description:
      "Title of the confirmation shown when leaving Entry Context with unsaved source edits",
  },
  "journal.discardEntryEditDescription": {
    message:
      "Los cambios en el código fuente de este asiento no se han guardado.",
    description: "Body of the Entry Context discard confirmation",
  },
  "journal.keepEditing": {
    message: "Seguir editando",
    description:
      "Button that returns to the Entry Context editor with the edit intact",
  },
  "journal.discardEntryEdit": {
    message: "Descartar",
    description: "Button that discards the Entry Context edit and leaves",
  },
  "journal.entryChangedElsewhere": {
    message:
      "Este asiento se cambió o eliminó desde que lo abriste, así que tu edición no se guardó. Copia tu edición y vuelve a cargar para ver la versión más reciente.",
    description:
      "Entry Context save refused because the entry changed elsewhere since it was opened",
  },
  "journal.entryChangedElsewhereNotDeleted": {
    message:
      "Este asiento se cambió o eliminó desde que lo abriste, así que no se borró. Vuelve a cargar para ver la versión más reciente.",
    description:
      "Entry Context delete refused because the entry changed or was removed elsewhere since it was opened",
  },
  "journal.entryRefusal.oneAtATime": {
    message:
      "Este editor cambia un asiento cada vez. Quita el asiento de más o edita el archivo.",
    description:
      "Entry Context save refused because the edited source holds more than one entry",
  },
  "journal.entryRefusal.useDelete": {
    message: "Para quitar este asiento, usa «{delete}».",
    description:
      "Entry Context save refused because the edited source is empty or holds no entry; {delete} is the Delete button's label",
  },
  "journal.entryRefusal.dateIndented": {
    message:
      "La línea de la fecha debe empezar al principio de la línea, sin espacios antes de la fecha.",
    description:
      "Entry Context save refused because the entry's date line starts with a space",
  },
  "journal.entryRefusal.indentPostings": {
    message: "Sangra cada apunte bajo su línea de fecha.",
    description:
      "Entry Context save refused because a posting line is not indented under the date line",
  },
  "journal.entryRefusal.dashedDate": {
    message:
      "Escribe la fecha como {date}. Es la misma fecha, en la forma que guarda este editor.",
    description:
      "Entry Context save refused because the entry's date is written another way Beancount reads, such as 2026/08/25 or 2026-8-25; {date} is the same date as YYYY-MM-DD",
  },
  "journal.entryRefusal.notAnEntry": {
    message:
      "Las líneas «{keyword}» configuran el libro y van en el archivo, no en un asiento.",
    description:
      "Entry Context save refused because the source holds a ledger configuration line; {keyword} is option, plugin or include",
  },
  "journal.entryRefusal.controlCharacter": {
    message:
      "Esta edición añade un carácter de control invisible ({code}). Quítalo y vuelve a guardar.",
    description:
      "Entry Context save refused because the edit adds a control character; {code} is its U+XXXX code point",
  },
  "journal.copyMyEdit": {
    message: "Copiar mi edición",
    description: "Copies the unsaved Entry Context edit to the clipboard",
  },
  "journal.reloadEntries": {
    message: "Volver a cargar",
    description:
      "Closes Entry Context and refreshes the journal to show the latest entries",
  },
  "journal.autoAmount": {
    message: "automático",
    description: "Label for an automatically balanced amount",
  },
  "journal.generatedEntryTitle": {
    message: "Entrada generada",
    description:
      "Heading for the read-only panel shown for a generated (padding) entry",
  },
  "journal.generatedConversionExplanation": {
    message:
      "Esta conversión se generó para saldar el coste residual de un libro diario limitado en el tiempo, por lo que no tiene una línea de origen que ver, editar o eliminar.",
    description:
      "Explains that a generated conversion entry has no editable source directive",
  },
  "journal.generatedEntryExplanation": {
    message:
      "Beancount insertó este ajuste para una comprobación de saldo, así que no se puede editar ni eliminar aquí.",
    description: "Explains why a generated padding entry is read-only",
  },
  "journal.generatedOpeningExplanation": {
    message:
      "Este saldo inicial se generó al limitar el libro diario a un intervalo de tiempo, por lo que no tiene una línea de origen que ver, editar o eliminar.",
    description:
      "Explains that a generated opening-balance entry has no editable source directive",
  },
  "journal.narration": {
    message: "Descripción",
    description: "Label for narration field",
  },

  "journal.backToJournal": {
    message: "Volver al diario",
    description: "Link from the entry page back to the ledger journal",
  },
  "journal.entryPageTitle": {
    message: "Asiento",
    description: "Entry page heading for a shared ledger entry URL",
  },
  "journal.entryPageDescription": {
    message: "Contexto de origen de un asiento en {ledgerName}.",
    description:
      "Entry page description; {ledgerName} is the ledger display name",
  },
  "journal.managedPriceEntryExplanation": {
    message:
      "Este precio proviene de la fuente gestionada {source}. Se actualiza automáticamente y no se puede editar ni eliminar aquí; añade tu propia entrada de precio para esta fecha para reemplazarlo.",
    description:
      "Shown on a price entry that comes from a managed price include. {source} is the feed URL.",
  },
  "journal.pluginCopyExplanation": {
    message:
      "Un complemento generó esta entrada a partir de otra, así que no se puede editar ni eliminar aquí. Cambia la entrada de origen.",
    description:
      "Shown on an entry a plugin generated as a copy of another one.",
  },
  "journal.openSourceEntry": {
    message: "Abrir la entrada de origen",
    description: "Link from a plugin copy to the entry it was made from.",
  },
  "journal.openPad": {
    message: "Abrir la directiva pad",
    description: "Link from a generated padding entry to its pad directive",
  },
  "journal.discoveredDocumentExplanation": {
    message:
      "Este documento procede de la carpeta de documentos del libro. No tiene ninguna línea en los archivos del libro, así que no se puede editar ni eliminar aquí; cambia al renombrar, mover o eliminar el archivo.",
    description:
      'Shown in Entry Context on a document that Beancount\'s option "documents" found in a folder, instead of the source editor.',
  },
  "journal.discoveredDocumentFile": {
    message: "Archivo",
    description:
      "Label for the repository path of a document found in the ledger's documents folder.",
  },
  "journal.openDocumentInFiles": {
    message: "Abrir {file} en Archivos",
    description:
      "Accessible name of the link that opens a discovered document's file in the Files page. {file} is the file's repository path.",
  },
};

export default esJournal;
