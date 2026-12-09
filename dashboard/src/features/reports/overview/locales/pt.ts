import { buildDashboardTranslations } from "../dashboard-translations";
import { buildEmptyLedgerOverviewTranslations } from "../empty-ledger-translations";

export interface TranslationEntry {
  message: string;
  description: string;
}

const ptOverview: Record<string, TranslationEntry> = {
  "page.overview.periodInProgress": {
    message: "Em andamento",
    description:
      "Tooltip note on the Income vs Expenses chart for the current month, which has not ended yet",
  },
  "page.overview.chartFlows": {
    message: "Fluxos",
    description: "Disclosure label for the cash flow Sankey links table",
  },
  "page.overview.netWorthByMonth": {
    message: "Patrimônio líquido por mês",
    description:
      "Caption of the Net Worth card's table view, one row per month",
  },
  "page.overview.netWorthMonth": {
    message: "Mês",
    description: "Column header for the month in the Net Worth table view",
  },
  ...buildDashboardTranslations({
    accountsDescriptionAt: "Saldos de ativos e passivos em {date}",
    accountsDescriptionPeriodEnd:
      "Saldos de ativos e passivos no fim do período selecionado",
    viewPeriodBalanceSheet: "Abrir o balanço deste período",
    allWidgetsHidden:
      "Todos os módulos do painel estão ocultos. Personalize o painel para restaurar um.",
    chartView: "Mostrar gráfico",
    costBasis: "Custo de aquisição {amount}",
    customize: "Personalizar",
    customizeDescription:
      "Escolha os módulos exibidos e organize-os para este livro-razão.",
    financialPosition: "Posição financeira",
    fromPreviousMonth: "desde o mês anterior",
    ledgerNotes: "Notas do livro-razão",
    moneyIn: "Entradas",
    moneyMovement: "Movimentação de dinheiro",
    moneyOut: "Saídas",
    moveDown: "Mover para baixo",
    moveUp: "Mover para cima",
    noMovement: "Não houve movimentação de dinheiro neste período.",
    nothingOwed: "Sem dívidas",
    moreAccounts_one: "Mais {count} conta",
    moreAccounts_many: "Mais {count} contas",
    moreAccounts_other: "Mais {count} contas",
    noRecentActivity:
      "Nenhuma transação recente corresponde aos filtros atuais.",
    recentActivity: "Atividade recente",
    recentActivityError: "Não foi possível carregar as transações recentes.",
    resetLayout: "Redefinir layout",
    showWidget: "Mostrar módulo",
    tableView: "Mostrar tabela",
    topSources: "Principais fontes",
    topSpending: "Maiores despesas",
    unrealized: "Não realizado {amount}",
    atCostCount_one: "{count} ao custo (sem preço)",
    atCostCount_many: "{count} ao custo (sem preço)",
    atCostCount_other: "{count} ao custo (sem preço)",
    holdingPrice: "Preço {date}",
    livePrice: "Preço ao vivo",
    noPrice: "Sem preço",
    notInTotalCount_one: "{count} fora do total",
    notInTotalCount_many: "{count} fora do total",
    notInTotalCount_other: "{count} fora do total",
    notInTotalTag: "Fora do total",
    atCostTag: "Ao custo",
    priceNotUpdated: "Não atualizado",
    pricesNotUpdated_one: "{count} preço sem atualização desde {date}",
    pricesNotUpdated_many: "{count} preços sem atualização desde {date}",
    pricesNotUpdated_other: "{count} preços sem atualização desde {date}",
    updatePrices: "Atualizar preços",
    valuationDetails: "Detalhes da avaliação",
    valuedAtMarket: "Ao valor de mercado",
    viewAll: "Ver tudo",
    viewAllAccounts: "Ver todas as contas",
    dataThrough: "até {date}",
    shownMonth: "Mês exibido",
    lastEntry: "Último lançamento em {date} ({ago})",
    readMore: "Ler mais",
    monthsAverage_one: "Mês anterior",
    monthsAverage_many: "Média de {count} meses",
    monthsAverage_other: "Média de {count} meses",
    aboveAverage: "{percent} acima",
    belowAverage: "{percent} abaixo",
  }),
  ...buildEmptyLedgerOverviewTranslations({
    "page.overview.emptyLedgerTitle": "Configure seu livro-razão",
    "page.overview.emptyLedgerDescription":
      "Comece com uma conta e depois adicione seu primeiro lançamento.",
    "page.overview.emptyLedgerReadOnlyTitle": "Livro-razão vazio",
    "page.overview.emptyLedgerReadOnlyDescription":
      "Este livro-razão ainda não tem atividade. Você pode ver as contas, o diário ou o arquivo de origem.",
    "page.overview.emptyLedgerOpenAccountStep": "Abra uma conta",
    "page.overview.emptyLedgerOpenAccountDescription":
      "Crie a conta que será usada na sua primeira transação.",
    "page.overview.emptyLedgerOpenAccountAction": "Abrir uma conta",
    "page.overview.emptyLedgerAddEntryStep": "Adicione seu primeiro lançamento",
    "page.overview.emptyLedgerAddEntryDescription":
      "Registre uma transação no diário ou edite diretamente o arquivo Beancount.",
    "page.overview.emptyLedgerAddEntryAction": "Adicionar primeiro lançamento",
    "page.overview.emptyLedgerEditFileAction": "Editar arquivo do livro-razão",
    "page.overview.filteredEmptyTitle":
      "Nenhuma atividade para os filtros atuais",
    "page.overview.filteredEmptyDescription":
      "Nada corresponde ao tempo, conta ou expressão selecionados. Limpe os filtros para ver a visão geral completa.",
  }),
  "page.overview.cashFlow": {
    message: "Fluxo de caixa",
    description: "Title for cash flow section",
  },
  "page.overview.loading": {
    message: "Carregando dados da visão geral…",
    description: "Loading message for overview data",
  },
  "page.overview.cashFlowRolesPending": {
    message: "Carregando as funções das contas…",
    description:
      "Pending state shown in the cash flow chart while account metadata (cash-flow-role declarations) is still loading",
  },
  "page.overview.cashFlowSavings": {
    message: "Para o caixa",
    description:
      "Cash flow chart destination for what the period took in (income, borrowing, sales) beyond what it paid out, which stays as cash on hand; not a ledger account, and not the same as income less spending",
  },
  "page.overview.cashFlowShortfall": {
    message: "Do caixa",
    description:
      "Cash flow chart source for what the period paid out (spending, investing, repaying debt) beyond what came in, drawn from cash already on hand; not a ledger account",
  },
  "page.overview.chartUnitScope": {
    message:
      "Os valores são apresentados em {unit}. Os saldos em {others} não estão incluídos.",
    description:
      "Note under an overview chart when the ledger holds balances in more than one unit. {unit} is the unit the chart is drawn in; {others} is a comma-separated list of the units it leaves out.",
  },
  "page.overview.chartUnitShown": {
    message: "Os valores são apresentados em {unit}.",
    description:
      "Note under a statement's hierarchy chart that holds no balance in the page's main currency, so it is drawn in another unit the section does hold. {unit} is that unit, such as IRAUSD or EUR.",
  },
  "page.overview.starButton.star": {
    message: "Estrela",
    description: "Button label to star a ledger",
  },
  "page.overview.starButton.starred": {
    message: "Com estrela",
    description: "Button label indicating the ledger is starred",
  },
};

export default ptOverview;
