export interface TranslationEntry {
  message: string;
  description: string;
}

const ukAccounts: Record<string, TranslationEntry> = {
  "page.accounts.closeDirectiveSource": {
    message: "Вихідний текст директиви закриття рахунку",
    description:
      "Accessible name of the read-only source preview for the close directive",
  },
  "page.accounts.openDirectiveSource": {
    message: "Вихідний текст директиви відкриття рахунку",
    description:
      "Accessible name of the read-only source preview for the open directive",
  },
  "page.accounts.actionsForAccount": {
    message: "Дії для {account}",
    description:
      "Accessible name for account row actions; {account} is the full account name",
  },
  "page.accounts.timeFilterNotApplied": {
    message:
      "Тут показано поточні залишки. Фільтр за часом до цієї сторінки не застосовується.",
    description:
      "Note on the Accounts directory when a Time filter is in the URL; its balances are always current",
  },
  "page.accounts.accountName": {
    message: "Назва рахунку",
    description: "Form label for account name input",
  },
  "page.accounts.accountSubAccountPlaceholder": {
    message: "Account:SubAccount",
    description:
      "Placeholder text for account name input showing the expected format",
  },
  "page.accounts.balance": {
    message: "Баланс",
    description: "Table column header for account balance",
  },
  "page.accounts.balanceNotComputed": {
    message: "Не обчислено",
    description:
      "Balance cell for an account whose balance the server does not compute (income, expense, and equity accounts); distinct from a zero balance",
  },
  "page.accounts.close": {
    message: "Закрити",
    description: "Button text to close an account",
  },
  "page.accounts.closeAccount": {
    message: "Закрити рахунок",
    description: "Dialog title and button text for closing an account",
  },
  "page.accounts.closeAccountDescription": {
    message: "Це додасть директиву закриття для {account} на {date}.",
    description:
      "Description shown in close account dialog. {account} is the account name, {date} is the close date.",
  },
  "page.accounts.closeAccountDescriptionUndated": {
    message: "Це додасть директиву закриття для {account}.",
    description:
      "Description shown in the close account dialog while its close date field holds no readable date. {account} is the account name.",
  },
  "page.accounts.closeDate": {
    message: "Дата закриття",
    description:
      "Form label for the date the account closes on, in the close account dialog",
  },
  "page.accounts.closeDateRequired": {
    message: "Введіть дату закриття рахунку.",
    description:
      "Validation message under the close account dialog's date field when it is empty or holds no readable date",
  },
  "page.accounts.closeDateBeforeOpen": {
    message:
      "Рахунок {account} відкривається {date}, тож закрити його можна цього дня або пізніше.",
    description:
      "Validation message when the chosen close date is before the account's open date. {account} is the account name, {date} its open date.",
  },
  "page.accounts.deleteAccount": {
    message: "Видалити рахунок",
    description: "Dialog title for deleting an account",
  },
  "page.accounts.deleteAccountDescriptionOpenOnly": {
    message: "Це назавжди видалить директиву відкриття для {account}.",
    description:
      "Description in delete account dialog when account is not closed. {account} is replaced with the account name.",
  },
  "page.accounts.deleteAccountDescriptionWithClose": {
    message:
      "Це назавжди видалить директиви відкриття та закриття для {account}.",
    description:
      "Description in delete account dialog when account is closed. {account} is replaced with the account name.",
  },
  "page.accounts.entries": {
    message: "Проводки",
    description: "Table column header for posting count",
  },
  "page.accounts.loadingEntryContent": {
    message: "Завантаження вмісту запису...",
    description: "Loading message when fetching entry content in delete dialog",
  },
  "page.accounts.noAccountsMatchFilters": {
    message: "Жоден рахунок не відповідає вашим поточним фільтрам.",
    description:
      "Empty state description when no accounts match the current search/filter",
  },
  "page.accounts.noAccountsYet": {
    message: "Поки немає рахунків",
    description:
      "Accounts page empty state title before any accounts have been opened",
  },
  "page.accounts.open": {
    message: "Відкрито",
    description:
      "Badge text showing an account is open; also used as directive label",
  },
  "page.accounts.openAccount": {
    message: "Відкрити рахунок",
    description: "Dialog title and button text for opening a new account",
  },
  "page.accounts.openDate": {
    message: "Дата відкриття",
    description: "Table column header and form label for account open date",
  },
  "page.accounts.accountClosedToast": {
    message: "Рахунок {account} закрито",
    description:
      "Toast shown after an account was closed; {account} is the account name",
  },
  "page.accounts.accountCloseScheduledToast": {
    message: "Рахунок {account} буде закрито {date}",
    description:
      "Toast after scheduling a close; {account} is the account name and {date} is the future close date",
  },
  "page.accounts.closeAlreadyScheduled": {
    message:
      "Рахунок закриється {date}. Щоб змінити дату, відредагуйте директиву закриття.",
    description:
      "Reason the Close Account action is unavailable; {date} is the existing future close date",
  },
  "page.accounts.openCloseDirective": {
    message: "Відкрити директиву закриття",
    description: "Account menu link to the source of its scheduled close",
  },
  "page.accounts.accountDeletedToast": {
    message: "Обліковий запис {account} видалено",
    description: "Toast shown after deleting an account",
  },
  "page.accounts.accountCount_one": {
    message: "{shown} рахунок",
    description:
      "Account count under the Accounts page title, after the ledger name; {shown} is the formatted number",
  },
  "page.accounts.accountCount_few": {
    message: "{shown} рахунки",
    description:
      "Account count under the Accounts page title, after the ledger name; {shown} is the formatted number",
  },
  "page.accounts.accountCount_many": {
    message: "{shown} рахунків",
    description:
      "Account count under the Accounts page title, after the ledger name; {shown} is the formatted number",
  },
  "page.accounts.accountCount_other": {
    message: "{shown} рахунку",
    description:
      "Account count under the Accounts page title, after the ledger name; {shown} is the formatted number",
  },
  "page.accounts.typeHeading_one": {
    message: "{type}, {shown} рахунок",
    description:
      "Accessible name of an account type's heading in the Accounts list, read by screen readers instead of the visible name and count; {type} is the type (Assets, Liabilities, ...) and {shown} is the formatted number of accounts",
  },
  "page.accounts.typeHeading_few": {
    message: "{type}, {shown} рахунки",
    description:
      "Accessible name of an account type's heading in the Accounts list, read by screen readers instead of the visible name and count; {type} is the type (Assets, Liabilities, ...) and {shown} is the formatted number of accounts",
  },
  "page.accounts.typeHeading_many": {
    message: "{type}, {shown} рахунків",
    description:
      "Accessible name of an account type's heading in the Accounts list, read by screen readers instead of the visible name and count; {type} is the type (Assets, Liabilities, ...) and {shown} is the formatted number of accounts",
  },
  "page.accounts.typeHeading_other": {
    message: "{type}, {shown} рахунку",
    description:
      "Accessible name of an account type's heading in the Accounts list, read by screen readers instead of the visible name and count; {type} is the type (Assets, Liabilities, ...) and {shown} is the formatted number of accounts",
  },
  "page.accounts.openRegister": {
    message: "Відкрити картку рахунку",
    description:
      "Menu item on an Accounts row that opens that account's register (its running list of postings)",
  },
  "page.accounts.closeNeedsZeroBalance": {
    message: "Закрити можна лише рахунок із нульовим залишком.",
    description:
      "Why Close is unavailable for an account, shown under the greyed Close item in its row menu",
  },
  "page.accounts.closeInLedgerFile": {
    message:
      "Тут можна закрити лише рахунки активів і зобов’язань. Щоб закрити цей рахунок, додайте директиву {directive} до файлу облікової книги.",
    description:
      "Why the Close action is unavailable for an account with no computed balance. {directive} is the literal Beancount close keyword.",
  },
  "page.accounts.deleteNeedsNoReferences": {
    message:
      "Рахунок можна видалити, лише якщо на нього не посилається жоден інший запис.",
    description:
      "Why Delete is unavailable for an account, shown under the greyed Delete item in its row menu",
  },
  "page.accounts.balancesNotComputed": {
    message: "Залишки не обчислюються",
    description:
      "Note in an account type's heading on the Accounts page when no balance is computed for that type (Equity)",
  },
  "page.accounts.periodTotals": {
    message: "Підсумки за період:",
    description:
      "In the Income and Expenses headings on the Accounts page, before a link to the Income Statement, which has their totals by period",
  },
  "page.accounts.otherType": {
    message: "Інші",
    description:
      "Heading on the Accounts page for accounts outside the five account types",
  },
  "page.accounts.totalsOn": {
    message: "Підсумки:",
    description:
      "In the Equity heading on the Accounts page, before a link to the Balance Sheet, which has Equity's totals",
  },
  "page.accounts.readFailedLedgerUnchanged": {
    message:
      "У вашій книзі нічого не змінилося. Спробуйте ще раз або поверніться за хвилину.",
    description:
      "Message when the Accounts list could not be read, above Try Again: nothing was changed",
  },
  "page.accounts.withSubAccounts": {
    message: "із субрахунками",
    description:
      "Under a parent account's figure on the Accounts page: the total is what its sub-accounts hold, the parent itself holding nothing",
  },
  "page.accounts.liabilitiesOwed": {
    message: "Від’ємний залишок — це ваш борг",
    description:
      "Note in the Liabilities heading on the Accounts page: Beancount records money owed as a negative balance",
  },
  "page.accounts.noMatchFor": {
    message: "Немає рахунку, у назві якого є «{query}».",
    description:
      "Accounts page when a search finds nothing; {query} is what was typed",
  },
};

export default ukAccounts;
