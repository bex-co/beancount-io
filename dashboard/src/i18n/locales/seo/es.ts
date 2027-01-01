export interface TranslationEntry {
  message: string;
  description: string;
}

const esSeo: Record<string, TranslationEntry> = {
  "seo.authCallback.description": {
    message: "Completando tu inicio de sesión en Beancount.",
    description: "Auth callback page meta description",
  },
  "seo.authCallback.title": {
    message: "Iniciando sesión",
    description: "Auth callback page title",
  },
  "seo.deviceAuth.description": {
    message: "Autoriza el acceso de la CLI a tu cuenta de Beancount.",
    description: "Device auth page meta description",
  },
  "seo.deviceAuth.title": {
    message: "Autorizar acceso de la CLI",
    description: "Device auth page title",
  },
  "seo.dashboard.description": {
    message:
      "Tu panel de control de Beancount. Accede a tus libros contables y gestiona tus datos financieros.",
    description: "Dashboard page meta description",
  },
  "seo.dashboard.title": {
    message: "Panel de control",
    description: "Dashboard page title",
  },
  "seo.error.description": {
    message:
      "Se produjo un error al cargar esta página. Por favor, inténtalo de nuevo o vuelve a la página principal.",
    description: "Error page meta description",
  },
  "seo.error.title": {
    message: "Error",
    description: "Error page title",
  },
  "seo.forgotPassword.description": {
    message:
      "Restablece tu contraseña de Beancount.io de forma segura. Te enviaremos un enlace único y volverás a tus libros.",
    description: "Forgot password page meta description",
  },
  "seo.forgotPassword.title": {
    message: "Restablecer contraseña de Beancount — Acceso seguro",
    description: "Forgot password page title",
  },
  "seo.home.description": {
    message:
      "Contabilidad profesional en texto plano con Beancount. Realiza seguimiento de finanzas, gestiona libros contables y genera informes con contabilidad potente, precisa y auditable.",
    description: "Home page meta description",
  },
  "seo.home.title": {
    message: "Beancount Dashboard - Contabilidad en texto plano",
    description: "Home page title",
  },
  "seo.ledgerAccount.description": {
    message:
      "Detalles de cuenta e historial de transacciones de {accountName} en {ledgerName}.",
    description: "Account detail page meta description",
  },
  "seo.ledgerAccount.title": {
    message: "{accountName} - {ledgerName}",
    description: "Account detail page title with account and ledger name",
  },
  "seo.ledgerAccounts.description": {
    message:
      "Todas las cuentas de {ledgerName}. Explora el plan de cuentas y abre el diario de cualquier cuenta.",
    description: "Accounts list page meta description",
  },
  "seo.ledgerAccounts.title": {
    message: "Cuentas - {ledgerName}",
    description: "Accounts list page title with ledger name",
  },
  "seo.ledgerBudget.description": {
    message:
      "Objetivos de presupuesto y gasto de {ledgerName}. Compara presupuestos con valores reales por cuenta y periodo.",
    description: "Budget page meta description",
  },
  "seo.ledgerBudget.title": {
    message: "Presupuesto - {ledgerName}",
    description: "Budget page title with ledger name",
  },
  "seo.ledgerAsk.description": {
    message:
      "Haz preguntas sobre los datos financieros de {ledgerName} usando IA. Analiza transacciones, explora saldos de cuentas, comprende tendencias y obtén información contable instantánea.",
    description: "Ask AI page meta description for SEO",
  },
  "seo.ledgerAsk.title": {
    message: "Preguntar sobre {ledgerName} - Asistente financiero IA",
    description: "Ask AI page title with ledger name for SEO",
  },
  "seo.ledgerBalanceSheet.description": {
    message:
      "Informe de balance general de {ledgerName}. Ve activos, pasivos y patrimonio de un vistazo.",
    description: "Balance sheet page meta description",
  },
  "seo.ledgerBalanceSheet.title": {
    message: "Balance general - {ledgerName}",
    description: "Balance sheet page title with ledger name",
  },
  "seo.ledgerCashFlow.description": {
    message:
      "Estado de flujo de efectivo de {ledgerName}. Sigue los movimientos de efectivo operativos, de inversión y de financiación a lo largo del tiempo.",
    description: "Cash flow page meta description",
  },
  "seo.ledgerCashFlow.title": {
    message: "Flujo de caja - {ledgerName}",
    description: "Cash flow page title with ledger name",
  },
  "seo.ledgerCommodities.description": {
    message:
      "Lista de productos y precios de {ledgerName}. Realiza seguimiento de monedas, acciones y otros activos.",
    description: "Commodities page meta description",
  },
  "seo.ledgerCommodities.title": {
    message: "Productos - {ledgerName}",
    description: "Commodities page title with ledger name",
  },
  "seo.ledgerCommits.description": {
    message:
      "Ver historial de commits y control de versiones de {ledgerName}. Seguimiento de cambios en tus archivos de libro mayor.",
    description: "Commits page meta description with ledger name",
  },
  "seo.ledgerCommits.title": {
    message: "Commits - {ledgerName}",
    description: "Commits page title with ledger name",
  },
  "seo.ledgerCommit.description": {
    message:
      "Cambios en el commit {shortSha} de {ledgerName}. Revisa los archivos modificados y las diferencias.",
    description: "Commit detail page meta description",
  },
  "seo.ledgerCommit.title": {
    message: "Commit {shortSha} - {ledgerName}",
    description: "Commit detail page title with short hash and ledger name",
  },

  "seo.ledgerEntry.description": {
    message:
      "Abre un asiento compartido en {ledgerName}. Muestra el contexto de origen autorizado.",
    description:
      "Entry page meta description — generic; never include entry source",
  },
  "seo.ledgerEntry.title": {
    message: "Asiento - {ledgerName}",
    description: "Entry page title with ledger name only",
  },

  "seo.ledgerDocuments.description": {
    message:
      "Adjuntos de documentos y recibos de {ledgerName}. Organiza archivos de respaldo para tus transacciones.",
    description: "Documents page meta description",
  },
  "seo.ledgerDocuments.title": {
    message: "Documentos - {ledgerName}",
    description: "Documents page title with ledger name",
  },
  "seo.ledgerErrors.description": {
    message:
      "Errores de validación y advertencias de {ledgerName}. Revisa y corrige problemas en tu libro contable.",
    description: "Errors page meta description",
  },
  "seo.ledgerErrors.title": {
    message: "Errores - {ledgerName}",
    description: "Errors page title with ledger name",
  },
  "seo.ledgerEvents.description": {
    message:
      "Línea de tiempo de eventos de {ledgerName}. Realiza seguimiento de eventos financieros importantes e hitos.",
    description: "Events page meta description",
  },
  "seo.ledgerEvents.title": {
    message: "Eventos - {ledgerName}",
    description: "Events page title with ledger name",
  },
  "seo.ledgerFiles.description": {
    message: "Explora los archivos contables de Beancount de {ledgerName}.",
    description: "Ledger file browser meta description",
  },
  "seo.ledgerFiles.title": {
    message: "Archivos - {ledgerName}",
    description: "File editor page title with ledger name",
  },
  "seo.ledgerFilesCreate.description": {
    message:
      "Crea un nuevo archivo en {ledgerName}. Agrega cuentas, transacciones u otras entradas de Beancount.",
    description: "Create file page meta description",
  },
  "seo.ledgerFilesCreate.title": {
    message: "Crear archivo - {ledgerName}",
    description: "Create file page title with ledger name",
  },
  "seo.ledgerFilesUpload.description": {
    message:
      "Sube archivos a {ledgerName}. Importa archivos o documentos de Beancount existentes.",
    description: "Upload files page meta description",
  },
  "seo.ledgerFilesUpload.title": {
    message: "Subir archivos - {ledgerName}",
    description: "Upload files page title with ledger name",
  },
  "seo.ledgerGallery.description": {
    message:
      "Explora ejemplos y plantillas públicas de libros contables de Beancount. Encuentra inspiración para tu propia configuración de seguimiento financiero.",
    description: "Ledger gallery page meta description",
  },
  "seo.ledgerGallery.title": {
    message: "Galería de libros contables",
    description: "Ledger gallery page title",
  },
  "seo.ledgerHoldings.description": {
    message:
      "Tenencias de inversión y cartera de {ledgerName}. Ve posiciones actuales y valoraciones.",
    description: "Holdings page meta description",
  },
  "seo.ledgerHoldings.title": {
    message: "Tenencias - {ledgerName}",
    description: "Holdings page title with ledger name",
  },
  "seo.ledgerImport.description": {
    message:
      "Importa transacciones a {ledgerName} desde CSV, PDF, OFX o imágenes. Análisis con IA para extractos bancarios y recibos.",
    description: "Import page meta description",
  },
  "seo.ledgerImport.title": {
    message: "Importación inteligente - {ledgerName}",
    description: "Import page title with ledger name",
  },
  "seo.ledgerIncomeStatement.description": {
    message:
      "Informe de estado de resultados de {ledgerName}. Realiza seguimiento de ingresos, gastos e ingreso neto a lo largo del tiempo.",
    description: "Income statement page meta description",
  },
  "seo.ledgerIncomeStatement.title": {
    message: "Estado de resultados - {ledgerName}",
    description: "Income statement page title with ledger name",
  },
  "seo.ledgerJournal.description": {
    message:
      "Diario de transacciones de {ledgerName}. Ve, busca y filtra todas tus entradas contables.",
    description: "Journal page meta description",
  },
  "seo.ledgerJournal.title": {
    message: "Diario - {ledgerName}",
    description: "Journal page title with ledger name",
  },
  "seo.ledgerOverview.description": {
    message:
      "Resumen financiero e informes de {ledgerName}. Ve patrimonio neto, ingresos, gastos y saldos de cuentas.",
    description: "Ledger overview page meta description",
  },
  "seo.ledgerOverview.title": {
    message: "Vista general - {ledgerName}",
    description: "Ledger overview page title with ledger name",
  },
  "seo.ledgerPullRequest.description": {
    message:
      "Revisar cambios de solicitud de extracción para {ledgerName}. Aprobar o rechazar modificaciones propuestas a tu libro mayor.",
    description: "Pull request page meta description",
  },
  "seo.ledgerPullRequest.title": {
    message: "Solicitud de fusión #{prNumber} - {ledgerName}",
    description: "Pull request page title with PR number and ledger name",
  },
  "seo.plaidSettings.description": {
    message:
      "Conecta cuentas bancarias a {ledgerName} usando Plaid. Importa transacciones automáticamente y sincroniza datos financieros.",
    description: "Plaid settings page meta description",
  },
  "seo.plaidSettings.title": {
    message: "Cuentas conectadas - {ledgerName}",
    description: "Plaid settings page title with ledger name",
  },
  "seo.plaidConnections.description": {
    message:
      "Administra las cuentas bancarias conectadas de {ledgerName} — vincula nuevos bancos, actualiza las asignaciones de cuentas, sincroniza o desconecta.",
    description: "Plaid connections management page meta description",
  },
  "seo.plaidConnections.title": {
    message: "Administrar conexiones bancarias - {ledgerName}",
    description: "Plaid connections management page title with ledger name",
  },
  "seo.ledgerReceipt.description": {
    message:
      "Sube una imagen o un PDF de un recibo para registrar una transacción en tu libro — {ledgerName}",
    description: "Upload Receipt page meta description",
  },
  "seo.ledgerReceipt.title": {
    message: "Subir recibo - {ledgerName}",
    description: "Upload Receipt page title with ledger name",
  },
  "seo.ledgerQuery.description": {
    message:
      "Consulta {ledgerName} con sintaxis BQL. Ejecuta consultas personalizadas y analiza tus datos financieros.",
    description: "BQL query page meta description",
  },
  "seo.ledgerQuery.title": {
    message: "Consulta BQL - {ledgerName}",
    description: "BQL query page title with ledger name",
  },
  "seo.ledgerSettings.description": {
    message:
      "Configura ajustes del libro {ledgerName}. Gestiona preferencias, acceso y opciones del libro contable.",
    description: "Ledger settings page meta description",
  },
  "seo.ledgerSettings.title": {
    message: "Configuración del libro - {ledgerName}",
    description: "Ledger settings page title with ledger name",
  },
  "seo.ledgerStatistics.description": {
    message:
      "Análisis estadístico de {ledgerName}. Ve métricas, tendencias e información de tus datos financieros.",
    description: "Statistics page meta description",
  },
  "seo.ledgerStatistics.title": {
    message: "Estadísticas - {ledgerName}",
    description: "Statistics page title with ledger name",
  },
  "seo.ledgerTrialBalance.description": {
    message:
      "Informe de balance de comprobación de {ledgerName}. Verifica la igualdad de débitos y créditos en tus cuentas.",
    description: "Trial balance page meta description",
  },
  "seo.ledgerTrialBalance.title": {
    message: "Balance de comprobación - {ledgerName}",
    description: "Trial balance page title with ledger name",
  },
  "seo.login.description": {
    message:
      "Inicia sesión en Beancount.io — contabilidad en texto plano de código abierto con Git. Gestiona libros, importa bancos y mantén tus libros auditables.",
    description: "Login page meta description",
  },
  "seo.login.title": {
    message: "Iniciar sesión en Beancount — Contabilidad en texto plano gratis",
    description: "Login page title",
  },
  "seo.logout.description": {
    message: "Cerrando sesión de tu cuenta de Beancount.",
    description: "Logout page meta description",
  },
  "seo.logout.title": {
    message: "Cerrar sesión",
    description: "Logout page title",
  },
  "seo.notFound.description": {
    message:
      "La página que buscas no existe. Es posible que haya sido movida o eliminada.",
    description: "404 page meta description",
  },
  "seo.notFound.title": {
    message: "Página no encontrada",
    description: "404 page title",
  },
  "seo.resetPassword.description": {
    message: "Crea una nueva contraseña para tu cuenta de Beancount.",
    description: "Reset password page meta description",
  },
  "seo.resetPassword.title": {
    message: "Restablecer contraseña",
    description: "Reset password page title",
  },
  "seo.settingsGeneral.description": {
    message:
      "Actualiza tu información de perfil, preferencias de idioma y configuración general de la cuenta.",
    description: "General settings page meta description",
  },
  "seo.settingsGeneral.title": {
    message: "Configuración general",
    description: "General settings page title",
  },
  "seo.settingsSshKeys.description": {
    message:
      "Gestiona las claves SSH para acceso seguro a tus libros contables de Beancount a través de Git.",
    description: "SSH keys settings page meta description",
  },
  "seo.settingsSshKeys.title": {
    message: "Claves SSH",
    description: "SSH keys settings page title",
  },
  "seo.settingsDangerZone.title": {
    message: "Zona de peligro",
    description: "Danger zone settings page title",
  },
  "seo.settingsDangerZone.description": {
    message:
      "Gestiona acciones destructivas de la cuenta como eliminar permanentemente tu cuenta y todos los datos.",
    description: "Danger zone settings page meta description",
  },
  "seo.signUp.description": {
    message:
      "Crea tu cuenta gratuita de Beancount.io. Sigue tus finanzas con libros en texto plano, informes Fava, importación bancaria y control de versiones — sin permanencia.",
    description: "Sign up page meta description",
  },
  "seo.signUp.title": {
    message: "Crear cuenta gratuita de Beancount — Contabilidad con Git",
    description: "Sign up page title",
  },
  "seo.signUpOtp.description": {
    message:
      "Verifica tu dirección de correo electrónico para completar el registro de tu cuenta de Beancount.",
    description: "OTP verification page meta description",
  },
  "seo.signUpOtp.title": {
    message: "Verificar correo",
    description: "OTP verification page title",
  },
  "seo.welcome.description": {
    message:
      "¡Bienvenido a Beancount! Comienza con la contabilidad en texto plano y la gestión financiera.",
    description: "Welcome page meta description",
  },
  "seo.welcome.title": {
    message: "Bienvenido",
    description: "Welcome page title",
  },
  "seo.userProfile.title": {
    message: "{username} - Perfil de usuario",
    description: "SEO title for user profile page",
  },
  "seo.userProfile.description": {
    message:
      "Ve el perfil, los libros y la actividad de {username} en beancount.io.",
    description: "SEO description for user profile page",
  },
};

export default esSeo;
