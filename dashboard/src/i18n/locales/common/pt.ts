export interface TranslationEntry {
  message: string;
  description: string;
}

const ptCommon: Record<string, TranslationEntry> = {
  "common.filteredTransactions_one": {
    message: "{shown} de {count} transação",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_many": {
    message: "{shown} de {count} transações",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_other": {
    message: "{shown} de {count} transações",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.moreItemsLoaded_one": {
    message: "Mais {count} item carregado",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_many": {
    message: "Mais {count} itens carregados",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_other": {
    message: "Mais {count} itens carregados",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.noMoreResults": {
    message: "Não há mais resultados",
    description: "Visible end-of-list feedback after all results have loaded",
  },
  "common.showingResultsRange": {
    message: "A mostrar {first}–{last} de {total}",
    description: "Current pagination range and total result count",
  },

  "common.writeAccess.signIn": {
    message: "Entrar",
    description: "Link to sign in from a write-only page",
  },
  "common.accountColumn": {
    message: "Conta",
    description: "Table column header for account names",
  },
  "common.actions": {
    message: "Ações",
    description: "Table header for actions column",
  },
  "common.back": {
    message: "Voltar",
    description: "Button label to go back to previous page",
  },
  "common.bankAlsoConnected": {
    message:
      "{institution} também está conectado a {ledgers}. Lá a conexão também pode parar e exigir que você entre novamente. Nada é excluído lá.",
    description:
      "Follows the question before a bank is disconnected or a ledger is deleted, which ends the user's connection to that bank. The same user has connected the same bank to other ledgers, and some banks then end those connections too; it is not known whether this one does - interpolation: {institution} is the bank's name, {ledgers} a list of one or more ledger names",
  },
  "common.beancountLogo": {
    message: "Logo do Beancount",
    description: "Alt text for Beancount logo",
  },
  "common.cancel": {
    message: "Cancelar",
    description: "Button label to cancel action",
  },
  "common.clearInput": {
    message: "Limpar",
    description: "Aria label for clear input button",
  },
  "common.closeDialog": {
    message: "Fechar",
    description: "Screen reader label for close dialog button",
  },
  "common.closeMessage": {
    message: "Fechar mensagem",
    description:
      "Screen reader label for the button that closes a toast message",
  },
  "common.collaboratorsLimit": {
    message: "Limite de colaboradores",
    description: "Title for collaborator limit information",
  },
  "common.collaboratorsLimitReached": {
    message: "Limite de colaboradores atingido",
    description: "Title when collaborator limit is reached",
  },
  "common.collaboratorsUsage_many": {
    message: "{used} de {max} colaboradores",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.collaboratorsUsage_one": {
    message: "{used} de {max} colaborador",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.collaboratorsUsage_other": {
    message: "{used} de {max} colaboradores",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.copied": {
    message: "Copiado",
    description: "Status message indicating content was copied",
  },
  "common.copy": {
    message: "Copiar",
    description: "Button label to copy content",
  },
  "common.delete": {
    message: "Excluir",
    description: "Button label to delete item",
  },
  "common.directives": {
    message: "diretivas",
    description:
      "Unit label for beancount directive count (e.g. '842 / 1000 directives')",
  },
  "common.directivesLimitApproaching": {
    message: "Você está se aproximando do limite do seu plano gratuito",
    description:
      "Secondary text shown when a ledger's directive usage is between 90% and 100% of the free-tier limit",
  },
  "common.directivesLimitReached": {
    message: "Limite do plano gratuito atingido",
    description:
      "Secondary text shown when a ledger's directive usage is at or over the free-tier limit",
  },
  "common.edit": {
    message: "Editar",
    description: "Button label to edit item",
  },
  "common.editorFailedToLoad": {
    message:
      "Não foi possível carregar o editor. Recarregue a página para tentar novamente.",
    description:
      "Message shown when editor initialization fails, with page reload as recovery",
  },
  "common.errorDescription": {
    message:
      "Encontramos um erro inesperado. Por favor, tente novamente ou volte para a página anterior.",
    description: "Error page description",
  },
  "common.errorDetails": {
    message: "Detalhes do erro",
    description: "Label for expandable error details section",
  },
  "common.errorOccurred": {
    message: "Ocorreu um erro",
    description: "Generic error message for error pages",
  },
  "common.errorTitle": {
    message: "Algo deu errado",
    description: "Error page title",
  },
  "common.failedToLoadData": {
    message: "Falha ao carregar dados",
    description: "Error title when data fails to load",
  },
  "common.failedToLoadLedger": {
    message: "Falha ao carregar o livro-razão",
    description: "Error title when ledger fails to load",
  },
  "common.goBack": {
    message: "Voltar",
    description: "Button text to go back to previous page",
  },
  "common.goHome": {
    message: "Ir para início",
    description: "Button text to return to home page",
  },
  "common.goToNextPage": {
    message: "Ir para a próxima página",
    description: "Aria label for next page button",
  },
  "common.goToPreviousPage": {
    message: "Ir para a página anterior",
    description: "Aria label for previous page button",
  },
  "common.import": {
    message: "Importar",
    description: "Label for import dropdown button",
  },
  "common.manualImport": {
    message: "Adicionar entrada",
    description: "Label for add entry menu item (opens new entry dialog)",
  },
  "common.manualImportDesc": {
    message: "Transação, saldo ou nota",
    description: "Description for add entry menu item",
  },
  "common.smartImport": {
    message: "Importação inteligente",
    description: "Label for smart import menu item (navigates to import page)",
  },
  "common.smartImportDesc": {
    message: "Extratos bancários, CSV, PDF ou digitalizações",
    description: "Description for smart import menu item",
  },
  "common.linkImport": {
    message: "Conectar banco",
    description:
      "Label for link account menu item (navigates to Plaid bank linking page)",
  },
  "common.linkImportDesc": {
    message: "Sincronizar transações automaticamente",
    description:
      "Description for link account menu item, emphasizing automatic sync via Plaid vs. manual/file import",
  },
  "common.uploadReceipt": {
    message: "Carregar recibo",
    description:
      "Label for upload receipt menu item (navigates to receipt page)",
  },
  "common.uploadReceiptDesc": {
    message: "Digitalizar recibo com IA",
    description: "Description for upload receipt menu item",
  },
  "common.invalidParameters": {
    message: "Parâmetros de URL inválidos",
    description: "Title for validation error page",
  },
  "common.invalidParametersDescription": {
    message:
      "Os parâmetros de URL fornecidos não são válidos. Por favor, verifique o link e tente novamente.",
    description: "Description for validation error page",
  },
  "common.ledgerNavigation": {
    message: "Razão",
    description: "Accessible name for the ledger sidebar navigation landmark",
  },
  "common.ledgerSettings": {
    message: "Configurações do livro",
    description:
      "Navigation label for ledger-specific settings page in sidebar",
  },
  "common.ledgersLimit": {
    message: "Limite de livros",
    description: "Title for ledger limit information",
  },
  "common.ledgersLimitReached": {
    message: "Limite de livros atingido",
    description: "Title when ledger limit is reached",
  },
  "common.ledgersUsage_many": {
    message: "{used} de {max} livros",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_one": {
    message: "{used} de {max} livro",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_other": {
    message: "{used} de {max} livros",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.loading": {
    message: "carregando...",
    description: "Loading state message",
  },
  "common.loadingData": {
    message: "Carregando dados...",
    description: "Generic loading state message",
  },
  "common.morePages": {
    message: "Mais páginas",
    description: "Screen reader label for pagination ellipsis",
  },
  "common.nearLimit": {
    message: "perto do limite",
    description: "Indicator that user is close to their limit",
  },
  "common.networkConnectionFailed": {
    message: "Falha na conexão de rede",
    description: "Error title when network connection fails",
  },
  "common.networkErrorDescription": {
    message:
      "Não foi possível conectar ao servidor. Verifique sua conexão com a Internet e tente novamente.",
    description: "Detailed description of network error",
  },
  "common.next": {
    message: "Próximo",
    description: "Button label to proceed to next step",
  },
  "common.nextPage": {
    message: "Próximo",
    description: "Text label for next page button",
  },
  "common.noDataFound": {
    message: "Nenhum dado encontrado.",
    description: "Message when no data is available",
  },
  "common.notifications": {
    message: "Notificações",
    description:
      "Accessible name of the region every toast notification appears in; its keyboard shortcut (alt+T) is appended after it",
  },
  "common.noResultsFound": {
    message: "Nenhum resultado encontrado.",
    description: "Message when search returns no results",
  },
  "common.otherColumn": {
    message: "Outro",
    description: "Table column header for other currencies/amounts",
  },
  "common.authorizationLinkInvalid": {
    message: "Link de início de sessão incompleto",
    description:
      "Title of the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.authorizationLinkInvalidDescription": {
    message:
      "Faltam informações neste link de autorização ou ele expirou. Comece novamente pelo aplicativo ou serviço que o trouxe aqui.",
    description:
      "Explanation on the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.attachmentUnavailable": {
    message: "Anexo indisponível",
    description:
      "Title of the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.attachmentUnavailableDescription": {
    message:
      "Este arquivo não está no livro ou você não tem acesso a ele. Abra o livro para encontrar os anexos atuais.",
    description:
      "Explanation on the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.pageNotFound": {
    message: "Página não encontrada",
    description: "Title for 404 page",
  },
  "common.pageNotFoundDescription": {
    message:
      "A página que você procura não existe ou foi movida para outro local.",
    description: "Description for 404 page",
  },
  "common.paginationNav": {
    message: "paginação",
    description: "Aria label for pagination navigation",
  },
  "common.previous": {
    message: "Anterior",
    description: "Text label for previous page button",
  },
  "common.relatedPages": {
    message: "Páginas relacionadas",
    description: "Aria label for related pages navigation",
  },
  "common.save": {
    message: "Salvar",
    description: "Button label to save changes",
  },
  "common.saving": {
    message: "Salvando...",
    description: "Saving state message",
  },
  "common.seeAlso": {
    message: "Páginas relacionadas",
    description: "Heading for related pages navigation section",
  },
  "common.selectAView": {
    message: "Selecionar uma visualização",
    description: "Placeholder for responsive tab trigger",
  },
  "common.dashboardNavigation": {
    message: "Painel",
    description:
      "Accessible name for the dashboard sidebar navigation landmark",
  },
  "common.dateInputFormat": {
    message: "Informe uma data como {pattern} ou {iso}",
    description:
      "Tooltip on date inputs naming the accepted formats. {pattern} is the active language's date order and {iso} is the ISO fallback.",
  },
  "common.selectDate": {
    message: "Selecionar data",
    description: "Screen reader label for date picker button",
  },
  "common.userMenu": {
    message: "Menu do usuário",
    description: "Accessible name for the user account menu trigger",
  },
  "common.settings": {
    message: "Configurações",
    description: "Navigation label for settings page",
  },
  "common.sidebar": {
    message: "Barra lateral",
    description: "Title for sidebar",
  },
  "common.sidebarDescription": {
    message: "Exibe a barra lateral móvel.",
    description: "Description of mobile sidebar for screen readers",
  },
  "common.skipToContent": {
    message: "Ir para o conteúdo principal",
    description:
      "Skip link that moves keyboard focus past the primary sidebar into the main content region",
  },
  "common.stars": {
    message: "Estrelas",
    description: "Navigation label for starred ledgers page",
  },
  "common.status": {
    message: "Status",
    description: "Table column header for status",
  },
  "common.toggleAccountChildren": {
    message: "Alternar filhos de {account}",
    description:
      "Accessible name for statement hierarchy expand/collapse buttons",
  },
  "common.toggleSidebar": {
    message: "Alternar barra lateral",
    description: "Tooltip for toggle sidebar button",
  },
  "common.tryAgain": {
    message: "Tentar novamente",
    description: "Button to retry failed action",
  },
  "common.unexpectedError": {
    message: "Ocorreu um erro inesperado ao carregar o livro-razão.",
    description: "Generic unexpected error message",
  },
  "common.unknown": {
    message: "Desconhecido",
    description: "Placeholder for unknown or missing values",
  },
  "common.updating": {
    message: "atualizando...",
    description: "Updating state message",
  },
  "common.upgradeToPro": {
    message: "Fazer upgrade para o Pro",
    description:
      "Short CTA button shown in the sidebar directive-usage indicator once a ledger is approaching or over its free-tier directive limit",
  },
  "common.billedTwiceAppStore": {
    message:
      "Você está pagando duas vezes: pela Stripe e pela App Store. Cancele uma em Faturamento ou no seu iPhone ou iPad.",
    description:
      "Banner: an account billed by Stripe and the App Store at once",
  },
  "common.billedTwiceGooglePlay": {
    message:
      "Você está pagando duas vezes: pela Stripe e pelo Google Play. Cancele uma em Faturamento ou no Google Play.",
    description: "Banner: an account billed by Stripe and Google Play at once",
  },
  "common.billedTwiceByStores": {
    message:
      "Você está pagando duas vezes: duas assinaturas de loja estão sendo renovadas. Cancele uma onde a comprou.",
    description: "Banner: an account with two store subscriptions renewing",
  },
  "common.googlePlayPaymentProblem": {
    message:
      "O Google Play não conseguiu cobrar este plano. Atualize sua forma de pagamento para mantê-lo.",
    description: "Banner: Google Play could not collect a renewal",
  },
  "common.upgradeInIosApp": {
    message: "Atualize no app para iOS",
    description: "Where an App Store subscriber upgrades",
  },
  "common.upgradeInAndroidApp": {
    message: "Atualize no app para Android",
    description: "Where a Google Play subscriber upgrades",
  },
  "common.ownerCanRaiseLimit": {
    message: "Apenas o proprietário deste livro pode aumentar este limite.",
    description: "A collaborator at a limit only the ledger owner can raise",
  },
  "common.ledgerSize": {
    message: "Tamanho do livro",
    description:
      "Label in the sidebar usage card: the space the open ledger's files take, attached documents included",
  },
  "common.ledgerSizeUsage": {
    message: "{used} de {limit}",
    description:
      "The open ledger's size against the limit its owner's plan sets, in the sidebar usage card, e.g. '12.3 MB of 100 MB'. {used} and {limit} are sizes already written with their units",
  },
  "common.ledgerSizeLimitApproaching": {
    message: "Você está se aproximando do limite de tamanho deste livro",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size is between 90% and 100% of the plan's size limit",
  },
  "common.ledgerSizeLimitReached": {
    message:
      "Este livro atingiu o limite de tamanho. Excluir arquivos ou lançamentos libera espaço.",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size has reached the plan's size limit",
  },
  "common.upgradeForSpace": {
    message: "Obter mais espaço",
    description:
      "Short button in the sidebar usage card that opens Billing on the next plan, whose ledgers may be larger",
  },
  "common.ownerLedgerSizeLimit": {
    message:
      "Este livro está perto do limite de tamanho do proprietário ({limit}). Excluir arquivos ou lançamentos libera espaço; apenas o proprietário pode aumentar o limite.",
    description:
      "A collaborator, in the sidebar usage card, when the ledger is at 90% or more of the size limit its owner's plan sets. {limit} is a size such as '100 MB'",
  },
  "common.upgradeToUnlock": {
    message: "Atualizar para desbloquear",
    description: "Button text to upgrade subscription",
  },
  "common.userEmailFallback": {
    message: "usuario@exemplo.com",
    description: "Fallback email when user email is not available",
  },
  "common.userFallback": {
    message: "Usuário",
    description: "Fallback username when user data is not available",
  },
  "common.download": {
    message: "Baixar",
    description: "Auto-generated from code usage",
  },
  "common.downloadFailed": {
    message: "Não foi possível baixar o arquivo. Tente novamente.",
    description:
      "Error shown when the browser could not generate a file download",
  },
  "common.moreActions": {
    message: "Mais ações",
    description: "Label for dropdown menu with additional actions",
  },
  "common.learnMore": {
    message: "Saiba mais",
    description: "Link text to learn more about a topic",
  },
  "common.pageDescription.account": {
    message:
      "Visualize informações detalhadas da conta para {ledgerName}. Analise transações, saldos e histórico da conta.",
    description: "Description for account page",
  },
  "common.pageDescription.ask": {
    message:
      "Consulte saldos, analise transações ou anexe recibos e extratos (PDF, CSV, imagens) para atualizar {ledgerName}.",
    description: "Description for AI ask page",
  },
  "common.pageDescription.balanceSheet": {
    message:
      "Visualize o balanço patrimonial de {ledgerName}. Analise ativos, passivos e patrimônio líquido em qualquer momento.",
    description: "Description for balance sheet page",
  },
  "common.pageDescription.cashFlow": {
    message:
      "Veja a demonstração do fluxo de caixa de {ledgerName}. Acompanhe os movimentos de caixa operacionais, de investimento e de financiamento ao longo do tempo.",
    description: "Description for cash flow page",
  },
  "common.pageDescription.commodities": {
    message:
      "Veja os pares de preços registrados em {ledgerName} e o histórico de taxas de câmbio de cada um.",
    description: "Description for commodities page",
  },
  "common.pageDescription.documents": {
    message:
      "Navegue por documentos anexados às transações em {ledgerName}. Visualize recibos, faturas e documentação de suporte.",
    description: "Description for documents page",
  },
  "common.pageDescription.errors": {
    message:
      "Visualize erros de análise e validação em {ledgerName}. Corrija problemas para garantir relatórios financeiros precisos.",
    description: "Description for errors page",
  },
  "common.pageDescription.events": {
    message:
      "Visualize as diretivas de evento registradas em {ledgerName}. Cada entrada tem uma data, um tipo e uma descrição — por exemplo, uma mudança de local ou de empregador.",
    description: "Description for events page",
  },
  "common.pageDescription.holdings": {
    message:
      "Analise suas participações e portfólio atuais em {ledgerName}. Visualize alocação de ativos, valores de mercado e ganhos não realizados.",
    description: "Description for holdings page",
  },
  "common.pageDescription.import": {
    message:
      "Adicione transações a {ledgerName} a partir de extratos bancários ou recibos. Suporta CSV, PDF, OFX e imagens até 10 MB.",
    description: "Description for import page",
  },
  "common.pageDescription.incomeStatement": {
    message:
      "Visualize receitas e despesas de {ledgerName}. Acompanhe receitas, custos e rentabilidade ao longo do tempo.",
    description: "Description for income statement page",
  },
  "common.pageDescription.overview": {
    message:
      "Painel financeiro para {ledgerName}. Visualize saldos de contas, tendências de patrimônio líquido e resumos de receitas/despesas.",
    description: "Description for overview page",
  },
  "common.pageDescription.query": {
    message:
      "Execute consultas BQL (Beancount Query Language) em {ledgerName}. Filtre e analise seus dados financeiros com sintaxe semelhante a SQL.",
    description: "Description for query page",
  },
  "common.pageDescription.settings": {
    message:
      "Configure ajustes para {ledgerName}. Gerencie o nome, a descrição, a visibilidade e os colaboradores do livro-razão.",
    description: "Description for settings page",
  },
  "common.pageDescription.statistics": {
    message:
      "Visualize estatísticas do livro-razão para {ledgerName}. Analise contagens de transações, uso de contas e métricas de qualidade de dados.",
    description: "Description for statistics page",
  },
  "common.pageDescription.trialBalance": {
    message:
      "Visualize o balancete de verificação de {ledgerName}. Verifique se os débitos equivalem aos créditos em todas as contas.",
    description: "Description for trial balance page",
  },
  "common.postings": {
    message: "Lançamentos",
    description: "Auto-generated from code usage",
  },
  "common.relatedLinks.balanceSheet": {
    message: "Balanço patrimonial",
    description: "Link label for balance sheet page",
  },
  "common.relatedLinks.cashFlow": {
    message: "Fluxo de caixa",
    description: "Link label for cash flow page",
  },
  "common.relatedLinks.commodities": {
    message: "Commodities",
    description: "Link label for commodities page",
  },
  "common.relatedLinks.documents": {
    message: "Documentos",
    description: "Link label for documents page",
  },
  "common.relatedLinks.errors": {
    message: "Erros",
    description: "Link label for errors page",
  },
  "common.relatedLinks.events": {
    message: "Eventos",
    description: "Link label for events page",
  },
  "common.relatedLinks.files": {
    message: "Arquivos",
    description: "Link label for files page",
  },
  "common.relatedLinks.holdings": {
    message: "Participações",
    description: "Link label for holdings page",
  },
  "common.relatedLinks.import": {
    message: "Importar",
    description: "Link label for import page",
  },
  "common.relatedLinks.incomeStatement": {
    message: "Demonstração de resultados",
    description: "Link label for income statement page",
  },
  "common.relatedLinks.journal": {
    message: "Diário",
    description: "Link label for journal page",
  },
  "common.relatedLinks.overview": {
    message: "Visão geral",
    description: "Link label for overview page",
  },
  "common.relatedLinks.query": {
    message: "Consulta",
    description: "Link label for query page",
  },
  "common.relatedLinks.statistics": {
    message: "Estatísticas",
    description: "Link label for statistics page",
  },
  "common.relatedLinks.trialBalance": {
    message: "Balancete",
    description: "Link label for trial balance page",
  },
  "common.relatedLinks.versionHistory": {
    message: "Histórico de versões",
    description: "Link label for version history page",
  },
  "common.results": {
    message: "Resultados",
    description: "Auto-generated from code usage",
  },
  "common.success": {
    message: "Sucesso",
    description: "Auto-generated from code usage",
  },
  "common.assets": {
    message: "Ativos",
    description: "Assets category in accounting",
  },
  "component.conversionSelect.atCost": {
    message: "Ao custo",
    description: "Conversion option for cost-based display",
  },
  "component.conversionSelect.atMarketValue": {
    message: "Ao valor de mercado",
    description: "Conversion option for market value display",
  },
  "common.reports": {
    message: "Relatórios",
    description: "Navigation group label for financial reports",
  },
  "common.advanced": {
    message: "Avançado",
    description: "Navigation group label for advanced ledger tools",
  },
  "common.helpAndSupport": {
    message: "Ajuda e suporte",
    description: "Accessible label for the help and support menu",
  },
  "common.helpCenter": {
    message: "Central de ajuda",
    description: "Menu item linking to product documentation",
  },
  "common.helpCenterDescription": {
    message: "Consulte guias e documentação",
    description: "Description for the help center menu item",
  },
  "common.communitySupport": {
    message: "Suporte da comunidade",
    description: "Menu item linking to the community support channel",
  },
  "common.communitySupportDescription": {
    message: "Pergunte à comunidade no Telegram",
    description: "Description for the community support menu item",
  },
  "common.requestFeature": {
    message: "Sugerir um recurso",
    description: "Menu item linking to the feature request page on GitHub",
  },
  "common.requestFeatureDescription": {
    message: "Compartilhe ideias ou relate bugs no GitHub",
    description: "Description for the request a feature menu item",
  },
  "common.balanceSheet": {
    message: "Balanço patrimonial",
    description: "Navigation label for balance sheet financial report",
  },
  "component.searchControls.filters": {
    message: "Filtros",
    description: "Button that opens reporting filters on narrow layouts",
  },
  "component.searchControls.done": {
    message: "Concluído",
    description:
      "Button at the foot of the phone filter sheet: filters apply as they are chosen, so this returns to the results",
  },
  "component.searchControls.filtersTitle": {
    message: "Filtros",
    description: "Title of the narrow reporting filters sheet",
  },
  "component.searchControls.filtersDescription": {
    message: "Altere o período, a conta ou o payee/tag desta página.",
    description: "Description under the narrow filters sheet title",
  },
  "component.searchControls.clearAll": {
    message: "Limpar tudo",
    description: "Button text to clear all filters",
  },
  "component.conversionSelect.convertedTo": {
    message: "Convertido para",
    description: "Prefix for currency conversion option",
  },
  "component.intervalSelect.daily": {
    message: "Diário",
    description: "Daily interval option",
  },
  "common.equity": {
    message: "Patrimônio líquido",
    description: "Equity category in accounting",
  },
  "component.errorState.title": {
    message: "Erro ao carregar dados",
    description: "Error message when data fails to load",
  },
  "common.expenses": {
    message: "Despesas",
    description: "Expenses category in accounting",
  },
  "component.searchControls.failedToLoad": {
    message: "Falha ao carregar opções de filtro",
    description: "Error message when filter options fail to load",
  },
  "component.searchControls.filterByTagPayee": {
    message: "Filtrar por tag, beneficiário, ...",
    description: "Placeholder for filter input with tags and payees",
  },
  "component.markFilterLink.filterJournal": {
    message: "Filtrar o diário por {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link badge that opens the Journal filtered by it; {mark} is the tag or link, prefix included",
  },
  "component.markFilterLink.addToFilter": {
    message: "Filtrar por {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link on a Journal row that adds it to the filter of the list it is in; {mark} is the tag or link, prefix included",
  },
  "common.income": {
    message: "Renda",
    description: "Income category in accounting",
  },
  "common.cashFlow": {
    message: "Fluxo de caixa",
    description: "Navigation label for cash flow financial report",
  },
  "common.incomeStatement": {
    message: "Demonstração de resultados",
    description: "Navigation label for income statement financial report",
  },
  "common.liabilities": {
    message: "Passivos",
    description: "Liabilities category in accounting",
  },
  "common.netProfit": {
    message: "Lucro líquido",
    description: "Label for net profit section",
  },
  "common.netWorth": {
    message: "Patrimônio líquido",
    description: "Label for net worth section",
  },
  "component.accountCombobox.noAccountsFound": {
    message: "Nenhuma conta encontrada",
    description: "Message when no accounts match search",
  },
  "component.suggestions.unavailable": {
    message:
      "Não foi possível carregar as sugestões. Você ainda pode digitar um valor.",
    description:
      "Notice under a form field when its suggestions failed to load; the field still accepts typed text",
  },
  "component.sourceFileCombobox.placeholder": {
    message: "Pesquisar arquivos...",
    description: "Placeholder for ledger file search",
  },
  "component.sourceFileCombobox.noFilesFound": {
    message: "Nenhum arquivo encontrado",
    description: "Message when no ledger files match search",
  },
  "component.emptyState.title": {
    message: "Nenhum dado disponível",
    description: "Title when no data is available",
  },
  "component.emptyState.noDataForFilters": {
    message: "Nenhum dado para os filtros selecionados",
    description: "Auto-generated from code usage",
  },
  "component.combobox.noMatchesFound": {
    message: "Nenhuma correspondência encontrada",
    description: "Message when search returns no results in combobox",
  },
  "component.ledgerActivity.committed": {
    message: "Alteração em {ledger}",
    description:
      "Activity line for a commit to a ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "component.ledgerActivity.created": {
    message: "Livro {ledger} criado",
    description:
      "Activity line for a newly created ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "common.overview": {
    message: "Visão geral",
    description: "Navigation label for overview/dashboard page",
  },
  "component.errorState.retry": {
    message: "Por favor, tente novamente mais tarde",
    description: "Generic retry message",
  },
  "component.intervalSelect.quarterly": {
    message: "Trimestral",
    description: "Quarterly interval option",
  },
  "component.accountCombobox.placeholder": {
    message: "Pesquisar contas...",
    description: "Placeholder for account search",
  },
  "component.accountCombobox.accountList": {
    message: "Contas",
    description:
      "Accessible name of the list of accounts under the account search field",
  },
  "component.conversionSelect.placeholder": {
    message: "Selecionar conversão",
    description: "Placeholder for conversion select dropdown",
  },
  "component.intervalSelect.placeholder": {
    message: "Selecionar período de tempo",
    description: "Placeholder for interval select dropdown",
  },
  "component.searchControls.time": {
    message: "Tempo",
    description: "Placeholder for time filter",
  },
  "common.trialBalance": {
    message: "Balancete",
    description: "Navigation label for trial balance report",
  },
  "component.combobox.placeholder": {
    message: "Digite para pesquisar...",
    description: "Placeholder for search input in filter combobox",
  },
  "component.conversionSelect.units": {
    message: "Unidades",
    description: "Conversion option for unit display",
  },
  "component.intervalSelect.yearly": {
    message: "Anual",
    description: "Yearly interval option",
  },
  "component.intervalSelect.fiscalYear": {
    message: "Por ano fiscal",
    description:
      "Fiscal year interval option, shown when the ledger's fiscal year is not the calendar year",
  },
  "component.intervalSelect.fiscalQuarter": {
    message: "Por trimestre fiscal",
    description:
      "Fiscal quarter interval option, shown when the ledger's fiscal year starts on the first of a month",
  },
  "component.searchControls.account": {
    message: "Conta",
    description: "Placeholder for account filter",
  },
  "common.error": {
    message: "Erro",
    description: "Generic error label",
  },
  "common.draftSessionSignedOut": {
    message:
      "A sua sessão foi terminada. Inicie sessão novamente num novo separador e volte aqui para guardar o que escreveu.",
    description:
      "Notice next to an unsaved draft kept open when the user is signed out",
  },
  "common.signInRequired": {
    message: "Início de sessão necessário",
    description:
      "Badge of a ledger's error page when the user must sign in to see it",
  },
  "common.errors.unauthenticated": {
    message: "Inicie sessão para continuar.",
    description: "Error shown when the user must sign in (UNAUTHENTICATED)",
  },
  "common.errors.forbidden": {
    message: "Você não tem permissão para realizar esta ação.",
    description: "Error shown when the user lacks permission (FORBIDDEN)",
  },
  "common.errors.notFound": {
    message: "O recurso solicitado não foi encontrado.",
    description: "Error shown when a resource does not exist (NOT_FOUND)",
  },
  "common.errors.badUserInput": {
    message:
      "Algumas informações fornecidas são inválidas. Verifique e tente novamente.",
    description: "Error shown for invalid client input (BAD_USER_INPUT)",
  },
  "common.errors.fileContentTooLarge": {
    message:
      "O arquivo deve ter no máximo 1 MiB. Divida-o em arquivos menores e tente novamente.",
    description:
      "Shown after a whole-file write is refused for its size. MiB is mebibyte.",
  },
  "common.discardDraftTitle": {
    message: "Descartar o que você digitou?",
    description:
      "Title of the confirmation before a dialog with unsaved input closes",
  },
  "common.discardDraftDescription": {
    message: "O que você digitou não foi salvo.",
    description:
      "Body of the confirmation before a dialog with unsaved input closes",
  },
  "common.keepEditing": {
    message: "Continuar editando",
    description: "Button that keeps the dialog and its unsaved input open",
  },
  "common.discardDraft": {
    message: "Descartar",
    description: "Button that closes the dialog and discards its unsaved input",
  },
  "common.leaveReadingTitle": {
    message: "Sair enquanto a IA está trabalhando?",
    description:
      "Title of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingDescription": {
    message:
      "Se você sair agora, o resultado será perdido, e uma nova tentativa usará tokens de IA outra vez.",
    description:
      "Body of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingStay": {
    message: "Ficar",
    description: "Button that stays on the page until AI is done",
  },
  "common.leaveReadingLeave": {
    message: "Sair da página",
    description: "Button that leaves the page and gives up AI's result",
  },
  "common.amountRecordedAs": {
    message: "Será registrado como {value}",
    description:
      "Shown under an amount field when the booked ledger decimal differs from what was typed, such as 4,50 recorded as 4.50; {value} is that decimal",
  },
  "common.amountAmbiguous": {
    message: "Qual valor você quer dizer com “{text}”?",
    description:
      "Question under an amount field when a lone separator before three digits could be a thousands group or a decimal, as in 4.500 in German; buttons with both readings follow it. {text} is what was typed",
  },
  "common.currencyFormat": {
    message: "Escreva a moeda em letras maiúsculas, como USD.",
    description:
      "Form validation for a currency that is not in Beancount's commodity syntax, such as a lowercase usd",
  },
  "common.amountTooLong": {
    message: "Os valores podem ter no máximo 28 dígitos.",
    description: "Form validation for an amount past the ledger's 28 digits",
  },
  "common.errors.invalidCurrency": {
    message:
      "“{value}” não é uma moeda válida. Escreva as moedas em letras maiúsculas, como USD.",
    description:
      "The ledger refused a write because a currency is not valid; {value} is the currency as typed",
  },
  "common.errors.invalidAmount": {
    message:
      "“{value}” não é um valor válido. Escreva um número de no máximo 28 dígitos.",
    description:
      "The ledger refused a write because an amount is not a number it can read; {value} is the amount as sent",
  },
  "common.errors.amountTooLong": {
    message:
      "“{value}” tem mais de 28 dígitos. Os valores podem ter no máximo 28 dígitos.",
    description:
      "The ledger refused a write because an amount has more than 28 digits; {value} is the amount as sent",
  },
  "common.errors.invalidAccount": {
    message: "“{value}” não é um nome de conta válido.",
    description:
      "The ledger refused a write because an account name is not valid; {value} is the name as typed",
  },
  "common.errors.invalidTag": {
    message: "“{value}” não é uma tag válida.",
    description:
      "The ledger refused a write because a tag is not valid; {value} is the tag as typed",
  },
  "common.errors.invalidLink": {
    message: "“{value}” não é um link válido.",
    description:
      "The ledger refused a write because a link is not valid; {value} is the link as typed",
  },
  "common.errors.invalidFlag": {
    message: "“{value}” não é uma marcação válida.",
    description:
      "The ledger refused a write because a flag is not valid; {value} is the flag as typed",
  },
  "common.errors.invalidTimeFilter": {
    message:
      "O filtro de tempo não é uma data ou período que este livro entenda. Tente 2026, 2026-08, 2026-Q3, month ou um intervalo como 2026-01 - 2026-06.",
    description:
      "Error when the header Time filter cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.reversedTimeFilter": {
    message:
      "O intervalo de tempo termina antes de começar. Introduza primeiro a data mais antiga, por exemplo 2026-01 - 2026-06.",
    description:
      "Error when the header Time range ends before it begins. The example is literal filter syntax",
  },
  "common.errors.invalidFilterExpression": {
    message:
      'Não é possível ler a expressão do filtro. Verifique as aspas e a sintaxe, por exemplo payee:"Coffee" ou #trip.',
    description:
      "Error when the header payee/tag filter expression cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.filterPatternTooLong": {
    message:
      "Um padrão no campo «Filtro» é longo demais. Use no máximo 256 caracteres.",
    description:
      "Error when a regular expression in the header Filter field exceeds 256 characters",
  },
  "common.errors.filterPatternTooComplex": {
    message:
      "Um padrão no campo «Filtro» é complexo demais. Uma parte repetida pode corresponder ao mesmo texto de mais de uma forma. Remova uma repetição desnecessária, como «.*».",
    description:
      "Error when a regular expression in the header Filter field contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.filterTooDeep": {
    message:
      "A expressão no campo «Filtro» tem mais de 100 níveis de aninhamento. Remova parênteses desnecessários ou sinais de menos repetidos.",
    description:
      "Error when the expression in the header Filter field exceeds 100 nested levels",
  },
  "common.errors.tooManyIntervals": {
    message:
      "Este relatório seria dividido em mais intervalos do que um relatório pode mostrar (no máximo dez anos de dias). Escolha um intervalo mais longo ou restrinja o filtro de tempo.",
    description:
      "Error when the ledger refuses a report because its interval splits the period into more intervals than one report holds (3,660, ten years of days); the reader can pick a longer interval or narrow the header Time filter",
  },
  "common.errors.unsupportedConversion": {
    message:
      "Este relatório não pode ser convertido para a moeda escolhida. Escolha outra conversão.",
    description:
      "Error when the server refuses a report's conversion (the Converted to <currency> choice in the report's conversion selector); the selector is shown below the message so the reader can pick another conversion, such as At Cost",
  },
  "common.errors.invalidAccountFilter": {
    message:
      "O filtro de conta não é um nome de conta nem um padrão que este livro consiga ler. Tente Expenses:Food ou um padrão como Assets:Bank:(Checking|Savings) ou .*Food.*.",
    description:
      "Error when the header Account filter is neither an account name nor a pattern the ledger can compile; examples are literal account syntax",
  },
  "common.errors.accountFilterTooLong": {
    message: "O filtro de conta é longo demais. Use no máximo 256 caracteres.",
    description: "Error when the header Account filter exceeds 256 characters",
  },
  "common.errors.accountFilterTooComplex": {
    message:
      "O padrão do filtro de conta é complexo demais. Uma parte repetida pode corresponder ao mesmo texto de mais de uma forma. Remova uma repetição desnecessária, como «.*».",
    description:
      "Error when the header Account filter contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.validationFailed": {
    message: "A validação falhou. Verifique os dados e tente novamente.",
    description: "Error shown when input validation fails (VALIDATION_FAILED)",
  },
  "common.errors.billedByAppStore": {
    message:
      "Este plano é faturado pela App Store. Gerencie no seu iPhone ou iPad: Ajustes → seu nome → Assinaturas.",
    description:
      "A Stripe action refused because the App Store bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.billedByGooglePlay": {
    message:
      "Este plano é faturado pelo Google Play. Gerencie na página de assinaturas do Google Play.",
    description:
      "A Stripe action refused because Google Play bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.ownerLimitReached": {
    message:
      "Este livro atingiu o limite do plano do proprietário. O proprietário pode aumentá-lo.",
    description:
      "A limit set by the ledger owner's plan (RESOURCE_LIMIT_REACHED, LEDGER_OWNER)",
  },
  "common.errors.limitReached": {
    message: "Você atingiu um limite que não muda com a atualização do plano.",
    description: "A limit no plan sets (RESOURCE_LIMIT_REACHED with no owner)",
  },
  "common.errors.ledgerSizeLimitReached": {
    message:
      "Esta alteração faria o livro ultrapassar o limite de tamanho. Excluir arquivos ou lançamentos libera espaço, e apenas o plano do proprietário do livro pode aumentar o limite.",
    description:
      "A write refused because the ledger would grow past the size limit its owner's plan sets (RESOURCE_LIMIT_REACHED, resource ledgerSizeKb), where the sizes are not known",
  },
  "common.errors.ledgerSizeOwnerUpgrade": {
    message:
      "Esta alteração levaria o livro a {size}, acima do limite de tamanho de {limit}. Exclua arquivos ou lançamentos para liberar espaço, ou faça upgrade do seu plano para aumentar o limite.",
    description:
      "The ledger's owner, where billing is shown: a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units, such as '100.4 MB' and '100 MB'",
  },
  "common.errors.ledgerSizeOwner": {
    message:
      "Esta alteração levaria o livro a {size}, acima do limite de tamanho de {limit}. Exclua arquivos ou lançamentos para liberar espaço.",
    description:
      "The ledger's owner, where billing is hidden (inside the mobile app): a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.ledgerSizeOwnerPlan": {
    message:
      "Esta alteração levaria o livro a {size}, acima do limite de tamanho de {limit}. Excluir arquivos ou lançamentos libera espaço; apenas o proprietário do livro pode aumentar o limite.",
    description:
      "A collaborator (or a reader not known to be the owner): a write refused because the ledger would grow past the size limit its owner's plan sets; no purchase is offered. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.entryMaybeSaved": {
    message:
      "Este lançamento ainda estava sendo salvo, então pode já estar no seu livro. Verifique o diário antes de salvá-lo novamente.",
    description:
      "Shown when an entry save was still in progress after every retry (w3-routine/m61)",
  },
  "common.errors.ledgerCreateUnconfirmed": {
    message:
      "O servidor não confirmou o novo livro-razão. Escolha “Criar livro-razão” novamente; ele não será criado duas vezes.",
    description:
      "Shown when no answer came back to a new ledger, which may exist: creating it again opens it. Names the button of page.dashboard.createLedger",
  },
  "common.errors.conflict": {
    message:
      "Esta alteração entra em conflito com o estado atual. Atualize a página e tente novamente.",
    description:
      "Error shown when a change conflicts with current state (CONFLICT)",
  },
  "common.errors.rateLimited": {
    message: "Muitas solicitações. Aguarde um momento e tente novamente.",
    description: "Error shown when the user is rate limited (RATE_LIMITED)",
  },
  "common.errors.internal": {
    message: "Algo deu errado do nosso lado. Tente novamente mais tarde.",
    description:
      "Error shown for unexpected server errors (INTERNAL_SERVER_ERROR)",
  },
  "common.errors.serviceUnavailable": {
    message:
      "O serviço está temporariamente indisponível. Tente novamente em instantes.",
    description:
      "Error shown when a backing service is down (SERVICE_UNAVAILABLE)",
  },
  "common.errors.aiTokensUsed": {
    message: "Esta tentativa usou parte dos tokens de IA deste mês.",
    description:
      "Follows the message of a failed AI request, such as a parse or a category suggestion, that the AI had answered, so it counts in the month's AI tokens",
  },
  "common.errors.resourceLimitReached": {
    message: "Você atingiu o limite do seu plano. Faça upgrade para continuar.",
    description:
      "Error shown when a plan resource limit is hit (RESOURCE_LIMIT_REACHED)",
  },
  "common.errors.operationNotAllowed": {
    message: "Esta ação não é permitida.",
    description:
      "Error shown when business rules forbid the action (OPERATION_NOT_ALLOWED)",
  },
  "common.errors.premiumRequired": {
    message: "Este recurso requer uma assinatura Premium.",
    description:
      "Error shown when a feature needs a premium plan (PREMIUM_REQUIRED)",
  },
  "common.errors.unbalanced": {
    message: "Os lançamentos não fecham. Ajuste um valor e tente novamente.",
    description:
      "Error shown when the ledger refuses a transaction whose postings do not balance (UNBALANCED)",
  },
  "common.errors.notConfigured": {
    message: "Este recurso não está configurado neste servidor.",
    description:
      "Lead-in shown before the server's own message and operator hint when the deployment has not configured a feature, such as the AI model or file storage (CONFIGURATION_ERROR)",
  },
  "common.writeLeftErrors": {
    message: "Salvo, mas o livro agora informa um erro: {error}",
    description:
      "Warning after a write that succeeded but left the ledger with a new validation error; {error} is the first new error",
  },
  "common.viewErrors": {
    message: "Ver erros",
    description: "Action that opens the ledger's Errors page",
  },
  "common.errors.wouldBreakLedger": {
    message: "Isso adicionaria um erro ao seu livro: {detail}",
    description:
      "Error shown when the ledger refuses entries that would add bean-check errors; {detail} is the ledger’s own error text, e.g. Duplicate open directive for Assets:Cash (main.bean:74)",
  },
  "common.errors.network": {
    message:
      "Problema de conexão. Verifique sua conexão com a internet e tente novamente.",
    description:
      "Error shown when the network request itself fails (offline, DNS)",
  },
  "common.errors.generic": {
    message: "Algo deu errado. Tente novamente.",
    description: "Generic fallback error message for unrecognized errors",
  },
  "common.errorBoundary.title": {
    message: "Algo deu errado",
    description: "Title of the error boundary fallback panel",
  },
  "common.errorBoundary.description": {
    message:
      "Não foi possível exibir esta seção. O restante da página deve continuar funcionando.",
    description: "Body of the error boundary fallback panel",
  },
  "common.errorBoundary.updateTitle": {
    message: "Há uma nova versão disponível",
    description:
      "Title of the error boundary fallback when the page predates a deploy",
  },
  "common.errorBoundary.updateDescription": {
    message:
      "Esta página foi atualizada enquanto estava aberta. Recarregue para continuar.",
    description:
      "Body of the error boundary fallback when the page predates a deploy",
  },
  "common.reloadPage": {
    message: "Recarregar página",
    description: "Button that reloads the whole page",
  },
  "common.copyCode": {
    message: "Copiar código",
    description: "Aria label for the copy button on code blocks",
  },
  "common.copiedToClipboard": {
    message: "Copiado para a área de transferência",
    description: "Toast after content was copied to the clipboard",
  },
  "common.copyFailed": {
    message: "Falha ao copiar",
    description: "Toast when copying to the clipboard failed",
  },
  "common.outOfDateRefresh": {
    message: "Desatualizado — clique para atualizar",
    description: "Tooltip for refreshing a stale ledger",
  },
  "common.ledgerRefreshing": {
    message: "Atualizando o livro contábil…",
    description:
      "Notification after the reader starts refreshing a stale ledger",
  },
  "common.printoutOutOfDate": {
    message:
      "Esta impressão pode estar desatualizada: não foi possível atualizar o livro contábil.",
    description:
      "Line at the top of a printed ledger page or statement whose last refresh failed",
  },
  "common.view": {
    message: "Ver",
    description: "Accessible label for a view selector",
  },
  "common.today": {
    message: "Hoje",
    description: "Button that selects today's date",
  },
  "common.author": {
    message: "Autor",
    description: "Label for an author",
  },
  "common.from": {
    message: "De",
    description: "Label for a source branch or account",
  },
  "common.to": {
    message: "Para",
    description: "Label for a destination branch or account",
  },
  "common.option": {
    message: "Opção",
    description: "Table heading for an option name",
  },
  "common.value": {
    message: "Valor",
    description: "Table heading for an option value",
  },
  "common.otherBalancesLabel": {
    message: "Todos os valores de {account}",
    description:
      "Accessible name for the control that reveals every non-primary commodity amount in a statement row. {account} is the account or summary row name.",
  },
  "common.showLess": {
    message: "Mostrar menos",
    description:
      "Label that collapses a revealed list back to its compact form",
  },
  "common.moreCount": {
    message: "+{count} mais",
    description: "Count of additional hidden items",
  },
  "common.hideCharts": {
    message: "Ocultar gráficos",
    description: "Accessible label for hiding report charts",
  },
  "common.showCharts": {
    message: "Mostrar gráficos",
    description: "Accessible label for showing report charts",
  },
  "component.combobox.useCustomValue": {
    message: 'Pressione Enter para usar "{value}"',
    description: "Hint for accepting a custom combobox value",
  },
  "common.whatsNew": {
    message: "Novidades",
    description:
      "Section heading and header control label for product releases",
  },
  "common.whatsNewUnread_one": {
    message: "{count} novidade desde a sua última visita",
    description:
      "Count of releases published since the user's last visit (singular, contains {count})",
  },
  "common.whatsNewUnread_many": {
    message: "{count} novidades desde a sua última visita",
    description: "Unread release count (many plural form)",
  },
  "common.whatsNewUnread_other": {
    message: "{count} novidades desde a sua última visita",
    description:
      "Count of releases published since the user's last visit (plural, contains {count})",
  },
  "common.whatsNewMarkRead": {
    message: "Marcar tudo como lido",
    description: "Button that clears every unread release flag",
  },
  "common.whatsNewChangelog": {
    message: "Registo de alterações",
    description: "Link from the What's new block to the full changelog page",
  },
  "common.whatsNewUnreadFlag": {
    message: "Não lido",
    description:
      "Screen-reader label for the ! flag on a release the user has not seen",
  },
  "common.whatsNewReadFlag": {
    message: "Lido",
    description:
      "Screen-reader label for the * flag on a release the user has seen",
  },
  "common.whatsNewExpand": {
    message: "Mostrar versões recentes",
    description:
      "Aria label of the chevron that expands the collapsed What's new line",
  },
  "common.whatsNewCollapse": {
    message: "Ocultar versões recentes",
    description:
      "Aria label of the chevron that collapses the expanded What's new block",
  },
  "common.whatsNewUnread": {
    message: "{count} novidades desde a sua última visita",
    description:
      "Base key for plural selection; i18next picks the _one or _other variant",
  },
  "common.whatsNewUpToDate": {
    message: "Está tudo em dia",
    description:
      "Description under the What's new heading when every release has been read",
  },
  "common.failedRenewal": {
    message:
      "Não conseguimos cobrar {plan} no {card}. Atualize até {date} para manter {plan}.",
    description:
      "Banner while a renewal payment is past due: the card, the plan and the next retry date",
  },
  "common.failedRenewalUpdate": {
    message: "Atualizar forma de pagamento",
    description: "Button that opens the billing portal to fix a failed renewal",
  },
  "common.failedRenewalYourCard": {
    message: "seu cartão",
    description: "Stands in for the card name when it is unknown",
  },
  "common.failedRenewalDismiss": {
    message: "Ocultar por enquanto",
    description:
      "Accessible name of the button that hides the failed-renewal banner for this session",
  },
  "common.collapseSidebar": {
    message: "Recolher a barra lateral",
    description:
      "Control at the bottom of the ledger sidebar that collapses it to its icon rail",
  },
  "common.expandSidebar": {
    message: "Expandir a barra lateral",
    description:
      "Control at the bottom of the ledger sidebar's icon rail that expands it to show its labels",
  },
  "common.openAccount.currencies": {
    message: "Moedas",
    description:
      "Label of the optional Open Account field naming the only commodities a new account may hold",
  },
  "common.openAccount.currenciesHint": {
    message:
      "Opcional. As únicas moedas que a conta pode manter, como USD ou EUR, separadas por vírgulas. Deixe vazio para permitir qualquer uma.",
    description:
      "Help under the Open Account currencies field; left empty, the account is opened without a currency constraint",
  },
  "common.openAccount.booking": {
    message: "Método de contabilização",
    description:
      "Label of the optional Open Account select choosing how sales reduce the account's lots (Beancount's booking method)",
  },
  "common.openAccount.bookingDefault": {
    message: "Padrão do livro",
    description:
      "Booking method choice that writes no method, so the ledger's own default applies",
  },
  "common.openAccount.bookingHint": {
    message: "Opcional. Como uma venda escolhe quais lotes reduz.",
    description: "Help under the Open Account booking method select",
  },
  // Sidebar labels for pages whose own catalog loads with the page (w1/m51).
  "plaid.sidebar.label": {
    message: "Sincronização bancária",
    description:
      "Main ledger sidebar nav label for the bank/Plaid page — a stable noun that covers both the not-yet-connected (connect a bank) and already-connected (review bank transactions) states, unlike an action phrase such as 'Connect Bank'",
  },
  "page.bql.query": {
    message: "Consulta",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.budget.budget": {
    message: "Orçamento",
    description: "Page title and label for the budget feature",
  },
  // Shared ledger-page and billing copy; the rest of userSettings loads with
  // the settings pages (w1/m51).
  "userSettings.invite": {
    message: "Convidar",
    description: "Invite action button",
  },
  "userSettings.dangerZone": {
    message: "Zona de perigo",
    description: "Section title for dangerous account actions",
  },
  "userSettings.themeLight": {
    message: "Claro",
    description: "Light theme option",
  },
  "userSettings.themeSystem": {
    message: "Sistema",
    description: "System theme option (follows OS preference)",
  },
  "userSettings.theme": {
    message: "Tema",
    description: "Label for theme selection",
  },
  "userSettings.themeDark": {
    message: "Escuro",
    description: "Dark theme option",
  },
  "userSettings.currentLanguage": {
    message: "Idioma",
    description: "Label showing current language selection",
  },
  "userSettings.monthly": {
    message: "Mensal",
    description: "Monthly frequency option",
  },
  "userSettings.weekly": {
    message: "Semanal",
    description: "Weekly frequency option",
  },
  "userSettings.manageOnGooglePlay": {
    message: "Gerenciar no Google Play",
    description: "Link to Google Play's subscriptions page",
  },
  "userSettings.billing": {
    message: "Faturamento",
    description: "Section header for billing management",
  },
  "userSettings.freePlan": {
    message: "Plano gratuito",
    description: "Display name for the free tier",
  },
  "userSettings.enterprisePlan": {
    message: "Empresarial",
    description: "Display name for the enterprise tier",
  },
  "userSettings.featureAutomationIntegrations": {
    message: "Automação e integrações avançadas",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureMultiEntity": {
    message: "Consolidação de várias entidades",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureOidcSso": {
    message: "Login único (SSO) com OIDC",
    description:
      "Plan feature from the pricing table; OIDC and SSO stay as written",
  },
  "userSettings.featureAutomaticBackups": {
    message: "Backups automáticos",
    description: "Plan feature from the pricing table",
  },
  "userSettings.deferredStartAppStore": {
    message:
      "Seu plano da App Store termina em {date}. Este plano começa então.",
    description: "A Stripe plan that starts when an App Store plan ends",
  },
  "userSettings.overlapGooglePlay": {
    message:
      "Seu plano do Google Play continua até {date}, e este plano é cobrado hoje.",
    description:
      "A Stripe plan charged today beside a running Google Play plan",
  },
  "userSettings.deferredStartGooglePlay": {
    message:
      "Seu plano do Google Play termina em {date}. Este plano começa então.",
    description: "A Stripe plan that starts when a Google Play plan ends",
  },
  "userSettings.billedByAppStore": {
    message: "Faturado pela App Store",
    description: "Billing source on the plan card: the App Store",
  },
  "userSettings.overlapAppStore": {
    message:
      "Seu plano da App Store continua até {date}, e este plano é cobrado hoje.",
    description: "A Stripe plan charged today beside a running App Store plan",
  },
  "userSettings.billedByGooglePlay": {
    message: "Faturado pelo Google Play",
    description: "Billing source on the plan card: Google Play",
  },
  // Sidebar, Overview and plan copy; the rest of aiAgent loads with Ask AI
  // (w31-routine/760).
  "aiAgent.title": {
    message: "Pergunte ao Beancount.io",
    description: "Title for AI chat feature",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "Pergunte-me qualquer coisa sobre este livro-razão...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "Perguntar",
    description: "Button text to submit quick question",
  },
  "aiAgent.upgradeTitle": {
    message: "Os tokens de IA estão acabando",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message:
      "Tokens usados este mês ({used} de {max}). Mude para um plano superior para ter mais tokens.",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "Atualizar",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "Premium",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "Crescimento",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "Organização",
    description: "Organization tier name",
  },
  "aiAgent.perMonth": {
    message: "/mês",
    description: "Per month pricing suffix",
  },
  "aiAgent.tokensPerMonth": {
    message: "{count} tokens / mês",
    description: "Number of AI tokens included in a tier",
  },
  "aiAgent.popular": {
    message: "Popular",
    description: "Badge label for the most popular tier",
  },
  // Named outside their own pages, which load the rest of their keys
  // (w31-routine/761).
  "journal.addNewJournalEntry": {
    message: "Adicionar novo lançamento no diário",
    description: "Aria label for add new journal entry button",
  },
  "journal.balance": {
    message: "Saldo",
    description: "Balance entry type",
  },
  "journal.close": {
    message: "Fechar",
    description: "Close account entry type filter",
  },
  "journal.custom": {
    message: "Personalizado",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "Commodity",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "Evento",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "Consulta",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "Data",
    description: "Label for date field",
  },
  "journal.document": {
    message: "Documento",
    description: "Document entry type filter",
  },
  "journal.entryNotFound": {
    message: "Lançamento não encontrado em {ledgerName}",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "O lançamento pode ter sido editado ou excluído. Ao editar um lançamento, o link dele muda.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.journal": {
    message: "Diário",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.newEntry": {
    message: "Novo lançamento",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "Nenhuma moeda encontrada",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "Nenhum lançamento no diário encontrado para os filtros atuais.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noNarrationsFound": {
    message: "Nenhuma descrição encontrada",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "Nenhum beneficiário encontrado",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "Nota",
    description: "Note entry type",
  },
  "journal.open": {
    message: "Abrir",
    description: "Open account entry type filter",
  },
  "journal.pad": {
    message: "Ajuste",
    description: "Pad entry type filter",
  },
  "journal.price": {
    message: "Preço",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "Selecione a conta...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "Selecione a moeda...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "Selecione a descrição...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "Selecione o beneficiário...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.transaction": {
    message: "Transação",
    description: "Singular form of transaction",
  },
  "journal.accountNotOpen": {
    message: "{account} não está aberta neste livro.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "Abrir também {account} em {date}",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} foi encerrada em {date}, antes deste lançamento.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} abre em {date}, depois deste lançamento.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "{account} está aberta só para {currencies}, por isso o livro vai recusar {currency}.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "page.accounts.account": {
    message: "Conta",
    description: "Table column header for account name",
  },
  "page.accounts.accountNeedsChild": {
    message: "Adicione um nome após {root}, como em {example}.",
    description:
      "Validation error for a bare account root. {root} is the configured root and {example} is a valid full account name.",
  },
  "page.accounts.accountMustStartWith": {
    message: "A conta deve começar com um dos: {prefixes}",
    description: "Validation error when account prefix is invalid",
  },
  "page.accounts.accountAlreadyOpen": {
    message: "{account} já está aberta (desde {date}).",
    description:
      "Validation error when the account to open is already open; {account} is the name, {date} its open date",
  },
  "page.accounts.accountAlreadyClosed": {
    message:
      "{account} foi encerrada em {date}; o Beancount não permite reabri-la.",
    description:
      "Validation error when the account to open was opened and later closed; {account} is the name, {date} its close date",
  },
  "page.accounts.accountClosesLater": {
    message: "{account} já está aberta neste livro e será encerrada em {date}.",
    description:
      "Validation error for a duplicate account scheduled to close. {account} is the account name and {date} is its future close date.",
  },
  "page.accounts.accountNameRequired": {
    message: "O nome da conta é obrigatório",
    description: "Validation error when account name field is empty",
  },
  "page.accounts.accountNameInvalid": {
    message:
      "Use componentes de conta separados por dois-pontos, sem espaços ou partes vazias",
    description:
      "Validation error when the account name is not a complete Beancount account token",
  },
  "page.accounts.accountNameWhitespace": {
    message: "Os nomes de conta não podem conter espaços.",
    description: "Validation error when the account name contains whitespace",
  },
  "page.accounts.accountNameEmptyComponent": {
    message: "Remova a parte vazia: sem “::” nem “:” no início ou no fim.",
    description:
      "Validation error when the account name has an empty colon-separated part",
  },
  "page.accounts.accountNameComponentStart": {
    message:
      "Cada parte deve começar com uma letra maiúscula ou um dígito de 0 a 9 — “{component}” não começa (por exemplo Assets:Bank).",
    description:
      "Validation error when a part does not start with an uppercase letter or digit; {component} is that part",
  },
  "page.accounts.accountNameFirstComponentStart": {
    message:
      "A parte logo após {root} deve começar com uma letra maiúscula ou um dígito de 0 a 9 — “{component}” não começa. Uma parte mais abaixo pode começar com uma letra como 食, por exemplo Expenses:Food:食物.",
    description:
      "Validation error when the part right after the root starts with a caseless or titlecase letter, which stock Beancount refuses there; {root} is the root and {component} that part",
  },
  "page.accounts.accountNameRoot": {
    message:
      "“{component}” não pode iniciar um nome de conta: use uma letra maiúscula seguida de letras, dígitos ou hífenes, como em Assets.",
    description:
      "Validation error when the account's root is not a capital letter followed by letters, digits or hyphens; {component} is the root",
  },
  "page.accounts.accountNameInvalidCharacter": {
    message: "“{component}” só pode conter letras, dígitos e hífens.",
    description:
      "Validation error when a part contains a character other than letters, digits and hyphens; {component} is that part",
  },
  "page.accounts.accounts": {
    message: "Contas",
    description: "Page title for the accounts list page",
  },
  "page.accounts.allTypes": {
    message: "Todos os tipos",
    description: "Filter option to show all event types",
  },
  "page.accounts.closed": {
    message: "Fechada",
    description: "Badge text showing an account is closed",
  },
  "page.accounts.closes": {
    message: "Encerra em",
    description: "Badge before an account's future close date",
  },
  "page.accounts.noAccountsFound": {
    message: "Nenhuma conta encontrada",
    description: "Empty state title when no accounts exist or match filters",
  },
  "page.accounts.searchAccounts": {
    message: "Pesquisar contas...",
    description: "Placeholder text for accounts search input",
  },
  "page.accounts.type": {
    message: "Tipo",
    description: "Table column header for type",
  },
  "page.commodities.commodities": {
    message: "Commodities",
    description: "Commodities/currencies view in ledger",
  },
  "page.documents.documents": {
    message: "Documentos",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "Nome do arquivo",
    description: "Table column header for filename",
  },
  "page.errors.errors": {
    message: "Erros",
    description: "Errors in ledger file parsing",
  },
  "page.errors.line": {
    message: "Linha",
    description: "Table column header for line number",
  },
  "page.events.events": {
    message: "Eventos",
    description: "Events in the ledger",
  },
  "page.holdings.holdings": {
    message: "Participações",
    description: "Holdings/investments view in ledger",
  },
  "page.statistics.statistics": {
    message: "Estatísticas",
    description: "Statistics about the ledger",
  },
  "page.settings.makePublicTitle": {
    message: "Tornar este livro público?",
    description:
      "Title of the confirmation before a private ledger becomes public",
  },
  "page.settings.makePublicDescription": {
    message:
      "Qualquer pessoa com o link, e os mecanismos de busca, poderá ver as transações, os saldos, os arquivos e o histórico completo de alterações deste livro, incluindo cada versão anterior de cada arquivo e o nome e o e-mail do autor de cada alteração.",
    description: "What becomes visible when a private ledger is made public",
  },
  "page.settings.makePublic": {
    message: "Tornar público",
    description: "Button that confirms making a private ledger public",
  },

  "common.earlierSaveTitle": {
    message:
      "Este lançamento pode já estar no seu livro por uma tentativa anterior",
    description:
      "Title of the question in New Entry when the entry was not saved, because an earlier save of it, perhaps with other content, got no answer and may be in the ledger",
  },
  "common.earlierSaveDescription": {
    message:
      "Nada foi salvo desta vez. Se o diário mostrar o lançamento, corrija-o lá. Se não mostrar, salve novamente daqui a um minuto ou salve-o como outro lançamento.",
    description:
      "Follows common.earlierSaveTitle. The link common.earlierSaveJournal and the button common.saveAsAnother follow; the form's own button saves again",
  },
  "common.earlierSaveJournal": {
    message: "Ver diário",
    description:
      "Link in the question of common.earlierSaveTitle that opens the Journal on the day of that earlier save, in a new tab",
  },
  "common.saveAsAnother": {
    message: "Salvar como outro lançamento",
    description:
      "Button that saves the entry as one of its own, next to the earlier one",
  },
};

export default ptCommon;
