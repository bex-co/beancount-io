export interface TranslationEntry {
  message: string;
  description: string;
}

const dePlaid: Record<string, TranslationEntry> = {
  // Common
  "plaid.pageTitle": {
    message: "Verbundene Konten",
    description:
      "Page heading for ledger bank connections and imported transactions",
  },
  "plaid.access.adminOnly": {
    message:
      "Nur der Eigentümer des Hauptbuchs oder ein Administrator kann Banken verbinden und verwalten.",
    description:
      "Notice shown when the viewer cannot administer ledger bank connections",
  },

  // Onboarding State - Header
  "plaid.onboarding.title": {
    message: "Konto verbinden",
    description: "Main title for onboarding page",
  },
  "plaid.onboarding.subtitle": {
    message:
      "Importieren Sie Transaktionen automatisch mit sicherer Verschlüsselung auf Bankniveau",
    description: "Subtitle for onboarding page",
  },

  // Onboarding State - Hero Section
  "plaid.onboarding.hero.title": {
    message: "Optimieren Sie Ihren Buchhaltungsworkflow",
    description: "Hero section title",
  },
  "plaid.onboarding.hero.description": {
    message:
      "Verbinden Sie Ihre Bankkonten über Plaid, um Transaktionen automatisch zu importieren, Stunden manueller Dateneingabe zu sparen und Ihr Hauptbuch in Echtzeit auf dem neuesten Stand zu halten.",
    description: "Hero section description",
  },
  "plaid.onboarding.hero.institutionsCount": {
    message: "Über 11.000 Institutionen",
    description: "Feature highlight - number of supported institutions",
  },
  "plaid.onboarding.hero.bankLevelSecurity": {
    message: "Sicherheit auf Bankniveau",
    description: "Feature highlight - security feature",
  },
  "plaid.onboarding.hero.realTimeSync": {
    message: "Echtzeit-Synchronisation",
    description: "Feature highlight - real-time syncing",
  },
  "plaid.onboarding.getStarted": {
    message: "Jetzt starten",
    description: "Button text to start connecting bank",
  },

  // Onboarding State - Benefits
  "plaid.onboarding.benefits.title": {
    message: "Warum Ihre Bank verbinden?",
    description: "Benefits section title",
  },
  "plaid.onboarding.benefits.automaticImport.title": {
    message: "Automatischer Import",
    description: "Benefit card title for automatic import",
  },
  "plaid.onboarding.benefits.automaticImport.description": {
    message:
      "Sparen Sie Stunden manueller Eingabe, indem Sie Transaktionen automatisch von Ihren Bankkonten in Echtzeit importieren. Konzentrieren Sie sich auf die Analyse, nicht auf die Dateneingabe.",
    description: "Benefit card description for automatic import",
  },
  "plaid.onboarding.benefits.bankLevelSecurity.title": {
    message: "Sicherheit auf Bankniveau",
    description: "Benefit card title for security",
  },
  "plaid.onboarding.benefits.bankLevelSecurity.description": {
    message:
      "Plaid verwendet 256-Bit-Verschlüsselung und wird von Tausenden von Finanzinstituten vertraut. Ihre Anmeldedaten werden niemals auf unseren Servern gespeichert.",
    description: "Benefit card description for security",
  },
  "plaid.onboarding.benefits.privacyFirst.title": {
    message: "Datenschutz zuerst",
    description: "Benefit card title for privacy",
  },
  "plaid.onboarding.benefits.privacyFirst.description": {
    message:
      "Wir speichern niemals Ihre Bankanmeldedaten oder verkaufen Ihre Daten. Ihre Finanzinformationen sind durch branchenführende Datenschutzstandards geschützt.",
    description: "Benefit card description for privacy",
  },

  // Onboarding State - How It Works
  "plaid.onboarding.howItWorks.title": {
    message: "So funktioniert's",
    description: "How it works section title",
  },
  "plaid.onboarding.howItWorks.description": {
    message: "Verbinden Sie Ihr Bankkonto in nur wenigen einfachen Schritten",
    description: "How it works section description",
  },
  "plaid.onboarding.howItWorks.step1.title": {
    message: "Wählen Sie Ihre Bank",
    description: "Step 1 title",
  },
  "plaid.onboarding.howItWorks.step1.description": {
    message: "Suchen Sie aus über 11.000 unterstützten Finanzinstituten",
    description: "Step 1 description",
  },
  "plaid.onboarding.howItWorks.step2.title": {
    message: "Sichere Authentifizierung",
    description: "Step 2 title",
  },
  "plaid.onboarding.howItWorks.step2.description": {
    message:
      "Melden Sie sich sicher über das Authentifizierungssystem Ihrer Bank an",
    description: "Step 2 description",
  },
  "plaid.onboarding.howItWorks.step3.title": {
    message: "Import starten",
    description: "Step 3 title",
  },
  "plaid.onboarding.howItWorks.step3.description": {
    message:
      "Ihre Transaktionen werden automatisch mit Ihrem Hauptbuch synchronisiert",
    description: "Step 3 description",
  },

  // Management State
  "plaid.management.connectAnother": {
    message: "Weitere Bank verbinden",
    description:
      "Button text to connect another bank, shown when at least one bank is already connected",
  },
  "plaid.management.connectBank": {
    message: "Bank verbinden",
    description:
      "Button text to connect a bank, shown on the connections page when no bank is connected yet",
  },
  "plaid.management.connectionsTitle": {
    message: "Bankverbindungen",
    description: "Section title for the list of connected banks",
  },
  "plaid.management.connectionsSubtitle": {
    message: "Kontozuordnungen verwalten, synchronisieren und Banken trennen.",
    description: "Section subtitle for the list of connected banks",
  },
  "plaid.management.noConnectionsTitle": {
    message: "Keine Banken verbunden",
    description:
      "Empty state title on the connections page when no bank is connected",
  },
  "plaid.management.noConnectionsDescription": {
    message:
      "Verbinden Sie eine Bank, um Transaktionen automatisch zu importieren.",
    description:
      "Empty state description on the connections page when no bank is connected",
  },
  "plaid.management.sync": {
    message: "Synchronisieren",
    description: "Button text to sync transactions across every connected bank",
  },
  "plaid.management.syncing": {
    message: "Wird synchronisiert...",
    description: "Button text while syncing every connected bank",
  },
  "plaid.management.manageBanks": {
    message: "Banken verwalten",
    description:
      "Button text linking to the dedicated bank-connection management page",
  },
  "plaid.management.toast.error": {
    message: "Fehler",
    description: "Generic error toast title",
  },
  "plaid.management.toast.syncAllComplete": {
    message: "Synchronisierung abgeschlossen",
    description: "Toast title after syncing every connected bank",
  },
  "plaid.management.toast.syncAllCompleteDescription": {
    message: "{transactions} aus {banks} synchronisiert.",
    description:
      "Toast description after syncing every connected bank - interpolation: {transactions} is plaid.management.toast.syncAllTransactionsPart, {banks} is plaid.management.toast.syncAllBanksPart; each fragment is pluralized on its own count",
  },
  "plaid.management.toast.syncAllTransactionsPart": {
    message: "{count} neue Transaktionen",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {transactions}: the number of new transactions synced, worded to fit that sentence - interpolation: {count} (base key for pluralization)",
  },
  "plaid.management.toast.syncAllTransactionsPart_one": {
    message: "{count} neue Transaktion",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {transactions}: the number of new transactions synced, worded to fit that sentence - interpolation: {count} - singular form",
  },
  "plaid.management.toast.syncAllTransactionsPart_other": {
    message: "{count} neue Transaktionen",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {transactions}: the number of new transactions synced, worded to fit that sentence - interpolation: {count} - plural form",
  },
  "plaid.management.toast.syncAllBanksPart": {
    message: "{count} Banken",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {banks}: the number of banks synced, in the grammatical case that sentence needs - interpolation: {count} (base key for pluralization)",
  },
  "plaid.management.toast.syncAllBanksPart_one": {
    message: "{count} Bank",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {banks}: the number of banks synced, in the grammatical case that sentence needs - interpolation: {count} - singular form",
  },
  "plaid.management.toast.syncAllBanksPart_other": {
    message: "{count} Banken",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {banks}: the number of banks synced, in the grammatical case that sentence needs - interpolation: {count} - plural form",
  },
  "plaid.management.toast.syncAllSkipped": {
    message: "{count} Banken müssen neu verbunden werden",
    description:
      "Toast title noting banks skipped by Sync All because they require reauthentication - interpolation: {count} (base key for pluralization)",
  },
  "plaid.management.toast.syncAllSkipped_one": {
    message: "{count} Bank muss neu verbunden werden",
    description:
      "Toast title noting banks skipped by Sync All because they require reauthentication - interpolation: {count} - singular form",
  },
  "plaid.management.toast.syncAllSkipped_other": {
    message: "{count} Banken müssen neu verbunden werden",
    description:
      "Toast title noting banks skipped by Sync All because they require reauthentication - interpolation: {count} - plural form",
  },
  "plaid.management.toast.syncAllStopped": {
    message: "{count} Banken können nicht synchronisiert werden",
    description:
      "Toast title noting disabled banks, which no sign-in and no retry can sync; the bank's card on plaid.management.manageBanks says why - interpolation: {count} (base key for pluralization)",
  },
  "plaid.management.toast.syncAllStopped_one": {
    message: "{count} Bank kann nicht synchronisiert werden",
    description:
      "Toast title noting disabled banks, which no sign-in and no retry can sync; the bank's card on plaid.management.manageBanks says why - interpolation: {count} - singular form",
  },
  "plaid.management.toast.syncAllStopped_other": {
    message: "{count} Banken können nicht synchronisiert werden",
    description:
      "Toast title noting disabled banks, which no sign-in and no retry can sync; the bank's card on plaid.management.manageBanks says why - interpolation: {count} - plural form",
  },
  "plaid.management.toast.syncAllFailedDescription": {
    message:
      "Transaktionen konnten nicht synchronisiert werden. Bitte versuchen Sie es erneut.",
    description: "Toast description when Sync All fails",
  },
  "plaid.management.toast.syncLoginRequiredDescription": {
    message:
      "Eine Bank verlangt, dass Sie sich erneut anmelden. Verbinden Sie sie unter „Banken verwalten“ neu.",
    description:
      "Toast description when Sync fails because a bank's login expired and the user must sign in to the bank again; Manage Banks is the page named by plaid.management.manageBanks, where plaid.institutionDetail.reconnectBank does it",
  },
  "plaid.bankLinkUnreadable": {
    message:
      "Der Server kann seine gespeicherte Verbindung zur Bank nicht mehr lesen. Wenn der geheime Schlüssel des Servers versehentlich geändert wurde, kann der Betreiber den alten wiederherstellen, und nichts geht verloren. Andernfalls trennen Sie die Bank und verbinden Sie sie erneut. Dabei werden ihre Kontozuordnungen und die Transaktionen gelöscht, die noch auf Überprüfung warten.",
    description:
      "Toast description when a bank action (Sync, Reconnect Bank, Manage accounts) fails because the server can no longer decrypt its stored connection to the bank, as after its AUTH_SECRET changed; disconnecting is plaid.institutionDetail.disconnect",
  },

  // Bank Account List
  "plaid.bankAccount.linkedOn": {
    message: "Verknüpft am {date}",
    description:
      "Date when bank was linked - interpolation: {date} for formatted date",
  },
  "plaid.bankAccount.status.active": {
    message: "Aktiv",
    description: "Status badge for active bank connection",
  },
  "plaid.bankAccount.status.reauthRequired": {
    message: "Neuauthentifizierung erforderlich",
    description: "Status badge when reauthentication is required",
  },
  "plaid.bankAccount.status.disabled": {
    message: "Deaktiviert",
    description: "Status badge for disabled bank connection",
  },

  // Institution Detail - Header
  "plaid.institutionDetail.lastSynced": {
    message: "Zuletzt synchronisiert",
    description: "Label for last sync timestamp",
  },
  "plaid.institutionDetail.transactionsCount_one": {
    message: "{count} Transaktion",
    description: "Transaction count display - interpolation: {count}",
  },
  "plaid.institutionDetail.transactionsCount_other": {
    message: "{count} Transaktionen",
    description: "Transaction count display - interpolation: {count}",
  },
  "plaid.institutionDetail.syncFailed": {
    message: "Fehlgeschlagen",
    description: "Label when sync fails",
  },
  "plaid.institutionDetail.accessEndsSoon": {
    message:
      "Diese Bank wird noch synchronisiert, aber der Zugriff endet bald. Verbinden Sie sie jetzt neu, damit weiterhin neue Transaktionen eingehen.",
    description:
      "Shown on the card of an active bank after Plaid has warned that access to it will end within seven days; plaid.institutionDetail.reconnectBank is the button beside it",
  },
  "plaid.institutionDetail.reconnectUnsupported": {
    message:
      "Plaid stellt die Verbindung zu dieser Bank her und unterstützt dafür keine neue Anmeldung mehr. Möglicherweise nimmt die Bank noch eine neue Verbindung an: Importieren Sie die Transaktionen, die Sie behalten möchten, trennen Sie dann die Bank und verbinden Sie sie erneut. Beim Trennen werden ihre Kontozuordnungen und die Transaktionen gelöscht, die noch auf Überprüfung warten.",
    description:
      "Shown on a bank's card in place of plaid.institutionDetail.reconnectBank, after Reconnect has failed because Plaid no longer supports the bank",
  },
  "plaid.institutionDetail.reconnecting": {
    message: "Verbindung wird wiederhergestellt...",
    description: "Button text while reconnecting",
  },
  "plaid.institutionDetail.reconnectBank": {
    message: "Bank neu verbinden",
    description: "Button text to reconnect bank",
  },
  "plaid.institutionDetail.disconnecting": {
    message: "Verbindung wird getrennt...",
    description: "Button text while disconnecting",
  },
  "plaid.institutionDetail.disconnect": {
    message: "Verbindung trennen",
    description: "Button text to disconnect bank",
  },
  "plaid.institutionDetail.disconnectTitle": {
    message: "Bankkonto trennen",
    description: "Alert dialog title for disconnect confirmation",
  },
  "plaid.institutionDetail.disconnectDescription": {
    message:
      "Sind Sie sicher, dass Sie {institutionName} trennen möchten? Die Synchronisation endet, und die Kontozuordnungen der Bank sowie die Transaktionen, die noch auf Überprüfung warten, werden gelöscht. Die Einträge in Ihrem Hauptbuch bleiben erhalten.",
    description:
      "In the question before a bank is disconnected (plaid.institutionDetail.disconnectTitle) - interpolation: {institutionName} is the bank's name. Shown until the number of transactions is known",
  },
  "plaid.institutionDetail.disconnectDescriptionNoneWaiting": {
    message:
      "Sind Sie sicher, dass Sie {institutionName} trennen möchten? Die Synchronisation endet, und die Kontozuordnungen der Bank werden gelöscht. Die Einträge in Ihrem Hauptbuch bleiben erhalten.",
    description:
      "In the question before a bank is disconnected (plaid.institutionDetail.disconnectTitle) - interpolation: {institutionName} is the bank's name. For a bank none of whose transactions wait for review",
  },
  "plaid.institutionDetail.disconnectDescriptionWaiting_one": {
    message:
      "Sind Sie sicher, dass Sie {institutionName} trennen möchten? Die Synchronisation endet, und die Kontozuordnungen der Bank sowie {count} Transaktion, die noch auf Überprüfung wartet, werden gelöscht. Die Einträge in Ihrem Hauptbuch bleiben erhalten.",
    description:
      "In the question before a bank is disconnected (plaid.institutionDetail.disconnectTitle) - interpolation: {institutionName} is the bank's name, and {count} how many of its transactions the user has not put in the ledger yet",
  },
  "plaid.institutionDetail.disconnectDescriptionWaiting_other": {
    message:
      "Sind Sie sicher, dass Sie {institutionName} trennen möchten? Die Synchronisation endet, und die Kontozuordnungen der Bank sowie {count} Transaktionen, die noch auf Überprüfung warten, werden gelöscht. Die Einträge in Ihrem Hauptbuch bleiben erhalten.",
    description:
      "In the question before a bank is disconnected (plaid.institutionDetail.disconnectTitle) - interpolation: {institutionName} is the bank's name, and {count} how many of its transactions the user has not put in the ledger yet",
  },
  "plaid.institutionDetail.cancel": {
    message: "Abbrechen",
    description: "Cancel button text",
  },

  // Institution Detail - Toast Messages
  "plaid.institutionDetail.toast.bankDisconnected": {
    message: "Bank getrennt",
    description: "Toast title when bank is disconnected",
  },
  "plaid.institutionDetail.toast.bankDisconnectedDescription": {
    message: "{institutionName} wurde getrennt.",
    description:
      "Toast description for disconnect - interpolation: {institutionName}",
  },
  "plaid.institutionDetail.toast.error": {
    message: "Fehler",
    description: "Generic error toast title",
  },
  "plaid.institutionDetail.toast.disconnectError": {
    message: "Bankkonto konnte nicht getrennt werden.",
    description: "Toast description for disconnect error",
  },

  // Account Mapping
  "plaid.accountMapping.selectAccount": {
    message:
      "Wählen Sie ein Bankkonto aus, um Kontozuordnungen zu konfigurieren",
    description: "Placeholder message when no account is selected",
  },
  "plaid.accountMapping.noAccounts": {
    message: "Keine Konten für diese Bank gefunden",
    description: "Message when no accounts are available",
  },
  "plaid.accountMapping.manageAccounts": {
    message: "Konten verwalten",
    description:
      "Button that opens Plaid Link so the user can add or remove accounts under a bank",
  },
  "plaid.accountMapping.manageAccountsHint": {
    message: "Von dieser Bank freigegebene Konten hinzufügen oder entfernen",
    description: "Tooltip explaining what the manage accounts button does",
  },
  "plaid.accountMapping.manageAccountsRequiresReauth": {
    message: "Verbinden Sie diese Bank zuerst erneut",
    description:
      "Tooltip shown when the manage accounts button is disabled because the bank needs reauthentication",
  },
  "plaid.accountMapping.addAccounts": {
    message: "Konten hinzufügen",
    description:
      "Button shown in the empty state that opens Plaid Link to share accounts",
  },
  "plaid.accountMapping.manageAccountsLoading": {
    message: "Konten werden aktualisiert …",
    description: "Loading label while the manage accounts flow is running",
  },
  "plaid.accountMapping.manageAccountsPreparing": {
    message: "Wird vorbereitet …",
    description: "Loading label while the Plaid link token is being created",
  },
  "plaid.accountMapping.manageAccountsWaiting": {
    message: "Warten auf Ihre Bank …",
    description: "Loading label while the user is inside the Plaid Link dialog",
  },
  "plaid.accountMapping.manageAccountsReconciling": {
    message: "Änderungen werden übernommen …",
    description: "Loading label while the account list is being reconciled",
  },
  "plaid.accountMapping.manageAccountsUpdatedTitle": {
    message: "Konten aktualisiert",
    description: "Toast title after the account list changed",
  },
  "plaid.accountMapping.manageAccountsUpdated": {
    message: "{added} hinzugefügt, {removed} entfernt.",
    description: "Toast body summarising how the account list changed",
  },
  "plaid.accountMapping.accountsRemoved": {
    message:
      "Nicht mehr freigegeben und deshalb hier mit der Kontozuordnung gelöscht: {accounts}. Die Einträge in Ihrem Hauptbuch bleiben erhalten. Um ein Konto wieder freizugeben, wählen Sie auf der Karte der Bank „Konten verwalten“.",
    description:
      "Toast body after Reconnect or Manage accounts, when the user left accounts out in Plaid's window - interpolation: {accounts} is a list of their names, one or more; plaid.accountMapping.manageAccounts is a button on the bank's card",
  },
  "plaid.accountMapping.accountsRemovedWaiting_one": {
    message:
      "Nicht mehr freigegeben und deshalb hier mit der Kontozuordnung gelöscht: {accounts}. Auch {count} Transaktion, die noch auf Überprüfung wartete, wurde gelöscht. Die Einträge in Ihrem Hauptbuch bleiben erhalten. Um ein Konto wieder freizugeben, wählen Sie auf der Karte der Bank „Konten verwalten“.",
    description:
      "Toast body after Reconnect or Manage accounts, when the user left accounts out in Plaid's window - interpolation: {accounts} is a list of their names, one or more, and {count} is how many of their transactions the user had not put in the ledger yet; plaid.accountMapping.manageAccounts is a button on the bank's card",
  },
  "plaid.accountMapping.accountsRemovedWaiting_other": {
    message:
      "Nicht mehr freigegeben und deshalb hier mit der Kontozuordnung gelöscht: {accounts}. Auch {count} Transaktionen, die noch auf Überprüfung warteten, wurden gelöscht. Die Einträge in Ihrem Hauptbuch bleiben erhalten. Um ein Konto wieder freizugeben, wählen Sie auf der Karte der Bank „Konten verwalten“.",
    description:
      "Toast body after Reconnect or Manage accounts, when the user left accounts out in Plaid's window - interpolation: {accounts} is a list of their names, one or more, and {count} is how many of their transactions the user had not put in the ledger yet; plaid.accountMapping.manageAccounts is a button on the bank's card",
  },
  "plaid.accountMapping.manageAccountsNoChangesTitle": {
    message: "Keine Kontoänderungen",
    description: "Toast title when the account list came back identical",
  },
  "plaid.accountMapping.manageAccountsNoChanges": {
    message:
      "Nichts hat sich geändert. Manche Banken lassen die Auswahl der freigegebenen Konten nur in ihrer eigenen App oder Website zu.",
    description:
      "Toast body when Plaid completed without offering account selection",
  },
  "plaid.accountMapping.manageAccountsFailedTitle": {
    message: "Konten konnten nicht aktualisiert werden",
    description: "Toast title when the manage accounts flow failed",
  },
  "plaid.accountMapping.manageAccountsFailed": {
    message:
      "Ihre Bank hat die Änderung möglicherweise gespeichert. Öffnen Sie „Konten verwalten“ erneut, um es noch einmal zu versuchen.",
    description: "Toast body when the manage accounts flow failed",
  },
  "plaid.accountMapping.manageAccountsCancelledTitle": {
    message: "Kontoänderungen abgebrochen",
    description: "Toast title when the user closed Plaid Link with an error",
  },
  "plaid.accountMapping.manageAccountsCancelled": {
    message: "Plaid Link wurde geschlossen, ohne Konten zu ändern.",
    description: "Toast body when the user closed Plaid Link with an error",
  },
  "plaid.accountMapping.title": {
    message: "Konten",
    description:
      "Section label for the account mapping list within a bank card",
  },
  "plaid.accountMapping.currency": {
    message: "Währung",
    description: "Label for the account's ledger currency selector",
  },
  "plaid.accountMapping.beancountAccount": {
    message: "Beancount-Konto",
    description: "Label for beancount account input",
  },
  "plaid.accountMapping.placeholder": {
    message: "Assets:Checking",
    description: "Placeholder for account input",
  },
  "plaid.accountMapping.saving": {
    message: "Wird gespeichert...",
    description: "Button text while saving",
  },
  "plaid.accountMapping.save": {
    message: "Speichern",
    description: "Save button text",
  },
  "plaid.accountMapping.cancel": {
    message: "Abbrechen",
    description: "Cancel button text",
  },
  "plaid.accountMapping.notMapped": {
    message: "Nicht zugeordnet",
    description: "Label for unmapped account",
  },
  "plaid.accountMapping.edit": {
    message: "Bearbeiten",
    description: "Edit button text",
  },
  "plaid.accountMapping.setMapping": {
    message: "Zuordnung festlegen",
    description: "Button text to set mapping for unmapped account",
  },
  "plaid.accountMapping.aiSuggested": {
    message: "Von KI vorgeschlagen",
    description: "Badge/hint shown next to an AI-prefilled account mapping",
  },
  "plaid.accountMapping.suggestedAccount": {
    message: "KI-Vorschlag: {account}",
    description:
      "Inline hint showing the AI-suggested account for an unmapped account - interpolation: {account}",
  },
  "plaid.accountMapping.suggesting": {
    message: "KI-Vorschläge werden abgerufen...",
    description: "Loading label while AI mapping suggestions are fetched",
  },
  "plaid.accountMapping.acceptAllSuggestions": {
    message: "Alle Vorschläge annehmen ({count})",
    description:
      "Button text to accept every AI-suggested mapping at once - interpolation: {count}",
  },
  "plaid.accountMapping.accepting": {
    message: "Wird angenommen...",
    description: "Button text while accepting all suggestions",
  },

  // Account Mapping - Toast Messages
  "plaid.accountMapping.toast.invalidAccount": {
    message: "Ungültiges Konto",
    description: "Toast title for invalid account",
  },
  "plaid.accountMapping.toast.invalidAccountDescription": {
    message: "Bitte geben Sie einen gültigen Beancount-Kontonamen ein.",
    description: "Toast description for invalid account",
  },
  "plaid.accountMapping.toast.mappingSaved": {
    message: "Zuordnung gespeichert",
    description: "Toast title for successful mapping save",
  },
  "plaid.accountMapping.toast.mappingSavedDescription": {
    message: "{accountName} zu {ledgerAccount} zugeordnet ({currency})",
    description:
      "Toast description for mapping save - interpolation: {accountName}, {ledgerAccount}, {currency}",
  },
  "plaid.accountMapping.toast.error": {
    message: "Fehler",
    description: "Generic error toast title",
  },
  "plaid.accountMapping.toast.errorDescription": {
    message: "Kontozuordnung konnte nicht gespeichert werden.",
    description: "Toast description for save error",
  },
  "plaid.accountMapping.toast.acceptedAll": {
    message: "Vorschläge angenommen",
    description: "Toast title after accepting all AI mapping suggestions",
  },
  "plaid.accountMapping.toast.acceptedAllDescription": {
    message: "{count} Konten anhand von KI-Vorschlägen zugeordnet.",
    description:
      "Toast description after accepting all AI mapping suggestions - interpolation: {count} (base key for pluralization)",
  },
  "plaid.accountMapping.toast.acceptedAllDescription_one": {
    message: "{count} Konto anhand von KI-Vorschlägen zugeordnet.",
    description:
      "Toast description after accepting all AI mapping suggestions - interpolation: {count} - singular form",
  },
  "plaid.accountMapping.toast.acceptedAllDescription_other": {
    message: "{count} Konten anhand von KI-Vorschlägen zugeordnet.",
    description:
      "Toast description after accepting all AI mapping suggestions - interpolation: {count} - plural form",
  },

  // Account Detail Page

  // Transaction Review Table
  "plaid.transactionReview.noPendingTitle": {
    message: "Keine Banktransaktionen",
    description:
      "Title shown when there are no unsynced bank transactions awaiting review",
  },
  "plaid.transactionReview.noPendingDescription": {
    message:
      "Alle Transaktionen wurden mit Ihrem Hauptbuch synchronisiert oder es gibt keine neuen Transaktionen.",
    description: "Description when no pending transactions",
  },
  "plaid.transactionReview.title": {
    message: "Banktransaktionen",
    description:
      "Card title for the list of unsynced bank transactions awaiting review before submission to the ledger",
  },
  "plaid.transactionReview.description": {
    message:
      "Überprüfen und übermitteln Sie {count} Transaktionen an Ihr Hauptbuch",
    description:
      "Card description for the transaction review table - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.description_one": {
    message:
      "Überprüfen und übermitteln Sie {count} Transaktion an Ihr Hauptbuch",
    description:
      "Card description for the transaction review table - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.description_other": {
    message:
      "Überprüfen und übermitteln Sie {count} Transaktionen an Ihr Hauptbuch",
    description:
      "Card description for the transaction review table - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.submitting": {
    message: "Wird übermittelt...",
    description: "Button text while submitting",
  },
  "plaid.transactionReview.submit": {
    message: "Übermitteln",
    description: "Submit button text",
  },
  "plaid.transactionReview.searchPlaceholder": {
    message: "Nach Händler oder Beschreibung suchen...",
    description: "Search input placeholder",
  },
  "plaid.transactionReview.accountsUnread": {
    message:
      "Ihre Bankkonten konnten nicht geladen werden. Daher fehlt bei den Beträgen die Währung, und Sie können nicht nach Bank oder Konto filtern.",
    description:
      "Alert above the bank transactions when the list of bank accounts could not be read - followed by the reason and a Try Again button",
  },
  "plaid.transactionReview.filterByBank": {
    message: "Nach Bank filtern",
    description:
      "Accessible name for the dropdown that narrows the table to one connected bank",
  },
  "plaid.transactionReview.allBanks": {
    message: "Alle Banken",
    description: "Bank filter option that turns bank filtering off",
  },
  "plaid.transactionReview.filterByAccount": {
    message: "Nach Bankkonto filtern",
    description:
      "Accessible name for the dropdown that narrows the table to one bank account (the Plaid account, not the Beancount ledger account)",
  },
  "plaid.transactionReview.allAccounts": {
    message: "Alle Bankkonten",
    description: "Bank account filter option that turns account filtering off",
  },
  "plaid.transactionReview.accountsSelected_one": {
    message: "{count} Konto ausgewählt",
    description:
      "Bank account filter trigger when several accounts are picked - interpolation: {count}",
  },
  "plaid.transactionReview.accountsSelected_other": {
    message: "{count} Konten ausgewählt",
    description:
      "Bank account filter trigger when several accounts are picked - interpolation: {count}",
  },
  "plaid.transactionReview.noMatchingTransactions": {
    message: "Keine Transaktionen entsprechen den aktuellen Filtern.",
    description:
      "Shown in place of table rows when the search box or the bank/account filters exclude every transaction",
  },
  "plaid.transactionReview.clearFilters": {
    message: "Filter zurücksetzen",
    description:
      "Button that resets the search box and the bank and account filters",
  },
  "plaid.transactionReview.hiddenSelectedNotice": {
    message:
      "{count} ausgewählte Transaktionen sind durch die aktuellen Filter ausgeblendet, werden aber trotzdem übertragen oder gelöscht.",
    description:
      "Notice shown when selected rows fall outside the active filters - they are still submitted or deleted - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.hiddenSelectedNotice_one": {
    message:
      "{count} ausgewählte Transaktion ist durch die aktuellen Filter ausgeblendet, wird aber trotzdem übertragen oder gelöscht.",
    description:
      "Notice shown when selected rows fall outside the active filters - they are still submitted or deleted - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.hiddenSelectedNotice_other": {
    message:
      "{count} ausgewählte Transaktionen sind durch die aktuellen Filter ausgeblendet, werden aber trotzdem übertragen oder gelöscht.",
    description:
      "Notice shown when selected rows fall outside the active filters - they are still submitted or deleted - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.setForSelected": {
    message: "Für Auswahl festlegen",
    description:
      "Button in the Target account column header that gives every selected transaction the same target account",
  },
  "plaid.transactionReview.setForSelectedNoSelection": {
    message:
      "Wählen Sie zuerst Transaktionen aus, um deren Zielkonto festzulegen.",
    description:
      "Reason shown (tooltip and screen-reader text) while the Set for selected button is disabled because no transaction is selected",
  },
  "plaid.transactionReview.bulkTitle": {
    message: "Zielkonto für {count} ausgewählte Transaktionen festlegen",
    description:
      "Heading of the Set for selected panel - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.bulkTitle_one": {
    message: "Zielkonto für {count} ausgewählte Transaktion festlegen",
    description:
      "Heading of the Set for selected panel - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.bulkTitle_other": {
    message: "Zielkonto für {count} ausgewählte Transaktionen festlegen",
    description:
      "Heading of the Set for selected panel - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.bulkHiddenNote": {
    message:
      "{count} davon sind durch die aktuellen Filter ausgeblendet und werden ebenfalls festgelegt.",
    description:
      "Note in the Set for selected panel when selected rows fall outside the active filters - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.bulkHiddenNote_one": {
    message:
      "{count} davon ist durch die aktuellen Filter ausgeblendet und wird ebenfalls festgelegt.",
    description:
      "Note in the Set for selected panel when a selected row falls outside the active filters - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.bulkHiddenNote_other": {
    message:
      "{count} davon sind durch die aktuellen Filter ausgeblendet und werden ebenfalls festgelegt.",
    description:
      "Note in the Set for selected panel when selected rows fall outside the active filters - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.bulkReplaceExisting": {
    message: "Auch {count} bereits festgelegte Zielkonten ersetzen",
    description:
      "Switch label in the Set for selected panel; off keeps targets already set (AI Fill or hand-picked) - interpolation: {count} is how many selected rows already have a target (base key for pluralization)",
  },
  "plaid.transactionReview.bulkReplaceExisting_one": {
    message: "Auch {count} bereits festgelegtes Zielkonto ersetzen",
    description:
      "Switch label in the Set for selected panel - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.bulkReplaceExisting_other": {
    message: "Auch {count} bereits festgelegte Zielkonten ersetzen",
    description:
      "Switch label in the Set for selected panel - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.bulkWillSet": {
    message: "{count} Transaktionen erhalten dieses Konto.",
    description:
      "Summary in the Set for selected panel of how many rows Apply will change - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.bulkWillSet_one": {
    message: "{count} Transaktion erhält dieses Konto.",
    description:
      "Summary in the Set for selected panel of how many rows Apply will change - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.bulkWillSet_other": {
    message: "{count} Transaktionen erhalten dieses Konto.",
    description:
      "Summary in the Set for selected panel of how many rows Apply will change - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.bulkApply": {
    message: "Anwenden",
    description:
      "Button in the Set for selected panel that gives the selected transactions the chosen target account",
  },
  "plaid.transactionReview.toast.targetAccountSet": {
    message: "Zielkonto festgelegt",
    description:
      "Toast title after the Set for selected panel has applied an account",
  },
  "plaid.transactionReview.toast.targetAccountSetDescription": {
    message: "{count} Transaktionen sind jetzt {account} zugeordnet.",
    description:
      "Toast description after Set for selected - interpolation: {count}, {account} (base key for pluralization)",
  },
  "plaid.transactionReview.toast.targetAccountSetDescription_one": {
    message: "{count} Transaktion ist jetzt {account} zugeordnet.",
    description:
      "Toast description after Set for selected - interpolation: {count}, {account} - singular form",
  },
  "plaid.transactionReview.toast.targetAccountSetDescription_other": {
    message: "{count} Transaktionen sind jetzt {account} zugeordnet.",
    description:
      "Toast description after Set for selected - interpolation: {count}, {account} - plural form",
  },
  "plaid.transactionReview.selectFilePlaceholder": {
    message: "Zieldatei für den Import wählen",
    description: "Placeholder for the target ledger file picker",
  },
  "plaid.transactionReview.missingAccountsAlert": {
    message:
      "{count} ausgewählte Transaktionen benötigen vor der Übermittlung Zielkonten.",
    description:
      "Alert message for missing target accounts - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.missingAccountsAlert_one": {
    message:
      "{count} ausgewählte Transaktion benötigt vor der Übermittlung ein Zielkonto.",
    description:
      "Alert message for missing target accounts - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.missingAccountsAlert_other": {
    message:
      "{count} ausgewählte Transaktionen benötigen vor der Übermittlung Zielkonten.",
    description:
      "Alert message for missing target accounts - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.selectAll": {
    message: "Alle auswählen",
    description: "Checkbox label to select all transactions",
  },
  "plaid.transactionReview.date": {
    message: "Datum",
    description: "Table header for date column",
  },
  "plaid.transactionReview.source": {
    message: "Bank",
    description: "Table header for the source institution/account column",
  },
  "plaid.transactionReview.sourceAccount": {
    message: "Quellkonto",
    description:
      "Table header for the editable Beancount source-account column, defaults from the account mapping",
  },
  "plaid.transactionReview.merchant": {
    message: "Händler",
    description: "Table header for merchant column",
  },
  "plaid.transactionReview.descriptionColumn": {
    message: "Beschreibung",
    description: "Table header for description column",
  },
  "plaid.transactionReview.amount": {
    message: "Betrag",
    description: "Table header for amount column",
  },
  "plaid.transactionReview.targetAccount": {
    message: "Zielkonto",
    description: "Table header for target account column",
  },
  "plaid.transactionReview.aiProcessing": {
    message: "KI...",
    description: "Button text while AI is processing",
  },
  "plaid.transactionReview.aiFill": {
    message: "KI-Ausfüllung",
    description: "Button text for AI categorization",
  },
  "plaid.transactionReview.selectAccountPlaceholder": {
    message: "Konto auswählen...",
    description: "Placeholder for account selection dropdown",
  },

  // Transaction Review - Toast Messages
  "plaid.transactionReview.toast.categorizationComplete": {
    message: "Kategorisierung abgeschlossen",
    description: "Toast title when AI categorization completes",
  },
  "plaid.transactionReview.toast.categorizationCompleteDescription_one": {
    message: "KI hat Konten für {count} Transaktion vorgeschlagen.",
    description:
      "Toast description for categorization complete - interpolation: {count}",
  },
  "plaid.transactionReview.toast.categorizationCompleteDescription_other": {
    message: "KI hat Konten für {count} Transaktionen vorgeschlagen.",
    description:
      "Toast description for categorization complete - interpolation: {count}",
  },
  "plaid.transactionReview.toast.categorizationNoneApplied": {
    message: "Kein Vorschlag war sicher genug, um ein Zielkonto auszufüllen.",
    description:
      "Toast description when AI Fill completed but no suggestion for a row on the page was confident enough to fill its target account",
  },
  "plaid.transactionReview.toast.categorizationFailed": {
    message: "Kategorisierung fehlgeschlagen",
    description: "Toast title when AI categorization fails",
  },
  "plaid.transactionReview.toast.categorizationFailedDescription": {
    message:
      "Transaktionen konnten nicht kategorisiert werden. Bitte versuchen Sie es erneut.",
    description: "Toast description for categorization failure",
  },
  "plaid.transactionReview.toast.noTransactionsSelected": {
    message: "Keine Transaktionen ausgewählt",
    description: "Toast title when no transactions are selected",
  },
  "plaid.transactionReview.toast.noTransactionsSelectedDescription": {
    message:
      "Bitte wählen Sie mindestens eine Transaktion zum Übermitteln aus.",
    description: "Toast description for no transactions selected",
  },
  "plaid.transactionReview.toast.missingTargetAccounts": {
    message: "Fehlende Zielkonten",
    description: "Toast title for missing target accounts",
  },
  "plaid.transactionReview.toast.missingTargetAccountsDescription": {
    message: "{count} ausgewählte Transaktionen benötigen Zielkonten.",
    description:
      "Toast description for missing accounts - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.toast.missingTargetAccountsDescription_one": {
    message: "{count} ausgewählte Transaktion benötigt ein Zielkonto.",
    description:
      "Toast description for missing accounts - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.toast.missingTargetAccountsDescription_other": {
    message: "{count} ausgewählte Transaktionen benötigen Zielkonten.",
    description:
      "Toast description for missing accounts - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.toast.transactionsSubmitted": {
    message: "Transaktionen übermittelt",
    description: "Toast title when transactions are submitted",
  },
  "plaid.transactionReview.toast.transactionsSubmittedDescription_one": {
    message: "{count} Transaktion zu Ihrem Hauptbuch hinzugefügt.",
    description:
      "Toast description for submitted transactions - interpolation: {count}",
  },
  "plaid.transactionReview.toast.transactionsSubmittedDescription_other": {
    message: "{count} Transaktionen zu Ihrem Hauptbuch hinzugefügt.",
    description:
      "Toast description for submitted transactions - interpolation: {count}",
  },
  "plaid.transactionReview.toast.submissionFailed": {
    message: "Übermittlung fehlgeschlagen",
    description: "Toast title when submission fails",
  },
  "plaid.transactionReview.toast.submissionFailedDescription": {
    message:
      "Transaktionen konnten nicht übermittelt werden. Bitte versuchen Sie es erneut.",
    description: "Toast description for submission failure",
  },
  "plaid.transactionReview.toast.submissionUnconfirmed": {
    message:
      "Möglicherweise wurde die Übermittlung trotzdem ausgeführt. Prüfen Sie das Journal, bevor Sie erneut übermitteln.",
    description:
      "Follows the reason a Submit failed when no answer came back from the ledger, so that the transactions may have been added. Shown beside Submit, or in a message on another page",
  },
  "plaid.transactionReview.delete": {
    message: "Löschen",
    description: "Delete button text",
  },
  "plaid.transactionReview.deleting": {
    message: "Wird gelöscht...",
    description: "Button text while deleting",
  },
  "plaid.transactionReview.deleteConfirmTitle": {
    message: "Transaktionen löschen?",
    description: "Confirmation dialog title for bulk-deleting transactions",
  },
  "plaid.transactionReview.deleteConfirmDescription": {
    message:
      "Dadurch werden {count} ausgewählte Transaktionen dauerhaft aus dieser Liste entfernt. Dies kann nicht rückgängig gemacht werden.",
    description:
      "Confirmation dialog description for bulk-deleting transactions - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.deleteConfirmDescription_one": {
    message:
      "Dadurch wird {count} ausgewählte Transaktion dauerhaft aus dieser Liste entfernt. Dies kann nicht rückgängig gemacht werden.",
    description:
      "Confirmation dialog description for bulk-deleting transactions - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.deleteConfirmDescription_other": {
    message:
      "Dadurch werden {count} ausgewählte Transaktionen dauerhaft aus dieser Liste entfernt. Dies kann nicht rückgängig gemacht werden.",
    description:
      "Confirmation dialog description for bulk-deleting transactions - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.toast.transactionsDeleted": {
    message: "Transaktionen gelöscht",
    description: "Toast title when transactions are deleted",
  },
  "plaid.transactionReview.toast.transactionsDeletedDescription": {
    message: "{count} Transaktionen wurden aus dieser Liste entfernt.",
    description:
      "Toast description for deleted transactions - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.toast.transactionsDeletedDescription_one": {
    message: "{count} Transaktion wurde aus dieser Liste entfernt.",
    description:
      "Toast description for deleted transactions - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.toast.transactionsDeletedDescription_other": {
    message: "{count} Transaktionen wurden aus dieser Liste entfernt.",
    description:
      "Toast description for deleted transactions - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.toast.deletionFailed": {
    message: "Löschen fehlgeschlagen",
    description: "Toast title when deletion fails",
  },
  "plaid.transactionReview.toast.deletionFailedDescription": {
    message:
      "Die Transaktionen konnten nicht gelöscht werden. Bitte erneut versuchen.",
    description: "Toast description for deletion failure",
  },
  "plaid.transactionReview.toast.deletionUnconfirmed": {
    message:
      "Möglicherweise wurde das Löschen trotzdem ausgeführt. Sie können gefahrlos erneut löschen.",
    description:
      "Follows the reason a Delete failed when no answer came back, so that the transactions may be gone from the Bank Sync list. Shown in the Delete confirmation, or in a message on another page",
  },
  "plaid.transactionReview.refusal.alreadySynced": {
    message:
      "{row} ist bereits in Ihrem Hauptbuch, vielleicht durch ein früheres Übermitteln, das scheinbar fehlschlug.",
    description:
      "Shown beside Submit when the ledger refuses a row it already imported - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.alreadyInLedger": {
    message:
      "{row} ist bereits in Ihrem Hauptbuch. Löschen Sie es aus dieser Liste, statt es erneut zu übermitteln.",
    description:
      "Shown beside Submit when the ledger already holds an entry imported from this bank row - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.pendingInLedger": {
    message:
      "{row} ist bereits als ausstehende Transaktion in Ihrem Hauptbuch. Passen Sie im Journal Datum und Betrag dieser Transaktion an diese Zeile an und löschen Sie die Zeile dann aus dieser Liste, statt sie zu übermitteln.",
    description:
      "Shown beside Submit when the ledger already holds the entry imported from this charge while it was pending, perhaps with another date and amount - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.mayBeInLedger": {
    message:
      "Ihre Bank hat {row} vielleicht zweimal gesendet: Eine Transaktion mit demselben Datum und Betrag ist in Ihrem Hauptbuch oder in dieser Übermittlung. Ist es dieselbe, löschen Sie sie aus dieser Liste. Wenn nicht, tragen Sie sie von Hand in Ihr Hauptbuch ein und löschen Sie sie dann aus dieser Liste.",
    description:
      "Shown beside Submit when the ledger, or the same submit, has a transaction of this row's date and amount from before the bank account got a new ID, which may be the same one - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.cannotDeleteSynced": {
    message:
      "{row} ist bereits in Ihrem Hauptbuch und kann daher nicht aus dieser Liste gelöscht werden.",
    description:
      "Shown in the Delete confirmation when a selected row was already imported into the ledger - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.alreadySyncedRows": {
    message:
      "{rows} sind bereits in Ihrem Hauptbuch, vielleicht durch ein früheres Übermitteln, das scheinbar fehlschlug.",
    description:
      "Shown beside Submit when the ledger refuses several rows it already imported - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.alreadyInLedgerRows": {
    message:
      "{rows} sind bereits in Ihrem Hauptbuch. Löschen Sie sie aus dieser Liste, statt sie erneut zu übermitteln.",
    description:
      "Shown beside Submit when the ledger already holds entries imported from several of these bank rows - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.pendingInLedgerRows": {
    message:
      "{rows} sind bereits als ausstehende Transaktionen in Ihrem Hauptbuch. Passen Sie im Journal Datum und Betrag jeder dieser Transaktionen an ihre Zeile an und löschen Sie die Zeilen dann aus dieser Liste, statt sie zu übermitteln.",
    description:
      "Shown beside Submit when the ledger already holds the entries imported from several of these charges while they were pending, perhaps with other dates and amounts - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.mayBeInLedgerRows": {
    message:
      "Ihre Bank hat diese Transaktionen vielleicht zweimal gesendet: {rows}. Transaktionen mit denselben Daten und Beträgen sind in Ihrem Hauptbuch oder in dieser Übermittlung. Löschen Sie diejenigen, die dieselben sind, aus dieser Liste. Tragen Sie die anderen von Hand in Ihr Hauptbuch ein und löschen Sie sie dann aus dieser Liste.",
    description:
      "Shown beside Submit when the ledger, or the same submit, has transactions of these rows' dates and amounts from before the bank account got a new ID, which may be the same ones - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.cannotDeleteSyncedRows": {
    message:
      "{rows} sind bereits in Ihrem Hauptbuch und können daher nicht aus dieser Liste gelöscht werden.",
    description:
      "Shown in the Delete confirmation when several selected rows were already imported into the ledger - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.rowGone": {
    message:
      "{row} ist nicht mehr in dieser Liste. Vielleicht hat eine Banksynchronisierung die Zeile ersetzt, oder sie wurde an anderer Stelle übermittelt oder gelöscht.",
    description:
      "Shown after a refused Submit or Delete when a selected row is no longer staged on the server, once the list was read again without it - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.rowsGone": {
    message:
      "{rows} sind nicht mehr in dieser Liste. Vielleicht hat eine Banksynchronisierung die Zeilen ersetzt, oder sie wurden an anderer Stelle übermittelt oder gelöscht.",
    description:
      "Shown after a refused Submit or Delete when several selected rows are no longer staged on the server, once the list was read again without them - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.othersKept": {
    message:
      "Die Liste ist jetzt aktuell, und Ihre übrige Auswahl ist unverändert.",
    description:
      "Follows the reason a Submit or Delete was refused, when the rows it was about have left the list and other rows are still selected",
  },
  "plaid.transactionReview.refusal.moreRows": {
    message: "{count} weitere",
    description:
      "Last item of the list of rows in a refusal that names only the first ten, as in 'A, B and 3 more' - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.refusal.moreRows_one": {
    message: "{count} weitere",
    description:
      "Last item of the list of rows in a refusal that names only the first ten, as in 'A, B and 3 more' - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.refusal.moreRows_other": {
    message: "{count} weitere",
    description:
      "Last item of the list of rows in a refusal that names only the first ten, as in 'A, B and 3 more' - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.refusal.fileNotFound": {
    message:
      "Die Datei {file} ist nicht in diesem Hauptbuch. Wählen Sie eine andere Datei.",
    description:
      "Shown beside Submit when the chosen target file does not exist in the ledger - interpolation: {file} is the file path",
  },
  "plaid.transactionReview.refusal.optionFile": {
    message:
      "Die Option {option} des Hauptbuchs leitet diese Transaktionen in die Datei {file}, die nicht verwendet werden kann. Wählen Sie eine Zieldatei für den Import oder korrigieren Sie die Option.",
    description:
      "Shown beside Submit when no target file is chosen and the ledger's own option for where transactions go names a file outside the ledger or with a name not every system can store - interpolation: {option} is the option's name as written in the ledger (transaction_file), {file} is the file path",
  },
  "plaid.transactionReview.refusal.accountNotMapped": {
    message:
      "{account} hat kein Hauptbuchkonto. Geben Sie seinen Zeilen ein Quellkonto oder ordnen Sie es unter „Konten verwalten“ zu.",
    description:
      "Shown beside Submit when a bank account has no ledger account mapped and a row of it has no source account - interpolation: {account} is the bank account's name",
  },
  "plaid.transactionReview.duplicates.title": {
    message:
      "{count} ausgewählte Transaktionen sind vielleicht schon in Ihrem Hauptbuch",
    description:
      "Title of the question beside Submit about selected bank rows that look like transactions the ledger has already, as after a bank was disconnected and connected again - interpolation: {count} is how many - base key for pluralization",
  },
  "plaid.transactionReview.duplicates.title_one": {
    message:
      "{count} ausgewählte Transaktion ist vielleicht schon in Ihrem Hauptbuch",
    description:
      "Title of the question beside Submit about selected bank rows that look like transactions the ledger has already, as after a bank was disconnected and connected again - interpolation: {count} is how many - singular form",
  },
  "plaid.transactionReview.duplicates.title_other": {
    message:
      "{count} ausgewählte Transaktionen sind vielleicht schon in Ihrem Hauptbuch",
    description:
      "Title of the question beside Submit about selected bank rows that look like transactions the ledger has already, as after a bank was disconnected and connected again - interpolation: {count} is how many - plural form",
  },
  "plaid.transactionReview.duplicates.description": {
    message:
      "Die Liste zeigt, welcher Transaktion jede davon gleicht. Ist es dieselbe, löschen Sie sie aus dieser Liste: Wenn Sie sie übermitteln, zählt das Geld doppelt. Wenn Sie eine Bank trennen und wieder verbinden, sendet sie ihre früheren Transaktionen noch einmal.",
    description:
      "What to do about the selected bank rows that look like transactions in the ledger. The list marks each row with plaid.transactionReview.duplicates.like, and the buttons plaid.transactionReview.duplicates.submitOthers and plaid.transactionReview.duplicates.submitAnyway follow",
  },
  "plaid.transactionReview.duplicates.submitOthers": {
    message: "Nur die anderen übermitteln",
    description:
      "Button that submits the selected bank rows except those that look like transactions in the ledger",
  },
  "plaid.transactionReview.duplicates.submitAnyway": {
    message: "Trotzdem übermitteln",
    description:
      "Button that submits all selected bank rows, also those that look like transactions in the ledger",
  },
  "plaid.transactionReview.duplicates.like": {
    message: "Gleicht {transaction} in Ihrem Hauptbuch",
    description:
      "Mark on a bank row that may be in the ledger already - interpolation: {transaction} is the ledger's transaction, its payee then its date in parentheses",
  },
  "plaid.transactionReview.duplicates.notCheckedDescription": {
    message:
      "Es wurde nichts übermittelt, weil Ihr Hauptbuch nicht geprüft werden konnte. Übermitteln Sie in einem Moment noch einmal. Wenn Sie trotzdem übermitteln, zählt doppelt, was schon in Ihrem Hauptbuch ist.",
    description:
      "What the question beside Submit says when the ledger did not answer whether it has the selected bank rows, in place of plaid.transactionReview.duplicates.description. Submit again is the ordinary Submit button, and submit anyway is the button plaid.transactionReview.duplicates.submitAnyway",
  },
  "plaid.transactionReview.duplicates.notChecked": {
    message: "Nicht mit Ihrem Hauptbuch abgeglichen",
    description:
      "Mark on a bank row (a transaction) of which the ledger did not say whether it has it, in place of plaid.transactionReview.duplicates.like",
  },
  "plaid.institutionNotFound": {
    message: "Institution nicht gefunden",
    description: "Empty state when a Plaid institution is unavailable",
  },
  "plaid.transactionReview.selectTransaction": {
    message: "Wählen Sie die Transaktion {transaction}",
    description: "Accessible label for selecting a Plaid transaction",
  },
  "plaid.connection.cancelled": {
    message: "Verbindung abgebrochen",
    description: "Toast title when Plaid connection is cancelled",
  },
  "plaid.connection.linkClosed": {
    message: "Plaid Link wurde geschlossen.",
    description: "Toast description when Plaid Link closes",
  },
  "plaid.connection.alreadyExists": {
    message: "Verbindung besteht bereits",
    description: "Toast title for a duplicate Plaid connection",
  },
  "plaid.connection.alreadyExistsDescription": {
    message:
      "{institution} ist bereits mit diesem Hauptbuch verbunden. Um Konten hinzuzufügen oder zu entfernen, wählen Sie auf der Karte der Bank „Konten verwalten“.",
    description:
      "Toast description shown when the user connects a bank that the ledger has already - interpolation: {institution} is the bank's name; plaid.accountMapping.manageAccounts is a button on the bank's card",
  },
  "plaid.connection.alreadyNeedsSignIn": {
    message:
      "{institution} ist bereits verbunden, benötigt aber eine neue Anmeldung. Verbinden Sie die Bank neu und wählen Sie dabei dieselben Konten aus: Ein Konto, das Sie weglassen, wird hier mit seiner Zuordnung und seinen noch nicht überprüften Transaktionen gelöscht.",
    description:
      "Toast description shown when the user connects a bank that the ledger has already - interpolation: {institution} is the bank's name. That bank needs a new sign-in, or will within days; plaid.institutionDetail.reconnectBank is the button beside it",
  },
  "plaid.connection.alreadyEnded": {
    message:
      "{institution} ist bereits verbunden, aber es gehen keine neuen Transaktionen ein, und eine neue Anmeldung ändert daran nichts. Auf der Karte der Bank steht, was Sie tun können.",
    description:
      "Toast description shown when the user connects a bank that the ledger has already - interpolation: {institution} is the bank's name. No sign-in can make that bank sync again; the bank's card says why and what helps",
  },
  "plaid.connection.showBank": {
    message: "Bank anzeigen",
    description:
      "Button on the toast about a bank that the ledger has already; leads to the bank's card",
  },
  "plaid.connection.connected": {
    message: "Bank verbunden",
    description: "Toast title when a bank was connected",
  },
  "plaid.connection.connectedDescription": {
    message: "{institutionName} wurde verbunden.",
    description:
      "Toast description when a bank was connected - interpolation: {institutionName}",
  },
  "plaid.connection.failed": {
    message: "Verbindung fehlgeschlagen",
    description: "Toast title when Plaid connection fails",
  },
  "plaid.connection.ledgerDeleted": {
    message:
      "Dieses Hauptbuch wurde gelöscht. Die Bank wurde deshalb nicht verbunden.",
    description:
      "Toast description when the ledger was deleted while a bank was being connected to it",
  },
  "plaid.connection.accountDeleted": {
    message:
      "Ihr Konto wurde gelöscht. Die Bank wurde deshalb nicht verbunden.",
    description:
      "Toast description when the user's Beancount.io account was deleted while they connected a bank",
  },
  "plaid.connection.connecting": {
    message: "Verbinden…",
    description: "Status while connecting a bank",
  },
  "plaid.connection.preparing": {
    message: "Vorbereiten…",
    description: "Status while preparing Plaid Link",
  },
  "plaid.connection.waitingForAuthorization": {
    message: "Warten auf Autorisierung…",
    description: "Status while waiting for Plaid authorization",
  },
  "plaid.connection.finalizing": {
    message: "Finalisierung…",
    description: "Status while finalizing a Plaid connection",
  },
  "plaid.reauth.reconnected": {
    message: "Bank wieder verbunden",
    description: "Toast title after reconnecting a bank",
  },
  "plaid.reauth.reconnectedDescription": {
    message: "Ihr Bankkonto wurde erfolgreich wiederhergestellt.",
    description: "Toast description after reconnecting a bank",
  },
  "plaid.reauth.statusUpdateFailed": {
    message: "Statusaktualisierung fehlgeschlagen",
    description: "Toast title when a reconnected bank status cannot update",
  },
  "plaid.reauth.statusUpdateFailedDescription": {
    message:
      "Die erneute Verbindung war erfolgreich, der Status konnte jedoch nicht aktualisiert werden. Bitte aktualisieren Sie die Seite.",
    description:
      "Toast description when status update fails after reconnection",
  },
  "plaid.reauth.cancelled": {
    message: "Wiederverbindung abgebrochen",
    description: "Toast title when bank reconnection is cancelled",
  },
  "plaid.reauth.linkClosed": {
    message: "Plaid Link wurde ohne erneute Verbindung geschlossen.",
    description: "Toast description when Plaid Link closes during reconnection",
  },
  "plaid.reauth.failed": {
    message: "Wiederverbindung fehlgeschlagen",
    description: "Toast title when bank reconnection fails",
  },
  "plaid.reauth.reconnecting": {
    message: "Wiederverbinden…",
    description: "Status while reconnecting a bank",
  },
  "plaid.reauth.updatingStatus": {
    message: "Aktualisierungsstatus…",
    description: "Status while updating a reconnected bank",
  },
};

export default dePlaid;
