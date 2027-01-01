export interface TranslationEntry {
  message: string;
  description: string;
}

const esCommon: Record<string, TranslationEntry> = {
  "common.filteredTransactions_one": {
    message: "{shown} de {count} transacción",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_many": {
    message: "{shown} de {count} transacciones",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_other": {
    message: "{shown} de {count} transacciones",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.moreItemsLoaded_one": {
    message: "Se ha cargado {count} elemento más",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_many": {
    message: "Se han cargado {count} elementos más",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_other": {
    message: "Se han cargado {count} elementos más",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.noMoreResults": {
    message: "No hay más resultados",
    description: "Visible end-of-list feedback after all results have loaded",
  },
  "common.showingResultsRange": {
    message: "Mostrando {first}–{last} de {total}",
    description: "Current pagination range and total result count",
  },

  "common.writeAccess.signIn": {
    message: "Iniciar sesión",
    description: "Link to sign in from a write-only page",
  },
  "common.accountColumn": {
    message: "Cuenta",
    description: "Table column header for account names",
  },
  "common.actions": {
    message: "Acciones",
    description: "Table header for actions column",
  },
  "common.back": {
    message: "Atrás",
    description: "Button label to go back to previous page",
  },
  "common.bankAlsoConnected": {
    message:
      "{institution} también está conectado a {ledgers}. Es posible que allí también deje de funcionar y haya que volver a iniciar sesión. Allí no se elimina nada.",
    description:
      "Follows the question before a bank is disconnected or a ledger is deleted, which ends the user's connection to that bank. The same user has connected the same bank to other ledgers, and some banks then end those connections too; it is not known whether this one does - interpolation: {institution} is the bank's name, {ledgers} a list of one or more ledger names",
  },
  "common.beancountLogo": {
    message: "Logo de Beancount",
    description: "Alt text for Beancount logo",
  },
  "common.cancel": {
    message: "Cancelar",
    description: "Button label to cancel action",
  },
  "common.clearInput": {
    message: "Limpiar",
    description: "Aria label for clear input button",
  },
  "common.closeDialog": {
    message: "Cerrar",
    description: "Screen reader label for close dialog button",
  },
  "common.closeMessage": {
    message: "Cerrar mensaje",
    description:
      "Screen reader label for the button that closes a toast message",
  },
  "common.collaboratorsLimit": {
    message: "Límite de colaboradores",
    description: "Title for collaborator limit information",
  },
  "common.collaboratorsLimitReached": {
    message: "Límite de colaboradores alcanzado",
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
    message: "Eliminar",
    description: "Button label to delete item",
  },
  "common.directives": {
    message: "directivas",
    description:
      "Unit label for beancount directive count (e.g. '842 / 1000 directives')",
  },
  "common.directivesLimitApproaching": {
    message: "Te estás acercando al límite de tu plan gratuito",
    description:
      "Secondary text shown when a ledger's directive usage is between 90% and 100% of the free-tier limit",
  },
  "common.directivesLimitReached": {
    message: "Se alcanzó el límite del plan gratuito",
    description:
      "Secondary text shown when a ledger's directive usage is at or over the free-tier limit",
  },
  "common.edit": {
    message: "Editar",
    description: "Button label to edit item",
  },
  "common.editorFailedToLoad": {
    message:
      "No se ha podido cargar el editor. Recarga la página para volver a intentarlo.",
    description:
      "Message shown when editor initialization fails, with page reload as recovery",
  },
  "common.errorDescription": {
    message:
      "Encontramos un error inesperado. Por favor, inténtalo de nuevo o regresa a la página anterior.",
    description: "Error page description",
  },
  "common.errorDetails": {
    message: "Detalles del error",
    description: "Label for expandable error details section",
  },
  "common.errorOccurred": {
    message: "Ocurrió un error",
    description: "Generic error message for error pages",
  },
  "common.errorTitle": {
    message: "Algo salió mal",
    description: "Error page title",
  },
  "common.failedToLoadData": {
    message: "Error al cargar datos",
    description: "Error title when data fails to load",
  },
  "common.failedToLoadLedger": {
    message: "Error al cargar el libro mayor",
    description: "Error title when ledger fails to load",
  },
  "common.goBack": {
    message: "Volver",
    description: "Button text to go back to previous page",
  },
  "common.goHome": {
    message: "Ir al inicio",
    description: "Button text to return to home page",
  },
  "common.goToNextPage": {
    message: "Ir a la página siguiente",
    description: "Aria label for next page button",
  },
  "common.goToPreviousPage": {
    message: "Ir a la página anterior",
    description: "Aria label for previous page button",
  },
  "common.import": {
    message: "Importar",
    description: "Label for import dropdown button",
  },
  "common.manualImport": {
    message: "Agregar entrada",
    description: "Label for add entry menu item (opens new entry dialog)",
  },
  "common.manualImportDesc": {
    message: "Transacción, saldo o nota",
    description: "Description for add entry menu item",
  },
  "common.smartImport": {
    message: "Importación inteligente",
    description: "Label for smart import menu item (navigates to import page)",
  },
  "common.smartImportDesc": {
    message: "Extractos bancarios, CSV, PDF o escaneos",
    description: "Description for smart import menu item",
  },
  "common.linkImport": {
    message: "Conectar banco",
    description:
      "Label for link account menu item (navigates to Plaid bank linking page)",
  },
  "common.linkImportDesc": {
    message: "Sincronizar transacciones automáticamente",
    description:
      "Description for link account menu item, emphasizing automatic sync via Plaid vs. manual/file import",
  },
  "common.uploadReceipt": {
    message: "Subir recibo",
    description:
      "Label for upload receipt menu item (navigates to receipt page)",
  },
  "common.uploadReceiptDesc": {
    message: "Escanear recibo con IA",
    description: "Description for upload receipt menu item",
  },
  "common.invalidParameters": {
    message: "Parámetros de URL no válidos",
    description: "Title for validation error page",
  },
  "common.invalidParametersDescription": {
    message:
      "Los parámetros de URL proporcionados no son válidos. Por favor, verifica el enlace e inténtalo de nuevo.",
    description: "Description for validation error page",
  },
  "common.ledgerNavigation": {
    message: "Libro",
    description: "Accessible name for the ledger sidebar navigation landmark",
  },
  "common.ledgerSettings": {
    message: "Configuración del libro",
    description:
      "Navigation label for ledger-specific settings page in sidebar",
  },
  "common.ledgersLimit": {
    message: "Límite de libros",
    description: "Title for ledger limit information",
  },
  "common.ledgersLimitReached": {
    message: "Límite de libros alcanzado",
    description: "Title when ledger limit is reached",
  },
  "common.ledgersUsage_many": {
    message: "{used} de {max} libros",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_one": {
    message: "{used} de {max} libro",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_other": {
    message: "{used} de {max} libros",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.loading": {
    message: "cargando...",
    description: "Loading state message",
  },
  "common.loadingData": {
    message: "Cargando datos...",
    description: "Generic loading state message",
  },
  "common.morePages": {
    message: "Más páginas",
    description: "Screen reader label for pagination ellipsis",
  },
  "common.nearLimit": {
    message: "cerca del límite",
    description: "Indicator that user is close to their limit",
  },
  "common.networkConnectionFailed": {
    message: "Fallo en la conexión de red",
    description: "Error title when network connection fails",
  },
  "common.networkErrorDescription": {
    message:
      "No se puede conectar al servidor. Por favor verifica tu conexión a Internet e intenta nuevamente.",
    description: "Detailed description of network error",
  },
  "common.next": {
    message: "Siguiente",
    description: "Button label to proceed to next step",
  },
  "common.nextPage": {
    message: "Siguiente",
    description: "Text label for next page button",
  },
  "common.noDataFound": {
    message: "No se encontraron datos.",
    description: "Message when no data is available",
  },
  "common.notifications": {
    message: "Notificaciones",
    description:
      "Accessible name of the region every toast notification appears in; its keyboard shortcut (alt+T) is appended after it",
  },
  "common.noResultsFound": {
    message: "No se encontraron resultados.",
    description: "Message when search returns no results",
  },
  "common.otherColumn": {
    message: "Otro",
    description: "Table column header for other currencies/amounts",
  },
  "common.authorizationLinkInvalid": {
    message: "Enlace de inicio de sesión incompleto",
    description:
      "Title of the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.authorizationLinkInvalidDescription": {
    message:
      "A este enlace de autorización le falta información o ha caducado. Vuelve a empezar desde la aplicación o el servicio que te envió aquí.",
    description:
      "Explanation on the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.attachmentUnavailable": {
    message: "Archivo adjunto no disponible",
    description:
      "Title of the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.attachmentUnavailableDescription": {
    message:
      "Este archivo no está en el libro o no tienes acceso a él. Abre el libro para encontrar sus archivos adjuntos actuales.",
    description:
      "Explanation on the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.pageNotFound": {
    message: "Página no encontrada",
    description: "Title for 404 page",
  },
  "common.pageNotFoundDescription": {
    message:
      "La página que buscas no existe o ha sido movida a otra ubicación.",
    description: "Description for 404 page",
  },
  "common.paginationNav": {
    message: "paginación",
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
    message: "Guardar",
    description: "Button label to save changes",
  },
  "common.saving": {
    message: "Guardando...",
    description: "Saving state message",
  },
  "common.seeAlso": {
    message: "Páginas relacionadas",
    description: "Heading for related pages navigation section",
  },
  "common.selectAView": {
    message: "Seleccionar una vista",
    description: "Placeholder for responsive tab trigger",
  },
  "common.dashboardNavigation": {
    message: "Panel",
    description:
      "Accessible name for the dashboard sidebar navigation landmark",
  },
  "common.dateInputFormat": {
    message: "Introduce una fecha con el formato {pattern} o {iso}",
    description:
      "Tooltip on date inputs naming the accepted formats. {pattern} is the active language's date order and {iso} is the ISO fallback.",
  },
  "common.selectDate": {
    message: "Seleccionar fecha",
    description: "Screen reader label for date picker button",
  },
  "common.userMenu": {
    message: "Menú de usuario",
    description: "Accessible name for the user account menu trigger",
  },
  "common.settings": {
    message: "Configuración",
    description: "Navigation label for settings page",
  },
  "common.sidebar": {
    message: "Barra lateral",
    description: "Title for sidebar",
  },
  "common.sidebarDescription": {
    message: "Muestra la barra lateral móvil.",
    description: "Description of mobile sidebar for screen readers",
  },
  "common.skipToContent": {
    message: "Saltar al contenido principal",
    description:
      "Skip link that moves keyboard focus past the primary sidebar into the main content region",
  },
  "common.stars": {
    message: "Estrellas",
    description: "Navigation label for starred ledgers page",
  },
  "common.status": {
    message: "Estado",
    description: "Table column header for status",
  },
  "common.toggleAccountChildren": {
    message: "Mostrar u ocultar los hijos de {account}",
    description:
      "Accessible name for statement hierarchy expand/collapse buttons",
  },
  "common.toggleSidebar": {
    message: "Alternar barra lateral",
    description: "Tooltip for toggle sidebar button",
  },
  "common.tryAgain": {
    message: "Intentar de nuevo",
    description: "Button to retry failed action",
  },
  "common.unexpectedError": {
    message: "Ocurrió un error inesperado al cargar el libro mayor.",
    description: "Generic unexpected error message",
  },
  "common.unknown": {
    message: "Desconocido",
    description: "Placeholder for unknown or missing values",
  },
  "common.updating": {
    message: "actualizando...",
    description: "Updating state message",
  },
  "common.upgradeToPro": {
    message: "Actualizar a Pro",
    description:
      "Short CTA button shown in the sidebar directive-usage indicator once a ledger is approaching or over its free-tier directive limit",
  },
  "common.billedTwiceAppStore": {
    message:
      "Estás pagando dos veces: a través de Stripe y App Store. Cancela una en Facturación o en tu iPhone o iPad.",
    description:
      "Banner: an account billed by Stripe and the App Store at once",
  },
  "common.billedTwiceGooglePlay": {
    message:
      "Estás pagando dos veces: a través de Stripe y Google Play. Cancela una en Facturación o en Google Play.",
    description: "Banner: an account billed by Stripe and Google Play at once",
  },
  "common.billedTwiceByStores": {
    message:
      "Estás pagando dos veces: dos suscripciones de tienda se están renovando. Cancela una donde la compraste.",
    description: "Banner: an account with two store subscriptions renewing",
  },
  "common.googlePlayPaymentProblem": {
    message:
      "Google Play no pudo cobrarte este plan. Actualiza tu método de pago para conservarlo.",
    description: "Banner: Google Play could not collect a renewal",
  },
  "common.upgradeInIosApp": {
    message: "Actualiza en la app de iOS",
    description: "Where an App Store subscriber upgrades",
  },
  "common.upgradeInAndroidApp": {
    message: "Actualiza en la app de Android",
    description: "Where a Google Play subscriber upgrades",
  },
  "common.ownerCanRaiseLimit": {
    message: "Solo el propietario de este libro puede aumentar este límite.",
    description: "A collaborator at a limit only the ledger owner can raise",
  },
  "common.ledgerSize": {
    message: "Tamaño del libro",
    description:
      "Label in the sidebar usage card: the space the open ledger's files take, attached documents included",
  },
  "common.ledgerSizeUsage": {
    message: "{used} de {limit}",
    description:
      "The open ledger's size against the limit its owner's plan sets, in the sidebar usage card, e.g. '12.3 MB of 100 MB'. {used} and {limit} are sizes already written with their units",
  },
  "common.ledgerSizeLimitApproaching": {
    message: "Te estás acercando al límite de tamaño de este libro",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size is between 90% and 100% of the plan's size limit",
  },
  "common.ledgerSizeLimitReached": {
    message:
      "Este libro ha alcanzado su límite de tamaño. Eliminar archivos o asientos libera espacio.",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size has reached the plan's size limit",
  },
  "common.upgradeForSpace": {
    message: "Conseguir más espacio",
    description:
      "Short button in the sidebar usage card that opens Billing on the next plan, whose ledgers may be larger",
  },
  "common.ownerLedgerSizeLimit": {
    message:
      "Este libro está cerca del límite de tamaño de su propietario ({limit}). Eliminar archivos o asientos libera espacio; solo el propietario puede aumentar el límite.",
    description:
      "A collaborator, in the sidebar usage card, when the ledger is at 90% or more of the size limit its owner's plan sets. {limit} is a size such as '100 MB'",
  },
  "common.upgradeToUnlock": {
    message: "Actualizar para desbloquear",
    description: "Button text to upgrade subscription",
  },
  "common.userEmailFallback": {
    message: "usuario@ejemplo.com",
    description: "Fallback email when user email is not available",
  },
  "common.userFallback": {
    message: "Usuario",
    description: "Fallback username when user data is not available",
  },
  "common.download": {
    message: "Descargar",
    description: "Auto-generated from code usage",
  },
  "common.downloadFailed": {
    message: "No se pudo descargar el archivo. Inténtalo de nuevo.",
    description:
      "Error shown when the browser could not generate a file download",
  },
  "common.moreActions": {
    message: "Más acciones",
    description: "Label for dropdown menu with additional actions",
  },
  "common.learnMore": {
    message: "Más información",
    description: "Link text to learn more about a topic",
  },
  "common.pageDescription.account": {
    message:
      "Vista de detalles de cuenta para {ledgerName}. Analiza transacciones, saldos e historial de la cuenta.",
    description: "Description for account page",
  },
  "common.pageDescription.ask": {
    message:
      "Consulta saldos, revisa movimientos o adjunta recibos y extractos (PDF, CSV, imágenes) para actualizar {ledgerName}.",
    description: "Description for AI ask page",
  },
  "common.pageDescription.balanceSheet": {
    message:
      "Vista del balance general para {ledgerName}. Analiza activos, pasivos y patrimonio en cualquier momento.",
    description: "Description for balance sheet page",
  },
  "common.pageDescription.cashFlow": {
    message:
      "Ve el estado de flujo de efectivo de {ledgerName}. Sigue los movimientos de efectivo operativos, de inversión y de financiación a lo largo del tiempo.",
    description: "Description for cash flow page",
  },
  "common.pageDescription.commodities": {
    message:
      "Consulta los pares de precios registrados en {ledgerName} y el historial de tipos de cambio de cada uno.",
    description: "Description for commodities page",
  },
  "common.pageDescription.documents": {
    message:
      "Visualiza documentos adjuntos a transacciones en {ledgerName}. Revisa recibos, facturas y documentación de respaldo.",
    description: "Description for documents page",
  },
  "common.pageDescription.errors": {
    message:
      "Vista de errores de análisis y validación en {ledgerName}. Soluciona problemas para garantizar informes financieros precisos.",
    description: "Description for errors page",
  },
  "common.pageDescription.events": {
    message:
      "Visualiza las directivas de evento registradas en {ledgerName}. Cada entrada tiene una fecha, un tipo y una descripción: por ejemplo, un cambio de ubicación o de empleador.",
    description: "Description for events page",
  },
  "common.pageDescription.holdings": {
    message:
      "Analiza tus participaciones actuales y cartera en {ledgerName}. Visualiza asignación de activos, valores de mercado y ganancias no realizadas.",
    description: "Description for holdings page",
  },
  "common.pageDescription.import": {
    message:
      "Agrega transacciones a {ledgerName} desde extractos bancarios o recibos. Compatible con CSV, PDF, OFX e imágenes de hasta 10 MB.",
    description: "Description for import page",
  },
  "common.pageDescription.incomeStatement": {
    message:
      "Vista de ingresos y gastos para {ledgerName}. Realiza un seguimiento de ingresos, gastos y rentabilidad a lo largo del tiempo.",
    description: "Description for income statement page",
  },
  "common.pageDescription.overview": {
    message:
      "Panel financiero para {ledgerName}. Revisa saldos de cuentas, tendencias de patrimonio neto y resúmenes de ingresos/gastos.",
    description: "Description for overview page",
  },
  "common.pageDescription.query": {
    message:
      "Ejecuta consultas BQL (Beancount Query Language) contra {ledgerName}. Filtra y analiza tus datos financieros con sintaxis similar a SQL.",
    description: "Description for query page",
  },
  "common.pageDescription.settings": {
    message:
      "Configura ajustes para {ledgerName}. Gestiona el nombre, la descripción, la visibilidad y los colaboradores del libro mayor.",
    description: "Description for settings page",
  },
  "common.pageDescription.statistics": {
    message:
      "Vista de estadísticas del libro mayor para {ledgerName}. Analiza recuentos de transacciones, uso de cuentas y métricas de calidad de datos.",
    description: "Description for statistics page",
  },
  "common.pageDescription.trialBalance": {
    message:
      "Vista del balance de comprobación para {ledgerName}. Verifica débitos y créditos en todas las cuentas.",
    description: "Description for trial balance page",
  },
  "common.postings": {
    message: "Asientos",
    description: "Auto-generated from code usage",
  },
  "common.relatedLinks.balanceSheet": {
    message: "Balance general",
    description: "Link label for balance sheet page",
  },
  "common.relatedLinks.cashFlow": {
    message: "Flujo de caja",
    description: "Link label for cash flow page",
  },
  "common.relatedLinks.commodities": {
    message: "Productos",
    description: "Link label for commodities page",
  },
  "common.relatedLinks.documents": {
    message: "Documentos",
    description: "Link label for documents page",
  },
  "common.relatedLinks.errors": {
    message: "Errores",
    description: "Link label for errors page",
  },
  "common.relatedLinks.events": {
    message: "Eventos",
    description: "Link label for events page",
  },
  "common.relatedLinks.files": {
    message: "Archivos",
    description: "Link label for files page",
  },
  "common.relatedLinks.holdings": {
    message: "Tenencias",
    description: "Link label for holdings page",
  },
  "common.relatedLinks.import": {
    message: "Importar",
    description: "Link label for import page",
  },
  "common.relatedLinks.incomeStatement": {
    message: "Estado de resultados",
    description: "Link label for income statement page",
  },
  "common.relatedLinks.journal": {
    message: "Diario",
    description: "Link label for journal page",
  },
  "common.relatedLinks.overview": {
    message: "Vista general",
    description: "Link label for overview page",
  },
  "common.relatedLinks.query": {
    message: "Consulta",
    description: "Link label for query page",
  },
  "common.relatedLinks.statistics": {
    message: "Estadísticas",
    description: "Link label for statistics page",
  },
  "common.relatedLinks.trialBalance": {
    message: "Balance de comprobación",
    description: "Link label for trial balance page",
  },
  "common.relatedLinks.versionHistory": {
    message: "Historial de versiones",
    description: "Link label for version history page",
  },
  "common.results": {
    message: "Resultados",
    description: "Auto-generated from code usage",
  },
  "common.success": {
    message: "Éxito",
    description: "Auto-generated from code usage",
  },
  "common.assets": {
    message: "Activos",
    description: "Assets category in accounting",
  },
  "component.conversionSelect.atCost": {
    message: "Al costo",
    description: "Conversion option for cost-based display",
  },
  "component.conversionSelect.atMarketValue": {
    message: "A valor de mercado",
    description: "Conversion option for market value display",
  },
  "common.reports": {
    message: "Informes",
    description: "Navigation group label for financial reports",
  },
  "common.advanced": {
    message: "Avanzado",
    description: "Navigation group label for advanced ledger tools",
  },
  "common.helpAndSupport": {
    message: "Ayuda y soporte",
    description: "Accessible label for the help and support menu",
  },
  "common.helpCenter": {
    message: "Centro de ayuda",
    description: "Menu item linking to product documentation",
  },
  "common.helpCenterDescription": {
    message: "Consulta guías y documentación",
    description: "Description for the help center menu item",
  },
  "common.communitySupport": {
    message: "Soporte de la comunidad",
    description: "Menu item linking to the community support channel",
  },
  "common.communitySupportDescription": {
    message: "Pregunta a la comunidad en Telegram",
    description: "Description for the community support menu item",
  },
  "common.requestFeature": {
    message: "Sugerir una función",
    description: "Menu item linking to the feature request page on GitHub",
  },
  "common.requestFeatureDescription": {
    message: "Comparte ideas o reporta errores en GitHub",
    description: "Description for the request a feature menu item",
  },
  "common.balanceSheet": {
    message: "Balance general",
    description: "Navigation label for balance sheet financial report",
  },
  "component.searchControls.filters": {
    message: "Filtros",
    description: "Button that opens reporting filters on narrow layouts",
  },
  "component.searchControls.done": {
    message: "Listo",
    description:
      "Button at the foot of the phone filter sheet: filters apply as they are chosen, so this returns to the results",
  },
  "component.searchControls.filtersTitle": {
    message: "Filtros",
    description: "Title of the narrow reporting filters sheet",
  },
  "component.searchControls.filtersDescription": {
    message: "Cambia el período, la cuenta o el payee/etiqueta de esta página.",
    description: "Description under the narrow filters sheet title",
  },
  "component.searchControls.clearAll": {
    message: "Limpiar todo",
    description: "Button text to clear all filters",
  },
  "component.conversionSelect.convertedTo": {
    message: "Convertido a",
    description: "Prefix for currency conversion option",
  },
  "component.intervalSelect.daily": {
    message: "Diario",
    description: "Daily interval option",
  },
  "common.equity": {
    message: "Patrimonio",
    description: "Equity category in accounting",
  },
  "component.errorState.title": {
    message: "Error al cargar datos",
    description: "Error message when data fails to load",
  },
  "common.expenses": {
    message: "Gastos",
    description: "Expenses category in accounting",
  },
  "component.searchControls.failedToLoad": {
    message: "Error al cargar las opciones de filtro",
    description: "Error message when filter options fail to load",
  },
  "component.searchControls.filterByTagPayee": {
    message: "Filtrar por etiqueta, beneficiario, ...",
    description: "Placeholder for filter input with tags and payees",
  },
  "component.markFilterLink.filterJournal": {
    message: "Filtrar el diario por {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link badge that opens the Journal filtered by it; {mark} is the tag or link, prefix included",
  },
  "component.markFilterLink.addToFilter": {
    message: "Filtrar por {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link on a Journal row that adds it to the filter of the list it is in; {mark} is the tag or link, prefix included",
  },
  "common.income": {
    message: "Ingresos",
    description: "Income category in accounting",
  },
  "common.cashFlow": {
    message: "Flujo de caja",
    description: "Navigation label for cash flow financial report",
  },
  "common.incomeStatement": {
    message: "Estado de resultados",
    description: "Navigation label for income statement financial report",
  },
  "common.liabilities": {
    message: "Pasivos",
    description: "Liabilities category in accounting",
  },
  "common.netProfit": {
    message: "Beneficio neto",
    description: "Label for net profit section",
  },
  "common.netWorth": {
    message: "Patrimonio neto",
    description: "Label for net worth section",
  },
  "component.accountCombobox.noAccountsFound": {
    message: "No se encontraron cuentas",
    description: "Message when no accounts match search",
  },
  "component.suggestions.unavailable": {
    message:
      "No se pudieron cargar las sugerencias. Aun así puedes escribir un valor.",
    description:
      "Notice under a form field when its suggestions failed to load; the field still accepts typed text",
  },
  "component.sourceFileCombobox.placeholder": {
    message: "Buscar archivos...",
    description: "Placeholder for ledger file search",
  },
  "component.sourceFileCombobox.noFilesFound": {
    message: "No se encontraron archivos",
    description: "Message when no ledger files match search",
  },
  "component.emptyState.title": {
    message: "No hay datos disponibles",
    description: "Title when no data is available",
  },
  "component.emptyState.noDataForFilters": {
    message: "No hay datos para los filtros seleccionados",
    description: "Auto-generated from code usage",
  },
  "component.combobox.noMatchesFound": {
    message: "No se encontraron coincidencias",
    description: "Message when search returns no results in combobox",
  },
  "component.ledgerActivity.committed": {
    message: "Cambio en {ledger}",
    description:
      "Activity line for a commit to a ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "component.ledgerActivity.created": {
    message: "Libro creado: {ledger}",
    description:
      "Activity line for a newly created ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "common.overview": {
    message: "Vista general",
    description: "Navigation label for overview/dashboard page",
  },
  "component.errorState.retry": {
    message: "Por favor intenta nuevamente más tarde",
    description: "Generic retry message",
  },
  "component.intervalSelect.quarterly": {
    message: "Trimestral",
    description: "Quarterly interval option",
  },
  "component.accountCombobox.placeholder": {
    message: "Buscar cuentas...",
    description: "Placeholder for account search",
  },
  "component.accountCombobox.accountList": {
    message: "Cuentas",
    description:
      "Accessible name of the list of accounts under the account search field",
  },
  "component.conversionSelect.placeholder": {
    message: "Seleccionar conversión",
    description: "Placeholder for conversion select dropdown",
  },
  "component.intervalSelect.placeholder": {
    message: "Seleccionar período de tiempo",
    description: "Placeholder for interval select dropdown",
  },
  "component.searchControls.time": {
    message: "Tiempo",
    description: "Placeholder for time filter",
  },
  "common.trialBalance": {
    message: "Balance de comprobación",
    description: "Navigation label for trial balance report",
  },
  "component.combobox.placeholder": {
    message: "Escribe para buscar...",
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
    message: "Por año fiscal",
    description:
      "Fiscal year interval option, shown when the ledger's fiscal year is not the calendar year",
  },
  "component.intervalSelect.fiscalQuarter": {
    message: "Por trimestre fiscal",
    description:
      "Fiscal quarter interval option, shown when the ledger's fiscal year starts on the first of a month",
  },
  "component.searchControls.account": {
    message: "Cuenta",
    description: "Placeholder for account filter",
  },
  "common.error": {
    message: "Error",
    description: "Generic error label",
  },
  "common.draftSessionSignedOut": {
    message:
      "Se ha cerrado tu sesión. Vuelve a iniciar sesión en una pestaña nueva y regresa aquí para guardar lo que has escrito.",
    description:
      "Notice next to an unsaved draft kept open when the user is signed out",
  },
  "common.signInRequired": {
    message: "Es necesario iniciar sesión",
    description:
      "Badge of a ledger's error page when the user must sign in to see it",
  },
  "common.errors.unauthenticated": {
    message: "Inicia sesión para continuar.",
    description: "Error shown when the user must sign in (UNAUTHENTICATED)",
  },
  "common.errors.forbidden": {
    message: "No tienes permiso para realizar esta acción.",
    description: "Error shown when the user lacks permission (FORBIDDEN)",
  },
  "common.errors.notFound": {
    message: "No se encontró el recurso solicitado.",
    description: "Error shown when a resource does not exist (NOT_FOUND)",
  },
  "common.errors.badUserInput": {
    message:
      "Parte de la información proporcionada no es válida. Revísala e inténtalo de nuevo.",
    description: "Error shown for invalid client input (BAD_USER_INPUT)",
  },
  "common.errors.fileContentTooLarge": {
    message:
      "El archivo debe ocupar como máximo 1 MiB. Divídelo en archivos más pequeños y vuelve a intentarlo.",
    description:
      "Shown after a whole-file write is refused for its size. MiB is mebibyte.",
  },
  "common.discardDraftTitle": {
    message: "¿Descartar lo que escribiste?",
    description:
      "Title of the confirmation before a dialog with unsaved input closes",
  },
  "common.discardDraftDescription": {
    message: "Lo que escribiste no se ha guardado.",
    description:
      "Body of the confirmation before a dialog with unsaved input closes",
  },
  "common.keepEditing": {
    message: "Seguir editando",
    description: "Button that keeps the dialog and its unsaved input open",
  },
  "common.discardDraft": {
    message: "Descartar",
    description: "Button that closes the dialog and discards its unsaved input",
  },
  "common.leaveReadingTitle": {
    message: "¿Salir mientras la IA trabaja?",
    description:
      "Title of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingDescription": {
    message:
      "Si sales ahora, el resultado se perderá, y un nuevo intento usará tokens de IA otra vez.",
    description:
      "Body of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingStay": {
    message: "Permanecer",
    description: "Button that stays on the page until AI is done",
  },
  "common.leaveReadingLeave": {
    message: "Salir de la página",
    description: "Button that leaves the page and gives up AI's result",
  },
  "common.amountRecordedAs": {
    message: "Se registrará como {value}",
    description:
      "Shown under an amount field when the booked ledger decimal differs from what was typed, such as 4,50 recorded as 4.50; {value} is that decimal",
  },
  "common.amountAmbiguous": {
    message: "¿Qué monto quieres decir con «{text}»?",
    description:
      "Question under an amount field when a lone separator before three digits could be a thousands group or a decimal, as in 4.500 in German; buttons with both readings follow it. {text} is what was typed",
  },
  "common.currencyFormat": {
    message: "Escribe la moneda en mayúsculas, como USD.",
    description:
      "Form validation for a currency that is not in Beancount's commodity syntax, such as a lowercase usd",
  },
  "common.amountTooLong": {
    message: "Los importes pueden tener como máximo 28 dígitos.",
    description: "Form validation for an amount past the ledger's 28 digits",
  },
  "common.errors.invalidCurrency": {
    message:
      "«{value}» no es una moneda válida. Escribe las monedas en mayúsculas, como USD.",
    description:
      "The ledger refused a write because a currency is not valid; {value} is the currency as typed",
  },
  "common.errors.invalidAmount": {
    message:
      "«{value}» no es un importe válido. Escríbelo como un número de 28 dígitos como máximo.",
    description:
      "The ledger refused a write because an amount is not a number it can read; {value} is the amount as sent",
  },
  "common.errors.amountTooLong": {
    message:
      "«{value}» tiene más de 28 dígitos. Los importes pueden tener como máximo 28 dígitos.",
    description:
      "The ledger refused a write because an amount has more than 28 digits; {value} is the amount as sent",
  },
  "common.errors.invalidAccount": {
    message: "«{value}» no es un nombre de cuenta válido.",
    description:
      "The ledger refused a write because an account name is not valid; {value} is the name as typed",
  },
  "common.errors.invalidTag": {
    message: "«{value}» no es una etiqueta válida.",
    description:
      "The ledger refused a write because a tag is not valid; {value} is the tag as typed",
  },
  "common.errors.invalidLink": {
    message: "«{value}» no es un enlace válido.",
    description:
      "The ledger refused a write because a link is not valid; {value} is the link as typed",
  },
  "common.errors.invalidFlag": {
    message: "«{value}» no es una marca válida.",
    description:
      "The ledger refused a write because a flag is not valid; {value} is the flag as typed",
  },
  "common.errors.invalidTimeFilter": {
    message:
      "El filtro de tiempo no es una fecha o un periodo que este libro entienda. Prueba 2026, 2026-08, 2026-Q3, month o un rango como 2026-01 - 2026-06.",
    description:
      "Error when the header Time filter cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.reversedTimeFilter": {
    message:
      "El intervalo de tiempo termina antes de empezar. Escribe primero la fecha más antigua, por ejemplo 2026-01 - 2026-06.",
    description:
      "Error when the header Time range ends before it begins. The example is literal filter syntax",
  },
  "common.errors.invalidFilterExpression": {
    message:
      'No se puede leer la expresión del filtro. Revisa las comillas y la sintaxis, por ejemplo payee:"Coffee" o #trip.',
    description:
      "Error when the header payee/tag filter expression cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.filterPatternTooLong": {
    message:
      "Un patrón del campo «Filtro» es demasiado largo. Usa un máximo de 256 caracteres.",
    description:
      "Error when a regular expression in the header Filter field exceeds 256 characters",
  },
  "common.errors.filterPatternTooComplex": {
    message:
      "Un patrón del campo «Filtro» es demasiado complejo. Una parte repetida puede coincidir con el mismo texto de varias maneras. Quita una repetición innecesaria, como «.*».",
    description:
      "Error when a regular expression in the header Filter field contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.filterTooDeep": {
    message:
      "La expresión del campo «Filtro» supera los 100 niveles de anidamiento. Quita los paréntesis innecesarios o los signos menos repetidos.",
    description:
      "Error when the expression in the header Filter field exceeds 100 nested levels",
  },
  "common.errors.tooManyIntervals": {
    message:
      "Este informe se dividiría en más intervalos de los que puede mostrar un solo informe (como máximo diez años de días). Elige un intervalo más largo o acota el filtro de tiempo.",
    description:
      "Error when the ledger refuses a report because its interval splits the period into more intervals than one report holds (3,660, ten years of days); the reader can pick a longer interval or narrow the header Time filter",
  },
  "common.errors.unsupportedConversion": {
    message:
      "Este informe no se puede convertir a la moneda elegida. Elige otra conversión.",
    description:
      "Error when the server refuses a report's conversion (the Converted to <currency> choice in the report's conversion selector); the selector is shown below the message so the reader can pick another conversion, such as At Cost",
  },
  "common.errors.invalidAccountFilter": {
    message:
      "El filtro de cuenta no es un nombre de cuenta ni un patrón que este libro pueda leer. Prueba Expenses:Food o un patrón como Assets:Bank:(Checking|Savings) o .*Food.*.",
    description:
      "Error when the header Account filter is neither an account name nor a pattern the ledger can compile; examples are literal account syntax",
  },
  "common.errors.accountFilterTooLong": {
    message:
      "El filtro de cuenta es demasiado largo. Usa un máximo de 256 caracteres.",
    description: "Error when the header Account filter exceeds 256 characters",
  },
  "common.errors.accountFilterTooComplex": {
    message:
      "El patrón del filtro de cuenta es demasiado complejo. Una parte repetida puede coincidir con el mismo texto de varias maneras. Quita una repetición innecesaria, como «.*».",
    description:
      "Error when the header Account filter contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.validationFailed": {
    message: "La validación falló. Revisa los datos e inténtalo de nuevo.",
    description: "Error shown when input validation fails (VALIDATION_FAILED)",
  },
  "common.errors.billedByAppStore": {
    message:
      "Este plan se factura a través de App Store. Adminístralo en tu iPhone o iPad: Ajustes → tu nombre → Suscripciones.",
    description:
      "A Stripe action refused because the App Store bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.billedByGooglePlay": {
    message:
      "Este plan se factura a través de Google Play. Adminístralo en la página de suscripciones de Google Play.",
    description:
      "A Stripe action refused because Google Play bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.ownerLimitReached": {
    message:
      "Este libro ha alcanzado el límite del plan de su propietario. El propietario puede aumentarlo.",
    description:
      "A limit set by the ledger owner's plan (RESOURCE_LIMIT_REACHED, LEDGER_OWNER)",
  },
  "common.errors.limitReached": {
    message: "Has alcanzado un límite que no cambia al actualizar el plan.",
    description: "A limit no plan sets (RESOURCE_LIMIT_REACHED with no owner)",
  },
  "common.errors.ledgerSizeLimitReached": {
    message:
      "Este cambio haría que el libro superara su límite de tamaño. Eliminar archivos o asientos libera espacio, y solo el plan del propietario del libro puede aumentar el límite.",
    description:
      "A write refused because the ledger would grow past the size limit its owner's plan sets (RESOURCE_LIMIT_REACHED, resource ledgerSizeKb), where the sizes are not known",
  },
  "common.errors.ledgerSizeOwnerUpgrade": {
    message:
      "Este cambio llevaría el libro a {size}, por encima de su límite de tamaño de {limit}. Elimina archivos o asientos para liberar espacio, o mejora tu plan para aumentar el límite.",
    description:
      "The ledger's owner, where billing is shown: a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units, such as '100.4 MB' and '100 MB'",
  },
  "common.errors.ledgerSizeOwner": {
    message:
      "Este cambio llevaría el libro a {size}, por encima de su límite de tamaño de {limit}. Elimina archivos o asientos para liberar espacio.",
    description:
      "The ledger's owner, where billing is hidden (inside the mobile app): a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.ledgerSizeOwnerPlan": {
    message:
      "Este cambio llevaría el libro a {size}, por encima de su límite de tamaño de {limit}. Eliminar archivos o asientos libera espacio; solo el propietario del libro puede aumentar el límite.",
    description:
      "A collaborator (or a reader not known to be the owner): a write refused because the ledger would grow past the size limit its owner's plan sets; no purchase is offered. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.entryMaybeSaved": {
    message:
      "Este asiento aún se estaba guardando, así que puede que ya esté en tu libro. Revisa el diario antes de volver a guardarlo.",
    description:
      "Shown when an entry save was still in progress after every retry (w3-routine/m61)",
  },
  "common.errors.ledgerCreateUnconfirmed": {
    message:
      "El servidor no confirmó el nuevo libro mayor. Vuelve a elegir «Crear libro mayor»; no se creará dos veces.",
    description:
      "Shown when no answer came back to a new ledger, which may exist: creating it again opens it. Names the button of page.dashboard.createLedger",
  },
  "common.errors.conflict": {
    message:
      "Este cambio entra en conflicto con el estado actual. Actualiza la página e inténtalo de nuevo.",
    description:
      "Error shown when a change conflicts with current state (CONFLICT)",
  },
  "common.errors.rateLimited": {
    message: "Demasiadas solicitudes. Espera un momento e inténtalo de nuevo.",
    description: "Error shown when the user is rate limited (RATE_LIMITED)",
  },
  "common.errors.internal": {
    message: "Algo salió mal por nuestra parte. Inténtalo de nuevo más tarde.",
    description:
      "Error shown for unexpected server errors (INTERNAL_SERVER_ERROR)",
  },
  "common.errors.serviceUnavailable": {
    message:
      "El servicio no está disponible temporalmente. Inténtalo de nuevo en breve.",
    description:
      "Error shown when a backing service is down (SERVICE_UNAVAILABLE)",
  },
  "common.errors.aiTokensUsed": {
    message: "Este intento usó parte de los tokens de IA de este mes.",
    description:
      "Follows the message of a failed AI request, such as a parse or a category suggestion, that the AI had answered, so it counts in the month's AI tokens",
  },
  "common.errors.resourceLimitReached": {
    message:
      "Has alcanzado el límite de tu plan. Mejora tu plan para continuar.",
    description:
      "Error shown when a plan resource limit is hit (RESOURCE_LIMIT_REACHED)",
  },
  "common.errors.operationNotAllowed": {
    message: "Esta acción no está permitida.",
    description:
      "Error shown when business rules forbid the action (OPERATION_NOT_ALLOWED)",
  },
  "common.errors.premiumRequired": {
    message: "Esta función requiere una suscripción Premium.",
    description:
      "Error shown when a feature needs a premium plan (PREMIUM_REQUIRED)",
  },
  "common.errors.unbalanced": {
    message: "Los asientos no cuadran. Ajusta un monto e inténtalo de nuevo.",
    description:
      "Error shown when the ledger refuses a transaction whose postings do not balance (UNBALANCED)",
  },
  "common.errors.notConfigured": {
    message: "Esta función no está configurada en este servidor.",
    description:
      "Lead-in shown before the server's own message and operator hint when the deployment has not configured a feature, such as the AI model or file storage (CONFIGURATION_ERROR)",
  },
  "common.writeLeftErrors": {
    message: "Se guardó, pero ahora el libro informa de un error: {error}",
    description:
      "Warning after a write that succeeded but left the ledger with a new validation error; {error} is the first new error",
  },
  "common.viewErrors": {
    message: "Ver errores",
    description: "Action that opens the ledger's Errors page",
  },
  "common.errors.wouldBreakLedger": {
    message: "Esto añadiría un error a tu libro: {detail}",
    description:
      "Error shown when the ledger refuses entries that would add bean-check errors; {detail} is the ledger’s own error text, e.g. Duplicate open directive for Assets:Cash (main.bean:74)",
  },
  "common.errors.network": {
    message:
      "Problema de conexión. Comprueba tu conexión a internet e inténtalo de nuevo.",
    description:
      "Error shown when the network request itself fails (offline, DNS)",
  },
  "common.errors.generic": {
    message: "Algo salió mal. Inténtalo de nuevo.",
    description: "Generic fallback error message for unrecognized errors",
  },
  "common.errorBoundary.title": {
    message: "Algo salió mal",
    description: "Title of the error boundary fallback panel",
  },
  "common.errorBoundary.description": {
    message:
      "No se pudo mostrar esta sección. El resto de la página debería seguir funcionando.",
    description: "Body of the error boundary fallback panel",
  },
  "common.errorBoundary.updateTitle": {
    message: "Hay una nueva versión disponible",
    description:
      "Title of the error boundary fallback when the page predates a deploy",
  },
  "common.errorBoundary.updateDescription": {
    message:
      "Esta página se actualizó mientras la tenías abierta. Recárgala para continuar.",
    description:
      "Body of the error boundary fallback when the page predates a deploy",
  },
  "common.reloadPage": {
    message: "Recargar página",
    description: "Button that reloads the whole page",
  },
  "common.copyCode": {
    message: "Copiar código",
    description: "Aria label for the copy button on code blocks",
  },
  "common.copiedToClipboard": {
    message: "Copiado al portapapeles",
    description: "Toast after content was copied to the clipboard",
  },
  "common.copyFailed": {
    message: "No se pudo copiar",
    description: "Toast when copying to the clipboard failed",
  },
  "common.outOfDateRefresh": {
    message: "Desactualizado: haz clic para actualizar",
    description: "Tooltip for refreshing a stale ledger",
  },
  "common.ledgerRefreshing": {
    message: "Actualizando el libro contable…",
    description:
      "Notification after the reader starts refreshing a stale ledger",
  },
  "common.printoutOutOfDate": {
    message:
      "Esta impresión puede estar desactualizada: no se pudo actualizar el libro contable.",
    description:
      "Line at the top of a printed ledger page or statement whose last refresh failed",
  },
  "common.view": {
    message: "Ver",
    description: "Accessible label for a view selector",
  },
  "common.today": {
    message: "hoy",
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
    message: "Opción",
    description: "Table heading for an option name",
  },
  "common.value": {
    message: "Valor",
    description: "Table heading for an option value",
  },
  "common.otherBalancesLabel": {
    message: "Todos los importes de {account}",
    description:
      "Accessible name for the control that reveals every non-primary commodity amount in a statement row. {account} is the account or summary row name.",
  },
  "common.showLess": {
    message: "Mostrar menos",
    description:
      "Label that collapses a revealed list back to its compact form",
  },
  "common.moreCount": {
    message: "+{count} más",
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
    message: 'Presiona Entrar para usar "{value}"',
    description: "Hint for accepting a custom combobox value",
  },
  "common.whatsNew": {
    message: "Novedades",
    description:
      "Section heading and header control label for product releases",
  },
  "common.whatsNewUnread_one": {
    message: "{count} novedad desde tu última visita",
    description:
      "Count of releases published since the user's last visit (singular, contains {count})",
  },
  "common.whatsNewUnread_many": {
    message: "{count} novedades desde tu última visita",
    description: "Unread release count (many plural form)",
  },
  "common.whatsNewUnread_other": {
    message: "{count} novedades desde tu última visita",
    description:
      "Count of releases published since the user's last visit (plural, contains {count})",
  },
  "common.whatsNewMarkRead": {
    message: "Marcar todo como leído",
    description: "Button that clears every unread release flag",
  },
  "common.whatsNewChangelog": {
    message: "Registro de cambios",
    description: "Link from the What's new block to the full changelog page",
  },
  "common.whatsNewUnreadFlag": {
    message: "No leído",
    description:
      "Screen-reader label for the ! flag on a release the user has not seen",
  },
  "common.whatsNewReadFlag": {
    message: "Leído",
    description:
      "Screen-reader label for the * flag on a release the user has seen",
  },
  "common.whatsNewExpand": {
    message: "Mostrar versiones recientes",
    description:
      "Aria label of the chevron that expands the collapsed What's new line",
  },
  "common.whatsNewCollapse": {
    message: "Ocultar versiones recientes",
    description:
      "Aria label of the chevron that collapses the expanded What's new block",
  },
  "common.whatsNewUnread": {
    message: "{count} novedades desde tu última visita",
    description:
      "Base key for plural selection; i18next picks the _one or _other variant",
  },
  "common.whatsNewUpToDate": {
    message: "Estás al día",
    description:
      "Description under the What's new heading when every release has been read",
  },
  "common.failedRenewal": {
    message:
      "No pudimos cobrar {plan} en {card}. Actualízala antes del {date} para conservar {plan}.",
    description:
      "Banner while a renewal payment is past due: the card, the plan and the next retry date",
  },
  "common.failedRenewalUpdate": {
    message: "Actualizar método de pago",
    description: "Button that opens the billing portal to fix a failed renewal",
  },
  "common.failedRenewalYourCard": {
    message: "tu tarjeta",
    description: "Stands in for the card name when it is unknown",
  },
  "common.failedRenewalDismiss": {
    message: "Ocultar por ahora",
    description:
      "Accessible name of the button that hides the failed-renewal banner for this session",
  },
  "common.collapseSidebar": {
    message: "Contraer la barra lateral",
    description:
      "Control at the bottom of the ledger sidebar that collapses it to its icon rail",
  },
  "common.expandSidebar": {
    message: "Expandir la barra lateral",
    description:
      "Control at the bottom of the ledger sidebar's icon rail that expands it to show its labels",
  },
  "common.openAccount.currencies": {
    message: "Monedas",
    description:
      "Label of the optional Open Account field naming the only commodities a new account may hold",
  },
  "common.openAccount.currenciesHint": {
    message:
      "Opcional. Las únicas monedas que puede tener la cuenta, como USD o EUR, separadas por comas. Déjalo vacío para permitir cualquiera.",
    description:
      "Help under the Open Account currencies field; left empty, the account is opened without a currency constraint",
  },
  "common.openAccount.booking": {
    message: "Método de contabilización",
    description:
      "Label of the optional Open Account select choosing how sales reduce the account's lots (Beancount's booking method)",
  },
  "common.openAccount.bookingDefault": {
    message: "Predeterminado del libro",
    description:
      "Booking method choice that writes no method, so the ledger's own default applies",
  },
  "common.openAccount.bookingHint": {
    message: "Opcional. Cómo elige una venta qué lotes reduce.",
    description: "Help under the Open Account booking method select",
  },
  // Sidebar labels for pages whose own catalog loads with the page (w1/m51).
  "plaid.sidebar.label": {
    message: "Sincronización bancaria",
    description:
      "Main ledger sidebar nav label for the bank/Plaid page — a stable noun that covers both the not-yet-connected (connect a bank) and already-connected (review bank transactions) states, unlike an action phrase such as 'Connect Bank'",
  },
  "page.bql.query": {
    message: "Consulta",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.budget.budget": {
    message: "Presupuesto",
    description: "Page title and label for the budget feature",
  },
  // Shared ledger-page and billing copy; the rest of userSettings loads with
  // the settings pages (w1/m51).
  "userSettings.invite": {
    message: "Invitar",
    description: "Invite action button",
  },
  "userSettings.dangerZone": {
    message: "Zona de peligro",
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
    message: "Oscuro",
    description: "Dark theme option",
  },
  "userSettings.currentLanguage": {
    message: "Idioma",
    description: "Label showing current language selection",
  },
  "userSettings.monthly": {
    message: "Mensual",
    description: "Monthly frequency option",
  },
  "userSettings.weekly": {
    message: "Semanal",
    description: "Weekly frequency option",
  },
  "userSettings.manageOnGooglePlay": {
    message: "Gestionar en Google Play",
    description: "Link to Google Play's subscriptions page",
  },
  "userSettings.billing": {
    message: "Facturación",
    description: "Section header for billing management",
  },
  "userSettings.freePlan": {
    message: "Plan gratuito",
    description: "Display name for the free tier",
  },
  "userSettings.enterprisePlan": {
    message: "Empresa",
    description: "Display name for the enterprise tier",
  },
  "userSettings.featureAutomationIntegrations": {
    message: "Automatización e integraciones avanzadas",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureMultiEntity": {
    message: "Consolidación de varias entidades",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureOidcSso": {
    message: "Inicio de sesión único (SSO) con OIDC",
    description:
      "Plan feature from the pricing table; OIDC and SSO stay as written",
  },
  "userSettings.featureAutomaticBackups": {
    message: "Copias de seguridad automáticas",
    description: "Plan feature from the pricing table",
  },
  "userSettings.deferredStartAppStore": {
    message:
      "Tu plan de App Store termina el {date}. Este plan empieza entonces.",
    description: "A Stripe plan that starts when an App Store plan ends",
  },
  "userSettings.overlapGooglePlay": {
    message:
      "Tu plan de Google Play sigue hasta el {date} y este plan se cobra hoy.",
    description:
      "A Stripe plan charged today beside a running Google Play plan",
  },
  "userSettings.deferredStartGooglePlay": {
    message:
      "Tu plan de Google Play termina el {date}. Este plan empieza entonces.",
    description: "A Stripe plan that starts when a Google Play plan ends",
  },
  "userSettings.billedByAppStore": {
    message: "Facturado a través de App Store",
    description: "Billing source on the plan card: the App Store",
  },
  "userSettings.overlapAppStore": {
    message:
      "Tu plan de App Store sigue hasta el {date} y este plan se cobra hoy.",
    description: "A Stripe plan charged today beside a running App Store plan",
  },
  "userSettings.billedByGooglePlay": {
    message: "Facturado a través de Google Play",
    description: "Billing source on the plan card: Google Play",
  },
  // Sidebar, Overview and plan copy; the rest of aiAgent loads with Ask AI
  // (w31-routine/760).
  "aiAgent.title": {
    message: "Pregunta a Beancount.io",
    description: "Title for AI chat feature",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "Pregúntame cualquier cosa sobre este libro mayor...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "Preguntar",
    description: "Button text to submit quick question",
  },
  "aiAgent.upgradeTitle": {
    message: "Te quedan pocos tokens de IA",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message:
      "Tokens usados este mes ({used} de {max}). Cambia a un plan superior para obtener más.",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "Actualizar",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "Premium",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "Crecimiento",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "Organización",
    description: "Organization tier name",
  },
  "aiAgent.perMonth": {
    message: "/mes",
    description: "Per month pricing suffix",
  },
  "aiAgent.tokensPerMonth": {
    message: "{count} tokens / mes",
    description: "Number of AI tokens included in a tier",
  },
  "aiAgent.popular": {
    message: "Popular",
    description: "Badge label for the most popular tier",
  },
  // Named outside their own pages, which load the rest of their keys
  // (w31-routine/761).
  "journal.addNewJournalEntry": {
    message: "Agregar nueva entrada al diario",
    description: "Aria label for add new journal entry button",
  },
  "journal.balance": {
    message: "Saldo",
    description: "Balance entry type",
  },
  "journal.close": {
    message: "Cerrar",
    description: "Close account entry type filter",
  },
  "journal.custom": {
    message: "Personalizado",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "Materia prima",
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
    message: "Fecha",
    description: "Label for date field",
  },
  "journal.document": {
    message: "Documento",
    description: "Document entry type filter",
  },
  "journal.entryNotFound": {
    message: "No se encontró la entrada en {ledgerName}",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "Es posible que la entrada se haya editado o eliminado. Al editar una entrada, cambia su enlace.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.journal": {
    message: "Diario",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.newEntry": {
    message: "Nueva entrada",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "No se encontraron monedas",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "No se encontraron entradas de diario para los filtros actuales.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noNarrationsFound": {
    message: "No se encontraron narraciones",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "No se encontraron beneficiarios",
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
    message: "Rellenar",
    description: "Pad entry type filter",
  },
  "journal.price": {
    message: "Precio",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "Seleccionar cuenta...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "Seleccionar moneda...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "Seleccionar narración...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "Seleccionar beneficiario...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.transaction": {
    message: "Transacción",
    description: "Singular form of transaction",
  },
  "journal.accountNotOpen": {
    message: "{account} no está abierta en este libro.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "Abrir también {account} el {date}",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} se cerró el {date}, antes de este asiento.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} se abre el {date}, después de este asiento.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "{account} está abierta solo para {currencies}, así que el libro rechazará {currency}.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "page.accounts.account": {
    message: "Cuenta",
    description: "Table column header for account name",
  },
  "page.accounts.accountNeedsChild": {
    message: "Añade un nombre después de {root}, como en {example}.",
    description:
      "Validation error for a bare account root. {root} is the configured root and {example} is a valid full account name.",
  },
  "page.accounts.accountMustStartWith": {
    message: "La cuenta debe comenzar con uno de: {prefixes}",
    description: "Validation error when account prefix is invalid",
  },
  "page.accounts.accountAlreadyOpen": {
    message: "{account} ya está abierta (desde el {date}).",
    description:
      "Validation error when the account to open is already open; {account} is the name, {date} its open date",
  },
  "page.accounts.accountAlreadyClosed": {
    message:
      "{account} se cerró el {date}; Beancount no permite volver a abrirla.",
    description:
      "Validation error when the account to open was opened and later closed; {account} is the name, {date} its close date",
  },
  "page.accounts.accountClosesLater": {
    message: "{account} ya está abierta en este libro y se cierra el {date}.",
    description:
      "Validation error for a duplicate account scheduled to close. {account} is the account name and {date} is its future close date.",
  },
  "page.accounts.accountNameRequired": {
    message: "El nombre de cuenta es requerido",
    description: "Validation error when account name field is empty",
  },
  "page.accounts.accountNameInvalid": {
    message:
      "Usa componentes de cuenta separados por dos puntos, sin espacios ni partes vacías",
    description:
      "Validation error when the account name is not a complete Beancount account token",
  },
  "page.accounts.accountNameWhitespace": {
    message: "Los nombres de cuenta no pueden contener espacios.",
    description: "Validation error when the account name contains whitespace",
  },
  "page.accounts.accountNameEmptyComponent": {
    message: "Quita la parte vacía: sin «::» ni «:» al principio o al final.",
    description:
      "Validation error when the account name has an empty colon-separated part",
  },
  "page.accounts.accountNameComponentStart": {
    message:
      "Cada parte debe empezar con una letra mayúscula o un dígito del 0 al 9; «{component}» no lo hace (por ejemplo Assets:Bank).",
    description:
      "Validation error when a part does not start with an uppercase letter or digit; {component} is that part",
  },
  "page.accounts.accountNameFirstComponentStart": {
    message:
      "La parte justo después de {root} debe empezar con una letra mayúscula o un dígito del 0 al 9; «{component}» no lo hace. Una parte más abajo puede empezar con una letra como 食, por ejemplo Expenses:Food:食物.",
    description:
      "Validation error when the part right after the root starts with a caseless or titlecase letter, which stock Beancount refuses there; {root} is the root and {component} that part",
  },
  "page.accounts.accountNameRoot": {
    message:
      "«{component}» no puede iniciar un nombre de cuenta: usa una letra mayúscula seguida de letras, dígitos o guiones, como en Assets.",
    description:
      "Validation error when the account's root is not a capital letter followed by letters, digits or hyphens; {component} is the root",
  },
  "page.accounts.accountNameInvalidCharacter": {
    message: "«{component}» solo puede contener letras, dígitos y guiones.",
    description:
      "Validation error when a part contains a character other than letters, digits and hyphens; {component} is that part",
  },
  "page.accounts.accounts": {
    message: "Cuentas",
    description: "Page title for the accounts list page",
  },
  "page.accounts.allTypes": {
    message: "Todos los tipos",
    description: "Filter option to show all event types",
  },
  "page.accounts.closed": {
    message: "Cerrada",
    description: "Badge text showing an account is closed",
  },
  "page.accounts.closes": {
    message: "Se cierra el",
    description: "Badge before an account's future close date",
  },
  "page.accounts.noAccountsFound": {
    message: "No se encontraron cuentas",
    description: "Empty state title when no accounts exist or match filters",
  },
  "page.accounts.searchAccounts": {
    message: "Buscar cuentas...",
    description: "Placeholder text for accounts search input",
  },
  "page.accounts.type": {
    message: "Tipo",
    description: "Table column header for type",
  },
  "page.commodities.commodities": {
    message: "Productos",
    description: "Commodities/currencies view in ledger",
  },
  "page.documents.documents": {
    message: "Documentos",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "Nombre de archivo",
    description: "Table column header for filename",
  },
  "page.errors.errors": {
    message: "Errores",
    description: "Errors in ledger file parsing",
  },
  "page.errors.line": {
    message: "Línea",
    description: "Table column header for line number",
  },
  "page.events.events": {
    message: "Eventos",
    description: "Events in the ledger",
  },
  "page.holdings.holdings": {
    message: "Tenencias",
    description: "Holdings/investments view in ledger",
  },
  "page.statistics.statistics": {
    message: "Estadísticas",
    description: "Statistics about the ledger",
  },
  "page.settings.makePublicTitle": {
    message: "¿Hacer público este libro?",
    description:
      "Title of the confirmation before a private ledger becomes public",
  },
  "page.settings.makePublicDescription": {
    message:
      "Cualquiera con el enlace, y los buscadores, podrá ver las transacciones, los saldos, los archivos y el historial completo de cambios de este libro, incluida cada versión anterior de cada archivo y el nombre y el correo electrónico del autor de cada cambio.",
    description: "What becomes visible when a private ledger is made public",
  },
  "page.settings.makePublic": {
    message: "Hacer público",
    description: "Button that confirms making a private ledger public",
  },

  "common.earlierSaveTitle": {
    message:
      "Puede que este asiento ya esté en tu libro por un intento anterior",
    description:
      "Title of the question in New Entry when the entry was not saved, because an earlier save of it, perhaps with other content, got no answer and may be in the ledger",
  },
  "common.earlierSaveDescription": {
    message:
      "Esta vez no se ha guardado nada. Si el diario muestra el asiento, corrígelo allí. Si no lo muestra, vuelve a guardar dentro de un minuto o guárdalo como otro asiento.",
    description:
      "Follows common.earlierSaveTitle. The link common.earlierSaveJournal and the button common.saveAsAnother follow; the form's own button saves again",
  },
  "common.earlierSaveJournal": {
    message: "Ver diario",
    description:
      "Link in the question of common.earlierSaveTitle that opens the Journal on the day of that earlier save, in a new tab",
  },
  "common.saveAsAnother": {
    message: "Guardar como otro asiento",
    description:
      "Button that saves the entry as one of its own, next to the earlier one",
  },
};

export default esCommon;
