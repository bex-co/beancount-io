export interface TranslationEntry {
  message: string;
  description: string;
}

const ruCashFlow: Record<string, TranslationEntry> = {
  "page.cashFlow.accountClosed": {
    message: "Закрыт",
    description: "Status label for a closed cash account",
  },
  "page.cashFlow.accountColumn": {
    message: "Счёт",
    description: "Column header for the cash account name",
  },
  "page.cashFlow.accountOpen": {
    message: "Открыт",
    description: "Status label for an open cash account",
  },
  "page.cashFlow.balanceColumn": {
    message: "Баланс",
    description: "Column header for the cash account balance",
  },
  "page.cashFlow.byActivity": {
    message: "По деятельности",
    description: "Tab label for the per-activity cash flow chart",
  },
  "page.cashFlow.byActivityDescription": {
    message:
      "Операционные, инвестиционные и финансовые денежные потоки {ledgerName} по интервалам",
    description: "Description for the per-activity cash flow chart",
  },
  "page.cashFlow.cashAccountsDescription": {
    message:
      "Счета, учитываемые как денежные средства и эквиваленты при составлении этого отчёта.",
    description: "Description for the cash and equivalents status panel",
  },
  "page.cashFlow.cashAccountsTitle": {
    message: "Денежные средства и эквиваленты в этом отчёте",
    description: "Title for the cash and equivalents status panel",
  },
  "page.cashFlow.classificationDocLink": {
    message: "Как классифицируются счета",
    description:
      "Link text in the cash flow page header that opens the documentation on classifying accounts with cash-flow-role",
  },
  "page.cashFlow.closingCash": {
    message: "Денежные средства и эквиваленты на конец периода",
    description: "Label for the closing cash and cash equivalents balance",
  },
  "page.cashFlow.declaredRoleBadge": {
    message: "объявлено",
    description:
      "Marker shown next to cash-flow rows whose activity classification is declared in the ledger",
  },
  "page.cashFlow.declaredRoleTooltip": {
    message:
      "Деятельность объявлена в главной книге через метаданные cash-flow-role",
    description:
      "Tooltip for the declared marker explaining the classification comes from cash-flow-role metadata in the ledger",
  },
  "page.cashFlow.financing": {
    message: "Финансовая деятельность",
    description: "Section title for financing cash flows",
  },
  "page.cashFlow.hideClosedAccounts": {
    message: "Скрыть закрытые",
    description: "Button label to hide closed cash accounts",
  },
  "page.cashFlow.investing": {
    message: "Инвестиционная деятельность",
    description: "Section title for investing cash flows",
  },
  "page.cashFlow.netCashFlow": {
    message: "Чистый денежный поток",
    description: "Tab label for the net cash flow chart",
  },
  "page.cashFlow.netCashFlowDescription": {
    message:
      "Отслеживайте чистый денежный поток {ledgerName} по валютам во времени",
    description: "Description for the net cash flow chart",
  },
  "page.cashFlow.netChangeInCash": {
    message: "Чистое изменение денежных средств и эквивалентов",
    description: "Label for the net change in cash and cash equivalents",
  },
  "page.cashFlow.netChangeDescription": {
    message:
      "Денежные средства и эквиваленты на начало и конец периода для {ledgerName} с чистым изменением за период",
    description: "Description for the net change in cash summary card",
  },
  "page.cashFlow.netChangeWithRoundingDescription": {
    message:
      "Денежные средства и эквиваленты на начало и конец периода для {ledgerName} с чистым изменением за период. Разница от округления — это округление стоимости, которое Beancount допускает в пределах допуска каждой транзакции: она входит в чистое изменение, но не относится ни к одному виду деятельности.",
    description:
      "Description for the net change in cash summary card when it shows a rounding residual line: the cost rounding Beancount accepts in each transaction, which moved no cash and belongs to no operating, investing or financing activity",
  },
  "page.cashFlow.noCashAccounts": {
    message:
      "Ни у одного счёта в {assets} нет названия вроде {names}, и ни один не объявляет {role} в своей директиве открытия. Добавьте {role} под директивой открытия каждого банковского счёта или кошелька.",
    description:
      'Cash flow empty state when the ledger has accounts but none counts as cash; {assets} is the ledger\'s own assets root name, {names} the account names the cash rule looks for (kept as written), and {role} the literal cash-flow-role: "cash" metadata line',
  },
  "page.cashFlow.noCashAccountsTitle": {
    message: "Ни один счёт не считается денежными средствами",
    description:
      "Cash flow empty state title when no account in the ledger counts as cash",
  },
  "page.cashFlow.noData": {
    message:
      "Данные о движении денежных средств не найдены для этой главной книги.",
    description: "Empty state message for cash flow statement",
  },
  "page.cashFlow.noDataMatchFilters": {
    message:
      "По текущим фильтрам не найдено данных о движении денежных средств.",
    description: "Empty cash flow statement when ledger filters are active",
  },
  "page.cashFlow.openingCash": {
    message: "Денежные средства и эквиваленты на начало периода",
    description: "Label for the opening cash and cash equivalents balance",
  },
  "page.cashFlow.operating": {
    message: "Операционная деятельность",
    description: "Section title for operating cash flows",
  },
  "page.cashFlow.pricedExchangeDescription": {
    message:
      "Движение денежных средств учитывает каждую сумму по себестоимости, но в {exchanges} деньги обменяны на другую валюту по цене, поэтому виды деятельности не объясняют изменение денежных средств. Выберите другой период или посмотрите бухгалтерский баланс. Экспорт недоступен, пока отчёт не сойдётся.",
    description:
      "Refusal when the period holds an exchange of cash between currencies at a price; {exchanges} lists each such transaction as its ISO date and its narration in parentheses",
  },
  "page.cashFlow.reconciliationDescription": {
    message:
      "Выбранный способ пересчёта или фильтры не соответствуют записанным движениям денежных средств. Попробуйте {atCost} или измените фильтры отчёта. Экспорт недоступен, пока отчёт не будет согласован.",
    description:
      "Recovery guidance when conversion or filtering prevents cash-flow reconciliation",
  },
  "page.cashFlow.reconciliationDescriptionAtCost": {
    message:
      "Записанные движения за этот период не сходятся с денежными счетами по себестоимости. Измените фильтры отчёта или проверьте книгу на ошибки. Экспорт недоступен, пока отчёт не сойдётся.",
    description:
      "Recovery guidance when cash flow does not reconcile while At Cost is already selected",
  },
  "page.cashFlow.reconciliationTitle": {
    message: "Денежный поток не удаётся сверить",
    description: "Title for the unsupported cash-flow reconciliation state",
  },
  "page.cashFlow.showClosedAccounts": {
    message: "Показать закрытые",
    description: "Button label to reveal closed cash accounts",
  },
  "page.cashFlow.statusColumn": {
    message: "Статус",
    description: "Column header for the cash account open/closed status",
  },
  "page.cashFlow.unknownCashFlowRole": {
    message:
      "Неизвестное значение cash-flow-role, используется значение по умолчанию",
    description:
      "Note shown when an account's cash-flow-role metadata value is not a valid role and the default heuristic is used",
  },
};

export default ruCashFlow;
