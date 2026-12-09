import { buildDashboardTranslations } from "../dashboard-translations";
import { buildEmptyLedgerOverviewTranslations } from "../empty-ledger-translations";

export interface TranslationEntry {
  message: string;
  description: string;
}

const esOverview: Record<string, TranslationEntry> = {
  "page.overview.periodInProgress": {
    message: "En curso",
    description:
      "Tooltip note on the Income vs Expenses chart for the current month, which has not ended yet",
  },
  "page.overview.chartFlows": {
    message: "Flujos",
    description: "Disclosure label for the cash flow Sankey links table",
  },
  "page.overview.netWorthByMonth": {
    message: "Patrimonio neto por mes",
    description:
      "Caption of the Net Worth card's table view, one row per month",
  },
  "page.overview.netWorthMonth": {
    message: "Mes",
    description: "Column header for the month in the Net Worth table view",
  },
  ...buildDashboardTranslations({
    accountsDescriptionAt: "Saldos de activos y pasivos al {date}",
    accountsDescriptionPeriodEnd:
      "Saldos de activos y pasivos al final del periodo seleccionado",
    viewPeriodBalanceSheet: "Abrir el balance de este periodo",
    allWidgetsHidden:
      "Todos los módulos del panel están ocultos. Personaliza el panel para restaurar uno.",
    chartView: "Mostrar gráfico",
    costBasis: "Base de costo {amount}",
    customize: "Personalizar",
    customizeDescription:
      "Elige qué módulos aparecen y ordénalos para este libro.",
    financialPosition: "Posición financiera",
    fromPreviousMonth: "desde el mes anterior",
    ledgerNotes: "Notas del libro",
    moneyIn: "Entradas de dinero",
    moneyMovement: "Movimiento de dinero",
    moneyOut: "Salidas de dinero",
    moveDown: "Mover abajo",
    moveUp: "Mover arriba",
    noMovement: "No hay movimiento de dinero en este período.",
    nothingOwed: "Sin deudas",
    moreAccounts_one: "{count} cuenta más",
    moreAccounts_many: "{count} cuentas más",
    moreAccounts_other: "{count} cuentas más",
    noRecentActivity:
      "Ninguna transacción reciente coincide con los filtros actuales.",
    recentActivity: "Actividad reciente",
    recentActivityError: "No se pudieron cargar las transacciones recientes.",
    resetLayout: "Restablecer diseño",
    showWidget: "Mostrar módulo",
    tableView: "Mostrar tabla",
    topSources: "Fuentes principales",
    topSpending: "Mayores gastos",
    unrealized: "No realizado {amount}",
    atCostCount_one: "{count} al costo (sin precio)",
    atCostCount_many: "{count} al costo (sin precio)",
    atCostCount_other: "{count} al costo (sin precio)",
    holdingPrice: "Precio {date}",
    livePrice: "Precio en vivo",
    noPrice: "Sin precio",
    notInTotalCount_one: "{count} fuera del total",
    notInTotalCount_many: "{count} fuera del total",
    notInTotalCount_other: "{count} fuera del total",
    notInTotalTag: "Fuera del total",
    atCostTag: "Al costo",
    priceNotUpdated: "Sin actualizar",
    pricesNotUpdated_one: "{count} precio sin actualizar desde el {date}",
    pricesNotUpdated_many: "{count} precios sin actualizar desde el {date}",
    pricesNotUpdated_other: "{count} precios sin actualizar desde el {date}",
    updatePrices: "Actualizar precios",
    valuationDetails: "Detalles de la valoración",
    valuedAtMarket: "A valor de mercado",
    viewAll: "Ver todo",
    viewAllAccounts: "Ver todas las cuentas",
    dataThrough: "hasta el {date}",
    shownMonth: "Mes mostrado",
    lastEntry: "Último asiento: {date} ({ago})",
    readMore: "Leer más",
    monthsAverage_one: "Mes anterior",
    monthsAverage_many: "Promedio de {count} meses",
    monthsAverage_other: "Promedio de {count} meses",
    aboveAverage: "{percent} por encima",
    belowAverage: "{percent} por debajo",
  }),
  ...buildEmptyLedgerOverviewTranslations({
    "page.overview.emptyLedgerTitle": "Configura tu libro mayor",
    "page.overview.emptyLedgerDescription":
      "Empieza con una cuenta y después añade tu primer asiento.",
    "page.overview.emptyLedgerReadOnlyTitle": "Libro mayor vacío",
    "page.overview.emptyLedgerReadOnlyDescription":
      "Este libro mayor aún no tiene actividad. Puedes ver sus cuentas, diario o archivo fuente.",
    "page.overview.emptyLedgerOpenAccountStep": "Abre una cuenta",
    "page.overview.emptyLedgerOpenAccountDescription":
      "Crea la cuenta que usarás para tu primera transacción.",
    "page.overview.emptyLedgerOpenAccountAction": "Abrir una cuenta",
    "page.overview.emptyLedgerAddEntryStep": "Añade tu primer asiento",
    "page.overview.emptyLedgerAddEntryDescription":
      "Registra una transacción en el diario o edita directamente el archivo Beancount.",
    "page.overview.emptyLedgerAddEntryAction": "Añadir primer asiento",
    "page.overview.emptyLedgerEditFileAction": "Editar archivo del libro",
    "page.overview.filteredEmptyTitle":
      "Sin actividad con los filtros actuales",
    "page.overview.filteredEmptyDescription":
      "Nada coincide con el tiempo, la cuenta o la expresión seleccionados. Borra los filtros para ver el resumen completo.",
  }),
  "page.overview.cashFlow": {
    message: "Flujo de caja",
    description: "Title for cash flow section",
  },
  "page.overview.loading": {
    message: "Cargando datos generales...",
    description: "Loading message for overview data",
  },
  "page.overview.cashFlowRolesPending": {
    message: "Cargando los roles de las cuentas…",
    description:
      "Pending state shown in the cash flow chart while account metadata (cash-flow-role declarations) is still loading",
  },
  "page.overview.cashFlowSavings": {
    message: "Al efectivo",
    description:
      "Cash flow chart destination for what the period took in (income, borrowing, sales) beyond what it paid out, which stays as cash on hand; not a ledger account, and not the same as income less spending",
  },
  "page.overview.cashFlowShortfall": {
    message: "Del efectivo",
    description:
      "Cash flow chart source for what the period paid out (spending, investing, repaying debt) beyond what came in, drawn from cash already on hand; not a ledger account",
  },
  "page.overview.chartUnitScope": {
    message:
      "Los importes se muestran en {unit}. Los saldos en {others} no están incluidos.",
    description:
      "Note under an overview chart when the ledger holds balances in more than one unit. {unit} is the unit the chart is drawn in; {others} is a comma-separated list of the units it leaves out.",
  },
  "page.overview.chartUnitShown": {
    message: "Los importes se muestran en {unit}.",
    description:
      "Note under a statement's hierarchy chart that holds no balance in the page's main currency, so it is drawn in another unit the section does hold. {unit} is that unit, such as IRAUSD or EUR.",
  },
  "page.overview.starButton.star": {
    message: "Estrella",
    description: "Button label to star a ledger",
  },
  "page.overview.starButton.starred": {
    message: "Con estrella",
    description: "Button label indicating the ledger is starred",
  },
};

export default esOverview;
