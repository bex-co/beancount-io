import { en } from "./en";
import type { Translations } from "../common/translation-types";

export const ca: Translations = {
  ...en,
  guestTryExample: "Prova un exemple",
  guestChooseExample: "Tria un exemple",
  guestReadOnly: "Exemple de només lectura",
  guestSignInHint: "Obre l'inici de sessió",
  guestReadOnlyEditor:
    "Exemple de només lectura. Inicieu la sessió per editar el vostre llibre.",
  guestExit: "Surt dels exemples",
  guestIntroduction:
    "Exploreu informes reals sense compte. Aquests llibres són de només lectura.",
  guestExample0: "Finances quotidianes",
  guestExample1: "Finances d’empresa",
  guestExample2: "Cartera de criptomonedes",
  guestExampleDescription0: "Ingressos, despeses, estalvis i inversions.",
  guestExampleDescription1: "Els estats financers públics de NVIDIA.",
  guestExampleDescription2: "Actius digitals, preus i valors de mercat.",
  guestConnectionError:
    "No s’ha pogut carregar aquest exemple. Comproveu la connexió i torneu-ho a provar.",
  guestUnavailable:
    "Aquest exemple ja no és públic o no està disponible. Trieu-ne un altre.",
  guestNoExamples:
    "No hi ha exemples públics disponibles en aquest servidor. Torneu-ho a provar o trieu un altre servidor a la pantalla de benvinguda.",
  discoveryTitle: "Explora els llibres",
  discoveryTab_yours: "Els vostres llibres",
  discoveryTab_starred: "Preferits",
  discoveryTab_explore: "Explora",
  discoverySearch: "Cerca llibres",
  discoveryClear: "Esborra la cerca",
  clearSearch: "Esborra la cerca",
  discoveryOpen: "Obre {{name}}",
  discoveryStar: "Desa {{name}} als preferits",
  discoveryUnstar: "Treu {{name}} dels preferits",
  discoveryPrivate: "Privat",
  discoveryPublic: "Públic",
  discoveryCurrent: "Actual",
  discoveryLoading: "S’estan carregant els llibres…",
  discoveryLoadMore: "Carrega’n més",
  discoveryRetry: "Torna-ho a provar",
  discoveryNoMatches: "Cap llibre coincideix amb la cerca.",
  discoveryEmpty_yours:
    "Els vostres llibres apareixeran aquí. Exploreu llibres públics per començar.",
  discoveryEmpty_starred:
    "Deseu un llibre als preferits per trobar-lo aquí la propera vegada.",
  discoveryEmpty_explore: "No s’han trobat llibres públics.",
  discoveryLoadError:
    "No s’han pogut carregar els llibres. Torneu-ho a provar.",
  discoveryActionError:
    "No s’ha pogut completar l’acció. Comproveu la connexió i l’accés al llibre i torneu-ho a provar.",
  ledgerReadOnly:
    "Aquest llibre és de només lectura. Trieu un llibre que pugueu editar per fer-hi canvis.",
  formLedgerNotSelected:
    "Aquest formulari és per a un llibre que no està seleccionat.",
  ledgerGoneTitle: "Aquest llibre ja no està disponible",
  ledgerGoneMessage:
    "S’ha eliminat, reanomenat o deixat de compartir. Trieu un altre llibre per continuar.",
  ledgerEditorNotUtf8:
    "Aquest fitxer no és text UTF-8. Editar-lo aquí en canviaria alguns caràcters, així que s’obre només en lectura. Editeu-lo en un ordinador.",
  ledgerEditorTooLarge:
    "Aquest fitxer és massa gran per obrir-lo al telèfon, així que és només de lectura. Editeu-lo en un ordinador.",
  ledgerEditorTooLargeToEdit:
    "Aquest fitxer supera 1 MiB, més del que es pot desar des del telèfon, així que és només de lectura. Editeu-lo al web o amb la CLI.",

  // bottom tab bar
  home: "Inici",
  ledger: "Llibre",
  files: "Fitxers",
  journal: "Diari",
  settings: "Configuració",
  merchants: "Comerciants",
  openInBrowser: "Obre al navegador",
  shareLink: "Comparteix l'enllaç",
  copyLink: "Copia l'enllaç",
  drawerCurrentLedger: "Llibre actual",
  drawerNew: "Nou",
  drawerLedgerActions: "Accions per a {{name}}",
  drawerPrivateLinkHint:
    "Els destinataris necessiten accés per obrir aquest enllaç.",
  drawerPublicLinkHint:
    "Qualsevol persona amb l’enllaç pot consultar aquest llibre.",
  merchantsSearchPlaceholder: {
    one: "Cerca {{count}} comerciant…",
    many: "Cerca {{count}} comerciants…",
    other: "Cerca {{count}} comerciants…",
  },
  merchantsTransactionCount: {
    one: "{{count}} transacció",
    many: "{{count}} transaccions",
    other: "{{count}} transaccions",
  },
  merchantsEmptyTitle: "Encara no hi ha comerciants",
  merchantsEmptyMessage:
    "Els beneficiaris de les vostres transaccions apareixeran aquí com un directori cercable.",
  merchantsNoSearchResults: "Cap comerciant coincideix amb la cerca.",
  merchantsLoadError: "No s'han pogut carregar els comerciants",
  merchantsSortByCount: "Ordena per nombre de transaccions",
  merchantsSortAlphabetical: "Ordena alfabèticament",
  merchantsRecurringSection: "Recurrent",
  merchantsAllSection: "Tots els comerciants",
  merchantsRecurringBadge: "Recurrent",
  merchantsCadenceWeekly: "Setmanal",
  merchantsCadenceBiweekly: "Cada 2 setmanes",
  merchantsCadenceSemimonthly: "Dos cops al mes",
  merchantsCadenceMonthly: "Mensual",
  merchantsCadenceBimonthly: "Cada 2 mesos",
  merchantsCadenceQuarterly: "Trimestral",
  merchantsCadenceSemiannual: "Cada 6 mesos",
  merchantsCadenceYearly: "Anual",
  merchantsCadenceIrregular: "Irregular",
  merchantsCadenceUnknown: "Historial insuficient",
  merchantsCadenceInactive: "Sense pagaments recents",
  merchantsNextExpected: "Proper {{date}}",
  merchantsDueOn: "Venç el {{date}}",
  merchantsOverdue: "Vençut",
  merchantsLastPaid: "Últim pagament {{date}}",
  merchantsScheduled: "Programat per al {{date}}",
  merchantsTypicalApprox: "aproximadament {{amount}}",
  merchantsRecurringToggle: "Recurrent",
  merchantsRecurringToggleHelper:
    "Si aquest comerç es tracta com a recurrent. L’elecció manual preval sobre la detecció i es guarda en aquest dispositiu.",
  merchantDetailDateRange: "{{first}} – {{last}}",
  merchantDetailLoadError: "No s'ha pogut carregar el comerç",
  merchantDetailEmptyTitle: "Sense transaccions",
  merchantDetailEmptyMessage:
    "Cap transacció no coincideix exactament amb aquest comerç.",
  merchantDetailLoadingMore: "S'està carregant més…",
  // mine
  reviewApp: "Us agrada? Deixeu una ressenya :)",
  helpCenter: "Centre d'ajuda",
  currentLanguage: "Idioma",
  currentVersion: "Versió",
  theme: "Tema",
  themeLight: "Clar",
  themeDark: "Fosc",
  themeSystem: "Sistema",
  // layout direction — only a switch that crosses it costs a restart
  restartForLayoutTitle: "Reinicia per canviar la disposició",
  restartForLayoutMessage:
    "{{language}} es llegeix en l'altra direcció, així que el Beancount s'ha de reiniciar per disposar-se correctament. Si ho ometeu, l'idioma canvia ara i la disposició ho farà el pròxim cop que obriu l'aplicació.",
  restartNow: "Reinicia ara",
  // logout alert
  logoutAlertMsg: "Esteu segur que voleu tancar la sessió?",
  logoutAlertCancel: "Cancel·lar",
  logoutAlertConfirm: "Tancar sessió",
  logout: "Tancar sessió",
  // Offline / stale cache
  staleDataNotice:
    "Es mostren xifres en memòria cau — poden no estar actualitzades",
  // delete account alert
  deleteAccountAlertMsg:
    "Esteu segur que voleu eliminar el vostre compte? Aquesta acció no es pot desfer i eliminarà permanentment totes les vostres dades.",
  deleteAccountAlertCancel: "Cancel·lar",
  deleteAccountAlertConfirm: "Eliminar compte",
  deleteAccount: "Eliminar compte",
  deleteAccountDescription: "Eliminar permanentment el compte i les dades",
  ledgers: "Llibres",
  deleteAccountConfirmTitle: "Confirmar eliminació del compte",
  deleteAccountConfirmMessage:
    'Per confirmar, escriviu "sudo delete my account" a continuació:',
  deleteAccountConfirmPhrase: "sudo delete my account",
  deleteAccountConfirmMismatch: "Escriviu la frase exactament com es mostra.",
  deleteAccountConfirmPlaceholder: "Escriu la frase aquí",
  deleteAccountSuccess: "Compte eliminat",
  deleteAccountFailed: "No s'ha pogut eliminar el compte. Torneu-ho a provar.",
  deleteAccountInProgress: "S'està eliminant el compte…",
  deleteAccountAppStoreTitle:
    "La vostra subscripció de l’App Store continua facturant-se",
  deleteAccountAppStoreMessage:
    "Eliminar el compte no la cancel·la. Apple us continuarà cobrant fins que la cancel·leu a la configuració de subscripcions del vostre compte d’Apple.",
  deleteAccountAppStoreContinue: "Continua",
  // settings sections
  appSettings: "Configuració de l'aplicació",
  accountSettings: "Compte",
  plan: "Pla",
  planFree: "Pla gratuït",
  planPremium: "Premium",
  planGrowth: "Creixement",
  planOrganization: "Organització",
  planEnterprise: "Empresa",
  planMonthly: "Mensual",
  planYearly: "Anual",
  planRenewsOn: "Es renova el {{date}}",
  planEndsOn: "Acaba el {{date}}",
  planChangesOn: "Canvia el {{date}}",
  planChangesToOn: "Canvia a {{plan}} el {{date}}",
  planPaymentFailed: "El pagament de la renovació ha fallat",
  planStartsOn: "Comença el {{date}}",
  planDeferredStartAppStore:
    "El vostre pla de l’App Store acaba el {{date}}. Aquest pla comença llavors.",
  planDeferredStartGooglePlay:
    "El vostre pla de Google Play acaba el {{date}}. Aquest pla comença llavors.",
  planBilledByStripe: "Facturat a través de Stripe",
  planBilledByAppStore: "Facturat a través de l’App Store",
  planBilledByGooglePlay: "Facturat a través de Google Play",
  planManagedOnIos: "Es gestiona a l’iPhone o l’iPad",
  planManagedOnAndroid: "Es gestiona en un dispositiu Android",
  planSheetHeading: "Tria un pla",
  planRowLedgers: "Llibres",
  planRowCollaborators: "Col·laboradors per llibre",
  planRowEntries: "Assentaments per llibre",
  planRowLedgerSize: "Mida per llibre",
  planRowAiTokens: "Tokens de l’Assistent d’IA al mes",
  planUnlimited: "Il·limitat",
  planPricePerMonth: "{{price}} al mes",
  planPricePerYear: "{{price}} l’any",
  planRenewalAppStore:
    "Els plans es renoven automàticament al preu indicat, cada mes o cada any, fins que els cancel·leu. El càrrec es fa al vostre compte d’Apple quan confirmeu la compra i de nou dins de les 24 hores prèvies al final de cada període. Per aturar la renovació següent, cancel·leu-la almenys 24 hores abans del final del període a la configuració de subscripcions del vostre compte d’Apple.",
  planRenewalGooglePlay:
    "Els plans es renoven automàticament al preu indicat, cada mes o cada any, fins que els cancel·leu. El càrrec es fa al vostre compte de Google Play quan confirmeu la compra i de nou a l’inici de cada període. Podeu cancel·lar-los en qualsevol moment a les subscripcions de Google Play. El pla es manté fins al final del període pagat.",
  planTermsOfUse: "Condicions d’ús",
  planPrivacyPolicy: "Política de privadesa",
  planManageSubscription: "Gestiona la subscripció",
  planRequestRefund: "Sol·licita un reemborsament",
  planStoreActionFailed: "No s'ha pogut obrir la botiga. Torneu-ho a provar.",
  planSubscribe: "Contracta",
  planChangeToThis: "Canvia a aquest pla",
  planSeePlans: "Mostra els plans",
  planOverlapAppStore:
    "El vostre pla actual es manté fins al {{date}}, i l’App Store cobra avui.",
  planOverlapGooglePlay:
    "El vostre pla actual es manté fins al {{date}}, i Google Play cobra avui.",
  planPurchaseDone: "El vostre pla és actiu.",
  planChangeScheduled:
    "S'ha desat el canvi de pla. Entrarà en vigor quan la botiga l'apliqui.",
  planChangeAtRenewal:
    "S'ha desat el canvi de pla. Entrarà en vigor en la propera renovació.",
  planPurchaseWaiting:
    "Aquesta compra espera aprovació o pagament. El vostre pla començarà quan la botiga la completi.",
  planPurchaseOwnedElsewhere:
    "Aquesta compra pertany a un altre compte de Beancount, {{email}}. Inicieu la sessió amb aquell compte per fer-la servir, o escriviu a support@beancount.io.",
  planPurchaseOwnedElsewhereUnnamed:
    "Aquesta compra pertany a un altre compte de Beancount. Inicieu la sessió amb aquell compte per fer-la servir, o escriviu a support@beancount.io.",
  planPurchaseInvalid:
    "No s'ha pogut confirmar la compra a la botiga. Si se us ha cobrat, escriviu a support@beancount.io.",
  planPurchaseNotConfirmed:
    "Encara no s'ha pogut confirmar la compra. L'aplicació ho tornarà a provar la propera vegada que s'obri.",
  planPurchaseFailed: "La compra no s'ha completat. Torneu-ho a provar.",
  planRestorePurchases: "Restaura les compres",
  planRestoreNothing: "No hi ha cap subscripció per restaurar.",
  planRestoreFailed:
    "No s'han pogut restaurar les compres. Torneu-ho a provar.",
  planBillingGraceAppStore:
    "L'App Store no ha pogut renovar el vostre pla. Continua actiu mentre es torna a intentar el pagament. Actualitzeu el mètode de pagament per mantenir-lo.",
  planBillingGraceGooglePlay:
    "Google Play no ha pogut renovar el vostre pla. Continua actiu mentre es torna a intentar el pagament. Actualitzeu el mètode de pagament per mantenir-lo.",
  planBillingHoldAppStore:
    "L'App Store no ha pogut cobrar el pagament, així que el vostre pla està en pausa. Actualitzeu el mètode de pagament per recuperar-lo.",
  planBillingHoldGooglePlay:
    "Google Play no ha pogut cobrar el pagament, així que el vostre pla està retingut. Actualitzeu el mètode de pagament per recuperar-lo.",
  planPaysTwiceAppStore:
    "Esteu pagant dues vegades: a través de Stripe i l’App Store. Podeu cancel·lar aquí el pla de l’App Store.",
  planPaysTwiceAppStoreOnAndroid:
    "Esteu pagant dues vegades: a través de Stripe i l’App Store. El pla de l’App Store es gestiona a l’iPhone o l’iPad.",
  planPaysTwiceGooglePlay:
    "Esteu pagant dues vegades: a través de Stripe i Google Play. Podeu cancel·lar aquí el pla de Google Play.",
  planPaysTwiceGooglePlayOnIos:
    "Esteu pagant dues vegades: a través de Stripe i Google Play. El pla de Google Play es gestiona en un dispositiu Android.",
  planPaysTwiceStoresOnIos:
    "Esteu pagant dues vegades: a través de l’App Store i Google Play. Podeu cancel·lar aquí el pla de l’App Store. El pla de Google Play es gestiona en un dispositiu Android.",
  planPaysTwiceStoresOnAndroid:
    "Esteu pagant dues vegades: a través de l’App Store i Google Play. Podeu cancel·lar aquí el pla de Google Play. El pla de l’App Store es gestiona a l’iPhone o l’iPad.",
  planChangeOtherGoogleAccount:
    "Aquest pla es va comprar amb un altre compte de Google. Canvieu-lo des d'aquell compte a Google Play.",
  supportSettings: "Suport",
  signIn: "Iniciar sessió",
  sessionEndedNotice:
    "La sessió ha finalitzat. Torneu a iniciar la sessió per continuar.",
  signUp: "Registrar-se",
  serverSettings: "Servidor",
  serverSettingsDescription:
    "Connecteu-vos a un servidor compatible amb Beancount.io. Utilitzeu només un servidor de confiança; rebrà les vostres dades d'inici de sessió.",
  serverUrl: "URL del servidor",
  serverUrlHelper:
    "Introduïu l'URL base, per exemple https://ledger.example.com/. HTTPS és obligatori fora del desenvolupament local.",
  serverUrlEmpty: "Introduïu un URL de servidor.",
  serverUrlInvalid: "Introduïu un URL HTTP o HTTPS complet.",
  serverUrlCredentials:
    "Els URL de servidor no poden incloure un nom d'usuari ni una contrasenya.",
  serverUrlQuery:
    "Els URL de servidor no poden incloure una consulta ni un fragment.",
  serverUrlInsecure:
    "Utilitzeu HTTPS. HTTP només està disponible per a localhost en compilacions de desenvolupament.",
  testConnection: "Prova la connexió",
  serverConnectionSuccess:
    "Connectat a un servidor compatible amb Beancount.io.",
  serverConnectionTimeout: "El servidor no ha respost a temps.",
  serverConnectionUnreachable: "No s'ha pogut contactar amb aquest servidor.",
  serverConnectionIncompatible:
    "Aquest servidor no ofereix l'API necessària de Beancount.io.",
  serverConnectionOlder:
    "Aquest servidor és més antic que l'aplicació. Podeu connectar-vos, però potser algunes funcions no funcionen.",
  serverConnectionNotConfigured:
    "Aquest servidor encara no està configurat per iniciar la sessió.",
  serverConnectionMismatch:
    "Aquesta adreça no coincideix amb la que informa el servidor. Obriu la configuració del servidor i proveu la connexió.",
  serverConnectionCanonical: "Aquest servidor s'identifica com a {{url}}.",
  serverUseCanonical: "Utilitza aquesta adreça",
  serverConnectionAdvisory:
    "Podeu desar igualment aquest URL i provar d'iniciar sessió quan el servidor estigui disponible.",
  restoreDefaultServer: "Restaura el valor predeterminat de Beancount.io",
  backToSignIn: "Torna a l'inici de sessió",
  signInFailed:
    "No s'ha pogut completar l'inici de sessió. Torneu-ho a provar.",
  signUpFailed: "No s'ha pogut completar el registre. Torneu-ho a provar.",
  addTransaction: "Afegir transacció",
  assets: "Actius",
  expenses: "Despeses",
  income: "Ingressos",
  quickAdd: "Afegir ràpid",
  enterNewTransaction: "Registra una transacció",
  multiPostingsTitle: "Nova transacció",
  addPosting: "Afegeix un apunt",
  remainderLabel: "Resta",
  autoLabel: "auto",
  postingAccount: "Tria un compte",
  multiPostingsInvalidBalance: "Els apunts han de sumar zero",
  multiPostingsMissingAccount: "Cada apunt necessita un compte",
  multiPostingsZeroAmount: "Cada apunt necessita un import diferent de zero",
  multiPostingsAmountFormat:
    "Feu servir xifres i un sol punt decimal, com 1234.56",
  amountAmbiguous: "Quin import voleu dir amb «{{text}}»?",
  amountRecordedAs: "Es registrarà com a {{value}}",
  accountPicker: "Selector de compte",
  accountPickerSearchPlaceholder: "Cerca comptes",
  accountPickerRecent: "Recents",
  accountPickerAllTab: "Tots",
  accountPickerNoResults: "Cap compte coincident",
  accountPickerCreate: 'Crea "%{name}"',
  accountPickerClosedOn: "{{name}} es va tancar el {{date}}",
  accountPickerOpensOn:
    "{{name}} s'obre el {{date}}. Canvieu la data per utilitzar-lo.",
  accountPickerOpenLater:
    "Els vostres comptes s'obren el {{date}}. Canvieu la data per utilitzar-los.",
  accountPickerNoAccounts: "Aquest llibre encara no té comptes.",
  accountPickerNoBudgetAccounts:
    "Aquest llibre encara no té comptes d'ingressos ni de despeses.",
  accountPickerNoBudgetAccountOpen:
    "El {{date}} no hi ha cap compte d'ingressos ni de despeses obert.",
  accountPickerBudgetOpensLater:
    "El vostre pròxim compte d'ingressos o de despeses s'obre el {{date}}. Canvieu la data per utilitzar-lo.",
  cancel: "Cancel·lar",
  confirm: "Confirmar",
  saving: "Guardant…",
  deleting: "Suprimint…",
  saveSuccess: "Transacció guardada!",
  saveFailed: "No s'ha pogut desar",
  profilePartialSave:
    "El nom d'usuari s'ha desat, però no s'ha pogut desar el vostre nom. Torneu-ho a provar.",
  accounts: "Comptes",
  // Column header for the Accounts tab's account column. The balance column
  // reuses `balance`; each root row states its own valuation basis.
  account: "Compte",
  atCost: "{{amount}} a cost",
  postingCost: "preu de cost {{amount}}",
  postingPrice: "preu {{amount}}",
  notInTotal: "No inclòs al total: {{amounts}}",
  spendingLastMonthNotInTotal: "El mes passat, no inclòs al total: {{amounts}}",
  atMarket: "{{amount}} a valor de mercat",
  atMarketValue: "A valor de mercat",
  pricesNotUpdatedSince: {
    one: "{{count}} preu sense actualitzar des del {{date}}",
    many: "{{count}} preus sense actualitzar des del {{date}}",
    other: "{{count}} preus sense actualitzar des del {{date}}",
  },
  atCostNoPriceCount: {
    one: "{{count}} a cost (sense preu)",
    many: "{{count}} a cost (sense preu)",
    other: "{{count}} a cost (sense preu)",
  },
  notInTotalCount: {
    one: "{{count}} fora del total",
    many: "{{count}} fora del total",
    other: "{{count}} fora del total",
  },
  valuationDetailsTitle: "Actius i preus",
  valuationDetailsHint: "Mostra els actius que hi ha darrere d'aquest total",
  valuationNoPrice: "Sense preu",
  valuationNotUpdated: "Sense actualitzar",
  valuationAtCostTag: "A cost",
  valuationNotInTotalTag: "Fora del total",
  valuationPriceDate: "Preu {{date}}",
  valuationLivePrice: "Preu en directe",
  updatePricesOnWeb: "Actualitza els preus al web",
  costBasisLine: "Cost {{cost}} · Resultat no realitzat {{gain}}",
  liabilities: "Passius",
  equity: "Patrimoni net",
  noDataCharts: "Afegir ràpid per mostrar gràfics",
  notEnoughChartData: "Encara no hi ha prou dades per al gràfic",
  chartSummary:
    "Saldo inicial {{startValue}}. De {{start}} a {{end}}, saldo final {{endValue}}. Mínim {{low}}, màxim {{high}}.",
  chartPointValue: "{{period}}, {{value}}, {{change}} des de l'inici",
  chartAdjustHint: "Llisqueu amunt o avall per recórrer els mesos",
  chartAdjustHintAndroid: "Obriu el menú d'accions per recórrer els mesos",
  done: "Fet",
  payee: "Beneficiari",
  narration: "Descripció",
  suggestions: "Suggeriments",
  from: "De",
  to: "A",
  date: "Data",
  save: "Guardar",
  pleaseInput: "Si us plau, introduïu…",
  inviteFriends: "Convida amics",
  inviteSummary:
    "Compartiu aquesta eina professional de gestió financera i ajudeu altres a construir el seu futur financer.",
  referral: "Recomanació",
  copy: "Copiar",
  copied: "Copiat",
  share: "Compartir",
  rewardSummary: "Convida amics",
  rewardDetail:
    "Compartiu aquesta eina professional de gestió financera i ajudeu altres a construir el seu futur financer.",
  recommend:
    "M'agradaria compartir aquesta eina professional de gestió financera que m'ha ajudat a organitzar les meves finances de manera eficaç.",
  shareError: "Error en compartir",
  loading: "carregant…",
  "01": "GEN",
  "02": "FEB",
  "03": "MAR",
  "04": "ABR",
  "05": "MAI",
  "06": "JUN",
  "07": "JUL",
  "08": "AGO",
  "09": "SET",
  "10": "OCT",
  "11": "NOV",
  "12": "DES",
  // transactions screen
  transactionsWelcomeTitle: "Benvingut a les vostres transaccions! 🧾",
  transactionsWelcomeMessage: "Encara no heu registrat cap transacció.",
  transactionsWelcomeInstructions: "Per començar:",
  transactionsWelcomeInstruction2:
    "Pugeu fitxers beancount des de la interfície web",
  transactionsWelcomeInstruction3: "Importeu dades comptables existents",
  transactionsWelcomeInstructionFinal:
    "Quan afegiu transaccions, apareixeran aquí.",
  transactionsNoSearchResults:
    "Cap transacció coincideix amb la cerca o els filtres.",
  transactionsLoadError: "No s'han pogut carregar les transaccions",
  transactionsAccountFilterRefused: "El filtre de compte no es pot fer servir.",
  clearAccountFilter: "Esborra el filtre de compte",
  // transactions filter modal
  filters: "Filtres",
  filtersActive: "Actius: {{count}}",
  clearAccount: "Esborra el compte",
  filterStatus: "Estat",
  filterDateRange: "Període",
  filterDateRangeInvalid:
    "La data final ha de ser igual o posterior a la data inicial.",
  filterAccount: "Compte",
  allAccounts: "Tots els comptes",
  rangeCustom: "Personalitzat",
  startDate: "Del",
  endDate: "Al",
  apply: "Aplica",
  reset: "Restableix",
  // shared labels & the open-account flow
  transactions: "Transaccions",
  search: "Buscar",
  unknown: "Desconegut",
  openAccount: "Obrir compte",
  accountType: "Tipus de compte",
  currency: "Moneda",
  openDate: "Data d'obertura",
  chooseAccountType: "Tria el tipus de compte",
  chooseCurrency: "Tria la moneda",
  openAccountNamePlaceholder: "Bank:Checking",
  openAccountNoCurrency: "Sense moneda",
  openAccountOtherCurrency: "Altra…",
  openAccountOtherCurrencyTitle: "Una altra moneda",
  openAccountOtherCurrencyMessage:
    "Introduïu un codi de moneda o actiu, com EUR o VTI.",
  openAccountCurrencyInvalid:
    "Feu servir majúscules, dígits i ' . _ -, començant per una lletra, com EUR o VTI.",
  openAccountSaving: "S'està obrint…",
  openAccountFailed: "No s'ha pogut obrir el compte. Torneu-ho a provar.",
  ledgerWouldBreak: "Això afegiria un error al vostre llibre: {{detail}}",
  ledgerRefusalLine: "línia {{line}}",
  ledgerRefusalNearEntry: "a prop d'aquesta entrada",
  ledgerRefusalUnbalanced: "els apunts no quadren, en sobren {{residual}}",
  ledgerRefusalQuoteHint:
    "Per posar unes cometes dins d'un text, escriviu-les com \\\".",
  ledgerWriteOffline: "No teniu connexió. No s'ha desat res.",
  ledgerWriteUnconfirmed:
    "El servidor no ha confirmat el desat. Comproveu-ho abans de tornar-ho a provar.",
  ledgerWriteEarlierSave:
    "No s'ha desat. Aquesta entrada potser ja és al vostre llibre per un intent anterior.",
  earlierSaveHint:
    "Si trobeu l'entrada anterior, corregiu-la allà. Si no, torneu a desar d'aquí a un minut o deseu aquesta com una altra entrada.",
  earlierSaveCheck: "Comprova el llibre",
  earlierSaveAnother: "Desa com una altra entrada",
  saveAnywayHint:
    "Si l'entrada és correcta tal com és, la podeu desar igualment.",
  saveAnyway: "Desa igualment",
  ledgerDeleteOffline: "No teniu connexió. No s'ha suprimit res.",
  ledgerDeleteUnconfirmed:
    "El servidor no ha confirmat la supressió. Comproveu-ho abans de tornar-ho a provar.",
  ledgerWriteRateLimited:
    "Massa canvis alhora. Espereu un moment i torneu-ho a provar.",
  savedListUpdating: "Canvi desat. La llista encara s'està actualitzant.",
  ledgerInvalidAccount: "{{value}} no és un nom de compte vàlid.",
  ledgerInvalidCurrency: "{{value}} no és una moneda vàlida.",
  ledgerInvalidTag:
    "#{{value}} no es pot fer servir com a etiqueta. Feu servir només les lletres A–Z, xifres i - _ . /",
  ledgerInvalidLink:
    "^{{value}} no es pot fer servir com a enllaç. Feu servir només les lletres A–Z, xifres i - _ . /",
  ledgerInvalidFlag: "{{value}} no es pot fer servir com a marca.",
  ledgerEntryOneAtATime: "Editeu una sola entrada alhora.",
  ledgerEntryIndent: "Sagneu els apunts sota la línia de la data.",
  ledgerEntryDashedDate:
    "Escriviu la data com a {{date}}. És la mateixa data, en la forma que desa l'aplicació.",
  ledgerEntryDateIndented:
    "La data ha de començar la línia: elimineu l'espai que té davant.",
  ledgerEntryNotAnEntry:
    "Les opcions, els connectors i les inclusions no són entrades. Canvieu-les a l'editor de fitxers del llibre.",
  ledgerEntryControlCharacter:
    "Aquesta edició afegeix un caràcter de control invisible ({{code}}). Traieu-lo i torneu a desar.",
  openAccountInvalidRoot: "Trieu un tipus de compte vàlid.",
  openAccountNameRequired: "Escriviu almenys un component del nom.",
  openAccountEmptyComponent: "Els components del nom no poden ser buits.",
  openAccountNamePreview: "Es crearà com a {{account}}",
  openAccountAlreadyOpen: "{{account}} ja està obert en aquest llibre.",
  openAccountClosesLater:
    "{{account}} ja està obert en aquest llibre i es tanca el {{date}}.",
  openAccountOpensLater:
    "{{account}} ja és en aquest llibre i s'obre el {{date}}.",
  openAccountClosed:
    "{{account}} es va tancar el {{date}} i no es pot tornar a obrir.",
  openAccountFirstComponentStart:
    "La part just després de {{root}} ha de començar amb una lletra majúscula o un dígit del 0 al 9; «{{component}}» no ho fa. Una part de més avall pot començar amb una lletra com 食, per exemple Expenses:Food:食物.",
  openAccountUppercaseComponent:
    "Cada component del nom ha de començar amb majúscula o xifra.",
  openAccountInvalidCharacters:
    "Als noms de compte, feu servir només lletres, xifres i guions.",
  transaction: "Transacció",
  transactionActions: "Accions de la transacció",
  loadingMore: "Carregant més…",
  noMoreEntries: "No hi ha més entrades",
  loadMoreFailed: "No s'han pogut carregar més entrades.",
  a11yTapToExpand: "Toqueu dos cops per expandir",
  a11yTapToCollapse: "Toqueu dos cops per contreure",
  noEntries: "Cap entrada",
  accountDetailUnavailable:
    "Aquest compte no està disponible al llibre seleccionat.",
  accountDetailUnknown:
    "No hi ha cap compte amb el nom {{account}} en aquest llibre.",
  transactionDetailUnavailable:
    "Aquesta transacció no està disponible al llibre seleccionat.",
  transactionDetailRemoved:
    "Aquesta transacció s'ha canviat o eliminat. Torneu enrere per veure la llista actual.",
  entryDetailRemoved:
    "Aquesta entrada s'ha canviat o eliminat. Torneu enrere per veure la llista actual.",
  transactionErrorOpenFile: "Obre a l'editor de fitxers",
  pluginCopyNotice:
    "Un connector ha generat aquesta entrada a partir d'una altra, per això no es pot editar ni suprimir aquí.",
  pluginCopyOpenSource: "Obre l'entrada d'origen",
  paddingNotice:
    "Beancount ha inserit aquest ajust per a una comprovació de saldo, així que no es pot editar ni eliminar aquí.",
  editEntry: "Edita l'entrada",
  merchantDetailUnavailable:
    "Aquest comerç no està disponible al llibre seleccionat.",
  commitDetailUnavailable:
    "Aquest canvi no està disponible al llibre seleccionat.",
  commitDetailGone: "Aquest canvi ja no està disponible.",
  fileEditorUnavailable:
    "Aquest fitxer no està disponible al llibre seleccionat.",
  journalLoadError: "Error en carregar el diari",
  // entry context (transactions screen)
  journalError: "Error",
  journalNoData: "No hi ha dades de context d'entrada disponibles",
  dateSectionHeaderTotal: "{{date}}, total del dia {{total}}",
  journalEntryContext: "Context de l'entrada",
  journalBalancesBefore: "Saldo abans de l'entrada",
  journalBalancesAfter: "Saldo després de l'entrada",
  journalSource: "Codi font",
  // directive types & entry filters
  open: "Obertura",
  close: "Tancament",
  balance: "Saldo",
  balanceOffBy: "Desviació de {{amount}}",
  note: "Nota",
  document: "Document",
  pad: "Ajust",
  price: "Preu",
  custom: "Personalitzada",
  event: "Esdeveniment",
  query: "Consulta",
  commodity: "Moneda o actiu",
  cleared: "Conciliada",
  pending: "Pendent",
  entryUpcoming: "Properament",
  entryForecast: "Previsió",
  entryNotBooked: "No comptabilitzada, no es compta",
  other: "Altres",
  budget: "Pressupost",
  metadata: "Metadades",
  accountOwnPostings: "{{name}} (pròpies)",
  accountClosedOn: "Tancat · {{date}}",
  postings: "Apunts",
  details: "Detalls",
  tags: "Etiquetes",
  links: "Enllaços",
  showMarkedTransactions: "Mostra les transaccions amb {{mark}}",
  // reports tab
  reports: "Informes",
  netProfit: "Benefici net",
  cashFlow: "Flux de caixa",
  cashFlowRefunds: "Reemborsaments",
  cashFlowClawbacks: "Reintegraments",
  moneyFlow: "Flux monetari",
  cashFlowEmpty: "Sense flux de caixa en aquest període",
  savings: "Estalvis",
  // feed
  latestUpdates: "Darrers canvis",
  // unmatched route fallback
  notFoundTitle: "Pàgina no trobada",
  notFoundBody: "Aquest enllaç no porta enlloc dins l'aplicació.",
  notFoundGoHome: "Ves a l'inici",
  // home dashboard
  seeAll: "Mostra-ho tot",
  seeAllCard: "Mostra-ho tot: {{title}}",
  seeAllAccounts: "Mostra tots els comptes",
  netWorth: "Valor net",
  noAccounts: "Cap compte",
  reportsNoExpenses: "Cap despesa en aquest període",
  reportsNoIncome: "Cap ingrés en aquest període",
  recentTransactions: "Transaccions recents",
  recentTransactionsEmpty: "Encara no hi ha transaccions",
  recentTransactionsUpcoming:
    "Res fins avui. Els moviments futurs surten a Transaccions.",
  recentTransactionsEmptyRange: "Sense transaccions en aquest període",
  spending: "Despeses",
  spendingSubtitle: "Aquest mes en comparació amb l'anterior",
  spendingChartSummary:
    "Despeses: el mes passat {{lastMonth}}, aquest mes {{thisMonth}}.",
  spendingEmpty: "Encara no hi ha despeses",
  spendingEmptyRecent: "Cap despesa aquest mes ni el passat",
  thisMonth: "Aquest mes",
  lastMonth: "Mes passat",
  range1M: "1M",
  range3M: "3M",
  range6M: "6M",
  rangeYTD: "ANY",
  range1Y: "1A",
  rangeLastYear: "AA",
  rangeAll: "TOT",
  rangeSpoken1M: "1 mes",
  rangeSpoken3M: "3 mesos",
  rangeSpoken6M: "6 mesos",
  rangeSpokenYTD: "Any fins avui",
  rangeSpoken1Y: "1 any",
  rangeSpokenLastYear: "Any passat",
  rangeSpokenAll: "Tot el període",
  // edit / delete transaction
  editTransaction: "Edita la transacció",
  deleteTransaction: "Elimina",
  deleteTransactionTitle: "Elimina la transacció",
  deleteTransactionMessage:
    "Segur que voleu eliminar aquesta transacció? L'acció no es pot desfer.",
  deleteSuccess: "Transacció eliminada",
  deleteFailed: "No s'ha pogut eliminar la transacció",
  deleteTransactionChanged:
    "Aquesta transacció s'ha canviat en un altre lloc. Torneu enrere i obriu-la de nou per eliminar-la.",
  deleteAnywayHint:
    "Si la transacció s'ha d'eliminar, la podeu eliminar igualment.",
  deleteAnyway: "Elimina igualment",
  editSuccess: "Transacció desada",
  editFailed: "No s'ha pogut desar la transacció",
  editTransactionEmpty:
    "No es pot desar una entrada buida. Per treure la transacció, feu servir Elimina al seu detall.",
  editTransactionLoadFailed: "No s'ha pogut carregar la transacció",
  editTransactionSource:
    "Editeu a sota el codi beancount original. Una suma de verificació obsoleta o un beancount no vàlid es rebutjarà amb un error.",
  editConflict:
    "La transacció s'ha modificat en un altre lloc. Torneu a carregar-la i proveu-ho de nou.",
  editEntrySuccess: "Entrada desada",
  editEntryFailed: "No s'ha pogut desar l'entrada",
  editEntryEmpty:
    "No es pot desar una entrada buida. Per treure l'entrada, esborreu-la a l'editor de fitxers del llibre.",
  editEntryLoadFailed: "No s'ha pogut carregar l'entrada",
  editEntryConflict:
    "L'entrada s'ha modificat en un altre lloc. Torneu a carregar-la i proveu-ho de nou.",
  // receipt capture
  scanReceipt: "Escaneja un rebut",
  receiptTakePhoto: "Fes una foto",
  receiptChooseLibrary: "Tria de la galeria",
  receiptFlash: "Flaix",
  receiptFlashOff: "Desactivat",
  receiptFlashOn: "Activat",
  receiptRetake: "Repeteix",
  receiptTryAgain: "Torna-ho a provar",
  receiptUpload: "Puja",
  receiptOpenSettings: "Obre la Configuració",
  receiptAllowCamera: "Permet la càmera",
  receiptCancel: "Cancel·la",
  receiptUploading: "S'està pujant la foto…",
  receiptUploadingProgress: "S'està pujant la foto… {{percent}}%",
  receiptParsing: "La IA està llegint el vostre rebut…",
  receiptRevealTitle: "Això és el que hem llegit",
  receiptRevealSpoken: "Rebut llegit: {{summary}}",
  // Deliberately a proposal: nothing is written to the ledger until the user
  // saves on the next screen.
  receiptRevealHint:
    "Encara no s'ha desat res: reviseu els detalls a la pantalla següent.",
  total: "Total",
  receiptParseFailed: "No s'ha pogut llegir el rebut. Torneu-ho a provar.",
  receiptParseFailedCharged:
    "No s'ha pogut llegir el rebut. Aquest intent ha gastat part de l'ús d'IA d'aquest mes.",
  receiptNotAvailable:
    "L'escaneig de rebuts no està configurat en aquest servidor.",
  receiptUploadFailed: "No s'ha pogut pujar. Torneu-ho a provar.",
  receiptCameraPermission:
    "Cal accés a la càmera per fotografiar el rebut. Activeu-lo a la Configuració.",
  receiptLibraryPermission:
    "Cal accés a la galeria per triar un rebut. Activeu-lo a la Configuració.",
  receiptCameraNotReady:
    "La càmera no està a punt. Torneu-ho a provar o trieu de les fotos.",
  receiptTooLarge:
    "Aquesta imatge és massa gran per llegir-la (més de 5 MB o més de 8000 píxels per costat). Trieu-ne una de més petita.",
  receiptCurrencyFromLedger:
    "No s'ha pogut llegir la moneda del rebut. Els imports són en {{currency}}, la moneda del vostre llibre.",
  // notifications
  notificationsBell: "Notificacions",
  notificationsTitle: "Notificacions",
  notificationsErrorsSection: "Errors del llibre",
  notificationsChangesSection: "Canvis recents",
  notificationsShowMoreErrors: "Mostra'n més ({{count}})",
  notificationsLedgerHealthy: "El llibre està en ordre: cap error.",
  notificationsNoChanges: "Cap canvi recent.",
  notificationsShowOlder: "Mostra els canvis anteriors",
  commitNoMessage: "(sense missatge)",
  // commit detail
  commitDetailAuthor: "Autor",
  commitDetailStats: "Estadístiques",
  commitDetailFiles: "Fitxers",
  commitFileAdded: "Afegit",
  commitFileDeleted: "Suprimit",
  commitFileRenamedFrom: "Canviat de nom des de {{name}}",
  commitDetailDiff: "Diferències",
  commitDetailShowMore: {
    one: "Mostra {{count}} línia més",
    many: "Mostra {{count}} línies més",
    other: "Mostra {{count}} línies més",
  },
  commitDetailNoDiff: "No hi ha diferències disponibles.",
  commitDetailAdditions: {
    one: "+{{count}} línia",
    many: "+{{count}} línies",
    other: "+{{count}} línies",
  },
  commitDetailDeletions: {
    one: "-{{count}} línia",
    many: "-{{count}} línies",
    other: "-{{count}} línies",
  },
  // ledger file browser
  ledgerLoadError: "No s'ha pogut carregar",
  ledgerEmpty: "Cap fitxer",
  ledgerEmptyHint:
    "Creeu aquí un fitxer del llibre, o estireu cap avall per actualitzar.",
  ledgerRefreshHint: "Estireu cap avall per tornar a carregar aquesta carpeta.",
  ledgerCreateFile: "Crea un fitxer",
  ledgerCreateFileTitle: "Fitxer nou del llibre",
  ledgerCreateFileMessage:
    "Escriviu un nom únic de fitxer .bean o .beancount. Si no poseu extensió, s'hi afegeix .bean.",
  ledgerCreateFilePlaceholder: "investments.bean",
  ledgerCreateFileSuccess: "S'ha creat {{name}}",
  ledgerCreateFileSuccessIn: "S'ha creat {{name}} a {{ledger}}",
  ledgerCreateFileFailed: "No s'ha pogut crear el fitxer",
  ledgerCreateFileInclude: "Afegeix a main.bean perquè els seus apunts comptin",
  ledgerCreateFileIncludeFailed:
    "S'ha creat {{name}}, però no s'ha pogut afegir a main.bean. Els seus apunts no comptaran fins que s'hi inclogui.",
  ledgerFileNameExists: "Ja existeix un fitxer anomenat {{name}}",
  ledgerFolderNameExists: "Ja existeix una carpeta anomenada {{name}}",
  ledgerFileNameExtension: "Feu servir un nom .bean o .beancount",
  ledgerFileNamePath: "Feu servir un nom sense \\, .. ni noms de carpeta buits",
  ledgerFileNameGit: "No es poden crear fitxers dins de .git",
  ledgerFileNamePortable:
    'Eviteu < > : " | ? *, parts que acabin en punt o espai i noms com con o nul',
  ledgerDeleteFile: "Elimina {{name}}",
  ledgerFilesFolderLabel: "{{name}}, carpeta",
  ledgerFilesFileLabel: "{{name}}, fitxer",
  ledgerFileNotText: "No es pot obrir a l'app",
  ledgerDeleteFileTitle: "Elimina el fitxer del llibre",
  ledgerDeleteFileMessage:
    'Voleu eliminar "{{name}}"? L\'acció no es pot desfer.',
  ledgerDeleteFileConfirm: "Elimina",
  ledgerDeleteFileIncludedMessage:
    "«{{name}}» està inclòs a {{includers}}. Voleu treure la inclusió i eliminar el fitxer? Aquesta acció no es pot desfer.",
  ledgerDeleteFileRemoveInclude: "Treu la inclusió i elimina",
  ledgerDeleteFileSuccess: "S'ha eliminat {{name}}",
  ledgerDeleteFileFailed: "No s'ha pogut eliminar el fitxer",
  ledgerDeleteFileChanged:
    "Aquest fitxer ha canviat en un altre lloc. S'ha actualitzat la llista; torneu-ho a provar.",
  ledgerMainFileProtected: "main.bean no es pot eliminar",
  // ledger file editor
  ledgerEditorSave: "Desa",
  ledgerEditorSaving: "S'està desant…",
  ledgerEditorLoading: "S'està carregant…",
  ledgerEditorSaveSuccess: "Fitxer desat",
  ledgerEditorSaveFailed: "No s'ha pogut desar",
  ledgerEditorSaveLeftErrorsTitle: "Desat, amb un error nou al llibre",
  ledgerEditorSaveLeftErrors:
    "El fitxer s'ha desat, però el vostre llibre ara té un error que abans no tenia: {{error}}",
  ledgerEditorViewErrors: "Mostra els errors",
  ledgerEditorLoadFailed: "No s'ha pogut carregar el fitxer",
  ledgerEditorFileUnavailable: "Aquest fitxer ja no és al llibre.",
  ledgerEditorBackToFiles: "Torna als fitxers",
  ledgerEditorUnsavedTitle: "Canvis sense desar",
  ledgerEditorUnsavedMessage: "Voleu descartar els canvis?",
  ledgerEditorDiscardChanges: "Descarta",
  ledgerEditorConflictTitle: "El fitxer ha canviat",
  ledgerEditorConflictMessage:
    "Aquest fitxer s'ha canviat en remot. Voleu desar el vostre text a sobre o copiar-lo i carregar la versió nova?",
  ledgerEditorOverwrite: "Sobreescriu",
  ledgerEditorCopyReload: "Copia i recarrega",
  ledgerEditorOverwriteTitle: "Sobreescriure els canvis remots?",
  ledgerEditorOverwriteMessage:
    "El vostre text substitueix la versió desada en un altre lloc. Es perdran els seus canvis.",
  ledgerEditorFileGoneTitle: "Fitxer suprimit",
  ledgerEditorFileGoneMessage:
    "Aquest fitxer s'ha suprimit o mogut en un altre lloc i no es pot desar. El vostre text encara és aquí: copieu-lo o deseu-lo com a fitxer nou a la mateixa ruta.",
  ledgerEditorRecreate: "Desa com a fitxer nou",
  ledgerEditorSaveFailedHint:
    "El vostre text encara és aquí. Torneu-ho a provar d'aquí a un moment.",
  ledgerEditorAccessRemoved:
    "Ja no podeu editar aquest llibre. El vostre text continua aquí: copieu-lo per conservar-lo.",
  ledgerEditorAccessUnread:
    "No s'ha pogut comprovar si podeu editar aquest llibre.",
  ledgerEditorCopyFailed:
    "No s'ha pogut copiar el text, per això el fitxer no s'ha recarregat.",
  ledgerEditorReload: "Torna a carregar",
  ledgerEditorKeepEditing: "Continua editant",
  keyboardAccessoryInsert: "Insereix {{symbol}}",
  keyboardInsertDate: "Insereix la data d'avui",
  keyboardInsertCleared: "Insereix la marca de conciliat",
  keyboardInsertPending: "Insereix la marca de pendent",
  keyboardInsertQuotes: "Insereix cometes",
  keyboardInsertColon: "Insereix dos punts",
  keyboardInsertTab: "Insereix tabulació",
  keyboardInsertMinus: "Insereix menys",
  keyboardInsertTag: "Insereix etiqueta",
  keyboardInsertLink: "Insereix enllaç",
  keyboardAccessoryDismiss: "Amaga el teclat",
  ledgerEditorErrorLine: "línia {{line}}",
  ledgerEditorJumpToLine: "Salta a la línia {{line}}",
  ledgerEditorErrorCount: {
    one: "{{count}} error",
    many: "{{count}} errors",
    other: "{{count}} errors",
  },
  // budget — dated spending/income targets per account, stored as
  // `custom "budget"` directives. Copy mirrors the dashboard's page.budget.*
  // namespace so the two clients speak the same language.
  budgetActual: "Real",
  budgetVariance: "Diferència",
  budgetAboveTarget: "Per sobre de l'objectiu",
  budgetBelowTarget: "Per sota de l'objectiu",
  budgetOnTarget: "A l'objectiu",
  budgetInProgress: "En curs",
  budgetHistoryCount: {
    one: "{{count}} entrada",
    many: "{{count}} entrades",
    other: "{{count}} entrades",
  },
  budgetNoBudgetsFound: "No s'ha trobat cap pressupost",
  budgetNoBudgetsFoundDescription:
    "Definiu un objectiu per a un compte d'ingressos o de despeses per començar-ne el seguiment.",
  budgetEmptyStateCta: "Afegeix el vostre primer pressupost",
  budgetPanelEmpty: "Defineix un objectiu d'ingressos o de despeses",
  budgetPanelEmptyGuest: "Inicieu la sessió per fixar objectius de despesa",
  budgetPanelEmptyReader: "Aquest llibre no té pressupostos",
  budgetNoBudgetsFoundReader:
    "No s'ha definit cap objectiu de despesa en aquest llibre.",
  ledgerEmptyHintReader: "Llisqueu cap avall per actualitzar.",
  budgetPanelRowValue:
    "{{actual}} de {{budget}}, {{percent}}% utilitzat, {{status}}",
  budgetPanelRowValueIncome:
    "{{actual}} de l'objectiu de {{budget}}, {{percent}}% assolit, {{status}}",
  budgetPanelRowValueNoBudget: "{{actual}} de {{budget}}, {{status}}",
  budgetPercentUsed: "{{percent}}% utilitzat",
  budgetPercentReached: "{{percent}}% assolit",
  budgetStartsOn: "Comença el {{date}}",
  budgetLoadFailed: "No s'han pogut carregar els pressupostos",
  budgetIntervalDaily: "Diari",
  budgetIntervalWeekly: "Setmanal",
  budgetIntervalMonthly: "Mensual",
  budgetIntervalQuarterly: "Trimestral",
  budgetIntervalYearly: "Anual",
  budgetIntervalFiscalYear: "Per exercici fiscal",
  budgetIntervalFiscalQuarter: "Per trimestre fiscal",
  budgetIntervalAdjDaily: "diari",
  budgetIntervalAdjWeekly: "setmanal",
  budgetIntervalAdjMonthly: "mensual",
  budgetIntervalAdjQuarterly: "trimestral",
  budgetIntervalAdjYearly: "anual",
  budgetIntervalAdjFiscalYear: "per exercici fiscal",
  budgetIntervalAdjFiscalQuarter: "per trimestre fiscal",
  // add / update budget
  budgetAdd: "Afegeix pressupost",
  budgetUpdate: "Actualitza el pressupost",
  budgetAccountPlaceholder: "Expenses:Groceries",
  budgetAccountNotSelected: "Cap compte triat",
  budgetReplacesCurrent: "Substitueix el pressupost actual d'aquest compte.",
  budgetAccountsOnly:
    "Els pressupostos s'apliquen només a comptes d'ingressos i de despeses.",
  budgetAccountHelp:
    "Els pressupostos s'apliquen a un sol compte. Una entrada més recent per al mateix compte i moneda entra en vigor en la seva data.",
  budgetInterval: "Interval",
  budgetIntervalNotWritable:
    "L’aplicació no pot desar un pressupost per exercici fiscal ni per trimestre fiscal. Trieu un altre interval per actualitzar aquest pressupost.",
  budgetCurrencyNotAllowed:
    "{{name}} està obert només per a {{currencies}}, així que el llibre rebutjarà {{currency}}.",
  budgetSelectInterval: "Selecciona un interval",
  budgetAmount: "Import",
  budgetAmountInvalid: "Introduïu un número, com ara 500 o 49.99.",
  budgetSaveFailed: "No s'ha pogut desar el pressupost",
  // delete
  budgetDelete: "Elimina",
  budgetUpdateNamed: "Actualitza el pressupost de {{account}}, {{currency}}",
  budgetDeleteNamed:
    "Suprimeix l'entrada de pressupost del {{date}}, {{amount}}",
  budgetDeleteTitle: "Elimina el pressupost",
  budgetDeleteMessage:
    "Voleu eliminar el pressupost {{interval}} de {{amount}} per a {{account}} vigent des del {{date}}? Això elimina una sola entrada i no es pot desfer.",
  budgetDeleteFailed: "No s'ha pogut eliminar el pressupost",
  budgetDeleteChanged:
    "Aquesta entrada de pressupost ha canviat en un altre lloc. S'ha actualitzat l'historial; torneu-ho a provar.",

  // The month's AI allowance is spent (receipt capture)
  agentQuotaBody:
    "Heu exhaurit l'ús d'IA d'aquest mes. Es restableix el mes vinent.",

  createLedgerTitle: "Nou llibre",
  createLedgerSubmit: "Crea",
  createLedgerName: "Nom",
  createLedgerNamePlaceholder: "my-book",
  createLedgerNameRequired: "Introduïu un nom de llibre.",
  createLedgerNameMaxLength: "El nom ha de tenir 100 caràcters o menys.",
  createLedgerDescriptionMaxLength:
    "La descripció pot tenir com a màxim 2048 caràcters.",
  createLedgerNameInvalid:
    "Feu servir almenys una lletra llatina (A–Z) o una xifra (0–9): el nom passa a formar part de l'adreça web del llibre.",
  createLedgerNameConflict: "Ja existeix un llibre amb aquest nom.",
  createLedgerNameReserved:
    "Aquest nom era d'un llibre reanomenat i encara hi redirigeix. Trieu un altre nom.",
  createLedgerCreated: "S'ha creat {{name}}",
  createLedgerSlugPreview: "Es crearà com a {{slug}}",
  createLedgerDescription: "Descripció",
  createLedgerDescriptionPlaceholder: "Opcional",
  createLedgerPrivate: "Privat",
  createLedgerTemplate: "Plantilla",
  createLedgerTemplateStarter: "Inicial",
  createLedgerTemplateStarterHint:
    "Llibres buits amb un pla de comptes estàndard.",
  createLedgerTemplateSample: "Mostra",
  createLedgerTemplateSampleHint:
    "Transaccions d'exemple per explorar l'aplicació.",
  createLedgerCurrency: "Moneda",
  createLedgerCurrencyHint:
    "La moneda en què es presenten els vostres llibres. Els comptes poden contenir altres monedes.",
  createLedgerCurrencyInvalid: "Trieu un codi de moneda com USD o EUR.",
  createLedgerCurrencyUnsupported:
    "Aquest servidor encara no pot definir una moneda. Trieu USD o actualitzeu el servidor.",
  ledgerOwnerLimitReached:
    "Aquest llibre ha assolit el límit de {{limit}} assentaments del propietari. Només el propietari el pot augmentar.",
  ledgerOwnLimitReached:
    "Aquest llibre ha assolit el límit de {{limit}} assentaments del vostre pla.",
  ledgerOwnerSizeLimitReached:
    "Aquest canvi portaria el llibre a {{size}}, per sobre del límit de mida de {{limit}} del propietari. Suprimir fitxers o assentaments allibera espai. Només el propietari pot augmentar el límit.",
  ledgerOwnSizeLimitReached:
    "Aquest canvi portaria el llibre a {{size}}, per sobre del límit de mida de {{limit}} del vostre pla. Suprimir fitxers o assentaments allibera espai.",
  createLedgerPlanLimit:
    "Heu assolit el límit de llibres del vostre pla {{plan}} ({{limit}}).",
  createLedgerTierLimit:
    "S'ha arribat al límit de llibres. No se'n pot crear cap més.",
  createLedgerGenericError:
    "No s'ha pogut crear el llibre. Torneu-ho a provar.",
  createLedgerUnconfirmed:
    "El servidor no ha confirmat el llibre nou. Torneu a tocar Crea; no es crearà dues vegades.",
  createLedgerDrawerRow: "Nou llibre",
  createLedgerEmptyTitle: "Encara no hi ha llibres",
  createLedgerEmptyBody: "Creeu un llibre o descobriu exemples públics.",
  createLedgerEmptyCreate: "Crea",
  createLedgerEmptyDiscover: "Descobreix",
  ledgerGuardTitle: "Cap llibre seleccionat",
  ledgerGuardMessage: "Creeu un llibre o descobriu-ne un per continuar.",
  removePosting: "Elimina l'assentament",
  toggleAmountSign: "Canvia el signe de l'import",
  postingSignToggle: "Signe de {{account}}",
  signPlus: "Més",
  signMinus: "Menys",
  incomeExpenseChartSummary: {
    one: "Ingressos i despeses durant {{count}} mes. Ingressos {{income}}, despeses {{expense}}, net {{net}}.",
    many: "Ingressos i despeses durant {{count}} mesos. Ingressos {{income}}, despeses {{expense}}, net {{net}}.",
    other:
      "Ingressos i despeses durant {{count}} mesos. Ingressos {{income}}, despeses {{expense}}, net {{net}}.",
  },
  cashFlowChartSummary:
    "Flux de caixa d'ingressos a despeses. Ingressos {{income}}, despeses {{expenses}}.",
  cashFlowChartSummaryWithSavings:
    "Flux de caixa d'ingressos a despeses. Ingressos {{income}}, despeses {{expenses}}, estalvis {{savings}}.",
  cashFlowChartSummaryWithShortfall:
    "Flux de caixa d'ingressos a despeses. Ingressos {{income}}, despeses {{expenses}}, dels estalvis {{shortfall}}.",
  sankeyIncomeNodeLabel: "{{name}} (ingressos)",
  sankeyExpensesNodeLabel: "{{name}} (despeses)",
  ledgerNavigateUp: "Puja una carpeta",
  ledgerNavigateUpTo: "Puja a {{folder}}",
  openLedgerDrawer: "Obre el menú",
  back: "Enrere",
  postingAmountLabel: "Import de {{account}}",
  postingNumber: "Apunt {{number}}",
  postingAmountHint:
    "Introduïu l'import. Feu servir el botó de signe per canviar entre positiu i negatiu.",
  expandAccount: "Desplega {{account}}",
  collapseAccount: "Plega {{account}}",
  breakdownRowShareSpending: "{{amount}}, {{percent}}% de les despeses",
  breakdownRowShareEarnings: "{{amount}}, {{percent}}% dels ingressos",
  budgetChartSummary: {
    one: "Pressupost i real de {{span}}. Real {{actual}} d'un pressupost de {{budget}} en {{count}} període, {{missed}}.",
    many: "Pressupost i real de {{span}}. Real {{actual}} d'un pressupost de {{budget}} en {{count}} períodes, {{missed}}.",
    other:
      "Pressupost i real de {{span}}. Real {{actual}} d'un pressupost de {{budget}} en {{count}} períodes, {{missed}}.",
  },
  budgetSummaryOverTarget: "{{count}} per sobre de l'objectiu",
  budgetSummaryBelowTarget: "{{count}} per sota de l'objectiu",
  feedSourceLedger: "Llibre",
  feedSourceBlog: "Blog",
  feedSourceRelease: "Versió",
  reportsThroughLatestMonth:
    "Es mostra fins a {{month}}, l'últim mes amb entrades.",
  merchantTotalAtRates: "{{amount}} als tipus de canvi registrats",
  merchantScheduledTotal: "{{amount}} programat",
  merchantTotalAsPaid: "{{amount}} tal com es va pagar",
  feedCommittedTo: "Canvi a {{ledger}}",
  feedCreatedLedger: "Llibre creat: {{ledger}}",
  feedPushCommits: {
    one: "{{count}} canvi",
    many: "{{count}} canvis",
    other: "{{count}} canvis",
  },
  profile: "Perfil",
  signedInAs: "Heu iniciat la sessió com a {{name}}, {{email}}",
  openSettings: "Obre la configuració",
  profileFirstName: "Nom",
  profileLastName: "Cognoms",
  profileUsername: "Nom d'usuari",
  profileUsernameHint:
    "Les adreces web dels vostres llibres comencen amb el vostre nom d'usuari, així que canviar-lo també les canvia.",
  profileUsernameRequired: "Introduïu un nom d'usuari",
  profileNameTooLong: "Com a màxim 100 caràcters.",
  profileUsernameRule:
    "Feu servir d'1 a 20 caràcters: minúscules a–z i xifres 0–9, amb guions baixos només entremig i d'un en un.",
  profileUsernameReserved:
    "Aquest nom d'usuari està reservat. Trieu-ne un altre.",
  profileUsernameTaken: "Aquest nom d'usuari ja està agafat",
  profileEmail: "Correu electrònic",
  profileEmailReadOnly: "El correu electrònic no es pot canviar aquí",
  profileNotSet: "Sense definir",
  profilePhotoFromGravatar: "Foto de Gravatar",
  profileAddGravatar: "Afegiu una foto a Gravatar",
  profileUpdated: "Perfil actualitzat",
  multiplePostings: "Diversos apunts",
};
