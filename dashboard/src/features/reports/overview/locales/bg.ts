import { buildDashboardTranslations } from "../dashboard-translations";
import { buildEmptyLedgerOverviewTranslations } from "../empty-ledger-translations";

export interface TranslationEntry {
  message: string;
  description: string;
}

const bgOverview: Record<string, TranslationEntry> = {
  "page.overview.periodInProgress": {
    message: "В ход",
    description:
      "Tooltip note on the Income vs Expenses chart for the current month, which has not ended yet",
  },
  "page.overview.chartFlows": {
    message: "Потоци",
    description: "Disclosure label for the cash flow Sankey links table",
  },
  "page.overview.netWorthByMonth": {
    message: "Нетна стойност по месеци",
    description:
      "Caption of the Net Worth card's table view, one row per month",
  },
  "page.overview.netWorthMonth": {
    message: "Месец",
    description: "Column header for the month in the Net Worth table view",
  },
  ...buildDashboardTranslations({
    accountsDescriptionAt: "Салда на активи и пасиви към {date}",
    accountsDescriptionPeriodEnd:
      "Салда на активи и пасиви в края на избрания период",
    viewPeriodBalanceSheet: "Отвори баланса за този период",
    allWidgetsHidden:
      "Всички модули на таблото са скрити. Персонализирайте таблото, за да възстановите модул.",
    chartView: "Покажи диаграма",
    costBasis: "Цена на придобиване {amount}",
    customize: "Персонализиране",
    customizeDescription:
      "Изберете кои модули да се показват и ги подредете за тази книга.",
    financialPosition: "Финансова позиция",
    fromPreviousMonth: "спрямо предходния месец",
    ledgerNotes: "Бележки към книгата",
    moneyIn: "Входящи средства",
    moneyMovement: "Движение на средства",
    moneyOut: "Изходящи средства",
    moveDown: "Премести надолу",
    moveUp: "Премести нагоре",
    noMovement: "Няма движение на средства за този период.",
    nothingOwed: "Няма задължения",
    moreAccounts_one: "Още {count} сметка",
    moreAccounts_other: "Още {count} сметки",
    noRecentActivity: "Няма скорошни транзакции за текущите филтри.",
    recentActivity: "Скорошна активност",
    recentActivityError: "Скорошните транзакции не можаха да бъдат заредени.",
    resetLayout: "Нулирай подредбата",
    showWidget: "Покажи модул",
    tableView: "Покажи таблица",
    topSources: "Водещи източници",
    topSpending: "Най-големи разходи",
    unrealized: "Нереализирана разлика {amount}",
    atCostCount_one: "{count} по цена на придобиване (без цена)",
    atCostCount_other: "{count} по цена на придобиване (без цена)",
    holdingPrice: "Цена {date}",
    livePrice: "Цена на живо",
    noPrice: "Няма цена",
    notInTotalCount_one: "{count} извън общата сума",
    notInTotalCount_other: "{count} извън общата сума",
    notInTotalTag: "Не е в общата сума",
    atCostTag: "По цена на придобиване",
    priceNotUpdated: "Не е обновена",
    pricesNotUpdated_one: "{count} цена не е обновявана от {date}",
    pricesNotUpdated_other: "{count} цени не са обновявани от {date}",
    updatePrices: "Обнови цените",
    valuationDetails: "Подробности за оценката",
    valuedAtMarket: "По пазарна стойност",
    viewAll: "Виж всички",
    viewAllAccounts: "Виж всички сметки",
    dataThrough: "до {date}",
    shownMonth: "Показан месец",
    lastEntry: "Последен запис {date} ({ago})",
    readMore: "Прочетете още",
    monthsAverage_one: "Предходен месец",
    monthsAverage_other: "Средно за {count} месеца",
    aboveAverage: "с {percent} повече",
    belowAverage: "с {percent} по-малко",
  }),
  ...buildEmptyLedgerOverviewTranslations({
    "page.overview.emptyLedgerTitle": "Настройте счетоводната си книга",
    "page.overview.emptyLedgerDescription":
      "Започнете със сметка, след което добавете първия си запис.",
    "page.overview.emptyLedgerReadOnlyTitle": "Празна счетоводна книга",
    "page.overview.emptyLedgerReadOnlyDescription":
      "Тази книга все още няма дейност. Можете да разгледате сметките, журнала или изходния файл.",
    "page.overview.emptyLedgerOpenAccountStep": "Отворете сметка",
    "page.overview.emptyLedgerOpenAccountDescription":
      "Създайте сметката, която ще използвате за първата си транзакция.",
    "page.overview.emptyLedgerOpenAccountAction": "Отваряне на сметка",
    "page.overview.emptyLedgerAddEntryStep": "Добавете първия си запис",
    "page.overview.emptyLedgerAddEntryDescription":
      "Запишете транзакция в журнала или редактирайте директно Beancount файла.",
    "page.overview.emptyLedgerAddEntryAction": "Добавяне на първи запис",
    "page.overview.emptyLedgerEditFileAction": "Редактиране на файла",
    "page.overview.filteredEmptyTitle": "Няма дейност за текущите филтри",
    "page.overview.filteredEmptyDescription":
      "Няма съвпадения за избраното време, сметка или израз. Изчистете филтрите, за да видите пълния преглед.",
  }),
  "page.overview.cashFlow": {
    message: "Паричен поток",
    description: "Title for cash flow section",
  },
  "page.overview.loading": {
    message: "Зареждане на обобщени данни…",
    description: "Loading message for overview data",
  },
  "page.overview.cashFlowRolesPending": {
    message: "Зареждане на ролите на сметките…",
    description:
      "Pending state shown in the cash flow chart while account metadata (cash-flow-role declarations) is still loading",
  },
  "page.overview.cashFlowSavings": {
    message: "Към паричните средства",
    description:
      "Cash flow chart destination for what the period took in (income, borrowing, sales) beyond what it paid out, which stays as cash on hand; not a ledger account, and not the same as income less spending",
  },
  "page.overview.cashFlowShortfall": {
    message: "От паричните средства",
    description:
      "Cash flow chart source for what the period paid out (spending, investing, repaying debt) beyond what came in, drawn from cash already on hand; not a ledger account",
  },
  "page.overview.chartUnitScope": {
    message: "Сумите са показани в {unit}. Салдата в {others} не са включени.",
    description:
      "Note under an overview chart when the ledger holds balances in more than one unit. {unit} is the unit the chart is drawn in; {others} is a comma-separated list of the units it leaves out.",
  },
  "page.overview.chartUnitShown": {
    message: "Сумите са показани в {unit}.",
    description:
      "Note under a statement's hierarchy chart that holds no balance in the page's main currency, so it is drawn in another unit the section does hold. {unit} is that unit, such as IRAUSD or EUR.",
  },
  "page.overview.starButton.star": {
    message: "Звезда",
    description: "Button label to star a ledger",
  },
  "page.overview.starButton.starred": {
    message: "Със звезда",
    description: "Button label indicating the ledger is starred",
  },
};

export default bgOverview;
