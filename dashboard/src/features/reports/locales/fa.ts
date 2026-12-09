import faAccount from "../account/locales/fa";
import faBalanceSheet from "../balance-sheet/locales/fa";
import faCashFlow from "../cash-flow/locales/fa";
import faIncomeStatement from "../income-statement/locales/fa";
import faTrialBalance from "../trial-balance/locales/fa";
import faOverview from "../overview/locales/fa";
import faExport from "../export/locales/fa";

const faReportsShared = {
  "page.reports.assetsListTitle": {
    message: "فهرست دارایی‌ها",
    description: "Title for the assets list",
  },
  "page.reports.assetsListDescription": {
    message: "تفکیک دارایی‌ها در {ledgerName} بر اساس حساب و کالا",
    description:
      "Description for the assets list. {ledgerName} is the ledger name.",
  },
  "page.reports.liabilitiesListTitle": {
    message: "فهرست بدهی‌ها",
    description: "Title for the liabilities list",
  },
  "page.reports.liabilitiesListDescription": {
    message: "تفکیک بدهی‌ها در {ledgerName} بر اساس حساب و کالا",
    description:
      "Description for the liabilities list. {ledgerName} is the ledger name.",
  },
  "page.reports.equityListTitle": {
    message: "فهرست حقوق صاحبان سهام",
    description: "Title for the equity list",
  },
  "page.reports.equityListDescription": {
    message: "تفکیک حقوق صاحبان سهام در {ledgerName} بر اساس حساب و کالا",
    description:
      "Description for the equity list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeListTitle": {
    message: "فهرست درآمد",
    description: "Title for the income list",
  },
  "page.reports.incomeListDescription": {
    message: "تفکیک درآمد در {ledgerName} بر اساس حساب و کالا",
    description:
      "Description for the income list. {ledgerName} is the ledger name.",
  },
  "page.reports.expensesListTitle": {
    message: "فهرست هزینه‌ها",
    description: "Title for the expenses list",
  },
  "page.reports.expensesListDescription": {
    message: "تفکیک هزینه‌ها در {ledgerName} بر اساس حساب و کالا",
    description:
      "Description for the expenses list. {ledgerName} is the ledger name.",
  },
  "page.reports.operatingListTitle": {
    message: "فهرست فعالیت‌های عملیاتی",
    description: "Title for the operating activities list",
  },
  "page.reports.operatingListDescription": {
    message: "تفکیک فعالیت‌های عملیاتی در {ledgerName} بر اساس حساب و کالا",
    description:
      "Description for the operating activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.investingListTitle": {
    message: "فهرست فعالیت‌های سرمایه‌گذاری",
    description: "Title for the investing activities list",
  },
  "page.reports.investingListDescription": {
    message:
      "تفکیک فعالیت‌های سرمایه‌گذاری در {ledgerName} بر اساس حساب و کالا",
    description:
      "Description for the investing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.financingListTitle": {
    message: "فهرست فعالیت‌های تأمین مالی",
    description: "Title for the financing activities list",
  },
  "page.reports.financingListDescription": {
    message: "تفکیک فعالیت‌های تأمین مالی در {ledgerName} بر اساس حساب و کالا",
    description:
      "Description for the financing activities list. {ledgerName} is the ledger name.",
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
