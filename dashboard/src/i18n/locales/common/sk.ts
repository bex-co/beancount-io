export interface TranslationEntry {
  message: string;
  description: string;
}

const skCommon: Record<string, TranslationEntry> = {
  "common.filteredTransactions_one": {
    message: "{shown} z {count} transakcie",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_few": {
    message: "{shown} z {count} transakcií",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_many": {
    message: "{shown} z {count} transakcií",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_other": {
    message: "{shown} z {count} transakcií",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.moreItemsLoaded_one": {
    message: "Načítaná ďalšia {count} položka",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_few": {
    message: "Načítané ďalšie {count} položky",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_many": {
    message: "Načítaných ďalších {count} položky",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_other": {
    message: "Načítaných ďalších {count} položiek",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.noMoreResults": {
    message: "Žiadne ďalšie výsledky",
    description: "Visible end-of-list feedback after all results have loaded",
  },
  "common.showingResultsRange": {
    message: "Zobrazené {first}–{last} z {total}",
    description: "Current pagination range and total result count",
  },

  "common.writeAccess.signIn": {
    message: "Prihlásiť sa",
    description: "Link to sign in from a write-only page",
  },
  "common.accountColumn": {
    message: "Účet",
    description: "Table column header for account names",
  },
  "common.actions": {
    message: "Akcie",
    description: "Table header for actions column",
  },
  "common.back": {
    message: "Späť",
    description: "Button label to go back to previous page",
  },
  "common.bankAlsoConnected": {
    message:
      "Banka {institution} je pripojená aj k {ledgers}. Aj tam sa pripojenie môže prerušiť a potom bude potrebné nové prihlásenie. Nič sa tam neodstráni.",
    description:
      "Follows the question before a bank is disconnected or a ledger is deleted, which ends the user's connection to that bank. The same user has connected the same bank to other ledgers, and some banks then end those connections too; it is not known whether this one does - interpolation: {institution} is the bank's name, {ledgers} a list of one or more ledger names",
  },
  "common.beancountLogo": {
    message: "Beancount logo",
    description: "Alt text for Beancount logo",
  },
  "common.cancel": {
    message: "Zrušiť",
    description: "Button label to cancel action",
  },
  "common.clearInput": {
    message: "Vymazať",
    description: "Aria label for clear input button",
  },
  "common.closeDialog": {
    message: "Zavrieť",
    description: "Screen reader label for close dialog button",
  },
  "common.closeMessage": {
    message: "Zavrieť správu",
    description:
      "Screen reader label for the button that closes a toast message",
  },
  "common.collaboratorsLimit": {
    message: "Limit spolupracovníkov",
    description: "Title for collaborator limit information",
  },
  "common.collaboratorsLimitReached": {
    message: "Limit spolupracovníkov dosiahnutý",
    description: "Title when collaborator limit is reached",
  },
  "common.collaboratorsUsage_few": {
    message: "{used} z {max} spolupracovníkov",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.collaboratorsUsage_many": {
    message: "{used} z {max} spolupracovníkov",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.collaboratorsUsage_one": {
    message: "{used} z {max} spolupracovníka",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.collaboratorsUsage_other": {
    message: "{used} z {max} spolupracovníkov",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.copied": {
    message: "Skopírované",
    description: "Status message indicating content was copied",
  },
  "common.copy": {
    message: "Kopírovať",
    description: "Button label to copy content",
  },
  "common.delete": {
    message: "Vymazať",
    description: "Button label to delete item",
  },
  "common.directives": {
    message: "direktív",
    description:
      "Unit label for beancount directive count (e.g. '842 / 1000 directives')",
  },
  "common.directivesLimitApproaching": {
    message: "Blížite sa k limitu bezplatného plánu",
    description:
      "Secondary text shown when a ledger's directive usage is between 90% and 100% of the free-tier limit",
  },
  "common.directivesLimitReached": {
    message: "Dosiahnutý limit bezplatného plánu",
    description:
      "Secondary text shown when a ledger's directive usage is at or over the free-tier limit",
  },
  "common.edit": {
    message: "Upraviť",
    description: "Button label to edit item",
  },
  "common.editorFailedToLoad": {
    message:
      "Editor sa nepodarilo načítať. Načítajte stránku znova a skúste to opäť.",
    description:
      "Message shown when editor initialization fails, with page reload as recovery",
  },
  "common.errorDescription": {
    message:
      "Narazili sme na neočakávanú chybu. Skúste to znova alebo sa vráťte na predchádzajúcu stránku.",
    description: "Error page description",
  },
  "common.errorDetails": {
    message: "Detaily chyby",
    description: "Label for expandable error details section",
  },
  "common.errorOccurred": {
    message: "Nastala chyba",
    description: "Generic error message for error pages",
  },
  "common.errorTitle": {
    message: "Niečo sa pokazilo",
    description: "Error page title",
  },
  "common.failedToLoadData": {
    message: "Nepodarilo sa načítať údaje",
    description: "Generic failed to load data message",
  },
  "common.failedToLoadLedger": {
    message: "Načítanie knihy zlyhalo",
    description: "Error title when ledger fails to load",
  },
  "common.goBack": {
    message: "Ísť späť",
    description: "Button text to go back to previous page",
  },
  "common.goHome": {
    message: "Ísť domov",
    description: "Button text to return to home page",
  },
  "common.goToNextPage": {
    message: "Prejsť na ďalšiu stranu",
    description: "Aria label for next page button",
  },
  "common.goToPreviousPage": {
    message: "Prejsť na predchádzajúcu stranu",
    description: "Aria label for previous page button",
  },
  "common.import": {
    message: "Importovať",
    description: "Label for import dropdown button",
  },
  "common.manualImport": {
    message: "Pridať záznam",
    description: "Label for add entry menu item (opens new entry dialog)",
  },
  "common.manualImportDesc": {
    message: "Transakcia, zostatok alebo poznámka",
    description: "Description for add entry menu item",
  },
  "common.smartImport": {
    message: "Inteligentný import",
    description: "Label for smart import menu item (navigates to import page)",
  },
  "common.smartImportDesc": {
    message: "Bankové výpisy, CSV, PDF alebo skeny",
    description: "Description for smart import menu item",
  },
  "common.linkImport": {
    message: "Pripojiť banku",
    description:
      "Label for link account menu item (navigates to Plaid bank linking page)",
  },
  "common.linkImportDesc": {
    message: "Automaticky synchronizovať transakcie",
    description:
      "Description for link account menu item, emphasizing automatic sync via Plaid vs. manual/file import",
  },
  "common.uploadReceipt": {
    message: "Nahrať bloček",
    description:
      "Label for upload receipt menu item (navigates to receipt page)",
  },
  "common.uploadReceiptDesc": {
    message: "Skenovať bloček pomocou AI",
    description: "Description for upload receipt menu item",
  },
  "common.invalidParameters": {
    message: "Neplatné parametre URL",
    description: "Title for validation error page",
  },
  "common.invalidParametersDescription": {
    message:
      "Poskytnuté parametre URL nie sú platné. Skontrolujte odkaz a skúste to znova.",
    description: "Description for validation error page",
  },
  "common.ledgerNavigation": {
    message: "Účtovná kniha",
    description: "Accessible name for the ledger sidebar navigation landmark",
  },
  "common.ledgerSettings": {
    message: "Nastavenia knihy",
    description:
      "Navigation label for ledger-specific settings page in sidebar",
  },
  "common.ledgersLimit": {
    message: "Limit kníh",
    description: "Title for ledger limit information",
  },
  "common.ledgersLimitReached": {
    message: "Limit kníh dosiahnutý",
    description: "Title when ledger limit is reached",
  },
  "common.ledgersUsage_few": {
    message: "{used} z {max} kníh",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_many": {
    message: "{used} z {max} kníh",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_one": {
    message: "{used} z {max} knihy",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_other": {
    message: "{used} z {max} kníh",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.loading": {
    message: "načítavanie...",
    description: "Loading state message",
  },
  "common.loadingData": {
    message: "Načítavam údaje...",
    description: "Generic loading state message",
  },
  "common.morePages": {
    message: "Viac strán",
    description: "Screen reader label for pagination ellipsis",
  },
  "common.nearLimit": {
    message: "blízko limitu",
    description: "Indicator that user is close to their limit",
  },
  "common.networkConnectionFailed": {
    message: "Pripojenie k sieti zlyhalo",
    description: "Error title when network connection fails",
  },
  "common.networkErrorDescription": {
    message:
      "Nepodarilo sa pripojiť k serveru. Skontrolujte prosím svoje internetové pripojenie a skúste to znova.",
    description: "Detailed description of network error",
  },
  "common.next": {
    message: "Ďalej",
    description: "Button label to proceed to next step",
  },
  "common.nextPage": {
    message: "Ďalšia",
    description: "Text label for next page button",
  },
  "common.noDataFound": {
    message: "Nenašli sa žiadne údaje.",
    description: "Message when no data is available",
  },
  "common.notifications": {
    message: "Upozornenia",
    description:
      "Accessible name of the region every toast notification appears in; its keyboard shortcut (alt+T) is appended after it",
  },
  "common.noResultsFound": {
    message: "Nenašli sa žiadne výsledky.",
    description: "Message when search returns no results",
  },
  "common.otherColumn": {
    message: "Ostatné",
    description: "Table column header for other currencies/amounts",
  },
  "common.authorizationLinkInvalid": {
    message: "Odkaz na prihlásenie je neúplný",
    description:
      "Title of the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.authorizationLinkInvalidDescription": {
    message:
      "V tomto autorizačnom odkaze chýbajú údaje alebo jeho platnosť vypršala. Začnite znova v aplikácii alebo službe, ktorá vás sem poslala.",
    description:
      "Explanation on the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.attachmentUnavailable": {
    message: "Príloha nie je dostupná",
    description:
      "Title of the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.attachmentUnavailableDescription": {
    message:
      "Tento súbor nie je v účtovnej knihe alebo k nemu nemáte prístup. Otvorte účtovnú knihu a nájdite jej aktuálne prílohy.",
    description:
      "Explanation on the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.pageNotFound": {
    message: "Stránka nenájdená",
    description: "Title for 404 page",
  },
  "common.pageNotFoundDescription": {
    message:
      "Stránka, ktorú hľadáte, neexistuje alebo bola presunutá na iné miesto.",
    description: "Description for 404 page",
  },
  "common.paginationNav": {
    message: "stránkovanie",
    description: "Aria label for pagination navigation",
  },
  "common.previous": {
    message: "Predchádzajúca",
    description: "Text label for previous page button",
  },
  "common.relatedPages": {
    message: "Súvisiace stránky",
    description: "Aria label for related pages navigation",
  },
  "common.save": {
    message: "Uložiť",
    description: "Button label to save changes",
  },
  "common.saving": {
    message: "Ukladanie...",
    description: "Saving state message",
  },
  "common.seeAlso": {
    message: "Súvisiace stránky",
    description: "Heading for related pages navigation section",
  },
  "common.selectAView": {
    message: "Vyberte zobrazenie",
    description: "Placeholder for responsive tab trigger",
  },
  "common.dashboardNavigation": {
    message: "Dashboard",
    description:
      "Accessible name for the dashboard sidebar navigation landmark",
  },
  "common.dateInputFormat": {
    message: "Zadajte dátum vo formáte {pattern} alebo {iso}",
    description:
      "Tooltip on date inputs naming the accepted formats. {pattern} is the active language's date order and {iso} is the ISO fallback.",
  },
  "common.selectDate": {
    message: "Vyberte dátum",
    description: "Screen reader label for date picker button",
  },
  "common.userMenu": {
    message: "Používateľské menu",
    description: "Accessible name for the user account menu trigger",
  },
  "common.settings": {
    message: "Nastavenia",
    description: "Navigation label for settings page",
  },
  "common.sidebar": {
    message: "Postranný panel",
    description: "Title for sidebar",
  },
  "common.sidebarDescription": {
    message: "Zobrazuje mobilný postranný panel.",
    description: "Description of mobile sidebar for screen readers",
  },
  "common.skipToContent": {
    message: "Preskočiť na hlavný obsah",
    description:
      "Skip link that moves keyboard focus past the primary sidebar into the main content region",
  },
  "common.stars": {
    message: "Hviezdy",
    description: "Navigation label for starred ledgers page",
  },
  "common.status": {
    message: "Stav",
    description: "Label for status field",
  },
  "common.toggleAccountChildren": {
    message: "Prepnúť podúčty {account}",
    description:
      "Accessible name for statement hierarchy expand/collapse buttons",
  },
  "common.toggleSidebar": {
    message: "Prepnúť postranný panel",
    description: "Tooltip for toggle sidebar button",
  },
  "common.tryAgain": {
    message: "Skúsiť znova",
    description: "Button text to retry action",
  },
  "common.unexpectedError": {
    message: "Pri načítavaní knihy došlo k neočakávanej chybe.",
    description: "Generic unexpected error message",
  },
  "common.unknown": {
    message: "Neznámy",
    description: "Placeholder for unknown or missing values",
  },
  "common.updating": {
    message: "aktualizácia...",
    description: "Updating state message",
  },
  "common.upgradeToPro": {
    message: "Prejsť na Pro",
    description:
      "Short CTA button shown in the sidebar directive-usage indicator once a ledger is approaching or over its free-tier directive limit",
  },
  "common.billedTwiceAppStore": {
    message:
      "Platíte dvakrát: cez Stripe a App Store. Jedno zrušte vo Fakturácii alebo v iPhone či iPade.",
    description:
      "Banner: an account billed by Stripe and the App Store at once",
  },
  "common.billedTwiceGooglePlay": {
    message:
      "Platíte dvakrát: cez Stripe a Google Play. Jedno zrušte vo Fakturácii alebo v Google Play.",
    description: "Banner: an account billed by Stripe and Google Play at once",
  },
  "common.billedTwiceByStores": {
    message:
      "Platíte dvakrát: obnovujú sa dve predplatné v obchodoch. Jedno zrušte tam, kde ste ho kúpili.",
    description: "Banner: an account with two store subscriptions renewing",
  },
  "common.googlePlayPaymentProblem": {
    message:
      "Google Play nedokázal strhnúť platbu za tento plán. Aktualizujte spôsob platby, aby ste si ho ponechali.",
    description: "Banner: Google Play could not collect a renewal",
  },
  "common.upgradeInIosApp": {
    message: "Upgradujte v aplikácii pre iOS",
    description: "Where an App Store subscriber upgrades",
  },
  "common.upgradeInAndroidApp": {
    message: "Upgradujte v aplikácii pre Android",
    description: "Where a Google Play subscriber upgrades",
  },
  "common.ownerCanRaiseLimit": {
    message: "Tento limit môže zvýšiť iba vlastník tejto knihy.",
    description: "A collaborator at a limit only the ledger owner can raise",
  },
  "common.ledgerSize": {
    message: "Veľkosť knihy",
    description:
      "Label in the sidebar usage card: the space the open ledger's files take, attached documents included",
  },
  "common.ledgerSizeUsage": {
    message: "{used} z {limit}",
    description:
      "The open ledger's size against the limit its owner's plan sets, in the sidebar usage card, e.g. '12.3 MB of 100 MB'. {used} and {limit} are sizes already written with their units",
  },
  "common.ledgerSizeLimitApproaching": {
    message: "Blížite sa k limitu veľkosti tejto knihy",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size is between 90% and 100% of the plan's size limit",
  },
  "common.ledgerSizeLimitReached": {
    message:
      "Táto kniha dosiahla limit veľkosti. Odstránením súborov alebo záznamov uvoľníte miesto.",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size has reached the plan's size limit",
  },
  "common.upgradeForSpace": {
    message: "Získať viac miesta",
    description:
      "Short button in the sidebar usage card that opens Billing on the next plan, whose ledgers may be larger",
  },
  "common.ownerLedgerSizeLimit": {
    message:
      "Táto kniha sa blíži k limitu veľkosti vlastníka ({limit}). Odstránením súborov alebo záznamov uvoľníte miesto; zvýšiť limit môže iba vlastník.",
    description:
      "A collaborator, in the sidebar usage card, when the ledger is at 90% or more of the size limit its owner's plan sets. {limit} is a size such as '100 MB'",
  },
  "common.upgradeToUnlock": {
    message: "Upgradovať pre odomknutie",
    description: "Button text to upgrade subscription",
  },
  "common.userEmailFallback": {
    message: "pouzivatel@priklad.sk",
    description: "Fallback email when user email is not available",
  },
  "common.userFallback": {
    message: "Používateľ",
    description: "Fallback username when user data is not available",
  },
  "common.download": {
    message: "Stiahnuť",
    description: "Auto-generated from code usage",
  },
  "common.downloadFailed": {
    message: "Súbor sa nepodarilo stiahnuť. Skúste to znova.",
    description:
      "Error shown when the browser could not generate a file download",
  },
  "common.moreActions": {
    message: "Ďalšie akcie",
    description: "Label for dropdown menu with additional actions",
  },
  "common.learnMore": {
    message: "Viac informácií",
    description: "Link text to learn more about a topic",
  },
  "common.pageDescription.account": {
    message:
      "Zobrazenie podrobných informácií o účte pre {ledgerName}. Analyzujte transakcie, zostatky a históriu účtu.",
    description: "Description for account page",
  },
  "common.pageDescription.ask": {
    message:
      "Prezerajte zostatky, kontrolujte transakcie alebo priložte bločky a výpisy (PDF, CSV, obrázky) na aktualizáciu {ledgerName}.",
    description: "Description for AI ask page",
  },
  "common.pageDescription.balanceSheet": {
    message:
      "Zobrazenie súvahy pre {ledgerName}. Analyzujte aktíva, záväzky a vlastné imanie v ktoromkoľvek bode v čase.",
    description: "Description for balance sheet page",
  },
  "common.pageDescription.cashFlow": {
    message:
      "Zobrazte výkaz peňažných tokov pre {ledgerName}. Sledujte prevádzkové, investičné a finančné peňažné pohyby v čase.",
    description: "Description for cash flow page",
  },
  "common.pageDescription.commodities": {
    message:
      "Zobrazte cenové páry zaznamenané v {ledgerName} a históriu výmenného kurzu každého z nich.",
    description: "Description for commodities page",
  },
  "common.pageDescription.documents": {
    message:
      "Prehliadajte dokumenty pripojené k transakciám v {ledgerName}. Zobrazujte potvrdenia, faktúry a podpornú dokumentáciu.",
    description: "Description for documents page",
  },
  "common.pageDescription.errors": {
    message:
      "Zobrazenie chýb analyzovania a validácie v {ledgerName}. Opravte problémy pre zabezpečenie presných finančných správ.",
    description: "Description for errors page",
  },
  "common.pageDescription.events": {
    message:
      "Zobrazujte direktívy udalostí zaznamenané v {ledgerName}. Každý záznam má dátum, typ a popis – napríklad zmenu miesta alebo zamestnávateľa.",
    description: "Description for events page",
  },
  "common.pageDescription.holdings": {
    message:
      "Analyzujte svoje aktuálne držby a portfólio v {ledgerName}. Zobrazujte alokáciu aktív, trhové hodnoty a nerealizované zisky.",
    description: "Description for holdings page",
  },
  "common.pageDescription.import": {
    message:
      "Pridajte transakcie do {ledgerName} z bankových výpisov alebo účteniek. Podporuje CSV, PDF, OFX a obrázky do 10 MB.",
    description: "Description for import page",
  },
  "common.pageDescription.incomeStatement": {
    message:
      "Zobrazenie príjmov a výdavkov pre {ledgerName}. Sledujte príjmy, náklady a ziskovosť v čase.",
    description: "Description for income statement page",
  },
  "common.pageDescription.overview": {
    message:
      "Finančný prehľad pre {ledgerName}. Prezrite si zostatky účtov, trendy čistého imania a súhrny príjmov/výdavkov.",
    description: "Description for overview page",
  },
  "common.pageDescription.query": {
    message:
      "Spúšťajte BQL (Beancount Query Language) dotazy na {ledgerName}. Filtrujte a analyzujte svoje finančné údaje so syntaxou podobnou SQL.",
    description: "Description for query page",
  },
  "common.pageDescription.settings": {
    message:
      "Nakonfigurujte nastavenia pre {ledgerName}. Spravujte názov, popis, viditeľnosť a spolupracovníkov knihy.",
    description: "Description for settings page",
  },
  "common.pageDescription.statistics": {
    message:
      "Zobrazenie štatistík knihy pre {ledgerName}. Analyzujte počty transakcií, použitie účtov a metriky kvality údajov.",
    description: "Description for statistics page",
  },
  "common.pageDescription.trialBalance": {
    message:
      "Zobrazenie skúšobnej bilancie pre {ledgerName}. Overte, že debety sa rovnajú kreditom vo všetkých účtoch.",
    description: "Description for trial balance page",
  },
  "common.postings": {
    message: "Účtovné zápisy",
    description: "Auto-generated from code usage",
  },
  "common.relatedLinks.balanceSheet": {
    message: "Súvaha",
    description: "Link label for balance sheet page",
  },
  "common.relatedLinks.cashFlow": {
    message: "Výkaz peňažných tokov",
    description: "Link label for cash flow page",
  },
  "common.relatedLinks.commodities": {
    message: "Komodity",
    description: "Link label for commodities page",
  },
  "common.relatedLinks.documents": {
    message: "Dokumenty",
    description: "Link label for documents page",
  },
  "common.relatedLinks.errors": {
    message: "Chyby",
    description: "Link label for errors page",
  },
  "common.relatedLinks.events": {
    message: "Udalosti",
    description: "Link label for events page",
  },
  "common.relatedLinks.files": {
    message: "Súbory",
    description: "Link label for files page",
  },
  "common.relatedLinks.holdings": {
    message: "Portfólio",
    description: "Link label for holdings page",
  },
  "common.relatedLinks.import": {
    message: "Importovať",
    description: "Link label for import page",
  },
  "common.relatedLinks.incomeStatement": {
    message: "Výkaz ziskov a strát",
    description: "Link label for income statement page",
  },
  "common.relatedLinks.journal": {
    message: "Denník",
    description: "Link label for journal page",
  },
  "common.relatedLinks.overview": {
    message: "Prehľad",
    description: "Link label for overview page",
  },
  "common.relatedLinks.query": {
    message: "Dotaz",
    description: "Link label for query page",
  },
  "common.relatedLinks.statistics": {
    message: "Štatistiky",
    description: "Link label for statistics page",
  },
  "common.relatedLinks.trialBalance": {
    message: "Skúšobná bilancia",
    description: "Link label for trial balance page",
  },
  "common.relatedLinks.versionHistory": {
    message: "História verzií",
    description: "Link label for version history page",
  },
  "common.results": {
    message: "Výsledky",
    description: "Auto-generated from code usage",
  },
  "common.success": {
    message: "Úspech",
    description: "Auto-generated from code usage",
  },
  "common.assets": {
    message: "Aktíva",
    description: "Label for assets section",
  },
  "component.conversionSelect.atCost": {
    message: "V obstarávacej cene",
    description: "Conversion option for cost-based display",
  },
  "component.conversionSelect.atMarketValue": {
    message: "V trhovej hodnote",
    description: "Conversion option for market value display",
  },
  "common.reports": {
    message: "Prehľady",
    description: "Navigation group label for financial reports",
  },
  "common.advanced": {
    message: "Rozšírené",
    description: "Navigation group label for advanced ledger tools",
  },
  "common.helpAndSupport": {
    message: "Pomoc a podpora",
    description: "Accessible label for the help and support menu",
  },
  "common.helpCenter": {
    message: "Centrum pomoci",
    description: "Menu item linking to product documentation",
  },
  "common.helpCenterDescription": {
    message: "Prezrite si návody a dokumentáciu",
    description: "Description for the help center menu item",
  },
  "common.communitySupport": {
    message: "Podpora komunity",
    description: "Menu item linking to the community support channel",
  },
  "common.communitySupportDescription": {
    message: "Opýtajte sa komunity na Telegrame",
    description: "Description for the community support menu item",
  },
  "common.requestFeature": {
    message: "Navrhnúť funkciu",
    description: "Menu item linking to the feature request page on GitHub",
  },
  "common.requestFeatureDescription": {
    message: "Zdieľajte nápady alebo nahlaste chyby na GitHube",
    description: "Description for the request a feature menu item",
  },
  "common.balanceSheet": {
    message: "Súvaha",
    description: "Navigation label for balance sheet financial report",
  },
  "component.searchControls.filters": {
    message: "Filtre",
    description: "Button that opens reporting filters on narrow layouts",
  },
  "component.searchControls.done": {
    message: "Hotovo",
    description:
      "Button at the foot of the phone filter sheet: filters apply as they are chosen, so this returns to the results",
  },
  "component.searchControls.filtersTitle": {
    message: "Filtre",
    description: "Title of the narrow reporting filters sheet",
  },
  "component.searchControls.filtersDescription": {
    message: "Zmeňte obdobie, účet alebo payee/tag pre túto stránku.",
    description: "Description under the narrow filters sheet title",
  },
  "component.searchControls.clearAll": {
    message: "Vymazať všetko",
    description: "Button text to clear all filters",
  },
  "component.conversionSelect.convertedTo": {
    message: "Konvertované na",
    description: "Prefix for currency conversion option",
  },
  "component.intervalSelect.daily": {
    message: "Denne",
    description: "Daily interval option",
  },
  "common.equity": {
    message: "Vlastné imanie",
    description: "Label for equity section",
  },
  "component.errorState.title": {
    message: "Chyba pri načítaní dát",
    description: "Error message when data fails to load",
  },
  "common.expenses": {
    message: "Výdavky",
    description: "Label for expenses section",
  },
  "component.searchControls.failedToLoad": {
    message: "Načítanie možností filtra zlyhalo",
    description: "Error message when filter options fail to load",
  },
  "component.searchControls.filterByTagPayee": {
    message: "Filtrovať podľa značky, príjemcu, ...",
    description: "Placeholder for filter input with tags and payees",
  },
  "component.markFilterLink.filterJournal": {
    message: "Filtrovať denník podľa {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link badge that opens the Journal filtered by it; {mark} is the tag or link, prefix included",
  },
  "component.markFilterLink.addToFilter": {
    message: "Filtrovať podľa {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link on a Journal row that adds it to the filter of the list it is in; {mark} is the tag or link, prefix included",
  },
  "common.income": {
    message: "Príjmy",
    description: "Label for income section",
  },
  "common.cashFlow": {
    message: "Výkaz peňažných tokov",
    description: "Navigation label for cash flow financial report",
  },
  "common.incomeStatement": {
    message: "Výkaz ziskov a strát",
    description: "Navigation label for income statement financial report",
  },
  "common.liabilities": {
    message: "Pasíva",
    description: "Label for liabilities section",
  },
  "common.netProfit": {
    message: "Čistý zisk",
    description: "Label for net profit section",
  },
  "common.netWorth": {
    message: "Čisté imanie",
    description: "Label for net worth section",
  },
  "component.accountCombobox.noAccountsFound": {
    message: "Neboli nájdené žiadne účty",
    description: "Message when no accounts match search",
  },
  "component.suggestions.unavailable": {
    message: "Návrhy sa nepodarilo načítať. Hodnotu môžete napriek tomu zadať.",
    description:
      "Notice under a form field when its suggestions failed to load; the field still accepts typed text",
  },
  "component.sourceFileCombobox.placeholder": {
    message: "Hľadať súbory...",
    description: "Placeholder for ledger file search",
  },
  "component.sourceFileCombobox.noFilesFound": {
    message: "Neboli nájdené žiadne súbory",
    description: "Message when no ledger files match search",
  },
  "component.emptyState.title": {
    message: "Žiadne údaje nie sú k dispozícii",
    description: "Empty state heading when no data exists",
  },
  "component.emptyState.noDataForFilters": {
    message: "Žiadne údaje pre vybrané filtre",
    description: "Auto-generated from code usage",
  },
  "component.combobox.noMatchesFound": {
    message: "Žiadne zhody nenájdené",
    description: "Message when search returns no results in combobox",
  },
  "component.ledgerActivity.committed": {
    message: "Commit do {ledger}",
    description:
      "Activity line for a commit to a ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "component.ledgerActivity.created": {
    message: "Vytvorená kniha {ledger}",
    description:
      "Activity line for a newly created ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "common.overview": {
    message: "Prehľad",
    description: "Navigation label for overview/dashboard page",
  },
  "component.errorState.retry": {
    message: "Skúste to znova neskôr",
    description: "Instruction to retry later after an error",
  },
  "component.intervalSelect.quarterly": {
    message: "Štvrťročne",
    description: "Quarterly interval option",
  },
  "component.accountCombobox.placeholder": {
    message: "Hľadať účty...",
    description: "Placeholder for account search",
  },
  "component.accountCombobox.accountList": {
    message: "Účty",
    description:
      "Accessible name of the list of accounts under the account search field",
  },
  "component.conversionSelect.placeholder": {
    message: "Vyberte konverziu",
    description: "Placeholder for conversion select dropdown",
  },
  "component.intervalSelect.placeholder": {
    message: "Vyberte časové obdobie",
    description: "Placeholder for interval select dropdown",
  },
  "component.searchControls.time": {
    message: "Čas",
    description: "Placeholder for time filter",
  },
  "common.trialBalance": {
    message: "Skúšobná bilancia",
    description: "Navigation label for trial balance report",
  },
  "component.combobox.placeholder": {
    message: "Začnite písať pre vyhľadávanie...",
    description: "Placeholder for search input in filter combobox",
  },
  "component.conversionSelect.units": {
    message: "Jednotky",
    description: "Conversion option for unit display",
  },
  "component.intervalSelect.yearly": {
    message: "Ročne",
    description: "Yearly interval option",
  },
  "component.intervalSelect.fiscalYear": {
    message: "Podľa fiškálneho roka",
    description:
      "Fiscal year interval option, shown when the ledger's fiscal year is not the calendar year",
  },
  "component.intervalSelect.fiscalQuarter": {
    message: "Podľa fiškálneho štvrťroka",
    description:
      "Fiscal quarter interval option, shown when the ledger's fiscal year starts on the first of a month",
  },
  "component.searchControls.account": {
    message: "Účet",
    description: "Placeholder for account filter",
  },
  "common.error": {
    message: "Chyba",
    description: "Generic error label",
  },
  "common.draftSessionSignedOut": {
    message:
      "Boli ste odhlásení. Znova sa prihláste na novej karte a potom sa sem vráťte, aby ste uložili zadané údaje.",
    description:
      "Notice next to an unsaved draft kept open when the user is signed out",
  },
  "common.signInRequired": {
    message: "Vyžaduje sa prihlásenie",
    description:
      "Badge of a ledger's error page when the user must sign in to see it",
  },
  "common.errors.unauthenticated": {
    message: "Prihláste sa, aby ste mohli pokračovať.",
    description: "Error shown when the user must sign in (UNAUTHENTICATED)",
  },
  "common.errors.forbidden": {
    message: "Nemáte oprávnenie vykonať túto akciu.",
    description: "Error shown when the user lacks permission (FORBIDDEN)",
  },
  "common.errors.notFound": {
    message: "Požadovaný zdroj sa nenašiel.",
    description: "Error shown when a resource does not exist (NOT_FOUND)",
  },
  "common.errors.badUserInput": {
    message:
      "Niektoré zadané údaje sú neplatné. Skontrolujte ich a skúste to znova.",
    description: "Error shown for invalid client input (BAD_USER_INPUT)",
  },
  "common.errors.fileContentTooLarge": {
    message:
      "Súbor môže mať najviac 1 MiB. Rozdeľte ho na menšie súbory a skúste to znova.",
    description:
      "Shown after a whole-file write is refused for its size. MiB is mebibyte.",
  },
  "common.discardDraftTitle": {
    message: "Zahodiť, čo ste zadali?",
    description:
      "Title of the confirmation before a dialog with unsaved input closes",
  },
  "common.discardDraftDescription": {
    message: "Zadané údaje sa neuložili.",
    description:
      "Body of the confirmation before a dialog with unsaved input closes",
  },
  "common.keepEditing": {
    message: "Pokračovať v úpravách",
    description: "Button that keeps the dialog and its unsaved input open",
  },
  "common.discardDraft": {
    message: "Zahodiť",
    description: "Button that closes the dialog and discards its unsaved input",
  },
  "common.leaveReadingTitle": {
    message: "Odísť, kým AI pracuje?",
    description:
      "Title of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingDescription": {
    message:
      "Ak teraz odídete, výsledok sa stratí a ďalší pokus znova spotrebuje AI tokeny.",
    description:
      "Body of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingStay": {
    message: "Zostať",
    description: "Button that stays on the page until AI is done",
  },
  "common.leaveReadingLeave": {
    message: "Odísť zo stránky",
    description: "Button that leaves the page and gives up AI's result",
  },
  "common.amountRecordedAs": {
    message: "Zaznamená sa ako {value}",
    description:
      "Shown under an amount field when the booked ledger decimal differs from what was typed, such as 4,50 recorded as 4.50; {value} is that decimal",
  },
  "common.amountAmbiguous": {
    message: "Akú sumu myslíte zápisom „{text}“?",
    description:
      "Question under an amount field when a lone separator before three digits could be a thousands group or a decimal, as in 4.500 in German; buttons with both readings follow it. {text} is what was typed",
  },
  "common.currencyFormat": {
    message: "Menu napíšte veľkými písmenami, napríklad USD.",
    description:
      "Form validation for a currency that is not in Beancount's commodity syntax, such as a lowercase usd",
  },
  "common.amountTooLong": {
    message: "Sumy môžu mať najviac 28 číslic.",
    description: "Form validation for an amount past the ledger's 28 digits",
  },
  "common.errors.invalidCurrency": {
    message:
      "„{value}“ nie je platná mena. Meny píšte veľkými písmenami, napríklad USD.",
    description:
      "The ledger refused a write because a currency is not valid; {value} is the currency as typed",
  },
  "common.errors.invalidAmount": {
    message:
      "„{value}“ nie je platná suma. Zadajte číslo s najviac 28 číslicami.",
    description:
      "The ledger refused a write because an amount is not a number it can read; {value} is the amount as sent",
  },
  "common.errors.amountTooLong": {
    message:
      "„{value}“ má viac ako 28 číslic. Sumy môžu mať najviac 28 číslic.",
    description:
      "The ledger refused a write because an amount has more than 28 digits; {value} is the amount as sent",
  },
  "common.errors.invalidAccount": {
    message: "„{value}“ nie je platný názov účtu.",
    description:
      "The ledger refused a write because an account name is not valid; {value} is the name as typed",
  },
  "common.errors.invalidTag": {
    message: "„{value}“ nie je platný štítok.",
    description:
      "The ledger refused a write because a tag is not valid; {value} is the tag as typed",
  },
  "common.errors.invalidLink": {
    message: "„{value}“ nie je platný odkaz.",
    description:
      "The ledger refused a write because a link is not valid; {value} is the link as typed",
  },
  "common.errors.invalidFlag": {
    message: "„{value}“ nie je platný príznak.",
    description:
      "The ledger refused a write because a flag is not valid; {value} is the flag as typed",
  },
  "common.errors.invalidTimeFilter": {
    message:
      "Časový filter nie je dátum ani obdobie, ktorému táto kniha rozumie. Skúste 2026, 2026-08, 2026-Q3, month alebo rozsah ako 2026-01 - 2026-06.",
    description:
      "Error when the header Time filter cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.reversedTimeFilter": {
    message:
      "Časový rozsah sa končí pred svojím začiatkom. Zadajte najprv skorší dátum, napríklad 2026-01 - 2026-06.",
    description:
      "Error when the header Time range ends before it begins. The example is literal filter syntax",
  },
  "common.errors.invalidFilterExpression": {
    message:
      'Výraz filtra sa nedá prečítať. Skontrolujte úvodzovky a syntax, napríklad payee:"Coffee" alebo #trip.',
    description:
      "Error when the header payee/tag filter expression cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.filterPatternTooLong": {
    message: "V poli „Filter“ je príliš dlhý vzor. Použite najviac 256 znakov.",
    description:
      "Error when a regular expression in the header Filter field exceeds 256 characters",
  },
  "common.errors.filterPatternTooComplex": {
    message:
      "V poli „Filter“ je príliš zložitý vzor. Opakujúca sa časť môže zodpovedať tomu istému textu viacerými spôsobmi. Odstráňte nadbytočné opakovanie, napríklad „.*“.",
    description:
      "Error when a regular expression in the header Filter field contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.filterTooDeep": {
    message:
      "Výraz v poli „Filter“ má viac ako 100 úrovní vnorenia. Odstráňte nadbytočné zátvorky alebo opakované znamienka mínus.",
    description:
      "Error when the expression in the header Filter field exceeds 100 nested levels",
  },
  "common.errors.tooManyIntervals": {
    message:
      "Tento prehľad by sa rozdelil na viac intervalov, než dokáže zobraziť jeden prehľad (najviac desať rokov po dňoch). Vyberte dlhší interval alebo zúžte časový filter.",
    description:
      "Error when the ledger refuses a report because its interval splits the period into more intervals than one report holds (3,660, ten years of days); the reader can pick a longer interval or narrow the header Time filter",
  },
  "common.errors.unsupportedConversion": {
    message:
      "Tento prehľad nie je možné konvertovať na zvolenú menu. Vyberte inú konverziu.",
    description:
      "Error when the server refuses a report's conversion (the Converted to <currency> choice in the report's conversion selector); the selector is shown below the message so the reader can pick another conversion, such as At Cost",
  },
  "common.errors.invalidAccountFilter": {
    message:
      "Filter účtu nie je názov účtu ani vzor, ktorý táto kniha dokáže prečítať. Skúste Expenses:Food alebo vzor ako Assets:Bank:(Checking|Savings) či .*Food.*.",
    description:
      "Error when the header Account filter is neither an account name nor a pattern the ledger can compile; examples are literal account syntax",
  },
  "common.errors.accountFilterTooLong": {
    message: "Filter účtov je príliš dlhý. Použite najviac 256 znakov.",
    description: "Error when the header Account filter exceeds 256 characters",
  },
  "common.errors.accountFilterTooComplex": {
    message:
      "Vzor vo filtri účtov je príliš zložitý. Opakujúca sa časť môže zodpovedať tomu istému textu viacerými spôsobmi. Odstráňte nadbytočné opakovanie, napríklad „.*“.",
    description:
      "Error when the header Account filter contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.validationFailed": {
    message: "Overenie zlyhalo. Skontrolujte zadané údaje a skúste to znova.",
    description: "Error shown when input validation fails (VALIDATION_FAILED)",
  },
  "common.errors.billedByAppStore": {
    message:
      "Tento plán sa fakturuje cez App Store. Spravujte ho v iPhone alebo iPade: Nastavenia → vaše meno → Predplatné.",
    description:
      "A Stripe action refused because the App Store bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.billedByGooglePlay": {
    message:
      "Tento plán sa fakturuje cez Google Play. Spravujte ho na stránke predplatných v Google Play.",
    description:
      "A Stripe action refused because Google Play bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.ownerLimitReached": {
    message:
      "Táto kniha dosiahla limit plánu vlastníka. Vlastník ho môže zvýšiť.",
    description:
      "A limit set by the ledger owner's plan (RESOURCE_LIMIT_REACHED, LEDGER_OWNER)",
  },
  "common.errors.limitReached": {
    message: "Dosiahli ste limit, ktorý sa upgradom nezmení.",
    description: "A limit no plan sets (RESOURCE_LIMIT_REACHED with no owner)",
  },
  "common.errors.ledgerSizeLimitReached": {
    message:
      "Táto zmena by prekročila limit veľkosti knihy. Odstránením súborov alebo záznamov uvoľníte miesto a zvýšiť limit môže iba plán vlastníka knihy.",
    description:
      "A write refused because the ledger would grow past the size limit its owner's plan sets (RESOURCE_LIMIT_REACHED, resource ledgerSizeKb), where the sizes are not known",
  },
  "common.errors.ledgerSizeOwnerUpgrade": {
    message:
      "Táto zmena by zväčšila knihu na {size}, nad jej limit veľkosti {limit}. Odstráňte súbory alebo záznamy a uvoľnite miesto, alebo prejdite na vyšší plán a zvýšte limit.",
    description:
      "The ledger's owner, where billing is shown: a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units, such as '100.4 MB' and '100 MB'",
  },
  "common.errors.ledgerSizeOwner": {
    message:
      "Táto zmena by zväčšila knihu na {size}, nad jej limit veľkosti {limit}. Odstráňte súbory alebo záznamy a uvoľnite miesto.",
    description:
      "The ledger's owner, where billing is hidden (inside the mobile app): a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.ledgerSizeOwnerPlan": {
    message:
      "Táto zmena by zväčšila knihu na {size}, nad jej limit veľkosti {limit}. Odstránením súborov alebo záznamov uvoľníte miesto; zvýšiť limit môže iba vlastník knihy.",
    description:
      "A collaborator (or a reader not known to be the owner): a write refused because the ledger would grow past the size limit its owner's plan sets; no purchase is offered. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.entryMaybeSaved": {
    message:
      "Tento záznam sa ešte ukladal, takže už môže byť vo vašej knihe. Pred ďalším uložením skontrolujte denník.",
    description:
      "Shown when an entry save was still in progress after every retry (w3-routine/m61)",
  },
  "common.errors.ledgerCreateUnconfirmed": {
    message:
      "Server nepotvrdil novú knihu. Vyberte znova „Vytvoriť knihu“; nevytvorí sa dvakrát.",
    description:
      "Shown when no answer came back to a new ledger, which may exist: creating it again opens it. Names the button of page.dashboard.createLedger",
  },
  "common.errors.conflict": {
    message:
      "Táto zmena je v konflikte s aktuálnym stavom. Obnovte stránku a skúste to znova.",
    description:
      "Error shown when a change conflicts with current state (CONFLICT)",
  },
  "common.errors.rateLimited": {
    message: "Príliš veľa požiadaviek. Chvíľu počkajte a skúste to znova.",
    description: "Error shown when the user is rate limited (RATE_LIMITED)",
  },
  "common.errors.internal": {
    message: "Na našej strane sa vyskytla chyba. Skúste to znova neskôr.",
    description:
      "Error shown for unexpected server errors (INTERNAL_SERVER_ERROR)",
  },
  "common.errors.serviceUnavailable": {
    message: "Služba je dočasne nedostupná. Skúste to znova o chvíľu.",
    description:
      "Error shown when a backing service is down (SERVICE_UNAVAILABLE)",
  },
  "common.errors.aiTokensUsed": {
    message: "Tento pokus spotreboval časť AI tokenov na tento mesiac.",
    description:
      "Follows the message of a failed AI request, such as a parse or a category suggestion, that the AI had answered, so it counts in the month's AI tokens",
  },
  "common.errors.resourceLimitReached": {
    message:
      "Dosiahli ste limit svojho plánu. Ak chcete pokračovať, prejdite na vyšší plán.",
    description:
      "Error shown when a plan resource limit is hit (RESOURCE_LIMIT_REACHED)",
  },
  "common.errors.operationNotAllowed": {
    message: "Táto akcia nie je povolená.",
    description:
      "Error shown when business rules forbid the action (OPERATION_NOT_ALLOWED)",
  },
  "common.errors.premiumRequired": {
    message: "Táto funkcia vyžaduje predplatné Premium.",
    description:
      "Error shown when a feature needs a premium plan (PREMIUM_REQUIRED)",
  },
  "common.errors.unbalanced": {
    message: "Položky nie sú vyrovnané. Upravte sumu a skúste to znova.",
    description:
      "Error shown when the ledger refuses a transaction whose postings do not balance (UNBALANCED)",
  },
  "common.errors.notConfigured": {
    message: "Táto funkcia nie je na tomto serveri nastavená.",
    description:
      "Lead-in shown before the server's own message and operator hint when the deployment has not configured a feature, such as the AI model or file storage (CONFIGURATION_ERROR)",
  },
  "common.writeLeftErrors": {
    message: "Uložené, ale kniha teraz hlási chybu: {error}",
    description:
      "Warning after a write that succeeded but left the ledger with a new validation error; {error} is the first new error",
  },
  "common.viewErrors": {
    message: "Zobraziť chyby",
    description: "Action that opens the ledger's Errors page",
  },
  "common.errors.wouldBreakLedger": {
    message: "Toto by pridalo chybu do vašej knihy: {detail}",
    description:
      "Error shown when the ledger refuses entries that would add bean-check errors; {detail} is the ledger’s own error text, e.g. Duplicate open directive for Assets:Cash (main.bean:74)",
  },
  "common.errors.network": {
    message:
      "Problém s pripojením. Skontrolujte internetové pripojenie a skúste to znova.",
    description:
      "Error shown when the network request itself fails (offline, DNS)",
  },
  "common.errors.generic": {
    message: "Niečo sa pokazilo. Skúste to znova.",
    description: "Generic fallback error message for unrecognized errors",
  },
  "common.errorBoundary.title": {
    message: "Niečo sa pokazilo",
    description: "Title of the error boundary fallback panel",
  },
  "common.errorBoundary.description": {
    message:
      "Túto sekciu sa nepodarilo zobraziť. Zvyšok stránky by mal fungovať.",
    description: "Body of the error boundary fallback panel",
  },
  "common.errorBoundary.updateTitle": {
    message: "K dispozícii je nová verzia",
    description:
      "Title of the error boundary fallback when the page predates a deploy",
  },
  "common.errorBoundary.updateDescription": {
    message:
      "Táto stránka bola aktualizovaná, kým ste ju mali otvorenú. Ak chcete pokračovať, načítajte ju znova.",
    description:
      "Body of the error boundary fallback when the page predates a deploy",
  },
  "common.reloadPage": {
    message: "Znova načítať stránku",
    description: "Button that reloads the whole page",
  },
  "common.copyCode": {
    message: "Kopírovať kód",
    description: "Aria label for the copy button on code blocks",
  },
  "common.copiedToClipboard": {
    message: "Skopírované do schránky",
    description: "Toast after content was copied to the clipboard",
  },
  "common.copyFailed": {
    message: "Kopírovanie zlyhalo",
    description: "Toast when copying to the clipboard failed",
  },
  "common.outOfDateRefresh": {
    message: "Neaktuálne – kliknutím obnovíte",
    description: "Tooltip for refreshing a stale ledger",
  },
  "common.ledgerRefreshing": {
    message: "Účtovná kniha sa obnovuje…",
    description:
      "Notification after the reader starts refreshing a stale ledger",
  },
  "common.printoutOutOfDate": {
    message:
      "Tento výtlačok nemusí byť aktuálny: účtovnú knihu sa nepodarilo obnoviť.",
    description:
      "Line at the top of a printed ledger page or statement whose last refresh failed",
  },
  "common.view": {
    message: "Zobraziť",
    description: "Accessible label for a view selector",
  },
  "common.today": {
    message: "Dnes",
    description: "Button that selects today's date",
  },
  "common.author": {
    message: "Autor",
    description: "Label for an author",
  },
  "common.from": {
    message: "Od",
    description: "Label for a source branch or account",
  },
  "common.to": {
    message: "Komu",
    description: "Label for a destination branch or account",
  },
  "common.option": {
    message: "Možnosť",
    description: "Table heading for an option name",
  },
  "common.value": {
    message: "Hodnota",
    description: "Table heading for an option value",
  },
  "common.otherBalancesLabel": {
    message: "Všetky sumy pre {account}",
    description:
      "Accessible name for the control that reveals every non-primary commodity amount in a statement row. {account} is the account or summary row name.",
  },
  "common.showLess": {
    message: "Zobraziť menej",
    description:
      "Label that collapses a revealed list back to its compact form",
  },
  "common.moreCount": {
    message: "+{count} ďalších",
    description: "Count of additional hidden items",
  },
  "common.hideCharts": {
    message: "Skryť grafy",
    description: "Accessible label for hiding report charts",
  },
  "common.showCharts": {
    message: "Zobraziť grafy",
    description: "Accessible label for showing report charts",
  },
  "component.combobox.useCustomValue": {
    message: "Stlačením klávesu Enter použijete „{value}“",
    description: "Hint for accepting a custom combobox value",
  },
  "common.whatsNew": {
    message: "Čo je nové",
    description:
      "Section heading and header control label for product releases",
  },
  "common.whatsNewUnread_one": {
    message: "{count} novinka od vašej poslednej návštevy",
    description:
      "Count of releases published since the user's last visit (singular, contains {count})",
  },
  "common.whatsNewUnread_few": {
    message: "{count} novinky od vašej poslednej návštevy",
    description: "Unread release count (few plural form)",
  },
  "common.whatsNewUnread_many": {
    message: "{count} novinky od vašej poslednej návštevy",
    description: "Unread release count (many plural form)",
  },
  "common.whatsNewUnread_other": {
    message: "{count} noviniek od vašej poslednej návštevy",
    description:
      "Count of releases published since the user's last visit (plural, contains {count})",
  },
  "common.whatsNewMarkRead": {
    message: "Označiť všetko ako prečítané",
    description: "Button that clears every unread release flag",
  },
  "common.whatsNewChangelog": {
    message: "Zoznam zmien",
    description: "Link from the What's new block to the full changelog page",
  },
  "common.whatsNewUnreadFlag": {
    message: "Neprečítané",
    description:
      "Screen-reader label for the ! flag on a release the user has not seen",
  },
  "common.whatsNewReadFlag": {
    message: "Prečítané",
    description:
      "Screen-reader label for the * flag on a release the user has seen",
  },
  "common.whatsNewExpand": {
    message: "Zobraziť nedávne vydania",
    description:
      "Aria label of the chevron that expands the collapsed What's new line",
  },
  "common.whatsNewCollapse": {
    message: "Skryť nedávne vydania",
    description:
      "Aria label of the chevron that collapses the expanded What's new block",
  },
  "common.whatsNewUnread": {
    message: "{count} noviniek od vašej poslednej návštevy",
    description:
      "Base key for plural selection; i18next picks the _one or _other variant",
  },
  "common.whatsNewUpToDate": {
    message: "Ste v obraze",
    description:
      "Description under the What's new heading when every release has been read",
  },
  "common.failedRenewal": {
    message:
      "Nepodarilo sa nám strhnúť platbu za {plan} z {card}. Aktualizujte ju do {date}, aby ste si ponechali {plan}.",
    description:
      "Banner while a renewal payment is past due: the card, the plan and the next retry date",
  },
  "common.failedRenewalUpdate": {
    message: "Aktualizovať spôsob platby",
    description: "Button that opens the billing portal to fix a failed renewal",
  },
  "common.failedRenewalYourCard": {
    message: "vašej karty",
    description: "Stands in for the card name when it is unknown",
  },
  "common.failedRenewalDismiss": {
    message: "Zatiaľ skryť",
    description:
      "Accessible name of the button that hides the failed-renewal banner for this session",
  },
  "common.collapseSidebar": {
    message: "Zbaliť postranný panel",
    description:
      "Control at the bottom of the ledger sidebar that collapses it to its icon rail",
  },
  "common.expandSidebar": {
    message: "Rozbaliť postranný panel",
    description:
      "Control at the bottom of the ledger sidebar's icon rail that expands it to show its labels",
  },
  "common.openAccount.currencies": {
    message: "Meny",
    description:
      "Label of the optional Open Account field naming the only commodities a new account may hold",
  },
  "common.openAccount.currenciesHint": {
    message:
      "Voliteľné. Jediné meny, ktoré môže účet obsahovať, napríklad USD alebo EUR, oddelené čiarkami. Ak pole necháte prázdne, povolené sú všetky.",
    description:
      "Help under the Open Account currencies field; left empty, the account is opened without a currency constraint",
  },
  "common.openAccount.booking": {
    message: "Metóda účtovania lotov",
    description:
      "Label of the optional Open Account select choosing how sales reduce the account's lots (Beancount's booking method)",
  },
  "common.openAccount.bookingDefault": {
    message: "Predvolené pre knihu",
    description:
      "Booking method choice that writes no method, so the ledger's own default applies",
  },
  "common.openAccount.bookingHint": {
    message: "Voliteľné. Ako predaj vyberá, ktoré loty zníži.",
    description: "Help under the Open Account booking method select",
  },
  // Sidebar labels for pages whose own catalog loads with the page (w1/m51).
  "plaid.sidebar.label": {
    message: "Banková synchronizácia",
    description:
      "Main ledger sidebar nav label for the bank/Plaid page — a stable noun that covers both the not-yet-connected (connect a bank) and already-connected (review bank transactions) states, unlike an action phrase such as 'Connect Bank'",
  },
  "page.bql.query": {
    message: "Dotaz",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.budget.budget": {
    message: "Rozpočet",
    description: "Page title and label for the budget feature",
  },
  // Shared ledger-page and billing copy; the rest of userSettings loads with
  // the settings pages (w1/m51).
  "userSettings.invite": {
    message: "Pozvať",
    description: "Invite action button",
  },
  "userSettings.dangerZone": {
    message: "Nebezpečná zóna",
    description: "Section title for dangerous account actions",
  },
  "userSettings.themeLight": {
    message: "Svetlá",
    description: "Light theme option",
  },
  "userSettings.themeSystem": {
    message: "Systémová",
    description: "System theme option (follows OS preference)",
  },
  "userSettings.theme": {
    message: "Téma",
    description: "Label for theme selection",
  },
  "userSettings.themeDark": {
    message: "Tmavá",
    description: "Dark theme option",
  },
  "userSettings.currentLanguage": {
    message: "Jazyk",
    description: "Label showing current language selection",
  },
  "userSettings.monthly": {
    message: "Mesačne",
    description: "Monthly frequency option",
  },
  "userSettings.weekly": {
    message: "Týždenne",
    description: "Weekly frequency option",
  },
  "userSettings.manageOnGooglePlay": {
    message: "Spravovať v Google Play",
    description: "Link to Google Play's subscriptions page",
  },
  "userSettings.billing": {
    message: "Fakturácia",
    description: "Section header for billing management",
  },
  "userSettings.freePlan": {
    message: "Bezplatný plán",
    description: "Display name for the free tier",
  },
  "userSettings.enterprisePlan": {
    message: "Podnikový",
    description: "Display name for the enterprise tier",
  },
  "userSettings.featureAutomationIntegrations": {
    message: "Pokročilá automatizácia a integrácie",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureMultiEntity": {
    message: "Konsolidácia viacerých subjektov",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureOidcSso": {
    message: "Jednotné prihlásenie (SSO) cez OIDC",
    description:
      "Plan feature from the pricing table; OIDC and SSO stay as written",
  },
  "userSettings.featureAutomaticBackups": {
    message: "Automatické zálohy",
    description: "Plan feature from the pricing table",
  },
  "userSettings.deferredStartAppStore": {
    message: "Váš plán z App Store sa končí {date}. Tento plán sa vtedy začne.",
    description: "A Stripe plan that starts when an App Store plan ends",
  },
  "userSettings.overlapGooglePlay": {
    message:
      "Váš plán z Google Play platí do {date} a tento plán sa strhne dnes.",
    description:
      "A Stripe plan charged today beside a running Google Play plan",
  },
  "userSettings.deferredStartGooglePlay": {
    message:
      "Váš plán z Google Play sa končí {date}. Tento plán sa vtedy začne.",
    description: "A Stripe plan that starts when a Google Play plan ends",
  },
  "userSettings.billedByAppStore": {
    message: "Fakturované cez App Store",
    description: "Billing source on the plan card: the App Store",
  },
  "userSettings.overlapAppStore": {
    message:
      "Váš plán z App Store platí do {date} a tento plán sa strhne dnes.",
    description: "A Stripe plan charged today beside a running App Store plan",
  },
  "userSettings.billedByGooglePlay": {
    message: "Fakturované cez Google Play",
    description: "Billing source on the plan card: Google Play",
  },
  // Sidebar, Overview and plan copy; the rest of aiAgent loads with Ask AI
  // (w31-routine/760).
  "aiAgent.title": {
    message: "Opýtajte sa Beancount.io",
    description: "Title for AI chat feature",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "Opýtajte sa ma čokoľvek o tejto knihe...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "Opýtať sa",
    description: "Button text to submit quick question",
  },
  "aiAgent.upgradeTitle": {
    message: "Zostáva vám málo tokenov AI",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message:
      "Využitie tokenov tento mesiac ({used} z {max}). Ak potrebujete viac, prejdite na vyšší plán.",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "Inovovať",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "Prémium",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "Rast",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "Organizácia",
    description: "Organization tier name",
  },
  "aiAgent.perMonth": {
    message: "/mes.",
    description: "Per month pricing suffix",
  },
  "aiAgent.tokensPerMonth": {
    message: "{count} tokenov / mesiac",
    description: "Number of AI tokens included in a tier",
  },
  "aiAgent.popular": {
    message: "Obľúbený",
    description: "Badge label for the most popular tier",
  },
  // Named outside their own pages, which load the rest of their keys
  // (w31-routine/761).
  "journal.addNewJournalEntry": {
    message: "Pridať nový záznam do denníka",
    description: "Aria label for add new journal entry button",
  },
  "journal.balance": {
    message: "Zostatok",
    description: "Table column header for balance",
  },
  "journal.close": {
    message: "Zatvoriť",
    description: "Close account entry type filter",
  },
  "journal.custom": {
    message: "Vlastné",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "Komodita",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "Udalosť",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "Dotaz",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "Dátum",
    description: "Label for date field",
  },
  "journal.document": {
    message: "Dokument",
    description: "Document entry type filter",
  },
  "journal.entryNotFound": {
    message: "Záznam sa v účtovnej knihe {ledgerName} nenašiel",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "Záznam mohol byť upravený alebo odstránený. Pri úprave záznamu sa jeho odkaz zmení.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.journal": {
    message: "Denník",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.newEntry": {
    message: "Nový záznam",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "Nenašli sa žiadne meny",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "Pre aktuálne filtre neboli nájdené žiadne záznamy v denníku.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noNarrationsFound": {
    message: "Nenašli sa žiadne popisy",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "Nenašli sa žiadni príjemcovia",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "Poznámka",
    description: "Note entry type",
  },
  "journal.open": {
    message: "Otvoriť",
    description: "Open account entry type filter",
  },
  "journal.pad": {
    message: "Vyrovnanie",
    description: "Pad entry type filter",
  },
  "journal.price": {
    message: "Cena",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "Vyberte účet...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "Vyberte menu...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "Vyberte popis...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "Vyberte príjemcu...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.transaction": {
    message: "Transakcia",
    description: "Singular form of transaction",
  },
  "journal.accountNotOpen": {
    message: "Účet {account} nie je v tejto knihe otvorený.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "Otvoriť aj {account} k {date}",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "Účet {account} bol zatvorený {date}, pred týmto záznamom.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "Účet {account} sa otvára {date}, po tomto zázname.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "Účet {account} je otvorený len pre {currencies}, preto kniha odmietne {currency}.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "page.accounts.account": {
    message: "Účet",
    description: "Table column header for account name",
  },
  "page.accounts.accountNeedsChild": {
    message: "Za {root} pridajte názov, napríklad {example}.",
    description:
      "Validation error for a bare account root. {root} is the configured root and {example} is a valid full account name.",
  },
  "page.accounts.accountMustStartWith": {
    message: "Účet musí začínať jedným z: {prefixes}",
    description: "Validation error when account prefix is invalid",
  },
  "page.accounts.accountAlreadyOpen": {
    message: "Účet {account} je už otvorený (od {date}).",
    description:
      "Validation error when the account to open is already open; {account} is the name, {date} its open date",
  },
  "page.accounts.accountAlreadyClosed": {
    message:
      "Účet {account} bol zatvorený {date}; Beancount ho nedovolí znova otvoriť.",
    description:
      "Validation error when the account to open was opened and later closed; {account} is the name, {date} its close date",
  },
  "page.accounts.accountClosesLater": {
    message: "Účet {account} je v tejto knihe už otvorený a zatvorí sa {date}.",
    description:
      "Validation error for a duplicate account scheduled to close. {account} is the account name and {date} is its future close date.",
  },
  "page.accounts.accountNameRequired": {
    message: "Názov účtu je povinný",
    description: "Validation error when account name field is empty",
  },
  "page.accounts.accountNameInvalid": {
    message:
      "Použite komponenty účtu oddelené dvojbodkou bez medzier a prázdnych častí",
    description:
      "Validation error when the account name is not a complete Beancount account token",
  },
  "page.accounts.accountNameWhitespace": {
    message: "Názvy účtov nemôžu obsahovať medzery.",
    description: "Validation error when the account name contains whitespace",
  },
  "page.accounts.accountNameEmptyComponent": {
    message:
      "Odstráňte prázdnu časť: bez „::“ a bez „:“ na začiatku alebo konci.",
    description:
      "Validation error when the account name has an empty colon-separated part",
  },
  "page.accounts.accountNameComponentStart": {
    message:
      "Každá časť musí začínať veľkým písmenom alebo číslicou 0 – 9 — „{component}“ tak nezačína (napríklad Assets:Bank).",
    description:
      "Validation error when a part does not start with an uppercase letter or digit; {component} is that part",
  },
  "page.accounts.accountNameFirstComponentStart": {
    message:
      "Časť hneď za {root} musí začínať veľkým písmenom alebo číslicou 0 – 9 — „{component}“ tak nezačína. Časť pod ňou môže začínať aj písmenom ako 食, napríklad Expenses:Food:食物.",
    description:
      "Validation error when the part right after the root starts with a caseless or titlecase letter, which stock Beancount refuses there; {root} is the root and {component} that part",
  },
  "page.accounts.accountNameRoot": {
    message:
      "„{component}“ nemôže začínať názov účtu: použite veľké písmeno, za ktorým nasledujú písmená, číslice alebo spojovníky, napríklad Assets.",
    description:
      "Validation error when the account's root is not a capital letter followed by letters, digits or hyphens; {component} is the root",
  },
  "page.accounts.accountNameInvalidCharacter": {
    message: "„{component}“ môže obsahovať iba písmená, číslice a spojovníky.",
    description:
      "Validation error when a part contains a character other than letters, digits and hyphens; {component} is that part",
  },
  "page.accounts.accounts": {
    message: "Účty",
    description: "Page title for the accounts list page",
  },
  "page.accounts.allTypes": {
    message: "Všetky typy",
    description: "Filter option to show all event types",
  },
  "page.accounts.closed": {
    message: "Uzavretý",
    description: "Badge text showing an account is closed",
  },
  "page.accounts.closes": {
    message: "Zatvorí sa",
    description: "Badge before an account's future close date",
  },
  "page.accounts.noAccountsFound": {
    message: "Nenašli sa žiadne účty",
    description: "Empty state title when no accounts exist or match filters",
  },
  "page.accounts.searchAccounts": {
    message: "Hľadať účty...",
    description: "Placeholder text for accounts search input",
  },
  "page.accounts.type": {
    message: "Typ",
    description: "Table column header for type",
  },
  "page.commodities.commodities": {
    message: "Komodity",
    description: "Commodities/currencies view in ledger",
  },
  "page.documents.documents": {
    message: "Dokumenty",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "Názov súboru",
    description: "Table column header for filename",
  },
  "page.errors.errors": {
    message: "Chyby",
    description: "Errors in ledger file parsing",
  },
  "page.errors.line": {
    message: "Riadok",
    description: "Table column header for line number",
  },
  "page.events.events": {
    message: "Udalosti",
    description: "Events in the ledger",
  },
  "page.holdings.holdings": {
    message: "Portfólio",
    description: "Holdings/investments view in ledger",
  },
  "page.statistics.statistics": {
    message: "Štatistiky",
    description: "Page title for statistics",
  },
  "page.settings.makePublicTitle": {
    message: "Zverejniť túto knihu?",
    description:
      "Title of the confirmation before a private ledger becomes public",
  },
  "page.settings.makePublicDescription": {
    message:
      "Ktokoľvek s odkazom aj vyhľadávače budú môcť vidieť transakcie, zostatky, súbory a celú históriu zmien tejto knihy vrátane každej predchádzajúcej verzie každého súboru a mena a e-mailovej adresy autora každej zmeny.",
    description: "What becomes visible when a private ledger is made public",
  },
  "page.settings.makePublic": {
    message: "Zverejniť",
    description: "Button that confirms making a private ledger public",
  },

  "common.earlierSaveTitle": {
    message:
      "Tento záznam už môže byť vo vašej knihe z predchádzajúceho uloženia",
    description:
      "Title of the question in New Entry when the entry was not saved, because an earlier save of it, perhaps with other content, got no answer and may be in the ledger",
  },
  "common.earlierSaveDescription": {
    message:
      "Tentoraz sa nič neuložilo. Ak denník záznam zobrazuje, opravte ho tam. Ak nie, uložte ho znova o minútu alebo ho uložte ako ďalší záznam.",
    description:
      "Follows common.earlierSaveTitle. The link common.earlierSaveJournal and the button common.saveAsAnother follow; the form's own button saves again",
  },
  "common.earlierSaveJournal": {
    message: "Zobraziť denník",
    description:
      "Link in the question of common.earlierSaveTitle that opens the Journal on the day of that earlier save, in a new tab",
  },
  "common.saveAsAnother": {
    message: "Uložiť ako ďalší záznam",
    description:
      "Button that saves the entry as one of its own, next to the earlier one",
  },
};

export default skCommon;
