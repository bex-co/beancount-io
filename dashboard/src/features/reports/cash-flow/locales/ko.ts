export interface TranslationEntry {
  message: string;
  description: string;
}

const koCashFlow: Record<string, TranslationEntry> = {
  "page.cashFlow.accountClosed": {
    message: "폐쇄됨",
    description: "Status label for a closed cash account",
  },
  "page.cashFlow.accountColumn": {
    message: "계정",
    description: "Column header for the cash account name",
  },
  "page.cashFlow.accountOpen": {
    message: "개설됨",
    description: "Status label for an open cash account",
  },
  "page.cashFlow.balanceColumn": {
    message: "잔액",
    description: "Column header for the cash account balance",
  },
  "page.cashFlow.byActivity": {
    message: "활동별",
    description: "Tab label for the per-activity cash flow chart",
  },
  "page.cashFlow.byActivityDescription": {
    message: "{ledgerName}의 영업·투자·재무 활동 현금 흐름(기간별)",
    description: "Description for the per-activity cash flow chart",
  },
  "page.cashFlow.cashAccountsDescription": {
    message: "이 명세서 작성 시 현금 및 현금성자산으로 처리된 계정입니다.",
    description: "Description for the cash and equivalents status panel",
  },
  "page.cashFlow.cashAccountsTitle": {
    message: "이 보고서의 현금 및 현금성자산",
    description: "Title for the cash and equivalents status panel",
  },
  "page.cashFlow.classificationDocLink": {
    message: "계정 분류 방식",
    description:
      "Link text in the cash flow page header that opens the documentation on classifying accounts with cash-flow-role",
  },
  "page.cashFlow.closingCash": {
    message: "기말 현금 및 현금성자산",
    description: "Label for the closing cash and cash equivalents balance",
  },
  "page.cashFlow.declaredRoleBadge": {
    message: "선언됨",
    description:
      "Marker shown next to cash-flow rows whose activity classification is declared in the ledger",
  },
  "page.cashFlow.declaredRoleTooltip": {
    message: "원장의 cash-flow-role 메타데이터로 선언된 활동",
    description:
      "Tooltip for the declared marker explaining the classification comes from cash-flow-role metadata in the ledger",
  },
  "page.cashFlow.financing": {
    message: "재무 활동",
    description: "Section title for financing cash flows",
  },
  "page.cashFlow.hideClosedAccounts": {
    message: "폐쇄된 계정 숨기기",
    description: "Button label to hide closed cash accounts",
  },
  "page.cashFlow.investing": {
    message: "투자 활동",
    description: "Section title for investing cash flows",
  },
  "page.cashFlow.netCashFlow": {
    message: "순현금흐름",
    description: "Tab label for the net cash flow chart",
  },
  "page.cashFlow.netCashFlowDescription": {
    message: "{ledgerName}의 순현금흐름을 통화별로 시간에 따라 추적하세요",
    description: "Description for the net cash flow chart",
  },
  "page.cashFlow.netChangeInCash": {
    message: "현금 및 현금성자산 순변동",
    description: "Label for the net change in cash and cash equivalents",
  },
  "page.cashFlow.netChangeDescription": {
    message: "{ledgerName}의 기초·기말 현금 및 현금성자산과 기간 순변동",
    description: "Description for the net change in cash summary card",
  },
  "page.cashFlow.netChangeWithRoundingDescription": {
    message:
      "{ledgerName}의 기초·기말 현금 및 현금성자산과 기간 순변동. 단수 차이는 Beancount가 각 거래의 허용 오차 안에서 인정하는 원가 반올림으로, 순변동에는 포함되지만 어떤 활동에도 속하지 않습니다.",
    description:
      "Description for the net change in cash summary card when it shows a rounding residual line: the cost rounding Beancount accepts in each transaction, which moved no cash and belongs to no operating, investing or financing activity",
  },
  "page.cashFlow.noCashAccounts": {
    message:
      "{assets} 아래에 {names} 같은 이름의 계정이 없고, 개설 지시문에서 {role}을(를) 선언한 계정도 없습니다. 각 은행 계좌나 지갑 계정의 개설 지시문 아래에 {role}을(를) 추가하세요.",
    description:
      'Cash flow empty state when the ledger has accounts but none counts as cash; {assets} is the ledger\'s own assets root name, {names} the account names the cash rule looks for (kept as written), and {role} the literal cash-flow-role: "cash" metadata line',
  },
  "page.cashFlow.noCashAccountsTitle": {
    message: "현금으로 간주되는 계정이 없습니다",
    description:
      "Cash flow empty state title when no account in the ledger counts as cash",
  },
  "page.cashFlow.noData": {
    message: "이 장부의 현금흐름 데이터를 찾을 수 없습니다.",
    description: "Empty state message for cash flow statement",
  },
  "page.cashFlow.noDataMatchFilters": {
    message: "현재 필터와 일치하는 현금흐름 데이터가 없습니다.",
    description: "Empty cash flow statement when ledger filters are active",
  },
  "page.cashFlow.openingCash": {
    message: "기초 현금 및 현금성자산",
    description: "Label for the opening cash and cash equivalents balance",
  },
  "page.cashFlow.operating": {
    message: "영업 활동",
    description: "Section title for operating cash flows",
  },
  "page.cashFlow.pricedExchangeDescription": {
    message:
      "현금흐름표는 모든 금액을 원가로 읽지만, {exchanges}에서 현금이 가격으로 다른 통화와 교환되어 활동으로 현금 변동을 설명할 수 없습니다. 다른 기간을 선택하거나 재무상태표를 확인하세요. 대사가 맞을 때까지 내보내기를 사용할 수 없습니다.",
    description:
      "Refusal when the period holds an exchange of cash between currencies at a price; {exchanges} lists each such transaction as its ISO date and its narration in parentheses",
  },
  "page.cashFlow.reconciliationDescription": {
    message:
      "선택한 환산 방식 또는 필터가 기록된 현금 변동과 일치하지 않습니다. {atCost}을(를) 선택하거나 보고서 필터를 조정하세요. 보고서가 일치할 때까지 내보내기를 사용할 수 없습니다.",
    description:
      "Recovery guidance when conversion or filtering prevents cash-flow reconciliation",
  },
  "page.cashFlow.reconciliationDescriptionAtCost": {
    message:
      "이 기간에 기록된 움직임이 원가 기준 현금 계정과 맞지 않습니다. 보고서 필터를 조정하거나 원장의 오류를 확인하세요. 대사가 맞을 때까지 내보내기를 사용할 수 없습니다.",
    description:
      "Recovery guidance when cash flow does not reconcile while At Cost is already selected",
  },
  "page.cashFlow.reconciliationTitle": {
    message: "현금 흐름을 대사할 수 없습니다",
    description: "Title for the unsupported cash-flow reconciliation state",
  },
  "page.cashFlow.showClosedAccounts": {
    message: "폐쇄된 계정 표시",
    description: "Button label to reveal closed cash accounts",
  },
  "page.cashFlow.statusColumn": {
    message: "상태",
    description: "Column header for the cash account open/closed status",
  },
  "page.cashFlow.unknownCashFlowRole": {
    message: "알 수 없는 cash-flow-role 값입니다. 기본값을 사용합니다",
    description:
      "Note shown when an account's cash-flow-role metadata value is not a valid role and the default heuristic is used",
  },
};

export default koCashFlow;
