export interface TranslationEntry {
  message: string;
  description: string;
}

const nlDashboardPage: Record<string, TranslationEntry> = {
  "page.dashboard.createLedger": {
    message: "Grootboek aanmaken",
    description: "Button to create new ledger",
  },
  "page.dashboard.createNewLedger": {
    message: "Nieuw grootboek aanmaken",
    description: "Dialog title for creating ledger",
  },
  "page.dashboard.createNewLedgerDescription": {
    message:
      "Maak een nieuw Beancount grootboek aan om je financiën te beheren.",
    description: "Description in create ledger dialog",
  },
  "page.dashboard.dashboard": {
    message: "Dashboard",
    description: "Dashboard page title shown in sidebar header",
  },
  "page.dashboard.goToDashboard": {
    message: "Naar het dashboard",
    description:
      "Aria label for the home/logo button navigating to the dashboard",
  },
  "page.dashboard.deleteLedger": {
    message: "Grootboek verwijderen",
    description: "Button tooltip or action for deleting ledger",
  },
  "page.dashboard.deleteLedgerConfirm": {
    message:
      'Weet je zeker dat je "{name}" wilt verwijderen? Deze actie kan niet ongedaan gemaakt worden.',
    description:
      "Confirmation message for ledger deletion (contains {name} placeholder)",
  },
  "page.dashboard.deleting": {
    message: "Verwijderen...",
    description: "Button state while deleting",
  },
  "page.dashboard.descriptionOptional": {
    message: "Beschrijving (optioneel)",
    description: "Description field label with optional indicator",
  },
  "page.dashboard.editLedger": {
    message: "Grootboek bewerken",
    description: "Button tooltip for editing ledger",
  },
  "page.dashboard.editLedgerSettings": {
    message: "Grootboekinstellingen bewerken",
    description: "Dialog title for editing ledger",
  },
  "page.dashboard.enterDescription": {
    message: "Voer beschrijving in",
    description: "Placeholder for description input",
  },
  "page.dashboard.enterLedgerName": {
    message: "Voer grootboeknaam in",
    description: "Placeholder for ledger name input",
  },
  "page.dashboard.failedToLoadLedgers": {
    message: "Laden van grootboek mislukts",
    description: "Error title when ledgers fail to load",
  },
  "page.dashboard.feedError": {
    message: "Kan feed niet laden",
    description: "Error message when feed fails to load",
  },
  "page.dashboard.ledgerCreatedSuccess": {
    message: "Grootboek succesvol aangemaakt",
    description: "Toast notification when ledger created",
  },
  "page.dashboard.ledgerDeletedSuccess": {
    message: "Grootboek succesvol verwijderd",
    description: "Toast notification when ledger deleted",
  },
  "page.dashboard.ledgerLimitReached": {
    message:
      "Je hebt je grootboeklimiet bereikt. Upgrade om meer grootboeken te maken.",
    description: "Tooltip shown when save button is disabled due to limit",
  },
  "page.dashboard.ledgerName": {
    message: "Grootboeknaam",
    description: "Form label for ledger name field",
  },
  "page.dashboard.ledgerSettingsFor": {
    message: "Instellingen voor {ledger}",
    description:
      "Accessible name and tooltip for a ledger's settings menu; {ledger} is its displayed name",
  },
  "page.dashboard.ledgerUpdatedSuccess": {
    message: "Grootboek succesvol bijgewerkt",
    description: "Toast notification when ledger updated",
  },
  "page.dashboard.loadingLedgers": {
    message: "Grootboeken laden...",
    description: "Message shown while loading ledgers",
  },
  "page.dashboard.manageLedgers": {
    message: "Beheer je Beancount grootboeken",
    description: "Description of ledger management",
  },
  "page.dashboard.nameInvalid": {
    message:
      "Gebruik minstens één Latijnse letter (A–Z) of cijfer: de naam wordt het webadres van het grootboek.",
    description: "Validation error when name contains only special characters",
  },
  "page.dashboard.nameMaxLength": {
    message: "De naam mag in het webadres hoogstens 100 tekens hebben",
    description: "Validation error when name exceeds limit",
  },
  "page.dashboard.descriptionMaxLength": {
    message: "De beschrijving mag hoogstens 2048 tekens hebben.",
    description:
      "Form validation for a ledger description past the service's 2048-character limit",
  },
  "page.dashboard.nameRequired": {
    message: "Naam is verplicht",
    description: "Validation error when name is missing",
  },
  "page.dashboard.noLedgersFound": {
    message: "Geen grootboeken gevonden",
    description: "Message when user has no ledgers",
  },
  "page.dashboard.noLedgersDescription": {
    message: "Maak je eerste grootboek aan om je financiën bij te houden.",
    description:
      "Empty state description prompting the user to create their first ledger",
  },
  "page.dashboard.private": {
    message: "Privé",
    description: "Privacy status: private/not public",
  },
  "page.dashboard.privateAccess": {
    message: "Alleen jij en medewerkers hebben toegang",
    description: "Description of private access level",
  },
  "page.dashboard.public": {
    message: "Openbaar",
    description: "Privacy status: public/visible to all",
  },
  "page.dashboard.publicWarning": {
    message: "Iedereen met de link kan je financiële gegevens bekijken",
    description: "Warning about public access level",
  },
  "page.dashboard.repositoryName": {
    message: "Repository naam",
    description: "Label for the slugified repository name preview",
  },
  "page.dashboard.retry": {
    message: "Opnieuw proberen",
    description: "Button to retry failed operation",
  },
  "page.dashboard.searchLedgers": {
    message: "Grootboeken zoeken...",
    description: "Placeholder for ledger search input",
  },
  "page.dashboard.selectLedger": {
    message: "Selecteer een grootboek",
    description: "Accessible name for the ledger selection dialog",
  },
  "page.dashboard.ledgerList": {
    message: "Grootboeken",
    description:
      "Accessible name of the list of ledgers under the ledger switcher's search field",
  },
  "page.dashboard.switchLedgerFrom": {
    message: "{ledger} — van grootboek wisselen",
    description:
      "Accessible name for the ledger switcher, starting with the visible ledger name ({ledger})",
  },
  "page.dashboard.showMore": {
    message: "Toon meer",
    description: "Button text to load more feed items",
  },
  "page.dashboard.updateLedgerDetails": {
    message: "Werk de details van je grootboek bij.",
    description: "Description in edit ledger dialog",
  },
  "page.dashboard.yourLedgers": {
    message: "Je grootboeken",
    description: "Section title for user's ledgers list",
  },
  "page.dashboard.goToAccount": {
    message: "Ga naar het account van {owner}",
    description: "Tooltip for navigating to owner's account page",
  },
  "page.dashboard.activity": {
    message: "Activiteit",
    description:
      "Heading of the user's ledger activity feed on the dashboard home",
  },
  "page.dashboard.activityEmpty": {
    message: "Wijzigingen aan je grootboeken verschijnen hier.",
    description:
      "Empty state of the activity feed when the user has no ledger commits yet",
  },
  "page.dashboard.activityDescription": {
    message: "Wijzigingen in alle grootboeken die je kunt zien",
    description: "Description under the Activity heading on the dashboard home",
  },
  "page.dashboard.activityRefreshFailed": {
    message:
      "Activiteit kon niet worden vernieuwd. Eerder geladen activiteit wordt getoond.",
    description:
      "Notice above the activity cards when refreshing them failed; the cards shown are from an earlier load",
  },
};

export default nlDashboardPage;
