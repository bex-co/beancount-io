import { buildDashboardTranslations } from "../dashboard-translations";
import { buildEmptyLedgerOverviewTranslations } from "../empty-ledger-translations";

export interface TranslationEntry {
  message: string;
  description: string;
}

const ruOverview: Record<string, TranslationEntry> = {
  "page.overview.periodInProgress": {
    message: "В процессе",
    description:
      "Tooltip note on the Income vs Expenses chart for the current month, which has not ended yet",
  },
  "page.overview.chartFlows": {
    message: "Потоки",
    description: "Disclosure label for the cash flow Sankey links table",
  },
  "page.overview.netWorthByMonth": {
    message: "Чистые активы по месяцам",
    description:
      "Caption of the Net Worth card's table view, one row per month",
  },
  "page.overview.netWorthMonth": {
    message: "Месяц",
    description: "Column header for the month in the Net Worth table view",
  },
  ...buildDashboardTranslations({
    accountsDescriptionAt: "Остатки по активам и пассивам на {date}",
    accountsDescriptionPeriodEnd:
      "Остатки по активам и пассивам на конец выбранного периода",
    viewPeriodBalanceSheet: "Открыть баланс за этот период",
    allWidgetsHidden:
      "Все модули панели скрыты. Настройте панель, чтобы вернуть нужный модуль.",
    chartView: "Показать график",
    costBasis: "Себестоимость {amount}",
    customize: "Настроить",
    customizeDescription:
      "Выберите отображаемые модули и расположите их для этой книги.",
    financialPosition: "Финансовое положение",
    fromPreviousMonth: "по сравнению с прошлым месяцем",
    ledgerNotes: "Заметки книги",
    moneyIn: "Поступления",
    moneyMovement: "Движение денег",
    moneyOut: "Списания",
    moveDown: "Переместить вниз",
    moveUp: "Переместить вверх",
    noMovement: "В этом периоде нет движения денег.",
    nothingOwed: "Долгов нет",
    moreAccounts_one: "Ещё {count} счёт",
    moreAccounts_few: "Ещё {count} счёта",
    moreAccounts_many: "Ещё {count} счетов",
    moreAccounts_other: "Ещё {count} счёта",
    noRecentActivity:
      "Нет недавних транзакций, соответствующих текущим фильтрам.",
    recentActivity: "Последние операции",
    recentActivityError: "Не удалось загрузить последние транзакции.",
    resetLayout: "Сбросить макет",
    showWidget: "Показать модуль",
    tableView: "Показать таблицу",
    topSources: "Основные источники",
    topSpending: "Основные расходы",
    unrealized: "Нереализованный результат {amount}",
    atCostCount_one: "{count} по себестоимости (нет цены)",
    atCostCount_few: "{count} по себестоимости (нет цены)",
    atCostCount_many: "{count} по себестоимости (нет цены)",
    atCostCount_other: "{count} по себестоимости (нет цены)",
    holdingPrice: "Цена {date}",
    livePrice: "Живая цена",
    noPrice: "Нет цены",
    notInTotalCount_one: "{count} вне итога",
    notInTotalCount_few: "{count} вне итога",
    notInTotalCount_many: "{count} вне итога",
    notInTotalCount_other: "{count} вне итога",
    notInTotalTag: "Не в итоге",
    atCostTag: "По себестоимости",
    priceNotUpdated: "Не обновлена",
    pricesNotUpdated_one: "{count} цена не обновлялась с {date}",
    pricesNotUpdated_few: "{count} цены не обновлялись с {date}",
    pricesNotUpdated_many: "{count} цен не обновлялись с {date}",
    pricesNotUpdated_other: "{count} цены не обновлялись с {date}",
    updatePrices: "Обновить цены",
    valuationDetails: "Детали оценки",
    valuedAtMarket: "По рыночной стоимости",
    viewAll: "Показать все",
    viewAllAccounts: "Показать все счета",
    dataThrough: "по {date}",
    shownMonth: "Показанный месяц",
    lastEntry: "Последняя запись {date} ({ago})",
    readMore: "Читать далее",
    monthsAverage_one: "Предыдущий месяц",
    monthsAverage_few: "Среднее за {count} месяца",
    monthsAverage_many: "Среднее за {count} месяцев",
    monthsAverage_other: "Среднее за {count} месяца",
    aboveAverage: "на {percent} выше",
    belowAverage: "на {percent} ниже",
  }),
  ...buildEmptyLedgerOverviewTranslations({
    "page.overview.emptyLedgerTitle": "Настройте бухгалтерскую книгу",
    "page.overview.emptyLedgerDescription":
      "Начните со счёта, а затем добавьте первую запись.",
    "page.overview.emptyLedgerReadOnlyTitle": "Пустая бухгалтерская книга",
    "page.overview.emptyLedgerReadOnlyDescription":
      "В этой книге пока нет операций. Можно просмотреть счета, журнал или исходный файл.",
    "page.overview.emptyLedgerOpenAccountStep": "Откройте счёт",
    "page.overview.emptyLedgerOpenAccountDescription":
      "Создайте счёт для первой транзакции.",
    "page.overview.emptyLedgerOpenAccountAction": "Открыть счёт",
    "page.overview.emptyLedgerAddEntryStep": "Добавьте первую запись",
    "page.overview.emptyLedgerAddEntryDescription":
      "Запишите транзакцию в журнале или отредактируйте файл Beancount напрямую.",
    "page.overview.emptyLedgerAddEntryAction": "Добавить первую запись",
    "page.overview.emptyLedgerEditFileAction": "Редактировать файл книги",
    "page.overview.filteredEmptyTitle": "Нет операций по текущим фильтрам",
    "page.overview.filteredEmptyDescription":
      "Ничего не совпадает с выбранным периодом, счётом или выражением. Очистите фильтры, чтобы увидеть полный обзор.",
  }),
  "page.overview.cashFlow": {
    message: "Денежный поток",
    description: "Title for cash flow section",
  },
  "page.overview.loading": {
    message: "Загрузка обзорных данных…",
    description: "Loading message for overview data",
  },
  "page.overview.cashFlowRolesPending": {
    message: "Загрузка ролей счетов…",
    description:
      "Pending state shown in the cash flow chart while account metadata (cash-flow-role declarations) is still loading",
  },
  "page.overview.cashFlowSavings": {
    message: "В денежные средства",
    description:
      "Cash flow chart destination for what the period took in (income, borrowing, sales) beyond what it paid out, which stays as cash on hand; not a ledger account, and not the same as income less spending",
  },
  "page.overview.cashFlowShortfall": {
    message: "Из денежных средств",
    description:
      "Cash flow chart source for what the period paid out (spending, investing, repaying debt) beyond what came in, drawn from cash already on hand; not a ledger account",
  },
  "page.overview.chartUnitScope": {
    message: "Суммы показаны в {unit}. Остатки в {others} не включены.",
    description:
      "Note under an overview chart when the ledger holds balances in more than one unit. {unit} is the unit the chart is drawn in; {others} is a comma-separated list of the units it leaves out.",
  },
  "page.overview.chartUnitShown": {
    message: "Суммы показаны в {unit}.",
    description:
      "Note under a statement's hierarchy chart that holds no balance in the page's main currency, so it is drawn in another unit the section does hold. {unit} is that unit, such as IRAUSD or EUR.",
  },
  "page.overview.starButton.star": {
    message: "Звезда",
    description: "Button label to star a ledger",
  },
  "page.overview.starButton.starred": {
    message: "Со звездой",
    description: "Button label indicating the ledger is starred",
  },
};

export default ruOverview;
