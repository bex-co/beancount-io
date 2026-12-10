export interface TranslationEntry {
  message: string;
  description: string;
}

const jaCashFlow: Record<string, TranslationEntry> = {
  "page.cashFlow.accountClosed": {
    message: "閉鎖済み",
    description: "Status label for a closed cash account",
  },
  "page.cashFlow.accountColumn": {
    message: "勘定科目",
    description: "Column header for the cash account name",
  },
  "page.cashFlow.accountOpen": {
    message: "開設中",
    description: "Status label for an open cash account",
  },
  "page.cashFlow.balanceColumn": {
    message: "残高",
    description: "Column header for the cash account balance",
  },
  "page.cashFlow.byActivity": {
    message: "活動別",
    description: "Tab label for the per-activity cash flow chart",
  },
  "page.cashFlow.byActivityDescription": {
    message:
      "{ledgerName}の営業・投資・財務活動によるキャッシュフロー（期間ごと）",
    description: "Description for the per-activity cash flow chart",
  },
  "page.cashFlow.cashAccountsDescription": {
    message:
      "この計算書の作成時に現金および現金同等物として扱われる勘定科目です。",
    description: "Description for the cash and equivalents status panel",
  },
  "page.cashFlow.cashAccountsTitle": {
    message: "このレポートの現金および現金同等物",
    description: "Title for the cash and equivalents status panel",
  },
  "page.cashFlow.classificationDocLink": {
    message: "勘定科目の分類方法",
    description:
      "Link text in the cash flow page header that opens the documentation on classifying accounts with cash-flow-role",
  },
  "page.cashFlow.closingCash": {
    message: "期末の現金および現金同等物",
    description: "Label for the closing cash and cash equivalents balance",
  },
  "page.cashFlow.declaredRoleBadge": {
    message: "宣言済み",
    description:
      "Marker shown next to cash-flow rows whose activity classification is declared in the ledger",
  },
  "page.cashFlow.declaredRoleTooltip": {
    message: "元帳の cash-flow-role メタデータで宣言された活動",
    description:
      "Tooltip for the declared marker explaining the classification comes from cash-flow-role metadata in the ledger",
  },
  "page.cashFlow.financing": {
    message: "財務活動",
    description: "Section title for financing cash flows",
  },
  "page.cashFlow.hideClosedAccounts": {
    message: "閉鎖済みを隠す",
    description: "Button label to hide closed cash accounts",
  },
  "page.cashFlow.investing": {
    message: "投資活動",
    description: "Section title for investing cash flows",
  },
  "page.cashFlow.netCashFlow": {
    message: "ネットキャッシュフロー",
    description: "Tab label for the net cash flow chart",
  },
  "page.cashFlow.netCashFlowDescription": {
    message: "{ledgerName}のネットキャッシュフローを通貨別に時系列で追跡します",
    description: "Description for the net cash flow chart",
  },
  "page.cashFlow.netChangeInCash": {
    message: "現金および現金同等物の純増減",
    description: "Label for the net change in cash and cash equivalents",
  },
  "page.cashFlow.netChangeDescription": {
    message: "{ledgerName}の期首・期末の現金および現金同等物と期間中の純増減",
    description: "Description for the net change in cash summary card",
  },
  "page.cashFlow.netChangeWithRoundingDescription": {
    message:
      "{ledgerName}の期首・期末の現金および現金同等物と期間中の純増減。端数差額は、Beancountが各取引の許容誤差内で認める取得原価の端数で、純増減には含まれますが、どの活動にも属しません。",
    description:
      "Description for the net change in cash summary card when it shows a rounding residual line: the cost rounding Beancount accepts in each transaction, which moved no cash and belongs to no operating, investing or financing activity",
  },
  "page.cashFlow.noCashAccounts": {
    message:
      "{assets} に {names} のような名前の勘定科目がなく、開設ディレクティブで {role} を宣言している勘定科目もありません。各銀行口座やウォレットの開設ディレクティブの下に {role} を追加してください。",
    description:
      'Cash flow empty state when the ledger has accounts but none counts as cash; {assets} is the ledger\'s own assets root name, {names} the account names the cash rule looks for (kept as written), and {role} the literal cash-flow-role: "cash" metadata line',
  },
  "page.cashFlow.noCashAccountsTitle": {
    message: "現金として扱われる勘定科目がありません",
    description:
      "Cash flow empty state title when no account in the ledger counts as cash",
  },
  "page.cashFlow.noData": {
    message: "この元帳のキャッシュフローデータが見つかりません。",
    description: "Empty state message for cash flow statement",
  },
  "page.cashFlow.noDataMatchFilters": {
    message:
      "現在の絞り込み条件に一致するキャッシュフローのデータがありません。",
    description: "Empty cash flow statement when ledger filters are active",
  },
  "page.cashFlow.openingCash": {
    message: "期首の現金および現金同等物",
    description: "Label for the opening cash and cash equivalents balance",
  },
  "page.cashFlow.operating": {
    message: "営業活動",
    description: "Section title for operating cash flows",
  },
  "page.cashFlow.pricedExchangeDescription": {
    message:
      "キャッシュフロー計算書はすべての金額を取得原価で読み取りますが、{exchanges} では現金が価格で別の通貨に交換されているため、活動では現金の増減を説明できません。別の期間を選択するか、貸借対照表を確認してください。一致するまでエクスポートは利用できません。",
    description:
      "Refusal when the period holds an exchange of cash between currencies at a price; {exchanges} lists each such transaction as its ISO date and its narration in parentheses",
  },
  "page.cashFlow.reconciliationDescription": {
    message:
      "選択した換算方法またはフィルターでは、記録された現金の増減と一致しません。{atCost}を試すか、レポートのフィルターを調整してください。レポートの整合性が確認できるまで、エクスポートは利用できません。",
    description:
      "Recovery guidance when conversion or filtering prevents cash-flow reconciliation",
  },
  "page.cashFlow.reconciliationDescriptionAtCost": {
    message:
      "この期間に記録された動きが、取得原価ベースの現金勘定と一致しません。レポートのフィルターを調整するか、台帳のエラーを確認してください。一致するまでエクスポートは利用できません。",
    description:
      "Recovery guidance when cash flow does not reconcile while At Cost is already selected",
  },
  "page.cashFlow.reconciliationTitle": {
    message: "キャッシュフローを照合できません",
    description: "Title for the unsupported cash-flow reconciliation state",
  },
  "page.cashFlow.showClosedAccounts": {
    message: "閉鎖済みを表示",
    description: "Button label to reveal closed cash accounts",
  },
  "page.cashFlow.statusColumn": {
    message: "ステータス",
    description: "Column header for the cash account open/closed status",
  },
  "page.cashFlow.unknownCashFlowRole": {
    message: "不明な cash-flow-role 値です。デフォルトを使用します",
    description:
      "Note shown when an account's cash-flow-role metadata value is not a valid role and the default heuristic is used",
  },
};

export default jaCashFlow;
