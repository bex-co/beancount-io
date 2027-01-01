export interface TranslationEntry {
  message: string;
  description: string;
}

const koAccounts: Record<string, TranslationEntry> = {
  "page.accounts.closeDirectiveSource": {
    message: "계정 닫기 지시문의 소스",
    description:
      "Accessible name of the read-only source preview for the close directive",
  },
  "page.accounts.openDirectiveSource": {
    message: "계정 열기 지시문의 소스",
    description:
      "Accessible name of the read-only source preview for the open directive",
  },
  "page.accounts.actionsForAccount": {
    message: "{account} 작업",
    description:
      "Accessible name for account row actions; {account} is the full account name",
  },
  "page.accounts.timeFilterNotApplied": {
    message:
      "여기의 잔액은 현재 잔액입니다. 기간 필터는 이 페이지에 적용되지 않습니다.",
    description:
      "Note on the Accounts directory when a Time filter is in the URL; its balances are always current",
  },
  "page.accounts.accountName": {
    message: "계정명",
    description: "Form label for account name input",
  },
  "page.accounts.accountSubAccountPlaceholder": {
    message: "계정:하위계정",
    description:
      "Placeholder text for account name input showing the expected format",
  },
  "page.accounts.balance": {
    message: "잔액",
    description: "Table column header for account balance",
  },
  "page.accounts.balanceNotComputed": {
    message: "계산되지 않음",
    description:
      "Balance cell for an account whose balance the server does not compute (income, expense, and equity accounts); distinct from a zero balance",
  },
  "page.accounts.close": {
    message: "닫기",
    description: "Button text to close an account",
  },
  "page.accounts.closeAccount": {
    message: "계정 폐쇄",
    description: "Dialog title and button text for closing an account",
  },
  "page.accounts.closeAccountDescription": {
    message: "{date}에 {account}의 폐쇄 지시문을 추가합니다.",
    description:
      "Description shown in close account dialog. {account} is the account name, {date} is the close date.",
  },
  "page.accounts.closeAccountDescriptionUndated": {
    message: "{account}의 폐쇄 지시문을 추가합니다.",
    description:
      "Description shown in the close account dialog while its close date field holds no readable date. {account} is the account name.",
  },
  "page.accounts.closeDate": {
    message: "폐쇄일",
    description:
      "Form label for the date the account closes on, in the close account dialog",
  },
  "page.accounts.closeDateRequired": {
    message: "계정을 폐쇄할 날짜를 입력하세요.",
    description:
      "Validation message under the close account dialog's date field when it is empty or holds no readable date",
  },
  "page.accounts.closeDateBeforeOpen": {
    message:
      "{account} 계정은 {date}에 개설되므로 그날이나 그 이후에 폐쇄할 수 있습니다.",
    description:
      "Validation message when the chosen close date is before the account's open date. {account} is the account name, {date} its open date.",
  },
  "page.accounts.deleteAccount": {
    message: "계정 삭제",
    description: "Dialog title for deleting an account",
  },
  "page.accounts.deleteAccountDescriptionOpenOnly": {
    message: "{account}의 개설 지시문을 영구적으로 삭제합니다.",
    description:
      "Description in delete account dialog when account is not closed. {account} is replaced with the account name.",
  },
  "page.accounts.deleteAccountDescriptionWithClose": {
    message: "{account}의 개설 및 폐쇄 지시문을 영구적으로 삭제합니다.",
    description:
      "Description in delete account dialog when account is closed. {account} is replaced with the account name.",
  },
  "page.accounts.entries": {
    message: "게시",
    description: "Table column header for posting count",
  },
  "page.accounts.loadingEntryContent": {
    message: "항목 내용 불러오는 중...",
    description: "Loading message when fetching entry content in delete dialog",
  },
  "page.accounts.noAccountsMatchFilters": {
    message: "현재 필터에 맞는 계정이 없습니다.",
    description:
      "Empty state description when no accounts match the current search/filter",
  },
  "page.accounts.noAccountsYet": {
    message: "아직 계정이 없습니다",
    description:
      "Accounts page empty state title before any accounts have been opened",
  },
  "page.accounts.open": {
    message: "개설",
    description:
      "Badge text showing an account is open; also used as directive label",
  },
  "page.accounts.openAccount": {
    message: "계정 개설",
    description: "Dialog title and button text for opening a new account",
  },
  "page.accounts.openDate": {
    message: "개설일",
    description: "Table column header and form label for account open date",
  },
  "page.accounts.accountClosedToast": {
    message: "{account} 계정이 폐쇄되었습니다",
    description:
      "Toast shown after an account was closed; {account} is the account name",
  },
  "page.accounts.accountCloseScheduledToast": {
    message: "{account} 계정은 {date}에 폐쇄됩니다",
    description:
      "Toast after scheduling a close; {account} is the account name and {date} is the future close date",
  },
  "page.accounts.closeAlreadyScheduled": {
    message:
      "{date}에 폐쇄됩니다. 날짜를 바꾸려면 계정 폐쇄 지시문을 수정하세요.",
    description:
      "Reason the Close Account action is unavailable; {date} is the existing future close date",
  },
  "page.accounts.openCloseDirective": {
    message: "계정 폐쇄 지시문 열기",
    description: "Account menu link to the source of its scheduled close",
  },
  "page.accounts.accountDeletedToast": {
    message: "계정 {account} 삭제됨",
    description: "Toast shown after deleting an account",
  },
  "page.accounts.accountCount_other": {
    message: "계정 {shown}개",
    description:
      "Account count under the Accounts page title, after the ledger name; {shown} is the formatted number",
  },
  "page.accounts.typeHeading_other": {
    message: "{type}, 계정 {shown}개",
    description:
      "Accessible name of an account type's heading in the Accounts list, read by screen readers instead of the visible name and count; {type} is the type (Assets, Liabilities, ...) and {shown} is the formatted number of accounts",
  },
  "page.accounts.openRegister": {
    message: "계정 원장 열기",
    description:
      "Menu item on an Accounts row that opens that account's register (its running list of postings)",
  },
  "page.accounts.closeNeedsZeroBalance": {
    message: "잔액이 0인 계정만 닫을 수 있습니다.",
    description:
      "Why Close is unavailable for an account, shown under the greyed Close item in its row menu",
  },
  "page.accounts.closeInLedgerFile": {
    message:
      "이 화면에서는 자산 계정과 부채 계정만 닫을 수 있습니다. 이 계정을 닫으려면 원장 파일에 {directive} 지시문을 추가하세요.",
    description:
      "Why the Close action is unavailable for an account with no computed balance. {directive} is the literal Beancount close keyword.",
  },
  "page.accounts.deleteNeedsNoReferences": {
    message: "다른 기록에서 참조하지 않는 계정만 삭제할 수 있습니다.",
    description:
      "Why Delete is unavailable for an account, shown under the greyed Delete item in its row menu",
  },
  "page.accounts.balancesNotComputed": {
    message: "잔액은 계산되지 않음",
    description:
      "Note in an account type's heading on the Accounts page when no balance is computed for that type (Equity)",
  },
  "page.accounts.periodTotals": {
    message: "기간별 합계:",
    description:
      "In the Income and Expenses headings on the Accounts page, before a link to the Income Statement, which has their totals by period",
  },
  "page.accounts.otherType": {
    message: "기타",
    description:
      "Heading on the Accounts page for accounts outside the five account types",
  },
  "page.accounts.totalsOn": {
    message: "합계:",
    description:
      "In the Equity heading on the Accounts page, before a link to the Balance Sheet, which has Equity's totals",
  },
  "page.accounts.readFailedLedgerUnchanged": {
    message:
      "원장은 변경되지 않았습니다. 다시 시도하거나 잠시 후 다시 열어 주세요.",
    description:
      "Message when the Accounts list could not be read, above Try Again: nothing was changed",
  },
  "page.accounts.withSubAccounts": {
    message: "하위 계정 포함",
    description:
      "Under a parent account's figure on the Accounts page: the total is what its sub-accounts hold, the parent itself holding nothing",
  },
  "page.accounts.liabilitiesOwed": {
    message: "음수 잔액은 갚아야 할 금액입니다",
    description:
      "Note in the Liabilities heading on the Accounts page: Beancount records money owed as a negative balance",
  },
  "page.accounts.noMatchFor": {
    message: "'{query}'이(가) 포함된 계정 이름이 없습니다.",
    description:
      "Accounts page when a search finds nothing; {query} is what was typed",
  },
};

export default koAccounts;
