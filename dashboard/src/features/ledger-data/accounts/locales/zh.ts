export interface TranslationEntry {
  message: string;
  description: string;
}

const zhAccounts: Record<string, TranslationEntry> = {
  "page.accounts.closeDirectiveSource": {
    message: "关闭账户指令的源代码",
    description:
      "Accessible name of the read-only source preview for the close directive",
  },
  "page.accounts.openDirectiveSource": {
    message: "开立账户指令的源代码",
    description:
      "Accessible name of the read-only source preview for the open directive",
  },
  "page.accounts.actionsForAccount": {
    message: "{account} 的操作",
    description:
      "Accessible name for account row actions; {account} is the full account name",
  },
  "page.accounts.account": {
    message: "账户",
    description: "Table column header for account name",
  },
  "page.accounts.accountNeedsChild": {
    message: "在 {root} 后添加名称，例如 {example}。",
    description:
      "Validation error for a bare account root. {root} is the configured root and {example} is a valid full account name.",
  },
  "page.accounts.accountMustStartWith": {
    message: "账户必须以以下之一开头：{prefixes}",
    description: "Validation error when account prefix is invalid",
  },
  "page.accounts.timeFilterNotApplied": {
    message: "此处显示的是当前余额。时间筛选不适用于此页面。",
    description:
      "Note on the Accounts directory when a Time filter is in the URL; its balances are always current",
  },
  "page.accounts.accountAlreadyOpen": {
    message: "{account} 已开立（自 {date} 起）。",
    description:
      "Validation error when the account to open is already open; {account} is the name, {date} its open date",
  },
  "page.accounts.accountAlreadyClosed": {
    message: "{account} 已于 {date} 关闭，Beancount 不允许重新开立。",
    description:
      "Validation error when the account to open was opened and later closed; {account} is the name, {date} its close date",
  },
  "page.accounts.accountClosesLater": {
    message: "{account} 已在此账本中开设，将于 {date} 关闭。",
    description:
      "Validation error for a duplicate account scheduled to close. {account} is the account name and {date} is its future close date.",
  },
  "page.accounts.accountName": {
    message: "账户名称",
    description: "Form label for account name input",
  },
  "page.accounts.accountNameRequired": {
    message: "账户名称为必填项",
    description: "Validation error when account name field is empty",
  },
  "page.accounts.accountNameInvalid": {
    message: "请使用冒号分隔的账户组件，不要包含空格或空段",
    description:
      "Validation error when the account name is not a complete Beancount account token",
  },
  "page.accounts.accountNameWhitespace": {
    message: "账户名称不能包含空格。",
    description: "Validation error when the account name contains whitespace",
  },
  "page.accounts.accountNameEmptyComponent": {
    message: "请删除空的部分：不能有“::”，开头或结尾也不能有“:”。",
    description:
      "Validation error when the account name has an empty colon-separated part",
  },
  "page.accounts.accountNameComponentStart": {
    message:
      "每一部分都必须以大写字母或数字 0–9 开头，“{component}”不符合（例如 Assets:Bank）。",
    description:
      "Validation error when a part does not start with an uppercase letter or digit; {component} is that part",
  },
  "page.accounts.accountNameFirstComponentStart": {
    message:
      "紧跟在 {root} 后面的那一部分必须以大写字母或数字 0–9 开头，“{component}”不符合。再下一级的部分可以用“食”这样的字开头，例如 Expenses:Food:食物。",
    description:
      "Validation error when the part right after the root starts with a caseless or titlecase letter, which stock Beancount refuses there; {root} is the root and {component} that part",
  },
  "page.accounts.accountNameRoot": {
    message:
      "“{component}”不能作为账户名称的开头：请使用大写字母，后面接字母、数字或连字符，例如 Assets。",
    description:
      "Validation error when the account's root is not a capital letter followed by letters, digits or hyphens; {component} is the root",
  },
  "page.accounts.accountNameInvalidCharacter": {
    message: "“{component}”只能包含字母、数字和连字符。",
    description:
      "Validation error when a part contains a character other than letters, digits and hyphens; {component} is that part",
  },
  "page.accounts.accountSubAccountPlaceholder": {
    message: "Account:SubAccount",
    description:
      "Placeholder text for account name input showing the expected format",
  },
  "page.accounts.accounts": {
    message: "账户",
    description: "Page title for the accounts list page",
  },
  "page.accounts.allTypes": {
    message: "所有类型",
    description: "Filter option to show all event types",
  },
  "page.accounts.balance": {
    message: "余额",
    description: "Table column header for account balance",
  },
  "page.accounts.balanceNotComputed": {
    message: "未计算",
    description:
      "Balance cell for an account whose balance the server does not compute (income, expense, and equity accounts); distinct from a zero balance",
  },
  "page.accounts.close": {
    message: "关闭",
    description: "Button text to close an account",
  },
  "page.accounts.closeAccount": {
    message: "关闭账户",
    description: "Dialog title and button text for closing an account",
  },
  "page.accounts.closeAccountDescription": {
    message: "这将为 {account} 在 {date} 添加关闭指令。",
    description:
      "Description shown in close account dialog. {account} is the account name, {date} is the close date.",
  },
  "page.accounts.closeAccountDescriptionUndated": {
    message: "这将为 {account} 添加关闭指令。",
    description:
      "Description shown in the close account dialog while its close date field holds no readable date. {account} is the account name.",
  },
  "page.accounts.closeDate": {
    message: "关闭日期",
    description:
      "Form label for the date the account closes on, in the close account dialog",
  },
  "page.accounts.closeDateRequired": {
    message: "请输入账户的关闭日期。",
    description:
      "Validation message under the close account dialog's date field when it is empty or holds no readable date",
  },
  "page.accounts.closeDateBeforeOpen": {
    message: "{account} 于 {date} 开立，只能在当天或之后关闭。",
    description:
      "Validation message when the chosen close date is before the account's open date. {account} is the account name, {date} its open date.",
  },
  "page.accounts.closed": {
    message: "已关闭",
    description: "Badge text showing an account is closed",
  },
  "page.accounts.closes": {
    message: "将关闭",
    description: "Badge before an account's future close date",
  },
  "page.accounts.deleteAccount": {
    message: "删除账户",
    description: "Dialog title for deleting an account",
  },
  "page.accounts.deleteAccountDescriptionOpenOnly": {
    message: "这将永久删除 {account} 的开启指令。",
    description:
      "Description in delete account dialog when account is not closed. {account} is replaced with the account name.",
  },
  "page.accounts.deleteAccountDescriptionWithClose": {
    message: "这将永久删除 {account} 的开启和关闭指令。",
    description:
      "Description in delete account dialog when account is closed. {account} is replaced with the account name.",
  },
  "page.accounts.entries": {
    message: "过账",
    description: "Table column header for posting count",
  },
  "page.accounts.loadingEntryContent": {
    message: "加载条目内容中...",
    description: "Loading message when fetching entry content in delete dialog",
  },
  "page.accounts.noAccountsFound": {
    message: "未找到账户",
    description: "Empty state title when no accounts exist or match filters",
  },
  "page.accounts.noAccountsMatchFilters": {
    message: "没有账户符合当前的筛选条件。",
    description:
      "Empty state description when no accounts match the current search/filter",
  },
  "page.accounts.noAccountsYet": {
    message: "尚无账户",
    description:
      "Accounts page empty state title before any accounts have been opened",
  },
  "page.accounts.open": {
    message: "开启",
    description:
      "Badge text showing an account is open; also used as directive label",
  },
  "page.accounts.openAccount": {
    message: "开启账户",
    description: "Dialog title and button text for opening a new account",
  },
  "page.accounts.openDate": {
    message: "开启日期",
    description: "Table column header and form label for account open date",
  },
  "page.accounts.searchAccounts": {
    message: "搜索账户...",
    description: "Placeholder text for accounts search input",
  },
  "page.accounts.type": {
    message: "类型",
    description: "Table column header for type",
  },
  "page.accounts.accountClosedToast": {
    message: "账户 {account} 已关闭",
    description:
      "Toast shown after an account was closed; {account} is the account name",
  },
  "page.accounts.accountCloseScheduledToast": {
    message: "账户 {account} 将于 {date} 关闭",
    description:
      "Toast after scheduling a close; {account} is the account name and {date} is the future close date",
  },
  "page.accounts.closeAlreadyScheduled": {
    message: "将于 {date} 关闭。你可以编辑关闭指令来更改日期。",
    description:
      "Reason the Close Account action is unavailable; {date} is the existing future close date",
  },
  "page.accounts.openCloseDirective": {
    message: "打开关闭指令",
    description: "Account menu link to the source of its scheduled close",
  },
  "page.accounts.accountDeletedToast": {
    message: "帐户 {account} 已删除",
    description: "Toast shown after deleting an account",
  },
  "page.accounts.accountCount_other": {
    message: "{shown} 个账户",
    description:
      "Account count under the Accounts page title, after the ledger name; {shown} is the formatted number",
  },
  "page.accounts.typeHeading_other": {
    message: "{type}，{shown} 个账户",
    description:
      "Accessible name of an account type's heading in the Accounts list, read by screen readers instead of the visible name and count; {type} is the type (Assets, Liabilities, ...) and {shown} is the formatted number of accounts",
  },
  "page.accounts.openRegister": {
    message: "打开账户明细",
    description:
      "Menu item on an Accounts row that opens that account's register (its running list of postings)",
  },
  "page.accounts.closeNeedsZeroBalance": {
    message: "只有余额为零的账户才能关闭。",
    description:
      "Why Close is unavailable for an account, shown under the greyed Close item in its row menu",
  },
  "page.accounts.closeInLedgerFile": {
    message:
      "此页面只能关闭资产和负债账户。要关闭此账户，请在账本文件中添加一条 {directive} 指令。",
    description:
      "Why the Close action is unavailable for an account with no computed balance. {directive} is the literal Beancount close keyword.",
  },
  "page.accounts.deleteNeedsNoReferences": {
    message: "只有未被其他记录引用的账户才能删除。",
    description:
      "Why Delete is unavailable for an account, shown under the greyed Delete item in its row menu",
  },
  "page.accounts.balancesNotComputed": {
    message: "不计算余额",
    description:
      "Note in an account type's heading on the Accounts page when no balance is computed for that type (Equity)",
  },
  "page.accounts.periodTotals": {
    message: "按期间汇总：",
    description:
      "In the Income and Expenses headings on the Accounts page, before a link to the Income Statement, which has their totals by period",
  },
  "page.accounts.otherType": {
    message: "其他",
    description:
      "Heading on the Accounts page for accounts outside the five account types",
  },
  "page.accounts.totalsOn": {
    message: "合计：",
    description:
      "In the Equity heading on the Accounts page, before a link to the Balance Sheet, which has Equity's totals",
  },
  "page.accounts.readFailedLedgerUnchanged": {
    message: "账本没有任何改动。请再试一次，或稍后再来。",
    description:
      "Message when the Accounts list could not be read, above Try Again: nothing was changed",
  },
  "page.accounts.withSubAccounts": {
    message: "含子账户",
    description:
      "Under a parent account's figure on the Accounts page: the total is what its sub-accounts hold, the parent itself holding nothing",
  },
  "page.accounts.liabilitiesOwed": {
    message: "负余额即你所欠的金额",
    description:
      "Note in the Liabilities heading on the Accounts page: Beancount records money owed as a negative balance",
  },
  "page.accounts.noMatchFor": {
    message: "没有账户名称包含“{query}”。",
    description:
      "Accounts page when a search finds nothing; {query} is what was typed",
  },
};

export default zhAccounts;
