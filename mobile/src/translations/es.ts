import { en } from "./en";
import type { Translations } from "../common/translation-types";

export const es: Translations = {
  ...en,
  guestTryExample: "Probar un ejemplo",
  guestChooseExample: "Elegir un ejemplo",
  guestReadOnly: "Ejemplo de solo lectura",
  guestSignInHint: "Abre el inicio de sesión",
  guestReadOnlyEditor:
    "Ejemplo de solo lectura. Inicia sesión para editar tu propio libro.",
  guestExit: "Salir de los ejemplos",
  guestIntroduction:
    "Explora informes reales sin una cuenta. Estos libros son de solo lectura.",
  guestExample0: "Finanzas cotidianas",
  guestExample1: "Finanzas de empresa",
  guestExample2: "Cartera de criptomonedas",
  guestExampleDescription0: "Ingresos, gastos, ahorros e inversiones.",
  guestExampleDescription1: "Los estados financieros públicos de NVIDIA.",
  guestExampleDescription2: "Activos digitales, precios y valores de mercado.",
  guestConnectionError:
    "No se pudo cargar este ejemplo. Comprueba la conexión e inténtalo de nuevo.",
  guestUnavailable:
    "Este ejemplo ya no es público o no está disponible. Elige otro ejemplo.",
  guestNoExamples:
    "No hay ejemplos públicos disponibles en este servidor. Inténtalo de nuevo o elige otro servidor en la pantalla de bienvenida.",
  discoveryTitle: "Explorar libros",
  discoveryTab_yours: "Tus libros",
  discoveryTab_starred: "Favoritos",
  discoveryTab_explore: "Explorar",
  discoverySearch: "Buscar libros",
  discoveryClear: "Borrar búsqueda",
  clearSearch: "Borrar búsqueda",
  discoveryOpen: "Abrir {{name}}",
  discoveryStar: "Guardar {{name}} en favoritos",
  discoveryUnstar: "Quitar {{name}} de favoritos",
  discoveryPrivate: "Privado",
  discoveryPublic: "Público",
  discoveryCurrent: "Actual",
  discoveryLoading: "Cargando libros…",
  discoveryLoadMore: "Cargar más",
  discoveryRetry: "Reintentar",
  discoveryNoMatches: "Ningún libro coincide con tu búsqueda.",
  discoveryEmpty_yours:
    "Tus libros aparecerán aquí. Explora libros públicos para empezar.",
  discoveryEmpty_starred:
    "Guarda un libro en favoritos para encontrarlo aquí la próxima vez.",
  discoveryEmpty_explore: "No se encontraron libros públicos.",
  discoveryLoadError: "No se pudieron cargar los libros. Inténtalo de nuevo.",
  discoveryActionError:
    "No se pudo completar la acción. Revisa tu conexión y el acceso al libro e inténtalo de nuevo.",
  ledgerReadOnly:
    "Este libro es de solo lectura. Elige un libro que puedas editar para hacer cambios.",
  formLedgerNotSelected:
    "Este formulario es para un libro que no está seleccionado.",
  ledgerGoneTitle: "Este libro ya no está disponible",
  ledgerGoneMessage:
    "Se eliminó, se renombró o se dejó de compartir. Elige otro libro para continuar.",
  ledgerEditorNotUtf8:
    "Este archivo no es texto UTF-8. Editarlo aquí cambiaría algunos de sus caracteres, así que se abre en solo lectura. Edítalo en un ordenador.",
  ledgerEditorTooLarge:
    "Este archivo es demasiado grande para abrirlo en el teléfono, así que es de solo lectura. Edítalo en un ordenador.",
  ledgerEditorTooLargeToEdit:
    "Este archivo supera 1 MiB, más de lo que se puede guardar desde el teléfono, así que es de solo lectura. Edítalo en la web o con la CLI.",

  // bottom tab bar
  home: "Inicio",
  ledger: "Libro",
  files: "Archivos",
  journal: "Diario",
  settings: "Configuración",
  merchants: "Comerciantes",
  openInBrowser: "Abrir en el navegador",
  shareLink: "Compartir enlace",
  copyLink: "Copiar enlace",
  drawerCurrentLedger: "Libro actual",
  drawerNew: "Nuevo",
  drawerLedgerActions: "Acciones para {{name}}",
  drawerPrivateLinkHint:
    "Los destinatarios necesitan acceso para abrir este enlace.",
  drawerPublicLinkHint: "Cualquier persona con el enlace puede ver este libro.",
  merchantsSearchPlaceholder: {
    one: "Buscar {{count}} comerciante…",
    many: "Buscar {{count}} comerciantes…",
    other: "Buscar {{count}} comerciantes…",
  },
  merchantsTransactionCount: {
    one: "{{count}} transacción",
    many: "{{count}} transacciones",
    other: "{{count}} transacciones",
  },
  merchantsEmptyTitle: "Aún no hay comerciantes",
  merchantsEmptyMessage:
    "Los beneficiarios de tus transacciones aparecerán aquí como un directorio buscable.",
  merchantsNoSearchResults: "Ningún comerciante coincide con tu búsqueda.",
  merchantsLoadError: "Error al cargar comerciantes",
  merchantsSortByCount: "Ordenar por número de transacciones",
  merchantsSortAlphabetical: "Ordenar alfabéticamente",
  merchantsRecurringSection: "Recurrente",
  merchantsAllSection: "Todos los comerciantes",
  merchantsRecurringBadge: "Recurrente",
  merchantsCadenceWeekly: "Semanal",
  merchantsCadenceBiweekly: "Cada 2 semanas",
  merchantsCadenceSemimonthly: "Dos veces al mes",
  merchantsCadenceMonthly: "Mensual",
  merchantsCadenceBimonthly: "Cada 2 meses",
  merchantsCadenceQuarterly: "Trimestral",
  merchantsCadenceSemiannual: "Cada 6 meses",
  merchantsCadenceYearly: "Anual",
  merchantsCadenceIrregular: "Irregular",
  merchantsCadenceUnknown: "Historial insuficiente",
  merchantsCadenceInactive: "Sin pagos recientes",
  merchantsNextExpected: "Próximo {{date}}",
  merchantsDueOn: "Vence el {{date}}",
  merchantsOverdue: "Vencido",
  merchantsLastPaid: "Último pago {{date}}",
  merchantsScheduled: "Programado para el {{date}}",
  merchantsTypicalApprox: "aproximadamente {{amount}}",
  merchantsRecurringToggle: "Recurrente",
  merchantsRecurringToggleHelper:
    "Si este comercio se trata como recurrente. La elección manual prevalece sobre la detección y se guarda en este dispositivo.",
  merchantDetailDateRange: "{{first}} – {{last}}",
  merchantDetailLoadError: "Error al cargar el comercio",
  merchantDetailEmptyTitle: "Sin transacciones",
  merchantDetailEmptyMessage:
    "Ninguna transacción coincide exactamente con este comercio.",
  merchantDetailLoadingMore: "Cargando más…",
  // mine
  reviewApp: "¿Te gusta? Deja una reseña :)",
  helpCenter: "Centro de ayuda",
  currentLanguage: "Idioma",
  currentVersion: "Versión",
  theme: "Tema",
  themeLight: "Claro",
  themeDark: "Oscuro",
  themeSystem: "Sistema",
  // layout direction — only a switch that crosses it costs a restart
  restartForLayoutTitle: "Reiniciar para cambiar la disposición",
  restartForLayoutMessage:
    "{{language}} se lee en la otra dirección, así que Beancount debe reiniciarse para organizarse correctamente. Si lo omites, el idioma cambia ahora y la disposición lo hará la próxima vez que abras la aplicación.",
  restartNow: "Reiniciar ahora",
  // logout alert
  logoutAlertMsg: "¿Seguro que quieres salir?",
  logoutAlertCancel: "Cancelar",
  logoutAlertConfirm: "Cerrar sesión",
  logout: "Cerrar sesión",
  // Offline / stale cache
  staleDataNotice: "Mostrando cifras en caché — pueden no estar actualizadas",
  // delete account alert
  deleteAccountAlertMsg:
    "¿Estás seguro de que quieres eliminar tu cuenta? Esta acción no se puede deshacer y eliminará permanentemente todos tus datos.",
  deleteAccountAlertCancel: "Cancelar",
  deleteAccountAlertConfirm: "Eliminar cuenta",
  deleteAccount: "Eliminar cuenta",
  deleteAccountDescription: "Eliminar permanentemente tu cuenta y datos",
  ledgers: "Libros",
  deleteAccountConfirmTitle: "Confirmar eliminación de cuenta",
  deleteAccountConfirmMessage:
    'Para confirmar, escribe "sudo delete my account" a continuación:',
  deleteAccountConfirmPhrase: "sudo delete my account",
  deleteAccountConfirmMismatch: "Escribe la frase exactamente como se muestra.",
  deleteAccountConfirmPlaceholder: "Escribe la frase aquí",
  deleteAccountSuccess: "Cuenta eliminada",
  deleteAccountFailed: "No se pudo eliminar la cuenta. Inténtalo de nuevo.",
  deleteAccountInProgress: "Eliminando la cuenta…",
  deleteAccountAppStoreTitle: "Tu suscripción de App Store se sigue cobrando",
  deleteAccountAppStoreMessage:
    "Eliminar tu cuenta no la cancela. Apple te seguirá cobrando hasta que la canceles en los ajustes de suscripciones de tu cuenta de Apple.",
  deleteAccountAppStoreContinue: "Continuar",
  // settings sections
  appSettings: "Configuración de la aplicación",
  accountSettings: "Cuenta",
  plan: "Plan",
  planFree: "Plan gratuito",
  planPremium: "Premium",
  planGrowth: "Crecimiento",
  planOrganization: "Organización",
  planEnterprise: "Empresa",
  planMonthly: "Mensual",
  planYearly: "Anual",
  planRenewsOn: "Se renueva el {{date}}",
  planEndsOn: "Finaliza el {{date}}",
  planChangesOn: "Cambia el {{date}}",
  planChangesToOn: "Cambia a {{plan}} el {{date}}",
  planPaymentFailed: "Falló el pago de la renovación",
  planStartsOn: "Empieza el {{date}}",
  planDeferredStartAppStore:
    "Tu plan de App Store termina el {{date}}. Este plan empieza entonces.",
  planDeferredStartGooglePlay:
    "Tu plan de Google Play termina el {{date}}. Este plan empieza entonces.",
  planBilledByStripe: "Facturado a través de Stripe",
  planBilledByAppStore: "Facturado a través de App Store",
  planBilledByGooglePlay: "Facturado a través de Google Play",
  planManagedOnIos: "Se gestiona en iPhone o iPad",
  planManagedOnAndroid: "Se gestiona en un dispositivo Android",
  planSheetHeading: "Elige un plan",
  planRowLedgers: "Libros",
  planRowCollaborators: "Colaboradores por libro",
  planRowEntries: "Asientos por libro",
  planRowLedgerSize: "Tamaño por libro",
  planRowAiTokens: "Tokens del Asistente de IA al mes",
  planUnlimited: "Ilimitado",
  planPricePerMonth: "{{price}} al mes",
  planPricePerYear: "{{price}} al año",
  planRenewalAppStore:
    "Los planes se renuevan automáticamente al precio indicado, cada mes o cada año, hasta que los canceles. El cargo se hace en tu cuenta de Apple al confirmar la compra y de nuevo dentro de las 24 horas previas al final de cada periodo. Para detener la próxima renovación, cancela al menos 24 horas antes del final del periodo en los ajustes de suscripciones de tu cuenta de Apple.",
  planRenewalGooglePlay:
    "Los planes se renuevan automáticamente al precio indicado, cada mes o cada año, hasta que los canceles. El cargo se hace en tu cuenta de Google Play al confirmar la compra y de nuevo al inicio de cada periodo. Puedes cancelar en cualquier momento en las suscripciones de Google Play. El plan se mantiene hasta el final del periodo pagado.",
  planTermsOfUse: "Términos de uso",
  planPrivacyPolicy: "Política de privacidad",
  planManageSubscription: "Gestionar suscripción",
  planRequestRefund: "Solicitar un reembolso",
  planStoreActionFailed: "No se pudo abrir la tienda. Inténtalo de nuevo.",
  planSubscribe: "Suscribirse",
  planChangeToThis: "Cambiar a este plan",
  planSeePlans: "Ver planes",
  planOverlapAppStore:
    "Tu plan actual sigue hasta el {{date}}, y App Store te cobra hoy.",
  planOverlapGooglePlay:
    "Tu plan actual sigue hasta el {{date}}, y Google Play te cobra hoy.",
  planPurchaseDone: "Tu plan está activo.",
  planChangeScheduled:
    "Se guardó el cambio de plan. Entrará en vigor cuando la tienda lo aplique.",
  planChangeAtRenewal:
    "Se guardó el cambio de plan. Entrará en vigor en la próxima renovación.",
  planPurchaseWaiting:
    "Esta compra espera aprobación o pago. Tu plan empezará cuando la tienda la complete.",
  planPurchaseOwnedElsewhere:
    "Esta compra pertenece a otra cuenta de Beancount, {{email}}. Inicia sesión con esa cuenta para usarla o escribe a support@beancount.io.",
  planPurchaseOwnedElsewhereUnnamed:
    "Esta compra pertenece a otra cuenta de Beancount. Inicia sesión con esa cuenta para usarla o escribe a support@beancount.io.",
  planPurchaseInvalid:
    "No se pudo confirmar la compra en la tienda. Si se te cobró, escribe a support@beancount.io.",
  planPurchaseNotConfirmed:
    "Aún no se pudo confirmar tu compra. La app lo volverá a intentar la próxima vez que se abra.",
  planPurchaseFailed: "La compra no se completó. Inténtalo de nuevo.",
  planRestorePurchases: "Restaurar compras",
  planRestoreNothing: "No hay ninguna suscripción que restaurar.",
  planRestoreFailed:
    "No se pudieron restaurar tus compras. Inténtalo de nuevo.",
  planBillingGraceAppStore:
    "El App Store no pudo renovar tu plan. Sigue activo mientras se reintenta el pago. Actualiza tu método de pago para conservarlo.",
  planBillingGraceGooglePlay:
    "Google Play no pudo renovar tu plan. Sigue activo mientras se reintenta el pago. Actualiza tu método de pago para conservarlo.",
  planBillingHoldAppStore:
    "El App Store no pudo cobrar tu pago, así que tu plan está en pausa. Actualiza tu método de pago para recuperarlo.",
  planBillingHoldGooglePlay:
    "Google Play no pudo cobrar tu pago, así que tu plan está retenido. Actualiza tu método de pago para recuperarlo.",
  planPaysTwiceAppStore:
    "Estás pagando dos veces: a través de Stripe y App Store. Puedes cancelar aquí el plan de App Store.",
  planPaysTwiceAppStoreOnAndroid:
    "Estás pagando dos veces: a través de Stripe y App Store. El plan de App Store se gestiona en iPhone o iPad.",
  planPaysTwiceGooglePlay:
    "Estás pagando dos veces: a través de Stripe y Google Play. Puedes cancelar aquí el plan de Google Play.",
  planPaysTwiceGooglePlayOnIos:
    "Estás pagando dos veces: a través de Stripe y Google Play. El plan de Google Play se gestiona en un dispositivo Android.",
  planPaysTwiceStoresOnIos:
    "Estás pagando dos veces: a través de App Store y Google Play. Puedes cancelar aquí el plan de App Store. El plan de Google Play se gestiona en un dispositivo Android.",
  planPaysTwiceStoresOnAndroid:
    "Estás pagando dos veces: a través de App Store y Google Play. Puedes cancelar aquí el plan de Google Play. El plan de App Store se gestiona en iPhone o iPad.",
  planChangeOtherGoogleAccount:
    "Este plan se compró con otra cuenta de Google. Cámbialo desde esa cuenta en Google Play.",
  supportSettings: "Soporte",
  signIn: "Iniciar sesión",
  sessionEndedNotice:
    "Tu sesión ha terminado. Vuelve a iniciar sesión para continuar.",
  signUp: "Registrarse",
  serverSettings: "Servidor",
  serverSettingsDescription:
    "Conéctate a un servidor compatible con Beancount.io. Usa solo un servidor de confianza; recibirá tus datos de inicio de sesión.",
  serverUrl: "URL del servidor",
  serverUrlHelper:
    "Introduce la URL base, por ejemplo https://ledger.example.com/. HTTPS es obligatorio fuera del desarrollo local.",
  serverUrlEmpty: "Introduce una URL de servidor.",
  serverUrlInvalid: "Introduce una URL HTTP o HTTPS completa.",
  serverUrlCredentials:
    "Las URL de servidor no pueden incluir un nombre de usuario ni una contraseña.",
  serverUrlQuery:
    "Las URL de servidor no pueden incluir una consulta ni un fragmento.",
  serverUrlInsecure:
    "Usa HTTPS. HTTP solo está disponible para localhost en compilaciones de desarrollo.",
  testConnection: "Probar conexión",
  serverConnectionSuccess:
    "Conectado a un servidor compatible con Beancount.io.",
  serverConnectionTimeout: "El servidor no respondió a tiempo.",
  serverConnectionUnreachable: "No se pudo contactar con ese servidor.",
  serverConnectionIncompatible:
    "Este servidor no expone la API necesaria de Beancount.io.",
  serverConnectionOlder:
    "Este servidor es más antiguo que la app. Puedes conectarte, pero algunas funciones pueden no funcionar.",
  serverConnectionNotConfigured:
    "Este servidor aún no está configurado para iniciar sesión.",
  serverConnectionMismatch:
    "Esta dirección no coincide con la que informa el servidor. Abre los ajustes del servidor y prueba la conexión.",
  serverConnectionCanonical: "Este servidor se identifica como {{url}}.",
  serverUseCanonical: "Usar esa dirección",
  serverConnectionAdvisory:
    "Aun así puedes guardar esta URL e iniciar sesión cuando el servidor esté disponible.",
  restoreDefaultServer: "Restaurar el valor predeterminado de Beancount.io",
  backToSignIn: "Volver a iniciar sesión",
  signInFailed: "No se pudo completar el inicio de sesión. Inténtalo de nuevo.",
  signUpFailed: "No se pudo completar el registro. Inténtalo de nuevo.",
  addTransaction: "Añadir transacción",
  assets: "Activos",
  expenses: "Gastos",
  income: "Ingresos",
  quickAdd: "Añadir rápido",
  enterNewTransaction: "Registrar una transacción",
  multiPostingsTitle: "Nueva transacción",
  addPosting: "Añadir apunte",
  remainderLabel: "Resto",
  autoLabel: "auto",
  postingAccount: "Elegir cuenta",
  multiPostingsInvalidBalance: "Los apuntes deben sumar cero",
  multiPostingsMissingAccount: "Cada apunte necesita una cuenta",
  multiPostingsZeroAmount: "Cada apunte necesita un importe distinto de cero",
  multiPostingsAmountFormat:
    "Usa dígitos y un solo punto decimal, como 1234.56",
  amountAmbiguous: "¿Qué monto quieres decir con «{{text}}»?",
  amountRecordedAs: "Se registrará como {{value}}",
  accountPicker: "Selector de cuenta",
  accountPickerSearchPlaceholder: "Buscar cuentas",
  accountPickerRecent: "Recientes",
  accountPickerAllTab: "Todas",
  accountPickerNoResults: "No hay cuentas coincidentes",
  accountPickerCreate: 'Crear "%{name}"',
  accountPickerClosedOn: "{{name}} se cerró el {{date}}",
  accountPickerOpensOn:
    "{{name}} se abre el {{date}}. Cambia la fecha para usarla.",
  accountPickerOpenLater:
    "Tus cuentas se abren el {{date}}. Cambia la fecha para usarlas.",
  accountPickerNoAccounts: "Este libro aún no tiene cuentas.",
  accountPickerNoBudgetAccounts:
    "Este libro aún no tiene cuentas de ingresos ni de gastos.",
  accountPickerNoBudgetAccountOpen:
    "El {{date}} no hay ninguna cuenta de ingresos ni de gastos abierta.",
  accountPickerBudgetOpensLater:
    "Tu próxima cuenta de ingresos o gastos se abre el {{date}}. Cambia la fecha para usarla.",
  cancel: "Cancelar",
  confirm: "Confirmar",
  saving: "Guardando…",
  deleting: "Eliminando…",
  saveSuccess: "¡Transacción guardada!",
  saveFailed: "Error al guardar",
  profilePartialSave:
    "El nombre de usuario se guardó, pero no se pudo guardar tu nombre. Inténtalo de nuevo.",
  accounts: "Cuentas",
  // Column header for the Accounts tab's account column. The balance column
  // reuses `balance`; each root row states its own valuation basis.
  account: "Cuenta",
  atCost: "{{amount}} al costo",
  postingCost: "costo {{amount}}",
  postingPrice: "precio {{amount}}",
  notInTotal: "No incluido en el total: {{amounts}}",
  spendingLastMonthNotInTotal:
    "El mes pasado, no incluido en el total: {{amounts}}",
  atMarket: "{{amount}} a valor de mercado",
  atMarketValue: "A valor de mercado",
  pricesNotUpdatedSince: {
    one: "{{count}} precio sin actualizar desde el {{date}}",
    many: "{{count}} precios sin actualizar desde el {{date}}",
    other: "{{count}} precios sin actualizar desde el {{date}}",
  },
  atCostNoPriceCount: {
    one: "{{count}} al costo (sin precio)",
    many: "{{count}} al costo (sin precio)",
    other: "{{count}} al costo (sin precio)",
  },
  notInTotalCount: {
    one: "{{count}} fuera del total",
    many: "{{count}} fuera del total",
    other: "{{count}} fuera del total",
  },
  valuationDetailsTitle: "Activos y precios",
  valuationDetailsHint: "Muestra los activos detrás de este total",
  valuationNoPrice: "Sin precio",
  valuationNotUpdated: "Sin actualizar",
  valuationAtCostTag: "Al costo",
  valuationNotInTotalTag: "Fuera del total",
  valuationPriceDate: "Precio del {{date}}",
  valuationLivePrice: "Precio en vivo",
  updatePricesOnWeb: "Actualizar precios en la web",
  costBasisLine: "Costo {{cost}} · Resultado no realizado {{gain}}",
  liabilities: "Pasivos",
  equity: "Patrimonio",
  noDataCharts: "Agrega datos para ver gráficos",
  notEnoughChartData: "Aún no hay datos suficientes para el gráfico",
  chartSummary:
    "Saldo inicial {{startValue}}. De {{start}} a {{end}}, saldo final {{endValue}}. Mínimo {{low}}, máximo {{high}}.",
  chartPointValue: "{{period}}, {{value}}, {{change}} desde el inicio",
  chartAdjustHint: "Desliza hacia arriba o abajo para recorrer los meses",
  chartAdjustHintAndroid: "Abre el menú de acciones para recorrer los meses",
  done: "Hecho",
  payee: "Beneficiario",
  narration: "Descripción",
  suggestions: "Sugerencias",
  from: "De",
  to: "A",
  date: "Fecha",
  save: "Guardar",
  pleaseInput: "Introduce…",
  inviteFriends: "Invitar amigos",
  inviteSummary:
    "Comparte esta herramienta profesional de gestión financiera y ayuda a otros a construir su futuro financiero.",
  referral: "Referencia",
  copy: "Copiar",
  copied: "Copiado",
  share: "Compartir",
  rewardSummary: "Invitar amigos",
  rewardDetail:
    "Comparte esta herramienta profesional de gestión financiera y ayuda a otros a construir su futuro financiero.",
  recommend:
    "Me gustaría compartir esta herramienta profesional de gestión financiera que me ha ayudado a organizar mis finanzas de manera efectiva.",
  shareError: "Error al compartir",
  loading: "cargando…",
  "01": "ENE",
  "02": "FEB",
  "03": "MAR",
  "04": "ABR",
  "05": "MAY",
  "06": "JUN",
  "07": "JUL",
  "08": "AGO",
  "09": "SEP",
  "10": "OCT",
  "11": "NOV",
  "12": "DIC",
  // transactions screen
  transactionsWelcomeTitle: "¡Bienvenido a tus transacciones! 🧾",
  transactionsWelcomeMessage: "Todavía no has registrado ninguna transacción.",
  transactionsWelcomeInstructions: "Para empezar:",
  transactionsWelcomeInstruction2:
    "Sube archivos beancount desde la interfaz web",
  transactionsWelcomeInstruction3: "Importa datos contables existentes",
  transactionsWelcomeInstructionFinal:
    "En cuanto añadas transacciones, aparecerán aquí.",
  transactionsNoSearchResults:
    "Ninguna transacción coincide con tu búsqueda o tus filtros.",
  transactionsLoadError: "Error al cargar las transacciones",
  transactionsAccountFilterRefused: "No se puede usar el filtro de cuenta.",
  clearAccountFilter: "Quitar el filtro de cuenta",
  // transactions filter modal
  filters: "Filtros",
  filtersActive: "Activos: {{count}}",
  clearAccount: "Quitar la cuenta",
  filterStatus: "Estado",
  filterDateRange: "Periodo",
  filterDateRangeInvalid:
    "La fecha final debe ser igual o posterior a la fecha inicial.",
  filterAccount: "Cuenta",
  allAccounts: "Todas las cuentas",
  rangeCustom: "Personalizado",
  startDate: "Desde",
  endDate: "Hasta",
  apply: "Aplicar",
  reset: "Restablecer",
  // shared labels & the open-account flow
  transactions: "Transacciones",
  search: "Buscar",
  unknown: "Desconocido",
  openAccount: "Abrir cuenta",
  accountType: "Tipo de cuenta",
  currency: "Moneda",
  openDate: "Fecha de apertura",
  chooseAccountType: "Elige el tipo de cuenta",
  chooseCurrency: "Elige la moneda",
  openAccountNamePlaceholder: "Bank:Checking",
  openAccountNoCurrency: "Sin moneda",
  openAccountOtherCurrency: "Otra…",
  openAccountOtherCurrencyTitle: "Otra moneda",
  openAccountOtherCurrencyMessage:
    "Introduce un código de moneda o activo, como EUR o VTI.",
  openAccountCurrencyInvalid:
    "Usa mayúsculas, dígitos y ' . _ -, empezando por una letra, como EUR o VTI.",
  openAccountSaving: "Abriendo…",
  openAccountFailed: "No se pudo abrir la cuenta. Inténtalo de nuevo.",
  ledgerWouldBreak: "Esto añadiría un error a tu libro: {{detail}}",
  ledgerRefusalLine: "línea {{line}}",
  ledgerRefusalNearEntry: "cerca de esta entrada",
  ledgerRefusalUnbalanced: "los apuntes no cuadran, sobran {{residual}}",
  ledgerRefusalQuoteHint:
    'Para poner unas comillas dentro de un texto, escríbelas como \\".',
  ledgerWriteOffline: "Estás sin conexión. No se guardó nada.",
  ledgerWriteUnconfirmed:
    "El servidor no confirmó el guardado. Comprueba antes de volver a intentarlo.",
  ledgerWriteEarlierSave:
    "No se guardó. Puede que esta entrada ya esté en tu libro por un intento anterior.",
  earlierSaveHint:
    "Si encuentras la entrada anterior, corrígela allí. Si no, vuelve a guardar dentro de un minuto o guarda esta como otra entrada.",
  earlierSaveCheck: "Revisar el libro",
  earlierSaveAnother: "Guardar como otra entrada",
  saveAnywayHint:
    "Si la entrada es correcta tal como está, puedes guardarla de todos modos.",
  saveAnyway: "Guardar de todos modos",
  ledgerDeleteOffline: "Estás sin conexión. No se eliminó nada.",
  ledgerDeleteUnconfirmed:
    "El servidor no confirmó la eliminación. Comprueba antes de volver a intentarlo.",
  ledgerWriteRateLimited:
    "Demasiados cambios a la vez. Espera un momento e inténtalo de nuevo.",
  savedListUpdating: "Cambio guardado. La lista aún se está actualizando.",
  ledgerInvalidAccount: "{{value}} no es un nombre de cuenta válido.",
  ledgerInvalidCurrency: "{{value}} no es una moneda válida.",
  ledgerInvalidTag:
    "#{{value}} no se puede usar como etiqueta. Usa solo las letras A–Z, dígitos y - _ . /",
  ledgerInvalidLink:
    "^{{value}} no se puede usar como enlace. Usa solo las letras A–Z, dígitos y - _ . /",
  ledgerInvalidFlag: "{{value}} no se puede usar como marca.",
  ledgerEntryOneAtATime: "Edita una sola entrada a la vez.",
  ledgerEntryIndent: "Sangra los apuntes bajo la línea de la fecha.",
  ledgerEntryDashedDate:
    "Escribe la fecha como {{date}}. Es la misma fecha, en la forma que guarda la aplicación.",
  ledgerEntryDateIndented:
    "La fecha debe empezar la línea: quita el espacio que tiene delante.",
  ledgerEntryNotAnEntry:
    "Las opciones, los complementos y las inclusiones no son asientos. Cámbialos en el editor de archivos del libro.",
  ledgerEntryControlCharacter:
    "Esta edición añade un carácter de control invisible ({{code}}). Quítalo y vuelve a guardar.",
  openAccountInvalidRoot: "Elige un tipo de cuenta válido.",
  openAccountNameRequired: "Escribe al menos un componente del nombre.",
  openAccountEmptyComponent:
    "Los componentes del nombre no pueden estar vacíos.",
  openAccountNamePreview: "Se creará como {{account}}",
  openAccountAlreadyOpen: "{{account}} ya está abierta en este libro.",
  openAccountClosesLater:
    "{{account}} ya está abierta en este libro y se cierra el {{date}}.",
  openAccountOpensLater:
    "{{account}} ya está en este libro y se abre el {{date}}.",
  openAccountClosed:
    "{{account}} se cerró el {{date}} y no se puede volver a abrir.",
  openAccountFirstComponentStart:
    "La parte justo después de {{root}} debe empezar con una letra mayúscula o un dígito del 0 al 9; «{{component}}» no lo hace. Una parte más abajo puede empezar con una letra como 食, por ejemplo Expenses:Food:食物.",
  openAccountUppercaseComponent:
    "Cada componente del nombre debe empezar por mayúscula o número.",
  openAccountInvalidCharacters:
    "Usa solo letras, números y guiones en los nombres de cuenta.",
  transaction: "Transacción",
  transactionActions: "Acciones de la transacción",
  loadingMore: "Cargando más…",
  noMoreEntries: "No hay más entradas",
  loadMoreFailed: "No se pudieron cargar más entradas.",
  a11yTapToExpand: "Toca dos veces para expandir",
  a11yTapToCollapse: "Toca dos veces para contraer",
  noEntries: "Sin entradas",
  accountDetailUnavailable:
    "Esta cuenta no está disponible en el libro seleccionado.",
  accountDetailUnknown:
    "No hay ninguna cuenta llamada {{account}} en este libro.",
  transactionDetailUnavailable:
    "Esta transacción no está disponible en el libro seleccionado.",
  transactionDetailRemoved:
    "Esta transacción se cambió o se eliminó. Vuelve atrás para ver la lista actual.",
  entryDetailRemoved:
    "Esta entrada se cambió o se eliminó. Vuelve atrás para ver la lista actual.",
  transactionErrorOpenFile: "Abrir en el editor de archivos",
  pluginCopyNotice:
    "Un plugin generó esta entrada a partir de otra, por eso no se puede editar ni eliminar aquí.",
  pluginCopyOpenSource: "Abrir la entrada de origen",
  paddingNotice:
    "Beancount insertó este ajuste para una comprobación de saldo, así que no se puede editar ni eliminar aquí.",
  editEntry: "Editar entrada",
  merchantDetailUnavailable:
    "Este comercio no está disponible en el libro seleccionado.",
  commitDetailUnavailable:
    "Este cambio no está disponible en el libro seleccionado.",
  commitDetailGone: "Este cambio ya no está disponible.",
  fileEditorUnavailable:
    "Este archivo no está disponible en el libro seleccionado.",
  journalLoadError: "Error al cargar el diario",
  // entry context (transactions screen)
  journalError: "Error",
  journalNoData: "No hay datos de contexto de entrada disponibles",
  dateSectionHeaderTotal: "{{date}}, total del día {{total}}",
  journalEntryContext: "Contexto de entrada",
  journalBalancesBefore: "Saldos antes de la entrada",
  journalBalancesAfter: "Saldos después de la entrada",
  journalSource: "Código fuente",
  // directive types & entry filters
  open: "Apertura",
  close: "Cierre",
  balance: "Saldo",
  balanceOffBy: "Desviación de {{amount}}",
  note: "Nota",
  document: "Documento",
  pad: "Ajuste",
  price: "Precio",
  custom: "Personalizada",
  event: "Evento",
  query: "Consulta",
  commodity: "Moneda o activo",
  cleared: "Conciliada",
  pending: "Pendiente",
  entryUpcoming: "Próximo",
  entryForecast: "Previsión",
  entryNotBooked: "No contabilizada, no cuenta",
  other: "Otras",
  budget: "Presupuesto",
  metadata: "Metadatos",
  accountOwnPostings: "{{name}} (propias)",
  accountClosedOn: "Cerrada · {{date}}",
  postings: "Apuntes",
  details: "Detalles",
  tags: "Etiquetas",
  links: "Enlaces",
  showMarkedTransactions: "Mostrar transacciones con {{mark}}",
  // reports tab
  reports: "Informes",
  netProfit: "Beneficio neto",
  cashFlow: "Flujo de caja",
  cashFlowRefunds: "Reembolsos",
  cashFlowClawbacks: "Reintegros",
  moneyFlow: "Flujo de dinero",
  cashFlowEmpty: "Sin flujo de caja en este período",
  savings: "Ahorros",
  // feed
  latestUpdates: "Últimos cambios",
  // unmatched route fallback
  notFoundTitle: "Página no encontrada",
  notFoundBody: "Ese enlace no lleva a ninguna parte de la aplicación.",
  notFoundGoHome: "Ir al inicio",
  // home dashboard
  seeAll: "Ver todo",
  seeAllCard: "Ver todo: {{title}}",
  seeAllAccounts: "Ver todas las cuentas",
  netWorth: "Patrimonio neto",
  noAccounts: "Sin cuentas",
  reportsNoExpenses: "Sin gastos en este periodo",
  reportsNoIncome: "Sin ingresos en este periodo",
  recentTransactions: "Transacciones recientes",
  recentTransactionsEmpty: "Todavía no hay transacciones",
  recentTransactionsUpcoming:
    "Nada hasta hoy. Los movimientos futuros aparecen en Transacciones.",
  recentTransactionsEmptyRange: "Sin transacciones en este período",
  spending: "Gastos",
  spendingSubtitle: "Este mes frente al anterior",
  spendingChartSummary:
    "Gastos: el mes pasado {{lastMonth}}, este mes {{thisMonth}}.",
  spendingEmpty: "Aún no hay gastos",
  spendingEmptyRecent: "Sin gastos este mes ni el anterior",
  thisMonth: "Este mes",
  lastMonth: "Mes pasado",
  range1M: "1M",
  range3M: "3M",
  range6M: "6M",
  rangeYTD: "AÑO",
  range1Y: "1A",
  rangeLastYear: "AA",
  rangeAll: "TODO",
  rangeSpoken1M: "1 mes",
  rangeSpoken3M: "3 meses",
  rangeSpoken6M: "6 meses",
  rangeSpokenYTD: "En lo que va del año",
  rangeSpoken1Y: "1 año",
  rangeSpokenLastYear: "Año pasado",
  rangeSpokenAll: "Todo el período",
  // edit / delete transaction
  editTransaction: "Editar transacción",
  deleteTransaction: "Eliminar",
  deleteTransactionTitle: "Eliminar transacción",
  deleteTransactionMessage:
    "¿Seguro que quieres eliminar esta transacción? Esta acción no se puede deshacer.",
  deleteSuccess: "Transacción eliminada",
  deleteFailed: "Error al eliminar la transacción",
  deleteTransactionChanged:
    "Esta transacción se cambió en otro lugar. Vuelve atrás y ábrela de nuevo para eliminarla.",
  deleteAnywayHint:
    "Si la transacción debe eliminarse, puedes eliminarla de todos modos.",
  deleteAnyway: "Eliminar de todos modos",
  editSuccess: "Transacción guardada",
  editFailed: "Error al guardar la transacción",
  editTransactionEmpty:
    "No se puede guardar una entrada vacía. Para quitar la transacción, usa Eliminar en su detalle.",
  editTransactionLoadFailed: "No se pudo cargar la transacción",
  editTransactionSource:
    "Edita el código beancount original abajo. Una suma de comprobación caducada o un beancount no válido se rechazará con un error.",
  editConflict:
    "La transacción se modificó en otro sitio. Vuelve a cargarla e inténtalo de nuevo.",
  editEntrySuccess: "Entrada guardada",
  editEntryFailed: "Error al guardar la entrada",
  editEntryEmpty:
    "No se puede guardar una entrada vacía. Para quitar la entrada, bórrala en el editor de archivos del libro.",
  editEntryLoadFailed: "No se pudo cargar la entrada",
  editEntryConflict:
    "La entrada se modificó en otro sitio. Vuelve a cargarla e inténtalo de nuevo.",
  // receipt capture
  scanReceipt: "Escanear recibo",
  receiptTakePhoto: "Hacer una foto",
  receiptChooseLibrary: "Elegir de la galería",
  receiptFlash: "Flash",
  receiptFlashOff: "Desactivado",
  receiptFlashOn: "Activado",
  receiptRetake: "Repetir",
  receiptTryAgain: "Reintentar",
  receiptUpload: "Subir",
  receiptOpenSettings: "Abrir Ajustes",
  receiptAllowCamera: "Permitir la cámara",
  receiptCancel: "Cancelar",
  receiptUploading: "Subiendo la foto…",
  receiptUploadingProgress: "Subiendo la foto… {{percent}}%",
  receiptParsing: "La IA está leyendo tu recibo…",
  receiptRevealTitle: "Esto es lo que hemos leído",
  receiptRevealSpoken: "Recibo leído: {{summary}}",
  // Deliberately a proposal: nothing is written to the ledger until the user
  // saves on the next screen.
  receiptRevealHint:
    "Todavía no se ha guardado nada: revisa los detalles en la pantalla siguiente.",
  total: "Total",
  receiptParseFailed: "No se pudo leer el recibo. Inténtalo de nuevo.",
  receiptParseFailedCharged:
    "No se pudo leer el recibo. Este intento gastó parte del uso de IA de este mes.",
  receiptNotAvailable:
    "El escaneo de recibos no está configurado en este servidor.",
  receiptUploadFailed: "Error al subir. Inténtalo de nuevo.",
  receiptCameraPermission:
    "Se necesita acceso a la cámara para fotografiar tu recibo. Actívalo en Ajustes.",
  receiptLibraryPermission:
    "Se necesita acceso a la galería para elegir un recibo. Actívalo en Ajustes.",
  receiptCameraNotReady:
    "La cámara no está lista. Inténtalo de nuevo o elige de tus fotos.",
  receiptTooLarge:
    "Esta imagen es demasiado grande para leerla (más de 5 MB o más de 8000 píxeles por lado). Elige una más pequeña.",
  receiptCurrencyFromLedger:
    "No se pudo leer la moneda del recibo. Los importes están en {{currency}}, la moneda de tu libro.",
  // notifications
  notificationsBell: "Notificaciones",
  notificationsTitle: "Notificaciones",
  notificationsErrorsSection: "Errores del libro",
  notificationsChangesSection: "Cambios recientes",
  notificationsShowMoreErrors: "Mostrar más ({{count}})",
  notificationsLedgerHealthy: "El libro está en orden: sin errores.",
  notificationsNoChanges: "Sin cambios recientes.",
  notificationsShowOlder: "Mostrar cambios anteriores",
  commitNoMessage: "(sin mensaje)",
  // commit detail
  commitDetailAuthor: "Autor",
  commitDetailStats: "Estadísticas",
  commitDetailFiles: "Archivos",
  commitFileAdded: "Añadido",
  commitFileDeleted: "Eliminado",
  commitFileRenamedFrom: "Renombrado desde {{name}}",
  commitDetailDiff: "Diferencias",
  commitDetailShowMore: {
    one: "Mostrar {{count}} línea más",
    many: "Mostrar {{count}} líneas más",
    other: "Mostrar {{count}} líneas más",
  },
  commitDetailNoDiff: "No hay diferencias disponibles.",
  commitDetailAdditions: {
    one: "+{{count}} línea",
    many: "+{{count}} líneas",
    other: "+{{count}} líneas",
  },
  commitDetailDeletions: {
    one: "-{{count}} línea",
    many: "-{{count}} líneas",
    other: "-{{count}} líneas",
  },
  // ledger file browser
  ledgerLoadError: "Error al cargar",
  ledgerEmpty: "Sin archivos",
  ledgerEmptyHint:
    "Crea aquí un archivo del libro o desliza hacia abajo para actualizar.",
  ledgerRefreshHint: "Desliza hacia abajo para volver a cargar esta carpeta.",
  ledgerCreateFile: "Crear archivo",
  ledgerCreateFileTitle: "Nuevo archivo del libro",
  ledgerCreateFileMessage:
    "Escribe un nombre único de archivo .bean o .beancount. Si omites la extensión, se añade .bean.",
  ledgerCreateFilePlaceholder: "investments.bean",
  ledgerCreateFileSuccess: "{{name}} creado",
  ledgerCreateFileSuccessIn: "Se creó {{name}} en {{ledger}}",
  ledgerCreateFileFailed: "Error al crear el archivo",
  ledgerCreateFileInclude: "Añadir a main.bean para que sus asientos cuenten",
  ledgerCreateFileIncludeFailed:
    "Se creó {{name}}, pero no se pudo añadir a main.bean. Sus asientos no contarán hasta que se incluya.",
  ledgerFileNameExists: "Ya existe un archivo llamado {{name}}",
  ledgerFolderNameExists: "Ya existe una carpeta llamada {{name}}",
  ledgerFileNameExtension: "Usa un nombre .bean o .beancount",
  ledgerFileNamePath: "Usa un nombre sin \\, .. ni nombres de carpeta vacíos",
  ledgerFileNameGit: "No se pueden crear archivos dentro de .git",
  ledgerFileNamePortable:
    'Evita < > : " | ? *, partes que terminen en punto o espacio y nombres como con o nul',
  ledgerDeleteFile: "Eliminar {{name}}",
  ledgerFilesFolderLabel: "{{name}}, carpeta",
  ledgerFilesFileLabel: "{{name}}, archivo",
  ledgerFileNotText: "No se puede abrir en la app",
  ledgerDeleteFileTitle: "Eliminar archivo del libro",
  ledgerDeleteFileMessage: '¿Eliminar "{{name}}"? Esto no se puede deshacer.',
  ledgerDeleteFileConfirm: "Eliminar",
  ledgerDeleteFileIncludedMessage:
    "«{{name}}» está incluido en {{includers}}. ¿Quitar la inclusión y eliminar el archivo? No se puede deshacer.",
  ledgerDeleteFileRemoveInclude: "Quitar inclusión y eliminar",
  ledgerDeleteFileSuccess: "{{name}} eliminado",
  ledgerDeleteFileFailed: "Error al eliminar el archivo",
  ledgerDeleteFileChanged:
    "Este archivo cambió en otro lugar. Se actualizó la lista; inténtalo de nuevo.",
  ledgerMainFileProtected: "main.bean no se puede eliminar",
  // ledger file editor
  ledgerEditorSave: "Guardar",
  ledgerEditorSaving: "Guardando…",
  ledgerEditorLoading: "Cargando…",
  ledgerEditorSaveSuccess: "Archivo guardado",
  ledgerEditorSaveFailed: "Error al guardar",
  ledgerEditorSaveLeftErrorsTitle: "Guardado, con un error nuevo en el libro",
  ledgerEditorSaveLeftErrors:
    "El archivo se guardó, pero tu libro ahora tiene un error que antes no tenía: {{error}}",
  ledgerEditorViewErrors: "Ver errores",
  ledgerEditorLoadFailed: "Error al cargar el archivo",
  ledgerEditorFileUnavailable: "Este archivo ya no está en el libro.",
  ledgerEditorBackToFiles: "Volver a archivos",
  ledgerEditorUnsavedTitle: "Cambios sin guardar",
  ledgerEditorUnsavedMessage: "¿Descartar tus cambios?",
  ledgerEditorDiscardChanges: "Descartar",
  ledgerEditorConflictTitle: "Archivo modificado",
  ledgerEditorConflictMessage:
    "Este archivo se cambió de forma remota. ¿Guardar tu texto encima o copiarlo y cargar la versión nueva?",
  ledgerEditorOverwrite: "Sobrescribir",
  ledgerEditorCopyReload: "Copiar y recargar",
  ledgerEditorOverwriteTitle: "¿Sobrescribir los cambios remotos?",
  ledgerEditorOverwriteMessage:
    "Tu texto sustituye la versión guardada en otro lugar. Se perderán sus cambios.",
  ledgerEditorFileGoneTitle: "Archivo eliminado",
  ledgerEditorFileGoneMessage:
    "Este archivo se eliminó o movió en otro lugar y no se puede guardar. Tu texto sigue aquí: cópialo o guárdalo como archivo nuevo en la misma ruta.",
  ledgerEditorRecreate: "Guardar como archivo nuevo",
  ledgerEditorSaveFailedHint:
    "Tu texto sigue aquí. Inténtalo de nuevo en un momento.",
  ledgerEditorAccessRemoved:
    "Ya no puedes editar este libro. Tu texto sigue aquí: cópialo para conservarlo.",
  ledgerEditorAccessUnread: "No se pudo comprobar si puedes editar este libro.",
  ledgerEditorCopyFailed:
    "No se pudo copiar tu texto, así que el archivo no se recargó.",
  ledgerEditorReload: "Recargar",
  ledgerEditorKeepEditing: "Seguir editando",
  keyboardAccessoryInsert: "Insertar {{symbol}}",
  keyboardInsertDate: "Insertar la fecha de hoy",
  keyboardInsertCleared: "Insertar marca de conciliado",
  keyboardInsertPending: "Insertar marca de pendiente",
  keyboardInsertQuotes: "Insertar comillas",
  keyboardInsertColon: "Insertar dos puntos",
  keyboardInsertTab: "Insertar tabulación",
  keyboardInsertMinus: "Insertar menos",
  keyboardInsertTag: "Insertar etiqueta",
  keyboardInsertLink: "Insertar enlace",
  keyboardAccessoryDismiss: "Ocultar teclado",
  ledgerEditorErrorLine: "línea {{line}}",
  ledgerEditorJumpToLine: "Ir a la línea {{line}}",
  ledgerEditorErrorCount: {
    one: "{{count}} error",
    many: "{{count}} errores",
    other: "{{count}} errores",
  },
  // budget — dated spending/income targets per account, stored as
  // `custom "budget"` directives. Copy mirrors the dashboard's page.budget.*
  // namespace so the two clients speak the same language.
  budgetActual: "Real",
  budgetVariance: "Diferencia",
  budgetAboveTarget: "Por encima del objetivo",
  budgetBelowTarget: "Por debajo del objetivo",
  budgetOnTarget: "En objetivo",
  budgetInProgress: "En curso",
  budgetHistoryCount: {
    one: "{{count}} entrada",
    many: "{{count}} entradas",
    other: "{{count}} entradas",
  },
  budgetNoBudgetsFound: "No se encontraron presupuestos",
  budgetNoBudgetsFoundDescription:
    "Define un objetivo para una cuenta de ingresos o de gastos y empieza a hacer seguimiento.",
  budgetEmptyStateCta: "Añadir tu primer presupuesto",
  budgetPanelEmpty: "Define un objetivo de ingresos o de gastos",
  budgetPanelEmptyGuest: "Inicia sesión para fijar objetivos de gasto",
  budgetPanelEmptyReader: "Este libro no tiene presupuestos",
  budgetNoBudgetsFoundReader:
    "No se ha fijado ningún objetivo de gasto en este libro.",
  ledgerEmptyHintReader: "Desliza hacia abajo para actualizar.",
  budgetPanelRowValue:
    "{{actual}} de {{budget}}, {{percent}}% utilizado, {{status}}",
  budgetPanelRowValueIncome:
    "{{actual}} de un objetivo de {{budget}}, {{percent}}% alcanzado, {{status}}",
  budgetPanelRowValueNoBudget: "{{actual}} de {{budget}}, {{status}}",
  budgetPercentUsed: "{{percent}}% utilizado",
  budgetPercentReached: "{{percent}}% alcanzado",
  budgetStartsOn: "Empieza el {{date}}",
  budgetLoadFailed: "Error al cargar los presupuestos",
  budgetIntervalDaily: "Diario",
  budgetIntervalWeekly: "Semanal",
  budgetIntervalMonthly: "Mensual",
  budgetIntervalQuarterly: "Trimestral",
  budgetIntervalYearly: "Anual",
  budgetIntervalFiscalYear: "Por año fiscal",
  budgetIntervalFiscalQuarter: "Por trimestre fiscal",
  budgetIntervalAdjDaily: "diario",
  budgetIntervalAdjWeekly: "semanal",
  budgetIntervalAdjMonthly: "mensual",
  budgetIntervalAdjQuarterly: "trimestral",
  budgetIntervalAdjYearly: "anual",
  budgetIntervalAdjFiscalYear: "por año fiscal",
  budgetIntervalAdjFiscalQuarter: "por trimestre fiscal",
  // add / update budget
  budgetAdd: "Agregar presupuesto",
  budgetUpdate: "Actualizar presupuesto",
  budgetAccountPlaceholder: "Expenses:Groceries",
  budgetAccountNotSelected: "Ninguna cuenta elegida",
  budgetReplacesCurrent: "Sustituye el presupuesto actual de esta cuenta.",
  budgetAccountsOnly:
    "Los presupuestos solo se aplican a cuentas de ingresos y de gastos.",
  budgetAccountHelp:
    "Los presupuestos se aplican a una cuenta. Una entrada más reciente para la misma cuenta y moneda entra en vigor en su fecha.",
  budgetInterval: "Intervalo",
  budgetIntervalNotWritable:
    "La aplicación no puede guardar un presupuesto por año fiscal ni por trimestre fiscal. Elige otro intervalo para actualizar este presupuesto.",
  budgetCurrencyNotAllowed:
    "{{name}} está abierta solo para {{currencies}}, así que el libro rechazará {{currency}}.",
  budgetSelectInterval: "Seleccionar intervalo",
  budgetAmount: "Monto",
  budgetAmountInvalid: "Introduce un número, como 500 o 49.99.",
  budgetSaveFailed: "Error al guardar el presupuesto",
  // delete
  budgetDelete: "Eliminar",
  budgetUpdateNamed: "Actualizar el presupuesto de {{account}}, {{currency}}",
  budgetDeleteNamed:
    "Eliminar la entrada de presupuesto del {{date}}, {{amount}}",
  budgetDeleteTitle: "Eliminar presupuesto",
  budgetDeleteMessage:
    "¿Eliminar el presupuesto {{interval}} de {{amount}} para {{account}} vigente desde {{date}}? Esto elimina una sola entrada y no se puede deshacer.",
  budgetDeleteFailed: "Error al eliminar el presupuesto",
  budgetDeleteChanged:
    "Esta entrada de presupuesto cambió en otro lugar. Se actualizó el historial; inténtalo de nuevo.",

  // The month's AI allowance is spent (receipt capture)
  agentQuotaBody:
    "Has agotado el uso de IA de este mes. Se restablece el mes que viene.",

  createLedgerTitle: "Nuevo libro",
  createLedgerSubmit: "Crear",
  createLedgerName: "Nombre",
  createLedgerNamePlaceholder: "my-book",
  createLedgerNameRequired: "Introduce un nombre de libro.",
  createLedgerNameMaxLength: "El nombre debe tener 100 caracteres o menos.",
  createLedgerDescriptionMaxLength:
    "La descripción puede tener como máximo 2048 caracteres.",
  createLedgerNameInvalid:
    "Usa al menos una letra latina (A–Z) o un dígito (0–9): el nombre pasa a formar parte de la dirección web del libro.",
  createLedgerNameConflict: "Ya existe un libro con este nombre.",
  createLedgerNameReserved:
    "Ese nombre era de un libro renombrado y todavía redirige a él. Elige otro nombre.",
  createLedgerCreated: "{{name}} creado",
  createLedgerSlugPreview: "Se creará como {{slug}}",
  createLedgerDescription: "Descripción",
  createLedgerDescriptionPlaceholder: "Opcional",
  createLedgerPrivate: "Privado",
  createLedgerTemplate: "Plantilla",
  createLedgerTemplateStarter: "Inicial",
  createLedgerTemplateStarterHint:
    "Libros vacíos con un plan de cuentas estándar.",
  createLedgerTemplateSample: "Ejemplo",
  createLedgerTemplateSampleHint:
    "Transacciones de ejemplo para explorar la app.",
  createLedgerCurrency: "Moneda",
  createLedgerCurrencyHint:
    "La moneda en la que se presentan tus libros. Las cuentas pueden contener otras monedas.",
  createLedgerCurrencyInvalid: "Elige un código de moneda como USD o EUR.",
  createLedgerCurrencyUnsupported:
    "Este servidor aún no puede definir una moneda. Elige USD o actualiza el servidor.",
  ledgerOwnerLimitReached:
    "Este libro ha alcanzado el límite de {{limit}} asientos de su propietario. Solo el propietario puede aumentarlo.",
  ledgerOwnLimitReached:
    "Este libro ha alcanzado el límite de {{limit}} asientos de tu plan.",
  ledgerOwnerSizeLimitReached:
    "Este cambio llevaría el libro a {{size}}, por encima del límite de tamaño de {{limit}} de su propietario. Eliminar archivos o asientos libera espacio. Solo el propietario puede aumentar el límite.",
  ledgerOwnSizeLimitReached:
    "Este cambio llevaría el libro a {{size}}, por encima del límite de tamaño de {{limit}} de tu plan. Eliminar archivos o asientos libera espacio.",
  createLedgerPlanLimit:
    "Has alcanzado el límite de libros de tu plan {{plan}} ({{limit}}).",
  createLedgerTierLimit:
    "Se ha alcanzado el límite de libros. No se puede crear otro.",
  createLedgerGenericError: "No se pudo crear el libro. Inténtalo de nuevo.",
  createLedgerUnconfirmed:
    "El servidor no confirmó el nuevo libro. Vuelve a tocar Crear; no se creará dos veces.",
  createLedgerDrawerRow: "Nuevo libro",
  createLedgerEmptyTitle: "Aún no hay libros",
  createLedgerEmptyBody: "Crea un libro o descubre ejemplos públicos.",
  createLedgerEmptyCreate: "Crear",
  createLedgerEmptyDiscover: "Descubrir",
  ledgerGuardTitle: "Ningún libro seleccionado",
  ledgerGuardMessage: "Crea un libro o descubre uno para continuar.",
  removePosting: "Eliminar asiento",
  toggleAmountSign: "Cambiar el signo del importe",
  postingSignToggle: "Signo de {{account}}",
  signPlus: "Más",
  signMinus: "Menos",
  incomeExpenseChartSummary: {
    one: "Ingresos y gastos durante {{count}} mes. Ingresos {{income}}, gastos {{expense}}, neto {{net}}.",
    many: "Ingresos y gastos durante {{count}} meses. Ingresos {{income}}, gastos {{expense}}, neto {{net}}.",
    other:
      "Ingresos y gastos durante {{count}} meses. Ingresos {{income}}, gastos {{expense}}, neto {{net}}.",
  },
  cashFlowChartSummary:
    "Flujo de caja de ingresos a gastos. Ingresos {{income}}, gastos {{expenses}}.",
  cashFlowChartSummaryWithSavings:
    "Flujo de caja de ingresos a gastos. Ingresos {{income}}, gastos {{expenses}}, ahorros {{savings}}.",
  cashFlowChartSummaryWithShortfall:
    "Flujo de caja de ingresos a gastos. Ingresos {{income}}, gastos {{expenses}}, de los ahorros {{shortfall}}.",
  sankeyIncomeNodeLabel: "{{name}} (ingresos)",
  sankeyExpensesNodeLabel: "{{name}} (gastos)",
  ledgerNavigateUp: "Subir una carpeta",
  ledgerNavigateUpTo: "Subir a {{folder}}",
  openLedgerDrawer: "Abrir menú",
  back: "Atrás",
  postingAmountLabel: "Importe de {{account}}",
  postingNumber: "Apunte {{number}}",
  postingAmountHint:
    "Introduce el importe. Usa el botón de signo para cambiar entre positivo y negativo.",
  expandAccount: "Expandir {{account}}",
  collapseAccount: "Contraer {{account}}",
  breakdownRowShareSpending: "{{amount}}, {{percent}}% de los gastos",
  breakdownRowShareEarnings: "{{amount}}, {{percent}}% de los ingresos",
  budgetChartSummary: {
    one: "Presupuesto frente a real de {{span}}. Real {{actual}} de {{budget}} presupuestado en {{count}} periodo, {{missed}}.",
    many: "Presupuesto frente a real de {{span}}. Real {{actual}} de {{budget}} presupuestado en {{count}} periodos, {{missed}}.",
    other:
      "Presupuesto frente a real de {{span}}. Real {{actual}} de {{budget}} presupuestado en {{count}} periodos, {{missed}}.",
  },
  budgetSummaryOverTarget: "{{count}} por encima del objetivo",
  budgetSummaryBelowTarget: "{{count}} por debajo del objetivo",
  feedSourceLedger: "Libro",
  feedSourceBlog: "Blog",
  feedSourceRelease: "Versión",
  reportsThroughLatestMonth:
    "Se muestra hasta {{month}}, el último mes con asientos.",
  merchantTotalAtRates: "{{amount}} a los tipos de cambio registrados",
  merchantScheduledTotal: "{{amount}} programado",
  merchantTotalAsPaid: "{{amount}} tal como se pagó",
  feedCommittedTo: "Cambio en {{ledger}}",
  feedCreatedLedger: "Libro creado: {{ledger}}",
  feedPushCommits: {
    one: "{{count}} cambio",
    many: "{{count}} cambios",
    other: "{{count}} cambios",
  },
  profile: "Perfil",
  signedInAs: "Sesión iniciada como {{name}}, {{email}}",
  openSettings: "Abre la configuración",
  profileFirstName: "Nombre",
  profileLastName: "Apellidos",
  profileUsername: "Nombre de usuario",
  profileUsernameHint:
    "Las direcciones web de tus libros empiezan por tu nombre de usuario, así que cambiarlo también las cambia.",
  profileUsernameRequired: "Introduce un nombre de usuario",
  profileNameTooLong: "Máximo 100 caracteres.",
  profileUsernameRule:
    "Usa de 1 a 20 caracteres: minúsculas a–z y dígitos 0–9, con guiones bajos solo entre ellos y de uno en uno.",
  profileUsernameReserved: "Ese nombre de usuario está reservado. Elige otro.",
  profileUsernameTaken: "Ese nombre de usuario ya está en uso",
  profileEmail: "Correo electrónico",
  profileEmailReadOnly: "El correo electrónico no se puede cambiar aquí",
  profileNotSet: "Sin definir",
  profilePhotoFromGravatar: "Foto de Gravatar",
  profileAddGravatar: "Añade una foto en Gravatar",
  profileUpdated: "Perfil actualizado",
  multiplePostings: "Varios apuntes",
};
