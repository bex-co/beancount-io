import koAccount from "../account/locales/ko";
import koBalanceSheet from "../balance-sheet/locales/ko";
import koCashFlow from "../cash-flow/locales/ko";
import koIncomeStatement from "../income-statement/locales/ko";
import koTrialBalance from "../trial-balance/locales/ko";
import koOverview from "../overview/locales/ko";
import koExport from "../export/locales/ko";

const koReportsShared = {
  "page.reports.hierarchyListDescription": {
    message: "{ledgerName}의 {sectionName} 계정 및 상품별 상세 분석",
    description: "Description for hierarchy list with dynamic section name",
  },
  "page.reports.hierarchyListTitle": {
    message: "{sectionName} 목록",
    description: "Title for hierarchy list card with dynamic section name",
  },
  "page.reports.hierarchyVisualizationDescription": {
    message: "{ledgerName}의 {sectionName} 구성의 시각적 표현",
    description:
      "Description for hierarchy visualization with dynamic section name",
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
