export interface TranslationEntry {
  message: string;
  description: string;
}

const caCommon: Record<string, TranslationEntry> = {
  "common.filteredTransactions_one": {
    message: "{shown} de {count} transacció",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_many": {
    message: "{shown} de {count} transaccions",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_other": {
    message: "{shown} de {count} transaccions",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.moreItemsLoaded_one": {
    message: "S'ha carregat {count} element més",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_many": {
    message: "S'han carregat {count} elements més",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_other": {
    message: "S'han carregat {count} elements més",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.noMoreResults": {
    message: "No hi ha més resultats",
    description: "Visible end-of-list feedback after all results have loaded",
  },
  "common.showingResultsRange": {
    message: "Es mostren {first}–{last} de {total}",
    description: "Current pagination range and total result count",
  },

  "common.writeAccess.signIn": {
    message: "Inicia la sessió",
    description: "Link to sign in from a write-only page",
  },
  "common.accountColumn": {
    message: "Compte",
    description: "Table column header for account names",
  },
  "common.actions": {
    message: "Accions",
    description: "Table header for actions column",
  },
  "common.back": {
    message: "Enrere",
    description: "Button label to go back to previous page",
  },
  "common.bankAlsoConnected": {
    message:
      "{institution} també està connectat a {ledgers}. Allà també pot deixar de funcionar, i aleshores caldria tornar-hi a iniciar la sessió. Allà no s'elimina res.",
    description:
      "Follows the question before a bank is disconnected or a ledger is deleted, which ends the user's connection to that bank. The same user has connected the same bank to other ledgers, and some banks then end those connections too; it is not known whether this one does - interpolation: {institution} is the bank's name, {ledgers} a list of one or more ledger names",
  },
  "common.beancountLogo": {
    message: "Logotip de Beancount",
    description: "Alt text for Beancount logo",
  },
  "common.cancel": {
    message: "Cancel·lar",
    description: "Button label to cancel action",
  },
  "common.clearInput": {
    message: "Esborrar",
    description: "Aria label for clear input button",
  },
  "common.closeDialog": {
    message: "Tancar",
    description: "Screen reader label for close dialog button",
  },
  "common.closeMessage": {
    message: "Tanca el missatge",
    description:
      "Screen reader label for the button that closes a toast message",
  },
  "common.collaboratorsLimit": {
    message: "Límit de col·laboradors",
    description: "Title for collaborator limit information",
  },
  "common.collaboratorsLimitReached": {
    message: "Límit de col·laboradors assolit",
    description: "Title when collaborator limit is reached",
  },
  "common.collaboratorsUsage_many": {
    message: "{used} de {max} col·laboradors",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.collaboratorsUsage_one": {
    message: "{used} de {max} col·laborador",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.collaboratorsUsage_other": {
    message: "{used} de {max} col·laboradors",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.copied": {
    message: "Copiat",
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
    message: "directives",
    description:
      "Unit label for beancount directive count (e.g. '842 / 1000 directives')",
  },
  "common.directivesLimitApproaching": {
    message: "Us esteu acostant al límit del pla gratuït",
    description:
      "Secondary text shown when a ledger's directive usage is between 90% and 100% of the free-tier limit",
  },
  "common.directivesLimitReached": {
    message: "S'ha assolit el límit del pla gratuït",
    description:
      "Secondary text shown when a ledger's directive usage is at or over the free-tier limit",
  },
  "common.edit": {
    message: "Editar",
    description: "Button label to edit item",
  },
  "common.editorFailedToLoad": {
    message:
      "No s'ha pogut carregar l'editor. Torneu a carregar la pàgina per tornar-ho a provar.",
    description:
      "Message shown when editor initialization fails, with page reload as recovery",
  },
  "common.errorDescription": {
    message:
      "Hem trobat un error inesperat. Si us plau, torneu-ho a provar o torneu a la pàgina anterior.",
    description: "Error page description",
  },
  "common.errorDetails": {
    message: "Detalls de l'error",
    description: "Label for expandable error details section",
  },
  "common.errorOccurred": {
    message: "S'ha produït un error",
    description: "Generic error message for error pages",
  },
  "common.errorTitle": {
    message: "Alguna cosa ha anat malament",
    description: "Error page title",
  },
  "common.failedToLoadData": {
    message: "Error en carregar les dades",
    description: "Error title when data fails to load",
  },
  "common.failedToLoadLedger": {
    message: "Error en carregar el llibre",
    description: "Error title when ledger fails to load",
  },
  "common.goBack": {
    message: "Tornar enrere",
    description: "Button text to go back to previous page",
  },
  "common.goHome": {
    message: "Anar a l'inici",
    description: "Button text to return to home page",
  },
  "common.goToNextPage": {
    message: "Anar a la pàgina següent",
    description: "Aria label for next page button",
  },
  "common.goToPreviousPage": {
    message: "Anar a la pàgina anterior",
    description: "Aria label for previous page button",
  },
  "common.import": {
    message: "Importar",
    description: "Label for import dropdown button",
  },
  "common.manualImport": {
    message: "Afegir entrada",
    description: "Label for add entry menu item (opens new entry dialog)",
  },
  "common.manualImportDesc": {
    message: "Transacció, saldo o nota",
    description: "Description for add entry menu item",
  },
  "common.smartImport": {
    message: "Importació intel·ligent",
    description: "Label for smart import menu item (navigates to import page)",
  },
  "common.smartImportDesc": {
    message: "Extractes bancaris, CSV, PDF o escanejats",
    description: "Description for smart import menu item",
  },
  "common.linkImport": {
    message: "Connectar banc",
    description:
      "Label for link account menu item (navigates to Plaid bank linking page)",
  },
  "common.linkImportDesc": {
    message: "Sincronitzar transaccions automàticament",
    description:
      "Description for link account menu item, emphasizing automatic sync via Plaid vs. manual/file import",
  },
  "common.uploadReceipt": {
    message: "Pujar rebut",
    description:
      "Label for upload receipt menu item (navigates to receipt page)",
  },
  "common.uploadReceiptDesc": {
    message: "Escaneja el rebut amb IA",
    description: "Description for upload receipt menu item",
  },
  "common.invalidParameters": {
    message: "Paràmetres d'URL no vàlids",
    description: "Title for validation error page",
  },
  "common.invalidParametersDescription": {
    message:
      "Els paràmetres d'URL proporcionats no són vàlids. Si us plau, comproveu l'enllaç i torneu-ho a provar.",
    description: "Description for validation error page",
  },
  "common.ledgerNavigation": {
    message: "Llibre",
    description: "Accessible name for the ledger sidebar navigation landmark",
  },
  "common.ledgerSettings": {
    message: "Configuració del llibre",
    description:
      "Navigation label for ledger-specific settings page in sidebar",
  },
  "common.ledgersLimit": {
    message: "Límit de registres",
    description: "Title for ledger limit information",
  },
  "common.ledgersLimitReached": {
    message: "Límit de registres assolit",
    description: "Title when ledger limit is reached",
  },
  "common.ledgersUsage_many": {
    message: "{used} de {max} registres",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_one": {
    message: "{used} de {max} registre",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_other": {
    message: "{used} de {max} registres",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.loading": {
    message: "carregant...",
    description: "Loading state message",
  },
  "common.loadingData": {
    message: "Carregant dades...",
    description: "Generic loading state message",
  },
  "common.morePages": {
    message: "Més pàgines",
    description: "Screen reader label for pagination ellipsis",
  },
  "common.nearLimit": {
    message: "prop del límit",
    description: "Indicator that user is close to their limit",
  },
  "common.networkConnectionFailed": {
    message: "Error de connexió de xarxa",
    description: "Error title when network connection fails",
  },
  "common.networkErrorDescription": {
    message:
      "No es pot connectar amb el servidor. Si us plau, comproveu la connexió a internet i torneu-ho a intentar.",
    description: "Detailed description of network error",
  },
  "common.next": {
    message: "Següent",
    description: "Button label to proceed to next step",
  },
  "common.nextPage": {
    message: "Següent",
    description: "Text label for next page button",
  },
  "common.noDataFound": {
    message: "No s'han trobat dades.",
    description: "Message when no data is available",
  },
  "common.notifications": {
    message: "Notificacions",
    description:
      "Accessible name of the region every toast notification appears in; its keyboard shortcut (alt+T) is appended after it",
  },
  "common.noResultsFound": {
    message: "No s'han trobat resultats.",
    description: "Message when search returns no results",
  },
  "common.otherColumn": {
    message: "Altres",
    description: "Table column header for other currencies/amounts",
  },
  "common.authorizationLinkInvalid": {
    message: "Enllaç d'inici de sessió incomplet",
    description:
      "Title of the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.authorizationLinkInvalidDescription": {
    message:
      "A aquest enllaç d'autorització li falta informació o ha caducat. Torneu a començar des de l'aplicació o el servei que us hi ha enviat.",
    description:
      "Explanation on the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.attachmentUnavailable": {
    message: "Fitxer adjunt no disponible",
    description:
      "Title of the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.attachmentUnavailableDescription": {
    message:
      "Aquest fitxer no és al llibre o no hi teniu accés. Obriu el llibre per trobar-ne els fitxers adjunts actuals.",
    description:
      "Explanation on the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.pageNotFound": {
    message: "Pàgina no trobada",
    description: "Title for 404 page",
  },
  "common.pageNotFoundDescription": {
    message:
      "La pàgina que cerqueu no existeix o s'ha mogut a una ubicació diferent.",
    description: "Description for 404 page",
  },
  "common.paginationNav": {
    message: "paginació",
    description: "Aria label for pagination navigation",
  },
  "common.previous": {
    message: "Anterior",
    description: "Text label for previous page button",
  },
  "common.relatedPages": {
    message: "Pàgines relacionades",
    description: "Aria label for related pages navigation",
  },
  "common.save": {
    message: "Guardar",
    description: "Button label to save changes",
  },
  "common.saving": {
    message: "Guardant...",
    description: "Saving state message",
  },
  "common.seeAlso": {
    message: "Pàgines relacionades",
    description: "Heading for related pages navigation section",
  },
  "common.selectAView": {
    message: "Seleccionar una vista",
    description: "Placeholder for responsive tab trigger",
  },
  "common.dashboardNavigation": {
    message: "Tauler",
    description:
      "Accessible name for the dashboard sidebar navigation landmark",
  },
  "common.dateInputFormat": {
    message: "Introduïu una data amb el format {pattern} o {iso}",
    description:
      "Tooltip on date inputs naming the accepted formats. {pattern} is the active language's date order and {iso} is the ISO fallback.",
  },
  "common.selectDate": {
    message: "Seleccionar data",
    description: "Screen reader label for date picker button",
  },
  "common.userMenu": {
    message: "Menú d’usuari",
    description: "Accessible name for the user account menu trigger",
  },
  "common.settings": {
    message: "Configuració",
    description: "Navigation label for settings page",
  },
  "common.sidebar": {
    message: "Barra lateral",
    description: "Title for sidebar",
  },
  "common.sidebarDescription": {
    message: "Mostra la barra lateral mòbil.",
    description: "Description of mobile sidebar for screen readers",
  },
  "common.skipToContent": {
    message: "Vés al contingut principal",
    description:
      "Skip link that moves keyboard focus past the primary sidebar into the main content region",
  },
  "common.stars": {
    message: "Estrelles",
    description: "Navigation label for starred ledgers page",
  },
  "common.status": {
    message: "Estat",
    description: "Table column header for status",
  },
  "common.toggleAccountChildren": {
    message: "Commuta els fills de {account}",
    description:
      "Accessible name for statement hierarchy expand/collapse buttons",
  },
  "common.toggleSidebar": {
    message: "Alternar barra lateral",
    description: "Tooltip for toggle sidebar button",
  },
  "common.tryAgain": {
    message: "Tornar a intentar",
    description: "Button to retry failed action",
  },
  "common.unexpectedError": {
    message: "S'ha produït un error inesperat en carregar el llibre.",
    description: "Generic unexpected error message",
  },
  "common.unknown": {
    message: "Desconegut",
    description: "Placeholder for unknown or missing values",
  },
  "common.updating": {
    message: "actualitzant...",
    description: "Updating state message",
  },
  "common.upgradeToPro": {
    message: "Actualitza a Pro",
    description:
      "Short CTA button shown in the sidebar directive-usage indicator once a ledger is approaching or over its free-tier directive limit",
  },
  "common.billedTwiceAppStore": {
    message:
      "Esteu pagant dues vegades: a través de Stripe i l’App Store. Cancel·leu-ne una a Facturació o al vostre iPhone o iPad.",
    description:
      "Banner: an account billed by Stripe and the App Store at once",
  },
  "common.billedTwiceGooglePlay": {
    message:
      "Esteu pagant dues vegades: a través de Stripe i Google Play. Cancel·leu-ne una a Facturació o a Google Play.",
    description: "Banner: an account billed by Stripe and Google Play at once",
  },
  "common.billedTwiceByStores": {
    message:
      "Esteu pagant dues vegades: es renoven dues subscripcions de botiga. Cancel·leu-ne una on la vau comprar.",
    description: "Banner: an account with two store subscriptions renewing",
  },
  "common.googlePlayPaymentProblem": {
    message:
      "Google Play no us ha pogut cobrar aquest pla. Actualitzeu el mètode de pagament per conservar-lo.",
    description: "Banner: Google Play could not collect a renewal",
  },
  "common.upgradeInIosApp": {
    message: "Actualitza a l’app d’iOS",
    description: "Where an App Store subscriber upgrades",
  },
  "common.upgradeInAndroidApp": {
    message: "Actualitza a l’app d’Android",
    description: "Where a Google Play subscriber upgrades",
  },
  "common.ownerCanRaiseLimit": {
    message: "Només el propietari d’aquest llibre pot augmentar aquest límit.",
    description: "A collaborator at a limit only the ledger owner can raise",
  },
  "common.ledgerSize": {
    message: "Mida del llibre",
    description:
      "Label in the sidebar usage card: the space the open ledger's files take, attached documents included",
  },
  "common.ledgerSizeUsage": {
    message: "{used} de {limit}",
    description:
      "The open ledger's size against the limit its owner's plan sets, in the sidebar usage card, e.g. '12.3 MB of 100 MB'. {used} and {limit} are sizes already written with their units",
  },
  "common.ledgerSizeLimitApproaching": {
    message: "Us esteu acostant al límit de mida d’aquest llibre",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size is between 90% and 100% of the plan's size limit",
  },
  "common.ledgerSizeLimitReached": {
    message:
      "Aquest llibre ha assolit el límit de mida. Eliminar fitxers o assentaments allibera espai.",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size has reached the plan's size limit",
  },
  "common.upgradeForSpace": {
    message: "Obtén més espai",
    description:
      "Short button in the sidebar usage card that opens Billing on the next plan, whose ledgers may be larger",
  },
  "common.ownerLedgerSizeLimit": {
    message:
      "Aquest llibre és a prop del límit de mida del propietari ({limit}). Eliminar fitxers o assentaments allibera espai; només el propietari pot augmentar el límit.",
    description:
      "A collaborator, in the sidebar usage card, when the ledger is at 90% or more of the size limit its owner's plan sets. {limit} is a size such as '100 MB'",
  },
  "common.upgradeToUnlock": {
    message: "Actualitza per desbloquejar",
    description: "Button text to upgrade subscription",
  },
  "common.userEmailFallback": {
    message: "usuari@exemple.com",
    description: "Fallback email when user email is not available",
  },
  "common.userFallback": {
    message: "Usuari",
    description: "Fallback username when user data is not available",
  },
  "common.download": {
    message: "Descarregar",
    description: "Auto-generated from code usage",
  },
  "common.downloadFailed": {
    message: "No s'ha pogut baixar el fitxer. Torneu-ho a provar.",
    description:
      "Error shown when the browser could not generate a file download",
  },
  "common.moreActions": {
    message: "Més accions",
    description: "Label for dropdown menu with additional actions",
  },
  "common.learnMore": {
    message: "Més informació",
    description: "Link text to learn more about a topic",
  },
  "common.pageDescription.account": {
    message:
      "Vista de detalls del compte per a {ledgerName}. Analitzeu transaccions, saldos i historial del compte.",
    description: "Description for account page",
  },
  "common.pageDescription.ask": {
    message:
      "Consulteu saldos, reviseu moviments o adjunteu rebuts i extractes (PDF, CSV, imatges) per actualitzar {ledgerName}.",
    description: "Description for AI ask page",
  },
  "common.pageDescription.balanceSheet": {
    message:
      "Vista del balanç per a {ledgerName}. Analitzeu actius, passius i patrimoni en qualsevol moment.",
    description: "Description for balance sheet page",
  },
  "common.pageDescription.cashFlow": {
    message:
      "Consulteu l'estat de fluxos de caixa de {ledgerName}. Seguiu els moviments de caixa operatius, d'inversió i de finançament al llarg del temps.",
    description: "Description for cash flow page",
  },
  "common.pageDescription.commodities": {
    message:
      "Consulteu les parelles de preus registrades a {ledgerName} i l'historial de canvi de cadascuna.",
    description: "Description for commodities page",
  },
  "common.pageDescription.documents": {
    message:
      "Visualitzeu documents adjunts a transaccions a {ledgerName}. Reviseu rebuts, factures i documentació de suport.",
    description: "Description for documents page",
  },
  "common.pageDescription.errors": {
    message:
      "Vista d'errors d'anàlisi i validació a {ledgerName}. Solucioneu problemes per garantir informes financers precisos.",
    description: "Description for errors page",
  },
  "common.pageDescription.events": {
    message:
      "Visualitzeu les directives d'esdeveniment registrades a {ledgerName}. Cada entrada té una data, un tipus i una descripció: per exemple, un canvi d'ubicació o d'empresa.",
    description: "Description for events page",
  },
  "common.pageDescription.holdings": {
    message:
      "Analitzeu les vostres participacions actuals i cartera a {ledgerName}. Visualitzeu l'assignació d'actius, valors de mercat i guanys no realitzats.",
    description: "Description for holdings page",
  },
  "common.pageDescription.import": {
    message:
      "Afegiu transaccions a {ledgerName} des d'extractes bancaris o rebuts. Compatible amb CSV, PDF, OFX i imatges fins a 10 MB.",
    description: "Description for import page",
  },
  "common.pageDescription.incomeStatement": {
    message:
      "Vista d'ingressos i despeses per a {ledgerName}. Seguiu ingressos, despeses i rendibilitat al llarg del temps.",
    description: "Description for income statement page",
  },
  "common.pageDescription.overview": {
    message:
      "Tauler financer per a {ledgerName}. Reviseu saldos de comptes, tendències de patrimoni net i resums d'ingressos/despeses.",
    description: "Description for overview page",
  },
  "common.pageDescription.query": {
    message:
      "Executeu consultes BQL (Beancount Query Language) contra {ledgerName}. Filtreu i analitzeu les vostres dades financeres amb sintaxi similar a SQL.",
    description: "Description for query page",
  },
  "common.pageDescription.settings": {
    message:
      "Configureu paràmetres per a {ledgerName}. Gestioneu el nom, la descripció, la visibilitat i els col·laboradors del llibre.",
    description: "Description for settings page",
  },
  "common.pageDescription.statistics": {
    message:
      "Vista d'estadístiques del llibre major per a {ledgerName}. Analitzeu recomptes de transaccions, ús de comptes i mètriques de qualitat de dades.",
    description: "Description for statistics page",
  },
  "common.pageDescription.trialBalance": {
    message:
      "Vista del balanç de comprovació per a {ledgerName}. Verifiqueu dèbits i crèdits en tots els comptes.",
    description: "Description for trial balance page",
  },
  "common.postings": {
    message: "Assentaments",
    description: "Auto-generated from code usage",
  },
  "common.relatedLinks.balanceSheet": {
    message: "Balanç",
    description: "Link label for balance sheet page",
  },
  "common.relatedLinks.cashFlow": {
    message: "Flux de caixa",
    description: "Link label for cash flow page",
  },
  "common.relatedLinks.commodities": {
    message: "Productes",
    description: "Link label for commodities page",
  },
  "common.relatedLinks.documents": {
    message: "Documents",
    description: "Link label for documents page",
  },
  "common.relatedLinks.errors": {
    message: "Errors",
    description: "Link label for errors page",
  },
  "common.relatedLinks.events": {
    message: "Esdeveniments",
    description: "Link label for events page",
  },
  "common.relatedLinks.files": {
    message: "Fitxers",
    description: "Link label for files page",
  },
  "common.relatedLinks.holdings": {
    message: "Participacions",
    description: "Link label for holdings page",
  },
  "common.relatedLinks.import": {
    message: "Importar",
    description: "Link label for import page",
  },
  "common.relatedLinks.incomeStatement": {
    message: "Compte de resultats",
    description: "Link label for income statement page",
  },
  "common.relatedLinks.journal": {
    message: "Diari",
    description: "Link label for journal page",
  },
  "common.relatedLinks.overview": {
    message: "Resum general",
    description: "Link label for overview page",
  },
  "common.relatedLinks.query": {
    message: "Consulta",
    description: "Link label for query page",
  },
  "common.relatedLinks.statistics": {
    message: "Estadístiques",
    description: "Link label for statistics page",
  },
  "common.relatedLinks.trialBalance": {
    message: "Balanç de comprovació",
    description: "Link label for trial balance page",
  },
  "common.relatedLinks.versionHistory": {
    message: "Historial de versions",
    description: "Link label for version history page",
  },
  "common.results": {
    message: "Resultats",
    description: "Auto-generated from code usage",
  },
  "common.success": {
    message: "Correcte",
    description: "Auto-generated from code usage",
  },
  "common.assets": {
    message: "Actius",
    description: "Assets category in accounting",
  },
  "component.conversionSelect.atCost": {
    message: "A cost",
    description: "Conversion option for cost-based display",
  },
  "component.conversionSelect.atMarketValue": {
    message: "A valor de mercat",
    description: "Conversion option for market value display",
  },
  "common.reports": {
    message: "Informes",
    description: "Navigation group label for financial reports",
  },
  "common.advanced": {
    message: "Avançat",
    description: "Navigation group label for advanced ledger tools",
  },
  "common.helpAndSupport": {
    message: "Ajuda i assistència",
    description: "Accessible label for the help and support menu",
  },
  "common.helpCenter": {
    message: "Centre d'ajuda",
    description: "Menu item linking to product documentation",
  },
  "common.helpCenterDescription": {
    message: "Consulta guies i documentació",
    description: "Description for the help center menu item",
  },
  "common.communitySupport": {
    message: "Assistència de la comunitat",
    description: "Menu item linking to the community support channel",
  },
  "common.communitySupportDescription": {
    message: "Pregunta a la comunitat a Telegram",
    description: "Description for the community support menu item",
  },
  "common.requestFeature": {
    message: "Sol·licita una funció",
    description: "Menu item linking to the feature request page on GitHub",
  },
  "common.requestFeatureDescription": {
    message: "Comparteix idees o informa d'errors a GitHub",
    description: "Description for the request a feature menu item",
  },
  "common.balanceSheet": {
    message: "Balanç",
    description: "Navigation label for balance sheet financial report",
  },
  "component.searchControls.filters": {
    message: "Filtres",
    description: "Button that opens reporting filters on narrow layouts",
  },
  "component.searchControls.done": {
    message: "Fet",
    description:
      "Button at the foot of the phone filter sheet: filters apply as they are chosen, so this returns to the results",
  },
  "component.searchControls.filtersTitle": {
    message: "Filtres",
    description: "Title of the narrow reporting filters sheet",
  },
  "component.searchControls.filtersDescription": {
    message:
      "Canvieu el període, el compte o el payee/etiqueta d'aquesta pàgina.",
    description: "Description under the narrow filters sheet title",
  },
  "component.searchControls.clearAll": {
    message: "Esborrar tot",
    description: "Button text to clear all filters",
  },
  "component.conversionSelect.convertedTo": {
    message: "Convertit a",
    description: "Prefix for currency conversion option",
  },
  "component.intervalSelect.daily": {
    message: "Diari",
    description: "Daily interval option",
  },
  "common.equity": {
    message: "Fons propis",
    description: "Equity category in accounting",
  },
  "component.errorState.title": {
    message: "Error en carregar les dades",
    description: "Error message when data fails to load",
  },
  "common.expenses": {
    message: "Despeses",
    description: "Expenses category in accounting",
  },
  "component.searchControls.failedToLoad": {
    message: "Error en carregar les opcions de filtre",
    description: "Error message when filter options fail to load",
  },
  "component.searchControls.filterByTagPayee": {
    message: "Filtrar per etiqueta, beneficiari, ...",
    description: "Placeholder for filter input with tags and payees",
  },
  "component.markFilterLink.filterJournal": {
    message: "Filtra el diari per {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link badge that opens the Journal filtered by it; {mark} is the tag or link, prefix included",
  },
  "component.markFilterLink.addToFilter": {
    message: "Filtra per {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link on a Journal row that adds it to the filter of the list it is in; {mark} is the tag or link, prefix included",
  },
  "common.income": {
    message: "Ingressos",
    description: "Income category in accounting",
  },
  "common.cashFlow": {
    message: "Flux de caixa",
    description: "Navigation label for cash flow financial report",
  },
  "common.incomeStatement": {
    message: "Compte de resultats",
    description: "Navigation label for income statement financial report",
  },
  "common.liabilities": {
    message: "Passius",
    description: "Liabilities category in accounting",
  },
  "common.netProfit": {
    message: "Benefici net",
    description: "Label for net profit section",
  },
  "common.netWorth": {
    message: "Patrimoni net",
    description: "Label for net worth section",
  },
  "component.accountCombobox.noAccountsFound": {
    message: "No s'han trobat comptes",
    description: "Message when no accounts match search",
  },
  "component.suggestions.unavailable": {
    message:
      "No s'han pogut carregar els suggeriments. Encara podeu escriure un valor.",
    description:
      "Notice under a form field when its suggestions failed to load; the field still accepts typed text",
  },
  "component.sourceFileCombobox.placeholder": {
    message: "Cerca fitxers...",
    description: "Placeholder for ledger file search",
  },
  "component.sourceFileCombobox.noFilesFound": {
    message: "No s'han trobat fitxers",
    description: "Message when no ledger files match search",
  },
  "component.emptyState.title": {
    message: "No hi ha dades disponibles",
    description: "Title when no data is available",
  },
  "component.emptyState.noDataForFilters": {
    message: "No hi ha dades per als filtres seleccionats",
    description: "Auto-generated from code usage",
  },
  "component.combobox.noMatchesFound": {
    message: "No s'han trobat coincidències",
    description: "Message when search returns no results in combobox",
  },
  "component.ledgerActivity.committed": {
    message: "Canvi a {ledger}",
    description:
      "Activity line for a commit to a ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "component.ledgerActivity.created": {
    message: "Llibre creat: {ledger}",
    description:
      "Activity line for a newly created ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "common.overview": {
    message: "Resum general",
    description: "Navigation label for overview/dashboard page",
  },
  "component.errorState.retry": {
    message: "Si us plau, torneu-ho a intentar més tard",
    description: "Generic retry message",
  },
  "component.intervalSelect.quarterly": {
    message: "Trimestral",
    description: "Quarterly interval option",
  },
  "component.accountCombobox.placeholder": {
    message: "Cercar comptes...",
    description: "Placeholder for account search",
  },
  "component.accountCombobox.accountList": {
    message: "Comptes",
    description:
      "Accessible name of the list of accounts under the account search field",
  },
  "component.conversionSelect.placeholder": {
    message: "Seleccionar conversió",
    description: "Placeholder for conversion select dropdown",
  },
  "component.intervalSelect.placeholder": {
    message: "Seleccionar període de temps",
    description: "Placeholder for interval select dropdown",
  },
  "component.searchControls.time": {
    message: "Temps",
    description: "Placeholder for time filter",
  },
  "common.trialBalance": {
    message: "Balanç de comprovació",
    description: "Navigation label for trial balance report",
  },
  "component.combobox.placeholder": {
    message: "Escriviu per cercar...",
    description: "Placeholder for search input in filter combobox",
  },
  "component.conversionSelect.units": {
    message: "Unitats",
    description: "Conversion option for unit display",
  },
  "component.intervalSelect.yearly": {
    message: "Anual",
    description: "Yearly interval option",
  },
  "component.intervalSelect.fiscalYear": {
    message: "Per exercici fiscal",
    description:
      "Fiscal year interval option, shown when the ledger's fiscal year is not the calendar year",
  },
  "component.intervalSelect.fiscalQuarter": {
    message: "Per trimestre fiscal",
    description:
      "Fiscal quarter interval option, shown when the ledger's fiscal year starts on the first of a month",
  },
  "component.searchControls.account": {
    message: "Compte",
    description: "Placeholder for account filter",
  },
  "common.error": {
    message: "Error",
    description: "Generic error label",
  },
  "common.draftSessionSignedOut": {
    message:
      "S’ha tancat la vostra sessió. Torneu a iniciar-la en una pestanya nova i torneu aquí per desar el que heu escrit.",
    description:
      "Notice next to an unsaved draft kept open when the user is signed out",
  },
  "common.signInRequired": {
    message: "Cal iniciar la sessió",
    description:
      "Badge of a ledger's error page when the user must sign in to see it",
  },
  "common.errors.unauthenticated": {
    message: "Inicieu la sessió per continuar.",
    description: "Error shown when the user must sign in (UNAUTHENTICATED)",
  },
  "common.errors.forbidden": {
    message: "No teniu permís per fer aquesta acció.",
    description: "Error shown when the user lacks permission (FORBIDDEN)",
  },
  "common.errors.notFound": {
    message: "No s'ha trobat el recurs sol·licitat.",
    description: "Error shown when a resource does not exist (NOT_FOUND)",
  },
  "common.errors.badUserInput": {
    message:
      "Part de la informació proporcionada no és vàlida. Reviseu-la i torneu-ho a provar.",
    description: "Error shown for invalid client input (BAD_USER_INPUT)",
  },
  "common.errors.fileContentTooLarge": {
    message:
      "El fitxer ha de tenir una mida màxima d’1 MiB. Dividiu-lo en fitxers més petits i torneu-ho a provar.",
    description:
      "Shown after a whole-file write is refused for its size. MiB is mebibyte.",
  },
  "common.discardDraftTitle": {
    message: "Voleu descartar el que heu escrit?",
    description:
      "Title of the confirmation before a dialog with unsaved input closes",
  },
  "common.discardDraftDescription": {
    message: "El que heu escrit no s’ha desat.",
    description:
      "Body of the confirmation before a dialog with unsaved input closes",
  },
  "common.keepEditing": {
    message: "Continua editant",
    description: "Button that keeps the dialog and its unsaved input open",
  },
  "common.discardDraft": {
    message: "Descarta",
    description: "Button that closes the dialog and discards its unsaved input",
  },
  "common.leaveReadingTitle": {
    message: "Voleu sortir mentre la IA treballa?",
    description:
      "Title of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingDescription": {
    message:
      "Si sortiu ara, el resultat es perdrà, i un altre intent tornarà a fer servir tokens d’IA.",
    description:
      "Body of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingStay": {
    message: "Quedar-se",
    description: "Button that stays on the page until AI is done",
  },
  "common.leaveReadingLeave": {
    message: "Sortir de la pàgina",
    description: "Button that leaves the page and gives up AI's result",
  },
  "common.amountRecordedAs": {
    message: "Es registrarà com a {value}",
    description:
      "Shown under an amount field when the booked ledger decimal differs from what was typed, such as 4,50 recorded as 4.50; {value} is that decimal",
  },
  "common.amountAmbiguous": {
    message: "Quin import voleu dir amb «{text}»?",
    description:
      "Question under an amount field when a lone separator before three digits could be a thousands group or a decimal, as in 4.500 in German; buttons with both readings follow it. {text} is what was typed",
  },
  "common.currencyFormat": {
    message: "Escriviu la moneda en majúscules, com ara USD.",
    description:
      "Form validation for a currency that is not in Beancount's commodity syntax, such as a lowercase usd",
  },
  "common.amountTooLong": {
    message: "Els imports poden tenir com a màxim 28 xifres.",
    description: "Form validation for an amount past the ledger's 28 digits",
  },
  "common.errors.invalidCurrency": {
    message:
      "«{value}» no és una moneda vàlida. Escriviu les monedes en majúscules, com ara USD.",
    description:
      "The ledger refused a write because a currency is not valid; {value} is the currency as typed",
  },
  "common.errors.invalidAmount": {
    message:
      "«{value}» no és un import vàlid. Escriviu-lo com un nombre de com a màxim 28 xifres.",
    description:
      "The ledger refused a write because an amount is not a number it can read; {value} is the amount as sent",
  },
  "common.errors.amountTooLong": {
    message:
      "«{value}» té més de 28 xifres. Els imports poden tenir com a màxim 28 xifres.",
    description:
      "The ledger refused a write because an amount has more than 28 digits; {value} is the amount as sent",
  },
  "common.errors.invalidAccount": {
    message: "«{value}» no és un nom de compte vàlid.",
    description:
      "The ledger refused a write because an account name is not valid; {value} is the name as typed",
  },
  "common.errors.invalidTag": {
    message: "«{value}» no és una etiqueta vàlida.",
    description:
      "The ledger refused a write because a tag is not valid; {value} is the tag as typed",
  },
  "common.errors.invalidLink": {
    message: "«{value}» no és un enllaç vàlid.",
    description:
      "The ledger refused a write because a link is not valid; {value} is the link as typed",
  },
  "common.errors.invalidFlag": {
    message: "«{value}» no és una marca vàlida.",
    description:
      "The ledger refused a write because a flag is not valid; {value} is the flag as typed",
  },
  "common.errors.invalidTimeFilter": {
    message:
      "El filtre de temps no és una data o un període que aquest llibre entengui. Proveu 2026, 2026-08, 2026-Q3, month o un interval com 2026-01 - 2026-06.",
    description:
      "Error when the header Time filter cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.reversedTimeFilter": {
    message:
      "L’interval de temps acaba abans que comenci. Poseu primer la data més antiga, per exemple 2026-01 - 2026-06.",
    description:
      "Error when the header Time range ends before it begins. The example is literal filter syntax",
  },
  "common.errors.invalidFilterExpression": {
    message:
      'No es pot llegir l\'expressió del filtre. Reviseu les cometes i la sintaxi, per exemple payee:"Coffee" o #trip.',
    description:
      "Error when the header payee/tag filter expression cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.filterPatternTooLong": {
    message:
      "Un patró del camp «Filtre» és massa llarg. Feu servir com a màxim 256 caràcters.",
    description:
      "Error when a regular expression in the header Filter field exceeds 256 characters",
  },
  "common.errors.filterPatternTooComplex": {
    message:
      "Un patró del camp «Filtre» és massa complex. Una part repetida pot coincidir amb el mateix text de més d’una manera. Traieu alguna repetició innecessària, com ara «.*».",
    description:
      "Error when a regular expression in the header Filter field contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.filterTooDeep": {
    message:
      "L’expressió del camp «Filtre» té més de 100 nivells d’imbricació. Traieu els parèntesis innecessaris o els signes menys repetits.",
    description:
      "Error when the expression in the header Filter field exceeds 100 nested levels",
  },
  "common.errors.tooManyIntervals": {
    message:
      "Aquest informe es dividiria en més intervals dels que pot mostrar un sol informe (com a màxim deu anys de dies). Trieu un interval més llarg o restringiu el filtre de temps.",
    description:
      "Error when the ledger refuses a report because its interval splits the period into more intervals than one report holds (3,660, ten years of days); the reader can pick a longer interval or narrow the header Time filter",
  },
  "common.errors.unsupportedConversion": {
    message:
      "Aquest informe no es pot convertir a la moneda triada. Trieu una altra conversió.",
    description:
      "Error when the server refuses a report's conversion (the Converted to <currency> choice in the report's conversion selector); the selector is shown below the message so the reader can pick another conversion, such as At Cost",
  },
  "common.errors.invalidAccountFilter": {
    message:
      "El filtre de compte no és un nom de compte ni un patró que aquest llibre pugui llegir. Proveu Expenses:Food, o un patró com Assets:Bank:(Checking|Savings) o .*Food.*.",
    description:
      "Error when the header Account filter is neither an account name nor a pattern the ledger can compile; examples are literal account syntax",
  },
  "common.errors.accountFilterTooLong": {
    message:
      "El filtre de compte és massa llarg. Feu servir com a màxim 256 caràcters.",
    description: "Error when the header Account filter exceeds 256 characters",
  },
  "common.errors.accountFilterTooComplex": {
    message:
      "El patró del filtre de compte és massa complex. Una part repetida pot coincidir amb el mateix text de més d’una manera. Traieu alguna repetició innecessària, com ara «.*».",
    description:
      "Error when the header Account filter contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.validationFailed": {
    message: "La validació ha fallat. Reviseu les dades i torneu-ho a provar.",
    description: "Error shown when input validation fails (VALIDATION_FAILED)",
  },
  "common.errors.billedByAppStore": {
    message:
      "Aquest pla es factura a través de l’App Store. Gestioneu-lo al vostre iPhone o iPad: Configuració → el vostre nom → Subscripcions.",
    description:
      "A Stripe action refused because the App Store bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.billedByGooglePlay": {
    message:
      "Aquest pla es factura a través de Google Play. Gestioneu-lo a la pàgina de subscripcions de Google Play.",
    description:
      "A Stripe action refused because Google Play bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.ownerLimitReached": {
    message:
      "Aquest llibre ha assolit el límit del pla del propietari. El propietari el pot augmentar.",
    description:
      "A limit set by the ledger owner's plan (RESOURCE_LIMIT_REACHED, LEDGER_OWNER)",
  },
  "common.errors.limitReached": {
    message: "Heu assolit un límit que no canvia en actualitzar el pla.",
    description: "A limit no plan sets (RESOURCE_LIMIT_REACHED with no owner)",
  },
  "common.errors.ledgerSizeLimitReached": {
    message:
      "Aquest canvi faria que el llibre superés el límit de mida. Eliminar fitxers o assentaments allibera espai, i només el pla del propietari del llibre pot augmentar el límit.",
    description:
      "A write refused because the ledger would grow past the size limit its owner's plan sets (RESOURCE_LIMIT_REACHED, resource ledgerSizeKb), where the sizes are not known",
  },
  "common.errors.ledgerSizeOwnerUpgrade": {
    message:
      "Aquest canvi portaria el llibre a {size}, per sobre del límit de mida de {limit}. Elimineu fitxers o assentaments per alliberar espai, o milloreu el pla per augmentar el límit.",
    description:
      "The ledger's owner, where billing is shown: a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units, such as '100.4 MB' and '100 MB'",
  },
  "common.errors.ledgerSizeOwner": {
    message:
      "Aquest canvi portaria el llibre a {size}, per sobre del límit de mida de {limit}. Elimineu fitxers o assentaments per alliberar espai.",
    description:
      "The ledger's owner, where billing is hidden (inside the mobile app): a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.ledgerSizeOwnerPlan": {
    message:
      "Aquest canvi portaria el llibre a {size}, per sobre del límit de mida de {limit}. Eliminar fitxers o assentaments allibera espai; només el propietari del llibre pot augmentar el límit.",
    description:
      "A collaborator (or a reader not known to be the owner): a write refused because the ledger would grow past the size limit its owner's plan sets; no purchase is offered. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.entryMaybeSaved": {
    message:
      "Aquest assentament encara s'estava desant, així que potser ja és al vostre llibre. Comproveu el diari abans de tornar-lo a desar.",
    description:
      "Shown when an entry save was still in progress after every retry (w3-routine/m61)",
  },
  "common.errors.ledgerCreateUnconfirmed": {
    message:
      "El servidor no ha confirmat el llibre nou. Torneu a triar «Crear llibre»; no es crearà dues vegades.",
    description:
      "Shown when no answer came back to a new ledger, which may exist: creating it again opens it. Names the button of page.dashboard.createLedger",
  },
  "common.errors.conflict": {
    message:
      "Aquest canvi entra en conflicte amb l'estat actual. Actualitzeu la pàgina i torneu-ho a provar.",
    description:
      "Error shown when a change conflicts with current state (CONFLICT)",
  },
  "common.errors.rateLimited": {
    message: "Massa sol·licituds. Espereu un moment i torneu-ho a provar.",
    description: "Error shown when the user is rate limited (RATE_LIMITED)",
  },
  "common.errors.internal": {
    message:
      "Alguna cosa ha fallat per part nostra. Torneu-ho a provar més tard.",
    description:
      "Error shown for unexpected server errors (INTERNAL_SERVER_ERROR)",
  },
  "common.errors.serviceUnavailable": {
    message:
      "El servei no està disponible temporalment. Torneu-ho a provar d'aquí a poc.",
    description:
      "Error shown when a backing service is down (SERVICE_UNAVAILABLE)",
  },
  "common.errors.aiTokensUsed": {
    message: "Aquest intent ha gastat part dels tokens d'IA d'aquest mes.",
    description:
      "Follows the message of a failed AI request, such as a parse or a category suggestion, that the AI had answered, so it counts in the month's AI tokens",
  },
  "common.errors.resourceLimitReached": {
    message:
      "Heu arribat al límit del vostre pla. Milloreu el pla per continuar.",
    description:
      "Error shown when a plan resource limit is hit (RESOURCE_LIMIT_REACHED)",
  },
  "common.errors.operationNotAllowed": {
    message: "Aquesta acció no està permesa.",
    description:
      "Error shown when business rules forbid the action (OPERATION_NOT_ALLOWED)",
  },
  "common.errors.premiumRequired": {
    message: "Aquesta funció requereix una subscripció Premium.",
    description:
      "Error shown when a feature needs a premium plan (PREMIUM_REQUIRED)",
  },
  "common.errors.unbalanced": {
    message: "Els apunts no quadren. Ajusteu un import i torneu-ho a provar.",
    description:
      "Error shown when the ledger refuses a transaction whose postings do not balance (UNBALANCED)",
  },
  "common.errors.notConfigured": {
    message: "Aquesta funció no està configurada en aquest servidor.",
    description:
      "Lead-in shown before the server's own message and operator hint when the deployment has not configured a feature, such as the AI model or file storage (CONFIGURATION_ERROR)",
  },
  "common.writeLeftErrors": {
    message: "S'ha desat, però ara el llibre informa d'un error: {error}",
    description:
      "Warning after a write that succeeded but left the ledger with a new validation error; {error} is the first new error",
  },
  "common.viewErrors": {
    message: "Mostra els errors",
    description: "Action that opens the ledger's Errors page",
  },
  "common.errors.wouldBreakLedger": {
    message: "Això afegiria un error al vostre llibre: {detail}",
    description:
      "Error shown when the ledger refuses entries that would add bean-check errors; {detail} is the ledger’s own error text, e.g. Duplicate open directive for Assets:Cash (main.bean:74)",
  },
  "common.errors.network": {
    message:
      "Problema de connexió. Comproveu la connexió a internet i torneu-ho a provar.",
    description:
      "Error shown when the network request itself fails (offline, DNS)",
  },
  "common.errors.generic": {
    message: "Alguna cosa ha fallat. Torneu-ho a provar.",
    description: "Generic fallback error message for unrecognized errors",
  },
  "common.errorBoundary.title": {
    message: "Alguna cosa ha fallat",
    description: "Title of the error boundary fallback panel",
  },
  "common.errorBoundary.description": {
    message:
      "No s'ha pogut mostrar aquesta secció. La resta de la pàgina hauria de continuar funcionant.",
    description: "Body of the error boundary fallback panel",
  },
  "common.errorBoundary.updateTitle": {
    message: "Hi ha una versió nova disponible",
    description:
      "Title of the error boundary fallback when the page predates a deploy",
  },
  "common.errorBoundary.updateDescription": {
    message:
      "Aquesta pàgina s'ha actualitzat mentre la teníeu oberta. Torneu-la a carregar per continuar.",
    description:
      "Body of the error boundary fallback when the page predates a deploy",
  },
  "common.reloadPage": {
    message: "Torna a carregar la pàgina",
    description: "Button that reloads the whole page",
  },
  "common.copyCode": {
    message: "Copia el codi",
    description: "Aria label for the copy button on code blocks",
  },
  "common.copiedToClipboard": {
    message: "S'ha copiat al porta-retalls",
    description: "Toast after content was copied to the clipboard",
  },
  "common.copyFailed": {
    message: "No s'ha pogut copiar",
    description: "Toast when copying to the clipboard failed",
  },
  "common.outOfDateRefresh": {
    message: "Obsolet: feu clic per actualitzar",
    description: "Tooltip for refreshing a stale ledger",
  },
  "common.ledgerRefreshing": {
    message: "S’està actualitzant el llibre comptable…",
    description:
      "Notification after the reader starts refreshing a stale ledger",
  },
  "common.printoutOutOfDate": {
    message:
      "Aquesta impressió pot estar desactualitzada: no s’ha pogut actualitzar el llibre comptable.",
    description:
      "Line at the top of a printed ledger page or statement whose last refresh failed",
  },
  "common.view": {
    message: "Veure",
    description: "Accessible label for a view selector",
  },
  "common.today": {
    message: "Avui",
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
    message: "A",
    description: "Label for a destination branch or account",
  },
  "common.option": {
    message: "Opció",
    description: "Table heading for an option name",
  },
  "common.value": {
    message: "Valor",
    description: "Table heading for an option value",
  },
  "common.otherBalancesLabel": {
    message: "Tots els imports de {account}",
    description:
      "Accessible name for the control that reveals every non-primary commodity amount in a statement row. {account} is the account or summary row name.",
  },
  "common.showLess": {
    message: "Mostra'n menys",
    description:
      "Label that collapses a revealed list back to its compact form",
  },
  "common.moreCount": {
    message: "+{count} més",
    description: "Count of additional hidden items",
  },
  "common.hideCharts": {
    message: "Amaga els gràfics",
    description: "Accessible label for hiding report charts",
  },
  "common.showCharts": {
    message: "Mostra els gràfics",
    description: "Accessible label for showing report charts",
  },
  "component.combobox.useCustomValue": {
    message: 'Premeu Intro per utilitzar "{value}"',
    description: "Hint for accepting a custom combobox value",
  },
  "common.whatsNew": {
    message: "Novetats",
    description:
      "Section heading and header control label for product releases",
  },
  "common.whatsNewUnread_one": {
    message: "{count} novetat des de la vostra última visita",
    description:
      "Count of releases published since the user's last visit (singular, contains {count})",
  },
  "common.whatsNewUnread_many": {
    message: "{count} novetats des de la vostra última visita",
    description: "Unread release count (many plural form)",
  },
  "common.whatsNewUnread_other": {
    message: "{count} novetats des de la vostra última visita",
    description:
      "Count of releases published since the user's last visit (plural, contains {count})",
  },
  "common.whatsNewMarkRead": {
    message: "Marca-ho tot com a llegit",
    description: "Button that clears every unread release flag",
  },
  "common.whatsNewChangelog": {
    message: "Registre de canvis",
    description: "Link from the What's new block to the full changelog page",
  },
  "common.whatsNewUnreadFlag": {
    message: "No llegit",
    description:
      "Screen-reader label for the ! flag on a release the user has not seen",
  },
  "common.whatsNewReadFlag": {
    message: "Llegit",
    description:
      "Screen-reader label for the * flag on a release the user has seen",
  },
  "common.whatsNewExpand": {
    message: "Mostra les versions recents",
    description:
      "Aria label of the chevron that expands the collapsed What's new line",
  },
  "common.whatsNewCollapse": {
    message: "Amaga les versions recents",
    description:
      "Aria label of the chevron that collapses the expanded What's new block",
  },
  "common.whatsNewUnread": {
    message: "{count} novetats des de la vostra última visita",
    description:
      "Base key for plural selection; i18next picks the _one or _other variant",
  },
  "common.whatsNewUpToDate": {
    message: "Esteu al dia",
    description:
      "Description under the What's new heading when every release has been read",
  },
  "common.failedRenewal": {
    message:
      "No hem pogut cobrar {plan} a {card}. Actualitzeu-la abans del {date} per conservar {plan}.",
    description:
      "Banner while a renewal payment is past due: the card, the plan and the next retry date",
  },
  "common.failedRenewalUpdate": {
    message: "Actualitza el mètode de pagament",
    description: "Button that opens the billing portal to fix a failed renewal",
  },
  "common.failedRenewalYourCard": {
    message: "la vostra targeta",
    description: "Stands in for the card name when it is unknown",
  },
  "common.failedRenewalDismiss": {
    message: "Amaga de moment",
    description:
      "Accessible name of the button that hides the failed-renewal banner for this session",
  },
  "common.collapseSidebar": {
    message: "Replega la barra lateral",
    description:
      "Control at the bottom of the ledger sidebar that collapses it to its icon rail",
  },
  "common.expandSidebar": {
    message: "Desplega la barra lateral",
    description:
      "Control at the bottom of the ledger sidebar's icon rail that expands it to show its labels",
  },
  "common.openAccount.currencies": {
    message: "Monedes",
    description:
      "Label of the optional Open Account field naming the only commodities a new account may hold",
  },
  "common.openAccount.currenciesHint": {
    message:
      "Opcional. Les úniques monedes que pot tenir el compte, com ara USD o EUR, separades per comes. Deixeu-ho buit per permetre-les totes.",
    description:
      "Help under the Open Account currencies field; left empty, the account is opened without a currency constraint",
  },
  "common.openAccount.booking": {
    message: "Mètode de comptabilització",
    description:
      "Label of the optional Open Account select choosing how sales reduce the account's lots (Beancount's booking method)",
  },
  "common.openAccount.bookingDefault": {
    message: "Predeterminat del llibre",
    description:
      "Booking method choice that writes no method, so the ledger's own default applies",
  },
  "common.openAccount.bookingHint": {
    message: "Opcional. Com tria una venda quins lots redueix.",
    description: "Help under the Open Account booking method select",
  },
  // Sidebar labels for pages whose own catalog loads with the page (w1/m51).
  "plaid.sidebar.label": {
    message: "Sincronització bancària",
    description:
      "Main ledger sidebar nav label for the bank/Plaid page — a stable noun that covers both the not-yet-connected (connect a bank) and already-connected (review bank transactions) states, unlike an action phrase such as 'Connect Bank'",
  },
  "page.bql.query": {
    message: "Consulta",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.budget.budget": {
    message: "Pressupost",
    description: "Page title and label for the budget feature",
  },
  // Shared ledger-page and billing copy; the rest of userSettings loads with
  // the settings pages (w1/m51).
  "userSettings.invite": {
    message: "Convida",
    description: "Invite action button",
  },
  "userSettings.dangerZone": {
    message: "Zona perillosa",
    description: "Section title for dangerous account actions",
  },
  "userSettings.themeLight": {
    message: "Clar",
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
    message: "Fosc",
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
    message: "Setmanal",
    description: "Weekly frequency option",
  },
  "userSettings.manageOnGooglePlay": {
    message: "Gestiona a Google Play",
    description: "Link to Google Play's subscriptions page",
  },
  "userSettings.billing": {
    message: "Facturació",
    description: "Section header for billing management",
  },
  "userSettings.freePlan": {
    message: "Pla gratuït",
    description: "Display name for the free tier",
  },
  "userSettings.enterprisePlan": {
    message: "Empresa",
    description: "Display name for the enterprise tier",
  },
  "userSettings.featureAutomationIntegrations": {
    message: "Automatització i integracions avançades",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureMultiEntity": {
    message: "Consolidació de diverses entitats",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureOidcSso": {
    message: "Inici de sessió únic (SSO) amb OIDC",
    description:
      "Plan feature from the pricing table; OIDC and SSO stay as written",
  },
  "userSettings.featureAutomaticBackups": {
    message: "Còpies de seguretat automàtiques",
    description: "Plan feature from the pricing table",
  },
  "userSettings.deferredStartAppStore": {
    message:
      "El vostre pla de l’App Store acaba el {date}. Aquest pla comença llavors.",
    description: "A Stripe plan that starts when an App Store plan ends",
  },
  "userSettings.overlapGooglePlay": {
    message:
      "El vostre pla de Google Play continua fins al {date}, i aquest pla es cobra avui.",
    description:
      "A Stripe plan charged today beside a running Google Play plan",
  },
  "userSettings.deferredStartGooglePlay": {
    message:
      "El vostre pla de Google Play acaba el {date}. Aquest pla comença llavors.",
    description: "A Stripe plan that starts when a Google Play plan ends",
  },
  "userSettings.billedByAppStore": {
    message: "Facturat a través de l’App Store",
    description: "Billing source on the plan card: the App Store",
  },
  "userSettings.overlapAppStore": {
    message:
      "El vostre pla de l’App Store continua fins al {date}, i aquest pla es cobra avui.",
    description: "A Stripe plan charged today beside a running App Store plan",
  },
  "userSettings.billedByGooglePlay": {
    message: "Facturat a través de Google Play",
    description: "Billing source on the plan card: Google Play",
  },
  // Sidebar, Overview and plan copy; the rest of aiAgent loads with Ask AI
  // (w31-routine/760).
  "aiAgent.title": {
    message: "Pregunta a Beancount.io",
    description: "Title for AI chat feature",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "Pregunteu-me qualsevol cosa sobre aquest llibre major...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "Preguntar",
    description: "Button text to submit quick question",
  },
  "aiAgent.upgradeTitle": {
    message: "Queden pocs tokens d'IA",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message:
      "Tokens utilitzats aquest mes ({used} de {max}). Canvieu a un pla superior per obtenir-ne més.",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "Actualitzar",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "Premium",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "Creixement",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "Organització",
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
    message: "Afegir una entrada de diari nova",
    description: "Aria label for add new journal entry button",
  },
  "journal.balance": {
    message: "Balanç",
    description: "Balance entry type",
  },
  "journal.close": {
    message: "Tancar",
    description: "Close account entry type filter",
  },
  "journal.custom": {
    message: "Personalitzat",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "Mercaderia",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "Esdeveniment",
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
    message: "Document",
    description: "Document entry type filter",
  },
  "journal.entryNotFound": {
    message: "No s'ha trobat l'entrada a {ledgerName}",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "És possible que s'hagi editat o suprimit l'entrada. Quan s'edita una entrada, en canvia l'enllaç.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.journal": {
    message: "Diari",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.newEntry": {
    message: "Entrada nova",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "No s'han trobat monedes",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "No s'han trobat entrades de diari per als filtres actuals.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noNarrationsFound": {
    message: "No s'han trobat descripcions",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "No s'han trobat beneficiaris",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "Nota",
    description: "Note entry type",
  },
  "journal.open": {
    message: "Obrir",
    description: "Open account entry type filter",
  },
  "journal.pad": {
    message: "Emplenar",
    description: "Pad entry type filter",
  },
  "journal.price": {
    message: "Preu",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "Seleccionar compte...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "Seleccionar moneda...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "Seleccionar descripció...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "Seleccionar beneficiari...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.transaction": {
    message: "Transacció",
    description: "Singular form of transaction",
  },
  "journal.accountNotOpen": {
    message: "{account} no està obert en aquest llibre.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "Obre també {account} el {date}",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} es va tancar el {date}, abans d'aquest apunt.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} s'obre el {date}, després d'aquest apunt.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "{account} està obert només per a {currencies}, així que el llibre rebutjarà {currency}.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "page.accounts.account": {
    message: "Compte",
    description: "Table column header for account name",
  },
  "page.accounts.accountNeedsChild": {
    message: "Afegiu un nom després de {root}, com ara {example}.",
    description:
      "Validation error for a bare account root. {root} is the configured root and {example} is a valid full account name.",
  },
  "page.accounts.accountMustStartWith": {
    message: "El compte ha de començar amb un d'aquests: {prefixes}",
    description: "Validation error when account prefix is invalid",
  },
  "page.accounts.accountAlreadyOpen": {
    message: "{account} ja està obert (des del {date}).",
    description:
      "Validation error when the account to open is already open; {account} is the name, {date} its open date",
  },
  "page.accounts.accountAlreadyClosed": {
    message:
      "{account} es va tancar el {date}; Beancount no permet tornar-lo a obrir.",
    description:
      "Validation error when the account to open was opened and later closed; {account} is the name, {date} its close date",
  },
  "page.accounts.accountClosesLater": {
    message: "{account} ja està obert en aquest llibre i es tanca el {date}.",
    description:
      "Validation error for a duplicate account scheduled to close. {account} is the account name and {date} is its future close date.",
  },
  "page.accounts.accountNameRequired": {
    message: "El nom del compte és obligatori",
    description: "Validation error when account name field is empty",
  },
  "page.accounts.accountNameInvalid": {
    message:
      "Utilitzeu components de compte separats per dos punts, sense espais ni parts buides",
    description:
      "Validation error when the account name is not a complete Beancount account token",
  },
  "page.accounts.accountNameWhitespace": {
    message: "Els noms de compte no poden contenir espais.",
    description: "Validation error when the account name contains whitespace",
  },
  "page.accounts.accountNameEmptyComponent": {
    message:
      "Elimineu la part buida: sense «::» ni «:» al principi o al final.",
    description:
      "Validation error when the account name has an empty colon-separated part",
  },
  "page.accounts.accountNameComponentStart": {
    message:
      "Cada part ha de començar amb una lletra majúscula o un dígit del 0 al 9; «{component}» no ho fa (per exemple Assets:Bank).",
    description:
      "Validation error when a part does not start with an uppercase letter or digit; {component} is that part",
  },
  "page.accounts.accountNameFirstComponentStart": {
    message:
      "La part just després de {root} ha de començar amb una lletra majúscula o un dígit del 0 al 9; «{component}» no ho fa. Una part de més avall pot començar amb una lletra com 食, per exemple Expenses:Food:食物.",
    description:
      "Validation error when the part right after the root starts with a caseless or titlecase letter, which stock Beancount refuses there; {root} is the root and {component} that part",
  },
  "page.accounts.accountNameRoot": {
    message:
      "«{component}» no pot començar un nom de compte: feu servir una lletra majúscula seguida de lletres, dígits o guions, com ara Assets.",
    description:
      "Validation error when the account's root is not a capital letter followed by letters, digits or hyphens; {component} is the root",
  },
  "page.accounts.accountNameInvalidCharacter": {
    message: "«{component}» només pot contenir lletres, dígits i guions.",
    description:
      "Validation error when a part contains a character other than letters, digits and hyphens; {component} is that part",
  },
  "page.accounts.accounts": {
    message: "Comptes",
    description: "Page title for the accounts list page",
  },
  "page.accounts.allTypes": {
    message: "Tots els tipus",
    description: "Filter option to show all event types",
  },
  "page.accounts.closed": {
    message: "Tancada",
    description: "Badge text showing an account is closed",
  },
  "page.accounts.closes": {
    message: "Es tanca el",
    description: "Badge before an account's future close date",
  },
  "page.accounts.noAccountsFound": {
    message: "No s'han trobat comptes",
    description: "Empty state title when no accounts exist or match filters",
  },
  "page.accounts.searchAccounts": {
    message: "Cerca comptes...",
    description: "Placeholder text for accounts search input",
  },
  "page.accounts.type": {
    message: "Tipus",
    description: "Table column header for type",
  },
  "page.commodities.commodities": {
    message: "Productes",
    description: "Commodities/currencies view in ledger",
  },
  "page.documents.documents": {
    message: "Documents",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "Nom del fitxer",
    description: "Table column header for filename",
  },
  "page.errors.errors": {
    message: "Errors",
    description: "Errors in ledger file parsing",
  },
  "page.errors.line": {
    message: "Línia",
    description: "Table column header for line number",
  },
  "page.events.events": {
    message: "Esdeveniments",
    description: "Events in the ledger",
  },
  "page.holdings.holdings": {
    message: "Participacions",
    description: "Holdings/investments view in ledger",
  },
  "page.statistics.statistics": {
    message: "Estadístiques",
    description: "Statistics about the ledger",
  },
  "page.settings.makePublicTitle": {
    message: "Voleu fer públic aquest llibre?",
    description:
      "Title of the confirmation before a private ledger becomes public",
  },
  "page.settings.makePublicDescription": {
    message:
      "Qualsevol persona amb l'enllaç, i els cercadors, podran veure les transaccions, els saldos, els fitxers i l'historial complet de canvis d'aquest llibre, incloent-hi cada versió anterior de cada fitxer i el nom i el correu electrònic de l'autor de cada canvi.",
    description: "What becomes visible when a private ledger is made public",
  },
  "page.settings.makePublic": {
    message: "Fes-lo públic",
    description: "Button that confirms making a private ledger public",
  },

  "common.earlierSaveTitle": {
    message:
      "Un desament anterior d'aquest assentament potser ja és al vostre llibre",
    description:
      "Title of the question in New Entry when the entry was not saved, because an earlier save of it, perhaps with other content, got no answer and may be in the ledger",
  },
  "common.earlierSaveDescription": {
    message:
      "Aquesta vegada no s'ha desat res. Si el diari mostra l'assentament, corregiu-lo allà. Si no el mostra, torneu a desar d'aquí a un minut o deseu-lo com un altre assentament.",
    description:
      "Follows common.earlierSaveTitle. The link common.earlierSaveJournal and the button common.saveAsAnother follow; the form's own button saves again",
  },
  "common.earlierSaveJournal": {
    message: "Veure el diari",
    description:
      "Link in the question of common.earlierSaveTitle that opens the Journal on the day of that earlier save, in a new tab",
  },
  "common.saveAsAnother": {
    message: "Desa com un altre assentament",
    description:
      "Button that saves the entry as one of its own, next to the earlier one",
  },
};

export default caCommon;
