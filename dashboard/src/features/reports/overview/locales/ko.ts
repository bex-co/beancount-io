import { buildDashboardTranslations } from "../dashboard-translations";
import { buildEmptyLedgerOverviewTranslations } from "../empty-ledger-translations";

export interface TranslationEntry {
  message: string;
  description: string;
}

const koOverview: Record<string, TranslationEntry> = {
  "page.overview.periodInProgress": {
    message: "진행 중",
    description:
      "Tooltip note on the Income vs Expenses chart for the current month, which has not ended yet",
  },
  "page.overview.chartFlows": {
    message: "자금 흐름",
    description: "Disclosure label for the cash flow Sankey links table",
  },
  "page.overview.netWorthByMonth": {
    message: "월별 순자산",
    description:
      "Caption of the Net Worth card's table view, one row per month",
  },
  "page.overview.netWorthMonth": {
    message: "월",
    description: "Column header for the month in the Net Worth table view",
  },
  ...buildDashboardTranslations({
    accountsDescriptionAt: "{date} 기준 자산 및 부채 잔액",
    accountsDescriptionPeriodEnd: "선택한 기간 말 기준 자산 및 부채 잔액",
    viewPeriodBalanceSheet: "이 기간의 대차대조표 열기",
    allWidgetsHidden:
      "모든 대시보드 모듈이 숨겨져 있습니다. 대시보드를 사용자 지정해 복원하세요.",
    chartView: "차트 보기",
    costBasis: "취득 원가 {amount}",
    customize: "사용자 지정",
    customizeDescription: "이 원장에 표시할 모듈과 순서를 선택하세요.",
    financialPosition: "재무 상태",
    fromPreviousMonth: "전월 대비",
    ledgerNotes: "원장 메모",
    moneyIn: "유입",
    moneyMovement: "자금 흐름",
    moneyOut: "유출",
    moveDown: "아래로 이동",
    moveUp: "위로 이동",
    noMovement: "이 기간에는 자금 이동이 없습니다.",
    nothingOwed: "부채 없음",
    moreAccounts_other: "외 {count}개 계정",
    noRecentActivity: "현재 필터와 일치하는 최근 거래가 없습니다.",
    recentActivity: "최근 활동",
    recentActivityError: "최근 거래를 불러오지 못했습니다.",
    resetLayout: "레이아웃 초기화",
    showWidget: "모듈 표시",
    tableView: "표 보기",
    topSources: "주요 수입원",
    topSpending: "주요 지출",
    unrealized: "평가 손익 {amount}",
    atCostCount_other: "원가 기준(가격 없음) {count}개",
    holdingPrice: "가격 {date}",
    livePrice: "실시간 가격",
    noPrice: "가격 없음",
    notInTotalCount_other: "합계 제외 {count}개",
    notInTotalTag: "합계에서 제외",
    atCostTag: "원가 기준",
    priceNotUpdated: "업데이트 안 됨",
    pricesNotUpdated_other: "{date} 이후 가격 {count}개 미갱신",
    updatePrices: "가격 업데이트",
    valuationDetails: "평가 세부 정보",
    valuedAtMarket: "시장 가치 기준",
    viewAll: "모두 보기",
    viewAllAccounts: "모든 계정 보기",
    dataThrough: "{date}까지",
    shownMonth: "표시 중인 월",
    lastEntry: "마지막 기록 {date} ({ago})",
    readMore: "더 읽기",
    monthsAverage_other: "최근 {count}개월 평균",
    aboveAverage: "{percent} 높음",
    belowAverage: "{percent} 낮음",
  }),
  ...buildEmptyLedgerOverviewTranslations({
    "page.overview.emptyLedgerTitle": "원장 설정하기",
    "page.overview.emptyLedgerDescription":
      "계정을 만든 다음 첫 번째 항목을 추가하세요.",
    "page.overview.emptyLedgerReadOnlyTitle": "빈 원장",
    "page.overview.emptyLedgerReadOnlyDescription":
      "이 원장에는 아직 활동이 없습니다. 계정, 분개장 또는 원본 파일을 볼 수 있습니다.",
    "page.overview.emptyLedgerOpenAccountStep": "계정 개설하기",
    "page.overview.emptyLedgerOpenAccountDescription":
      "첫 거래에 사용할 계정을 만드세요.",
    "page.overview.emptyLedgerOpenAccountAction": "계정 개설",
    "page.overview.emptyLedgerAddEntryStep": "첫 항목 추가하기",
    "page.overview.emptyLedgerAddEntryDescription":
      "분개장에 거래를 기록하거나 Beancount 파일을 직접 편집하세요.",
    "page.overview.emptyLedgerAddEntryAction": "첫 항목 추가",
    "page.overview.emptyLedgerEditFileAction": "원장 파일 편집",
    "page.overview.filteredEmptyTitle": "현재 필터에 해당하는 활동이 없습니다",
    "page.overview.filteredEmptyDescription":
      "선택한 기간, 계정 또는 식과 일치하는 항목이 없습니다. 필터를 지우면 전체 개요를 볼 수 있습니다.",
  }),
  "page.overview.cashFlow": {
    message: "현금 흐름",
    description: "Title for cash flow section",
  },
  "page.overview.loading": {
    message: "개요 데이터 불러오는 중…",
    description: "Loading message for overview data",
  },
  "page.overview.cashFlowRolesPending": {
    message: "계정 역할을 불러오는 중…",
    description:
      "Pending state shown in the cash flow chart while account metadata (cash-flow-role declarations) is still loading",
  },
  "page.overview.cashFlowSavings": {
    message: "보유 현금으로",
    description:
      "Cash flow chart destination for what the period took in (income, borrowing, sales) beyond what it paid out, which stays as cash on hand; not a ledger account, and not the same as income less spending",
  },
  "page.overview.cashFlowShortfall": {
    message: "보유 현금에서",
    description:
      "Cash flow chart source for what the period paid out (spending, investing, repaying debt) beyond what came in, drawn from cash already on hand; not a ledger account",
  },
  "page.overview.chartUnitScope": {
    message:
      "금액은 {unit}(으)로 표시됩니다. {others} 잔액은 포함되지 않습니다.",
    description:
      "Note under an overview chart when the ledger holds balances in more than one unit. {unit} is the unit the chart is drawn in; {others} is a comma-separated list of the units it leaves out.",
  },
  "page.overview.chartUnitShown": {
    message: "금액은 {unit}(으)로 표시됩니다.",
    description:
      "Note under a statement's hierarchy chart that holds no balance in the page's main currency, so it is drawn in another unit the section does hold. {unit} is that unit, such as IRAUSD or EUR.",
  },
  "page.overview.starButton.star": {
    message: "즐겨찾기",
    description: "Button label to star a ledger",
  },
  "page.overview.starButton.starred": {
    message: "즐겨찾기됨",
    description: "Button label indicating the ledger is starred",
  },
};

export default koOverview;
