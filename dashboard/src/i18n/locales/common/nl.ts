export interface TranslationEntry {
  message: string;
  description: string;
}

const nlCommon: Record<string, TranslationEntry> = {
  "common.filteredTransactions_one": {
    message: "{shown} van {count} transactie",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_other": {
    message: "{shown} van {count} transacties",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.moreItemsLoaded_one": {
    message: "{count} extra item geladen",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_other": {
    message: "{count} extra items geladen",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.noMoreResults": {
    message: "Geen verdere resultaten",
    description: "Visible end-of-list feedback after all results have loaded",
  },
  "common.showingResultsRange": {
    message: "{first}–{last} van {total} weergegeven",
    description: "Current pagination range and total result count",
  },

  "common.writeAccess.signIn": {
    message: "Aanmelden",
    description: "Link to sign in from a write-only page",
  },
  "common.accountColumn": {
    message: "Rekening",
    description: "Table column header for account names",
  },
  "common.actions": {
    message: "Acties",
    description: "Table header for actions column",
  },
  "common.back": {
    message: "Terug",
    description: "Button label to go back to previous page",
  },
  "common.bankAlsoConnected": {
    message:
      "{institution} is ook verbonden met {ledgers}. Daar kan de verbinding ook stoppen, en dan moet je er opnieuw inloggen. Er wordt daar niets verwijderd.",
    description:
      "Follows the question before a bank is disconnected or a ledger is deleted, which ends the user's connection to that bank. The same user has connected the same bank to other ledgers, and some banks then end those connections too; it is not known whether this one does - interpolation: {institution} is the bank's name, {ledgers} a list of one or more ledger names",
  },
  "common.beancountLogo": {
    message: "Beancount-logo",
    description: "Alt text for Beancount logo",
  },
  "common.cancel": {
    message: "Annuleren",
    description: "Button label to cancel action",
  },
  "common.clearInput": {
    message: "Wissen",
    description: "Aria label for clear input button",
  },
  "common.closeDialog": {
    message: "Sluiten",
    description: "Screen reader label for close dialog button",
  },
  "common.closeMessage": {
    message: "Melding sluiten",
    description:
      "Screen reader label for the button that closes a toast message",
  },
  "common.collaboratorsLimit": {
    message: "Medewerkers limiet",
    description: "Title for collaborator limit information",
  },
  "common.collaboratorsLimitReached": {
    message: "Medewerkers limiet bereikt",
    description: "Title when collaborator limit is reached",
  },
  "common.collaboratorsUsage_one": {
    message: "{used} van {max} medewerker",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.collaboratorsUsage_other": {
    message: "{used} van {max} medewerkers",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.copied": {
    message: "Gekopieerd",
    description: "Status message indicating content was copied",
  },
  "common.copy": {
    message: "Kopiëren",
    description: "Button label to copy content",
  },
  "common.delete": {
    message: "Verwijderen",
    description: "Button label to delete item",
  },
  "common.directives": {
    message: "richtlijnen",
    description:
      "Unit label for beancount directive count (e.g. '842 / 1000 directives')",
  },
  "common.directivesLimitApproaching": {
    message: "Je nadert de limiet van je gratis abonnement",
    description:
      "Secondary text shown when a ledger's directive usage is between 90% and 100% of the free-tier limit",
  },
  "common.directivesLimitReached": {
    message: "Limiet van gratis abonnement bereikt",
    description:
      "Secondary text shown when a ledger's directive usage is at or over the free-tier limit",
  },
  "common.edit": {
    message: "Bewerken",
    description: "Button label to edit item",
  },
  "common.editorFailedToLoad": {
    message:
      "De editor kon niet worden geladen. Laad de pagina opnieuw om het nogmaals te proberen.",
    description:
      "Message shown when editor initialization fails, with page reload as recovery",
  },
  "common.errorDescription": {
    message:
      "We hebben een onverwachte fout aangetroffen. Probeer het opnieuw of ga terug naar de vorige pagina.",
    description: "Error page description",
  },
  "common.errorDetails": {
    message: "Foutdetails",
    description: "Label for expandable error details section",
  },
  "common.errorOccurred": {
    message: "Er is een fout opgetreden",
    description: "Generic error message for error pages",
  },
  "common.errorTitle": {
    message: "Er is iets misgegaan",
    description: "Error page title",
  },
  "common.failedToLoadData": {
    message: "Laden van gegevens mislukt",
    description: "Error title when data fails to load",
  },
  "common.failedToLoadLedger": {
    message: "Laden van grootboek mislukt",
    description: "Error title when ledger fails to load",
  },
  "common.goBack": {
    message: "Ga terug",
    description: "Button text to go back to previous page",
  },
  "common.goHome": {
    message: "Ga naar home",
    description: "Button text to return to home page",
  },
  "common.goToNextPage": {
    message: "Ga naar volgende pagina",
    description: "Aria label for next page button",
  },
  "common.goToPreviousPage": {
    message: "Ga naar vorige pagina",
    description: "Aria label for previous page button",
  },
  "common.import": {
    message: "Importeren",
    description: "Label for import dropdown button",
  },
  "common.manualImport": {
    message: "Item toevoegen",
    description: "Label for add entry menu item (opens new entry dialog)",
  },
  "common.manualImportDesc": {
    message: "Transactie, saldo of notitie",
    description: "Description for add entry menu item",
  },
  "common.smartImport": {
    message: "Slim importeren",
    description: "Label for smart import menu item (navigates to import page)",
  },
  "common.smartImportDesc": {
    message: "Bankafschriften, CSV, PDF of scans",
    description: "Description for smart import menu item",
  },
  "common.linkImport": {
    message: "Bank verbinden",
    description:
      "Label for link account menu item (navigates to Plaid bank linking page)",
  },
  "common.linkImportDesc": {
    message: "Transacties automatisch synchroniseren",
    description:
      "Description for link account menu item, emphasizing automatic sync via Plaid vs. manual/file import",
  },
  "common.uploadReceipt": {
    message: "Bon uploaden",
    description:
      "Label for upload receipt menu item (navigates to receipt page)",
  },
  "common.uploadReceiptDesc": {
    message: "Bon scannen met AI",
    description: "Description for upload receipt menu item",
  },
  "common.invalidParameters": {
    message: "Ongeldige URL-parameters",
    description: "Title for validation error page",
  },
  "common.invalidParametersDescription": {
    message:
      "De opgegeven URL-parameters zijn niet geldig. Controleer de link en probeer het opnieuw.",
    description: "Description for validation error page",
  },
  "common.ledgerNavigation": {
    message: "Grootboek",
    description: "Accessible name for the ledger sidebar navigation landmark",
  },
  "common.ledgerSettings": {
    message: "Grootboekinstellingen",
    description:
      "Navigation label for ledger-specific settings page in sidebar",
  },
  "common.ledgersLimit": {
    message: "Grootboek limiet",
    description: "Title for ledger limit information",
  },
  "common.ledgersLimitReached": {
    message: "Grootboek limiet bereikt",
    description: "Title when ledger limit is reached",
  },
  "common.ledgersUsage_one": {
    message: "{used} van {max} grootboek",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_other": {
    message: "{used} van {max} grootboeken",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.loading": {
    message: "laden...",
    description: "Loading state message",
  },
  "common.loadingData": {
    message: "Gegevens laden...",
    description: "Generic loading state message",
  },
  "common.morePages": {
    message: "Meer pagina's",
    description: "Screen reader label for pagination ellipsis",
  },
  "common.nearLimit": {
    message: "bijna aan de limiet",
    description: "Indicator that user is close to their limit",
  },
  "common.networkConnectionFailed": {
    message: "Netwerkverbinding mislukt",
    description: "Error title when network connection fails",
  },
  "common.networkErrorDescription": {
    message:
      "Kan geen verbinding maken met de server. Controleer je internetverbinding en probeer het opnieuw.",
    description: "Detailed description of network error",
  },
  "common.next": {
    message: "Volgende",
    description: "Button label to proceed to next step",
  },
  "common.nextPage": {
    message: "Volgende",
    description: "Text label for next page button",
  },
  "common.noDataFound": {
    message: "Geen gegevens gevonden.",
    description: "Message when no data is available",
  },
  "common.notifications": {
    message: "Meldingen",
    description:
      "Accessible name of the region every toast notification appears in; its keyboard shortcut (alt+T) is appended after it",
  },
  "common.noResultsFound": {
    message: "Geen resultaten gevonden.",
    description: "Message when search returns no results",
  },
  "common.otherColumn": {
    message: "Overige",
    description: "Table column header for other currencies/amounts",
  },
  "common.authorizationLinkInvalid": {
    message: "Aanmeldlink onvolledig",
    description:
      "Title of the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.authorizationLinkInvalidDescription": {
    message:
      "Deze autorisatielink mist gegevens of is verlopen. Begin opnieuw vanuit de app of dienst die je hierheen stuurde.",
    description:
      "Explanation on the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.attachmentUnavailable": {
    message: "Bijlage niet beschikbaar",
    description:
      "Title of the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.attachmentUnavailableDescription": {
    message:
      "Dit bestand staat niet in het grootboek of je hebt er geen toegang toe. Open het grootboek om de huidige bijlagen te vinden.",
    description:
      "Explanation on the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.pageNotFound": {
    message: "Pagina niet gevonden",
    description: "Title for 404 page",
  },
  "common.pageNotFoundDescription": {
    message:
      "De pagina die je zoekt bestaat niet of is verplaatst naar een andere locatie.",
    description: "Description for 404 page",
  },
  "common.paginationNav": {
    message: "paginering",
    description: "Aria label for pagination navigation",
  },
  "common.previous": {
    message: "Vorige",
    description: "Text label for previous page button",
  },
  "common.relatedPages": {
    message: "Gerelateerde pagina's",
    description: "Aria label for related pages navigation",
  },
  "common.save": {
    message: "Opslaan",
    description: "Button label to save changes",
  },
  "common.saving": {
    message: "Opslaan...",
    description: "Saving state message",
  },
  "common.seeAlso": {
    message: "Gerelateerde pagina's",
    description: "Heading for related pages navigation section",
  },
  "common.selectAView": {
    message: "Selecteer een weergave",
    description: "Placeholder for responsive tab trigger",
  },
  "common.dashboardNavigation": {
    message: "Dashboard",
    description:
      "Accessible name for the dashboard sidebar navigation landmark",
  },
  "common.dateInputFormat": {
    message: "Voer een datum in als {pattern} of {iso}",
    description:
      "Tooltip on date inputs naming the accepted formats. {pattern} is the active language's date order and {iso} is the ISO fallback.",
  },
  "common.selectDate": {
    message: "Selecteer datum",
    description: "Screen reader label for date picker button",
  },
  "common.userMenu": {
    message: "Gebruikersmenu",
    description: "Accessible name for the user account menu trigger",
  },
  "common.settings": {
    message: "Instellingen",
    description: "Navigation label for settings page",
  },
  "common.sidebar": {
    message: "Zijbalk",
    description: "Title for sidebar",
  },
  "common.sidebarDescription": {
    message: "Toont de mobiele zijbalk.",
    description: "Description of mobile sidebar for screen readers",
  },
  "common.skipToContent": {
    message: "Ga naar hoofdinhoud",
    description:
      "Skip link that moves keyboard focus past the primary sidebar into the main content region",
  },
  "common.stars": {
    message: "Sterren",
    description: "Navigation label for starred ledgers page",
  },
  "common.status": {
    message: "Status",
    description: "Table column header for status",
  },
  "common.toggleAccountChildren": {
    message: "Onderliggende van {account} in- of uitklappen",
    description:
      "Accessible name for statement hierarchy expand/collapse buttons",
  },
  "common.toggleSidebar": {
    message: "Zijbalk schakelen",
    description: "Tooltip for toggle sidebar button",
  },
  "common.tryAgain": {
    message: "Probeer opnieuw",
    description: "Button to retry failed action",
  },
  "common.unexpectedError": {
    message:
      "Er is een onverwachte fout opgetreden bij het laden van het grootboek.",
    description: "Generic unexpected error message",
  },
  "common.unknown": {
    message: "Onbekend",
    description: "Placeholder for unknown or missing values",
  },
  "common.updating": {
    message: "bijwerken...",
    description: "Updating state message",
  },
  "common.upgradeToPro": {
    message: "Upgraden naar Pro",
    description:
      "Short CTA button shown in the sidebar directive-usage indicator once a ledger is approaching or over its free-tier directive limit",
  },
  "common.billedTwiceAppStore": {
    message:
      "Je betaalt dubbel: via Stripe en de App Store. Zeg er één op in Facturering, of op je iPhone of iPad.",
    description:
      "Banner: an account billed by Stripe and the App Store at once",
  },
  "common.billedTwiceGooglePlay": {
    message:
      "Je betaalt dubbel: via Stripe en Google Play. Zeg er één op in Facturering, of op Google Play.",
    description: "Banner: an account billed by Stripe and Google Play at once",
  },
  "common.billedTwiceByStores": {
    message:
      "Je betaalt dubbel: er worden twee winkelabonnementen verlengd. Zeg er één op waar je het hebt gekocht.",
    description: "Banner: an account with two store subscriptions renewing",
  },
  "common.googlePlayPaymentProblem": {
    message:
      "Google Play kon dit abonnement niet afschrijven. Werk je betaalmethode bij om het te behouden.",
    description: "Banner: Google Play could not collect a renewal",
  },
  "common.upgradeInIosApp": {
    message: "Upgrade in de iOS-app",
    description: "Where an App Store subscriber upgrades",
  },
  "common.upgradeInAndroidApp": {
    message: "Upgrade in de Android-app",
    description: "Where a Google Play subscriber upgrades",
  },
  "common.ownerCanRaiseLimit": {
    message: "Alleen de eigenaar van dit grootboek kan deze limiet verhogen.",
    description: "A collaborator at a limit only the ledger owner can raise",
  },
  "common.ledgerSize": {
    message: "Grootboekgrootte",
    description:
      "Label in the sidebar usage card: the space the open ledger's files take, attached documents included",
  },
  "common.ledgerSizeUsage": {
    message: "{used} van {limit}",
    description:
      "The open ledger's size against the limit its owner's plan sets, in the sidebar usage card, e.g. '12.3 MB of 100 MB'. {used} and {limit} are sizes already written with their units",
  },
  "common.ledgerSizeLimitApproaching": {
    message: "Je nadert de groottelimiet van dit grootboek",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size is between 90% and 100% of the plan's size limit",
  },
  "common.ledgerSizeLimitReached": {
    message:
      "Dit grootboek heeft zijn groottelimiet bereikt. Bestanden of boekingen verwijderen maakt ruimte vrij.",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size has reached the plan's size limit",
  },
  "common.upgradeForSpace": {
    message: "Upgraden voor meer ruimte",
    description:
      "Short button in the sidebar usage card that opens Billing on the next plan, whose ledgers may be larger",
  },
  "common.ownerLedgerSizeLimit": {
    message:
      "Dit grootboek zit dicht bij de groottelimiet van de eigenaar ({limit}). Bestanden of boekingen verwijderen maakt ruimte vrij; alleen de eigenaar kan de limiet verhogen.",
    description:
      "A collaborator, in the sidebar usage card, when the ledger is at 90% or more of the size limit its owner's plan sets. {limit} is a size such as '100 MB'",
  },
  "common.upgradeToUnlock": {
    message: "Upgrade om te ontgrendelen",
    description: "Button text to upgrade subscription",
  },
  "common.userEmailFallback": {
    message: "gebruiker@voorbeeld.nl",
    description: "Fallback email when user email is not available",
  },
  "common.userFallback": {
    message: "Gebruiker",
    description: "Fallback username when user data is not available",
  },
  "common.download": {
    message: "Downloaden",
    description: "Auto-generated from code usage",
  },
  "common.downloadFailed": {
    message: "Het bestand kon niet worden gedownload. Probeer het opnieuw.",
    description:
      "Error shown when the browser could not generate a file download",
  },
  "common.moreActions": {
    message: "Meer acties",
    description: "Label for dropdown menu with additional actions",
  },
  "common.learnMore": {
    message: "Meer informatie",
    description: "Link text to learn more about a topic",
  },
  "common.pageDescription.account": {
    message:
      "Rekeningdetailweergave voor {ledgerName}. Analyseer transacties, saldi en rekeninggeschiedenis.",
    description: "Description for account page",
  },
  "common.pageDescription.ask": {
    message:
      "Raadpleeg saldi, controleer transacties of voeg bonnen en afschriften (PDF, CSV, afbeeldingen) toe om {ledgerName} bij te werken.",
    description: "Description for AI ask page",
  },
  "common.pageDescription.balanceSheet": {
    message:
      "Balansweergave voor {ledgerName}. Analyseer activa, passiva en eigen vermogen op elk moment.",
    description: "Description for balance sheet page",
  },
  "common.pageDescription.cashFlow": {
    message:
      "Bekijk het kasstroomoverzicht voor {ledgerName}. Volg operationele, investerings- en financieringskasstromen in de loop van de tijd.",
    description: "Description for cash flow page",
  },
  "common.pageDescription.commodities": {
    message:
      "Bekijk de koersparen die in {ledgerName} zijn vastgelegd en de wisselkoershistorie van elk paar.",
    description: "Description for commodities page",
  },
  "common.pageDescription.documents": {
    message:
      "Bekijk documenten die zijn bijgevoegd bij transacties in {ledgerName}. Bekijk bonnetjes, facturen en ondersteunende documentatie.",
    description: "Description for documents page",
  },
  "common.pageDescription.errors": {
    message:
      "Weergave van parse- en validatiefouten in {ledgerName}. Los problemen op om nauwkeurige financiële rapporten te garanderen.",
    description: "Description for errors page",
  },
  "common.pageDescription.events": {
    message:
      "Bekijk de gebeurtenisdirectieven die in {ledgerName} zijn vastgelegd. Elke regel heeft een datum, een type en een omschrijving — bijvoorbeeld een verhuizing of een nieuwe werkgever.",
    description: "Description for events page",
  },
  "common.pageDescription.holdings": {
    message:
      "Analyseer je huidige bezittingen en portefeuille in {ledgerName}. Bekijk activaspreiding, marktwaarden en niet-gerealiseerde winsten.",
    description: "Description for holdings page",
  },
  "common.pageDescription.import": {
    message:
      "Voeg transacties toe aan {ledgerName} vanuit bankafschriften of bonnetjes. Ondersteunt CSV, PDF, OFX en afbeeldingen tot 10 MB.",
    description: "Description for import page",
  },
  "common.pageDescription.incomeStatement": {
    message:
      "Weergave van inkomsten en uitgaven voor {ledgerName}. Volg inkomsten, uitgaven en winstgevendheid in de tijd.",
    description: "Description for income statement page",
  },
  "common.pageDescription.overview": {
    message:
      "Financieel dashboard voor {ledgerName}. Bekijk rekeningsaldi, trends in nettovermogen en samenvattingen van inkomsten/uitgaven.",
    description: "Description for overview page",
  },
  "common.pageDescription.query": {
    message:
      "Voer BQL (Beancount Query Language) query's uit tegen {ledgerName}. Filter en analyseer je financiële gegevens met SQL-achtige syntaxis.",
    description: "Description for query page",
  },
  "common.pageDescription.settings": {
    message:
      "Configureer instellingen voor {ledgerName}. Beheer de naam, beschrijving, zichtbaarheid en medewerkers van het grootboek.",
    description: "Description for settings page",
  },
  "common.pageDescription.statistics": {
    message:
      "Weergave van grootboekstatistieken voor {ledgerName}. Analyseer transactieaantallen, rekeninggebruik en gegevenskwaliteitsmetrics.",
    description: "Description for statistics page",
  },
  "common.pageDescription.trialBalance": {
    message:
      "Proefbalansweergave voor {ledgerName}. Controleer debet en credit in alle rekeningen.",
    description: "Description for trial balance page",
  },
  "common.postings": {
    message: "Rekeningposten",
    description: "Auto-generated from code usage",
  },
  "common.relatedLinks.balanceSheet": {
    message: "Balans",
    description: "Link label for balance sheet page",
  },
  "common.relatedLinks.cashFlow": {
    message: "Kasstroomoverzicht",
    description: "Link label for cash flow page",
  },
  "common.relatedLinks.commodities": {
    message: "Goederen",
    description: "Link label for commodities page",
  },
  "common.relatedLinks.documents": {
    message: "Documenten",
    description: "Link label for documents page",
  },
  "common.relatedLinks.errors": {
    message: "Fouten",
    description: "Link label for errors page",
  },
  "common.relatedLinks.events": {
    message: "Gebeurtenissen",
    description: "Link label for events page",
  },
  "common.relatedLinks.files": {
    message: "Bestanden",
    description: "Link label for files page",
  },
  "common.relatedLinks.holdings": {
    message: "Bezittingen",
    description: "Link label for holdings page",
  },
  "common.relatedLinks.import": {
    message: "Importeren",
    description: "Link label for import page",
  },
  "common.relatedLinks.incomeStatement": {
    message: "Winst-en-verliesrekening",
    description: "Link label for income statement page",
  },
  "common.relatedLinks.journal": {
    message: "Journaal",
    description: "Link label for journal page",
  },
  "common.relatedLinks.overview": {
    message: "Overzicht",
    description: "Link label for overview page",
  },
  "common.relatedLinks.query": {
    message: "Query",
    description: "Link label for query page",
  },
  "common.relatedLinks.statistics": {
    message: "Statistieken",
    description: "Link label for statistics page",
  },
  "common.relatedLinks.trialBalance": {
    message: "Proefbalans",
    description: "Link label for trial balance page",
  },
  "common.relatedLinks.versionHistory": {
    message: "Versiegeschiedenis",
    description: "Link label for version history page",
  },
  "common.results": {
    message: "Resultaten",
    description: "Auto-generated from code usage",
  },
  "common.success": {
    message: "Succes",
    description: "Auto-generated from code usage",
  },
  "common.assets": {
    message: "Activa",
    description: "Assets category in accounting",
  },
  "component.conversionSelect.atCost": {
    message: "Tegen kostprijs",
    description: "Conversion option for cost-based display",
  },
  "component.conversionSelect.atMarketValue": {
    message: "Tegen marktwaarde",
    description: "Conversion option for market value display",
  },
  "common.reports": {
    message: "Rapporten",
    description: "Navigation group label for financial reports",
  },
  "common.advanced": {
    message: "Geavanceerd",
    description: "Navigation group label for advanced ledger tools",
  },
  "common.helpAndSupport": {
    message: "Hulp en ondersteuning",
    description: "Accessible label for the help and support menu",
  },
  "common.helpCenter": {
    message: "Helpcentrum",
    description: "Menu item linking to product documentation",
  },
  "common.helpCenterDescription": {
    message: "Bekijk handleidingen en documentatie",
    description: "Description for the help center menu item",
  },
  "common.communitySupport": {
    message: "Communityondersteuning",
    description: "Menu item linking to the community support channel",
  },
  "common.communitySupportDescription": {
    message: "Stel je vraag aan de community op Telegram",
    description: "Description for the community support menu item",
  },
  "common.requestFeature": {
    message: "Functie aanvragen",
    description: "Menu item linking to the feature request page on GitHub",
  },
  "common.requestFeatureDescription": {
    message: "Deel ideeën of meld bugs op GitHub",
    description: "Description for the request a feature menu item",
  },
  "common.balanceSheet": {
    message: "Balans",
    description: "Navigation label for balance sheet financial report",
  },
  "component.searchControls.filters": {
    message: "Filters",
    description: "Button that opens reporting filters on narrow layouts",
  },
  "component.searchControls.done": {
    message: "Klaar",
    description:
      "Button at the foot of the phone filter sheet: filters apply as they are chosen, so this returns to the results",
  },
  "component.searchControls.filtersTitle": {
    message: "Filters",
    description: "Title of the narrow reporting filters sheet",
  },
  "component.searchControls.filtersDescription": {
    message: "Wijzig de periode, rekening of payee/tag voor deze pagina.",
    description: "Description under the narrow filters sheet title",
  },
  "component.searchControls.clearAll": {
    message: "Alles wissen",
    description: "Button text to clear all filters",
  },
  "component.conversionSelect.convertedTo": {
    message: "Geconverteerd naar",
    description: "Prefix for currency conversion option",
  },
  "component.intervalSelect.daily": {
    message: "Dagelijks",
    description: "Daily interval option",
  },
  "common.equity": {
    message: "Eigen vermogen",
    description: "Equity category in accounting",
  },
  "component.errorState.title": {
    message: "Fout bij laden gegevens",
    description: "Error message when data fails to load",
  },
  "common.expenses": {
    message: "Uitgaven",
    description: "Expenses category in accounting",
  },
  "component.searchControls.failedToLoad": {
    message: "Filteropties laden mislukt",
    description: "Error message when filter options fail to load",
  },
  "component.searchControls.filterByTagPayee": {
    message: "Filteren op tag, begunstigde, ...",
    description: "Placeholder for filter input with tags and payees",
  },
  "component.markFilterLink.filterJournal": {
    message: "Journaal filteren op {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link badge that opens the Journal filtered by it; {mark} is the tag or link, prefix included",
  },
  "component.markFilterLink.addToFilter": {
    message: "Filteren op {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link on a Journal row that adds it to the filter of the list it is in; {mark} is the tag or link, prefix included",
  },
  "common.income": {
    message: "Inkomsten",
    description: "Income category in accounting",
  },
  "common.cashFlow": {
    message: "Kasstroomoverzicht",
    description: "Navigation label for cash flow financial report",
  },
  "common.incomeStatement": {
    message: "Winst-en-verliesrekening",
    description: "Navigation label for income statement financial report",
  },
  "common.liabilities": {
    message: "Passiva",
    description: "Liabilities category in accounting",
  },
  "common.netProfit": {
    message: "Nettowinst",
    description: "Label for net profit section",
  },
  "common.netWorth": {
    message: "Netto vermogen",
    description: "Label for net worth section",
  },
  "component.accountCombobox.noAccountsFound": {
    message: "Geen rekeningen gevonden",
    description: "Message when no accounts match search",
  },
  "component.suggestions.unavailable": {
    message:
      "Suggesties konden niet worden geladen. Je kunt nog steeds een waarde typen.",
    description:
      "Notice under a form field when its suggestions failed to load; the field still accepts typed text",
  },
  "component.sourceFileCombobox.placeholder": {
    message: "Bestanden zoeken...",
    description: "Placeholder for ledger file search",
  },
  "component.sourceFileCombobox.noFilesFound": {
    message: "Geen bestanden gevonden",
    description: "Message when no ledger files match search",
  },
  "component.emptyState.title": {
    message: "Geen gegevens beschikbaar",
    description: "Title when no data is available",
  },
  "component.emptyState.noDataForFilters": {
    message: "Geen gegevens voor geselecteerde filters",
    description: "Auto-generated from code usage",
  },
  "component.combobox.noMatchesFound": {
    message: "Geen overeenkomsten gevonden",
    description: "Message when search returns no results in combobox",
  },
  "component.ledgerActivity.committed": {
    message: "Commit in {ledger}",
    description:
      "Activity line for a commit to a ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "component.ledgerActivity.created": {
    message: "Grootboek {ledger} aangemaakt",
    description:
      "Activity line for a newly created ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "common.overview": {
    message: "Overzicht",
    description: "Navigation label for overview/dashboard page",
  },
  "component.errorState.retry": {
    message: "Probeer het later opnieuw",
    description: "Generic retry message",
  },
  "component.intervalSelect.quarterly": {
    message: "Driemaandelijks",
    description: "Quarterly interval option",
  },
  "component.accountCombobox.placeholder": {
    message: "Rekeningen zoeken...",
    description: "Placeholder for account search",
  },
  "component.accountCombobox.accountList": {
    message: "Rekeningen",
    description:
      "Accessible name of the list of accounts under the account search field",
  },
  "component.conversionSelect.placeholder": {
    message: "Selecteer conversie",
    description: "Placeholder for conversion select dropdown",
  },
  "component.intervalSelect.placeholder": {
    message: "Selecteer tijdsperiode",
    description: "Placeholder for interval select dropdown",
  },
  "component.searchControls.time": {
    message: "Tijd",
    description: "Placeholder for time filter",
  },
  "common.trialBalance": {
    message: "Proefbalans",
    description: "Navigation label for trial balance report",
  },
  "component.combobox.placeholder": {
    message: "Typ om te zoeken...",
    description: "Placeholder for search input in filter combobox",
  },
  "component.conversionSelect.units": {
    message: "Eenheden",
    description: "Conversion option for unit display",
  },
  "component.intervalSelect.yearly": {
    message: "Jaarlijks",
    description: "Yearly interval option",
  },
  "component.intervalSelect.fiscalYear": {
    message: "Per boekjaar",
    description:
      "Fiscal year interval option, shown when the ledger's fiscal year is not the calendar year",
  },
  "component.intervalSelect.fiscalQuarter": {
    message: "Per boekjaarkwartaal",
    description:
      "Fiscal quarter interval option, shown when the ledger's fiscal year starts on the first of a month",
  },
  "component.searchControls.account": {
    message: "Rekening",
    description: "Placeholder for account filter",
  },
  "common.error": {
    message: "Fout",
    description: "Generic error label",
  },
  "common.draftSessionSignedOut": {
    message:
      "Je bent uitgelogd. Meld je opnieuw aan in een nieuw tabblad en kom hier terug om je invoer op te slaan.",
    description:
      "Notice next to an unsaved draft kept open when the user is signed out",
  },
  "common.signInRequired": {
    message: "Inloggen vereist",
    description:
      "Badge of a ledger's error page when the user must sign in to see it",
  },
  "common.errors.unauthenticated": {
    message: "Log in om door te gaan.",
    description: "Error shown when the user must sign in (UNAUTHENTICATED)",
  },
  "common.errors.forbidden": {
    message: "Je hebt geen toestemming om deze actie uit te voeren.",
    description: "Error shown when the user lacks permission (FORBIDDEN)",
  },
  "common.errors.notFound": {
    message: "De opgevraagde resource is niet gevonden.",
    description: "Error shown when a resource does not exist (NOT_FOUND)",
  },
  "common.errors.badUserInput": {
    message:
      "Sommige ingevoerde gegevens zijn ongeldig. Controleer ze en probeer het opnieuw.",
    description: "Error shown for invalid client input (BAD_USER_INPUT)",
  },
  "common.errors.fileContentTooLarge": {
    message:
      "Het bestand mag maximaal 1 MiB groot zijn. Splits het op in kleinere bestanden en probeer het opnieuw.",
    description:
      "Shown after a whole-file write is refused for its size. MiB is mebibyte.",
  },
  "common.discardDraftTitle": {
    message: "Wat je hebt ingevoerd weggooien?",
    description:
      "Title of the confirmation before a dialog with unsaved input closes",
  },
  "common.discardDraftDescription": {
    message: "Je invoer is niet opgeslagen.",
    description:
      "Body of the confirmation before a dialog with unsaved input closes",
  },
  "common.keepEditing": {
    message: "Verder bewerken",
    description: "Button that keeps the dialog and its unsaved input open",
  },
  "common.discardDraft": {
    message: "Weggooien",
    description: "Button that closes the dialog and discards its unsaved input",
  },
  "common.leaveReadingTitle": {
    message: "Weggaan terwijl AI bezig is?",
    description:
      "Title of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingDescription": {
    message:
      "Als je nu weggaat, gaat het resultaat verloren, en een nieuwe poging verbruikt weer AI-tokens.",
    description:
      "Body of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingStay": {
    message: "Blijven",
    description: "Button that stays on the page until AI is done",
  },
  "common.leaveReadingLeave": {
    message: "Pagina verlaten",
    description: "Button that leaves the page and gives up AI's result",
  },
  "common.amountRecordedAs": {
    message: "Wordt geboekt als {value}",
    description:
      "Shown under an amount field when the booked ledger decimal differs from what was typed, such as 4,50 recorded as 4.50; {value} is that decimal",
  },
  "common.amountAmbiguous": {
    message: "Welk bedrag bedoel je met ‘{text}’?",
    description:
      "Question under an amount field when a lone separator before three digits could be a thousands group or a decimal, as in 4.500 in German; buttons with both readings follow it. {text} is what was typed",
  },
  "common.currencyFormat": {
    message: "Schrijf de valuta in hoofdletters, bijvoorbeeld USD.",
    description:
      "Form validation for a currency that is not in Beancount's commodity syntax, such as a lowercase usd",
  },
  "common.amountTooLong": {
    message: "Bedragen mogen hoogstens 28 cijfers hebben.",
    description: "Form validation for an amount past the ledger's 28 digits",
  },
  "common.errors.invalidCurrency": {
    message:
      "‘{value}’ is geen geldige valuta. Schrijf valuta in hoofdletters, bijvoorbeeld USD.",
    description:
      "The ledger refused a write because a currency is not valid; {value} is the currency as typed",
  },
  "common.errors.invalidAmount": {
    message:
      "‘{value}’ is geen leesbaar bedrag. Voer een getal van hoogstens 28 cijfers in.",
    description:
      "The ledger refused a write because an amount is not a number it can read; {value} is the amount as sent",
  },
  "common.errors.amountTooLong": {
    message:
      "‘{value}’ heeft meer dan 28 cijfers. Bedragen mogen hoogstens 28 cijfers hebben.",
    description:
      "The ledger refused a write because an amount has more than 28 digits; {value} is the amount as sent",
  },
  "common.errors.invalidAccount": {
    message: "‘{value}’ is geen geldige rekeningnaam.",
    description:
      "The ledger refused a write because an account name is not valid; {value} is the name as typed",
  },
  "common.errors.invalidTag": {
    message: "‘{value}’ is geen geldige tag.",
    description:
      "The ledger refused a write because a tag is not valid; {value} is the tag as typed",
  },
  "common.errors.invalidLink": {
    message: "‘{value}’ is geen geldige link.",
    description:
      "The ledger refused a write because a link is not valid; {value} is the link as typed",
  },
  "common.errors.invalidFlag": {
    message: "‘{value}’ is geen geldige markering.",
    description:
      "The ledger refused a write because a flag is not valid; {value} is the flag as typed",
  },
  "common.errors.invalidTimeFilter": {
    message:
      "Het tijdfilter is geen datum of periode die dit grootboek begrijpt. Probeer 2026, 2026-08, 2026-Q3, month of een bereik zoals 2026-01 - 2026-06.",
    description:
      "Error when the header Time filter cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.reversedTimeFilter": {
    message:
      "De periode eindigt vóór het begin. Voer eerst de vroegste datum in, bijvoorbeeld 2026-01 - 2026-06.",
    description:
      "Error when the header Time range ends before it begins. The example is literal filter syntax",
  },
  "common.errors.invalidFilterExpression": {
    message:
      'De filterexpressie kan niet worden gelezen. Controleer de aanhalingstekens en syntaxis, bijvoorbeeld payee:"Coffee" of #trip.',
    description:
      "Error when the header payee/tag filter expression cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.filterPatternTooLong": {
    message:
      "Een patroon in het veld ‘Filter’ is te lang. Gebruik maximaal 256 tekens.",
    description:
      "Error when a regular expression in the header Filter field exceeds 256 characters",
  },
  "common.errors.filterPatternTooComplex": {
    message:
      "Een patroon in het veld ‘Filter’ is te complex. Een herhaald deel kan op meerdere manieren op dezelfde tekst passen. Verwijder een overbodige herhaling, zoals ‘.*’.",
    description:
      "Error when a regular expression in the header Filter field contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.filterTooDeep": {
    message:
      "De expressie in het veld ‘Filter’ is meer dan 100 niveaus diep genest. Verwijder overbodige haakjes of herhaalde mintekens.",
    description:
      "Error when the expression in the header Filter field exceeds 100 nested levels",
  },
  "common.errors.tooManyIntervals": {
    message:
      "Dit rapport zou in meer intervallen worden opgesplitst dan één rapport kan tonen (hoogstens tien jaar aan dagen). Kies een langer interval of verklein het tijdfilter.",
    description:
      "Error when the ledger refuses a report because its interval splits the period into more intervals than one report holds (3,660, ten years of days); the reader can pick a longer interval or narrow the header Time filter",
  },
  "common.errors.unsupportedConversion": {
    message:
      "Dit rapport kan niet naar de gekozen valuta worden geconverteerd. Kies een andere conversie.",
    description:
      "Error when the server refuses a report's conversion (the Converted to <currency> choice in the report's conversion selector); the selector is shown below the message so the reader can pick another conversion, such as At Cost",
  },
  "common.errors.invalidAccountFilter": {
    message:
      "Het rekeningfilter is geen rekeningnaam of patroon dat dit grootboek kan lezen. Probeer Expenses:Food, of een patroon zoals Assets:Bank:(Checking|Savings) of .*Food.*.",
    description:
      "Error when the header Account filter is neither an account name nor a pattern the ledger can compile; examples are literal account syntax",
  },
  "common.errors.accountFilterTooLong": {
    message: "Het rekeningfilter is te lang. Gebruik maximaal 256 tekens.",
    description: "Error when the header Account filter exceeds 256 characters",
  },
  "common.errors.accountFilterTooComplex": {
    message:
      "Het patroon in het rekeningfilter is te complex. Een herhaald deel kan op meerdere manieren op dezelfde tekst passen. Verwijder een overbodige herhaling, zoals ‘.*’.",
    description:
      "Error when the header Account filter contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.validationFailed": {
    message: "Validatie mislukt. Controleer je invoer en probeer het opnieuw.",
    description: "Error shown when input validation fails (VALIDATION_FAILED)",
  },
  "common.errors.billedByAppStore": {
    message:
      "Dit abonnement wordt gefactureerd via de App Store. Beheer het op je iPhone of iPad: Instellingen → je naam → Abonnementen.",
    description:
      "A Stripe action refused because the App Store bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.billedByGooglePlay": {
    message:
      "Dit abonnement wordt gefactureerd via Google Play. Beheer het op de abonnementenpagina van Google Play.",
    description:
      "A Stripe action refused because Google Play bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.ownerLimitReached": {
    message:
      "Dit grootboek heeft de limiet van het abonnement van de eigenaar bereikt. De eigenaar kan die verhogen.",
    description:
      "A limit set by the ledger owner's plan (RESOURCE_LIMIT_REACHED, LEDGER_OWNER)",
  },
  "common.errors.limitReached": {
    message: "Je hebt een limiet bereikt die niet verandert met een upgrade.",
    description: "A limit no plan sets (RESOURCE_LIMIT_REACHED with no owner)",
  },
  "common.errors.ledgerSizeLimitReached": {
    message:
      "Door deze wijziging zou het grootboek over zijn groottelimiet gaan. Bestanden of boekingen verwijderen maakt ruimte vrij, en alleen het abonnement van de eigenaar kan de limiet verhogen.",
    description:
      "A write refused because the ledger would grow past the size limit its owner's plan sets (RESOURCE_LIMIT_REACHED, resource ledgerSizeKb), where the sizes are not known",
  },
  "common.errors.ledgerSizeOwnerUpgrade": {
    message:
      "Door deze wijziging zou het grootboek {size} groot worden, boven de groottelimiet van {limit}. Verwijder bestanden of boekingen om ruimte vrij te maken, of upgrade je abonnement om de limiet te verhogen.",
    description:
      "The ledger's owner, where billing is shown: a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units, such as '100.4 MB' and '100 MB'",
  },
  "common.errors.ledgerSizeOwner": {
    message:
      "Door deze wijziging zou het grootboek {size} groot worden, boven de groottelimiet van {limit}. Verwijder bestanden of boekingen om ruimte vrij te maken.",
    description:
      "The ledger's owner, where billing is hidden (inside the mobile app): a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.ledgerSizeOwnerPlan": {
    message:
      "Door deze wijziging zou het grootboek {size} groot worden, boven de groottelimiet van {limit}. Bestanden of boekingen verwijderen maakt ruimte vrij; alleen de eigenaar van het grootboek kan de limiet verhogen.",
    description:
      "A collaborator (or a reader not known to be the owner): a write refused because the ledger would grow past the size limit its owner's plan sets; no purchase is offered. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.entryMaybeSaved": {
    message:
      "Deze boeking werd nog opgeslagen en staat mogelijk al in je grootboek. Controleer het journaal voordat je haar opnieuw opslaat.",
    description:
      "Shown when an entry save was still in progress after every retry (w3-routine/m61)",
  },
  "common.errors.ledgerCreateUnconfirmed": {
    message:
      "De server heeft het nieuwe grootboek niet bevestigd. Kies opnieuw ‘Grootboek aanmaken’; het wordt niet twee keer aangemaakt.",
    description:
      "Shown when no answer came back to a new ledger, which may exist: creating it again opens it. Names the button of page.dashboard.createLedger",
  },
  "common.errors.conflict": {
    message:
      "Deze wijziging conflicteert met de huidige status. Vernieuw de pagina en probeer het opnieuw.",
    description:
      "Error shown when a change conflicts with current state (CONFLICT)",
  },
  "common.errors.rateLimited": {
    message: "Te veel verzoeken. Wacht even en probeer het opnieuw.",
    description: "Error shown when the user is rate limited (RATE_LIMITED)",
  },
  "common.errors.internal": {
    message: "Er is iets misgegaan aan onze kant. Probeer het later opnieuw.",
    description:
      "Error shown for unexpected server errors (INTERNAL_SERVER_ERROR)",
  },
  "common.errors.serviceUnavailable": {
    message: "De service is tijdelijk niet beschikbaar. Probeer het zo weer.",
    description:
      "Error shown when a backing service is down (SERVICE_UNAVAILABLE)",
  },
  "common.errors.aiTokensUsed": {
    message:
      "Deze poging heeft een deel van de AI-tokens van deze maand verbruikt.",
    description:
      "Follows the message of a failed AI request, such as a parse or a category suggestion, that the AI had answered, so it counts in the month's AI tokens",
  },
  "common.errors.resourceLimitReached": {
    message:
      "Je hebt de limiet van je abonnement bereikt. Upgrade om door te gaan.",
    description:
      "Error shown when a plan resource limit is hit (RESOURCE_LIMIT_REACHED)",
  },
  "common.errors.operationNotAllowed": {
    message: "Deze actie is niet toegestaan.",
    description:
      "Error shown when business rules forbid the action (OPERATION_NOT_ALLOWED)",
  },
  "common.errors.premiumRequired": {
    message: "Deze functie vereist een Premium-abonnement.",
    description:
      "Error shown when a feature needs a premium plan (PREMIUM_REQUIRED)",
  },
  "common.errors.unbalanced": {
    message:
      "De boekingsregels zijn niet in balans. Pas een bedrag aan en probeer het opnieuw.",
    description:
      "Error shown when the ledger refuses a transaction whose postings do not balance (UNBALANCED)",
  },
  "common.errors.notConfigured": {
    message: "Deze functie is niet ingesteld op deze server.",
    description:
      "Lead-in shown before the server's own message and operator hint when the deployment has not configured a feature, such as the AI model or file storage (CONFIGURATION_ERROR)",
  },
  "common.writeLeftErrors": {
    message: "Opgeslagen, maar je grootboek meldt nu een fout: {error}",
    description:
      "Warning after a write that succeeded but left the ledger with a new validation error; {error} is the first new error",
  },
  "common.viewErrors": {
    message: "Fouten bekijken",
    description: "Action that opens the ledger's Errors page",
  },
  "common.errors.wouldBreakLedger": {
    message: "Dit zou een fout aan je grootboek toevoegen: {detail}",
    description:
      "Error shown when the ledger refuses entries that would add bean-check errors; {detail} is the ledger’s own error text, e.g. Duplicate open directive for Assets:Cash (main.bean:74)",
  },
  "common.errors.network": {
    message:
      "Verbindingsprobleem. Controleer je internetverbinding en probeer het opnieuw.",
    description:
      "Error shown when the network request itself fails (offline, DNS)",
  },
  "common.errors.generic": {
    message: "Er is iets misgegaan. Probeer het opnieuw.",
    description: "Generic fallback error message for unrecognized errors",
  },
  "common.errorBoundary.title": {
    message: "Er is iets misgegaan",
    description: "Title of the error boundary fallback panel",
  },
  "common.errorBoundary.description": {
    message:
      "Deze sectie kon niet worden weergegeven. De rest van de pagina zou moeten blijven werken.",
    description: "Body of the error boundary fallback panel",
  },
  "common.errorBoundary.updateTitle": {
    message: "Er is een nieuwe versie beschikbaar",
    description:
      "Title of the error boundary fallback when the page predates a deploy",
  },
  "common.errorBoundary.updateDescription": {
    message:
      "Deze pagina is bijgewerkt terwijl je hem open had. Laad hem opnieuw om verder te gaan.",
    description:
      "Body of the error boundary fallback when the page predates a deploy",
  },
  "common.reloadPage": {
    message: "Pagina opnieuw laden",
    description: "Button that reloads the whole page",
  },
  "common.copyCode": {
    message: "Code kopiëren",
    description: "Aria label for the copy button on code blocks",
  },
  "common.copiedToClipboard": {
    message: "Gekopieerd naar het klembord",
    description: "Toast after content was copied to the clipboard",
  },
  "common.copyFailed": {
    message: "Kopiëren mislukt",
    description: "Toast when copying to the clipboard failed",
  },
  "common.outOfDateRefresh": {
    message: "Verouderd — klik om te vernieuwen",
    description: "Tooltip for refreshing a stale ledger",
  },
  "common.ledgerRefreshing": {
    message: "Het grootboek wordt vernieuwd…",
    description:
      "Notification after the reader starts refreshing a stale ledger",
  },
  "common.printoutOutOfDate": {
    message:
      "Deze afdruk is mogelijk verouderd: het grootboek kon niet worden vernieuwd.",
    description:
      "Line at the top of a printed ledger page or statement whose last refresh failed",
  },
  "common.view": {
    message: "Bekijken",
    description: "Accessible label for a view selector",
  },
  "common.today": {
    message: "Vandaag",
    description: "Button that selects today's date",
  },
  "common.author": {
    message: "Auteur",
    description: "Label for an author",
  },
  "common.from": {
    message: "Vanaf",
    description: "Label for a source branch or account",
  },
  "common.to": {
    message: "Aan",
    description: "Label for a destination branch or account",
  },
  "common.option": {
    message: "Optie",
    description: "Table heading for an option name",
  },
  "common.value": {
    message: "Waarde",
    description: "Table heading for an option value",
  },
  "common.otherBalancesLabel": {
    message: "Alle bedragen voor {account}",
    description:
      "Accessible name for the control that reveals every non-primary commodity amount in a statement row. {account} is the account or summary row name.",
  },
  "common.showLess": {
    message: "Minder tonen",
    description:
      "Label that collapses a revealed list back to its compact form",
  },
  "common.moreCount": {
    message: "+{count} meer",
    description: "Count of additional hidden items",
  },
  "common.hideCharts": {
    message: "Diagrammen verbergen",
    description: "Accessible label for hiding report charts",
  },
  "common.showCharts": {
    message: "Grafieken weergeven",
    description: "Accessible label for showing report charts",
  },
  "component.combobox.useCustomValue": {
    message: 'Druk op Enter om "{value}" te gebruiken',
    description: "Hint for accepting a custom combobox value",
  },
  "common.whatsNew": {
    message: "Wat is nieuw",
    description:
      "Section heading and header control label for product releases",
  },
  "common.whatsNewUnread_one": {
    message: "{count} update sinds je laatste bezoek",
    description:
      "Count of releases published since the user's last visit (singular, contains {count})",
  },
  "common.whatsNewUnread_other": {
    message: "{count} updates sinds je laatste bezoek",
    description:
      "Count of releases published since the user's last visit (plural, contains {count})",
  },
  "common.whatsNewMarkRead": {
    message: "Alles als gelezen markeren",
    description: "Button that clears every unread release flag",
  },
  "common.whatsNewChangelog": {
    message: "Wijzigingslogboek",
    description: "Link from the What's new block to the full changelog page",
  },
  "common.whatsNewUnreadFlag": {
    message: "Ongelezen",
    description:
      "Screen-reader label for the ! flag on a release the user has not seen",
  },
  "common.whatsNewReadFlag": {
    message: "Gelezen",
    description:
      "Screen-reader label for the * flag on a release the user has seen",
  },
  "common.whatsNewExpand": {
    message: "Recente releases tonen",
    description:
      "Aria label of the chevron that expands the collapsed What's new line",
  },
  "common.whatsNewCollapse": {
    message: "Recente releases verbergen",
    description:
      "Aria label of the chevron that collapses the expanded What's new block",
  },
  "common.whatsNewUnread": {
    message: "{count} updates sinds je laatste bezoek",
    description:
      "Base key for plural selection; i18next picks the _one or _other variant",
  },
  "common.whatsNewUpToDate": {
    message: "Je bent helemaal bij",
    description:
      "Description under the What's new heading when every release has been read",
  },
  "common.failedRenewal": {
    message:
      "We konden {card} niet belasten voor {plan}. Werk de kaart bij vóór {date} om {plan} te houden.",
    description:
      "Banner while a renewal payment is past due: the card, the plan and the next retry date",
  },
  "common.failedRenewalUpdate": {
    message: "Betaalmethode bijwerken",
    description: "Button that opens the billing portal to fix a failed renewal",
  },
  "common.failedRenewalYourCard": {
    message: "je kaart",
    description: "Stands in for the card name when it is unknown",
  },
  "common.failedRenewalDismiss": {
    message: "Nu verbergen",
    description:
      "Accessible name of the button that hides the failed-renewal banner for this session",
  },
  "common.collapseSidebar": {
    message: "Zijbalk inklappen",
    description:
      "Control at the bottom of the ledger sidebar that collapses it to its icon rail",
  },
  "common.expandSidebar": {
    message: "Zijbalk uitklappen",
    description:
      "Control at the bottom of the ledger sidebar's icon rail that expands it to show its labels",
  },
  "common.openAccount.currencies": {
    message: "Valuta’s",
    description:
      "Label of the optional Open Account field naming the only commodities a new account may hold",
  },
  "common.openAccount.currenciesHint": {
    message:
      "Optioneel. De enige valuta’s die de rekening mag bevatten, zoals USD of EUR, gescheiden door komma’s. Laat leeg om alle toe te staan.",
    description:
      "Help under the Open Account currencies field; left empty, the account is opened without a currency constraint",
  },
  "common.openAccount.booking": {
    message: "Boekingsmethode",
    description:
      "Label of the optional Open Account select choosing how sales reduce the account's lots (Beancount's booking method)",
  },
  "common.openAccount.bookingDefault": {
    message: "Standaard van het grootboek",
    description:
      "Booking method choice that writes no method, so the ledger's own default applies",
  },
  "common.openAccount.bookingHint": {
    message: "Optioneel. Hoe een verkoop kiest welke loten hij vermindert.",
    description: "Help under the Open Account booking method select",
  },
  // Sidebar labels for pages whose own catalog loads with the page (w1/m51).
  "plaid.sidebar.label": {
    message: "Banksynchronisatie",
    description:
      "Main ledger sidebar nav label for the bank/Plaid page — a stable noun that covers both the not-yet-connected (connect a bank) and already-connected (review bank transactions) states, unlike an action phrase such as 'Connect Bank'",
  },
  "page.bql.query": {
    message: "Query",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.budget.budget": {
    message: "Budget",
    description: "Page title and label for the budget feature",
  },
  // Shared ledger-page and billing copy; the rest of userSettings loads with
  // the settings pages (w1/m51).
  "userSettings.invite": {
    message: "Uitnodigen",
    description: "Invite action button",
  },
  "userSettings.dangerZone": {
    message: "Gevarenzone",
    description: "Section title for dangerous account actions",
  },
  "userSettings.themeLight": {
    message: "Licht",
    description: "Light theme option",
  },
  "userSettings.themeSystem": {
    message: "Systeem",
    description: "System theme option (follows OS preference)",
  },
  "userSettings.theme": {
    message: "Thema",
    description: "Label for theme selection",
  },
  "userSettings.themeDark": {
    message: "Donker",
    description: "Dark theme option",
  },
  "userSettings.currentLanguage": {
    message: "Taal",
    description: "Label showing current language selection",
  },
  "userSettings.monthly": {
    message: "Maandelijks",
    description: "Monthly frequency option",
  },
  "userSettings.weekly": {
    message: "Wekelijks",
    description: "Weekly frequency option",
  },
  "userSettings.manageOnGooglePlay": {
    message: "Beheren op Google Play",
    description: "Link to Google Play's subscriptions page",
  },
  "userSettings.billing": {
    message: "Facturering",
    description: "Section header for billing management",
  },
  "userSettings.freePlan": {
    message: "Gratis abonnement",
    description: "Display name for the free tier",
  },
  "userSettings.enterprisePlan": {
    message: "Zakelijk",
    description: "Display name for the enterprise tier",
  },
  "userSettings.featureAutomationIntegrations": {
    message: "Geavanceerde automatisering en integraties",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureMultiEntity": {
    message: "Consolidatie van meerdere entiteiten",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureOidcSso": {
    message: "Single sign-on (SSO) via OIDC",
    description:
      "Plan feature from the pricing table; OIDC and SSO stay as written",
  },
  "userSettings.featureAutomaticBackups": {
    message: "Automatische back-ups",
    description: "Plan feature from the pricing table",
  },
  "userSettings.deferredStartAppStore": {
    message:
      "Je App Store-abonnement eindigt op {date}. Dit abonnement begint dan.",
    description: "A Stripe plan that starts when an App Store plan ends",
  },
  "userSettings.overlapGooglePlay": {
    message:
      "Je Google Play-abonnement loopt tot {date}, en dit abonnement wordt vandaag gefactureerd.",
    description:
      "A Stripe plan charged today beside a running Google Play plan",
  },
  "userSettings.deferredStartGooglePlay": {
    message:
      "Je Google Play-abonnement eindigt op {date}. Dit abonnement begint dan.",
    description: "A Stripe plan that starts when a Google Play plan ends",
  },
  "userSettings.billedByAppStore": {
    message: "Gefactureerd via de App Store",
    description: "Billing source on the plan card: the App Store",
  },
  "userSettings.overlapAppStore": {
    message:
      "Je App Store-abonnement loopt tot {date}, en dit abonnement wordt vandaag gefactureerd.",
    description: "A Stripe plan charged today beside a running App Store plan",
  },
  "userSettings.billedByGooglePlay": {
    message: "Gefactureerd via Google Play",
    description: "Billing source on the plan card: Google Play",
  },
  // Sidebar, Overview and plan copy; the rest of aiAgent loads with Ask AI
  // (w31-routine/760).
  "aiAgent.title": {
    message: "Vraag Beancount.io",
    description: "Title for AI chat feature",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "Vraag me iets over dit grootboek...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "Vragen",
    description: "Button text to submit quick question",
  },
  "aiAgent.upgradeTitle": {
    message: "AI-tokens raken op",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message:
      "Deze maand gebruikte tokens ({used} van {max}). Stap over op een hoger abonnement voor meer tokens.",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "Upgraden",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "Premium",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "Groei",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "Organisatie",
    description: "Organization tier name",
  },
  "aiAgent.perMonth": {
    message: "/mnd",
    description: "Per month pricing suffix",
  },
  "aiAgent.tokensPerMonth": {
    message: "{count} tokens / maand",
    description: "Number of AI tokens included in a tier",
  },
  "aiAgent.popular": {
    message: "Populair",
    description: "Badge label for the most popular tier",
  },
  // Named outside their own pages, which load the rest of their keys
  // (w31-routine/761).
  "journal.addNewJournalEntry": {
    message: "Nieuwe journaalpost toevoegen",
    description: "Aria label for add new journal entry button",
  },
  "journal.balance": {
    message: "Saldo",
    description: "Balance entry type",
  },
  "journal.close": {
    message: "Sluiten",
    description: "Close account entry type filter",
  },
  "journal.custom": {
    message: "Aangepast",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "Goed",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "Gebeurtenis",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "Zoekopdracht",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "Datum",
    description: "Label for date field",
  },
  "journal.document": {
    message: "Document",
    description: "Document entry type filter",
  },
  "journal.entryNotFound": {
    message: "Boeking niet gevonden in {ledgerName}",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "De boeking is mogelijk gewijzigd of verwijderd. Bij het wijzigen van een boeking verandert de link ernaartoe.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.journal": {
    message: "Journaal",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.newEntry": {
    message: "Nieuwe boeking",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "Geen valuta's gevonden",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "Geen journaalposten gevonden voor de huidige filters.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noNarrationsFound": {
    message: "Geen omschrijvingen gevonden",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "Geen begunstigden gevonden",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "Notitie",
    description: "Note entry type",
  },
  "journal.open": {
    message: "Openen",
    description: "Open account entry type filter",
  },
  "journal.pad": {
    message: "Pad",
    description: "Pad entry type filter",
  },
  "journal.price": {
    message: "Prijs",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "Selecteer rekening...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "Selecteer valuta...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "Selecteer omschrijving...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "Selecteer begunstigde...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.transaction": {
    message: "Transactie",
    description: "Singular form of transaction",
  },
  "journal.accountNotOpen": {
    message: "{account} is niet geopend in dit grootboek.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "{account} ook openen op {date}",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} is op {date} gesloten, vóór deze boeking.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} wordt pas op {date} geopend, na deze boeking.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "{account} is alleen geopend voor {currencies}, dus het grootboek weigert {currency}.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "page.accounts.account": {
    message: "Rekening",
    description: "Table column header for account name",
  },
  "page.accounts.accountNeedsChild": {
    message: "Voeg na {root} een naam toe, zoals in {example}.",
    description:
      "Validation error for a bare account root. {root} is the configured root and {example} is a valid full account name.",
  },
  "page.accounts.accountMustStartWith": {
    message: "Rekening moet beginnen met een van: {prefixes}",
    description: "Validation error when account prefix is invalid",
  },
  "page.accounts.accountAlreadyOpen": {
    message: "{account} is al geopend (sinds {date}).",
    description:
      "Validation error when the account to open is already open; {account} is the name, {date} its open date",
  },
  "page.accounts.accountAlreadyClosed": {
    message:
      "{account} is op {date} gesloten; Beancount staat heropenen niet toe.",
    description:
      "Validation error when the account to open was opened and later closed; {account} is the name, {date} its close date",
  },
  "page.accounts.accountClosesLater": {
    message:
      "{account} is al geopend in dit grootboek en wordt gesloten op {date}.",
    description:
      "Validation error for a duplicate account scheduled to close. {account} is the account name and {date} is its future close date.",
  },
  "page.accounts.accountNameRequired": {
    message: "Rekeningnaam is verplicht",
    description: "Validation error when account name field is empty",
  },
  "page.accounts.accountNameInvalid": {
    message:
      "Gebruik door dubbele punten gescheiden rekeningdelen zonder spaties of lege onderdelen",
    description:
      "Validation error when the account name is not a complete Beancount account token",
  },
  "page.accounts.accountNameWhitespace": {
    message: "Rekeningnamen mogen geen spaties bevatten.",
    description: "Validation error when the account name contains whitespace",
  },
  "page.accounts.accountNameEmptyComponent": {
    message:
      "Verwijder het lege deel: geen “::” en geen “:” aan het begin of einde.",
    description:
      "Validation error when the account name has an empty colon-separated part",
  },
  "page.accounts.accountNameComponentStart": {
    message:
      "Elk deel moet beginnen met een hoofdletter of een cijfer 0–9 — “{component}” doet dat niet (bijvoorbeeld Assets:Bank).",
    description:
      "Validation error when a part does not start with an uppercase letter or digit; {component} is that part",
  },
  "page.accounts.accountNameFirstComponentStart": {
    message:
      "Het deel direct na {root} moet beginnen met een hoofdletter of een cijfer 0–9 — “{component}” doet dat niet. Een deel daaronder mag beginnen met een letter als 食, zoals in Expenses:Food:食物.",
    description:
      "Validation error when the part right after the root starts with a caseless or titlecase letter, which stock Beancount refuses there; {root} is the root and {component} that part",
  },
  "page.accounts.accountNameRoot": {
    message:
      "“{component}” kan geen rekeningnaam beginnen: gebruik een hoofdletter gevolgd door letters, cijfers of koppeltekens, zoals in Assets.",
    description:
      "Validation error when the account's root is not a capital letter followed by letters, digits or hyphens; {component} is the root",
  },
  "page.accounts.accountNameInvalidCharacter": {
    message:
      "“{component}” mag alleen letters, cijfers en koppeltekens bevatten.",
    description:
      "Validation error when a part contains a character other than letters, digits and hyphens; {component} is that part",
  },
  "page.accounts.accounts": {
    message: "Rekeningen",
    description: "Page title for the accounts list page",
  },
  "page.accounts.allTypes": {
    message: "Alle typen",
    description: "Filter option to show all event types",
  },
  "page.accounts.closed": {
    message: "Gesloten",
    description: "Badge text showing an account is closed",
  },
  "page.accounts.closes": {
    message: "Sluit op",
    description: "Badge before an account's future close date",
  },
  "page.accounts.noAccountsFound": {
    message: "Geen rekeningen gevonden",
    description: "Empty state title when no accounts exist or match filters",
  },
  "page.accounts.searchAccounts": {
    message: "Rekeningen zoeken...",
    description: "Placeholder text for accounts search input",
  },
  "page.accounts.type": {
    message: "Type",
    description: "Table column header for type",
  },
  "page.commodities.commodities": {
    message: "Goederen",
    description: "Commodities/currencies view in ledger",
  },
  "page.documents.documents": {
    message: "Documenten",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "Bestandsnaam",
    description: "Table column header for filename",
  },
  "page.errors.errors": {
    message: "Fouten",
    description: "Errors in ledger file parsing",
  },
  "page.errors.line": {
    message: "Regel",
    description: "Table column header for line number",
  },
  "page.events.events": {
    message: "Gebeurtenissen",
    description: "Events in the ledger",
  },
  "page.holdings.holdings": {
    message: "Bezittingen",
    description: "Holdings/investments view in ledger",
  },
  "page.statistics.statistics": {
    message: "Statistieken",
    description: "Statistics about the ledger",
  },
  "page.settings.makePublicTitle": {
    message: "Dit grootboek openbaar maken?",
    description:
      "Title of the confirmation before a private ledger becomes public",
  },
  "page.settings.makePublicDescription": {
    message:
      "Iedereen met de link, en zoekmachines, kan dan de transacties, saldi, bestanden en volledige wijzigingsgeschiedenis van dit grootboek zien, inclusief elke eerdere versie van elk bestand en de naam en het e-mailadres van de auteur van elke wijziging.",
    description: "What becomes visible when a private ledger is made public",
  },
  "page.settings.makePublic": {
    message: "Openbaar maken",
    description: "Button that confirms making a private ledger public",
  },

  "common.earlierSaveTitle": {
    message:
      "Deze boeking staat mogelijk al in je grootboek door een eerdere poging",
    description:
      "Title of the question in New Entry when the entry was not saved, because an earlier save of it, perhaps with other content, got no answer and may be in the ledger",
  },
  "common.earlierSaveDescription": {
    message:
      "Deze keer is er niets opgeslagen. Staat de boeking in het journaal, corrigeer haar dan daar. Zo niet, sla dan over een minuut opnieuw op, of sla haar op als een andere boeking.",
    description:
      "Follows common.earlierSaveTitle. The link common.earlierSaveJournal and the button common.saveAsAnother follow; the form's own button saves again",
  },
  "common.earlierSaveJournal": {
    message: "Journaal bekijken",
    description:
      "Link in the question of common.earlierSaveTitle that opens the Journal on the day of that earlier save, in a new tab",
  },
  "common.saveAsAnother": {
    message: "Opslaan als andere boeking",
    description:
      "Button that saves the entry as one of its own, next to the earlier one",
  },
};

export default nlCommon;
