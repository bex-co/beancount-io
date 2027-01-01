export interface TranslationEntry {
  message: string;
  description: string;
}

const skSeo: Record<string, TranslationEntry> = {
  "seo.authCallback.description": {
    message: "Dokončovanie vášho prihlásenia do Beancount.",
    description: "Auth callback page meta description",
  },
  "seo.authCallback.title": {
    message: "Prihlasovanie",
    description: "Auth callback page title",
  },
  "seo.deviceAuth.description": {
    message: "Autorizujte prístup CLI k vášmu účtu Beancount.",
    description: "Device auth page meta description",
  },
  "seo.deviceAuth.title": {
    message: "Autorizovať prístup CLI",
    description: "Device auth page title",
  },
  "seo.dashboard.description": {
    message:
      "Váš dashboard Beancount. Pristupujte k svojím knihám a spravujte svoje finančné údaje.",
    description: "Dashboard page meta description",
  },
  "seo.dashboard.title": {
    message: "Dashboard",
    description: "Dashboard page title",
  },
  "seo.error.description": {
    message:
      "Pri načítaní tejto stránky sa vyskytla chyba. Skúste to prosím znova alebo sa vráťte na domovskú stránku.",
    description: "Error page meta description",
  },
  "seo.error.title": {
    message: "Chyba",
    description: "Error page title",
  },
  "seo.forgotPassword.description": {
    message:
      "Bezpečne obnovte svoje heslo Beancount.io. Pošleme vám jednorazový odkaz — potom späť ku knihám.",
    description: "Forgot password page meta description",
  },
  "seo.forgotPassword.title": {
    message: "Obnoviť heslo Beancount — Bezpečný prístup a obnova",
    description: "Forgot password page title",
  },
  "seo.home.description": {
    message:
      "Profesionálne účtovníctvo v čistom texte s Beancount. Sledujte financie, spravujte knihy a generujte správy s výkonným, presným, auditovateľným účtovníctvom.",
    description: "Home page meta description",
  },
  "seo.home.title": {
    message: "Beancount Dashboard - Účtovníctvo v čistom texte",
    description: "Home page title",
  },
  "seo.ledgerAccount.description": {
    message:
      "Detaily účtu a história transakcií pre {accountName} v {ledgerName}.",
    description: "Account detail page meta description",
  },
  "seo.ledgerAccount.title": {
    message: "{accountName} - {ledgerName}",
    description: "Account detail page title with account and ledger name",
  },
  "seo.ledgerAccounts.description": {
    message:
      "Všetky účty v {ledgerName}. Prezrite si účtovnú osnovu a otvorte denník ľubovoľného účtu.",
    description: "Accounts list page meta description",
  },
  "seo.ledgerAccounts.title": {
    message: "Účty - {ledgerName}",
    description: "Accounts list page title with ledger name",
  },
  "seo.ledgerBudget.description": {
    message:
      "Rozpočtové ciele a výdavky pre {ledgerName}. Porovnajte rozpočty so skutočnosťou podľa účtu a obdobia.",
    description: "Budget page meta description",
  },
  "seo.ledgerBudget.title": {
    message: "Rozpočet - {ledgerName}",
    description: "Budget page title with ledger name",
  },
  "seo.ledgerAsk.description": {
    message:
      "Pýtajte sa otázky o finančných údajoch {ledgerName} pomocou AI. Analyzujte transakcie, preskúmajte zostatky účtov, pochopte trendy a získajte okamžité účtovné poznatky.",
    description: "Ask AI page meta description for SEO",
  },
  "seo.ledgerAsk.title": {
    message: "Opýtať sa na {ledgerName} - AI finančný asistent",
    description: "Ask AI page title with ledger name for SEO",
  },
  "seo.ledgerBalanceSheet.description": {
    message:
      "Správa o súvahe pre {ledgerName}. Zobrazujte aktíva, záväzky a vlastné imanie na prvý pohľad.",
    description: "Balance sheet page meta description",
  },
  "seo.ledgerBalanceSheet.title": {
    message: "Súvaha - {ledgerName}",
    description: "Balance sheet page title with ledger name",
  },
  "seo.ledgerCashFlow.description": {
    message:
      "Výkaz peňažných tokov pre {ledgerName}. Sledujte prevádzkové, investičné a finančné peňažné pohyby v čase.",
    description: "Cash flow page meta description",
  },
  "seo.ledgerCashFlow.title": {
    message: "Výkaz peňažných tokov - {ledgerName}",
    description: "Cash flow page title with ledger name",
  },
  "seo.ledgerCommodities.description": {
    message:
      "Zoznam komodít a ceny pre {ledgerName}. Sledujte meny, akcie a ďalšie aktíva.",
    description: "Commodities page meta description",
  },
  "seo.ledgerCommodities.title": {
    message: "Komodity - {ledgerName}",
    description: "Commodities page title with ledger name",
  },
  "seo.ledgerCommits.description": {
    message:
      "Zobrazujte históriu zmien a správu verzií pre {ledgerName}. Sledujte úpravy súborov svojej knihy v priebehu času.",
    description: "Commits page meta description with ledger name",
  },
  "seo.ledgerCommits.title": {
    message: "Commity - {ledgerName}",
    description: "Commits page title with ledger name",
  },
  "seo.ledgerCommit.description": {
    message:
      "Zmeny v commite {shortSha} pre {ledgerName}. Skontrolujte upravené súbory a rozdiely.",
    description: "Commit detail page meta description",
  },
  "seo.ledgerCommit.title": {
    message: "Commit {shortSha} - {ledgerName}",
    description: "Commit detail page title with short hash and ledger name",
  },

  "seo.ledgerEntry.description": {
    message:
      "Otvorte zdieľaný záznam v {ledgerName}. Zobrazí autorizovaný zdrojový kontext.",
    description:
      "Entry page meta description — generic; never include entry source",
  },
  "seo.ledgerEntry.title": {
    message: "Záznam - {ledgerName}",
    description: "Entry page title with ledger name only",
  },

  "seo.ledgerDocuments.description": {
    message:
      "Prílohy dokumentov a potvrdenia pre {ledgerName}. Organizujte podporné súbory pre vaše transakcie.",
    description: "Documents page meta description",
  },
  "seo.ledgerDocuments.title": {
    message: "Dokumenty - {ledgerName}",
    description: "Documents page title with ledger name",
  },
  "seo.ledgerErrors.description": {
    message:
      "Validačné chyby a upozornenia pre {ledgerName}. Skontrolujte a opravte problémy vo svojej knihe.",
    description: "Errors page meta description",
  },
  "seo.ledgerErrors.title": {
    message: "Chyby - {ledgerName}",
    description: "Errors page title with ledger name",
  },
  "seo.ledgerEvents.description": {
    message:
      "Časová os udalostí pre {ledgerName}. Sledujte dôležité finančné udalosti a míľniky.",
    description: "Events page meta description",
  },
  "seo.ledgerEvents.title": {
    message: "Udalosti - {ledgerName}",
    description: "Events page title with ledger name",
  },
  "seo.ledgerFiles.description": {
    message: "Prehliadajte účtovné súbory Beancount pre {ledgerName}.",
    description: "Ledger file browser meta description",
  },
  "seo.ledgerFiles.title": {
    message: "Súbory - {ledgerName}",
    description: "File editor page title with ledger name",
  },
  "seo.ledgerFilesCreate.description": {
    message:
      "Vytvorte nový súbor v {ledgerName}. Pridajte účty, transakcie alebo iné zápisy Beancount.",
    description: "Create file page meta description",
  },
  "seo.ledgerFilesCreate.title": {
    message: "Vytvoriť súbor - {ledgerName}",
    description: "Create file page title with ledger name",
  },
  "seo.ledgerFilesUpload.description": {
    message:
      "Nahrajte súbory do {ledgerName}. Importujte existujúce súbory alebo dokumenty Beancount.",
    description: "Upload files page meta description",
  },
  "seo.ledgerFilesUpload.title": {
    message: "Nahrať súbory - {ledgerName}",
    description: "Upload files page title with ledger name",
  },
  "seo.ledgerGallery.description": {
    message:
      "Prehliadajte verejné príklady a šablóny kníh Beancount. Nájdite inšpiráciu pre vlastné nastavenie sledovania financií.",
    description: "Ledger gallery page meta description",
  },
  "seo.ledgerGallery.title": {
    message: "Galéria kníh",
    description: "Ledger gallery page title",
  },
  "seo.ledgerHoldings.description": {
    message:
      "Portfólio pre {ledgerName}. Zobrazte aktuálne držby a ich ocenenie.",
    description: "Holdings page meta description",
  },
  "seo.ledgerHoldings.title": {
    message: "Portfólio - {ledgerName}",
    description: "Holdings page title with ledger name",
  },
  "seo.ledgerImport.description": {
    message:
      "Importujte transakcie do {ledgerName} z CSV, PDF, OFX alebo obrázkov. AI analýza pre bankové výpisy a účtenky.",
    description: "Import page meta description",
  },
  "seo.ledgerImport.title": {
    message: "Inteligentný import - {ledgerName}",
    description: "Import page title with ledger name",
  },
  "seo.ledgerIncomeStatement.description": {
    message:
      "Správa výkazu ziskov a strát pre {ledgerName}. Sledujte príjmy, výdavky a čistý zisk v čase.",
    description: "Income statement page meta description",
  },
  "seo.ledgerIncomeStatement.title": {
    message: "Výkaz ziskov a strát - {ledgerName}",
    description: "Income statement page title with ledger name",
  },
  "seo.ledgerJournal.description": {
    message:
      "Denník transakcií pre {ledgerName}. Zobrazujte, vyhľadávajte a filtrujte všetky svoje účtovné zápisy.",
    description: "Journal page meta description",
  },
  "seo.ledgerJournal.title": {
    message: "Denník - {ledgerName}",
    description: "Journal page title with ledger name",
  },
  "seo.ledgerOverview.description": {
    message:
      "Finančný prehľad a správy pre {ledgerName}. Zobrazujte čisté imanie, príjem, výdavky a zostatky účtov.",
    description: "Ledger overview page meta description",
  },
  "seo.ledgerOverview.title": {
    message: "Prehľad - {ledgerName}",
    description: "Ledger overview page title with ledger name",
  },
  "seo.ledgerPullRequest.description": {
    message:
      "Skontrolujte zmeny v pull requeste pre {ledgerName}. Schváľte alebo zamietnite navrhované úpravy svojej účtovnej knihy.",
    description: "Pull request page meta description",
  },
  "seo.ledgerPullRequest.title": {
    message: "Pull request č. {prNumber} - {ledgerName}",
    description: "Pull request page title with PR number and ledger name",
  },
  "seo.plaidSettings.description": {
    message:
      "Pripojte bankové účty k {ledgerName} pomocou Plaid. Automaticky importujte transakcie a synchronizujte finančné údaje.",
    description: "Plaid settings page meta description",
  },
  "seo.plaidSettings.title": {
    message: "Pripojené účty - {ledgerName}",
    description: "Plaid settings page title with ledger name",
  },
  "seo.plaidConnections.description": {
    message:
      "Spravujte pripojené bankové účty pre {ledgerName} — prepojte nové banky, aktualizujte priradenie účtov, synchronizujte alebo odpojte.",
    description: "Plaid connections management page meta description",
  },
  "seo.plaidConnections.title": {
    message: "Správa bankových pripojení - {ledgerName}",
    description: "Plaid connections management page title with ledger name",
  },
  "seo.ledgerReceipt.description": {
    message:
      "Nahrajte obrázok alebo PDF bločku a zaznamenajte transakciu do svojej knihy — {ledgerName}",
    description: "Upload Receipt page meta description",
  },
  "seo.ledgerReceipt.title": {
    message: "Nahrať bloček - {ledgerName}",
    description: "Upload Receipt page title with ledger name",
  },
  "seo.ledgerQuery.description": {
    message:
      "Dotazujte sa {ledgerName} so syntaxou BQL. Spúšťajte vlastné dotazy a analyzujte svoje finančné údaje.",
    description: "BQL query page meta description",
  },
  "seo.ledgerQuery.title": {
    message: "Dotaz BQL - {ledgerName}",
    description: "BQL query page title with ledger name",
  },
  "seo.ledgerSettings.description": {
    message:
      "Konfigurovať nastavenia knihy pre {ledgerName}. Spravujte preferencie knihy, prístup a možnosti.",
    description: "Ledger settings page meta description",
  },
  "seo.ledgerSettings.title": {
    message: "Nastavenia knihy - {ledgerName}",
    description: "Ledger settings page title with ledger name",
  },
  "seo.ledgerStatistics.description": {
    message:
      "Štatistická analýza pre {ledgerName}. Zobrazujte metriky, trendy a poznatky z vašich finančných údajov.",
    description: "Statistics page meta description",
  },
  "seo.ledgerStatistics.title": {
    message: "Štatistiky - {ledgerName}",
    description: "Statistics page title with ledger name",
  },
  "seo.ledgerTrialBalance.description": {
    message:
      "Správa skúšobnej bilancie pre {ledgerName}. Overte rovnosť debetov a kreditov vo vašich účtoch.",
    description: "Trial balance page meta description",
  },
  "seo.ledgerTrialBalance.title": {
    message: "Skúšobná bilancia - {ledgerName}",
    description: "Trial balance page title with ledger name",
  },
  "seo.login.description": {
    message:
      "Prihláste sa do Beancount.io — open-source účtovníctvo v čistom texte s Git. Spravujte knihy, importujte banky a udržiavajte svoje knihy overiteľné.",
    description: "Login page meta description",
  },
  "seo.login.title": {
    message: "Prihlásiť sa do Beancount — Bezplatné účtovníctvo v čistom texte",
    description: "Login page title",
  },
  "seo.logout.description": {
    message: "Odhlasovanie z vášho účtu Beancount.",
    description: "Logout page meta description",
  },
  "seo.logout.title": {
    message: "Odhlásiť sa",
    description: "Logout page title",
  },
  "seo.notFound.description": {
    message:
      "Stránka, ktorú hľadáte, neexistuje. Mohla byť presunutá alebo odstránená.",
    description: "404 page meta description",
  },
  "seo.notFound.title": {
    message: "Stránka sa nenašla",
    description: "404 page title",
  },
  "seo.resetPassword.description": {
    message: "Vytvorte nové heslo pre svoj účet Beancount.",
    description: "Reset password page meta description",
  },
  "seo.resetPassword.title": {
    message: "Obnoviť heslo",
    description: "Reset password page title",
  },
  "seo.settingsGeneral.description": {
    message:
      "Aktualizujte informácie profilu, jazykové preferencie a všeobecné nastavenia účtu.",
    description: "General settings page meta description",
  },
  "seo.settingsGeneral.title": {
    message: "Všeobecné nastavenia",
    description: "General settings page title",
  },
  "seo.settingsSshKeys.description": {
    message:
      "Spravujte SSH kľúče pre bezpečný prístup k svojim knihám Beancount cez Git.",
    description: "SSH keys settings page meta description",
  },
  "seo.settingsSshKeys.title": {
    message: "SSH kľúče",
    description: "SSH keys settings page title",
  },
  "seo.settingsDangerZone.title": {
    message: "Nebezpečná zóna",
    description: "Danger zone settings page title",
  },
  "seo.settingsDangerZone.description": {
    message:
      "Spravujte deštruktívne akcie účtu ako trvalé odstránenie vášho účtu a všetkých údajov.",
    description: "Danger zone settings page meta description",
  },
  "seo.signUp.description": {
    message:
      "Vytvorte si bezplatný účet Beancount.io. Sledujte svoje financie s knihami v čistom texte, reportmi Fava, importom bánk a správou verzií — bez viazanosti.",
    description: "Sign up page meta description",
  },
  "seo.signUp.title": {
    message: "Vytvoriť bezplatný účet Beancount — Účtovníctvo s Git",
    description: "Sign up page title",
  },
  "seo.signUpOtp.description": {
    message:
      "Overte svoju emailovú adresu na dokončenie registrácie účtu Beancount.",
    description: "OTP verification page meta description",
  },
  "seo.signUpOtp.title": {
    message: "Overiť e-mail",
    description: "OTP verification page title",
  },
  "seo.welcome.description": {
    message:
      "Vitajte v Beancount! Začnite s účtovníctvom v obyčajnom texte a správou financií.",
    description: "Welcome page meta description",
  },
  "seo.welcome.title": {
    message: "Vitajte",
    description: "Welcome page title",
  },
  "seo.userProfile.title": {
    message: "{username} - Profil používateľa",
    description: "SEO title for user profile page",
  },
  "seo.userProfile.description": {
    message:
      "Pozrite si profil, knihy a aktivitu používateľa {username} na beancount.io.",
    description: "SEO description for user profile page",
  },
};

export default skSeo;
