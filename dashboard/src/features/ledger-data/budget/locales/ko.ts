export interface TranslationEntry {
  message: string;
  description: string;
}

const koBudget: Record<string, TranslationEntry> = {
  "page.budget.actualsUnavailable": {
    message: "실제 금액을 불러올 수 없음",
    description: "Budget summary cell when actual activity could not be read",
  },
  "page.budget.budgetUpdateForAccount": {
    message: "{account}({currency}) 예산 업데이트",
    description:
      "Accessible name of the update button, identifying the budget card's account and currency",
  },
  "page.budget.budgetDeleteEntry": {
    message: "예산 삭제: {account}, {date}, {amount}, {interval}",
    description:
      "Accessible name of a budget history row's delete button, naming the directive it removes",
  },
  "page.budget.budgetDeleteEntryNumbered": {
    message:
      "예산 삭제: {account}, {date}, {amount}, {interval} ({position}번째 항목)",
    description:
      "Same as budgetDeleteEntry, with the row's position when other rows read identically",
  },
  "page.budget.budget": {
    message: "예산",
    description: "Page title and label for the budget feature",
  },
  "page.budget.budgetAccountHelp": {
    message:
      "예산은 하나의 계정에 적용됩니다(예: Expenses:Food:Groceries). 동일한 계정과 통화의 새 지시문은 해당 날짜부터 적용됩니다.",
    description: "Help text under the account field in the add-budget dialog",
  },
  "page.budget.budgetAccountPlaceholder": {
    message: "계정 (예: Expenses:Food:Groceries)",
    description: "Placeholder for budget account input",
  },
  "page.budget.budgetIncomeAmountHelp": {
    message:
      "수입 목표는 Beancount가 수입을 기록하는 방식대로 음수 금액으로 저장됩니다.",
    description:
      "Shown under Add Budget's amount for an account under the ledger's income root",
  },
  "page.budget.budgetAccountRequired": {
    message: "계정은 필수입니다",
    description: "Validation error when account field is empty",
  },
  "page.budget.budgetAddBudget": {
    message: "예산 추가",
    description: "Button text to add a new budget",
  },
  "page.budget.budgetAddEntry": {
    message: "예산 업데이트",
    description: "Button to add a new budget entry",
  },
  "page.budget.budgetAmount": {
    message: "금액",
    description: "Form label and table header for budget amount",
  },
  "page.budget.budgetAmountRequired": {
    message: "금액은 필수입니다",
    description: "Validation error when amount field is empty",
  },
  "page.budget.budgetAmountNumber": {
    message: "금액은 유효한 숫자여야 합니다",
    description:
      "Validation error when the budget amount is not a number, such as 1,2,3",
  },
  "page.budget.budgetCurrency": {
    message: "통화",
    description: "Form label for budget currency field",
  },
  "page.budget.budgetCurrencyRequired": {
    message: "통화는 필수입니다",
    description: "Validation error when currency field is empty",
  },
  "page.budget.budgetCurrentBudget": {
    message: "현재 예산",
    description: "Label for the currently active budget amount",
  },
  "page.budget.budgetDate": {
    message: "날짜",
    description: "Form label for budget date field",
  },
  "page.budget.budgetDeleteDescription": {
    message:
      "{date}부터 적용되는 {account}의 {interval} 예산 지시문 {amount}을(를) 삭제하시겠습니까? 이 작업은 단일 예산 항목을 삭제하며 되돌릴 수 없습니다.",
    description:
      "Confirmation message for deleting a budget. {interval}, {amount}, {account}, {date} are replaced with actual values.",
  },
  "page.budget.budgetDeleteIntervalDaily": {
    message: "매일",
    description:
      "Cadence phrase inside the delete-budget confirmation sentence",
  },
  "page.budget.budgetDeleteIntervalWeekly": {
    message: "매주",
    description:
      "Cadence phrase inside the delete-budget confirmation sentence",
  },
  "page.budget.budgetDeleteIntervalMonthly": {
    message: "매월",
    description:
      "Cadence phrase inside the delete-budget confirmation sentence",
  },
  "page.budget.budgetDeleteIntervalQuarterly": {
    message: "분기별",
    description:
      "Cadence phrase inside the delete-budget confirmation sentence",
  },
  "page.budget.budgetDeleteIntervalYearly": {
    message: "매년",
    description:
      "Cadence phrase inside the delete-budget confirmation sentence",
  },
  "page.budget.budgetDeleteIntervalFiscalYear": {
    message: "회계연도별",
    description:
      "Cadence phrase inside the delete-budget confirmation sentence",
  },
  "page.budget.budgetDeleteIntervalFiscalQuarter": {
    message: "회계분기별",
    description:
      "Cadence phrase inside the delete-budget confirmation sentence",
  },
  "page.budget.budgetDeleteTitle": {
    message: "예산 삭제",
    description: "Dialog title for deleting a budget",
  },
  "page.budget.budgetDeleting": {
    message: "삭제 중...",
    description: "Loading state text when deleting a budget",
  },
  "page.budget.budgetDescription": {
    message:
      "비용이나 수익 항목 같은 계정에 날짜별 목표를 설정하세요. 각 카드는 실제 활동을 해당 기간에 적용된 목표와 비교합니다.",
    description: "Page description for the budget feature",
  },
  "page.budget.budgetEmptyStateCta": {
    message: "첫 번째 예산 추가",
    description: "Empty state call-to-action button",
  },
  "page.budget.budgetFailedToAdd": {
    message: "예산 추가 실패",
    description: "Error message when adding a budget fails",
  },
  "page.budget.budgetInterval": {
    message: "기간",
    description: "Form label and table header for budget interval",
  },
  "page.budget.budgetIntervalAll": {
    message: "전체",
    description: "Budget interval filter option that shows all intervals",
  },
  "page.budget.budgetIntervalDaily": {
    message: "매일",
    description: "Budget interval option - daily",
  },
  "page.budget.budgetIntervalFilterLabel": {
    message: "주기",
    description: "Label for the budget interval filter pill group",
  },
  "page.budget.budgetIntervalMonthly": {
    message: "매월",
    description: "Budget interval option - monthly",
  },
  "page.budget.budgetIntervalQuarterly": {
    message: "분기별",
    description: "Budget interval option - quarterly",
  },
  "page.budget.budgetIntervalWeekly": {
    message: "매주",
    description: "Budget interval option - weekly",
  },
  "page.budget.budgetIntervalYearly": {
    message: "매년",
    description: "Budget interval option - yearly",
  },
  "page.budget.budgetLatestSpending": {
    message: "최근 실제값",
    description: "Label for the most recent interval's spending",
  },
  "page.budget.budgetNoBudgetsFound": {
    message: "예산이 없습니다",
    description: "Empty state title when no budgets exist",
  },
  "page.budget.budgetNoBudgetsFoundDescription": {
    message: "계정의 지출 목표 추적을 시작하려면 예산 지시문을 생성하세요.",
    description: "Empty state description when no budgets exist",
  },
  "page.budget.budgetNoDataAvailable": {
    message: "데이터 없음",
    description: "Chart empty state text when no data exists",
  },
  "page.budget.budgetPeriod": {
    message: "기간",
    description: "Column header for a chart period in the budget period table",
  },
  "page.budget.budgetPeriodData": {
    message: "기간별 데이터",
    description: "Disclosure label for the budget chart's period data table",
  },
  "page.budget.budgetOnBudget": {
    message: "목표 달성",
    description: "Badge/text shown when spending matches budget",
  },
  "page.budget.budgetOverBudget": {
    message: "목표 초과",
    description: "Badge/text shown when spending exceeds budget",
  },
  "page.budget.budgetSearchPlaceholder": {
    message: "계정별 예산 검색...",
    description: "Placeholder for budget search input",
  },
  "page.budget.budgetSelectInterval": {
    message: "기간 선택",
    description: "Placeholder for interval select dropdown",
  },
  "page.budget.budgetSpending": {
    message: "실제",
    description: "Chart series name for actual spending data",
  },
  "page.budget.budgetTimeSpanAll": {
    message: "전체 기간",
    description: "Time span filter option that shows all available history",
  },
  "page.budget.budgetTimeSpanFilterLabel": {
    message: "기간",
    description: "Label for the budget time span filter pill group",
  },
  "page.budget.budgetTimeSpanLast12Months": {
    message: "최근 12개월",
    description: "Time span filter option for the trailing 12 months",
  },
  "page.budget.budgetTimeSpanLastYear": {
    message: "작년",
    description: "Time span filter option for the previous calendar year",
  },
  "page.budget.budgetTimeSpanThisYear": {
    message: "올해",
    description: "Time span filter option for the current calendar year",
  },
  "page.budget.budgetUnderBudget": {
    message: "목표 미달",
    description: "Badge/text shown when spending is below budget",
  },
  "page.budget.budgetVariance": {
    message: "차이",
    description: "Label for budget variance (spending minus budget)",
  },
  "page.budget.budgetCount_other": {
    message: "예산 {shown}개",
    description:
      "Budget count under the Budget page title, after the ledger name; {shown} is the formatted number",
  },
  "page.budget.budgetQuarterName": {
    message: "{year}년 {quarter}분기",
    description:
      "A quarter's name on the Budget page; {quarter} is 1\u20134, {year} the year",
  },
  "page.budget.budgetWeekOf": {
    message: "{date} 주",
    description:
      "A week's name on the Budget page; {date} is its first day, yyyy-MM-dd",
  },
  "page.budget.budgetOfTarget": {
    message: "목표 {target}",
    description:
      "Under a budget's actual in the narrow summary, its target; {target} is an amount with its currency",
  },
  "page.budget.budgetNoMatchFor": {
    message: "'{query}'이(가) 포함된 예산 계정이 없습니다.",
    description:
      "Budget page when a search finds no budget; {query} is what was typed",
  },
  "page.budget.budgetReadFailedLedgerUnchanged": {
    message:
      "원장은 변경되지 않았습니다. 다시 시도하거나 잠시 후 다시 열어 주세요.",
    description:
      "Message when the Budget page could not read its budgets, above Try Again: nothing was changed",
  },
  "page.budget.budgetSummaryCaption": {
    message:
      "미달한 목표, 달성한 목표, 평가하지 않은 기간 순으로 표시합니다. 각 그룹에서는 목표 대비 차이 비율이 큰 항목부터 표시합니다.",
    description:
      "Caption of the Budget page's summary table: what it lists and how it is ordered",
  },
  "page.budget.budgetEntriesEnd": {
    message:
      "기록이 {date}에 끝나므로 수치는 마지막 온전한 달의 말일인 {day} 기준입니다.",
    description:
      "Under the Budget summary's caption when the ledger stopped: {date} is its last entry, {day} the day whose periods are shown",
  },
  "page.budget.budgetTargetsHeading": {
    message: "목표",
    description: "Heading over a budget card's list of dated targets",
  },
  "page.budget.budgetTargetsHelp": {
    message:
      "각 목표는 그 날짜부터 다음 목표까지 유지되며, 함께 점선을 그립니다.",
    description:
      "Under the Targets heading on a budget card: how dated targets apply",
  },
  "page.budget.budgetBackToSummary": {
    message: "요약으로 돌아가기",
    description:
      "Link at the end of a budget card back to the Budget page's summary",
  },
  "page.budget.budgetEntriesEndBeforeSpan": {
    message: "기록이 이 기간이 시작되기 전인 {date}에 끝납니다.",
    description:
      "Under the Budget summary's caption when the chosen time span starts after the ledger's last entry {date}",
  },
  "page.budget.budgetEntriesEndInFirstMonth": {
    message:
      "기록이 {date}에 끝납니다. 이 기간에는 아직 한 달 전체를 아우르는 기록이 없습니다.",
    description:
      "Under the Budget summary when {date} is inside the selected time span, but the ledger ends before it covers a complete month of the span",
  },
  "page.budget.budgetInProgress": {
    message: "진행 중",
    description:
      "Badge for a budget period that has not ended yet, so no verdict is given",
  },
  "page.budget.budgetNoTargetYet": {
    message: "아직 목표 없음 · 첫 목표일 {date}",
    description:
      "Budget period that ended before its first target, with the first target's localised date",
  },
  "page.budget.budgetEndedAtClose": {
    message: "목표 없음 · {date}에 계정 폐쇄",
    description:
      "Budget period that began after the budget ended, when its account (and every account under it) closed, with the close's localised date",
  },
  "page.budget.budgetLegendMissed": {
    message: "목표 미달",
    description:
      "Chart key for a red bar: a period on the wrong side of its target",
  },
  "page.budget.budgetLegendNotJudged": {
    message: "판정 없음",
    description:
      "Chart key for a pale bar: a period with no target yet, or one still running, so not judged",
  },
};

export default koBudget;
