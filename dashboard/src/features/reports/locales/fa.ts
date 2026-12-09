import faAccount from "../account/locales/fa";
import faBalanceSheet from "../balance-sheet/locales/fa";
import faCashFlow from "../cash-flow/locales/fa";
import faIncomeStatement from "../income-statement/locales/fa";
import faTrialBalance from "../trial-balance/locales/fa";
import faOverview from "../overview/locales/fa";
import faExport from "../export/locales/fa";

const faReportsShared = {
  "page.reports.hierarchyListDescription": {
    message: "تجزیه تفصیلی {ledgerName} {sectionName} بر اساس حساب و کالا",
    description: "Description for hierarchy list with dynamic section name",
  },
  "page.reports.hierarchyListTitle": {
    message: "فهرست {sectionName}",
    description: "Title for hierarchy list card with dynamic section name",
  },
  "page.reports.hierarchyVisualizationDescription": {
    message: "نمایش بصری ترکیب {ledgerName} {sectionName}",
    description:
      "Description for hierarchy visualization with dynamic section name",
  },
  "page.reports.incomeVsExpenses": {
    message: "درآمد در مقابل هزینه‌ها",
    description: "Title for income vs expenses chart",
  },
};

const faReports = {
  "page.reports.unrootedAccounts": {
    message:
      "این صورت مالی حساب‌های خارج از ریشه‌های دفتر کل اصلی را در بر نمی‌گیرد ({accounts}).",
    description:
      "Notice naming accounts omitted from a balance sheet or income statement because their root is outside the main ledger's configured account types",
  },
  "page.reports.chartUnits": {
    message: "واحدهای نمایش‌داده‌شده در نمودار",
    description:
      "Accessible label for the group of buttons that show or hide units in a chart",
  },
  ...faReportsShared,
  ...faAccount,
  ...faBalanceSheet,
  ...faCashFlow,
  ...faIncomeStatement,
  ...faTrialBalance,
  ...faOverview,
  ...faExport,
  "page.overview.starButton.starSuccess": {
    message: "لجر با موفقیت بازی کرد",
    description: "Toast shown after starring a ledger",
  },
  "page.overview.starButton.starFailed": {
    message: "ستاره گذاری دفتر کل ناموفق بود",
    description: "Toast shown when starring a ledger fails",
  },
  "page.overview.starButton.unstarSuccess": {
    message: "لجر با موفقیت لغو ستاره شد",
    description: "Toast shown after unstarring a ledger",
  },
  "page.overview.starButton.unstarFailed": {
    message: "حذف ستاره از دفتر کل ناموفق بود",
    description: "Toast shown when unstarring a ledger fails",
  },
};

export default faReports;
