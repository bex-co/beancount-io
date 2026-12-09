import { buildDashboardTranslations } from "../dashboard-translations";
import { buildEmptyLedgerOverviewTranslations } from "../empty-ledger-translations";

export interface TranslationEntry {
  message: string;
  description: string;
}

const ukOverview: Record<string, TranslationEntry> = {
  "page.overview.periodInProgress": {
    message: "Триває",
    description:
      "Tooltip note on the Income vs Expenses chart for the current month, which has not ended yet",
  },
  "page.overview.chartFlows": {
    message: "Потоки",
    description: "Disclosure label for the cash flow Sankey links table",
  },
  "page.overview.netWorthByMonth": {
    message: "Чисті активи за місяцями",
    description:
      "Caption of the Net Worth card's table view, one row per month",
  },
  "page.overview.netWorthMonth": {
    message: "Місяць",
    description: "Column header for the month in the Net Worth table view",
  },
  ...buildDashboardTranslations({
    accountsDescriptionAt: "Залишки активів і пасивів на {date}",
    accountsDescriptionPeriodEnd:
      "Залишки активів і пасивів на кінець вибраного періоду",
    viewPeriodBalanceSheet: "Відкрити баланс за цей період",
    allWidgetsHidden:
      "Усі модулі панелі приховано. Налаштуйте панель, щоб відновити модуль.",
    chartView: "Показати графік",
    costBasis: "Собівартість {amount}",
    customize: "Налаштувати",
    customizeDescription:
      "Виберіть модулі для показу та впорядкуйте їх для цієї книги.",
    financialPosition: "Фінансовий стан",
    fromPreviousMonth: "порівняно з попереднім місяцем",
    ledgerNotes: "Нотатки книги",
    moneyIn: "Надходження",
    moneyMovement: "Рух коштів",
    moneyOut: "Витрати",
    moveDown: "Перемістити вниз",
    moveUp: "Перемістити вгору",
    noMovement: "У цьому періоді руху коштів немає.",
    nothingOwed: "Боргів немає",
    moreAccounts_one: "Ще {count} рахунок",
    moreAccounts_few: "Ще {count} рахунки",
    moreAccounts_many: "Ще {count} рахунків",
    moreAccounts_other: "Ще {count} рахунку",
    noRecentActivity: "Немає недавніх транзакцій за поточними фільтрами.",
    recentActivity: "Остання активність",
    recentActivityError: "Не вдалося завантажити останні транзакції.",
    resetLayout: "Скинути розкладку",
    showWidget: "Показати модуль",
    tableView: "Показати таблицю",
    topSources: "Основні джерела",
    topSpending: "Найбільші витрати",
    unrealized: "Нереалізований результат {amount}",
    atCostCount_one: "{count} за собівартістю (без ціни)",
    atCostCount_few: "{count} за собівартістю (без ціни)",
    atCostCount_many: "{count} за собівартістю (без ціни)",
    atCostCount_other: "{count} за собівартістю (без ціни)",
    holdingPrice: "Ціна {date}",
    livePrice: "Жива ціна",
    noPrice: "Немає ціни",
    notInTotalCount_one: "{count} поза підсумком",
    notInTotalCount_few: "{count} поза підсумком",
    notInTotalCount_many: "{count} поза підсумком",
    notInTotalCount_other: "{count} поза підсумком",
    notInTotalTag: "Не в підсумку",
    atCostTag: "За собівартістю",
    priceNotUpdated: "Не оновлено",
    pricesNotUpdated_one: "{count} ціна не оновлювалася з {date}",
    pricesNotUpdated_few: "{count} ціни не оновлювалися з {date}",
    pricesNotUpdated_many: "{count} цін не оновлювалися з {date}",
    pricesNotUpdated_other: "{count} ціни не оновлювалися з {date}",
    updatePrices: "Оновити ціни",
    valuationDetails: "Деталі оцінки",
    valuedAtMarket: "За ринковою вартістю",
    viewAll: "Показати все",
    viewAllAccounts: "Показати всі рахунки",
    dataThrough: "по {date}",
    shownMonth: "Показаний місяць",
    lastEntry: "Останній запис {date} ({ago})",
    readMore: "Читати далі",
    monthsAverage_one: "Попередній місяць",
    monthsAverage_few: "Середнє за {count} місяці",
    monthsAverage_many: "Середнє за {count} місяців",
    monthsAverage_other: "Середнє за {count} місяця",
    aboveAverage: "на {percent} вище",
    belowAverage: "на {percent} нижче",
  }),
  ...buildEmptyLedgerOverviewTranslations({
    "page.overview.emptyLedgerTitle": "Налаштуйте облікову книгу",
    "page.overview.emptyLedgerDescription":
      "Почніть із рахунку, а потім додайте перший запис.",
    "page.overview.emptyLedgerReadOnlyTitle": "Порожня облікова книга",
    "page.overview.emptyLedgerReadOnlyDescription":
      "У цій книзі ще немає операцій. Можна переглянути рахунки, журнал або вихідний файл.",
    "page.overview.emptyLedgerOpenAccountStep": "Відкрийте рахунок",
    "page.overview.emptyLedgerOpenAccountDescription":
      "Створіть рахунок для першої транзакції.",
    "page.overview.emptyLedgerOpenAccountAction": "Відкрити рахунок",
    "page.overview.emptyLedgerAddEntryStep": "Додайте перший запис",
    "page.overview.emptyLedgerAddEntryDescription":
      "Запишіть транзакцію в журналі або відредагуйте файл Beancount безпосередньо.",
    "page.overview.emptyLedgerAddEntryAction": "Додати перший запис",
    "page.overview.emptyLedgerEditFileAction": "Редагувати файл книги",
    "page.overview.filteredEmptyTitle": "Немає операцій за поточними фільтрами",
    "page.overview.filteredEmptyDescription":
      "Нічого не збігається з вибраним часом, рахунком або виразом. Очистіть фільтри, щоб побачити повний огляд.",
  }),
  "page.overview.cashFlow": {
    message: "Грошовий потік",
    description: "Title for cash flow section",
  },
  "page.overview.loading": {
    message: "Завантаження оглядових даних…",
    description: "Loading message for overview data",
  },
  "page.overview.cashFlowRolesPending": {
    message: "Завантаження ролей рахунків…",
    description:
      "Pending state shown in the cash flow chart while account metadata (cash-flow-role declarations) is still loading",
  },
  "page.overview.cashFlowSavings": {
    message: "У грошові кошти",
    description:
      "Cash flow chart destination for what the period took in (income, borrowing, sales) beyond what it paid out, which stays as cash on hand; not a ledger account, and not the same as income less spending",
  },
  "page.overview.cashFlowShortfall": {
    message: "З грошових коштів",
    description:
      "Cash flow chart source for what the period paid out (spending, investing, repaying debt) beyond what came in, drawn from cash already on hand; not a ledger account",
  },
  "page.overview.chartUnitScope": {
    message: "Суми показано в {unit}. Залишки в {others} не включено.",
    description:
      "Note under an overview chart when the ledger holds balances in more than one unit. {unit} is the unit the chart is drawn in; {others} is a comma-separated list of the units it leaves out.",
  },
  "page.overview.chartUnitShown": {
    message: "Суми показано в {unit}.",
    description:
      "Note under a statement's hierarchy chart that holds no balance in the page's main currency, so it is drawn in another unit the section does hold. {unit} is that unit, such as IRAUSD or EUR.",
  },
  "page.overview.starButton.star": {
    message: "Зірка",
    description: "Button label to star a ledger",
  },
  "page.overview.starButton.starred": {
    message: "З зіркою",
    description: "Button label indicating the ledger is starred",
  },
};

export default ukOverview;
