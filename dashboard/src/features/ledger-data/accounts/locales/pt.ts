export interface TranslationEntry {
  message: string;
  description: string;
}

const ptAccounts: Record<string, TranslationEntry> = {
  "page.accounts.closeDirectiveSource": {
    message: "Código-fonte da diretiva de encerramento da conta",
    description:
      "Accessible name of the read-only source preview for the close directive",
  },
  "page.accounts.openDirectiveSource": {
    message: "Código-fonte da diretiva de abertura da conta",
    description:
      "Accessible name of the read-only source preview for the open directive",
  },
  "page.accounts.actionsForAccount": {
    message: "Ações para {account}",
    description:
      "Accessible name for account row actions; {account} is the full account name",
  },
  "page.accounts.account": {
    message: "Conta",
    description: "Table column header for account name",
  },
  "page.accounts.accountNeedsChild": {
    message: "Adicione um nome após {root}, como em {example}.",
    description:
      "Validation error for a bare account root. {root} is the configured root and {example} is a valid full account name.",
  },
  "page.accounts.accountMustStartWith": {
    message: "A conta deve começar com um dos: {prefixes}",
    description: "Validation error when account prefix is invalid",
  },
  "page.accounts.timeFilterNotApplied": {
    message:
      "Os saldos aqui são atuais. O filtro de tempo não se aplica a esta página.",
    description:
      "Note on the Accounts directory when a Time filter is in the URL; its balances are always current",
  },
  "page.accounts.accountAlreadyOpen": {
    message: "{account} já está aberta (desde {date}).",
    description:
      "Validation error when the account to open is already open; {account} is the name, {date} its open date",
  },
  "page.accounts.accountAlreadyClosed": {
    message:
      "{account} foi encerrada em {date}; o Beancount não permite reabri-la.",
    description:
      "Validation error when the account to open was opened and later closed; {account} is the name, {date} its close date",
  },
  "page.accounts.accountClosesLater": {
    message: "{account} já está aberta neste livro e será encerrada em {date}.",
    description:
      "Validation error for a duplicate account scheduled to close. {account} is the account name and {date} is its future close date.",
  },
  "page.accounts.accountName": {
    message: "Nome da conta",
    description: "Form label for account name input",
  },
  "page.accounts.accountNameRequired": {
    message: "O nome da conta é obrigatório",
    description: "Validation error when account name field is empty",
  },
  "page.accounts.accountNameInvalid": {
    message:
      "Use componentes de conta separados por dois-pontos, sem espaços ou partes vazias",
    description:
      "Validation error when the account name is not a complete Beancount account token",
  },
  "page.accounts.accountNameWhitespace": {
    message: "Os nomes de conta não podem conter espaços.",
    description: "Validation error when the account name contains whitespace",
  },
  "page.accounts.accountNameEmptyComponent": {
    message: "Remova a parte vazia: sem “::” nem “:” no início ou no fim.",
    description:
      "Validation error when the account name has an empty colon-separated part",
  },
  "page.accounts.accountNameComponentStart": {
    message:
      "Cada parte deve começar com uma letra maiúscula ou um dígito de 0 a 9 — “{component}” não começa (por exemplo Assets:Bank).",
    description:
      "Validation error when a part does not start with an uppercase letter or digit; {component} is that part",
  },
  "page.accounts.accountNameFirstComponentStart": {
    message:
      "A parte logo após {root} deve começar com uma letra maiúscula ou um dígito de 0 a 9 — “{component}” não começa. Uma parte mais abaixo pode começar com uma letra como 食, por exemplo Expenses:Food:食物.",
    description:
      "Validation error when the part right after the root starts with a caseless or titlecase letter, which stock Beancount refuses there; {root} is the root and {component} that part",
  },
  "page.accounts.accountNameRoot": {
    message:
      "“{component}” não pode iniciar um nome de conta: use uma letra maiúscula seguida de letras, dígitos ou hífenes, como em Assets.",
    description:
      "Validation error when the account's root is not a capital letter followed by letters, digits or hyphens; {component} is the root",
  },
  "page.accounts.accountNameInvalidCharacter": {
    message: "“{component}” só pode conter letras, dígitos e hífens.",
    description:
      "Validation error when a part contains a character other than letters, digits and hyphens; {component} is that part",
  },
  "page.accounts.accountSubAccountPlaceholder": {
    message: "Account:SubAccount",
    description:
      "Placeholder text for account name input showing the expected format",
  },
  "page.accounts.accounts": {
    message: "Contas",
    description: "Page title for the accounts list page",
  },
  "page.accounts.allTypes": {
    message: "Todos os tipos",
    description: "Filter option to show all event types",
  },
  "page.accounts.balance": {
    message: "Saldo",
    description: "Table column header for account balance",
  },
  "page.accounts.balanceNotComputed": {
    message: "Não calculado",
    description:
      "Balance cell for an account whose balance the server does not compute (income, expense, and equity accounts); distinct from a zero balance",
  },
  "page.accounts.close": {
    message: "Fechar",
    description: "Button text to close an account",
  },
  "page.accounts.closeAccount": {
    message: "Fechar conta",
    description: "Dialog title and button text for closing an account",
  },
  "page.accounts.closeAccountDescription": {
    message:
      "Isso adicionará uma diretiva de fechamento para {account} em {date}.",
    description:
      "Description shown in close account dialog. {account} is the account name, {date} is the close date.",
  },
  "page.accounts.closeAccountDescriptionUndated": {
    message: "Isso adicionará uma diretiva de fechamento para {account}.",
    description:
      "Description shown in the close account dialog while its close date field holds no readable date. {account} is the account name.",
  },
  "page.accounts.closeDate": {
    message: "Data de fechamento",
    description:
      "Form label for the date the account closes on, in the close account dialog",
  },
  "page.accounts.closeDateRequired": {
    message: "Informe a data de fechamento da conta.",
    description:
      "Validation message under the close account dialog's date field when it is empty or holds no readable date",
  },
  "page.accounts.closeDateBeforeOpen": {
    message:
      "{account} é aberta em {date}, então pode ser fechada nesse dia ou depois.",
    description:
      "Validation message when the chosen close date is before the account's open date. {account} is the account name, {date} its open date.",
  },
  "page.accounts.closed": {
    message: "Fechada",
    description: "Badge text showing an account is closed",
  },
  "page.accounts.closes": {
    message: "Encerra em",
    description: "Badge before an account's future close date",
  },
  "page.accounts.deleteAccount": {
    message: "Excluir conta",
    description: "Dialog title for deleting an account",
  },
  "page.accounts.deleteAccountDescriptionOpenOnly": {
    message:
      "Isso excluirá permanentemente a diretiva de abertura para {account}.",
    description:
      "Description in delete account dialog when account is not closed. {account} is replaced with the account name.",
  },
  "page.accounts.deleteAccountDescriptionWithClose": {
    message:
      "Isso excluirá permanentemente as diretivas de abertura e fechamento para {account}.",
    description:
      "Description in delete account dialog when account is closed. {account} is replaced with the account name.",
  },
  "page.accounts.entries": {
    message: "Lançamentos",
    description: "Table column header for posting count",
  },
  "page.accounts.loadingEntryContent": {
    message: "Carregando conteúdo da entrada...",
    description: "Loading message when fetching entry content in delete dialog",
  },
  "page.accounts.noAccountsFound": {
    message: "Nenhuma conta encontrada",
    description: "Empty state title when no accounts exist or match filters",
  },
  "page.accounts.noAccountsMatchFilters": {
    message: "Nenhuma conta corresponde aos seus filtros atuais.",
    description:
      "Empty state description when no accounts match the current search/filter",
  },
  "page.accounts.noAccountsYet": {
    message: "Ainda não há contas",
    description:
      "Accounts page empty state title before any accounts have been opened",
  },
  "page.accounts.open": {
    message: "Aberta",
    description:
      "Badge text showing an account is open; also used as directive label",
  },
  "page.accounts.openAccount": {
    message: "Abrir conta",
    description: "Dialog title and button text for opening a new account",
  },
  "page.accounts.openDate": {
    message: "Data de abertura",
    description: "Table column header and form label for account open date",
  },
  "page.accounts.searchAccounts": {
    message: "Pesquisar contas...",
    description: "Placeholder text for accounts search input",
  },
  "page.accounts.type": {
    message: "Tipo",
    description: "Table column header for type",
  },
  "page.accounts.accountClosedToast": {
    message: "Conta {account} fechada",
    description:
      "Toast shown after an account was closed; {account} is the account name",
  },
  "page.accounts.accountCloseScheduledToast": {
    message: "A conta {account} será encerrada em {date}",
    description:
      "Toast after scheduling a close; {account} is the account name and {date} is the future close date",
  },
  "page.accounts.closeAlreadyScheduled": {
    message:
      "Encerramento previsto para {date}. Edite a diretiva de encerramento para mudar a data.",
    description:
      "Reason the Close Account action is unavailable; {date} is the existing future close date",
  },
  "page.accounts.openCloseDirective": {
    message: "Abrir diretiva de encerramento",
    description: "Account menu link to the source of its scheduled close",
  },
  "page.accounts.accountDeletedToast": {
    message: "Conta {account} excluída",
    description: "Toast shown after deleting an account",
  },
  "page.accounts.accountCount_one": {
    message: "{shown} conta",
    description:
      "Account count under the Accounts page title, after the ledger name; {shown} is the formatted number",
  },
  "page.accounts.accountCount_many": {
    message: "{shown} de contas",
    description:
      "Account count under the Accounts page title, after the ledger name; {shown} is the formatted number",
  },
  "page.accounts.accountCount_other": {
    message: "{shown} contas",
    description:
      "Account count under the Accounts page title, after the ledger name; {shown} is the formatted number",
  },
  "page.accounts.typeHeading_one": {
    message: "{type}, {shown} conta",
    description:
      "Accessible name of an account type's heading in the Accounts list, read by screen readers instead of the visible name and count; {type} is the type (Assets, Liabilities, ...) and {shown} is the formatted number of accounts",
  },
  "page.accounts.typeHeading_many": {
    message: "{type}, {shown} de contas",
    description:
      "Accessible name of an account type's heading in the Accounts list, read by screen readers instead of the visible name and count; {type} is the type (Assets, Liabilities, ...) and {shown} is the formatted number of accounts",
  },
  "page.accounts.typeHeading_other": {
    message: "{type}, {shown} contas",
    description:
      "Accessible name of an account type's heading in the Accounts list, read by screen readers instead of the visible name and count; {type} is the type (Assets, Liabilities, ...) and {shown} is the formatted number of accounts",
  },
  "page.accounts.openRegister": {
    message: "Abrir o registro da conta",
    description:
      "Menu item on an Accounts row that opens that account's register (its running list of postings)",
  },
  "page.accounts.closeNeedsZeroBalance": {
    message: "Só é possível encerrar uma conta com saldo zero.",
    description:
      "Why Close is unavailable for an account, shown under the greyed Close item in its row menu",
  },
  "page.accounts.closeInLedgerFile": {
    message:
      "Aqui só é possível encerrar contas de ativo e de passivo. Para encerrar esta conta, adicione uma diretiva {directive} ao arquivo do livro-razão.",
    description:
      "Why the Close action is unavailable for an account with no computed balance. {directive} is the literal Beancount close keyword.",
  },
  "page.accounts.deleteNeedsNoReferences": {
    message:
      "Só pode eliminar uma conta se nenhum outro lançamento fizer referência a ela.",
    description:
      "Why Delete is unavailable for an account, shown under the greyed Delete item in its row menu",
  },
  "page.accounts.balancesNotComputed": {
    message: "Saldos não calculados",
    description:
      "Note in an account type's heading on the Accounts page when no balance is computed for that type (Equity)",
  },
  "page.accounts.periodTotals": {
    message: "Totais por período:",
    description:
      "In the Income and Expenses headings on the Accounts page, before a link to the Income Statement, which has their totals by period",
  },
  "page.accounts.otherType": {
    message: "Outras",
    description:
      "Heading on the Accounts page for accounts outside the five account types",
  },
  "page.accounts.totalsOn": {
    message: "Totais:",
    description:
      "In the Equity heading on the Accounts page, before a link to the Balance Sheet, which has Equity's totals",
  },
  "page.accounts.readFailedLedgerUnchanged": {
    message:
      "Nada mudou no seu livro. Tente de novo ou volte daqui a um minuto.",
    description:
      "Message when the Accounts list could not be read, above Try Again: nothing was changed",
  },
  "page.accounts.withSubAccounts": {
    message: "com subcontas",
    description:
      "Under a parent account's figure on the Accounts page: the total is what its sub-accounts hold, the parent itself holding nothing",
  },
  "page.accounts.liabilitiesOwed": {
    message: "Saldo negativo é o que você deve",
    description:
      "Note in the Liabilities heading on the Accounts page: Beancount records money owed as a negative balance",
  },
  "page.accounts.noMatchFor": {
    message: "Nenhum nome de conta contém “{query}”.",
    description:
      "Accounts page when a search finds nothing; {query} is what was typed",
  },
};

export default ptAccounts;
