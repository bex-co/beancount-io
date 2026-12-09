import { buildDashboardTranslations } from "../dashboard-translations";
import { buildEmptyLedgerOverviewTranslations } from "../empty-ledger-translations";

export interface TranslationEntry {
  message: string;
  description: string;
}

const zhOverview: Record<string, TranslationEntry> = {
  "page.overview.periodInProgress": {
    message: "进行中",
    description:
      "Tooltip note on the Income vs Expenses chart for the current month, which has not ended yet",
  },
  "page.overview.chartFlows": {
    message: "资金流",
    description: "Disclosure label for the cash flow Sankey links table",
  },
  "page.overview.netWorthByMonth": {
    message: "每月净资产",
    description:
      "Caption of the Net Worth card's table view, one row per month",
  },
  "page.overview.netWorthMonth": {
    message: "月份",
    description: "Column header for the month in the Net Worth table view",
  },
  ...buildDashboardTranslations({
    accountsDescriptionAt: "截至 {date} 的资产和负债余额",
    accountsDescriptionPeriodEnd: "所选期间末的资产和负债余额",
    viewPeriodBalanceSheet: "打开此期间的资产负债表",
    allWidgetsHidden: "所有仪表板模块均已隐藏。请自定义仪表板以恢复模块。",
    chartView: "显示图表",
    costBasis: "成本 {amount}",
    customize: "自定义",
    customizeDescription: "选择要显示的模块，并为此账本调整顺序。",
    financialPosition: "财务状况",
    fromPreviousMonth: "较上月",
    ledgerNotes: "账本备注",
    moneyIn: "资金流入",
    moneyMovement: "资金流动",
    moneyOut: "资金流出",
    moveDown: "下移",
    moveUp: "上移",
    noMovement: "此期间没有资金流动。",
    nothingOwed: "无负债",
    moreAccounts_other: "另有 {count} 个账户",
    noRecentActivity: "没有符合当前筛选条件的近期交易。",
    recentActivity: "近期活动",
    recentActivityError: "无法加载近期交易。",
    resetLayout: "重置布局",
    showWidget: "显示模块",
    tableView: "显示表格",
    topSources: "主要来源",
    topSpending: "主要支出",
    unrealized: "浮动盈亏 {amount}",
    atCostCount_other: "{count} 项按成本（无价格）",
    holdingPrice: "价格 {date}",
    livePrice: "实时价格",
    noPrice: "无价格",
    notInTotalCount_other: "{count} 项未计入合计",
    notInTotalTag: "未计入合计",
    atCostTag: "按成本",
    priceNotUpdated: "未更新",
    pricesNotUpdated_other: "{count} 个价格自 {date} 起未更新",
    updatePrices: "更新价格",
    valuationDetails: "估值明细",
    valuedAtMarket: "按市值",
    viewAll: "查看全部",
    viewAllAccounts: "查看所有账户",
    dataThrough: "截至 {date}",
    shownMonth: "显示的月份",
    lastEntry: "最后一笔记录 {date}（{ago}）",
    readMore: "阅读全文",
    monthsAverage_other: "前 {count} 个月平均",
    aboveAverage: "高 {percent}",
    belowAverage: "低 {percent}",
  }),
  ...buildEmptyLedgerOverviewTranslations({
    "page.overview.emptyLedgerTitle": "设置账本",
    "page.overview.emptyLedgerDescription": "先创建账户，然后添加第一笔分录。",
    "page.overview.emptyLedgerReadOnlyTitle": "空账本",
    "page.overview.emptyLedgerReadOnlyDescription":
      "此账本尚无活动。你可以查看账户、日记账或源文件。",
    "page.overview.emptyLedgerOpenAccountStep": "创建账户",
    "page.overview.emptyLedgerOpenAccountDescription":
      "创建第一笔交易将使用的账户。",
    "page.overview.emptyLedgerOpenAccountAction": "创建账户",
    "page.overview.emptyLedgerAddEntryStep": "添加第一笔分录",
    "page.overview.emptyLedgerAddEntryDescription":
      "在日记账中记录交易，或直接编辑 Beancount 文件。",
    "page.overview.emptyLedgerAddEntryAction": "添加第一笔分录",
    "page.overview.emptyLedgerEditFileAction": "编辑账本文件",
    "page.overview.filteredEmptyTitle": "当前筛选条件下无活动",
    "page.overview.filteredEmptyDescription":
      "没有与所选时间、账户或表达式匹配的内容。清除筛选即可查看完整概览。",
  }),
  "page.overview.cashFlow": {
    message: "现金流",
    description: "Title for cash flow section",
  },
  "page.overview.loading": {
    message: "加载概览数据中…",
    description: "Loading message for overview data",
  },
  "page.overview.cashFlowRolesPending": {
    message: "正在加载账户角色…",
    description:
      "Pending state shown in the cash flow chart while account metadata (cash-flow-role declarations) is still loading",
  },
  "page.overview.cashFlowSavings": {
    message: "存入现金",
    description:
      "Cash flow chart destination for what the period took in (income, borrowing, sales) beyond what it paid out, which stays as cash on hand; not a ledger account, and not the same as income less spending",
  },
  "page.overview.cashFlowShortfall": {
    message: "动用现金",
    description:
      "Cash flow chart source for what the period paid out (spending, investing, repaying debt) beyond what came in, drawn from cash already on hand; not a ledger account",
  },
  "page.overview.chartUnitScope": {
    message: "金额以 {unit} 显示。{others} 的余额未包含在内。",
    description:
      "Note under an overview chart when the ledger holds balances in more than one unit. {unit} is the unit the chart is drawn in; {others} is a comma-separated list of the units it leaves out.",
  },
  "page.overview.chartUnitShown": {
    message: "金额以 {unit} 显示。",
    description:
      "Note under a statement's hierarchy chart that holds no balance in the page's main currency, so it is drawn in another unit the section does hold. {unit} is that unit, such as IRAUSD or EUR.",
  },
  "page.overview.starButton.star": {
    message: "星标",
    description: "Button label to star a ledger",
  },
  "page.overview.starButton.starred": {
    message: "已星标",
    description: "Button label indicating the ledger is starred",
  },
};

export default zhOverview;
