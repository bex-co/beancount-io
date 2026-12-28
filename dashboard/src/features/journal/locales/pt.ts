export interface TranslationEntry {
  message: string;
  description: string;
}

const ptJournal: Record<string, TranslationEntry> = {
  "journal.openEntryWithContext": {
    message: "Abrir lançamento {entry} (linha {position})",
    description:
      "Accessible name for opening Entry Context, including the entry identity and row position",
  },
  "journal.showEntryPostings_one": {
    message: "Mostrar {count} lançamento de {entry} (linha {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.showEntryPostings_many": {
    message: "Mostrar {count} lançamentos de {entry} (linha {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.showEntryPostings_other": {
    message: "Mostrar {count} lançamentos de {entry} (linha {position})",
    description:
      "Accessible name for revealing this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_one": {
    message: "Ocultar {count} lançamento de {entry} (linha {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_many": {
    message: "Ocultar {count} lançamentos de {entry} (linha {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.hideEntryPostings_other": {
    message: "Ocultar {count} lançamentos de {entry} (linha {position})",
    description:
      "Accessible name for hiding this row's postings, including their count and entry identity",
  },
  "journal.visibleEntryPostings_one": {
    message: "{count} lançamento de {entry} exibido (linha {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.visibleEntryPostings_many": {
    message: "{count} lançamentos de {entry} exibidos (linha {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.visibleEntryPostings_other": {
    message: "{count} lançamentos de {entry} exibidos (linha {position})",
    description:
      "Accessible name for the static posting count when all rows are forced open",
  },
  "journal.entryCount_one": {
    message: "{shown} lançamento",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.entryCount_many": {
    message: "{shown} lançamentos",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.entryCount_other": {
    message: "{shown} lançamentos",
    description:
      "Beside the Journal heading: how many entries match the filters. {shown} is the count, formatted",
  },
  "journal.multiplePostings": {
    message: "Vários lançamentos",
    description:
      "In a Journal row's amount column, for an entry no single amount sums up, such as a payroll",
  },
  "journal.entryHeader": {
    message: "Lançamento",
    description:
      "Column header (for screen readers) over each Journal entry's name and details",
  },
  "journal.showLabel": {
    message: "Mostrar",
    description:
      "Caption before the Journal's display toggles (Metadata, Postings): what each row shows",
  },
  "journal.otherStatus": {
    message: "Outras",
    description:
      "Beside the literal flag on the Journal's third flag filter: transactions with a flag other than cleared (*) or pending (!)",
  },
  "journal.entryTypes": {
    message: "Tipos de lançamento",
    description:
      "On narrow screens, the Journal's control that lists and opens the entry-type and display choices",
  },
  "journal.allEntryTypes": {
    message: "Todos",
    description:
      "Shown in the Journal's entry-type control when no type is chosen, so every type is listed",
  },
  "journal.editSource": {
    message: "Editar fonte",
    description:
      "On a phone, the button in an entry's dialog that reveals the entry's source text for editing",
  },
  "journal.balanceMatches": {
    message: "Confere",
    description:
      "Beside a balance assertion in the Journal whose asserted amount matches the ledger's balance",
  },
  "journal.balanceNotChecked": {
    message: "Não foi verificado porque a conta ainda não havia sido aberta",
    description:
      "Journal warning for a balance assertion without an account Open directive on or before its date. Links to the ledger errors.",
  },
  "journal.balanceFailed": {
    message: "Falhou",
    description:
      "Status on a Journal balance assertion whose expected and actual balances differ",
  },
  "journal.balanceTooMuch": {
    message: "{amount} a mais",
    description:
      "The actual balance exceeds the assertion by {amount}, including its unit",
  },
  "journal.balanceTooLittle": {
    message: "{amount} a menos",
    description:
      "The actual balance is below the assertion by {amount}, including its unit",
  },
  "journal.balanceOffBy": {
    message: "Diferença de {amount}",
    description:
      "Beside a balance assertion in the Journal that does not match; {amount} is the difference with its currency",
  },
  "journal.layoutLabel": {
    message: "Disposição",
    description:
      "Name of the Journal's choice between one line per entry and entries grouped by day",
  },
  "journal.densityCompact": {
    message: "Compacto",
    description:
      "Journal layout: one line per entry with date and status columns, for reconciling",
  },
  "journal.densityComfortable": {
    message: "Espaçoso",
    description:
      "Journal layout: entries grouped under their day, two lines each, for reading",
  },
  "journal.statusLabel": {
    message: "Estado",
    description:
      "Name of the Journal's group of transaction filters by flag: all, cleared (*), pending (!), other",
  },
  "journal.viewLabel": {
    message: "Visualização",
    description:
      "Button on the Journal's filter bar, on phones and tablets, that opens what each row shows and the layout",
  },
  "journal.openRegister": {
    message: "Ver {account} com o saldo corrente",
    description:
      "Link above the Journal when it is filtered to one account, to that account's register, which shows the balance after every entry; {account} is the full account name",
  },
  "journal.readFailedLedgerUnchanged": {
    message:
      "Nada mudou no seu livro. Tente de novo ou volte daqui a um minuto.",
    description:
      "Under the Journal's error heading when its entries could not be read because of a server error, beside a Try Again button",
  },
  "journal.account": {
    message: "Conta",
    description: "Singular form of account, used as tab label",
  },
  "journal.accountPlaceholder": {
    message: "Conta (e.g., Assets:Bank:Checking)",
    description: "Placeholder for account field",
  },
  "journal.accountRequired": {
    message: "Conta é obrigatória",
    description: "Validation error when account is missing",
  },
  "journal.addNewJournalEntry": {
    message: "Adicionar novo lançamento no diário",
    description: "Aria label for add new journal entry button",
  },
  "journal.amountMustBeNumber": {
    message: "O valor deve ser um número válido",
    description: "Validation error when amount is not numeric",
  },
  "journal.amountPlaceholder": {
    message: "Valor (ex.: 100.00)",
    description: "Placeholder for amount field",
  },
  "journal.amountRequired": {
    message: "Valor é obrigatório",
    description: "Validation error when amount is missing",
  },
  "journal.amountBlankShared": {
    message:
      "O lançamento {number} precisa de um valor: apenas um lançamento pode ficar em branco.",
    description:
      "Shown under a new transaction's blank amount when another posting is blank too, so neither can be balanced automatically; {number} is the posting's position, 1 for the first",
  },
  "journal.amountNothingToBalance": {
    message:
      "O lançamento {number} precisa de um valor: não sobra nada em {currency} para fechar.",
    description:
      "Shown under a new transaction's blank amount when the other postings leave nothing in its currency to balance automatically; {number} is the posting's position, {currency} a currency code such as USD",
  },
  "journal.atLeastTwoPostings": {
    message: "Pelo menos dois lançamentos são necessários",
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
    message: "Saldos após o lançamento",
    description: "Section header showing account balances after transaction",
  },
  "journal.balancesBeforeEntry": {
    message: "Saldos antes do lançamento",
    description: "Section header showing account balances before transaction",
  },
  "journal.budget": {
    message: "O",
    description: "Label for budget custom subtype filter",
  },
  "journal.budgetEntries": {
    message: "Lançamentos de orçamento",
    description: "Filter tooltip for budget entries",
  },
  "journal.cleared": {
    message: "*",
    description: "Label for cleared transaction subtype filter",
  },
  "journal.clearedTransactions": {
    message: "Transações confirmadas",
    description: "Filter tooltip for cleared transactions",
  },
  "journal.close": {
    message: "Fechar",
    description: "Close account entry type filter",
  },
  "journal.createNewJournalEntry": {
    message: "Criar um novo lançamento no diário para este livro-razão",
    description: "Dialog description for new entry",
  },
  "journal.createAccountEntry": {
    message: "Criar lançamento de conta",
    description:
      "Button text to create an open account entry in the new directive dialog",
  },
  "journal.createBalanceEntry": {
    message: "Criar lançamento de saldo",
    description: "Button text to create balance entry",
  },
  "journal.balanceCheckedAtStartOfDay": {
    message:
      "Um saldo é verificado no início da sua data, antes das transações desse dia. Para o saldo final de um extrato, use o dia seguinte ao fim do extrato.",
    description:
      "Under the New Entry Balance form's fields: when the ledger checks a balance assertion, and which date to give a bank statement's closing balance",
  },
  "journal.balanceUseNextDay": {
    message: "Usar o dia seguinte, {date}",
    description:
      "Button beside the ledger's refusal of a balance entry; it changes only the Date field to the following day and sends nothing. {date} is that day as yyyy-MM-dd, e.g. 2026-08-21",
  },
  "journal.createNoteEntry": {
    message: "Criar lançamento de nota",
    description: "Button text to create note entry",
  },
  "journal.createTransactionEntry": {
    message: "Criar lançamento de transação",
    description: "Button text to create transaction entry",
  },
  "journal.currencyPlaceholder": {
    message: "Moeda (ex.: USD)",
    description: "Placeholder for currency field",
  },
  "journal.currencyRequired": {
    message: "Moeda é obrigatória",
    description: "Validation error when currency is missing",
  },
  "journal.custom": {
    message: "Personalizado",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "Commodity",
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
    message: "Data",
    description: "Label for date field",
  },
  "journal.discovered": {
    message: "D",
    description: "Label for discovered document subtype filter",
  },
  "journal.discoveredDocuments": {
    message: "Documentos descobertos",
    description: "Filter tooltip for discovered documents",
  },
  "journal.copyLink": {
    message: "Copiar link",
    description: "Button that copies the URL of this ledger entry's page",
  },
  "journal.document": {
    message: "Documento",
    description: "Document entry type filter",
  },
  "journal.downloadFilteredEntries": {
    message:
      "Baixa transações de origem e asserções de saldo limitadas pela data, conta e expressão de busca selecionadas. Filtros de tipo de lançamento e status de transação não se aplicam.",
    description: "Honest scope for the plaintext journal export dialog",
  },
  "journal.openEntryPage": {
    message: "Abrir a página do lançamento",
    description: "Link to the standalone page for this ledger entry",
  },
  "journal.entryContext": {
    message: "Contexto do lançamento",
    description: "Dialog title for entry context",
  },
  "journal.entryNotFound": {
    message: "Lançamento não encontrado em {ledgerName}",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "O lançamento pode ter sido editado ou excluído. Ao editar um lançamento, o link dele muda.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.entryContextDescription": {
    message: "Origem e localização no arquivo de {entry}.",
    description:
      "Screen-reader description of the entry context dialog; {entry} is the entry's date, payee and narration",
  },
  "journal.entryCreatedSuccess": {
    message: "Lançamento criado com sucesso",
    description: "Success message after creating entry",
  },
  "journal.entryHiddenByFilters": {
    message: "Estes filtros ocultam a nova entrada. {filters}",
    description:
      "Success toast description naming the time or account filters hiding the new entry",
  },
  "journal.clearEntryFilters": {
    message: "Limpar estes filtros",
    description:
      "Success toast action to clear the filters hiding the new entry",
  },
  "journal.entryLocation": {
    message: "Localização:",
    description: "Label for entry location in file",
  },
  "journal.entryLocationUnavailable": {
    message: "Localização da origem indisponível",
    description:
      "Mostrado quando o contexto da entrada não tem ficheiro/linha navegáveis",
  },
  "journal.entrySource": {
    message: "Texto-fonte do lançamento",
    description: "Accessible name of the journal entry's source editor",
  },
  "journal.openEntrySource": {
    message: "Abrir fonte em {location}",
    description: "Accessible name for the entry source location control",
  },
  "journal.errorLoadingJournalEntries": {
    message: "Erro ao carregar lançamentos do diário",
    description: "Error message prefix for journal loading failures",
  },
  "journal.export": {
    message: "Exportar",
    description: "Button label to export",
  },
  "journal.exportJournal": {
    message: "Exportar diário",
    description: "Dialog title for exporting journal",
  },
  "journal.exporting": {
    message: "Exportando...",
    description: "Button state while exporting",
  },
  "journal.failedToCreateBalance": {
    message: "Falha ao criar lançamento de saldo",
    description: "Error message when balance entry creation fails",
  },
  "journal.failedToCreateNote": {
    message: "Falha ao criar lançamento de nota",
    description: "Error message when note entry creation fails",
  },
  "journal.failedToCreateTransaction": {
    message: "Falha ao criar transação",
    description: "Error message when transaction creation fails",
  },
  "journal.failedToExportJournal": {
    message: "Falha ao exportar diário",
    description: "Error message when journal export fails",
  },
  "journal.flag": {
    message: "Indicador",
    description: "Accessible name for the journal flag column",
  },
  "journal.notBooked": {
    message: "Não lançada, não conta",
    description:
      "Badge on a journal transaction the ledger could not book (for example a sale with no matching lot): it is listed so it can be fixed, but no balance counts it",
  },
  "journal.accountJournalTable": {
    message: "Diário da conta",
    description: "Accessible name for the account journal table",
  },
  "journal.journalTable": {
    message: "Diário",
    description: "Accessible name for the ledger journal table",
  },
  "journal.journal": {
    message: "Diário",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.journalExportedSuccess": {
    message: "Diário exportado com sucesso",
    description: "Success message after exporting journal",
  },
  "journal.linked": {
    message: "V",
    description: "Label for linked document subtype filter",
  },
  "journal.linkedDocuments": {
    message: "Documentos vinculados",
    description: "Filter tooltip for linked documents",
  },
  "journal.loadingEntryContext": {
    message: "Carregando contexto do lançamento...",
    description: "Loading message while fetching entry context",
  },
  "journal.metadata": {
    message: "Metadados",
    description: "Label for metadata toggle filter",
  },
  "journal.narrationPlaceholder": {
    message: "Descrição",
    description: "Placeholder for narration field",
  },
  "journal.narrationTagsAndLinksHint": {
    message:
      "Adicione etiquetas ({tagExample}) ou links ({linkExample}) no final.",
    description: "Hint for adding tags and links after transaction narration",
  },
  "journal.newEntry": {
    message: "Novo lançamento",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "Nenhuma moeda encontrada",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "Nenhum lançamento no diário encontrado para os filtros atuais.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noJournalEntriesOfSelectedTypes": {
    message: "Ainda não há lançamentos no diário dos tipos selecionados.",
    description: "Empty journal message without a scope filter",
  },
  "journal.noNarrationsFound": {
    message: "Nenhuma descrição encontrada",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "Nenhum beneficiário encontrado",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "Nota",
    description: "Note entry type",
  },
  "journal.noteContent": {
    message: "Conteúdo da nota",
    description: "Placeholder for note content field",
  },
  "journal.noteContentRequired": {
    message: "Conteúdo da nota é obrigatório",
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
    message: "Outras transações",
    description: "Filter tooltip for other transactions",
  },
  "journal.pad": {
    message: "Ajuste",
    description: "Pad entry type filter",
  },
  "journal.payeePlaceholder": {
    message: "Beneficiário",
    description: "Placeholder for payee field",
  },
  "journal.pending": {
    message: "!",
    description: "Label for pending transaction subtype filter",
  },
  "journal.pendingTransactions": {
    message: "Transações pendentes",
    description: "Filter tooltip for pending transactions",
  },
  "journal.postings": {
    message: "Lançamentos",
    description: "Label for postings toggle filter",
  },
  "journal.postingCost": {
    message: "Custo",
    description:
      "Label for the unit lot cost in expanded journal posting details",
  },
  "journal.price": {
    message: "Preço",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "Selecione a conta...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "Selecione a moeda...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "Selecione a descrição...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "Selecione o beneficiário...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.toggleMetadata": {
    message: "Alternar metadados",
    description: "Filter tooltip to show/hide metadata",
  },
  "journal.togglePostings": {
    message: "Alternar lançamentos",
    description: "Filter tooltip to show/hide postings",
  },
  "journal.transaction": {
    message: "Transação",
    description: "Singular form of transaction",
  },
  "journal.unitsHeader": {
    message: "Unidades",
    description: "Table header for units column",
  },
  "journal.unknownDirectiveType": {
    message: "Tipo de diretiva desconhecido",
    description: "Message shown for unrecognized beancount directive types",
  },
  "journal.sourceModified": {
    message: "A fonte foi modificada",
    description: "Notice that entry source has unsaved changes",
  },
  "journal.sourceCarriageReturn": {
    message:
      "Este lançamento tem um retorno de carro dentro de uma linha. O editor o mostra como uma quebra de linha e, ao salvar, o substitui por uma quebra de linha.",
    description:
      "Warning under the entry source editor when a line of the entry holds a lone carriage return character, for example in an imported narration",
  },
  "journal.entrySavedSuccess": {
    message: "Entrada salva com sucesso",
    description: "Toast shown after saving an entry",
  },
  "journal.entryDeleteTitle": {
    message: "Excluir lançamento",
    description: "Dialog title for the entry deletion confirmation",
  },
  "journal.entryDeleteDescription": {
    message:
      "Excluir o lançamento em {location}? Ele será removido do livro-razão e não pode ser desfeito no aplicativo.",
    description:
      "Confirmation message for deleting a journal entry. {location} is replaced with the entry's source location.",
  },
  "journal.entryDeleteConfirm": {
    message: "Excluir lançamento",
    description: "Confirm button label in the entry deletion confirmation",
  },
  "journal.entryDeleteCancel": {
    message: "Cancelar",
    description: "Cancel button label in the entry deletion confirmation",
  },
  "journal.entryDeletedSuccess": {
    message: "Entrada excluída com sucesso",
    description: "Toast shown after deleting an entry",
  },
  "journal.noEntryContext": {
    message: "Nenhum dado de contexto de entrada disponível",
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
    message: "Pendente",
    description: "Pending transaction status",
  },
  "journal.addPosting": {
    message: "Adicionar lançamento",
    description: "Accessible name for adding a transaction posting row",
  },
  "journal.removePosting": {
    message: "Remover lançamento {number}",
    description:
      "Accessible name for removing a numbered transaction posting row",
  },
  "journal.payee": {
    message: "Beneficiário",
    description: "Label for the payee field",
  },
  "journal.accountLabel": {
    message: "Conta",
    description: "Label for the account field of a directive form",
  },
  "journal.amountLabel": {
    message: "Valor",
    description: "Label for the amount field of a directive form",
  },
  "journal.currencyLabel": {
    message: "Moeda",
    description: "Label for the currency field of a directive form",
  },
  "journal.postingAccount": {
    message: "Conta do lançamento {number}",
    description:
      "Accessible label for a numbered transaction posting's account field",
  },
  "journal.postingAmount": {
    message: "Valor do lançamento {number}",
    description:
      "Accessible label for a numbered transaction posting's amount field",
  },
  "journal.postingCurrency": {
    message: "Moeda do lançamento {number}",
    description:
      "Accessible label for a numbered transaction posting's currency field",
  },
  "journal.postingsUnbalanced": {
    message:
      "Os lançamentos não fecham: sobram {residual}. Ajuste um valor ou deixe um em branco para fechar automaticamente.",
    description:
      "Shown when a new transaction's postings leave a residual; {residual} is the amount and currency, e.g. 1 USD",
  },
  "journal.accountNotOpen": {
    message: "{account} não está aberta neste livro.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "Abrir também {account} em {date}",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} foi encerrada em {date}, antes deste lançamento.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} abre em {date}, depois deste lançamento.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "{account} está aberta só para {currencies}, por isso o livro vai recusar {currency}.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "journal.discardEntryEditTitle": {
    message: "Descartar a edição?",
    description:
      "Title of the confirmation shown when leaving Entry Context with unsaved source edits",
  },
  "journal.discardEntryEditDescription": {
    message: "As alterações na origem deste lançamento não foram salvas.",
    description: "Body of the Entry Context discard confirmation",
  },
  "journal.keepEditing": {
    message: "Continuar editando",
    description:
      "Button that returns to the Entry Context editor with the edit intact",
  },
  "journal.discardEntryEdit": {
    message: "Descartar",
    description: "Button that discards the Entry Context edit and leaves",
  },
  "journal.entryChangedElsewhere": {
    message:
      "Este lançamento foi alterado ou removido desde que você o abriu, então sua edição não foi salva. Copie sua edição e recarregue para ver a versão mais recente.",
    description:
      "Entry Context save refused because the entry changed elsewhere since it was opened",
  },
  "journal.entryChangedElsewhereNotDeleted": {
    message:
      "Este lançamento foi alterado ou removido desde que você o abriu, então não foi excluído. Recarregue para ver a versão mais recente.",
    description:
      "Entry Context delete refused because the entry changed or was removed elsewhere since it was opened",
  },
  "journal.entryRefusal.oneAtATime": {
    message:
      "Este editor altera um lançamento por vez. Remova o lançamento extra ou edite o arquivo.",
    description:
      "Entry Context save refused because the edited source holds more than one entry",
  },
  "journal.entryRefusal.useDelete": {
    message: "Para remover este lançamento, use “{delete}”.",
    description:
      "Entry Context save refused because the edited source is empty or holds no entry; {delete} is the Delete button's label",
  },
  "journal.entryRefusal.dateIndented": {
    message:
      "A linha da data deve começar no início da linha, sem espaço antes da data.",
    description:
      "Entry Context save refused because the entry's date line starts with a space",
  },
  "journal.entryRefusal.indentPostings": {
    message: "Recue cada lançamento sob a linha da data.",
    description:
      "Entry Context save refused because a posting line is not indented under the date line",
  },
  "journal.entryRefusal.dashedDate": {
    message:
      "Escreva a data como {date}. É a mesma data, no formato que este editor salva.",
    description:
      "Entry Context save refused because the entry's date is written another way Beancount reads, such as 2026/08/25 or 2026-8-25; {date} is the same date as YYYY-MM-DD",
  },
  "journal.entryRefusal.notAnEntry": {
    message:
      "Linhas “{keyword}” configuram o livro e ficam no arquivo, não em um lançamento.",
    description:
      "Entry Context save refused because the source holds a ledger configuration line; {keyword} is option, plugin or include",
  },
  "journal.entryRefusal.controlCharacter": {
    message:
      "Esta edição adiciona um caractere de controle invisível ({code}). Remova-o e salve novamente.",
    description:
      "Entry Context save refused because the edit adds a control character; {code} is its U+XXXX code point",
  },
  "journal.copyMyEdit": {
    message: "Copiar minha edição",
    description: "Copies the unsaved Entry Context edit to the clipboard",
  },
  "journal.reloadEntries": {
    message: "Recarregar",
    description:
      "Closes Entry Context and refreshes the journal to show the latest entries",
  },
  "journal.autoAmount": {
    message: "automático",
    description: "Label for an automatically balanced amount",
  },
  "journal.generatedEntryTitle": {
    message: "Lançamento gerado",
    description:
      "Heading for the read-only panel shown for a generated (padding) entry",
  },
  "journal.generatedConversionExplanation": {
    message:
      "Esta conversão foi gerada para zerar o saldo de custo residual de um diário limitado no tempo, portanto não tem linha de origem para ver, editar ou excluir.",
    description:
      "Explains that a generated conversion entry has no editable source directive",
  },
  "journal.generatedEntryExplanation": {
    message:
      "O Beancount inseriu este ajuste para uma verificação de saldo, por isso não pode ser editado nem excluído aqui.",
    description: "Explains why a generated padding entry is read-only",
  },
  "journal.generatedOpeningExplanation": {
    message:
      "Este saldo inicial foi gerado ao limitar o diário da conta a um intervalo de tempo, portanto não tem linha de origem para ver, editar ou excluir.",
    description:
      "Explains that a generated opening-balance entry has no editable source directive",
  },
  "journal.narration": {
    message: "Descrição",
    description: "Label for narration field",
  },

  "journal.backToJournal": {
    message: "Voltar ao diário",
    description: "Link from the entry page back to the ledger journal",
  },
  "journal.entryPageTitle": {
    message: "Lançamento",
    description: "Entry page heading for a shared ledger entry URL",
  },
  "journal.entryPageDescription": {
    message: "Contexto de origem de um lançamento em {ledgerName}.",
    description:
      "Entry page description; {ledgerName} is the ledger display name",
  },
  "journal.managedPriceEntryExplanation": {
    message:
      "Este preço vem da fonte gerenciada {source}. Ele é atualizado automaticamente e não pode ser editado nem excluído aqui; adicione sua própria entrada de preço para esta data para substituí-lo.",
    description:
      "Shown on a price entry that comes from a managed price include. {source} is the feed URL.",
  },
  "journal.pluginCopyExplanation": {
    message:
      "Um plugin gerou este lançamento a partir de outro, por isso não pode ser editado nem excluído aqui. Altere o lançamento de origem.",
    description:
      "Shown on an entry a plugin generated as a copy of another one.",
  },
  "journal.openSourceEntry": {
    message: "Abrir o lançamento de origem",
    description: "Link from a plugin copy to the entry it was made from.",
  },
  "journal.openPad": {
    message: "Abrir a diretiva pad",
    description: "Link from a generated padding entry to its pad directive",
  },
  "journal.discoveredDocumentExplanation": {
    message:
      "Este documento vem da pasta de documentos do livro-razão. Ele não tem nenhuma linha nos arquivos do livro-razão, então não pode ser editado nem excluído aqui; renomear, mover ou excluir o arquivo o altera.",
    description:
      'Shown in Entry Context on a document that Beancount\'s option "documents" found in a folder, instead of the source editor.',
  },
  "journal.discoveredDocumentFile": {
    message: "Arquivo",
    description:
      "Label for the repository path of a document found in the ledger's documents folder.",
  },
  "journal.openDocumentInFiles": {
    message: "Abrir {file} em Arquivos",
    description:
      "Accessible name of the link that opens a discovered document's file in the Files page. {file} is the file's repository path.",
  },
};

export default ptJournal;
