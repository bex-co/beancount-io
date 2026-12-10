export interface TranslationEntry {
  message: string;
  description: string;
}

const zhCashFlow: Record<string, TranslationEntry> = {
  "page.cashFlow.accountClosed": {
    message: "已关闭",
    description: "Status label for a closed cash account",
  },
  "page.cashFlow.accountColumn": {
    message: "账户",
    description: "Column header for the cash account name",
  },
  "page.cashFlow.accountOpen": {
    message: "启用中",
    description: "Status label for an open cash account",
  },
  "page.cashFlow.balanceColumn": {
    message: "余额",
    description: "Column header for the cash account balance",
  },
  "page.cashFlow.byActivity": {
    message: "按活动",
    description: "Tab label for the per-activity cash flow chart",
  },
  "page.cashFlow.byActivityDescription": {
    message: "{ledgerName}每个区间的经营、投资和筹资活动现金流量",
    description: "Description for the per-activity cash flow chart",
  },
  "page.cashFlow.cashAccountsDescription": {
    message: "编制本报表时被视为现金及现金等价物的账户。",
    description: "Description for the cash and equivalents status panel",
  },
  "page.cashFlow.cashAccountsTitle": {
    message: "本报表中的现金及现金等价物",
    description: "Title for the cash and equivalents status panel",
  },
  "page.cashFlow.classificationDocLink": {
    message: "账户如何分类",
    description:
      "Link text in the cash flow page header that opens the documentation on classifying accounts with cash-flow-role",
  },
  "page.cashFlow.closingCash": {
    message: "期末现金及现金等价物",
    description: "Label for the closing cash and cash equivalents balance",
  },
  "page.cashFlow.declaredRoleBadge": {
    message: "已声明",
    description:
      "Marker shown next to cash-flow rows whose activity classification is declared in the ledger",
  },
  "page.cashFlow.declaredRoleTooltip": {
    message: "通过账本中的 cash-flow-role 元数据声明的活动",
    description:
      "Tooltip for the declared marker explaining the classification comes from cash-flow-role metadata in the ledger",
  },
  "page.cashFlow.financing": {
    message: "筹资活动",
    description: "Section title for financing cash flows",
  },
  "page.cashFlow.hideClosedAccounts": {
    message: "隐藏已关闭",
    description: "Button label to hide closed cash accounts",
  },
  "page.cashFlow.investing": {
    message: "投资活动",
    description: "Section title for investing cash flows",
  },
  "page.cashFlow.netCashFlow": {
    message: "净现金流量",
    description: "Tab label for the net cash flow chart",
  },
  "page.cashFlow.netCashFlowDescription": {
    message: "追踪{ledgerName}按币种划分的净现金流量随时间的变化",
    description: "Description for the net cash flow chart",
  },
  "page.cashFlow.netChangeInCash": {
    message: "现金及现金等价物净变动",
    description: "Label for the net change in cash and cash equivalents",
  },
  "page.cashFlow.netChangeDescription": {
    message: "{ledgerName}的期初和期末现金及现金等价物，以及本期净变动额",
    description: "Description for the net change in cash summary card",
  },
  "page.cashFlow.netChangeWithRoundingDescription": {
    message:
      "{ledgerName}的期初和期末现金及现金等价物，以及本期净变动额。舍入差额是 Beancount 在每笔交易容差范围内接受的成本舍入：它计入净变动额，但不属于任何活动。",
    description:
      "Description for the net change in cash summary card when it shows a rounding residual line: the cost rounding Beancount accepts in each transaction, which moved no cash and belongs to no operating, investing or financing activity",
  },
  "page.cashFlow.noCashAccounts": {
    message:
      "{assets} 下没有名称类似 {names} 的账户，也没有账户在开户指令中声明 {role}。请在每个银行或钱包账户的开户指令下添加 {role}。",
    description:
      'Cash flow empty state when the ledger has accounts but none counts as cash; {assets} is the ledger\'s own assets root name, {names} the account names the cash rule looks for (kept as written), and {role} the literal cash-flow-role: "cash" metadata line',
  },
  "page.cashFlow.noCashAccountsTitle": {
    message: "没有账户被视为现金",
    description:
      "Cash flow empty state title when no account in the ledger counts as cash",
  },
  "page.cashFlow.noData": {
    message: "未找到此账本的现金流量数据。",
    description: "Empty state message for cash flow statement",
  },
  "page.cashFlow.noDataMatchFilters": {
    message: "当前筛选条件下未找到现金流量数据。",
    description: "Empty cash flow statement when ledger filters are active",
  },
  "page.cashFlow.openingCash": {
    message: "期初现金及现金等价物",
    description: "Label for the opening cash and cash equivalents balance",
  },
  "page.cashFlow.operating": {
    message: "经营活动",
    description: "Section title for operating cash flows",
  },
  "page.cashFlow.pricedExchangeDescription": {
    message:
      "现金流量表按成本读取每笔金额，但在 {exchanges} 中，现金按价格兑换成了另一种货币，因此各项活动无法解释现金的变动。请选择其他期间，或查看资产负债表。报表核对一致前无法导出。",
    description:
      "Refusal when the period holds an exchange of cash between currencies at a price; {exchanges} lists each such transaction as its ISO date and its narration in parentheses",
  },
  "page.cashFlow.reconciliationDescription": {
    message:
      "所选换算方式或筛选条件与已记录的现金变动不一致。请尝试{atCost}或调整报表筛选条件。报表核对一致之前无法导出。",
    description:
      "Recovery guidance when conversion or filtering prevents cash-flow reconciliation",
  },
  "page.cashFlow.reconciliationDescriptionAtCost": {
    message:
      "此期间记录的变动与按成本计算的现金账户不一致。请调整报表筛选或检查账本错误。报表核对一致前无法导出。",
    description:
      "Recovery guidance when cash flow does not reconcile while At Cost is already selected",
  },
  "page.cashFlow.reconciliationTitle": {
    message: "现金流无法核对",
    description: "Title for the unsupported cash-flow reconciliation state",
  },
  "page.cashFlow.showClosedAccounts": {
    message: "显示已关闭",
    description: "Button label to reveal closed cash accounts",
  },
  "page.cashFlow.statusColumn": {
    message: "状态",
    description: "Column header for the cash account open/closed status",
  },
  "page.cashFlow.unknownCashFlowRole": {
    message: "未知的 cash-flow-role 值，使用默认值",
    description:
      "Note shown when an account's cash-flow-role metadata value is not a valid role and the default heuristic is used",
  },
};

export default zhCashFlow;
