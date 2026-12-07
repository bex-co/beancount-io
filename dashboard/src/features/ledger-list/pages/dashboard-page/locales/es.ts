export interface TranslationEntry {
  message: string;
  description: string;
}

const esDashboardPage: Record<string, TranslationEntry> = {
  "page.dashboard.createLedger": {
    message: "Crear libro mayor",
    description: "Button to create new ledger",
  },
  "page.dashboard.createNewLedger": {
    message: "Crear nuevo libro mayor",
    description: "Dialog title for creating ledger",
  },
  "page.dashboard.createNewLedgerDescription": {
    message:
      "Crea un nuevo libro mayor de Beancount para comenzar a administrar tus finanzas.",
    description: "Description in create ledger dialog",
  },
  "page.dashboard.dashboard": {
    message: "Panel",
    description: "Dashboard page title shown in sidebar header",
  },
  "page.dashboard.goToDashboard": {
    message: "Ir al panel",
    description:
      "Aria label for the home/logo button navigating to the dashboard",
  },
  "page.dashboard.deleteLedger": {
    message: "Eliminar libro",
    description: "Button tooltip or action for deleting ledger",
  },
  "page.dashboard.deleteLedgerConfirm": {
    message:
      '¿Estás seguro de que quieres eliminar "{name}"? Esta acción no se puede deshacer.',
    description:
      "Confirmation message for ledger deletion (contains {name} placeholder)",
  },
  "page.dashboard.deleting": {
    message: "Eliminando...",
    description: "Button state while deleting",
  },
  "page.dashboard.descriptionOptional": {
    message: "Descripción (opcional)",
    description: "Description field label with optional indicator",
  },
  "page.dashboard.editLedger": {
    message: "Editar libro",
    description: "Button tooltip for editing ledger",
  },
  "page.dashboard.editLedgerSettings": {
    message: "Editar configuración del libro",
    description: "Dialog title for editing ledger",
  },
  "page.dashboard.enterDescription": {
    message: "Ingresa la descripción",
    description: "Placeholder for description input",
  },
  "page.dashboard.enterLedgerName": {
    message: "Ingresa el nombre del libro mayor",
    description: "Placeholder for ledger name input",
  },
  "page.dashboard.failedToLoadLedgers": {
    message: "Error al cargar el libro mayors",
    description: "Error title when ledgers fail to load",
  },
  "page.dashboard.feedError": {
    message: "Error al cargar el feed",
    description: "Error message when feed fails to load",
  },
  "page.dashboard.ledgerCreatedSuccess": {
    message: "Libro mayor creado exitosamente",
    description: "Toast notification when ledger created",
  },
  "page.dashboard.ledgerDeletedSuccess": {
    message: "Libro mayor eliminado exitosamente",
    description: "Toast notification when ledger deleted",
  },
  "page.dashboard.ledgerLimitReached": {
    message:
      "Has alcanzado tu límite de libros. Actualiza para crear más libros.",
    description: "Tooltip shown when save button is disabled due to limit",
  },
  "page.dashboard.ledgerName": {
    message: "Nombre del libro mayor",
    description: "Form label for ledger name field",
  },
  "page.dashboard.ledgerSettingsFor": {
    message: "Configuración de {ledger}",
    description:
      "Accessible name and tooltip for a ledger's settings menu; {ledger} is its displayed name",
  },
  "page.dashboard.ledgerUpdatedSuccess": {
    message: "Libro mayor actualizado exitosamente",
    description: "Toast notification when ledger updated",
  },
  "page.dashboard.loadingLedgers": {
    message: "Cargando libros mayores...",
    description: "Message shown while loading ledgers",
  },
  "page.dashboard.manageLedgers": {
    message: "Administra tus libros mayores de Beancount",
    description: "Description of ledger management",
  },
  "page.dashboard.nameInvalid": {
    message:
      "Usa al menos una letra latina (A–Z) o un dígito: el nombre se convierte en la dirección web del libro.",
    description: "Validation error when name contains only special characters",
  },
  "page.dashboard.nameMaxLength": {
    message:
      "El nombre puede tener como máximo 100 caracteres en la dirección web",
    description: "Validation error when name exceeds limit",
  },
  "page.dashboard.descriptionMaxLength": {
    message: "La descripción puede tener como máximo 2048 caracteres.",
    description:
      "Form validation for a ledger description past the service's 2048-character limit",
  },
  "page.dashboard.nameRequired": {
    message: "El nombre es obligatorio",
    description: "Validation error when name is missing",
  },
  "page.dashboard.noLedgersFound": {
    message: "No se encontraron libros mayores",
    description: "Message when user has no ledgers",
  },
  "page.dashboard.noLedgersDescription": {
    message:
      "Crea tu primer libro mayor para comenzar a hacer un seguimiento de tus finanzas.",
    description:
      "Empty state description prompting the user to create their first ledger",
  },
  "page.dashboard.private": {
    message: "Privado",
    description: "Privacy status: private/not public",
  },
  "page.dashboard.privateAccess": {
    message: "Solo tú y los colaboradores pueden acceder",
    description: "Description of private access level",
  },
  "page.dashboard.public": {
    message: "Público",
    description: "Privacy status: public/visible to all",
  },
  "page.dashboard.publicWarning": {
    message: "Cualquiera con el enlace puede ver tus datos financieros",
    description: "Warning about public access level",
  },
  "page.dashboard.repositoryName": {
    message: "Nombre del repositorio",
    description: "Label for the slugified repository name preview",
  },
  "page.dashboard.retry": {
    message: "Reintentar",
    description: "Button to retry failed operation",
  },
  "page.dashboard.searchLedgers": {
    message: "Buscar libros mayores...",
    description: "Placeholder for ledger search input",
  },
  "page.dashboard.selectLedger": {
    message: "Selecciona un libro mayor",
    description: "Accessible name for the ledger selection dialog",
  },
  "page.dashboard.ledgerList": {
    message: "Libros mayores",
    description:
      "Accessible name of the list of ledgers under the ledger switcher's search field",
  },
  "page.dashboard.switchLedgerFrom": {
    message: "{ledger} — cambiar de libro mayor",
    description:
      "Accessible name for the ledger switcher, starting with the visible ledger name ({ledger})",
  },
  "page.dashboard.showMore": {
    message: "Mostrar más",
    description: "Button text to load more feed items",
  },
  "page.dashboard.updateLedgerDetails": {
    message: "Actualiza los detalles de tu libro mayor.",
    description: "Description in edit ledger dialog",
  },
  "page.dashboard.yourLedgers": {
    message: "Tus libros mayores",
    description: "Section title for user's ledgers list",
  },
  "page.dashboard.goToAccount": {
    message: "Ir a la cuenta de {owner}",
    description: "Tooltip for navigating to owner's account page",
  },
  "page.dashboard.activity": {
    message: "Actividad",
    description:
      "Heading of the user's ledger activity feed on the dashboard home",
  },
  "page.dashboard.activityEmpty": {
    message: "Los cambios en tus libros aparecen aquí.",
    description:
      "Empty state of the activity feed when the user has no ledger commits yet",
  },
  "page.dashboard.activityDescription": {
    message: "Cambios en todos los libros que puedes ver",
    description: "Description under the Activity heading on the dashboard home",
  },
  "page.dashboard.activityRefreshFailed": {
    message:
      "No se pudo actualizar la actividad. Se muestra la que se cargó antes.",
    description:
      "Notice above the activity cards when refreshing them failed; the cards shown are from an earlier load",
  },
};

export default esDashboardPage;
