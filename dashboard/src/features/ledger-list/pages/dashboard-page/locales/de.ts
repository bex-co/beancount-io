export interface TranslationEntry {
  message: string;
  description: string;
}

const deDashboardPage: Record<string, TranslationEntry> = {
  "page.dashboard.createLedger": {
    message: "Hauptbuch erstellen",
    description: "Button to create new ledger",
  },
  "page.dashboard.createNewLedger": {
    message: "Neues Hauptbuch erstellen",
    description: "Dialog title for creating ledger",
  },
  "page.dashboard.createNewLedgerDescription": {
    message:
      "Erstellen Sie ein neues Beancount-Hauptbuch, um mit der Verwaltung Ihrer Finanzen zu beginnen.",
    description: "Description in create ledger dialog",
  },
  "page.dashboard.dashboard": {
    message: "Dashboard",
    description: "Dashboard page title shown in sidebar header",
  },
  "page.dashboard.goToDashboard": {
    message: "Zum Dashboard",
    description:
      "Aria label for the home/logo button navigating to the dashboard",
  },
  "page.dashboard.deleteLedger": {
    message: "Hauptbuch löschen",
    description: "Button tooltip or action for deleting ledger",
  },
  "page.dashboard.deleteLedgerConfirm": {
    message:
      'Sind Sie sicher, dass Sie "{name}" löschen möchten? Diese Aktion kann nicht rückgängig gemacht werden.',
    description:
      "Confirmation message for ledger deletion (contains {name} placeholder)",
  },
  "page.dashboard.deleting": {
    message: "Wird gelöscht...",
    description: "Button state while deleting",
  },
  "page.dashboard.descriptionOptional": {
    message: "Beschreibung (optional)",
    description: "Description field label with optional indicator",
  },
  "page.dashboard.editLedger": {
    message: "Hauptbuch bearbeiten",
    description: "Button tooltip for editing ledger",
  },
  "page.dashboard.editLedgerSettings": {
    message: "Hauptbuch-Einstellungen bearbeiten",
    description: "Dialog title for editing ledger",
  },
  "page.dashboard.enterDescription": {
    message: "Beschreibung eingeben",
    description: "Placeholder for description input",
  },
  "page.dashboard.enterLedgerName": {
    message: "Hauptbuchname eingeben",
    description: "Placeholder for ledger name input",
  },
  "page.dashboard.failedToLoadLedgers": {
    message: "Laden der Hauptbücher fehlgeschlagen",
    description: "Error title when ledgers fail to load",
  },
  "page.dashboard.feedError": {
    message: "Fehler beim Laden des Feeds",
    description: "Error message when feed fails to load",
  },
  "page.dashboard.ledgerCreatedSuccess": {
    message: "Hauptbuch erfolgreich erstellt",
    description: "Toast notification when ledger created",
  },
  "page.dashboard.ledgerDeletedSuccess": {
    message: "Hauptbuch erfolgreich gelöscht",
    description: "Toast notification when ledger deleted",
  },
  "page.dashboard.ledgerLimitReached": {
    message:
      "Sie haben Ihr Hauptbuch-Limit erreicht. Upgraden Sie, um weitere Hauptbücher zu erstellen.",
    description: "Tooltip shown when save button is disabled due to limit",
  },
  "page.dashboard.ledgerName": {
    message: "Hauptbuchname",
    description: "Form label for ledger name field",
  },
  "page.dashboard.ledgerSettingsFor": {
    message: "Einstellungen für {ledger}",
    description:
      "Accessible name and tooltip for a ledger's settings menu; {ledger} is its displayed name",
  },
  "page.dashboard.ledgerUpdatedSuccess": {
    message: "Hauptbuch erfolgreich aktualisiert",
    description: "Toast notification when ledger updated",
  },
  "page.dashboard.loadingLedgers": {
    message: "Hauptbücher werden geladen...",
    description: "Message shown while loading ledgers",
  },
  "page.dashboard.manageLedgers": {
    message: "Verwalten Sie Ihre Beancount-Hauptbücher",
    description: "Description of ledger management",
  },
  "page.dashboard.nameInvalid": {
    message:
      "Verwenden Sie mindestens einen lateinischen Buchstaben (A–Z) oder eine Ziffer: Der Name wird zur Webadresse des Buches.",
    description: "Validation error when name contains only special characters",
  },
  "page.dashboard.nameMaxLength": {
    message: "Der Name darf in der Webadresse höchstens 100 Zeichen lang sein",
    description: "Validation error when name exceeds limit",
  },
  "page.dashboard.descriptionMaxLength": {
    message: "Die Beschreibung darf höchstens 2048 Zeichen lang sein.",
    description:
      "Form validation for a ledger description past the service's 2048-character limit",
  },
  "page.dashboard.nameRequired": {
    message: "Name ist erforderlich",
    description: "Validation error when name is missing",
  },
  "page.dashboard.noLedgersFound": {
    message: "Keine Hauptbücher gefunden",
    description: "Message when user has no ledgers",
  },
  "page.dashboard.noLedgersDescription": {
    message:
      "Erstellen Sie Ihr erstes Hauptbuch, um Ihre Finanzen zu verfolgen.",
    description:
      "Empty state description prompting the user to create their first ledger",
  },
  "page.dashboard.private": {
    message: "Privat",
    description: "Privacy status: private/not public",
  },
  "page.dashboard.privateAccess": {
    message: "Nur Sie und Mitarbeiter haben Zugriff",
    description: "Description of private access level",
  },
  "page.dashboard.public": {
    message: "Öffentlich",
    description: "Privacy status: public/visible to all",
  },
  "page.dashboard.publicWarning": {
    message: "Jeder mit dem Link kann Ihre Finanzdaten einsehen",
    description: "Warning about public access level",
  },
  "page.dashboard.repositoryName": {
    message: "Repository-Name",
    description: "Label for the slugified repository name preview",
  },
  "page.dashboard.retry": {
    message: "Erneut versuchen",
    description: "Button to retry failed operation",
  },
  "page.dashboard.searchLedgers": {
    message: "Hauptbücher durchsuchen...",
    description: "Placeholder for ledger search input",
  },
  "page.dashboard.selectLedger": {
    message: "Hauptbuch auswählen",
    description: "Accessible name for the ledger selection dialog",
  },
  "page.dashboard.ledgerList": {
    message: "Hauptbücher",
    description:
      "Accessible name of the list of ledgers under the ledger switcher's search field",
  },
  "page.dashboard.switchLedgerFrom": {
    message: "{ledger} — Hauptbuch wechseln",
    description:
      "Accessible name for the ledger switcher, starting with the visible ledger name ({ledger})",
  },
  "page.dashboard.showMore": {
    message: "Mehr anzeigen",
    description: "Button text to load more feed items",
  },
  "page.dashboard.updateLedgerDetails": {
    message: "Aktualisieren Sie die Details Ihres Hauptbuchs.",
    description: "Description in edit ledger dialog",
  },
  "page.dashboard.yourLedgers": {
    message: "Ihre Hauptbücher",
    description: "Section title for user's ledgers list",
  },
  "page.dashboard.goToAccount": {
    message: "Zum Konto von {owner}",
    description: "Tooltip for navigating to owner's account page",
  },
  "page.dashboard.activity": {
    message: "Aktivität",
    description:
      "Heading of the user's ledger activity feed on the dashboard home",
  },
  "page.dashboard.activityEmpty": {
    message: "Änderungen an Ihren Büchern erscheinen hier.",
    description:
      "Empty state of the activity feed when the user has no ledger commits yet",
  },
  "page.dashboard.activityDescription": {
    message: "Änderungen in allen Büchern, die Sie sehen können",
    description: "Description under the Activity heading on the dashboard home",
  },
  "page.dashboard.activityRefreshFailed": {
    message:
      "Aktivität konnte nicht aktualisiert werden. Angezeigt wird der zuvor geladene Stand.",
    description:
      "Notice above the activity cards when refreshing them failed; the cards shown are from an earlier load",
  },
};

export default deDashboardPage;
