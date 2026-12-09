import { buildDashboardTranslations } from "../dashboard-translations";
import { buildEmptyLedgerOverviewTranslations } from "../empty-ledger-translations";

export interface TranslationEntry {
  message: string;
  description: string;
}

const jaOverview: Record<string, TranslationEntry> = {
  "page.overview.periodInProgress": {
    message: "進行中",
    description:
      "Tooltip note on the Income vs Expenses chart for the current month, which has not ended yet",
  },
  "page.overview.chartFlows": {
    message: "資金フロー",
    description: "Disclosure label for the cash flow Sankey links table",
  },
  "page.overview.netWorthByMonth": {
    message: "月別の純資産",
    description:
      "Caption of the Net Worth card's table view, one row per month",
  },
  "page.overview.netWorthMonth": {
    message: "月",
    description: "Column header for the month in the Net Worth table view",
  },
  ...buildDashboardTranslations({
    accountsDescriptionAt: "{date} 時点の資産・負債残高",
    accountsDescriptionPeriodEnd: "選択した期間の末日時点の資産・負債残高",
    viewPeriodBalanceSheet: "この期間の貸借対照表を開く",
    allWidgetsHidden:
      "すべてのダッシュボードモジュールが非表示です。カスタマイズして復元してください。",
    chartView: "チャートを表示",
    costBasis: "取得原価 {amount}",
    customize: "カスタマイズ",
    customizeDescription: "この元帳に表示するモジュールと順序を選択します。",
    financialPosition: "財務状況",
    fromPreviousMonth: "前月比",
    ledgerNotes: "元帳ノート",
    moneyIn: "入金",
    moneyMovement: "資金移動",
    moneyOut: "出金",
    moveDown: "下へ移動",
    moveUp: "上へ移動",
    noMovement: "この期間の資金移動はありません。",
    nothingOwed: "負債なし",
    moreAccounts_other: "ほか {count} 件の勘定",
    noRecentActivity: "現在のフィルターに一致する最近の取引はありません。",
    recentActivity: "最近のアクティビティ",
    recentActivityError: "最近の取引を読み込めませんでした。",
    resetLayout: "レイアウトをリセット",
    showWidget: "モジュールを表示",
    tableView: "表を表示",
    topSources: "主な収入源",
    topSpending: "主な支出",
    unrealized: "含み損益 {amount}",
    atCostCount_other: "取得原価（価格なし）{count} 件",
    holdingPrice: "価格 {date}",
    livePrice: "ライブ価格",
    noPrice: "価格なし",
    notInTotalCount_other: "合計対象外 {count} 件",
    notInTotalTag: "合計に含まれない",
    atCostTag: "取得原価",
    priceNotUpdated: "未更新",
    pricesNotUpdated_other: "{date} 以降、{count} 件の価格が未更新",
    updatePrices: "価格を更新",
    valuationDetails: "評価の詳細",
    valuedAtMarket: "市場価値で評価",
    viewAll: "すべて表示",
    viewAllAccounts: "すべての勘定を表示",
    dataThrough: "{date} まで",
    shownMonth: "表示中の月",
    lastEntry: "最終記帳 {date}（{ago}）",
    readMore: "続きを読む",
    monthsAverage_other: "過去 {count} か月の平均",
    aboveAverage: "{percent} 上回る",
    belowAverage: "{percent} 下回る",
  }),
  ...buildEmptyLedgerOverviewTranslations({
    "page.overview.emptyLedgerTitle": "元帳を設定",
    "page.overview.emptyLedgerDescription":
      "勘定科目を作成し、最初の仕訳を追加しましょう。",
    "page.overview.emptyLedgerReadOnlyTitle": "空の元帳",
    "page.overview.emptyLedgerReadOnlyDescription":
      "この元帳にはまだ取引がありません。勘定科目、仕訳帳、またはソースファイルを表示できます。",
    "page.overview.emptyLedgerOpenAccountStep": "勘定科目を作成",
    "page.overview.emptyLedgerOpenAccountDescription":
      "最初の取引で使用する勘定科目を作成します。",
    "page.overview.emptyLedgerOpenAccountAction": "勘定科目を作成",
    "page.overview.emptyLedgerAddEntryStep": "最初の仕訳を追加",
    "page.overview.emptyLedgerAddEntryDescription":
      "仕訳帳に取引を記録するか、Beancountファイルを直接編集します。",
    "page.overview.emptyLedgerAddEntryAction": "最初の仕訳を追加",
    "page.overview.emptyLedgerEditFileAction": "元帳ファイルを編集",
    "page.overview.filteredEmptyTitle":
      "現在のフィルターに該当する活動がありません",
    "page.overview.filteredEmptyDescription":
      "選択した期間・勘定科目・式に一致するものがありません。フィルターをクリアすると概要全体を表示できます。",
  }),
  "page.overview.cashFlow": {
    message: "キャッシュフロー",
    description: "Title for cash flow section",
  },
  "page.overview.loading": {
    message: "概要データを読み込み中…",
    description: "Loading message for overview data",
  },
  "page.overview.cashFlowRolesPending": {
    message: "アカウントの役割を読み込んでいます…",
    description:
      "Pending state shown in the cash flow chart while account metadata (cash-flow-role declarations) is still loading",
  },
  "page.overview.cashFlowSavings": {
    message: "手元資金へ",
    description:
      "Cash flow chart destination for what the period took in (income, borrowing, sales) beyond what it paid out, which stays as cash on hand; not a ledger account, and not the same as income less spending",
  },
  "page.overview.cashFlowShortfall": {
    message: "手元資金から",
    description:
      "Cash flow chart source for what the period paid out (spending, investing, repaying debt) beyond what came in, drawn from cash already on hand; not a ledger account",
  },
  "page.overview.chartUnitScope": {
    message:
      "金額は {unit} で表示されています。{others} の残高は含まれていません。",
    description:
      "Note under an overview chart when the ledger holds balances in more than one unit. {unit} is the unit the chart is drawn in; {others} is a comma-separated list of the units it leaves out.",
  },
  "page.overview.chartUnitShown": {
    message: "金額は {unit} で表示されています。",
    description:
      "Note under a statement's hierarchy chart that holds no balance in the page's main currency, so it is drawn in another unit the section does hold. {unit} is that unit, such as IRAUSD or EUR.",
  },
  "page.overview.starButton.star": {
    message: "スター",
    description: "Button label to star a ledger",
  },
  "page.overview.starButton.starred": {
    message: "スター済み",
    description: "Button label indicating the ledger is starred",
  },
};

export default jaOverview;
