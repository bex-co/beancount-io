import koAccount from "../account/locales/ko";
import koBalanceSheet from "../balance-sheet/locales/ko";
import koCashFlow from "../cash-flow/locales/ko";
import koIncomeStatement from "../income-statement/locales/ko";
import koTrialBalance from "../trial-balance/locales/ko";
import koOverview from "../overview/locales/ko";
import koExport from "../export/locales/ko";

const koReportsShared = {
  "page.reports.assetsListTitle": {
    message: "자산 목록",
    description: "Title for the assets list",
  },
  "page.reports.assetsListDescription": {
    message: "{ledgerName}의 자산 내역을 계정과 상품별로 자세히 표시합니다.",
    description:
      "Description for the assets list. {ledgerName} is the ledger name.",
  },
  "page.reports.liabilitiesListTitle": {
    message: "부채 목록",
    description: "Title for the liabilities list",
  },
  "page.reports.liabilitiesListDescription": {
    message: "{ledgerName}의 부채 내역을 계정과 상품별로 자세히 표시합니다.",
    description:
      "Description for the liabilities list. {ledgerName} is the ledger name.",
  },
  "page.reports.equityListTitle": {
    message: "자본 목록",
    description: "Title for the equity list",
  },
  "page.reports.equityListDescription": {
    message: "{ledgerName}의 자본 내역을 계정과 상품별로 자세히 표시합니다.",
    description:
      "Description for the equity list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeListTitle": {
    message: "수입 목록",
    description: "Title for the income list",
  },
  "page.reports.incomeListDescription": {
    message: "{ledgerName}의 수입 내역을 계정과 상품별로 자세히 표시합니다.",
    description:
      "Description for the income list. {ledgerName} is the ledger name.",
  },
  "page.reports.expensesListTitle": {
    message: "지출 목록",
    description: "Title for the expenses list",
  },
  "page.reports.expensesListDescription": {
    message: "{ledgerName}의 지출 내역을 계정과 상품별로 자세히 표시합니다.",
    description:
      "Description for the expenses list. {ledgerName} is the ledger name.",
  },
  "page.reports.operatingListTitle": {
    message: "영업 활동 목록",
    description: "Title for the operating activities list",
  },
  "page.reports.operatingListDescription": {
    message:
      "{ledgerName}의 영업 활동 내역을 계정과 상품별로 자세히 표시합니다.",
    description:
      "Description for the operating activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.investingListTitle": {
    message: "투자 활동 목록",
    description: "Title for the investing activities list",
  },
  "page.reports.investingListDescription": {
    message:
      "{ledgerName}의 투자 활동 내역을 계정과 상품별로 자세히 표시합니다.",
    description:
      "Description for the investing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.financingListTitle": {
    message: "재무 활동 목록",
    description: "Title for the financing activities list",
  },
  "page.reports.financingListDescription": {
    message:
      "{ledgerName}의 재무 활동 내역을 계정과 상품별로 자세히 표시합니다.",
    description:
      "Description for the financing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeVsExpenses": {
    message: "수입 대 지출",
    description: "Title for income vs expenses chart",
  },
};

const koReports = {
  "page.reports.unrootedAccounts": {
    message:
      "이 재무제표에는 기본 원장의 최상위 계정 분류에 속하지 않는 계정({accounts})이 포함되지 않습니다.",
    description:
      "Notice naming accounts omitted from a balance sheet or income statement because their root is outside the main ledger's configured account types",
  },
  "page.reports.chartUnits": {
    message: "차트에 표시할 단위",
    description:
      "Accessible label for the group of buttons that show or hide units in a chart",
  },
  ...koReportsShared,
  ...koAccount,
  ...koBalanceSheet,
  ...koCashFlow,
  ...koIncomeStatement,
  ...koTrialBalance,
  ...koOverview,
  ...koExport,
  "page.overview.starButton.starSuccess": {
    message: "장부를 즐겨찾기에 추가했습니다.",
    description: "Toast shown after starring a ledger",
  },
  "page.overview.starButton.starFailed": {
    message: "장부를 즐겨찾기에 추가하지 못했습니다.",
    description: "Toast shown when starring a ledger fails",
  },
  "page.overview.starButton.unstarSuccess": {
    message: "장부를 즐겨찾기에서 제거했습니다.",
    description: "Toast shown after unstarring a ledger",
  },
  "page.overview.starButton.unstarFailed": {
    message: "장부를 즐겨찾기에서 제거하지 못했습니다.",
    description: "Toast shown when unstarring a ledger fails",
  },
};

export default koReports;
