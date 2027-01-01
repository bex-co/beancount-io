export interface TranslationEntry {
  message: string;
  description: string;
}

const deCommon: Record<string, TranslationEntry> = {
  "common.filteredTransactions_one": {
    message: "{shown} von {count} Transaktion",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_other": {
    message: "{shown} von {count} Transaktionen",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.moreItemsLoaded_one": {
    message: "{count} weiterer Eintrag geladen",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_other": {
    message: "{count} weitere Einträge geladen",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.noMoreResults": {
    message: "Keine weiteren Ergebnisse",
    description: "Visible end-of-list feedback after all results have loaded",
  },
  "common.showingResultsRange": {
    message: "Ergebnisse {first}–{last} von {total}",
    description: "Current pagination range and total result count",
  },

  "common.writeAccess.signIn": {
    message: "Anmelden",
    description: "Link to sign in from a write-only page",
  },
  "common.accountColumn": {
    message: "Konto",
    description: "Table column header for account names",
  },
  "common.actions": {
    message: "Aktionen",
    description: "Table header for actions column",
  },
  "common.back": {
    message: "Zurück",
    description: "Button label to go back to previous page",
  },
  "common.bankAlsoConnected": {
    message:
      "{institution} ist auch mit {ledgers} verbunden. Dort kann die Verbindung ebenfalls enden und dann eine neue Anmeldung brauchen. Gelöscht wird dort nichts.",
    description:
      "Follows the question before a bank is disconnected or a ledger is deleted, which ends the user's connection to that bank. The same user has connected the same bank to other ledgers, and some banks then end those connections too; it is not known whether this one does - interpolation: {institution} is the bank's name, {ledgers} a list of one or more ledger names",
  },
  "common.beancountLogo": {
    message: "Beancount-Logo",
    description: "Alt text for Beancount logo",
  },
  "common.cancel": {
    message: "Abbrechen",
    description: "Button label to cancel action",
  },
  "common.clearInput": {
    message: "Löschen",
    description: "Aria label for clear input button",
  },
  "common.closeDialog": {
    message: "Schließen",
    description: "Screen reader label for close dialog button",
  },
  "common.closeMessage": {
    message: "Meldung schließen",
    description:
      "Screen reader label for the button that closes a toast message",
  },
  "common.collaboratorsLimit": {
    message: "Mitarbeiter-Limit",
    description: "Title for collaborator limit information",
  },
  "common.collaboratorsLimitReached": {
    message: "Mitarbeiter-Limit erreicht",
    description: "Title when collaborator limit is reached",
  },
  "common.collaboratorsUsage_one": {
    message: "{used} von {max} Mitarbeiter",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.collaboratorsUsage_other": {
    message: "{used} von {max} Mitarbeitern",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.copied": {
    message: "Kopiert",
    description: "Status message indicating content was copied",
  },
  "common.copy": {
    message: "Kopieren",
    description: "Button label to copy content",
  },
  "common.delete": {
    message: "Löschen",
    description: "Button label to delete item",
  },
  "common.directives": {
    message: "Direktiven",
    description:
      "Unit label for beancount directive count (e.g. '842 / 1000 directives')",
  },
  "common.directivesLimitApproaching": {
    message: "Sie nähern sich dem Limit Ihres kostenlosen Plans",
    description:
      "Secondary text shown when a ledger's directive usage is between 90% and 100% of the free-tier limit",
  },
  "common.directivesLimitReached": {
    message: "Limit des kostenlosen Plans erreicht",
    description:
      "Secondary text shown when a ledger's directive usage is at or over the free-tier limit",
  },
  "common.edit": {
    message: "Bearbeiten",
    description: "Button label to edit item",
  },
  "common.editorFailedToLoad": {
    message:
      "Der Editor konnte nicht geladen werden. Laden Sie die Seite neu, um es erneut zu versuchen.",
    description:
      "Message shown when editor initialization fails, with page reload as recovery",
  },
  "common.errorDescription": {
    message:
      "Wir sind auf einen unerwarteten Fehler gestoßen. Bitte versuchen Sie es erneut oder kehren Sie zur vorherigen Seite zurück.",
    description: "Error page description",
  },
  "common.errorDetails": {
    message: "Fehlerdetails",
    description: "Label for expandable error details section",
  },
  "common.errorOccurred": {
    message: "Ein Fehler ist aufgetreten",
    description: "Generic error message for error pages",
  },
  "common.errorTitle": {
    message: "Etwas ist schiefgelaufen",
    description: "Error page title",
  },
  "common.failedToLoadData": {
    message: "Laden der Daten fehlgeschlagen",
    description: "Error title when data fails to load",
  },
  "common.failedToLoadLedger": {
    message: "Laden des Hauptbuchs fehlgeschlagen",
    description: "Error title when ledger fails to load",
  },
  "common.goBack": {
    message: "Zurück",
    description: "Button text to go back to previous page",
  },
  "common.goHome": {
    message: "Zur Startseite",
    description: "Button text to return to home page",
  },
  "common.goToNextPage": {
    message: "Zur nächsten Seite",
    description: "Aria label for next page button",
  },
  "common.goToPreviousPage": {
    message: "Zur vorherigen Seite",
    description: "Aria label for previous page button",
  },
  "common.import": {
    message: "Importieren",
    description: "Label for import dropdown button",
  },
  "common.manualImport": {
    message: "Eintrag hinzufügen",
    description: "Label for add entry menu item (opens new entry dialog)",
  },
  "common.manualImportDesc": {
    message: "Transaktion, Saldo oder Notiz",
    description: "Description for add entry menu item",
  },
  "common.smartImport": {
    message: "Intelligenter Import",
    description: "Label for smart import menu item (navigates to import page)",
  },
  "common.smartImportDesc": {
    message: "Kontoauszüge, CSV, PDF oder Scans",
    description: "Description for smart import menu item",
  },
  "common.linkImport": {
    message: "Bank verbinden",
    description:
      "Label for link account menu item (navigates to Plaid bank linking page)",
  },
  "common.linkImportDesc": {
    message: "Transaktionen automatisch synchronisieren",
    description:
      "Description for link account menu item, emphasizing automatic sync via Plaid vs. manual/file import",
  },
  "common.uploadReceipt": {
    message: "Beleg hochladen",
    description:
      "Label for upload receipt menu item (navigates to receipt page)",
  },
  "common.uploadReceiptDesc": {
    message: "Belege per KI scannen",
    description: "Description for upload receipt menu item",
  },
  "common.invalidParameters": {
    message: "Ungültige URL-Parameter",
    description: "Title for validation error page",
  },
  "common.invalidParametersDescription": {
    message:
      "Die bereitgestellten URL-Parameter sind nicht gültig. Bitte überprüfen Sie den Link und versuchen Sie es erneut.",
    description: "Description for validation error page",
  },
  "common.ledgerNavigation": {
    message: "Hauptbuch",
    description: "Accessible name for the ledger sidebar navigation landmark",
  },
  "common.ledgerSettings": {
    message: "Hauptbuch-Einstellungen",
    description:
      "Navigation label for ledger-specific settings page in sidebar",
  },
  "common.ledgersLimit": {
    message: "Hauptbuch-Limit",
    description: "Title for ledger limit information",
  },
  "common.ledgersLimitReached": {
    message: "Hauptbuch-Limit erreicht",
    description: "Title when ledger limit is reached",
  },
  "common.ledgersUsage_one": {
    message: "{used} von {max} Hauptbuch",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_other": {
    message: "{used} von {max} Hauptbüchern",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.loading": {
    message: "laden...",
    description: "Loading state message",
  },
  "common.loadingData": {
    message: "Daten werden geladen...",
    description: "Generic loading state message",
  },
  "common.morePages": {
    message: "Weitere Seiten",
    description: "Screen reader label for pagination ellipsis",
  },
  "common.nearLimit": {
    message: "nahe am Limit",
    description: "Indicator that user is close to their limit",
  },
  "common.networkConnectionFailed": {
    message: "Netzwerkverbindung fehlgeschlagen",
    description: "Error title when network connection fails",
  },
  "common.networkErrorDescription": {
    message:
      "Verbindung zum Server nicht möglich. Bitte überprüfen Sie Ihre Internetverbindung und versuchen Sie es erneut.",
    description: "Detailed description of network error",
  },
  "common.next": {
    message: "Weiter",
    description: "Button label to proceed to next step",
  },
  "common.nextPage": {
    message: "Weiter",
    description: "Text label for next page button",
  },
  "common.noDataFound": {
    message: "Keine Daten gefunden.",
    description: "Message when no data is available",
  },
  "common.notifications": {
    message: "Benachrichtigungen",
    description:
      "Accessible name of the region every toast notification appears in; its keyboard shortcut (alt+T) is appended after it",
  },
  "common.noResultsFound": {
    message: "Keine Ergebnisse gefunden.",
    description: "Message when search returns no results",
  },
  "common.otherColumn": {
    message: "Sonstige",
    description: "Table column header for other currencies/amounts",
  },
  "common.authorizationLinkInvalid": {
    message: "Anmeldelink unvollständig",
    description:
      "Title of the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.authorizationLinkInvalidDescription": {
    message:
      "Diesem Autorisierungslink fehlen Angaben oder er ist abgelaufen. Beginnen Sie erneut in der App oder dem Dienst, der Sie hierher geschickt hat.",
    description:
      "Explanation on the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.attachmentUnavailable": {
    message: "Anhang nicht verfügbar",
    description:
      "Title of the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.attachmentUnavailableDescription": {
    message:
      "Diese Datei ist nicht im Hauptbuch oder Sie haben keinen Zugriff darauf. Öffnen Sie das Hauptbuch, um seine aktuellen Anhänge zu finden.",
    description:
      "Explanation on the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.pageNotFound": {
    message: "Seite nicht gefunden",
    description: "Title for 404 page",
  },
  "common.pageNotFoundDescription": {
    message:
      "Die gesuchte Seite existiert nicht oder wurde an einen anderen Ort verschoben.",
    description: "Description for 404 page",
  },
  "common.paginationNav": {
    message: "Paginierung",
    description: "Aria label for pagination navigation",
  },
  "common.previous": {
    message: "Vorherige",
    description: "Text label for previous page button",
  },
  "common.relatedPages": {
    message: "Verwandte Seiten",
    description: "Aria label for related pages navigation",
  },
  "common.save": {
    message: "Speichern",
    description: "Button label to save changes",
  },
  "common.saving": {
    message: "Speichern...",
    description: "Saving state message",
  },
  "common.seeAlso": {
    message: "Verwandte Seiten",
    description: "Heading for related pages navigation section",
  },
  "common.selectAView": {
    message: "Ansicht wählen",
    description: "Placeholder for responsive tab trigger",
  },
  "common.dashboardNavigation": {
    message: "Dashboard",
    description:
      "Accessible name for the dashboard sidebar navigation landmark",
  },
  "common.dateInputFormat": {
    message: "Datum als {pattern} oder {iso} eingeben",
    description:
      "Tooltip on date inputs naming the accepted formats. {pattern} is the active language's date order and {iso} is the ISO fallback.",
  },
  "common.selectDate": {
    message: "Datum auswählen",
    description: "Screen reader label for date picker button",
  },
  "common.userMenu": {
    message: "Benutzermenü",
    description: "Accessible name for the user account menu trigger",
  },
  "common.settings": {
    message: "Einstellungen",
    description: "Navigation label for settings page",
  },
  "common.sidebar": {
    message: "Seitenleiste",
    description: "Title for sidebar",
  },
  "common.sidebarDescription": {
    message: "Zeigt die mobile Seitenleiste an.",
    description: "Description of mobile sidebar for screen readers",
  },
  "common.skipToContent": {
    message: "Zum Hauptinhalt springen",
    description:
      "Skip link that moves keyboard focus past the primary sidebar into the main content region",
  },
  "common.stars": {
    message: "Sterne",
    description: "Navigation label for starred ledgers page",
  },
  "common.status": {
    message: "Status",
    description: "Table column header for status",
  },
  "common.toggleAccountChildren": {
    message: "Unterkonten von {account} ein- oder ausklappen",
    description:
      "Accessible name for statement hierarchy expand/collapse buttons",
  },
  "common.toggleSidebar": {
    message: "Seitenleiste umschalten",
    description: "Tooltip for toggle sidebar button",
  },
  "common.tryAgain": {
    message: "Erneut versuchen",
    description: "Button to retry failed action",
  },
  "common.unexpectedError": {
    message:
      "Beim Laden des Hauptbuchs ist ein unerwarteter Fehler aufgetreten.",
    description: "Generic unexpected error message",
  },
  "common.unknown": {
    message: "Unbekannt",
    description: "Placeholder for unknown or missing values",
  },
  "common.updating": {
    message: "Wird aktualisiert...",
    description: "Updating state message",
  },
  "common.upgradeToPro": {
    message: "Auf Pro upgraden",
    description:
      "Short CTA button shown in the sidebar directive-usage indicator once a ledger is approaching or over its free-tier directive limit",
  },
  "common.billedTwiceAppStore": {
    message:
      "Sie zahlen doppelt: über Stripe und den App Store. Kündigen Sie eines unter „Abrechnung“ oder auf Ihrem iPhone oder iPad.",
    description:
      "Banner: an account billed by Stripe and the App Store at once",
  },
  "common.billedTwiceGooglePlay": {
    message:
      "Sie zahlen doppelt: über Stripe und Google Play. Kündigen Sie eines unter „Abrechnung“ oder bei Google Play.",
    description: "Banner: an account billed by Stripe and Google Play at once",
  },
  "common.billedTwiceByStores": {
    message:
      "Sie zahlen doppelt: Zwei Store-Abonnements werden verlängert. Kündigen Sie eines dort, wo Sie es gekauft haben.",
    description: "Banner: an account with two store subscriptions renewing",
  },
  "common.googlePlayPaymentProblem": {
    message:
      "Google Play konnte diesen Plan nicht abbuchen. Aktualisieren Sie Ihre Zahlungsmethode, um ihn zu behalten.",
    description: "Banner: Google Play could not collect a renewal",
  },
  "common.upgradeInIosApp": {
    message: "In der iOS-App upgraden",
    description: "Where an App Store subscriber upgrades",
  },
  "common.upgradeInAndroidApp": {
    message: "In der Android-App upgraden",
    description: "Where a Google Play subscriber upgrades",
  },
  "common.ownerCanRaiseLimit": {
    message: "Nur der Eigentümer dieses Hauptbuchs kann dieses Limit erhöhen.",
    description: "A collaborator at a limit only the ledger owner can raise",
  },
  "common.ledgerSize": {
    message: "Hauptbuchgröße",
    description:
      "Label in the sidebar usage card: the space the open ledger's files take, attached documents included",
  },
  "common.ledgerSizeUsage": {
    message: "{used} von {limit}",
    description:
      "The open ledger's size against the limit its owner's plan sets, in the sidebar usage card, e.g. '12.3 MB of 100 MB'. {used} and {limit} are sizes already written with their units",
  },
  "common.ledgerSizeLimitApproaching": {
    message: "Sie nähern sich dem Größenlimit dieses Hauptbuchs",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size is between 90% and 100% of the plan's size limit",
  },
  "common.ledgerSizeLimitReached": {
    message:
      "Dieses Hauptbuch hat sein Größenlimit erreicht. Das Löschen von Dateien oder Buchungen gibt Speicherplatz frei.",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size has reached the plan's size limit",
  },
  "common.upgradeForSpace": {
    message: "Für mehr Speicherplatz upgraden",
    description:
      "Short button in the sidebar usage card that opens Billing on the next plan, whose ledgers may be larger",
  },
  "common.ownerLedgerSizeLimit": {
    message:
      "Dieses Hauptbuch ist nahe am Größenlimit seines Eigentümers ({limit}). Das Löschen von Dateien oder Buchungen gibt Speicherplatz frei; nur der Eigentümer kann das Limit erhöhen.",
    description:
      "A collaborator, in the sidebar usage card, when the ledger is at 90% or more of the size limit its owner's plan sets. {limit} is a size such as '100 MB'",
  },
  "common.upgradeToUnlock": {
    message: "Upgraden zum Freischalten",
    description: "Button text to upgrade subscription",
  },
  "common.userEmailFallback": {
    message: "benutzer@beispiel.de",
    description: "Fallback email when user email is not available",
  },
  "common.userFallback": {
    message: "Benutzer",
    description: "Fallback username when user data is not available",
  },
  "common.download": {
    message: "Herunterladen",
    description: "Auto-generated from code usage",
  },
  "common.downloadFailed": {
    message:
      "Die Datei konnte nicht heruntergeladen werden. Bitte versuchen Sie es erneut.",
    description:
      "Error shown when the browser could not generate a file download",
  },
  "common.moreActions": {
    message: "Weitere Aktionen",
    description: "Label for dropdown menu with additional actions",
  },
  "common.learnMore": {
    message: "Mehr erfahren",
    description: "Link text to learn more about a topic",
  },
  "common.pageDescription.account": {
    message:
      "Kontodetailansicht für {ledgerName}. Analysieren Sie Transaktionen, Salden und Kontohistorie.",
    description: "Description for account page",
  },
  "common.pageDescription.ask": {
    message:
      "Salden abfragen, Buchungen prüfen oder Belege und Kontoauszüge (PDF, CSV, Bilder) anhängen, um {ledgerName} zu aktualisieren.",
    description: "Description for AI ask page",
  },
  "common.pageDescription.balanceSheet": {
    message:
      "Bilanzansicht für {ledgerName}. Analysieren Sie Vermögenswerte, Verbindlichkeiten und Eigenkapital zu jedem Zeitpunkt.",
    description: "Description for balance sheet page",
  },
  "common.pageDescription.cashFlow": {
    message:
      "Kapitalflussrechnung für {ledgerName} ansehen. Verfolgen Sie operative, investive und finanzielle Zahlungsströme im Zeitverlauf.",
    description: "Description for cash flow page",
  },
  "common.pageDescription.commodities": {
    message:
      "Sehen Sie die in {ledgerName} erfassten Kurspaare und die Wechselkurshistorie jedes einzelnen.",
    description: "Description for commodities page",
  },
  "common.pageDescription.documents": {
    message:
      "Dokumente anzeigen, die an Transaktionen in {ledgerName} angehängt sind. Überprüfen Sie Belege, Rechnungen und Begleitdokumentation.",
    description: "Description for documents page",
  },
  "common.pageDescription.errors": {
    message:
      "Parse- und Validierungsfehler in {ledgerName} anzeigen. Beheben Sie Probleme, um genaue Finanzberichte sicherzustellen.",
    description: "Description for errors page",
  },
  "common.pageDescription.events": {
    message:
      "Zeigen Sie die in {ledgerName} erfassten Ereignisdirektiven an. Jeder Eintrag hat ein Datum, einen Typ und eine Beschreibung – etwa einen Wechsel des Wohnorts oder des Arbeitgebers.",
    description: "Description for events page",
  },
  "common.pageDescription.holdings": {
    message:
      "Analysieren Sie Ihre aktuellen Bestände und Ihr Portfolio in {ledgerName}. Zeigen Sie Vermögensaufteilung, Marktwerte und nicht realisierte Gewinne an.",
    description: "Description for holdings page",
  },
  "common.pageDescription.import": {
    message:
      "Transaktionen zu {ledgerName} aus Kontoauszügen oder Belegen hinzufügen. Unterstützt CSV, PDF, OFX und Bilddateien bis 10 MB.",
    description: "Description for import page",
  },
  "common.pageDescription.incomeStatement": {
    message:
      "Einnahmen- und Ausgabenansicht für {ledgerName}. Verfolgen Sie Einnahmen, Ausgaben und Rentabilität im Zeitverlauf.",
    description: "Description for income statement page",
  },
  "common.pageDescription.overview": {
    message:
      "Finanz-Dashboard für {ledgerName}. Überprüfen Sie Kontostände, Vermögensentwicklung und Einnahmen-/Ausgabenzusammenfassungen.",
    description: "Description for overview page",
  },
  "common.pageDescription.query": {
    message:
      "BQL (Beancount Query Language)-Abfragen gegen {ledgerName} ausführen. Filtern und analysieren Sie Ihre Finanzdaten mit SQL-ähnlicher Syntax.",
    description: "Description for query page",
  },
  "common.pageDescription.settings": {
    message:
      "Einstellungen für {ledgerName} konfigurieren. Verwalten Sie Namen, Beschreibung, Sichtbarkeit und Mitarbeiter des Hauptbuchs.",
    description: "Description for settings page",
  },
  "common.pageDescription.statistics": {
    message:
      "Hauptbuchstatistiken für {ledgerName} anzeigen. Analysieren Sie Transaktionszahlen, Kontonutzung und Datenqualitätsmetriken.",
    description: "Description for statistics page",
  },
  "common.pageDescription.trialBalance": {
    message:
      "Saldenbilanz für {ledgerName}. Überprüfen Sie Soll und Haben in allen Konten.",
    description: "Description for trial balance page",
  },
  "common.postings": {
    message: "Buchungen",
    description: "Auto-generated from code usage",
  },
  "common.relatedLinks.balanceSheet": {
    message: "Bilanz",
    description: "Link label for balance sheet page",
  },
  "common.relatedLinks.cashFlow": {
    message: "Kapitalflussrechnung",
    description: "Link label for cash flow page",
  },
  "common.relatedLinks.commodities": {
    message: "Waren",
    description: "Link label for commodities page",
  },
  "common.relatedLinks.documents": {
    message: "Dokumente",
    description: "Link label for documents page",
  },
  "common.relatedLinks.errors": {
    message: "Fehler",
    description: "Link label for errors page",
  },
  "common.relatedLinks.events": {
    message: "Ereignisse",
    description: "Link label for events page",
  },
  "common.relatedLinks.files": {
    message: "Dateien",
    description: "Link label for files page",
  },
  "common.relatedLinks.holdings": {
    message: "Bestände",
    description: "Link label for holdings page",
  },
  "common.relatedLinks.import": {
    message: "Importieren",
    description: "Link label for import page",
  },
  "common.relatedLinks.incomeStatement": {
    message: "Gewinn- und Verlustrechnung",
    description: "Link label for income statement page",
  },
  "common.relatedLinks.journal": {
    message: "Journal",
    description: "Link label for journal page",
  },
  "common.relatedLinks.overview": {
    message: "Übersicht",
    description: "Link label for overview page",
  },
  "common.relatedLinks.query": {
    message: "Abfrage",
    description: "Link label for query page",
  },
  "common.relatedLinks.statistics": {
    message: "Statistiken",
    description: "Link label for statistics page",
  },
  "common.relatedLinks.trialBalance": {
    message: "Saldenbilanz",
    description: "Link label for trial balance page",
  },
  "common.relatedLinks.versionHistory": {
    message: "Versionsverlauf",
    description: "Link label for version history page",
  },
  "common.results": {
    message: "Ergebnisse",
    description: "Auto-generated from code usage",
  },
  "common.success": {
    message: "Erfolg",
    description: "Auto-generated from code usage",
  },
  "common.assets": {
    message: "Vermögen",
    description: "Assets category in accounting",
  },
  "component.conversionSelect.atCost": {
    message: "Zu Anschaffungskosten",
    description: "Conversion option for cost-based display",
  },
  "component.conversionSelect.atMarketValue": {
    message: "Zum Marktwert",
    description: "Conversion option for market value display",
  },
  "common.reports": {
    message: "Berichte",
    description: "Navigation group label for financial reports",
  },
  "common.advanced": {
    message: "Erweitert",
    description: "Navigation group label for advanced ledger tools",
  },
  "common.helpAndSupport": {
    message: "Hilfe und Support",
    description: "Accessible label for the help and support menu",
  },
  "common.helpCenter": {
    message: "Hilfe-Center",
    description: "Menu item linking to product documentation",
  },
  "common.helpCenterDescription": {
    message: "Anleitungen und Dokumentation durchsuchen",
    description: "Description for the help center menu item",
  },
  "common.communitySupport": {
    message: "Community-Support",
    description: "Menu item linking to the community support channel",
  },
  "common.communitySupportDescription": {
    message: "Fragen Sie die Community auf Telegram",
    description: "Description for the community support menu item",
  },
  "common.requestFeature": {
    message: "Funktion vorschlagen",
    description: "Menu item linking to the feature request page on GitHub",
  },
  "common.requestFeatureDescription": {
    message: "Teilen Sie Ideen mit oder melden Sie Fehler auf GitHub",
    description: "Description for the request a feature menu item",
  },
  "common.balanceSheet": {
    message: "Bilanz",
    description: "Navigation label for balance sheet financial report",
  },
  "component.searchControls.filters": {
    message: "Filter",
    description: "Button that opens reporting filters on narrow layouts",
  },
  "component.searchControls.done": {
    message: "Fertig",
    description:
      "Button at the foot of the phone filter sheet: filters apply as they are chosen, so this returns to the results",
  },
  "component.searchControls.filtersTitle": {
    message: "Filter",
    description: "Title of the narrow reporting filters sheet",
  },
  "component.searchControls.filtersDescription": {
    message: "Zeitraum, Konto oder Payee/Tag für diese Seite ändern.",
    description: "Description under the narrow filters sheet title",
  },
  "component.searchControls.clearAll": {
    message: "Alle löschen",
    description: "Button text to clear all filters",
  },
  "component.conversionSelect.convertedTo": {
    message: "Umgerechnet in",
    description: "Prefix for currency conversion option",
  },
  "component.intervalSelect.daily": {
    message: "Täglich",
    description: "Daily interval option",
  },
  "common.equity": {
    message: "Eigenkapital",
    description: "Equity category in accounting",
  },
  "component.errorState.title": {
    message: "Fehler beim Laden der Daten",
    description: "Error message when data fails to load",
  },
  "common.expenses": {
    message: "Aufwendungen",
    description: "Expenses category in accounting",
  },
  "component.searchControls.failedToLoad": {
    message: "Filteroptionen konnten nicht geladen werden",
    description: "Error message when filter options fail to load",
  },
  "component.searchControls.filterByTagPayee": {
    message: "Nach Tag, Zahlungsempfänger filtern...",
    description: "Placeholder for filter input with tags and payees",
  },
  "component.markFilterLink.filterJournal": {
    message: "Journal nach {mark} filtern",
    description:
      "Accessible name and tooltip of a #tag or ^link badge that opens the Journal filtered by it; {mark} is the tag or link, prefix included",
  },
  "component.markFilterLink.addToFilter": {
    message: "Nach {mark} filtern",
    description:
      "Accessible name and tooltip of a #tag or ^link on a Journal row that adds it to the filter of the list it is in; {mark} is the tag or link, prefix included",
  },
  "common.income": {
    message: "Erträge",
    description: "Income category in accounting",
  },
  "common.cashFlow": {
    message: "Kapitalflussrechnung",
    description: "Navigation label for cash flow financial report",
  },
  "common.incomeStatement": {
    message: "Gewinn- und Verlustrechnung",
    description: "Navigation label for income statement financial report",
  },
  "common.liabilities": {
    message: "Verbindlichkeiten",
    description: "Liabilities category in accounting",
  },
  "common.netProfit": {
    message: "Nettogewinn",
    description: "Label for net profit section",
  },
  "common.netWorth": {
    message: "Nettowert",
    description: "Label for net worth section",
  },
  "component.accountCombobox.noAccountsFound": {
    message: "Keine Konten gefunden",
    description: "Message when no accounts match search",
  },
  "component.suggestions.unavailable": {
    message:
      "Vorschläge konnten nicht geladen werden. Sie können trotzdem einen Wert eingeben.",
    description:
      "Notice under a form field when its suggestions failed to load; the field still accepts typed text",
  },
  "component.sourceFileCombobox.placeholder": {
    message: "Dateien suchen...",
    description: "Placeholder for ledger file search",
  },
  "component.sourceFileCombobox.noFilesFound": {
    message: "Keine Dateien gefunden",
    description: "Message when no ledger files match search",
  },
  "component.emptyState.title": {
    message: "Keine Daten verfügbar",
    description: "Title when no data is available",
  },
  "component.emptyState.noDataForFilters": {
    message: "Keine Daten für ausgewählte Filter",
    description: "Auto-generated from code usage",
  },
  "component.combobox.noMatchesFound": {
    message: "Keine Übereinstimmungen gefunden",
    description: "Message when search returns no results in combobox",
  },
  "component.ledgerActivity.committed": {
    message: "Commit in {ledger}",
    description:
      "Activity line for a commit to a ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "component.ledgerActivity.created": {
    message: "Hauptbuch {ledger} erstellt",
    description:
      "Activity line for a newly created ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "common.overview": {
    message: "Übersicht",
    description: "Navigation label for overview/dashboard page",
  },
  "component.errorState.retry": {
    message: "Bitte versuchen Sie es später erneut",
    description: "Generic retry message",
  },
  "component.intervalSelect.quarterly": {
    message: "Vierteljährlich",
    description: "Quarterly interval option",
  },
  "component.accountCombobox.placeholder": {
    message: "Konten suchen...",
    description: "Placeholder for account search",
  },
  "component.accountCombobox.accountList": {
    message: "Konten",
    description:
      "Accessible name of the list of accounts under the account search field",
  },
  "component.conversionSelect.placeholder": {
    message: "Umrechnung auswählen",
    description: "Placeholder for conversion select dropdown",
  },
  "component.intervalSelect.placeholder": {
    message: "Zeitraum auswählen",
    description: "Placeholder for interval select dropdown",
  },
  "component.searchControls.time": {
    message: "Zeit",
    description: "Placeholder for time filter",
  },
  "common.trialBalance": {
    message: "Saldenbilanz",
    description: "Navigation label for trial balance report",
  },
  "component.combobox.placeholder": {
    message: "Zum Suchen eingeben...",
    description: "Placeholder for search input in filter combobox",
  },
  "component.conversionSelect.units": {
    message: "Einheiten",
    description: "Conversion option for unit display",
  },
  "component.intervalSelect.yearly": {
    message: "Jährlich",
    description: "Yearly interval option",
  },
  "component.intervalSelect.fiscalYear": {
    message: "Pro Geschäftsjahr",
    description:
      "Fiscal year interval option, shown when the ledger's fiscal year is not the calendar year",
  },
  "component.intervalSelect.fiscalQuarter": {
    message: "Pro Geschäftsquartal",
    description:
      "Fiscal quarter interval option, shown when the ledger's fiscal year starts on the first of a month",
  },
  "component.searchControls.account": {
    message: "Konto",
    description: "Placeholder for account filter",
  },
  "common.error": {
    message: "Fehler",
    description: "Generic error label",
  },
  "common.draftSessionSignedOut": {
    message:
      "Sie wurden abgemeldet. Melden Sie sich in einem neuen Tab erneut an und kehren Sie hierher zurück, um Ihre Eingaben zu speichern.",
    description:
      "Notice next to an unsaved draft kept open when the user is signed out",
  },
  "common.signInRequired": {
    message: "Anmeldung erforderlich",
    description:
      "Badge of a ledger's error page when the user must sign in to see it",
  },
  "common.errors.unauthenticated": {
    message: "Bitte melden Sie sich an, um fortzufahren.",
    description: "Error shown when the user must sign in (UNAUTHENTICATED)",
  },
  "common.errors.forbidden": {
    message: "Sie haben keine Berechtigung für diese Aktion.",
    description: "Error shown when the user lacks permission (FORBIDDEN)",
  },
  "common.errors.notFound": {
    message: "Die angeforderte Ressource wurde nicht gefunden.",
    description: "Error shown when a resource does not exist (NOT_FOUND)",
  },
  "common.errors.badUserInput": {
    message:
      "Einige Angaben sind ungültig. Bitte überprüfen Sie sie und versuchen Sie es erneut.",
    description: "Error shown for invalid client input (BAD_USER_INPUT)",
  },
  "common.errors.fileContentTooLarge": {
    message:
      "Die Datei darf höchstens 1 MiB groß sein. Teilen Sie sie in kleinere Dateien auf und versuchen Sie es erneut.",
    description:
      "Shown after a whole-file write is refused for its size. MiB is mebibyte.",
  },
  "common.discardDraftTitle": {
    message: "Eingaben verwerfen?",
    description:
      "Title of the confirmation before a dialog with unsaved input closes",
  },
  "common.discardDraftDescription": {
    message: "Ihre Eingaben wurden nicht gespeichert.",
    description:
      "Body of the confirmation before a dialog with unsaved input closes",
  },
  "common.keepEditing": {
    message: "Weiter bearbeiten",
    description: "Button that keeps the dialog and its unsaved input open",
  },
  "common.discardDraft": {
    message: "Verwerfen",
    description: "Button that closes the dialog and discards its unsaved input",
  },
  "common.leaveReadingTitle": {
    message: "Seite verlassen, während die KI arbeitet?",
    description:
      "Title of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingDescription": {
    message:
      "Wenn Sie die Seite jetzt verlassen, geht das Ergebnis verloren, und ein neuer Versuch verbraucht wieder KI-Tokens.",
    description:
      "Body of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingStay": {
    message: "Bleiben",
    description: "Button that stays on the page until AI is done",
  },
  "common.leaveReadingLeave": {
    message: "Seite verlassen",
    description: "Button that leaves the page and gives up AI's result",
  },
  "common.amountRecordedAs": {
    message: "Wird als {value} gebucht",
    description:
      "Shown under an amount field when the booked ledger decimal differs from what was typed, such as 4,50 recorded as 4.50; {value} is that decimal",
  },
  "common.amountAmbiguous": {
    message: "Welchen Betrag meinen Sie mit „{text}“?",
    description:
      "Question under an amount field when a lone separator before three digits could be a thousands group or a decimal, as in 4.500 in German; buttons with both readings follow it. {text} is what was typed",
  },
  "common.currencyFormat": {
    message: "Schreiben Sie die Währung in Großbuchstaben, z. B. USD.",
    description:
      "Form validation for a currency that is not in Beancount's commodity syntax, such as a lowercase usd",
  },
  "common.amountTooLong": {
    message: "Beträge dürfen höchstens 28 Ziffern haben.",
    description: "Form validation for an amount past the ledger's 28 digits",
  },
  "common.errors.invalidCurrency": {
    message:
      "„{value}“ ist keine gültige Währung. Schreiben Sie Währungen in Großbuchstaben, z. B. USD.",
    description:
      "The ledger refused a write because a currency is not valid; {value} is the currency as typed",
  },
  "common.errors.invalidAmount": {
    message:
      "„{value}“ ist kein lesbarer Betrag. Geben Sie eine Zahl mit höchstens 28 Ziffern ein.",
    description:
      "The ledger refused a write because an amount is not a number it can read; {value} is the amount as sent",
  },
  "common.errors.amountTooLong": {
    message:
      "„{value}“ hat mehr als 28 Ziffern. Beträge dürfen höchstens 28 Ziffern haben.",
    description:
      "The ledger refused a write because an amount has more than 28 digits; {value} is the amount as sent",
  },
  "common.errors.invalidAccount": {
    message: "„{value}“ ist kein gültiger Kontoname.",
    description:
      "The ledger refused a write because an account name is not valid; {value} is the name as typed",
  },
  "common.errors.invalidTag": {
    message: "„{value}“ ist kein gültiges Tag.",
    description:
      "The ledger refused a write because a tag is not valid; {value} is the tag as typed",
  },
  "common.errors.invalidLink": {
    message: "„{value}“ ist kein gültiger Link.",
    description:
      "The ledger refused a write because a link is not valid; {value} is the link as typed",
  },
  "common.errors.invalidFlag": {
    message: "„{value}“ ist keine gültige Markierung.",
    description:
      "The ledger refused a write because a flag is not valid; {value} is the flag as typed",
  },
  "common.errors.invalidTimeFilter": {
    message:
      "Der Zeitfilter ist kein Datum oder Zeitraum, den dieses Hauptbuch versteht. Versuchen Sie 2026, 2026-08, 2026-Q3, month oder einen Bereich wie 2026-01 - 2026-06.",
    description:
      "Error when the header Time filter cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.reversedTimeFilter": {
    message:
      "Der Zeitraum endet vor seinem Beginn. Geben Sie das frühere Datum zuerst ein, zum Beispiel 2026-01 - 2026-06.",
    description:
      "Error when the header Time range ends before it begins. The example is literal filter syntax",
  },
  "common.errors.invalidFilterExpression": {
    message:
      'Der Filterausdruck kann nicht gelesen werden. Prüfen Sie Anführungszeichen und Syntax, zum Beispiel payee:"Coffee" oder #trip.',
    description:
      "Error when the header payee/tag filter expression cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.filterPatternTooLong": {
    message:
      "Ein Muster im Feld „Filter“ ist zu lang. Verwenden Sie höchstens 256 Zeichen.",
    description:
      "Error when a regular expression in the header Filter field exceeds 256 characters",
  },
  "common.errors.filterPatternTooComplex": {
    message:
      "Ein Muster im Feld „Filter“ ist zu komplex. Ein wiederholter Teil kann auf mehrere Arten zum selben Text passen. Entfernen Sie eine überflüssige Wiederholung wie „.*“.",
    description:
      "Error when a regular expression in the header Filter field contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.filterTooDeep": {
    message:
      "Der Filterausdruck ist über 100 Ebenen tief verschachtelt. Entfernen Sie überflüssige Klammern oder wiederholte Minuszeichen.",
    description:
      "Error when the expression in the header Filter field exceeds 100 nested levels",
  },
  "common.errors.tooManyIntervals": {
    message:
      "Dieser Bericht würde in mehr Intervalle zerfallen, als ein Bericht anzeigen kann (höchstens zehn Jahre in Tagen). Wählen Sie ein längeres Intervall oder grenzen Sie den Zeitfilter ein.",
    description:
      "Error when the ledger refuses a report because its interval splits the period into more intervals than one report holds (3,660, ten years of days); the reader can pick a longer interval or narrow the header Time filter",
  },
  "common.errors.unsupportedConversion": {
    message:
      "Dieser Bericht kann nicht in die gewählte Währung umgerechnet werden. Wählen Sie eine andere Umrechnung.",
    description:
      "Error when the server refuses a report's conversion (the Converted to <currency> choice in the report's conversion selector); the selector is shown below the message so the reader can pick another conversion, such as At Cost",
  },
  "common.errors.invalidAccountFilter": {
    message:
      "Der Kontofilter ist weder ein Kontoname noch ein Muster, das dieses Hauptbuch lesen kann. Versuchen Sie Expenses:Food oder ein Muster wie Assets:Bank:(Checking|Savings) oder .*Food.*.",
    description:
      "Error when the header Account filter is neither an account name nor a pattern the ledger can compile; examples are literal account syntax",
  },
  "common.errors.accountFilterTooLong": {
    message:
      "Der Kontofilter ist zu lang. Verwenden Sie höchstens 256 Zeichen.",
    description: "Error when the header Account filter exceeds 256 characters",
  },
  "common.errors.accountFilterTooComplex": {
    message:
      "Das Muster im Kontofilter ist zu komplex. Ein wiederholter Teil kann auf mehrere Arten zum selben Text passen. Entfernen Sie eine überflüssige Wiederholung wie „.*“.",
    description:
      "Error when the header Account filter contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.validationFailed": {
    message:
      "Die Validierung ist fehlgeschlagen. Bitte überprüfen Sie Ihre Eingaben und versuchen Sie es erneut.",
    description: "Error shown when input validation fails (VALIDATION_FAILED)",
  },
  "common.errors.billedByAppStore": {
    message:
      "Dieser Plan wird über den App Store abgerechnet. Verwalten Sie ihn auf Ihrem iPhone oder iPad: Einstellungen → Ihr Name → Abonnements.",
    description:
      "A Stripe action refused because the App Store bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.billedByGooglePlay": {
    message:
      "Dieser Plan wird über Google Play abgerechnet. Verwalten Sie ihn auf der Abo-Seite von Google Play.",
    description:
      "A Stripe action refused because Google Play bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.ownerLimitReached": {
    message:
      "Dieses Hauptbuch hat das Limit des Plans seines Eigentümers erreicht. Der Eigentümer kann es erhöhen.",
    description:
      "A limit set by the ledger owner's plan (RESOURCE_LIMIT_REACHED, LEDGER_OWNER)",
  },
  "common.errors.limitReached": {
    message:
      "Sie haben ein Limit erreicht, das sich durch ein Upgrade nicht ändert.",
    description: "A limit no plan sets (RESOURCE_LIMIT_REACHED with no owner)",
  },
  "common.errors.ledgerSizeLimitReached": {
    message:
      "Diese Änderung würde das Hauptbuch über sein Größenlimit bringen. Das Löschen von Dateien oder Buchungen gibt Speicherplatz frei, und nur der Plan des Eigentümers kann das Limit erhöhen.",
    description:
      "A write refused because the ledger would grow past the size limit its owner's plan sets (RESOURCE_LIMIT_REACHED, resource ledgerSizeKb), where the sizes are not known",
  },
  "common.errors.ledgerSizeOwnerUpgrade": {
    message:
      "Durch diese Änderung würde das Hauptbuch auf {size} anwachsen, über sein Größenlimit von {limit}. Löschen Sie Dateien oder Buchungen, um Speicherplatz freizugeben, oder führen Sie ein Upgrade Ihres Plans durch, um das Limit zu erhöhen.",
    description:
      "The ledger's owner, where billing is shown: a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units, such as '100.4 MB' and '100 MB'",
  },
  "common.errors.ledgerSizeOwner": {
    message:
      "Durch diese Änderung würde das Hauptbuch auf {size} anwachsen, über sein Größenlimit von {limit}. Löschen Sie Dateien oder Buchungen, um Speicherplatz freizugeben.",
    description:
      "The ledger's owner, where billing is hidden (inside the mobile app): a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.ledgerSizeOwnerPlan": {
    message:
      "Durch diese Änderung würde das Hauptbuch auf {size} anwachsen, über sein Größenlimit von {limit}. Das Löschen von Dateien oder Buchungen gibt Speicherplatz frei; nur der Eigentümer des Hauptbuchs kann das Limit erhöhen.",
    description:
      "A collaborator (or a reader not known to be the owner): a write refused because the ledger would grow past the size limit its owner's plan sets; no purchase is offered. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.entryMaybeSaved": {
    message:
      "Dieser Eintrag wurde noch gespeichert und ist möglicherweise schon in Ihrem Hauptbuch. Prüfen Sie das Journal, bevor Sie ihn erneut speichern.",
    description:
      "Shown when an entry save was still in progress after every retry (w3-routine/m61)",
  },
  "common.errors.ledgerCreateUnconfirmed": {
    message:
      "Der Server hat das neue Hauptbuch nicht bestätigt. Wählen Sie erneut „Hauptbuch erstellen“; es wird nicht doppelt erstellt.",
    description:
      "Shown when no answer came back to a new ledger, which may exist: creating it again opens it. Names the button of page.dashboard.createLedger",
  },
  "common.errors.conflict": {
    message:
      "Diese Änderung steht im Konflikt mit dem aktuellen Stand. Bitte aktualisieren Sie die Seite und versuchen Sie es erneut.",
    description:
      "Error shown when a change conflicts with current state (CONFLICT)",
  },
  "common.errors.rateLimited": {
    message:
      "Zu viele Anfragen. Bitte warten Sie einen Moment und versuchen Sie es erneut.",
    description: "Error shown when the user is rate limited (RATE_LIMITED)",
  },
  "common.errors.internal": {
    message:
      "Bei uns ist ein Fehler aufgetreten. Bitte versuchen Sie es später erneut.",
    description:
      "Error shown for unexpected server errors (INTERNAL_SERVER_ERROR)",
  },
  "common.errors.serviceUnavailable": {
    message:
      "Der Dienst ist vorübergehend nicht verfügbar. Bitte versuchen Sie es in Kürze erneut.",
    description:
      "Error shown when a backing service is down (SERVICE_UNAVAILABLE)",
  },
  "common.errors.aiTokensUsed": {
    message:
      "Dieser Versuch hat einen Teil der KI-Tokens dieses Monats verbraucht.",
    description:
      "Follows the message of a failed AI request, such as a parse or a category suggestion, that the AI had answered, so it counts in the month's AI tokens",
  },
  "common.errors.resourceLimitReached": {
    message:
      "Sie haben das Limit Ihres Tarifs erreicht. Führen Sie ein Upgrade durch, um fortzufahren.",
    description:
      "Error shown when a plan resource limit is hit (RESOURCE_LIMIT_REACHED)",
  },
  "common.errors.operationNotAllowed": {
    message: "Diese Aktion ist nicht erlaubt.",
    description:
      "Error shown when business rules forbid the action (OPERATION_NOT_ALLOWED)",
  },
  "common.errors.premiumRequired": {
    message: "Diese Funktion erfordert ein Premium-Abonnement.",
    description:
      "Error shown when a feature needs a premium plan (PREMIUM_REQUIRED)",
  },
  "common.errors.unbalanced": {
    message:
      "Die Buchungszeilen sind nicht ausgeglichen. Passen Sie einen Betrag an und versuchen Sie es erneut.",
    description:
      "Error shown when the ledger refuses a transaction whose postings do not balance (UNBALANCED)",
  },
  "common.errors.notConfigured": {
    message: "Diese Funktion ist auf diesem Server nicht eingerichtet.",
    description:
      "Lead-in shown before the server's own message and operator hint when the deployment has not configured a feature, such as the AI model or file storage (CONFIGURATION_ERROR)",
  },
  "common.writeLeftErrors": {
    message:
      "Gespeichert, aber Ihr Hauptbuch meldet jetzt einen Fehler: {error}",
    description:
      "Warning after a write that succeeded but left the ledger with a new validation error; {error} is the first new error",
  },
  "common.viewErrors": {
    message: "Fehler anzeigen",
    description: "Action that opens the ledger's Errors page",
  },
  "common.errors.wouldBreakLedger": {
    message: "Das würde Ihrem Hauptbuch einen Fehler hinzufügen: {detail}",
    description:
      "Error shown when the ledger refuses entries that would add bean-check errors; {detail} is the ledger’s own error text, e.g. Duplicate open directive for Assets:Cash (main.bean:74)",
  },
  "common.errors.network": {
    message:
      "Verbindungsproblem. Bitte überprüfen Sie Ihre Internetverbindung und versuchen Sie es erneut.",
    description:
      "Error shown when the network request itself fails (offline, DNS)",
  },
  "common.errors.generic": {
    message: "Etwas ist schiefgelaufen. Bitte versuchen Sie es erneut.",
    description: "Generic fallback error message for unrecognized errors",
  },
  "common.errorBoundary.title": {
    message: "Etwas ist schiefgelaufen",
    description: "Title of the error boundary fallback panel",
  },
  "common.errorBoundary.description": {
    message:
      "Dieser Bereich konnte nicht angezeigt werden. Der Rest der Seite sollte weiterhin funktionieren.",
    description: "Body of the error boundary fallback panel",
  },
  "common.errorBoundary.updateTitle": {
    message: "Eine neue Version ist verfügbar",
    description:
      "Title of the error boundary fallback when the page predates a deploy",
  },
  "common.errorBoundary.updateDescription": {
    message:
      "Diese Seite wurde aktualisiert, während sie geöffnet war. Laden Sie sie neu, um fortzufahren.",
    description:
      "Body of the error boundary fallback when the page predates a deploy",
  },
  "common.reloadPage": {
    message: "Seite neu laden",
    description: "Button that reloads the whole page",
  },
  "common.copyCode": {
    message: "Code kopieren",
    description: "Aria label for the copy button on code blocks",
  },
  "common.copiedToClipboard": {
    message: "In die Zwischenablage kopiert",
    description: "Toast after content was copied to the clipboard",
  },
  "common.copyFailed": {
    message: "Kopieren fehlgeschlagen",
    description: "Toast when copying to the clipboard failed",
  },
  "common.outOfDateRefresh": {
    message: "Veraltet – zum Aktualisieren klicken",
    description: "Tooltip for refreshing a stale ledger",
  },
  "common.ledgerRefreshing": {
    message: "Das Buch wird aktualisiert…",
    description:
      "Notification after the reader starts refreshing a stale ledger",
  },
  "common.printoutOutOfDate": {
    message:
      "Dieser Ausdruck ist möglicherweise veraltet: Das Buch konnte nicht aktualisiert werden.",
    description:
      "Line at the top of a printed ledger page or statement whose last refresh failed",
  },
  "common.view": {
    message: "Ansicht",
    description: "Accessible label for a view selector",
  },
  "common.today": {
    message: "Heute",
    description: "Button that selects today's date",
  },
  "common.author": {
    message: "Autor",
    description: "Label for an author",
  },
  "common.from": {
    message: "Von",
    description: "Label for a source branch or account",
  },
  "common.to": {
    message: "Zu",
    description: "Label for a destination branch or account",
  },
  "common.option": {
    message: "Option",
    description: "Table heading for an option name",
  },
  "common.value": {
    message: "Wert",
    description: "Table heading for an option value",
  },
  "common.otherBalancesLabel": {
    message: "Alle Beträge für {account}",
    description:
      "Accessible name for the control that reveals every non-primary commodity amount in a statement row. {account} is the account or summary row name.",
  },
  "common.showLess": {
    message: "Weniger anzeigen",
    description:
      "Label that collapses a revealed list back to its compact form",
  },
  "common.moreCount": {
    message: "+{count} mehr",
    description: "Count of additional hidden items",
  },
  "common.hideCharts": {
    message: "Diagramme ausblenden",
    description: "Accessible label for hiding report charts",
  },
  "common.showCharts": {
    message: "Diagramme anzeigen",
    description: "Accessible label for showing report charts",
  },
  "component.combobox.useCustomValue": {
    message: "Drücken Sie die Eingabetaste, um „{value}“ zu verwenden.",
    description: "Hint for accepting a custom combobox value",
  },
  "common.whatsNew": {
    message: "Neuigkeiten",
    description:
      "Section heading and header control label for product releases",
  },
  "common.whatsNewUnread_one": {
    message: "{count} Neuerung seit Ihrem letzten Besuch",
    description:
      "Count of releases published since the user's last visit (singular, contains {count})",
  },
  "common.whatsNewUnread_other": {
    message: "{count} Neuerungen seit Ihrem letzten Besuch",
    description:
      "Count of releases published since the user's last visit (plural, contains {count})",
  },
  "common.whatsNewMarkRead": {
    message: "Alle als gelesen markieren",
    description: "Button that clears every unread release flag",
  },
  "common.whatsNewChangelog": {
    message: "Änderungsprotokoll",
    description: "Link from the What's new block to the full changelog page",
  },
  "common.whatsNewUnreadFlag": {
    message: "Ungelesen",
    description:
      "Screen-reader label for the ! flag on a release the user has not seen",
  },
  "common.whatsNewReadFlag": {
    message: "Gelesen",
    description:
      "Screen-reader label for the * flag on a release the user has seen",
  },
  "common.whatsNewExpand": {
    message: "Aktuelle Releases anzeigen",
    description:
      "Aria label of the chevron that expands the collapsed What's new line",
  },
  "common.whatsNewCollapse": {
    message: "Aktuelle Releases ausblenden",
    description:
      "Aria label of the chevron that collapses the expanded What's new block",
  },
  "common.whatsNewUnread": {
    message: "{count} Neuerungen seit Ihrem letzten Besuch",
    description:
      "Base key for plural selection; i18next picks the _one or _other variant",
  },
  "common.whatsNewUpToDate": {
    message: "Sie sind auf dem neuesten Stand",
    description:
      "Description under the What's new heading when every release has been read",
  },
  "common.failedRenewal": {
    message:
      "Wir konnten {card} für {plan} nicht belasten. Aktualisieren Sie sie bis {date}, um {plan} zu behalten.",
    description:
      "Banner while a renewal payment is past due: the card, the plan and the next retry date",
  },
  "common.failedRenewalUpdate": {
    message: "Zahlungsmethode aktualisieren",
    description: "Button that opens the billing portal to fix a failed renewal",
  },
  "common.failedRenewalYourCard": {
    message: "Ihre Karte",
    description: "Stands in for the card name when it is unknown",
  },
  "common.failedRenewalDismiss": {
    message: "Vorerst ausblenden",
    description:
      "Accessible name of the button that hides the failed-renewal banner for this session",
  },
  "common.collapseSidebar": {
    message: "Seitenleiste einklappen",
    description:
      "Control at the bottom of the ledger sidebar that collapses it to its icon rail",
  },
  "common.expandSidebar": {
    message: "Seitenleiste ausklappen",
    description:
      "Control at the bottom of the ledger sidebar's icon rail that expands it to show its labels",
  },
  "common.openAccount.currencies": {
    message: "Währungen",
    description:
      "Label of the optional Open Account field naming the only commodities a new account may hold",
  },
  "common.openAccount.currenciesHint": {
    message:
      "Optional. Die einzigen Währungen, die das Konto enthalten darf, z. B. USD oder EUR, durch Kommas getrennt. Leer lassen, um alle zuzulassen.",
    description:
      "Help under the Open Account currencies field; left empty, the account is opened without a currency constraint",
  },
  "common.openAccount.booking": {
    message: "Buchungsmethode",
    description:
      "Label of the optional Open Account select choosing how sales reduce the account's lots (Beancount's booking method)",
  },
  "common.openAccount.bookingDefault": {
    message: "Standard des Hauptbuchs",
    description:
      "Booking method choice that writes no method, so the ledger's own default applies",
  },
  "common.openAccount.bookingHint": {
    message: "Optional. Wie ein Verkauf auswählt, welche Lose er abbaut.",
    description: "Help under the Open Account booking method select",
  },
  // Sidebar labels for pages whose own catalog loads with the page (w1/m51).
  "plaid.sidebar.label": {
    message: "Banksynchronisierung",
    description:
      "Main ledger sidebar nav label for the bank/Plaid page — a stable noun that covers both the not-yet-connected (connect a bank) and already-connected (review bank transactions) states, unlike an action phrase such as 'Connect Bank'",
  },
  "page.bql.query": {
    message: "Abfrage",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.budget.budget": {
    message: "Budget",
    description: "Page title and label for the budget feature",
  },
  // Shared ledger-page and billing copy; the rest of userSettings loads with
  // the settings pages (w1/m51).
  "userSettings.invite": {
    message: "Einladen",
    description: "Invite action button",
  },
  "userSettings.dangerZone": {
    message: "Gefahrenzone",
    description: "Section title for dangerous account actions",
  },
  "userSettings.themeLight": {
    message: "Hell",
    description: "Light theme option",
  },
  "userSettings.themeSystem": {
    message: "System",
    description: "System theme option (follows OS preference)",
  },
  "userSettings.theme": {
    message: "Design",
    description: "Label for theme selection",
  },
  "userSettings.themeDark": {
    message: "Dunkel",
    description: "Dark theme option",
  },
  "userSettings.currentLanguage": {
    message: "Sprache",
    description: "Label showing current language selection",
  },
  "userSettings.monthly": {
    message: "Monatlich",
    description: "Monthly frequency option",
  },
  "userSettings.weekly": {
    message: "Wöchentlich",
    description: "Weekly frequency option",
  },
  "userSettings.manageOnGooglePlay": {
    message: "Bei Google Play verwalten",
    description: "Link to Google Play's subscriptions page",
  },
  "userSettings.billing": {
    message: "Abrechnung",
    description: "Section header for billing management",
  },
  "userSettings.freePlan": {
    message: "Kostenloser Plan",
    description: "Display name for the free tier",
  },
  "userSettings.enterprisePlan": {
    message: "Unternehmen",
    description: "Display name for the enterprise tier",
  },
  "userSettings.featureAutomationIntegrations": {
    message: "Erweiterte Automatisierung und Integrationen",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureMultiEntity": {
    message: "Konsolidierung mehrerer Unternehmen",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureOidcSso": {
    message: "Einmalanmeldung (SSO) mit OIDC",
    description:
      "Plan feature from the pricing table; OIDC and SSO stay as written",
  },
  "userSettings.featureAutomaticBackups": {
    message: "Automatische Sicherungen",
    description: "Plan feature from the pricing table",
  },
  "userSettings.deferredStartAppStore": {
    message: "Ihr App-Store-Plan endet am {date}. Dieser Plan beginnt dann.",
    description: "A Stripe plan that starts when an App Store plan ends",
  },
  "userSettings.overlapGooglePlay": {
    message:
      "Ihr Google-Play-Plan läuft bis {date}, und dieser Plan wird heute berechnet.",
    description:
      "A Stripe plan charged today beside a running Google Play plan",
  },
  "userSettings.deferredStartGooglePlay": {
    message: "Ihr Google-Play-Plan endet am {date}. Dieser Plan beginnt dann.",
    description: "A Stripe plan that starts when a Google Play plan ends",
  },
  "userSettings.billedByAppStore": {
    message: "Abrechnung über den App Store",
    description: "Billing source on the plan card: the App Store",
  },
  "userSettings.overlapAppStore": {
    message:
      "Ihr App-Store-Plan läuft bis {date}, und dieser Plan wird heute berechnet.",
    description: "A Stripe plan charged today beside a running App Store plan",
  },
  "userSettings.billedByGooglePlay": {
    message: "Abrechnung über Google Play",
    description: "Billing source on the plan card: Google Play",
  },
  // Sidebar, Overview and plan copy; the rest of aiAgent loads with Ask AI
  // (w31-routine/760).
  "aiAgent.title": {
    message: "Beancount.io fragen",
    description: "Title for AI chat feature",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "Fragen Sie mich etwas über dieses Hauptbuch...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "Fragen",
    description: "Button text to submit quick question",
  },
  "aiAgent.upgradeTitle": {
    message: "KI-Tokens werden knapp",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message:
      "Diesen Monat verbrauchte Tokens ({used} von {max}). Wechseln Sie für mehr Tokens in einen höheren Tarif.",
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
    message: "Wachstum",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "Organisation",
    description: "Organization tier name",
  },
  "aiAgent.perMonth": {
    message: "/Mo.",
    description: "Per month pricing suffix",
  },
  "aiAgent.tokensPerMonth": {
    message: "{count} Tokens / Monat",
    description: "Number of AI tokens included in a tier",
  },
  "aiAgent.popular": {
    message: "Beliebt",
    description: "Badge label for the most popular tier",
  },
  // Named outside their own pages, which load the rest of their keys
  // (w31-routine/761).
  "journal.addNewJournalEntry": {
    message: "Neuen Journaleintrag hinzufügen",
    description: "Aria label for add new journal entry button",
  },
  "journal.balance": {
    message: "Saldo",
    description: "Balance entry type",
  },
  "journal.close": {
    message: "Schließen",
    description: "Close account entry type filter",
  },
  "journal.custom": {
    message: "Benutzerdefiniert",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "Ware",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "Ereignis",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "Abfrage",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "Datum",
    description: "Label for date field",
  },
  "journal.document": {
    message: "Dokument",
    description: "Document entry type filter",
  },
  "journal.entryNotFound": {
    message: "Eintrag in {ledgerName} nicht gefunden",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "Der Eintrag wurde möglicherweise bearbeitet oder gelöscht. Beim Bearbeiten ändert sich der Link zum Eintrag.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.journal": {
    message: "Journal",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.newEntry": {
    message: "Neuer Eintrag",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "Keine Währungen gefunden",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "Keine Journaleinträge für die aktuellen Filter gefunden.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noNarrationsFound": {
    message: "Keine Beschreibungen gefunden",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "Keine Zahlungsempfänger gefunden",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "Notiz",
    description: "Note entry type",
  },
  "journal.open": {
    message: "Eröffnen",
    description: "Open account entry type filter",
  },
  "journal.pad": {
    message: "Ausgleich",
    description: "Pad entry type filter",
  },
  "journal.price": {
    message: "Preis",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "Konto auswählen...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "Währung auswählen...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "Beschreibung auswählen...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "Zahlungsempfänger auswählen...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.transaction": {
    message: "Transaktion",
    description: "Singular form of transaction",
  },
  "journal.accountNotOpen": {
    message: "{account} ist in diesem Hauptbuch nicht eröffnet.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "{account} am {date} ebenfalls eröffnen",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} wurde am {date} geschlossen, vor dieser Buchung.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} wird erst am {date} eröffnet, nach dieser Buchung.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "{account} ist nur für {currencies} eröffnet, daher lehnt das Hauptbuch {currency} ab.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "page.accounts.account": {
    message: "Konto",
    description: "Table column header for account name",
  },
  "page.accounts.accountNeedsChild": {
    message: "Ergänzen Sie nach {root} einen Namen, etwa {example}.",
    description:
      "Validation error for a bare account root. {root} is the configured root and {example} is a valid full account name.",
  },
  "page.accounts.accountMustStartWith": {
    message: "Das Konto muss mit einem der folgenden beginnen: {prefixes}",
    description: "Validation error when account prefix is invalid",
  },
  "page.accounts.accountAlreadyOpen": {
    message: "{account} ist bereits eröffnet (seit {date}).",
    description:
      "Validation error when the account to open is already open; {account} is the name, {date} its open date",
  },
  "page.accounts.accountAlreadyClosed": {
    message:
      "{account} wurde am {date} geschlossen; Beancount erlaubt keine erneute Eröffnung.",
    description:
      "Validation error when the account to open was opened and later closed; {account} is the name, {date} its close date",
  },
  "page.accounts.accountClosesLater": {
    message:
      "{account} ist in diesem Hauptbuch bereits eröffnet und wird am {date} geschlossen.",
    description:
      "Validation error for a duplicate account scheduled to close. {account} is the account name and {date} is its future close date.",
  },
  "page.accounts.accountNameRequired": {
    message: "Kontoname ist erforderlich",
    description: "Validation error when account name field is empty",
  },
  "page.accounts.accountNameInvalid": {
    message:
      "Verwenden Sie durch Doppelpunkte getrennte Kontokomponenten ohne Leerzeichen oder leere Teile",
    description:
      "Validation error when the account name is not a complete Beancount account token",
  },
  "page.accounts.accountNameWhitespace": {
    message: "Kontonamen dürfen keine Leerzeichen enthalten.",
    description: "Validation error when the account name contains whitespace",
  },
  "page.accounts.accountNameEmptyComponent": {
    message:
      "Entfernen Sie den leeren Teil: kein „::“ und kein „:“ am Anfang oder Ende.",
    description:
      "Validation error when the account name has an empty colon-separated part",
  },
  "page.accounts.accountNameComponentStart": {
    message:
      "Jeder Teil muss mit einem Großbuchstaben oder einer Ziffer 0–9 beginnen – „{component}“ tut das nicht (zum Beispiel Assets:Bank).",
    description:
      "Validation error when a part does not start with an uppercase letter or digit; {component} is that part",
  },
  "page.accounts.accountNameFirstComponentStart": {
    message:
      "Der Teil direkt nach {root} muss mit einem Großbuchstaben oder einer Ziffer 0–9 beginnen – „{component}“ tut das nicht. Ein Teil darunter darf auch mit einem Zeichen wie 食 beginnen, zum Beispiel Expenses:Food:食物.",
    description:
      "Validation error when the part right after the root starts with a caseless or titlecase letter, which stock Beancount refuses there; {root} is the root and {component} that part",
  },
  "page.accounts.accountNameRoot": {
    message:
      "„{component}“ kann keinen Kontonamen einleiten: Verwenden Sie einen Großbuchstaben, gefolgt von Buchstaben, Ziffern oder Bindestrichen, etwa Assets.",
    description:
      "Validation error when the account's root is not a capital letter followed by letters, digits or hyphens; {component} is the root",
  },
  "page.accounts.accountNameInvalidCharacter": {
    message:
      "„{component}“ darf nur Buchstaben, Ziffern und Bindestriche enthalten.",
    description:
      "Validation error when a part contains a character other than letters, digits and hyphens; {component} is that part",
  },
  "page.accounts.accounts": {
    message: "Konten",
    description: "Page title for the accounts list page",
  },
  "page.accounts.allTypes": {
    message: "Alle Typen",
    description: "Filter option to show all event types",
  },
  "page.accounts.closed": {
    message: "Geschlossen",
    description: "Badge text showing an account is closed",
  },
  "page.accounts.closes": {
    message: "Schließt am",
    description: "Badge before an account's future close date",
  },
  "page.accounts.noAccountsFound": {
    message: "Keine Konten gefunden",
    description: "Empty state title when no accounts exist or match filters",
  },
  "page.accounts.searchAccounts": {
    message: "Konten suchen...",
    description: "Placeholder text for accounts search input",
  },
  "page.accounts.type": {
    message: "Typ",
    description: "Table column header for type",
  },
  "page.commodities.commodities": {
    message: "Waren",
    description: "Commodities/currencies view in ledger",
  },
  "page.documents.documents": {
    message: "Dokumente",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "Dateiname",
    description: "Table column header for filename",
  },
  "page.errors.errors": {
    message: "Fehler",
    description: "Errors in ledger file parsing",
  },
  "page.errors.line": {
    message: "Zeile",
    description: "Table column header for line number",
  },
  "page.events.events": {
    message: "Ereignisse",
    description: "Events in the ledger",
  },
  "page.holdings.holdings": {
    message: "Bestände",
    description: "Holdings/investments view in ledger",
  },
  "page.statistics.statistics": {
    message: "Statistiken",
    description: "Statistics about the ledger",
  },
  "page.settings.makePublicTitle": {
    message: "Dieses Hauptbuch öffentlich machen?",
    description:
      "Title of the confirmation before a private ledger becomes public",
  },
  "page.settings.makePublicDescription": {
    message:
      "Alle mit dem Link sowie Suchmaschinen können dann die Buchungen, Salden, Dateien und den vollständigen Änderungsverlauf dieses Hauptbuchs sehen – einschließlich jeder früheren Version jeder Datei sowie Name und E-Mail-Adresse des Autors jeder Änderung.",
    description: "What becomes visible when a private ledger is made public",
  },
  "page.settings.makePublic": {
    message: "Öffentlich machen",
    description: "Button that confirms making a private ledger public",
  },

  "common.earlierSaveTitle": {
    message:
      "Dieser Eintrag ist nach einem früheren Speichern möglicherweise schon in Ihrem Hauptbuch",
    description:
      "Title of the question in New Entry when the entry was not saved, because an earlier save of it, perhaps with other content, got no answer and may be in the ledger",
  },
  "common.earlierSaveDescription": {
    message:
      "Dieses Mal wurde nichts gespeichert. Wenn das Journal den Eintrag zeigt, korrigieren Sie ihn dort. Wenn nicht, speichern Sie in einer Minute noch einmal oder speichern Sie ihn als weiteren Eintrag.",
    description:
      "Follows common.earlierSaveTitle. The link common.earlierSaveJournal and the button common.saveAsAnother follow; the form's own button saves again",
  },
  "common.earlierSaveJournal": {
    message: "Journal anzeigen",
    description:
      "Link in the question of common.earlierSaveTitle that opens the Journal on the day of that earlier save, in a new tab",
  },
  "common.saveAsAnother": {
    message: "Als weiteren Eintrag speichern",
    description:
      "Button that saves the entry as one of its own, next to the earlier one",
  },
};

export default deCommon;
