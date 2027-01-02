import { en } from "./en";
import type { Translations } from "../common/translation-types";

export const pt: Translations = {
  ...en,
  guestTryExample: "Experimentar um exemplo",
  guestChooseExample: "Escolher um exemplo",
  guestReadOnly: "Exemplo apenas para leitura",
  guestSignInHint: "Abre o login",
  guestReadOnlyEditor:
    "Exemplo somente leitura. Entre para editar seu próprio livro.",
  guestExit: "Sair dos exemplos",
  guestIntroduction:
    "Explore relatórios reais sem uma conta. Estes livros são apenas para leitura.",
  guestExample0: "Finanças do dia a dia",
  guestExample1: "Finanças empresariais",
  guestExample2: "Carteira de criptomoedas",
  guestExampleDescription0: "Receitas, despesas, poupança e investimentos.",
  guestExampleDescription1: "As demonstrações financeiras públicas da NVIDIA.",
  guestExampleDescription2: "Ativos digitais, preços e valores de mercado.",
  guestConnectionError:
    "Não foi possível carregar este exemplo. Verifique a conexão e tente novamente.",
  guestUnavailable:
    "Este exemplo já não é público ou está indisponível. Escolha outro exemplo.",
  guestNoExamples:
    "Não há exemplos públicos disponíveis neste servidor. Tente novamente ou escolha outro servidor na tela de boas-vindas.",
  discoveryTitle: "Explorar livros",
  discoveryTab_yours: "Seus livros",
  discoveryTab_starred: "Favoritos",
  discoveryTab_explore: "Explorar",
  discoverySearch: "Pesquisar livros",
  discoveryClear: "Limpar pesquisa",
  clearSearch: "Limpar pesquisa",
  discoveryOpen: "Abrir {{name}}",
  discoveryStar: "Adicionar {{name}} aos favoritos",
  discoveryUnstar: "Remover {{name}} dos favoritos",
  discoveryPrivate: "Privado",
  discoveryPublic: "Público",
  discoveryCurrent: "Atual",
  discoveryLoading: "Carregando livros…",
  discoveryLoadMore: "Carregar mais",
  discoveryRetry: "Tentar novamente",
  discoveryNoMatches: "Nenhum livro corresponde à pesquisa.",
  discoveryEmpty_yours:
    "Seus livros aparecerão aqui. Explore livros públicos para começar.",
  discoveryEmpty_starred:
    "Adicione um livro aos favoritos para encontrá-lo aqui na próxima vez.",
  discoveryEmpty_explore: "Nenhum livro público encontrado.",
  discoveryLoadError: "Não foi possível carregar os livros. Tente novamente.",
  discoveryActionError:
    "Não foi possível concluir a ação. Verifique sua conexão e o acesso ao livro e tente novamente.",
  ledgerReadOnly:
    "Este livro é somente leitura. Escolha um livro que você possa editar para fazer alterações.",
  formLedgerNotSelected:
    "Este formulário é para um livro que não está selecionado.",
  ledgerGoneTitle: "Este livro não está mais disponível",
  ledgerGoneMessage:
    "Ele foi excluído, renomeado ou deixou de ser compartilhado. Escolha outro livro para continuar.",
  ledgerEditorNotUtf8:
    "Este arquivo não é texto UTF-8. Editá-lo aqui alteraria alguns caracteres, por isso ele abre somente para leitura. Edite-o em um computador.",
  ledgerEditorTooLarge:
    "Este arquivo é grande demais para abrir no telefone, por isso é somente leitura. Edite-o em um computador.",
  ledgerEditorTooLargeToEdit:
    "Este arquivo tem mais de 1 MiB, mais do que se pode salvar pelo telefone, por isso é somente leitura. Edite-o na web ou com a CLI.",

  // bottom tab bar
  home: "Início",
  ledger: "Livro-razão",
  files: "Arquivos",
  journal: "Diário",
  settings: "Configurações",
  merchants: "Comerciantes",
  openInBrowser: "Abrir no navegador",
  shareLink: "Compartilhar link",
  copyLink: "Copiar link",
  drawerCurrentLedger: "Livro atual",
  drawerNew: "Novo",
  drawerLedgerActions: "Ações para {{name}}",
  drawerPrivateLinkHint:
    "Os destinatários precisam de acesso para abrir este link.",
  drawerPublicLinkHint:
    "Qualquer pessoa com o link pode visualizar este livro.",
  merchantsSearchPlaceholder: {
    one: "Pesquisar {{count}} comerciante…",
    many: "Pesquisar {{count}} comerciantes…",
    other: "Pesquisar {{count}} comerciantes…",
  },
  merchantsTransactionCount: {
    one: "{{count}} transação",
    many: "{{count}} transações",
    other: "{{count}} transações",
  },
  merchantsEmptyTitle: "Ainda não há comerciantes",
  merchantsEmptyMessage:
    "Os beneficiários das suas transações aparecerão aqui como um diretório pesquisável.",
  merchantsNoSearchResults: "Nenhum comerciante corresponde à sua pesquisa.",
  merchantsLoadError: "Falha ao carregar comerciantes",
  merchantsSortByCount: "Ordenar por número de transações",
  merchantsSortAlphabetical: "Ordenar alfabeticamente",
  merchantsRecurringSection: "Recorrente",
  merchantsAllSection: "Todos os comerciantes",
  merchantsRecurringBadge: "Recorrente",
  merchantsCadenceWeekly: "Semanal",
  merchantsCadenceBiweekly: "A cada 2 semanas",
  merchantsCadenceSemimonthly: "Duas vezes por mês",
  merchantsCadenceMonthly: "Mensal",
  merchantsCadenceBimonthly: "A cada 2 meses",
  merchantsCadenceQuarterly: "Trimestral",
  merchantsCadenceSemiannual: "A cada 6 meses",
  merchantsCadenceYearly: "Anual",
  merchantsCadenceIrregular: "Irregular",
  merchantsCadenceUnknown: "Histórico insuficiente",
  merchantsCadenceInactive: "Sem pagamentos recentes",
  merchantsNextExpected: "Próximo {{date}}",
  merchantsDueOn: "Vence em {{date}}",
  merchantsOverdue: "Atrasado",
  merchantsLastPaid: "Último pagamento {{date}}",
  merchantsScheduled: "Agendado para {{date}}",
  merchantsTypicalApprox: "cerca de {{amount}}",
  merchantsRecurringToggle: "Recorrente",
  merchantsRecurringToggleHelper:
    "Se este comerciante é tratado como recorrente. A escolha manual prevalece sobre a detecção e fica neste dispositivo.",
  merchantDetailDateRange: "{{first}} – {{last}}",
  merchantDetailLoadError: "Falha ao carregar o comerciante",
  merchantDetailEmptyTitle: "Sem transações",
  merchantDetailEmptyMessage:
    "Nenhuma transação corresponde exatamente a este comerciante.",
  merchantDetailLoadingMore: "A carregar mais…",
  // mine
  reviewApp: "Gostou? Deixe uma avaliação :)",
  helpCenter: "Central de ajuda",
  currentLanguage: "Idioma",
  currentVersion: "Versão",
  theme: "Tema",
  themeLight: "Claro",
  themeDark: "Escuro",
  themeSystem: "Sistema",
  // layout direction — only a switch that crosses it costs a restart
  restartForLayoutTitle: "Reiniciar para mudar o layout",
  restartForLayoutMessage:
    "{{language}} é lido na outra direção, então o Beancount precisa reiniciar para se ajustar corretamente. Se ignorar, o idioma muda agora e o layout segue da próxima vez que você abrir o aplicativo.",
  restartNow: "Reiniciar agora",
  // logout alert
  logoutAlertMsg: "Tem certeza de que deseja sair?",
  logoutAlertCancel: "Cancelar",
  logoutAlertConfirm: "Sair",
  logout: "Sair",
  // Offline / stale cache
  staleDataNotice: "Mostrando números em cache — podem estar desatualizados",
  // delete account alert
  deleteAccountAlertMsg:
    "Tem certeza de que deseja excluir sua conta? Esta ação não pode ser desfeita e excluirá permanentemente todos os seus dados.",
  deleteAccountAlertCancel: "Cancelar",
  deleteAccountAlertConfirm: "Excluir conta",
  deleteAccount: "Excluir conta",
  deleteAccountDescription: "Remover permanentemente a conta e os dados",
  ledgers: "Livros-razão",
  deleteAccountConfirmTitle: "Confirmar exclusão da conta",
  deleteAccountConfirmMessage:
    'Para confirmar, digite "sudo delete my account" abaixo:',
  deleteAccountConfirmPhrase: "sudo delete my account",
  deleteAccountConfirmMismatch: "Digite a frase exatamente como mostrada.",
  deleteAccountConfirmPlaceholder: "Digite a frase aqui",
  deleteAccountSuccess: "Conta excluída",
  deleteAccountFailed: "Não foi possível excluir a conta. Tente novamente.",
  deleteAccountInProgress: "Excluindo a conta…",
  deleteAccountAppStoreTitle:
    "Sua assinatura da App Store continua sendo cobrada",
  deleteAccountAppStoreMessage:
    "Excluir sua conta não a cancela. A Apple continua cobrando você até que você a cancele nos ajustes de assinaturas da sua conta Apple.",
  deleteAccountAppStoreContinue: "Continuar",
  // settings sections
  appSettings: "Configurações do aplicativo",
  accountSettings: "Conta",
  plan: "Plano",
  planFree: "Plano gratuito",
  planPremium: "Premium",
  planGrowth: "Crescimento",
  planOrganization: "Organização",
  planEnterprise: "Empresarial",
  planMonthly: "Mensal",
  planYearly: "Anual",
  planRenewsOn: "Renova em {{date}}",
  planEndsOn: "Termina em {{date}}",
  planChangesOn: "Muda em {{date}}",
  planChangesToOn: "Muda para {{plan}} em {{date}}",
  planPaymentFailed: "Falha no pagamento da renovação",
  planStartsOn: "Começa em {{date}}",
  planDeferredStartAppStore:
    "Seu plano da App Store termina em {{date}}. Este plano começa então.",
  planDeferredStartGooglePlay:
    "Seu plano do Google Play termina em {{date}}. Este plano começa então.",
  planBilledByStripe: "Faturado pela Stripe",
  planBilledByAppStore: "Faturado pela App Store",
  planBilledByGooglePlay: "Faturado pelo Google Play",
  planManagedOnIos: "Gerenciado no iPhone ou iPad",
  planManagedOnAndroid: "Gerenciado em um dispositivo Android",
  planSheetHeading: "Escolha um plano",
  planRowLedgers: "Livros",
  planRowCollaborators: "Colaboradores por livro",
  planRowEntries: "Lançamentos por livro",
  planRowLedgerSize: "Tamanho por livro",
  planRowAiTokens: "Tokens do Assistente de IA por mês",
  planUnlimited: "Ilimitado",
  planPricePerMonth: "{{price}} por mês",
  planPricePerYear: "{{price}} por ano",
  planRenewalAppStore:
    "Os planos são renovados automaticamente pelo preço exibido, todo mês ou todo ano, até você cancelar. A cobrança é feita na sua conta Apple quando você confirma a compra e novamente nas 24 horas antes do fim de cada período. Para interromper a próxima renovação, cancele pelo menos 24 horas antes do fim do período nos ajustes de assinaturas da sua conta Apple.",
  planRenewalGooglePlay:
    "Os planos são renovados automaticamente pelo preço exibido, todo mês ou todo ano, até você cancelar. A cobrança é feita na sua conta do Google Play quando você confirma a compra e novamente no início de cada período. Você pode cancelar a qualquer momento nas assinaturas do Google Play. O plano continua até o fim do período pago.",
  planTermsOfUse: "Termos de Uso",
  planPrivacyPolicy: "Política de Privacidade",
  planManageSubscription: "Gerenciar assinatura",
  planRequestRefund: "Solicitar reembolso",
  planStoreActionFailed: "Não foi possível abrir a loja. Tente novamente.",
  planSubscribe: "Assinar",
  planChangeToThis: "Mudar para este plano",
  planSeePlans: "Ver planos",
  planOverlapAppStore:
    "Seu plano atual continua até {{date}}, e a App Store cobra hoje.",
  planOverlapGooglePlay:
    "Seu plano atual continua até {{date}}, e o Google Play cobra hoje.",
  planPurchaseDone: "Seu plano está ativo.",
  planChangeScheduled:
    "A mudança de plano foi salva. Ela entra em vigor quando a loja aplicá-la.",
  planChangeAtRenewal:
    "A mudança de plano foi salva. Ela entra em vigor na próxima renovação.",
  planPurchaseWaiting:
    "Esta compra aguarda aprovação ou pagamento. Seu plano começa assim que a loja concluí-la.",
  planPurchaseOwnedElsewhere:
    "Esta compra pertence a outra conta do Beancount, {{email}}. Entre com essa conta para usá-la ou escreva para support@beancount.io.",
  planPurchaseOwnedElsewhereUnnamed:
    "Esta compra pertence a outra conta do Beancount. Entre com essa conta para usá-la ou escreva para support@beancount.io.",
  planPurchaseInvalid:
    "Não foi possível confirmar a compra na loja. Se você foi cobrado, escreva para support@beancount.io.",
  planPurchaseNotConfirmed:
    "Ainda não foi possível confirmar sua compra. O app tentará de novo na próxima vez que for aberto.",
  planPurchaseFailed: "A compra não foi concluída. Tente novamente.",
  planRestorePurchases: "Restaurar compras",
  planRestoreNothing: "Não há nenhuma assinatura para restaurar.",
  planRestoreFailed:
    "Não foi possível restaurar suas compras. Tente novamente.",
  planBillingGraceAppStore:
    "A App Store não conseguiu renovar seu plano. Ele continua ativo enquanto o pagamento é tentado de novo. Atualize sua forma de pagamento para mantê-lo.",
  planBillingGraceGooglePlay:
    "O Google Play não conseguiu renovar seu plano. Ele continua ativo enquanto o pagamento é tentado de novo. Atualize sua forma de pagamento para mantê-lo.",
  planBillingHoldAppStore:
    "A App Store não conseguiu cobrar seu pagamento, então seu plano está pausado. Atualize sua forma de pagamento para recuperá-lo.",
  planBillingHoldGooglePlay:
    "O Google Play não conseguiu cobrar seu pagamento, então seu plano está suspenso. Atualize sua forma de pagamento para recuperá-lo.",
  planPaysTwiceAppStore:
    "Você está pagando duas vezes: pela Stripe e pela App Store. Você pode cancelar aqui o plano da App Store.",
  planPaysTwiceAppStoreOnAndroid:
    "Você está pagando duas vezes: pela Stripe e pela App Store. O plano da App Store é gerenciado no iPhone ou iPad.",
  planPaysTwiceGooglePlay:
    "Você está pagando duas vezes: pela Stripe e pelo Google Play. Você pode cancelar aqui o plano do Google Play.",
  planPaysTwiceGooglePlayOnIos:
    "Você está pagando duas vezes: pela Stripe e pelo Google Play. O plano do Google Play é gerenciado em um dispositivo Android.",
  planPaysTwiceStoresOnIos:
    "Você está pagando duas vezes: pela App Store e pelo Google Play. Você pode cancelar aqui o plano da App Store. O plano do Google Play é gerenciado em um dispositivo Android.",
  planPaysTwiceStoresOnAndroid:
    "Você está pagando duas vezes: pela App Store e pelo Google Play. Você pode cancelar aqui o plano do Google Play. O plano da App Store é gerenciado no iPhone ou iPad.",
  planChangeOtherGoogleAccount:
    "Este plano foi comprado com outra conta do Google. Altere-o nessa conta no Google Play.",
  supportSettings: "Suporte",
  signIn: "Entrar",
  sessionEndedNotice: "Sua sessão terminou. Entre novamente para continuar.",
  signUp: "Registrar",
  serverSettings: "Servidor",
  serverSettingsDescription:
    "Conecte-se a um servidor compatível com o Beancount.io. Use apenas um servidor em que confia; ele receberá os seus dados de início de sessão.",
  serverUrl: "URL do servidor",
  serverUrlHelper:
    "Digite o URL base, por exemplo https://ledger.example.com/. HTTPS é obrigatório fora do desenvolvimento local.",
  serverUrlEmpty: "Digite um URL de servidor.",
  serverUrlInvalid: "Digite um URL HTTP ou HTTPS completo.",
  serverUrlCredentials:
    "Os URLs de servidor não podem incluir nome de usuário nem senha.",
  serverUrlQuery:
    "Os URL de servidor não podem incluir consulta nem fragmento.",
  serverUrlInsecure:
    "Use HTTPS. HTTP só está disponível para localhost em versões de desenvolvimento.",
  testConnection: "Testar conexão",
  serverConnectionSuccess:
    "Ligado a um servidor compatível com o Beancount.io.",
  serverConnectionTimeout: "O servidor não respondeu a tempo.",
  serverConnectionUnreachable: "Não foi possível contactar este servidor.",
  serverConnectionIncompatible:
    "Este servidor não expõe a API necessária do Beancount.io.",
  serverConnectionOlder:
    "Este servidor é mais antigo que o app. Você pode se conectar, mas alguns recursos podem não funcionar.",
  serverConnectionNotConfigured:
    "Este servidor ainda não está configurado para entrar.",
  serverConnectionMismatch:
    "Este endereço não corresponde ao que o servidor indica. Abra as configurações do servidor e teste a conexão.",
  serverConnectionCanonical: "Este servidor identifica-se como {{url}}.",
  serverUseCanonical: "Usar esse endereço",
  serverConnectionAdvisory:
    "Você ainda pode salvar este URL e entrar quando o servidor estiver disponível.",
  restoreDefaultServer: "Restaurar o predefinido do Beancount.io",
  backToSignIn: "Voltar para entrar",
  signInFailed: "Não foi possível concluir a entrada. Tente novamente.",
  signUpFailed: "Não foi possível concluir o cadastro. Tente novamente.",
  addTransaction: "Adicionar transação",
  assets: "Ativos",
  expenses: "Despesas",
  income: "Renda",
  quickAdd: "Adicionar rápido",
  enterNewTransaction: "Registrar nova transação",
  multiPostingsTitle: "Nova transação",
  addPosting: "Adicionar lançamento",
  remainderLabel: "Restante",
  autoLabel: "auto",
  postingAccount: "Escolher conta",
  multiPostingsInvalidBalance: "A soma dos lançamentos precisa ser zero",
  multiPostingsMissingAccount: "Todo lançamento precisa de uma conta",
  multiPostingsZeroAmount:
    "Todo lançamento precisa de um valor diferente de zero",
  multiPostingsAmountFormat:
    "Use dígitos e um único ponto decimal, como 1234.56",
  amountAmbiguous: "Qual valor você quer dizer com “{{text}}”?",
  amountRecordedAs: "Será registrado como {{value}}",
  accountPicker: "Seletor de conta",
  accountPickerSearchPlaceholder: "Pesquisar contas",
  accountPickerRecent: "Recentes",
  accountPickerAllTab: "Todas",
  accountPickerNoResults: "Nenhuma conta correspondente",
  accountPickerCreate: 'Criar "%{name}"',
  accountPickerClosedOn: "{{name}} foi encerrada em {{date}}",
  accountPickerOpensOn: "{{name}} abre em {{date}}. Altere a data para usá-la.",
  accountPickerOpenLater:
    "Suas contas abrem em {{date}}. Altere a data para usá-las.",
  accountPickerNoAccounts: "Este livro ainda não tem contas.",
  accountPickerNoBudgetAccounts:
    "Este livro ainda não tem contas de receitas ou despesas.",
  accountPickerNoBudgetAccountOpen:
    "Nenhuma conta de receitas ou despesas está aberta em {{date}}.",
  accountPickerBudgetOpensLater:
    "Sua próxima conta de receitas ou despesas abre em {{date}}. Altere a data para usá-la.",
  cancel: "Cancelar",
  confirm: "Confirmar",
  saving: "Salvando…",
  deleting: "Excluindo…",
  saveSuccess: "Transação salva!",
  saveFailed: "Falha ao salvar",
  profilePartialSave:
    "O nome de usuário foi salvo, mas seu nome não pôde ser salvo. Tente novamente.",
  accounts: "Contas",
  // Column header for the Accounts tab's account column. The balance column
  // reuses `balance`; each root row states its own valuation basis.
  account: "Conta",
  atCost: "{{amount}} ao custo",
  postingCost: "custo {{amount}}",
  postingPrice: "preço {{amount}}",
  notInTotal: "Fora do total: {{amounts}}",
  spendingLastMonthNotInTotal: "No mês passado, fora do total: {{amounts}}",
  atMarket: "{{amount}} a valor de mercado",
  atMarketValue: "A valor de mercado",
  pricesNotUpdatedSince: {
    one: "{{count}} preço não atualizado desde {{date}}",
    many: "{{count}} preços não atualizados desde {{date}}",
    other: "{{count}} preços não atualizados desde {{date}}",
  },
  atCostNoPriceCount: {
    one: "{{count}} ao custo (sem preço)",
    many: "{{count}} ao custo (sem preço)",
    other: "{{count}} ao custo (sem preço)",
  },
  notInTotalCount: {
    one: "{{count}} fora do total",
    many: "{{count}} fora do total",
    other: "{{count}} fora do total",
  },
  valuationDetailsTitle: "Ativos e preços",
  valuationDetailsHint: "Mostra os ativos por trás deste total",
  valuationNoPrice: "Sem preço",
  valuationNotUpdated: "Não atualizado",
  valuationAtCostTag: "Ao custo",
  valuationNotInTotalTag: "Fora do total",
  valuationPriceDate: "Preço de {{date}}",
  valuationLivePrice: "Preço ao vivo",
  updatePricesOnWeb: "Atualizar preços na web",
  costBasisLine: "Custo {{cost}} · Resultado não realizado {{gain}}",
  liabilities: "Passivos",
  equity: "Patrimônio líquido",
  noDataCharts: "Adicionar rápido para mostrar gráficos",
  notEnoughChartData: "Ainda não há dados suficientes para o gráfico",
  chartSummary:
    "Saldo inicial {{startValue}}. De {{start}} a {{end}}, saldo final {{endValue}}. Mínimo {{low}}, máximo {{high}}.",
  chartPointValue: "{{period}}, {{value}}, {{change}} desde o início",
  chartAdjustHint: "Deslize para cima ou para baixo para percorrer os meses",
  chartAdjustHintAndroid: "Abra o menu de ações para percorrer os meses",
  done: "Pronto",
  payee: "Beneficiário",
  narration: "Descrição",
  suggestions: "Sugestões",
  from: "De",
  to: "Para",
  date: "Data",
  save: "Salvar",
  pleaseInput: "Por favor, insira…",
  inviteFriends: "Convidar amigos",
  inviteSummary:
    "Compartilhe esta ferramenta profissional de gestão financeira e ajude outros a construir seu futuro financeiro.",
  referral: "Indicação",
  copy: "Copiar",
  copied: "Copiado",
  share: "Compartilhar",
  rewardSummary: "Convidar amigos",
  rewardDetail:
    "Compartilhe esta ferramenta profissional de gestão financeira e ajude outros a construir seu futuro financeiro.",
  recommend:
    "Gostaria de compartilhar esta ferramenta profissional de gestão financeira que me ajudou a organizar minhas finanças de forma eficaz.",
  shareError: "Falha ao compartilhar",
  loading: "carregando…",
  "01": "JAN",
  "02": "FEV",
  "03": "MAR",
  "04": "ABR",
  "05": "MAI",
  "06": "JUN",
  "07": "JUL",
  "08": "AGO",
  "09": "SET",
  "10": "OUT",
  "11": "NOV",
  "12": "DEZ",
  // transactions screen
  transactionsWelcomeTitle: "Boas-vindas às suas transações! 🧾",
  transactionsWelcomeMessage: "Você ainda não registrou nenhuma transação.",
  transactionsWelcomeInstructions: "Para começar:",
  transactionsWelcomeInstruction2:
    "Envie arquivos beancount pela interface web",
  transactionsWelcomeInstruction3: "Importe dados contábeis existentes",
  transactionsWelcomeInstructionFinal:
    "Assim que você adicionar transações, elas aparecem aqui.",
  transactionsNoSearchResults:
    "Nenhuma transação corresponde à sua busca ou aos filtros.",
  transactionsLoadError: "Falha ao carregar as transações",
  transactionsAccountFilterRefused: "O filtro de conta não pode ser usado.",
  clearAccountFilter: "Limpar o filtro de conta",
  // transactions filter modal
  filters: "Filtros",
  filtersActive: "Ativos: {{count}}",
  clearAccount: "Limpar a conta",
  filterStatus: "Status",
  filterDateRange: "Período",
  filterDateRangeInvalid:
    "A data final deve ser igual ou posterior à data inicial.",
  filterAccount: "Conta",
  allAccounts: "Todas as contas",
  rangeCustom: "Personalizado",
  startDate: "De",
  endDate: "Até",
  apply: "Aplicar",
  reset: "Redefinir",
  // shared labels & the open-account flow
  transactions: "Transações",
  search: "Buscar",
  unknown: "Desconhecido",
  openAccount: "Abrir conta",
  accountType: "Tipo de conta",
  currency: "Moeda",
  openDate: "Data de abertura",
  chooseAccountType: "Escolher tipo de conta",
  chooseCurrency: "Escolher moeda",
  openAccountNamePlaceholder: "Bank:Checking",
  openAccountNoCurrency: "Sem moeda",
  openAccountOtherCurrency: "Outra…",
  openAccountOtherCurrencyTitle: "Outra moeda",
  openAccountOtherCurrencyMessage:
    "Digite um código de moeda ou ativo, como EUR ou VTI.",
  openAccountCurrencyInvalid:
    "Use letras maiúsculas, dígitos e ' . _ -, começando por uma letra, como EUR ou VTI.",
  openAccountSaving: "Abrindo…",
  openAccountFailed: "Não foi possível abrir a conta. Tente novamente.",
  ledgerWouldBreak: "Isso adicionaria um erro ao seu livro: {{detail}}",
  ledgerRefusalLine: "linha {{line}}",
  ledgerRefusalNearEntry: "perto deste lançamento",
  ledgerRefusalUnbalanced: "os lançamentos não fecham, sobram {{residual}}",
  ledgerRefusalQuoteHint:
    'Para pôr aspas dentro de um texto, escreva-as como \\".',
  ledgerWriteOffline: "Você está offline. Nada foi salvo.",
  ledgerWriteUnconfirmed:
    "O servidor não confirmou o salvamento. Verifique antes de tentar novamente.",
  ledgerWriteEarlierSave:
    "Não foi salvo. Este lançamento pode já estar no seu livro por uma tentativa anterior.",
  earlierSaveHint:
    "Se encontrar o lançamento anterior, corrija-o lá. Se não, salve novamente daqui a um minuto ou salve este como outro lançamento.",
  earlierSaveCheck: "Verificar o livro",
  earlierSaveAnother: "Salvar como outro lançamento",
  saveAnywayHint:
    "Se o lançamento estiver certo como está, você pode salvá-lo mesmo assim.",
  saveAnyway: "Salvar mesmo assim",
  ledgerDeleteOffline: "Você está offline. Nada foi excluído.",
  ledgerDeleteUnconfirmed:
    "O servidor não confirmou a exclusão. Verifique antes de tentar novamente.",
  ledgerWriteRateLimited:
    "Alterações demais de uma vez. Aguarde um momento e tente novamente.",
  savedListUpdating: "Alteração salva. A lista ainda está sendo atualizada.",
  ledgerInvalidAccount: "{{value}} não é um nome de conta válido.",
  ledgerInvalidCurrency: "{{value}} não é uma moeda válida.",
  ledgerInvalidTag:
    "#{{value}} não pode ser usado como etiqueta. Use apenas as letras A–Z, dígitos e - _ . /",
  ledgerInvalidLink:
    "^{{value}} não pode ser usado como link. Use apenas as letras A–Z, dígitos e - _ . /",
  ledgerInvalidFlag: "{{value}} não pode ser usado como marca.",
  ledgerEntryOneAtATime: "Edite um lançamento de cada vez.",
  ledgerEntryIndent: "Recue os lançamentos abaixo da linha da data.",
  ledgerEntryDashedDate:
    "Escreva a data como {{date}}. É a mesma data, no formato que o aplicativo salva.",
  ledgerEntryDateIndented:
    "A data deve começar a linha: remova o espaço antes dela.",
  ledgerEntryNotAnEntry:
    "Opções, plugins e inclusões não são lançamentos. Altere-os no editor de arquivos do livro.",
  ledgerEntryControlCharacter:
    "Esta edição adiciona um caractere de controle invisível ({{code}}). Remova-o e salve novamente.",
  openAccountInvalidRoot: "Escolha um tipo de conta válido.",
  openAccountNameRequired: "Digite pelo menos uma parte do nome da conta.",
  openAccountEmptyComponent:
    "As partes do nome da conta não podem ficar vazias.",
  openAccountNamePreview: "Será criada como {{account}}",
  openAccountAlreadyOpen: "{{account}} já está aberta neste livro.",
  openAccountClosesLater:
    "{{account}} já está aberta neste livro e será encerrada em {{date}}.",
  openAccountOpensLater: "{{account}} já está neste livro e abre em {{date}}.",
  openAccountClosed:
    "{{account}} foi encerrada em {{date}} e não pode ser reaberta.",
  openAccountFirstComponentStart:
    "A parte logo após {{root}} deve começar com uma letra maiúscula ou um dígito de 0 a 9 — “{{component}}” não começa. Uma parte mais abaixo pode começar com uma letra como 食, por exemplo Expenses:Food:食物.",
  openAccountUppercaseComponent:
    "Cada parte do nome da conta precisa começar com letra maiúscula ou número.",
  openAccountInvalidCharacters:
    "Use apenas letras, números e hifens nos nomes de conta.",
  transaction: "Transação",
  transactionActions: "Ações da transação",
  loadingMore: "Carregando mais…",
  noMoreEntries: "Não há mais entradas",
  loadMoreFailed: "Não foi possível carregar mais lançamentos.",
  a11yTapToExpand: "Toque duas vezes para expandir",
  a11yTapToCollapse: "Toque duas vezes para recolher",
  noEntries: "Sem registros",
  accountDetailUnavailable:
    "Esta conta não está disponível no livro-razão selecionado.",
  accountDetailUnknown:
    "Não existe nenhuma conta chamada {{account}} neste livro.",
  transactionDetailUnavailable:
    "Esta transação não está disponível no livro-razão selecionado.",
  transactionDetailRemoved:
    "Esta transação foi alterada ou removida. Volte para ver a lista atual.",
  entryDetailRemoved:
    "Este lançamento foi alterado ou removido. Volte para ver a lista atual.",
  transactionErrorOpenFile: "Abrir no editor de arquivos",
  pluginCopyNotice:
    "Um plugin gerou este lançamento a partir de outro, por isso não pode ser editado nem excluído aqui.",
  pluginCopyOpenSource: "Abrir o lançamento de origem",
  paddingNotice:
    "O Beancount inseriu este ajuste para uma verificação de saldo, por isso não pode ser editado nem excluído aqui.",
  editEntry: "Editar lançamento",
  merchantDetailUnavailable:
    "Este comerciante não está disponível no livro-razão selecionado.",
  commitDetailUnavailable:
    "Esta alteração não está disponível no livro-razão selecionado.",
  commitDetailGone: "Esta alteração não está mais disponível.",
  fileEditorUnavailable:
    "Este arquivo não está disponível no livro selecionado.",
  journalLoadError: "Falha ao carregar o diário",
  // entry context (transactions screen)
  journalError: "Erro",
  journalNoData: "Nenhum dado de contexto de entrada disponível",
  dateSectionHeaderTotal: "{{date}}, total do dia {{total}}",
  journalEntryContext: "Contexto da entrada",
  journalBalancesBefore: "Saldos antes da entrada",
  journalBalancesAfter: "Saldos depois da entrada",
  journalSource: "Código-fonte",
  // directive types & entry filters
  open: "Abertura",
  close: "Encerramento",
  balance: "Saldo",
  balanceOffBy: "Diferença de {{amount}}",
  note: "Nota",
  document: "Documento",
  pad: "Ajuste",
  price: "Preço",
  custom: "Personalizado",
  event: "Evento",
  query: "Consulta",
  commodity: "Moeda ou ativo",
  cleared: "Conciliada",
  pending: "Pendente",
  entryUpcoming: "Futuro",
  entryForecast: "Previsão",
  entryNotBooked: "Não lançada, não conta",
  other: "Outras",
  budget: "Orçamento",
  metadata: "Metadados",
  accountOwnPostings: "{{name}} (próprias)",
  accountClosedOn: "Encerrada · {{date}}",
  postings: "Lançamentos",
  details: "Detalhes",
  tags: "Tags",
  links: "Links",
  showMarkedTransactions: "Mostrar transações com {{mark}}",
  // reports tab
  reports: "Relatórios",
  netProfit: "Lucro líquido",
  cashFlow: "Fluxo de caixa",
  cashFlowRefunds: "Reembolsos",
  cashFlowClawbacks: "Estornos",
  moneyFlow: "Fluxo de dinheiro",
  cashFlowEmpty: "Sem fluxo de caixa neste período",
  savings: "Poupança",
  // feed
  latestUpdates: "Últimas alterações",
  // unmatched route fallback
  notFoundTitle: "Página não encontrada",
  notFoundBody: "Esse link não leva a lugar nenhum no app.",
  notFoundGoHome: "Ir para o início",
  // home dashboard
  seeAll: "Ver tudo",
  seeAllCard: "Ver tudo: {{title}}",
  seeAllAccounts: "Ver todas as contas",
  netWorth: "Valor líquido",
  noAccounts: "Sem contas",
  reportsNoExpenses: "Sem despesas neste período",
  reportsNoIncome: "Sem receitas neste período",
  recentTransactions: "Transações recentes",
  recentTransactionsEmpty: "Ainda não há transações",
  recentTransactionsUpcoming:
    "Nada até hoje. Os lançamentos futuros aparecem em Transações.",
  recentTransactionsEmptyRange: "Sem transações neste período",
  spending: "Gastos",
  spendingSubtitle: "Este mês em relação ao anterior",
  spendingChartSummary:
    "Gastos: mês passado {{lastMonth}}, este mês {{thisMonth}}.",
  spendingEmpty: "Ainda não há despesas",
  spendingEmptyRecent: "Sem despesas este mês nem no mês passado",
  thisMonth: "Este mês",
  lastMonth: "Mês passado",
  range1M: "1M",
  range3M: "3M",
  range6M: "6M",
  rangeYTD: "ANO",
  range1Y: "1A",
  rangeLastYear: "AA",
  rangeAll: "TUDO",
  rangeSpoken1M: "1 mês",
  rangeSpoken3M: "3 meses",
  rangeSpoken6M: "6 meses",
  rangeSpokenYTD: "Ano até hoje",
  rangeSpoken1Y: "1 ano",
  rangeSpokenLastYear: "Ano passado",
  rangeSpokenAll: "Todo o período",
  // edit / delete transaction
  editTransaction: "Editar transação",
  deleteTransaction: "Excluir",
  deleteTransactionTitle: "Excluir transação",
  deleteTransactionMessage:
    "Tem certeza de que deseja excluir esta transação? Esta ação não pode ser desfeita.",
  deleteSuccess: "Transação excluída",
  deleteFailed: "Falha ao excluir a transação",
  deleteTransactionChanged:
    "Esta transação foi alterada noutro local. Volte atrás e abra-a novamente para a eliminar.",
  deleteAnywayHint:
    "Se a transação deve ser excluída, você pode excluí-la mesmo assim.",
  deleteAnyway: "Excluir mesmo assim",
  editSuccess: "Transação salva",
  editFailed: "Falha ao salvar a transação",
  editTransactionEmpty:
    "Não é possível salvar um lançamento vazio. Para remover a transação, use Excluir no detalhe dela.",
  editTransactionLoadFailed: "Falha ao carregar a transação",
  editTransactionSource:
    "Edite o código beancount abaixo. Uma soma de verificação desatualizada ou beancount inválido será recusado com erro.",
  editConflict:
    "A transação foi alterada em outro lugar. Recarregue e tente novamente.",
  editEntrySuccess: "Lançamento salvo",
  editEntryFailed: "Falha ao salvar o lançamento",
  editEntryEmpty:
    "Não é possível salvar um lançamento vazio. Para remover o lançamento, exclua-o no editor de arquivos do livro.",
  editEntryLoadFailed: "Falha ao carregar o lançamento",
  editEntryConflict:
    "O lançamento foi alterado em outro lugar. Recarregue e tente novamente.",
  // receipt capture
  scanReceipt: "Escanear recibo",
  receiptTakePhoto: "Tirar foto",
  receiptChooseLibrary: "Escolher da galeria",
  receiptFlash: "Flash",
  receiptFlashOff: "Desligado",
  receiptFlashOn: "Ligado",
  receiptRetake: "Repetir",
  receiptTryAgain: "Tentar novamente",
  receiptUpload: "Enviar",
  receiptOpenSettings: "Abrir Ajustes",
  receiptAllowCamera: "Permitir a câmera",
  receiptCancel: "Cancelar",
  receiptUploading: "Enviando a foto…",
  receiptUploadingProgress: "A enviar a foto… {{percent}}%",
  receiptParsing: "A IA está lendo seu recibo…",
  receiptRevealTitle: "Foi isto que lemos",
  receiptRevealSpoken: "Recibo lido: {{summary}}",
  // Deliberately a proposal: nothing is written to the ledger until the user
  // saves on the next screen.
  receiptRevealHint:
    "Nada foi salvo ainda — confira os detalhes na próxima tela.",
  total: "Total",
  receiptParseFailed: "Não foi possível ler o recibo. Tente novamente.",
  receiptParseFailedCharged:
    "Não foi possível ler o recibo. Esta tentativa usou parte da utilização de IA deste mês.",
  receiptNotAvailable:
    "A leitura de recibos não está configurada neste servidor.",
  receiptUploadFailed: "Falha no envio. Tente novamente.",
  receiptCameraPermission:
    "É preciso acesso à câmera para fotografar seu recibo. Ative nos Ajustes.",
  receiptLibraryPermission:
    "É preciso acesso à galeria para escolher um recibo. Ative nos Ajustes.",
  receiptCameraNotReady:
    "A câmera não está pronta. Tente novamente ou escolha entre as fotos.",
  receiptTooLarge:
    "Esta imagem é grande demais para ser lida (mais de 5 MB ou mais de 8000 pixels por lado). Escolha uma menor.",
  receiptCurrencyFromLedger:
    "Não foi possível ler a moeda do recibo. Os valores estão em {{currency}}, a moeda do seu livro.",
  // notifications
  notificationsBell: "Notificações",
  notificationsTitle: "Notificações",
  notificationsErrorsSection: "Erros do livro-razão",
  notificationsChangesSection: "Alterações recentes",
  notificationsShowMoreErrors: "Mostrar mais ({{count}})",
  notificationsLedgerHealthy: "O livro-razão está saudável — sem erros.",
  notificationsNoChanges: "Sem alterações recentes.",
  notificationsShowOlder: "Mostrar alterações anteriores",
  commitNoMessage: "(sem mensagem)",
  // commit detail
  commitDetailAuthor: "Autor",
  commitDetailStats: "Estatísticas",
  commitDetailFiles: "Arquivos",
  commitFileAdded: "Adicionado",
  commitFileDeleted: "Excluído",
  commitFileRenamedFrom: "Renomeado de {{name}}",
  commitDetailDiff: "Diferenças",
  commitDetailShowMore: {
    one: "Mostrar mais {{count}} linha",
    many: "Mostrar mais {{count}} linhas",
    other: "Mostrar mais {{count}} linhas",
  },
  commitDetailNoDiff: "Nenhuma diferença disponível.",
  commitDetailAdditions: {
    one: "+{{count}} linha",
    many: "+{{count}} linhas",
    other: "+{{count}} linhas",
  },
  commitDetailDeletions: {
    one: "-{{count}} linha",
    many: "-{{count}} linhas",
    other: "-{{count}} linhas",
  },
  // ledger file browser
  ledgerLoadError: "Falha ao carregar",
  ledgerEmpty: "Sem arquivos",
  ledgerEmptyHint:
    "Crie um arquivo do livro-razão aqui ou puxe para baixo para atualizar.",
  ledgerRefreshHint: "Puxe para baixo para carregar esta pasta de novo.",
  ledgerCreateFile: "Criar arquivo",
  ledgerCreateFileTitle: "Novo arquivo do livro-razão",
  ledgerCreateFileMessage:
    "Digite um nome único de arquivo .bean ou .beancount. Sem a extensão, .bean é adicionado.",
  ledgerCreateFilePlaceholder: "investments.bean",
  ledgerCreateFileSuccess: "{{name}} criado",
  ledgerCreateFileSuccessIn: "{{name}} criado em {{ledger}}",
  ledgerCreateFileFailed: "Falha ao criar o arquivo",
  ledgerCreateFileInclude:
    "Adicionar a main.bean para que os lançamentos contem",
  ledgerCreateFileIncludeFailed:
    "{{name}} foi criado, mas não foi possível adicioná-lo a main.bean. Os lançamentos não contarão até que seja incluído.",
  ledgerFileNameExists: "Já existe um arquivo chamado {{name}}",
  ledgerFolderNameExists: "Já existe uma pasta chamada {{name}}",
  ledgerFileNameExtension: "Use um nome .bean ou .beancount",
  ledgerFileNamePath: "Use um nome sem \\, .. ou nomes de pasta vazios",
  ledgerFileNameGit: "Não é possível criar arquivos dentro de .git",
  ledgerFileNamePortable:
    'Evite < > : " | ? *, partes que terminem em ponto ou espaço e nomes como con ou nul',
  ledgerDeleteFile: "Excluir {{name}}",
  ledgerFilesFolderLabel: "{{name}}, pasta",
  ledgerFilesFileLabel: "{{name}}, arquivo",
  ledgerFileNotText: "Não pode ser aberto no app",
  ledgerDeleteFileTitle: "Excluir arquivo do livro-razão",
  ledgerDeleteFileMessage: 'Excluir "{{name}}"? Isso não pode ser desfeito.',
  ledgerDeleteFileConfirm: "Excluir",
  ledgerDeleteFileIncludedMessage:
    "“{{name}}” é incluído por {{includers}}. Remover a inclusão e excluir o arquivo? Isso não pode ser desfeito.",
  ledgerDeleteFileRemoveInclude: "Remover inclusão e excluir",
  ledgerDeleteFileSuccess: "{{name}} excluído",
  ledgerDeleteFileFailed: "Falha ao excluir o arquivo",
  ledgerDeleteFileChanged:
    "Este arquivo mudou em outro lugar. A lista foi atualizada; tente de novo.",
  ledgerMainFileProtected: "main.bean não pode ser excluído",
  // ledger file editor
  ledgerEditorSave: "Salvar",
  ledgerEditorSaving: "Salvando…",
  ledgerEditorLoading: "Carregando…",
  ledgerEditorSaveSuccess: "Arquivo salvo",
  ledgerEditorSaveFailed: "Falha ao salvar",
  ledgerEditorSaveLeftErrorsTitle: "Salvo, com um novo erro no livro",
  ledgerEditorSaveLeftErrors:
    "O arquivo foi salvo, mas seu livro agora tem um erro que não tinha antes: {{error}}",
  ledgerEditorViewErrors: "Ver erros",
  ledgerEditorLoadFailed: "Falha ao carregar o arquivo",
  ledgerEditorFileUnavailable: "Este arquivo não está mais no livro-razão.",
  ledgerEditorBackToFiles: "Voltar para arquivos",
  ledgerEditorUnsavedTitle: "Alterações não salvas",
  ledgerEditorUnsavedMessage: "Descartar suas alterações?",
  ledgerEditorDiscardChanges: "Descartar",
  ledgerEditorConflictTitle: "Arquivo alterado",
  ledgerEditorConflictMessage:
    "Este arquivo foi alterado remotamente. Salvar seu texto por cima ou copiá-lo e carregar a nova versão?",
  ledgerEditorOverwrite: "Substituir",
  ledgerEditorCopyReload: "Copiar e recarregar",
  ledgerEditorOverwriteTitle: "Substituir as alterações remotas?",
  ledgerEditorOverwriteMessage:
    "Seu texto substitui a versão salva em outro lugar. As alterações dela serão perdidas.",
  ledgerEditorFileGoneTitle: "Arquivo excluído",
  ledgerEditorFileGoneMessage:
    "Este arquivo foi excluído ou movido em outro lugar e não pode ser salvo. Seu texto continua aqui: copie-o ou salve-o como um novo arquivo no mesmo caminho.",
  ledgerEditorRecreate: "Salvar como novo arquivo",
  ledgerEditorSaveFailedHint:
    "Seu texto continua aqui. Tente de novo em instantes.",
  ledgerEditorAccessRemoved:
    "Você não pode mais editar este livro. Seu texto continua aqui: copie-o para guardá-lo.",
  ledgerEditorAccessUnread:
    "Não foi possível verificar se você pode editar este livro.",
  ledgerEditorCopyFailed:
    "Não foi possível copiar seu texto, então o arquivo não foi recarregado.",
  ledgerEditorReload: "Recarregar",
  ledgerEditorKeepEditing: "Continuar editando",
  keyboardAccessoryInsert: "Inserir {{symbol}}",
  keyboardInsertDate: "Inserir a data de hoje",
  keyboardInsertCleared: "Inserir marca de conciliado",
  keyboardInsertPending: "Inserir marca de pendente",
  keyboardInsertQuotes: "Inserir aspas",
  keyboardInsertColon: "Inserir dois-pontos",
  keyboardInsertTab: "Inserir tabulação",
  keyboardInsertMinus: "Inserir menos",
  keyboardInsertTag: "Inserir etiqueta",
  keyboardInsertLink: "Inserir link",
  keyboardAccessoryDismiss: "Ocultar teclado",
  ledgerEditorErrorLine: "linha {{line}}",
  ledgerEditorJumpToLine: "Ir para a linha {{line}}",
  ledgerEditorErrorCount: {
    one: "{{count}} erro",
    many: "{{count}} erros",
    other: "{{count}} erros",
  },
  // budget — dated spending/income targets per account, stored as
  // `custom "budget"` directives. Copy mirrors the dashboard's page.budget.*
  // namespace so the two clients speak the same language.
  budgetActual: "Real",
  budgetVariance: "Variação",
  budgetAboveTarget: "Acima da meta",
  budgetBelowTarget: "Abaixo da meta",
  budgetOnTarget: "Dentro da meta",
  budgetInProgress: "Em curso",
  budgetHistoryCount: {
    one: "{{count}} entrada",
    many: "{{count}} entradas",
    other: "{{count}} entradas",
  },
  budgetNoBudgetsFound: "Nenhum orçamento encontrado",
  budgetNoBudgetsFoundDescription:
    "Defina uma meta para uma conta de receitas ou despesas e comece a acompanhar.",
  budgetEmptyStateCta: "Adicionar seu primeiro orçamento",
  budgetPanelEmpty: "Defina uma meta de receitas ou despesas",
  budgetPanelEmptyGuest: "Entre para definir metas de gastos",
  budgetPanelEmptyReader: "Este livro não tem orçamentos",
  budgetNoBudgetsFoundReader:
    "Nenhuma meta de gastos foi definida neste livro.",
  ledgerEmptyHintReader: "Puxe para baixo para atualizar.",
  budgetPanelRowValue:
    "{{actual}} de {{budget}}, {{percent}}% utilizado, {{status}}",
  budgetPanelRowValueIncome:
    "{{actual}} de uma meta de {{budget}}, {{percent}}% alcançado, {{status}}",
  budgetPanelRowValueNoBudget: "{{actual}} de {{budget}}, {{status}}",
  budgetPercentUsed: "{{percent}}% utilizado",
  budgetPercentReached: "{{percent}}% alcançado",
  budgetStartsOn: "Começa em {{date}}",
  budgetLoadFailed: "Falha ao carregar os orçamentos",
  budgetIntervalDaily: "Diário",
  budgetIntervalWeekly: "Semanal",
  budgetIntervalMonthly: "Mensal",
  budgetIntervalQuarterly: "Trimestral",
  budgetIntervalYearly: "Anual",
  budgetIntervalFiscalYear: "Por ano fiscal",
  budgetIntervalFiscalQuarter: "Por trimestre fiscal",
  budgetIntervalAdjDaily: "diário",
  budgetIntervalAdjWeekly: "semanal",
  budgetIntervalAdjMonthly: "mensal",
  budgetIntervalAdjQuarterly: "trimestral",
  budgetIntervalAdjYearly: "anual",
  budgetIntervalAdjFiscalYear: "por ano fiscal",
  budgetIntervalAdjFiscalQuarter: "por trimestre fiscal",
  // add / update budget
  budgetAdd: "Adicionar orçamento",
  budgetUpdate: "Atualizar orçamento",
  budgetAccountPlaceholder: "Expenses:Groceries",
  budgetAccountNotSelected: "Nenhuma conta escolhida",
  budgetReplacesCurrent: "Substitui o orçamento atual desta conta.",
  budgetAccountsOnly:
    "Os orçamentos se aplicam apenas a contas de receitas e despesas.",
  budgetAccountHelp:
    "Os orçamentos se aplicam a uma conta. Uma entrada mais recente para a mesma conta e moeda entra em vigor na sua data.",
  budgetInterval: "Intervalo",
  budgetIntervalNotWritable:
    "O aplicativo não consegue salvar um orçamento por ano fiscal ou por trimestre fiscal. Escolha outro intervalo para atualizar este orçamento.",
  budgetCurrencyNotAllowed:
    "{{name}} está aberta só para {{currencies}}, então o livro vai recusar {{currency}}.",
  budgetSelectInterval: "Selecionar intervalo",
  budgetAmount: "Valor",
  budgetAmountInvalid: "Insira um número, como 500 ou 49.99.",
  budgetSaveFailed: "Falha ao salvar o orçamento",
  // delete
  budgetDelete: "Excluir",
  budgetUpdateNamed: "Atualizar o orçamento de {{account}}, {{currency}}",
  budgetDeleteNamed: "Excluir a entrada de orçamento de {{date}}, {{amount}}",
  budgetDeleteTitle: "Excluir orçamento",
  budgetDeleteMessage:
    "Excluir o orçamento {{interval}} de {{amount}} para {{account}} em vigor em {{date}}? Isso remove uma única entrada e não pode ser desfeito.",
  budgetDeleteFailed: "Falha ao excluir o orçamento",
  budgetDeleteChanged:
    "Este lançamento de orçamento mudou em outro lugar. O histórico foi atualizado; tente de novo.",

  // The month's AI allowance is spent (receipt capture)
  agentQuotaBody:
    "Esgotou a utilização de IA deste mês. É reposta no próximo mês.",

  createLedgerTitle: "Novo livro",
  createLedgerSubmit: "Criar",
  createLedgerName: "Nome",
  createLedgerNamePlaceholder: "my-book",
  createLedgerNameRequired: "Digite um nome de livro.",
  createLedgerNameMaxLength: "O nome deve ter 100 caracteres ou menos.",
  createLedgerDescriptionMaxLength:
    "A descrição pode ter no máximo 2048 caracteres.",
  createLedgerNameInvalid:
    "Use pelo menos uma letra latina (A–Z) ou um dígito (0–9): o nome passa a fazer parte do endereço web do livro.",
  createLedgerNameConflict: "Já existe um livro com este nome.",
  createLedgerNameReserved:
    "Esse nome era de um livro renomeado e ainda redireciona para ele. Escolha outro nome.",
  createLedgerCreated: "{{name}} criado",
  createLedgerSlugPreview: "Será criado como {{slug}}",
  createLedgerDescription: "Descrição",
  createLedgerDescriptionPlaceholder: "Opcional",
  createLedgerPrivate: "Privado",
  createLedgerTemplate: "Modelo",
  createLedgerTemplateStarter: "Inicial",
  createLedgerTemplateStarterHint:
    "Livros vazios com um plano de contas padrão.",
  createLedgerTemplateSample: "Exemplo",
  createLedgerTemplateSampleHint:
    "Transações de exemplo para explorar o aplicativo.",
  createLedgerCurrency: "Moeda",
  createLedgerCurrencyHint:
    "A moeda em que seus livros são apresentados. As contas podem conter outras moedas.",
  createLedgerCurrencyInvalid: "Escolha um código de moeda como USD ou EUR.",
  createLedgerCurrencyUnsupported:
    "Este servidor ainda não pode definir uma moeda. Escolha USD ou atualize o servidor.",
  ledgerOwnerLimitReached:
    "Este livro atingiu o limite de {{limit}} lançamentos do proprietário. Apenas o proprietário pode aumentá-lo.",
  ledgerOwnLimitReached:
    "Este livro atingiu o limite de {{limit}} lançamentos do seu plano.",
  ledgerOwnerSizeLimitReached:
    "Esta alteração levaria o livro a {{size}}, acima do limite de tamanho de {{limit}} do proprietário. Excluir arquivos ou lançamentos libera espaço. Apenas o proprietário pode aumentar o limite.",
  ledgerOwnSizeLimitReached:
    "Esta alteração levaria o livro a {{size}}, acima do limite de tamanho de {{limit}} do seu plano. Excluir arquivos ou lançamentos libera espaço.",
  createLedgerPlanLimit:
    "Você atingiu o limite de livros do seu plano {{plan}} ({{limit}}).",
  createLedgerTierLimit:
    "Foi atingido o limite de livros. Não é possível criar outro.",
  createLedgerGenericError: "Não foi possível criar o livro. Tente novamente.",
  createLedgerUnconfirmed:
    "O servidor não confirmou o novo livro. Toque em Criar novamente; ele não será criado duas vezes.",
  createLedgerDrawerRow: "Novo livro",
  createLedgerEmptyTitle: "Ainda não há livros",
  createLedgerEmptyBody: "Crie um livro ou descubra exemplos públicos.",
  createLedgerEmptyCreate: "Criar",
  createLedgerEmptyDiscover: "Descobrir",
  ledgerGuardTitle: "Nenhum livro selecionado",
  ledgerGuardMessage: "Crie um livro ou descubra um para continuar.",
  removePosting: "Remover lançamento",
  toggleAmountSign: "Alternar sinal do valor",
  postingSignToggle: "Sinal de {{account}}",
  signPlus: "Mais",
  signMinus: "Menos",
  incomeExpenseChartSummary: {
    one: "Receitas e despesas em {{count}} mês. Receitas {{income}}, despesas {{expense}}, líquido {{net}}.",
    many: "Receitas e despesas em {{count}} meses. Receitas {{income}}, despesas {{expense}}, líquido {{net}}.",
    other:
      "Receitas e despesas em {{count}} meses. Receitas {{income}}, despesas {{expense}}, líquido {{net}}.",
  },
  cashFlowChartSummary:
    "Fluxo de caixa de receitas para despesas. Receitas {{income}}, despesas {{expenses}}.",
  cashFlowChartSummaryWithSavings:
    "Fluxo de caixa de receitas para despesas. Receitas {{income}}, despesas {{expenses}}, poupança {{savings}}.",
  cashFlowChartSummaryWithShortfall:
    "Fluxo de caixa de receitas para despesas. Receitas {{income}}, despesas {{expenses}}, da poupança {{shortfall}}.",
  sankeyIncomeNodeLabel: "{{name}} (receitas)",
  sankeyExpensesNodeLabel: "{{name}} (despesas)",
  ledgerNavigateUp: "Subir uma pasta",
  ledgerNavigateUpTo: "Subir para {{folder}}",
  openLedgerDrawer: "Abrir menu",
  back: "Voltar",
  postingAmountLabel: "Valor de {{account}}",
  postingNumber: "Lançamento {{number}}",
  postingAmountHint:
    "Informe o valor. Use o botão de sinal para alternar entre positivo e negativo.",
  expandAccount: "Expandir {{account}}",
  collapseAccount: "Recolher {{account}}",
  breakdownRowShareSpending: "{{amount}}, {{percent}}% das despesas",
  breakdownRowShareEarnings: "{{amount}}, {{percent}}% da renda",
  budgetChartSummary: {
    one: "Orçado versus realizado em {{span}}. Realizado {{actual}} de {{budget}} orçado em {{count}} período, {{missed}}.",
    many: "Orçado versus realizado em {{span}}. Realizado {{actual}} de {{budget}} orçado em {{count}} períodos, {{missed}}.",
    other:
      "Orçado versus realizado em {{span}}. Realizado {{actual}} de {{budget}} orçado em {{count}} períodos, {{missed}}.",
  },
  budgetSummaryOverTarget: "{{count}} acima da meta",
  budgetSummaryBelowTarget: "{{count}} abaixo da meta",
  feedSourceLedger: "Livro",
  feedSourceBlog: "Blog",
  feedSourceRelease: "Versão",
  reportsThroughLatestMonth:
    "Mostrando até {{month}}, o último mês com lançamentos.",
  merchantTotalAtRates: "{{amount}} às taxas registradas",
  merchantScheduledTotal: "{{amount}} agendado",
  merchantTotalAsPaid: "{{amount}} conforme pago",
  feedCommittedTo: "Alteração em {{ledger}}",
  feedCreatedLedger: "Livro {{ledger}} criado",
  feedPushCommits: {
    one: "{{count}} alteração",
    many: "{{count}} alterações",
    other: "{{count}} alterações",
  },
  profile: "Perfil",
  signedInAs: "Sessão iniciada como {{name}}, {{email}}",
  openSettings: "Abre as configurações",
  profileFirstName: "Nome",
  profileLastName: "Sobrenome",
  profileUsername: "Nome de usuário",
  profileUsernameHint:
    "Os endereços web dos seus livros-razão começam com o seu nome de usuário, então alterá-lo também os altera.",
  profileUsernameRequired: "Digite um nome de usuário",
  profileNameTooLong: "No máximo 100 caracteres.",
  profileUsernameRule:
    "Use de 1 a 20 caracteres: minúsculas a–z e dígitos 0–9, com sublinhados só entre eles e um de cada vez.",
  profileUsernameReserved: "Esse nome de usuário é reservado. Escolha outro.",
  profileUsernameTaken: "Esse nome de usuário já está em uso",
  profileEmail: "E-mail",
  profileEmailReadOnly: "O e-mail não pode ser alterado aqui",
  profileNotSet: "Não definido",
  profilePhotoFromGravatar: "Foto do Gravatar",
  profileAddGravatar: "Adicione uma foto no Gravatar",
  profileUpdated: "Perfil atualizado",
  multiplePostings: "Vários lançamentos",
};
