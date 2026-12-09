import nlAccount from "../account/locales/nl";
import nlBalanceSheet from "../balance-sheet/locales/nl";
import nlCashFlow from "../cash-flow/locales/nl";
import nlIncomeStatement from "../income-statement/locales/nl";
import nlTrialBalance from "../trial-balance/locales/nl";
import nlOverview from "../overview/locales/nl";
import nlExport from "../export/locales/nl";

const nlReportsShared = {
  "page.reports.assetsListTitle": {
    message: "Lijst van activa",
    description: "Title for the assets list",
  },
  "page.reports.assetsListDescription": {
    message:
      "Gedetailleerde uitsplitsing van activa in {ledgerName} per rekening en grondstof",
    description:
      "Description for the assets list. {ledgerName} is the ledger name.",
  },
  "page.reports.liabilitiesListTitle": {
    message: "Lijst van passiva",
    description: "Title for the liabilities list",
  },
  "page.reports.liabilitiesListDescription": {
    message:
      "Gedetailleerde uitsplitsing van passiva in {ledgerName} per rekening en grondstof",
    description:
      "Description for the liabilities list. {ledgerName} is the ledger name.",
  },
  "page.reports.equityListTitle": {
    message: "Lijst van eigen vermogen",
    description: "Title for the equity list",
  },
  "page.reports.equityListDescription": {
    message:
      "Gedetailleerde uitsplitsing van eigen vermogen in {ledgerName} per rekening en grondstof",
    description:
      "Description for the equity list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeListTitle": {
    message: "Lijst van inkomsten",
    description: "Title for the income list",
  },
  "page.reports.incomeListDescription": {
    message:
      "Gedetailleerde uitsplitsing van inkomsten in {ledgerName} per rekening en grondstof",
    description:
      "Description for the income list. {ledgerName} is the ledger name.",
  },
  "page.reports.expensesListTitle": {
    message: "Lijst van uitgaven",
    description: "Title for the expenses list",
  },
  "page.reports.expensesListDescription": {
    message:
      "Gedetailleerde uitsplitsing van uitgaven in {ledgerName} per rekening en grondstof",
    description:
      "Description for the expenses list. {ledgerName} is the ledger name.",
  },
  "page.reports.operatingListTitle": {
    message: "Lijst van operationele activiteiten",
    description: "Title for the operating activities list",
  },
  "page.reports.operatingListDescription": {
    message:
      "Gedetailleerde uitsplitsing van operationele activiteiten in {ledgerName} per rekening en grondstof",
    description:
      "Description for the operating activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.investingListTitle": {
    message: "Lijst van investeringsactiviteiten",
    description: "Title for the investing activities list",
  },
  "page.reports.investingListDescription": {
    message:
      "Gedetailleerde uitsplitsing van investeringsactiviteiten in {ledgerName} per rekening en grondstof",
    description:
      "Description for the investing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.financingListTitle": {
    message: "Lijst van financieringsactiviteiten",
    description: "Title for the financing activities list",
  },
  "page.reports.financingListDescription": {
    message:
      "Gedetailleerde uitsplitsing van financieringsactiviteiten in {ledgerName} per rekening en grondstof",
    description:
      "Description for the financing activities list. {ledgerName} is the ledger name.",
  },
  "page.reports.incomeVsExpenses": {
    message: "Inkomsten vs uitgaven",
    description: "Title for income vs expenses chart",
  },
};

const nlReports = {
  "page.reports.unrootedAccounts": {
    message:
      "Dit overzicht laat rekeningen weg die buiten de hoofdgroepen van het grootboek vallen ({accounts}).",
    description:
      "Notice naming accounts omitted from a balance sheet or income statement because their root is outside the main ledger's configured account types",
  },
  "page.reports.chartUnits": {
    message: "Eenheden in de grafiek",
    description:
      "Accessible label for the group of buttons that show or hide units in a chart",
  },
  ...nlReportsShared,
  ...nlAccount,
  ...nlBalanceSheet,
  ...nlCashFlow,
  ...nlIncomeStatement,
  ...nlTrialBalance,
  ...nlOverview,
  ...nlExport,
  "page.overview.starButton.starSuccess": {
    message: "Ledger heeft een succesvolle ster gekregen",
    description: "Toast shown after starring a ledger",
  },
  "page.overview.starButton.starFailed": {
    message: "Kan het grootboek geen sterren geven",
    description: "Toast shown when starring a ledger fails",
  },
  "page.overview.starButton.unstarSuccess": {
    message: "Grootboek heeft de ster succesvol verwijderd",
    description: "Toast shown after unstarring a ledger",
  },
  "page.overview.starButton.unstarFailed": {
    message: "Kan de ster van het grootboek niet verwijderen",
    description: "Toast shown when unstarring a ledger fails",
  },
};

export default nlReports;
