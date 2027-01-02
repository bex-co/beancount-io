import { en } from "./en";
import type { Translations } from "../common/translation-types";

export const sk: Translations = {
  ...en,
  guestTryExample: "Vyskúšať príklad",
  guestChooseExample: "Vybrať príklad",
  guestReadOnly: "Príklad iba na čítanie",
  guestSignInHint: "Otvorí prihlásenie",
  guestReadOnlyEditor:
    "Ukážka len na čítanie. Prihláste sa a upravujte vlastnú knihu.",
  guestExit: "Opustiť príklady",
  guestIntroduction:
    "Preskúmajte skutočné prehľady bez účtu. Tieto knihy sú iba na čítanie.",
  guestExample0: "Každodenné financie",
  guestExample1: "Firemné financie",
  guestExample2: "Krypto portfólio",
  guestExampleDescription0: "Príjmy, výdavky, úspory a investície.",
  guestExampleDescription1: "Verejné finančné výkazy NVIDIA.",
  guestExampleDescription2: "Digitálne aktíva, ceny a trhové hodnoty.",
  guestConnectionError:
    "Tento príklad sa nepodarilo načítať. Skontrolujte pripojenie a skúste to znova.",
  guestUnavailable:
    "Tento príklad už nie je verejný alebo dostupný. Vyberte iný príklad.",
  guestNoExamples:
    "Na tomto serveri nie sú dostupné žiadne verejné príklady. Skúste to znova alebo vyberte iný server na uvítacej obrazovke.",
  discoveryTitle: "Prehľad kníh",
  discoveryTab_yours: "Vaše knihy",
  discoveryTab_starred: "Obľúbené",
  discoveryTab_explore: "Preskúmať",
  discoverySearch: "Hľadať knihy",
  discoveryClear: "Vymazať vyhľadávanie",
  clearSearch: "Vymazať vyhľadávanie",
  discoveryOpen: "Otvoriť {{name}}",
  discoveryStar: "Pridať {{name}} k obľúbeným",
  discoveryUnstar: "Odstrániť {{name}} z obľúbených",
  discoveryPrivate: "Súkromná",
  discoveryPublic: "Verejná",
  discoveryCurrent: "Aktuálna",
  discoveryLoading: "Načítavajú sa knihy…",
  discoveryLoadMore: "Načítať ďalšie",
  discoveryRetry: "Skúsiť znova",
  discoveryNoMatches: "Žiadne knihy nezodpovedajú vyhľadávaniu.",
  discoveryEmpty_yours:
    "Vaše knihy sa zobrazia tu. Začnite preskúmaním verejných kníh.",
  discoveryEmpty_starred:
    "Pridajte knihu k obľúbeným, aby ste ju tu nabudúce našli.",
  discoveryEmpty_explore: "Nenašli sa žiadne verejné knihy.",
  discoveryLoadError: "Knihy sa nepodarilo načítať. Skúste to znova.",
  discoveryActionError:
    "Akciu sa nepodarilo dokončiť. Skontrolujte pripojenie a prístup ku knihe a skúste to znova.",
  ledgerReadOnly:
    "Táto kniha je iba na čítanie. Na vykonanie zmien vyberte knihu, ktorú môžete upravovať.",
  formLedgerNotSelected: "Tento formulár je pre knihu, ktorá nie je vybratá.",
  ledgerGoneTitle: "Táto kniha už nie je dostupná",
  ledgerGoneMessage:
    "Bola odstránená, premenovaná alebo už nie je zdieľaná. Pokračujte výberom inej knihy.",
  ledgerEditorNotUtf8:
    "Tento súbor nie je text v UTF-8. Úprava tu by zmenila niektoré znaky, preto sa otvára iba na čítanie. Upravte ho na počítači.",
  ledgerEditorTooLarge:
    "Tento súbor je príliš veľký na otvorenie v telefóne, preto je len na čítanie. Upravte ho na počítači.",
  ledgerEditorTooLargeToEdit:
    "Tento súbor má viac ako 1 MiB, viac, než sa dá uložiť z telefónu, preto je len na čítanie. Upravte ho na webe alebo cez CLI.",

  // bottom tab bar
  home: "Domov",
  ledger: "Kniha",
  files: "Súbory",
  journal: "Denník",
  settings: "Nastavenia",
  merchants: "Obchodníci",
  openInBrowser: "Otvoriť v prehliadači",
  shareLink: "Zdieľať odkaz",
  copyLink: "Kopírovať odkaz",
  drawerCurrentLedger: "Aktuálna účtovná kniha",
  drawerNew: "Nová",
  drawerLedgerActions: "Akcie pre {{name}}",
  drawerPrivateLinkHint:
    "Príjemcovia potrebujú prístup na otvorenie tohto odkazu.",
  drawerPublicLinkHint: "Ktokoľvek s odkazom si môže prezerať túto knihu.",
  merchantsSearchPlaceholder: {
    one: "Hľadať {{count}} obchodníka…",
    few: "Hľadať {{count}} obchodníkov…",
    many: "Hľadať {{count}} obchodníka…",
    other: "Hľadať {{count}} obchodníkov…",
  },
  merchantsTransactionCount: {
    one: "{{count}} transakcia",
    few: "{{count}} transakcie",
    many: "{{count}} transakcie",
    other: "{{count}} transakcií",
  },
  merchantsEmptyTitle: "Zatiaľ žiadni obchodníci",
  merchantsEmptyMessage:
    "Príjemcovia z vašich transakcií sa tu zobrazia ako prehľadávateľný adresár.",
  merchantsNoSearchResults: "Žiadni obchodníci nezodpovedajú vášmu hľadaniu.",
  merchantsLoadError: "Nepodarilo sa načítať obchodníkov",
  merchantsSortByCount: "Zoradiť podľa počtu transakcií",
  merchantsSortAlphabetical: "Zoradiť abecedne",
  merchantsRecurringSection: "Opakujúce sa",
  merchantsAllSection: "Všetci obchodníci",
  merchantsRecurringBadge: "Opakujúci sa",
  merchantsCadenceWeekly: "Týždenne",
  merchantsCadenceBiweekly: "Každé 2 týždne",
  merchantsCadenceSemimonthly: "Dvakrát mesačne",
  merchantsCadenceMonthly: "Mesačne",
  merchantsCadenceBimonthly: "Každé 2 mesiace",
  merchantsCadenceQuarterly: "Štvrťročne",
  merchantsCadenceSemiannual: "Každých 6 mesiacov",
  merchantsCadenceYearly: "Ročne",
  merchantsCadenceIrregular: "Nepravidelne",
  merchantsCadenceUnknown: "Málo histórie",
  merchantsCadenceInactive: "Žiadne nedávne platby",
  merchantsNextExpected: "Ďalšie {{date}}",
  merchantsDueOn: "Splatné {{date}}",
  merchantsOverdue: "Po splatnosti",
  merchantsLastPaid: "Naposledy zaplatené {{date}}",
  merchantsScheduled: "Naplánované na {{date}}",
  merchantsTypicalApprox: "približne {{amount}}",
  merchantsRecurringToggle: "Opakujúce sa",
  merchantsRecurringToggleHelper:
    "Či sa tento obchodník považuje za opakujúci sa. Manuálna voľba má prednosť pred detekciou a ostáva na tomto zariadení.",
  merchantDetailDateRange: "{{first}} – {{last}}",
  merchantDetailLoadError: "Nepodarilo sa načítať obchodníka",
  merchantDetailEmptyTitle: "Žiadne transakcie",
  merchantDetailEmptyMessage:
    "Žiadne transakcie sa presne nezhodujú s týmto obchodníkom.",
  merchantDetailLoadingMore: "Načítava sa viac…",
  // mine
  reviewApp: "Páči sa vám? Zanechajte recenziu :)",
  helpCenter: "Centrum pomoci",
  currentLanguage: "Jazyk",
  currentVersion: "Verzia",
  theme: "Téma",
  themeLight: "Svetlá",
  themeDark: "Tmavá",
  themeSystem: "Systémová",
  // layout direction — only a switch that crosses it costs a restart
  restartForLayoutTitle: "Reštartovať kvôli zmene rozloženia",
  restartForLayoutMessage:
    "{{language}} sa číta opačným smerom, preto sa Beancount musí reštartovať, aby sa správne rozložil. Ak to preskočíte, jazyk sa zmení hneď a rozloženie až pri ďalšom otvorení aplikácie.",
  restartNow: "Reštartovať teraz",
  // logout alert
  logoutAlertMsg: "Ste si istí, že sa chcete odhlásiť?",
  logoutAlertCancel: "Zrušiť",
  logoutAlertConfirm: "Odhlásiť",
  logout: "Odhlásiť",
  // Offline / stale cache
  staleDataNotice:
    "Zobrazujú sa údaje z vyrovnávacej pamäte — môžu byť neaktuálne",
  // delete account alert
  deleteAccountAlertMsg:
    "Ste si istí, že chcete vymazať svoj účet? Táto akcia sa nedá vrátiť späť a natrvalo vymaže všetky vaše údaje.",
  deleteAccountAlertCancel: "Zrušiť",
  deleteAccountAlertConfirm: "Vymazať účet",
  deleteAccount: "Vymazať účet",
  deleteAccountDescription: "Trvalo odstrániť účet a údaje",
  ledgers: "Knihy",
  deleteAccountConfirmTitle: "Potvrdiť vymazanie účtu",
  deleteAccountConfirmMessage:
    'Pre potvrdenie zadajte "sudo delete my account" nižšie:',
  deleteAccountConfirmPhrase: "sudo delete my account",
  deleteAccountConfirmMismatch: "Napíšte frázu presne tak, ako je zobrazená.",
  deleteAccountConfirmPlaceholder: "Zadajte frázu tu",
  deleteAccountSuccess: "Účet bol vymazaný",
  deleteAccountFailed: "Účet sa nepodarilo vymazať. Skúste to znova.",
  deleteAccountInProgress: "Vymazáva sa účet…",
  deleteAccountAppStoreTitle: "Predplatné v App Store sa naďalej účtuje",
  deleteAccountAppStoreMessage:
    "Vymazanie účtu ho nezruší. Apple vám bude naďalej účtovať poplatky, kým predplatné nezrušíte v nastaveniach predplatného vášho účtu Apple.",
  deleteAccountAppStoreContinue: "Pokračovať",
  // settings sections
  appSettings: "Nastavenia aplikácie",
  accountSettings: "Účet",
  plan: "Plán",
  planFree: "Bezplatný plán",
  planPremium: "Prémium",
  planGrowth: "Rast",
  planOrganization: "Organizácia",
  planEnterprise: "Podnikový",
  planMonthly: "Mesačne",
  planYearly: "Ročne",
  planRenewsOn: "Obnovuje sa {{date}}",
  planEndsOn: "Končí {{date}}",
  planChangesOn: "Zmení sa {{date}}",
  planChangesToOn: "Zmení sa na {{plan}} {{date}}",
  planPaymentFailed: "Platba za obnovenie zlyhala",
  planStartsOn: "Začne sa {{date}}",
  planDeferredStartAppStore:
    "Váš plán z App Store sa končí {{date}}. Tento plán sa vtedy začne.",
  planDeferredStartGooglePlay:
    "Váš plán z Google Play sa končí {{date}}. Tento plán sa vtedy začne.",
  planBilledByStripe: "Fakturované cez Stripe",
  planBilledByAppStore: "Fakturované cez App Store",
  planBilledByGooglePlay: "Fakturované cez Google Play",
  planManagedOnIos: "Spravuje sa v iPhone alebo iPade",
  planManagedOnAndroid: "Spravuje sa v zariadení s Androidom",
  planSheetHeading: "Vyberte si plán",
  planRowLedgers: "Knihy",
  planRowCollaborators: "Spolupracovníci na knihu",
  planRowEntries: "Záznamy v knihe",
  planRowLedgerSize: "Veľkosť knihy",
  planRowAiTokens: "Tokeny AI asistenta mesačne",
  planUnlimited: "Neobmedzene",
  planPricePerMonth: "{{price}} mesačne",
  planPricePerYear: "{{price}} ročne",
  planRenewalAppStore:
    "Plány sa automaticky obnovujú za zobrazenú cenu každý mesiac alebo každý rok, kým ich nezrušíte. Platba sa strhne z vášho účtu Apple pri potvrdení nákupu a znova do 24 hodín pred koncom každého obdobia. Ak chcete zastaviť ďalšie obnovenie, zrušte predplatné aspoň 24 hodín pred koncom obdobia v nastaveniach predplatného vášho účtu Apple.",
  planRenewalGooglePlay:
    "Plány sa automaticky obnovujú za zobrazenú cenu každý mesiac alebo každý rok, kým ich nezrušíte. Platba sa strhne z vášho účtu Google Play pri potvrdení nákupu a znova na začiatku každého obdobia. Zrušiť ich môžete kedykoľvek v predplatnom Google Play. Plán platí do konca zaplateného obdobia.",
  planTermsOfUse: "Podmienky používania",
  planPrivacyPolicy: "Zásady ochrany súkromia",
  planManageSubscription: "Spravovať predplatné",
  planRequestRefund: "Požiadať o vrátenie peňazí",
  planStoreActionFailed: "Obchod sa nepodarilo otvoriť. Skúste to znova.",
  planSubscribe: "Predplatiť",
  planChangeToThis: "Prejsť na tento plán",
  planSeePlans: "Zobraziť plány",
  planOverlapAppStore:
    "Váš súčasný plán platí do {{date}} a App Store vám platbu strhne dnes.",
  planOverlapGooglePlay:
    "Váš súčasný plán platí do {{date}} a Google Play vám platbu strhne dnes.",
  planPurchaseDone: "Váš plán je aktívny.",
  planChangeScheduled:
    "Zmena plánu je uložená. Začne platiť, keď ju obchod uplatní.",
  planChangeAtRenewal:
    "Zmena plánu je uložená. Začne platiť pri ďalšom obnovení.",
  planPurchaseWaiting:
    "Tento nákup čaká na schválenie alebo platbu. Váš plán sa začne, keď ho obchod dokončí.",
  planPurchaseOwnedElsewhere:
    "Tento nákup patrí inému účtu Beancount, {{email}}. Ak ho chcete používať, prihláste sa týmto účtom, alebo napíšte na support@beancount.io.",
  planPurchaseOwnedElsewhereUnnamed:
    "Tento nákup patrí inému účtu Beancount. Ak ho chcete používať, prihláste sa týmto účtom, alebo napíšte na support@beancount.io.",
  planPurchaseInvalid:
    "Nákup v obchode sa nepodarilo potvrdiť. Ak vám bola účtovaná platba, napíšte na support@beancount.io.",
  planPurchaseNotConfirmed:
    "Váš nákup sa zatiaľ nepodarilo potvrdiť. Aplikácia to skúsi znova pri ďalšom otvorení.",
  planPurchaseFailed: "Nákup sa neuskutočnil. Skúste to znova.",
  planRestorePurchases: "Obnoviť nákupy",
  planRestoreNothing: "Nie je čo obnoviť: nenašlo sa žiadne predplatné.",
  planRestoreFailed: "Vaše nákupy sa nepodarilo obnoviť. Skúste to znova.",
  planBillingGraceAppStore:
    "App Store nedokázal obnoviť váš plán. Zostáva aktívny, kým sa platba skúša znova. Aktualizujte spôsob platby, aby ste si ho ponechali.",
  planBillingGraceGooglePlay:
    "Google Play nedokázal obnoviť váš plán. Zostáva aktívny, kým sa platba skúša znova. Aktualizujte spôsob platby, aby ste si ho ponechali.",
  planBillingHoldAppStore:
    "App Store nedokázal prijať vašu platbu, preto je váš plán pozastavený. Aktualizujte spôsob platby, aby ste ho obnovili.",
  planBillingHoldGooglePlay:
    "Google Play nedokázal prijať vašu platbu, preto je váš plán pozdržaný. Aktualizujte spôsob platby, aby ste ho obnovili.",
  planPaysTwiceAppStore:
    "Platíte dvakrát: cez Stripe a App Store. Plán z App Store môžete zrušiť tu.",
  planPaysTwiceAppStoreOnAndroid:
    "Platíte dvakrát: cez Stripe a App Store. Plán z App Store sa spravuje v iPhone alebo iPade.",
  planPaysTwiceGooglePlay:
    "Platíte dvakrát: cez Stripe a Google Play. Plán z Google Play môžete zrušiť tu.",
  planPaysTwiceGooglePlayOnIos:
    "Platíte dvakrát: cez Stripe a Google Play. Plán z Google Play sa spravuje v zariadení s Androidom.",
  planPaysTwiceStoresOnIos:
    "Platíte dvakrát: cez App Store a Google Play. Plán z App Store môžete zrušiť tu. Plán z Google Play sa spravuje v zariadení s Androidom.",
  planPaysTwiceStoresOnAndroid:
    "Platíte dvakrát: cez App Store a Google Play. Plán z Google Play môžete zrušiť tu. Plán z App Store sa spravuje v iPhone alebo iPade.",
  planChangeOtherGoogleAccount:
    "Tento plán bol kúpený cez iný účet Google. Zmeňte ho z toho účtu v Google Play.",
  supportSettings: "Podpora",
  signIn: "Prihlásiť",
  sessionEndedNotice: "Vaša relácia skončila. Prihláste sa znova a pokračujte.",
  signUp: "Registrovať",
  serverSettings: "Nastavenia servera",
  serverSettingsDescription:
    "Pripojte sa ku kompatibilnému serveru Beancount.io. Používajte iba server, ktorému dôverujete; dostane vaše prihlasovacie údaje.",
  serverUrl: "Adresa servera",
  serverUrlHelper:
    "Zadajte základnú adresu, napríklad https://ledger.example.com/. Mimo lokálneho vývoja sa vyžaduje HTTPS.",
  serverUrlEmpty: "Zadajte adresu servera.",
  serverUrlInvalid: "Zadajte úplnú adresu HTTP alebo HTTPS.",
  serverUrlCredentials:
    "Adresy servera nemôžu obsahovať používateľské meno ani heslo.",
  serverUrlQuery: "Adresy servera nemôžu obsahovať dopyt ani fragment.",
  serverUrlInsecure:
    "Použite HTTPS. HTTP je v vývojových zostaveniach dostupné iba pre localhost.",
  testConnection: "Otestovať pripojenie",
  serverConnectionSuccess: "Pripojené ku kompatibilnému serveru Beancount.io.",
  serverConnectionTimeout: "Server neodpovedal včas.",
  serverConnectionUnreachable: "Tento server sa nepodarilo kontaktovať.",
  serverConnectionIncompatible:
    "Tento server neposkytuje požadované API Beancount.io.",
  serverConnectionOlder:
    "Tento server je starší ako aplikácia. Môžete sa pripojiť, ale niektoré funkcie nemusia fungovať.",
  serverConnectionNotConfigured:
    "Tento server ešte nie je nastavený na prihlasovanie.",
  serverConnectionMismatch:
    "Táto adresa nezodpovedá adrese, ktorú server hlási. Otvorte nastavenia servera a otestujte pripojenie.",
  serverConnectionCanonical: "Tento server sa identifikuje ako {{url}}.",
  serverUseCanonical: "Použiť túto adresu",
  serverConnectionAdvisory:
    "Túto adresu môžete aj tak uložiť a prihlásiť sa, keď bude server dostupný.",
  restoreDefaultServer: "Obnoviť predvolený server Beancount.io",
  backToSignIn: "Späť na prihlásenie",
  signInFailed: "Prihlásenie sa nepodarilo dokončiť. Skúste to znova.",
  signUpFailed: "Registráciu sa nepodarilo dokončiť. Skúste to znova.",
  addTransaction: "Pridať transakciu",
  assets: "Aktíva",
  expenses: "Výdavky",
  income: "Príjmy",
  quickAdd: "Rýchle pridanie",
  enterNewTransaction: "Zadať novú transakciu",
  multiPostingsTitle: "Nová transakcia",
  addPosting: "Pridať zápis",
  remainderLabel: "Zostatok",
  autoLabel: "auto",
  postingAccount: "Vybrať účet",
  multiPostingsInvalidBalance: "Súčet zápisov musí byť nula",
  multiPostingsMissingAccount: "Každý zápis potrebuje účet",
  multiPostingsZeroAmount: "Každý zápis potrebuje nenulovú sumu",
  multiPostingsAmountFormat:
    "Použite číslice a jednu desatinnú bodku, napríklad 1234.56",
  amountAmbiguous: "Akú sumu myslíte zápisom „{{text}}“?",
  amountRecordedAs: "Zaznamená sa ako {{value}}",
  accountPicker: "Výber účtu",
  accountPickerSearchPlaceholder: "Hľadať účty",
  accountPickerRecent: "Nedávne",
  accountPickerAllTab: "Všetky",
  accountPickerNoResults: "Žiadne zodpovedajúce účty",
  accountPickerCreate: "Vytvoriť „%{name}“",
  accountPickerClosedOn: "{{name}} bol zatvorený {{date}}",
  accountPickerOpensOn:
    "{{name}} sa otvára {{date}}. Zmeňte dátum, aby ste ho mohli použiť.",
  accountPickerOpenLater:
    "Vaše účty sa otvárajú {{date}}. Zmeňte dátum, aby ste ich mohli použiť.",
  accountPickerNoAccounts: "Táto kniha zatiaľ nemá žiadne účty.",
  accountPickerNoBudgetAccounts:
    "Táto kniha zatiaľ nemá žiadne účty príjmov ani výdavkov.",
  accountPickerNoBudgetAccountOpen:
    "Dňa {{date}} nie je otvorený žiadny účet príjmov ani výdavkov.",
  accountPickerBudgetOpensLater:
    "Váš ďalší účet príjmov alebo výdavkov sa otvára {{date}}. Zmeňte dátum, aby ste ho mohli použiť.",
  cancel: "Zrušiť",
  confirm: "Potvrdiť",
  saving: "Ukladanie…",
  deleting: "Odstraňuje sa…",
  saveSuccess: "Transakcia uložená!",
  saveFailed: "Ukladanie zlyhalo",
  profilePartialSave:
    "Používateľské meno bolo uložené, ale vaše meno sa nepodarilo uložiť. Skúste to znova.",
  accounts: "Účty",
  // Column header for the Accounts tab's account column. The balance column
  // reuses `balance`; each root row states its own valuation basis.
  account: "Účet",
  atCost: "{{amount}} v obstarávacej cene",
  postingCost: "obstarávacia cena {{amount}}",
  postingPrice: "cena {{amount}}",
  notInTotal: "Nie je v súčte: {{amounts}}",
  spendingLastMonthNotInTotal:
    "Minulý mesiac, nezahrnuté do súčtu: {{amounts}}",
  atMarket: "{{amount}} v trhovej hodnote",
  atMarketValue: "V trhovej hodnote",
  pricesNotUpdatedSince: {
    one: "{{count}} cena neaktualizovaná od {{date}}",
    few: "{{count}} ceny neaktualizované od {{date}}",
    many: "{{count}} ceny neaktualizovanej od {{date}}",
    other: "{{count}} cien neaktualizovaných od {{date}}",
  },
  atCostNoPriceCount: {
    one: "{{count}} v obstarávacej cene (bez ceny)",
    few: "{{count}} v obstarávacej cene (bez ceny)",
    many: "{{count}} v obstarávacej cene (bez ceny)",
    other: "{{count}} v obstarávacej cene (bez ceny)",
  },
  notInTotalCount: {
    one: "{{count}} mimo súčtu",
    few: "{{count}} mimo súčtu",
    many: "{{count}} mimo súčtu",
    other: "{{count}} mimo súčtu",
  },
  valuationDetailsTitle: "Aktíva a ceny",
  valuationDetailsHint: "Zobrazí aktíva za týmto súčtom",
  valuationNoPrice: "Bez ceny",
  valuationNotUpdated: "Neaktualizované",
  valuationAtCostTag: "V obstarávacej cene",
  valuationNotInTotalTag: "Mimo súčtu",
  valuationPriceDate: "Cena z {{date}}",
  valuationLivePrice: "Živá cena",
  updatePricesOnWeb: "Aktualizovať ceny na webe",
  costBasisLine: "Obstarávacia cena {{cost}} · Nerealizovaný výsledok {{gain}}",
  liabilities: "Záväzky",
  equity: "Vlastné imanie",
  noDataCharts: "Rýchlo pridajte pre zobrazenie grafov",
  notEnoughChartData: "Zatiaľ nie je dosť údajov na graf",
  chartSummary:
    "Počiatočný zostatok {{startValue}}. Od {{start}} do {{end}}, konečný zostatok {{endValue}}. Minimum {{low}}, maximum {{high}}.",
  chartPointValue: "{{period}}, {{value}}, {{change}} od začiatku",
  chartAdjustHint: "Potiahnutím nahor alebo nadol prechádzate mesiace",
  chartAdjustHintAndroid: "Otvorením ponuky akcií prechádzate mesiace",
  done: "Hotovo",
  payee: "Príjemca",
  narration: "Popis",
  suggestions: "Návrhy",
  from: "Od",
  to: "Pre",
  date: "Dátum",
  save: "Uložiť",
  pleaseInput: "Prosím zadajte…",
  inviteFriends: "Pozvať priateľov",
  inviteSummary:
    "Zdieľajte tento profesionálny nástroj na finančné riadenie a pomôžte ostatným vybudovať ich finančnú budúcnosť.",
  referral: "Odporúčanie",
  copy: "Kopírovať",
  copied: "Skopírované",
  share: "Zdieľať",
  rewardSummary: "Pozvať priateľov",
  rewardDetail:
    "Zdieľajte tento profesionálny nástroj na finančné riadenie a pomôžte ostatným vybudovať ich finančnú budúcnosť.",
  recommend:
    "Rád by som zdieľal tento profesionálny nástroj na finančné riadenie, ktorý mi pomohol efektívne organizovať moje financie.",
  shareError: "Zdieľanie zlyhalo",
  loading: "načítavanie…",
  "01": "JAN",
  "02": "FEB",
  "03": "MAR",
  "04": "APR",
  "05": "MÁJ",
  "06": "JÚN",
  "07": "JÚL",
  "08": "AUG",
  "09": "SEP",
  "10": "OKT",
  "11": "NOV",
  "12": "DEC",
  // transactions screen
  transactionsWelcomeTitle: "Vitajte vo svojich transakciách! 🧾",
  transactionsWelcomeMessage: "Zatiaľ ste nezaznamenali žiadnu transakciu.",
  transactionsWelcomeInstructions: "Ako začať:",
  transactionsWelcomeInstruction2:
    "Nahrajte súbory beancount cez webové rozhranie",
  transactionsWelcomeInstruction3: "Importujte existujúce účtovné údaje",
  transactionsWelcomeInstructionFinal:
    "Len čo pridáte transakcie, objavia sa tu.",
  transactionsNoSearchResults:
    "Vášmu hľadaniu ani filtrom nezodpovedá žiadna transakcia.",
  transactionsLoadError: "Načítanie transakcií zlyhalo",
  transactionsAccountFilterRefused: "Filter účtu sa nedá použiť.",
  clearAccountFilter: "Zrušiť filter účtu",
  // transactions filter modal
  filters: "Filtre",
  filtersActive: "Aktívne: {{count}}",
  clearAccount: "Zrušiť výber účtu",
  filterStatus: "Stav",
  filterDateRange: "Obdobie",
  filterDateRangeInvalid:
    "Koncový dátum musí byť rovnaký alebo neskorší ako začiatočný dátum.",
  filterAccount: "Účet",
  allAccounts: "Všetky účty",
  rangeCustom: "Vlastné",
  startDate: "Od",
  endDate: "Do",
  apply: "Použiť",
  reset: "Obnoviť",
  // shared labels & the open-account flow
  transactions: "Transakcie", // TODO: needs native speaker review
  search: "Hľadať",
  unknown: "Neznámy",
  openAccount: "Otvoriť účet",
  accountType: "Typ účtu",
  currency: "Mena",
  openDate: "Dátum otvorenia",
  chooseAccountType: "Vyberte typ účtu",
  chooseCurrency: "Vyberte menu",
  openAccountNamePlaceholder: "Bank:Checking",
  openAccountNoCurrency: "Bez meny",
  openAccountOtherCurrency: "Iná…",
  openAccountOtherCurrencyTitle: "Iná mena",
  openAccountOtherCurrencyMessage:
    "Zadajte kód meny alebo aktíva, napríklad EUR alebo VTI.",
  openAccountCurrencyInvalid:
    "Použite veľké písmená, číslice a ' . _ -, začínajúce písmenom, napríklad EUR alebo VTI.",
  openAccountSaving: "Otvára sa…",
  openAccountFailed: "Účet sa nepodarilo otvoriť. Skúste to znova.",
  ledgerWouldBreak: "Toto by pridalo chybu do vašej knihy: {{detail}}",
  ledgerRefusalLine: "riadok {{line}}",
  ledgerRefusalNearEntry: "blízko tohto záznamu",
  ledgerRefusalUnbalanced: "zápisy nie sú vyrovnané, zostáva {{residual}}",
  ledgerRefusalQuoteHint: 'Úvodzovku v texte zapíšte ako \\".',
  ledgerWriteOffline: "Ste offline. Nič sa neuložilo.",
  ledgerWriteUnconfirmed:
    "Server nepotvrdil uloženie. Skontrolujte to skôr, než to skúsite znova.",
  ledgerWriteEarlierSave:
    "Neuložené. Tento záznam už môže byť vo vašej knihe z predchádzajúceho uloženia.",
  earlierSaveHint:
    "Ak predchádzajúci záznam nájdete, opravte ho tam. Ak nie, uložte znova o minútu alebo uložte tento ako ďalší záznam.",
  earlierSaveCheck: "Skontrolovať knihu",
  earlierSaveAnother: "Uložiť ako ďalší záznam",
  saveAnywayHint:
    "Ak je záznam správny tak, ako je, môžete ho napriek tomu uložiť.",
  saveAnyway: "Napriek tomu uložiť",
  ledgerDeleteOffline: "Ste offline. Nič sa neodstránilo.",
  ledgerDeleteUnconfirmed:
    "Server nepotvrdil odstránenie. Skontrolujte to skôr, než to skúsite znova.",
  ledgerWriteRateLimited:
    "Príliš veľa zmien naraz. Chvíľu počkajte a skúste to znova.",
  savedListUpdating: "Zmena je uložená. Zoznam sa ešte aktualizuje.",
  ledgerInvalidAccount: "{{value}} nie je platný názov účtu.",
  ledgerInvalidCurrency: "{{value}} nie je platná mena.",
  ledgerInvalidTag:
    "#{{value}} nemožno použiť ako značku. Použite iba písmená A–Z, číslice a - _ . /",
  ledgerInvalidLink:
    "^{{value}} nemožno použiť ako odkaz. Použite iba písmená A–Z, číslice a - _ . /",
  ledgerInvalidFlag: "{{value}} nemožno použiť ako príznak.",
  ledgerEntryOneAtATime: "Upravujte naraz iba jeden záznam.",
  ledgerEntryIndent: "Odsaďte účtovania pod riadkom s dátumom.",
  ledgerEntryDashedDate:
    "Zapíšte dátum ako {{date}}. Je to ten istý dátum v tvare, v akom ho aplikácia ukladá.",
  ledgerEntryDateIndented:
    "Dátum musí byť na začiatku riadka: odstráňte medzeru pred ním.",
  ledgerEntryNotAnEntry:
    "Možnosti, pluginy a zahrnutia nie sú záznamy. Zmeňte ich v editore súboru knihy.",
  ledgerEntryControlCharacter:
    "Táto úprava pridáva neviditeľný riadiaci znak ({{code}}). Odstráňte ho a uložte znova.",
  openAccountInvalidRoot: "Vyberte platný typ účtu.",
  openAccountNameRequired: "Zadajte aspoň jednu časť názvu účtu.",
  openAccountEmptyComponent: "Časti názvu účtu nemôžu byť prázdne.",
  openAccountNamePreview: "Vytvorí sa ako {{account}}",
  openAccountAlreadyOpen: "Účet {{account}} je v tejto knihe už otvorený.",
  openAccountClosesLater:
    "Účet {{account}} je v tejto knihe už otvorený a zatvorí sa {{date}}.",
  openAccountOpensLater:
    "{{account}} už je v tejto knihe a otvára sa {{date}}.",
  openAccountClosed:
    "{{account}} bol zatvorený {{date}} a nedá sa znova otvoriť.",
  openAccountFirstComponentStart:
    "Časť hneď za {{root}} musí začínať veľkým písmenom alebo číslicou 0 – 9 — „{{component}}“ tak nezačína. Časť pod ňou môže začínať aj písmenom ako 食, napríklad Expenses:Food:食物.",
  openAccountUppercaseComponent:
    "Každá časť názvu účtu musí začínať veľkým písmenom alebo číslicou.",
  openAccountInvalidCharacters:
    "V názvoch účtov používajte len písmená, číslice a spojovníky.",
  transaction: "Transakcia",
  transactionActions: "Akcie transakcie",
  loadingMore: "Načítava sa viac…",
  noMoreEntries: "Žiadne ďalšie záznamy",
  loadMoreFailed: "Nepodarilo sa načítať ďalšie záznamy.",
  a11yTapToExpand: "Dvojitým ťuknutím rozbalíte",
  a11yTapToCollapse: "Dvojitým ťuknutím zbalíte",
  noEntries: "Žiadne záznamy",
  accountDetailUnavailable: "Tento účet nie je vo zvolenej knihe dostupný.",
  accountDetailUnknown: "V tejto knihe nie je účet s názvom {{account}}.",
  transactionDetailUnavailable:
    "Táto transakcia nie je vo zvolenej knihe dostupná.",
  transactionDetailRemoved:
    "Táto transakcia bola zmenená alebo odstránená. Vráťte sa späť a pozrite si aktuálny zoznam.",
  entryDetailRemoved:
    "Tento záznam bol zmenený alebo odstránený. Vráťte sa späť a pozrite si aktuálny zoznam.",
  transactionErrorOpenFile: "Otvoriť v editore súborov",
  pluginCopyNotice:
    "Tento záznam vytvoril doplnok z iného záznamu, preto ho tu nemožno upraviť ani odstrániť.",
  pluginCopyOpenSource: "Otvoriť zdrojový záznam",
  paddingNotice:
    "Beancount vložil toto vyrovnanie na kontrolu zostatku, preto ho tu nemožno upraviť ani odstrániť.",
  editEntry: "Upraviť záznam",
  merchantDetailUnavailable:
    "Tento obchodník nie je vo zvolenej knihe dostupný.",
  commitDetailUnavailable: "Táto zmena nie je vo zvolenej knihe dostupná.",
  commitDetailGone: "Tento commit už nie je dostupný.",
  fileEditorUnavailable: "Tento súbor nie je dostupný vo vybranej knihe.",
  journalLoadError: "Načítanie denníka zlyhalo",
  // entry context (transactions screen)
  journalError: "Chyba",
  journalNoData: "Údaje kontextu záznamu nie sú k dispozícii",
  dateSectionHeaderTotal: "{{date}}, spolu {{total}}",
  journalEntryContext: "Kontext záznamu",
  journalBalancesBefore: "Zostatky pred záznamom",
  journalBalancesAfter: "Zostatky po zázname",
  journalSource: "Zdrojový kód",
  // directive types & entry filters
  open: "Otvorenie",
  close: "Uzavretie",
  balance: "Zostatok",
  balanceOffBy: "Rozdiel {{amount}}",
  note: "Poznámka",
  document: "Doklad",
  pad: "Vyrovnanie",
  price: "Cena",
  custom: "Vlastné",
  event: "Udalosť",
  query: "Dopyt",
  commodity: "Mena alebo aktívum",
  cleared: "Potvrdené",
  pending: "Čakajúce",
  entryUpcoming: "Nadchádzajúce",
  entryForecast: "Prognóza",
  entryNotBooked: "Nezaúčtovaná, nezapočítava sa",
  other: "Ostatné",
  budget: "Rozpočet",
  metadata: "Metaúdaje",
  accountOwnPostings: "{{name}} (vlastné)",
  accountClosedOn: "Zatvorený · {{date}}",
  postings: "Zápisy",
  details: "Podrobnosti",
  tags: "Značky",
  links: "Odkazy",
  showMarkedTransactions: "Zobraziť transakcie s {{mark}}",
  // reports tab
  reports: "Prehľady",
  netProfit: "Čistý zisk",
  cashFlow: "Peňažný tok",
  cashFlowRefunds: "Vrátené platby",
  cashFlowClawbacks: "Spätné vymáhania",
  moneyFlow: "Pohyb peňazí",
  cashFlowEmpty: "V tomto období nie je peňažný tok",
  savings: "Úspory",
  // feed
  latestUpdates: "Najnovšie zmeny",
  // unmatched route fallback
  notFoundTitle: "Stránka sa nenašla",
  notFoundBody: "Tento odkaz nikam v aplikácii nevedie.",
  notFoundGoHome: "Prejsť na domov",
  // home dashboard
  seeAll: "Zobraziť všetko",
  seeAllCard: "Zobraziť všetko: {{title}}",
  seeAllAccounts: "Zobraziť všetky účty",
  netWorth: "Čisté imanie",
  noAccounts: "Žiadne účty",
  reportsNoExpenses: "V tomto období nie sú žiadne výdavky",
  reportsNoIncome: "V tomto období nie sú žiadne príjmy",
  recentTransactions: "Nedávne transakcie",
  recentTransactionsEmpty: "Zatiaľ žiadne transakcie",
  recentTransactionsUpcoming:
    "Do dnešného dňa nič. Pripravované záznamy nájdete v Transakciách.",
  recentTransactionsEmptyRange: "V tomto období nie sú žiadne transakcie",
  spending: "Výdavky",
  spendingSubtitle: "Tento mesiac oproti minulému",
  spendingChartSummary:
    "Výdavky: minulý mesiac {{lastMonth}}, tento mesiac {{thisMonth}}.",
  spendingEmpty: "Zatiaľ žiadne výdavky",
  spendingEmptyRecent: "Žiadne výdavky tento ani minulý mesiac",
  thisMonth: "Tento mesiac",
  lastMonth: "Minulý mesiac",
  range1M: "1M",
  range3M: "3M",
  range6M: "6M",
  rangeYTD: "OD ZAČ.",
  range1Y: "1R",
  rangeLastYear: "MR",
  rangeAll: "VŠETKO",
  rangeSpoken1M: "1 mesiac",
  rangeSpoken3M: "3 mesiace",
  rangeSpoken6M: "6 mesiacov",
  rangeSpokenYTD: "Od začiatku roka",
  rangeSpoken1Y: "1 rok",
  rangeSpokenLastYear: "Minulý rok",
  rangeSpokenAll: "Celé obdobie",
  // edit / delete transaction
  editTransaction: "Upraviť transakciu",
  deleteTransaction: "Odstrániť",
  deleteTransactionTitle: "Odstrániť transakciu",
  deleteTransactionMessage:
    "Naozaj chcete odstrániť túto transakciu? Túto akciu nemožno vrátiť späť.",
  deleteSuccess: "Transakcia odstránená",
  deleteFailed: "Transakciu sa nepodarilo odstrániť",
  deleteTransactionChanged:
    "Táto transakcia bola zmenená inde. Vráťte sa späť a otvorte ju znova, aby ste ju vymazali.",
  deleteAnywayHint:
    "Ak má byť transakcia odstránená, môžete ju napriek tomu odstrániť.",
  deleteAnyway: "Napriek tomu odstrániť",
  editSuccess: "Transakcia uložená",
  editFailed: "Transakciu sa nepodarilo uložiť",
  editTransactionEmpty:
    "Prázdny záznam nemožno uložiť. Ak chcete transakciu odstrániť, použite Odstrániť v jej detaile.",
  editTransactionLoadFailed: "Transakciu sa nepodarilo načítať",
  editTransactionSource:
    "Nižšie upravte zdrojový text beancount. Neplatný beancount alebo zastaraný kontrolný súčet bude odmietnutý s chybou.",
  editConflict:
    "Transakcia bola zmenená inde. Znova ju načítajte a skúste to opäť.",
  editEntrySuccess: "Záznam uložený",
  editEntryFailed: "Záznam sa nepodarilo uložiť",
  editEntryEmpty:
    "Prázdny záznam nemožno uložiť. Ak chcete záznam odstrániť, vymažte ho v editore súboru knihy.",
  editEntryLoadFailed: "Záznam sa nepodarilo načítať",
  editEntryConflict:
    "Záznam bol zmenený inde. Znova ho načítajte a skúste to opäť.",
  // receipt capture
  scanReceipt: "Naskenovať účtenku",
  receiptTakePhoto: "Odfotiť",
  receiptChooseLibrary: "Vybrať z knižnice",
  receiptFlash: "Blesk",
  receiptFlashOff: "Vypnutý",
  receiptFlashOn: "Zapnutý",
  receiptRetake: "Znova",
  receiptTryAgain: "Skúsiť znova",
  receiptUpload: "Nahrať",
  receiptOpenSettings: "Otvoriť nastavenia",
  receiptAllowCamera: "Povoliť fotoaparát",
  receiptCancel: "Zrušiť",
  receiptUploading: "Nahráva sa fotka…",
  receiptUploadingProgress: "Nahrávam fotografiu… {{percent}} %",
  receiptParsing: "AI číta vašu účtenku…",
  receiptRevealTitle: "Toto sme prečítali",
  receiptRevealSpoken: "Doklad prečítaný: {{summary}}",
  // Deliberately a proposal: nothing is written to the ledger until the user
  // saves on the next screen.
  receiptRevealHint:
    "Zatiaľ nič nie je uložené — podrobnosti skontrolujte na ďalšej obrazovke.",
  total: "Spolu",
  receiptParseFailed: "Účtenku sa nepodarilo prečítať. Skúste to znova.",
  receiptParseFailedCharged:
    "Účtenku sa nepodarilo prečítať. Tento pokus spotreboval časť limitu AI na tento mesiac.",
  receiptNotAvailable:
    "Skenovanie pokladničných dokladov nie je na tomto serveri nastavené.",
  receiptUploadFailed: "Nahrávanie zlyhalo. Skúste to znova.",
  receiptCameraPermission:
    "Na odfotenie účtenky je potrebný prístup ku kamere. Povoľte ho v Nastaveniach.",
  receiptLibraryPermission:
    "Na výber účtenky je potrebný prístup ku knižnici fotiek. Povoľte ho v Nastaveniach.",
  receiptCameraNotReady:
    "Fotoaparát nie je pripravený. Skúste to znova alebo vyberte z fotiek.",
  receiptTooLarge:
    "Tento obrázok je príliš veľký na prečítanie (viac ako 5 MB alebo viac ako 8000 pixelov na stranu). Vyberte menší.",
  receiptCurrencyFromLedger:
    "Menu sa z účtenky nepodarilo prečítať. Sumy sú v {{currency}}, mene vašej knihy.",
  // notifications
  notificationsBell: "Upozornenia",
  notificationsTitle: "Upozornenia",
  notificationsErrorsSection: "Chyby knihy",
  notificationsChangesSection: "Nedávne zmeny",
  notificationsShowMoreErrors: "Zobraziť viac ({{count}})",
  notificationsLedgerHealthy: "Kniha je v poriadku — žiadne chyby.",
  notificationsNoChanges: "Žiadne nedávne zmeny.",
  notificationsShowOlder: "Zobraziť staršie zmeny",
  commitNoMessage: "(bez správy)",
  // commit detail
  commitDetailAuthor: "Autor",
  commitDetailStats: "Štatistika",
  commitDetailFiles: "Súbory",
  commitFileAdded: "Pridaný",
  commitFileDeleted: "Odstránený",
  commitFileRenamedFrom: "Premenovaný z {{name}}",
  commitDetailDiff: "Rozdiely",
  commitDetailShowMore: {
    one: "Zobraziť ďalší {{count}} riadok",
    few: "Zobraziť ďalšie {{count}} riadky",
    many: "Zobraziť ďalších {{count}} riadka",
    other: "Zobraziť ďalších {{count}} riadkov",
  },
  commitDetailNoDiff: "Nie sú dostupné žiadne rozdiely.",
  commitDetailAdditions: {
    one: "+{{count}} riadok",
    few: "+{{count}} riadky",
    many: "+{{count}} riadka",
    other: "+{{count}} riadkov",
  },
  commitDetailDeletions: {
    one: "-{{count}} riadok",
    few: "-{{count}} riadky",
    many: "-{{count}} riadka",
    other: "-{{count}} riadkov",
  },
  // ledger file browser
  ledgerLoadError: "Načítanie zlyhalo",
  ledgerEmpty: "Žiadne súbory",
  ledgerEmptyHint:
    "Vytvorte tu súbor knihy alebo potiahnite nadol na obnovenie.",
  ledgerRefreshHint: "Potiahnutím nadol skúsite tento priečinok načítať znova.",
  ledgerCreateFile: "Vytvoriť súbor",
  ledgerCreateFileTitle: "Nový súbor knihy",
  ledgerCreateFileMessage:
    "Zadajte jedinečný názov súboru .bean alebo .beancount. Bez prípony sa doplní .bean.",
  ledgerCreateFilePlaceholder: "investments.bean",
  ledgerCreateFileSuccess: "{{name}} vytvorený",
  ledgerCreateFileSuccessIn: "{{name}} bol vytvorený v {{ledger}}",
  ledgerCreateFileFailed: "Súbor sa nepodarilo vytvoriť",
  ledgerCreateFileInclude:
    "Pridať do main.bean, aby sa jeho záznamy započítali",
  ledgerCreateFileIncludeFailed:
    "{{name}} bol vytvorený, no nepodarilo sa ho pridať do main.bean. Jeho záznamy sa nezapočítajú, kým nebude zahrnutý.",
  ledgerFileNameExists: "Súbor s názvom {{name}} už existuje",
  ledgerFolderNameExists: "Priečinok s názvom {{name}} už existuje",
  ledgerFileNameExtension: "Použite názov s príponou .bean alebo .beancount",
  ledgerFileNamePath:
    "Použite názov bez \\, .. alebo prázdnych názvov priečinkov",
  ledgerFileNameGit: "Súbory v priečinku .git nemožno vytvoriť",
  ledgerFileNamePortable:
    'Vyhnite sa < > : " | ? *, častiam končiacim bodkou alebo medzerou a názvom ako con alebo nul',
  ledgerDeleteFile: "Odstrániť {{name}}",
  ledgerFilesFolderLabel: "{{name}}, priečinok",
  ledgerFilesFileLabel: "{{name}}, súbor",
  ledgerFileNotText: "V aplikácii sa nedá otvoriť",
  ledgerDeleteFileTitle: "Odstrániť súbor knihy",
  ledgerDeleteFileMessage:
    'Odstrániť "{{name}}"? Túto akciu nemožno vrátiť späť.',
  ledgerDeleteFileConfirm: "Odstrániť",
  ledgerDeleteFileIncludedMessage:
    "„{{name}}“ je zahrnutý v {{includers}}. Odstrániť zahrnutie a zmazať súbor? Túto akciu nemožno vrátiť späť.",
  ledgerDeleteFileRemoveInclude: "Odstrániť zahrnutie a zmazať",
  ledgerDeleteFileSuccess: "{{name}} odstránený",
  ledgerDeleteFileFailed: "Súbor sa nepodarilo odstrániť",
  ledgerDeleteFileChanged:
    "Tento súbor bol inde zmenený. Zoznam sa obnovil; skúste to znova.",
  ledgerMainFileProtected: "main.bean nemožno odstrániť",
  // ledger file editor
  ledgerEditorSave: "Uložiť",
  ledgerEditorSaving: "Ukladá sa…",
  ledgerEditorLoading: "Načítava sa…",
  ledgerEditorSaveSuccess: "Súbor uložený",
  ledgerEditorSaveFailed: "Uloženie zlyhalo",
  ledgerEditorSaveLeftErrorsTitle: "Uložené, s novou chybou v knihe",
  ledgerEditorSaveLeftErrors:
    "Súbor je uložený, ale vaša kniha má teraz chybu, ktorú predtým nemala: {{error}}",
  ledgerEditorViewErrors: "Zobraziť chyby",
  ledgerEditorLoadFailed: "Súbor sa nepodarilo načítať",
  ledgerEditorFileUnavailable: "Tento súbor už v knihe nie je.",
  ledgerEditorBackToFiles: "Späť na súbory",
  ledgerEditorUnsavedTitle: "Neuložené zmeny",
  ledgerEditorUnsavedMessage: "Zahodiť vaše zmeny?",
  ledgerEditorDiscardChanges: "Zahodiť",
  ledgerEditorConflictTitle: "Súbor sa zmenil",
  ledgerEditorConflictMessage:
    "Tento súbor bol zmenený vzdialene. Uložiť váš text cez neho, alebo ho skopírovať a načítať novú verziu?",
  ledgerEditorOverwrite: "Prepísať",
  ledgerEditorCopyReload: "Kopírovať a znova načítať",
  ledgerEditorOverwriteTitle: "Prepísať vzdialené zmeny?",
  ledgerEditorOverwriteMessage:
    "Váš text nahradí verziu uloženú inde. Jej zmeny sa stratia.",
  ledgerEditorFileGoneTitle: "Súbor bol odstránený",
  ledgerEditorFileGoneMessage:
    "Tento súbor bol inde odstránený alebo presunutý a nedá sa uložiť. Váš text je stále tu: skopírujte ho alebo ho uložte ako nový súbor na rovnakej ceste.",
  ledgerEditorRecreate: "Uložiť ako nový súbor",
  ledgerEditorSaveFailedHint: "Váš text je stále tu. Skúste to o chvíľu znova.",
  ledgerEditorAccessRemoved:
    "Túto knihu už nemôžete upravovať. Váš text tu stále je: skopírujte ho, aby ste ho zachovali.",
  ledgerEditorAccessUnread:
    "Nepodarilo sa overiť, či môžete upravovať túto knihu.",
  ledgerEditorCopyFailed:
    "Váš text sa nepodarilo skopírovať, preto sa súbor znova nenačítal.",
  ledgerEditorReload: "Načítať znova",
  ledgerEditorKeepEditing: "Pokračovať v úpravách",
  keyboardAccessoryInsert: "Vložiť {{symbol}}",
  keyboardInsertDate: "Vložiť dnešný dátum",
  keyboardInsertCleared: "Vložiť príznak potvrdené",
  keyboardInsertPending: "Vložiť príznak čakajúce",
  keyboardInsertQuotes: "Vložiť úvodzovky",
  keyboardInsertColon: "Vložiť dvojbodku",
  keyboardInsertTab: "Vložiť tabulátor",
  keyboardInsertMinus: "Vložiť mínus",
  keyboardInsertTag: "Vložiť značku",
  keyboardInsertLink: "Vložiť odkaz",
  keyboardAccessoryDismiss: "Skryť klávesnicu",
  ledgerEditorErrorLine: "riadok {{line}}",
  ledgerEditorJumpToLine: "Prejsť na riadok {{line}}",
  ledgerEditorErrorCount: {
    one: "{{count}} chyba",
    few: "{{count}} chyby",
    many: "{{count}} chyby",
    other: "{{count}} chýb",
  },
  // budget — dated spending/income targets per account, stored as
  // `custom "budget"` directives. Copy mirrors the dashboard's page.budget.*
  // namespace so the two clients speak the same language.
  budgetActual: "Skutočnosť",
  budgetVariance: "Odchýlka",
  budgetAboveTarget: "Nad cieľom",
  budgetBelowTarget: "Pod cieľom",
  budgetOnTarget: "V cieli",
  budgetInProgress: "Prebieha",
  budgetHistoryCount: {
    one: "{{count}} záznam",
    few: "{{count}} záznamy",
    many: "{{count}} záznamu",
    other: "{{count}} záznamov",
  },
  budgetNoBudgetsFound: "Žiadne rozpočty nenájdené",
  budgetNoBudgetsFoundDescription:
    "Nastavte cieľ pre účet príjmov alebo výdavkov a začnite sledovať.",
  budgetEmptyStateCta: "Pridať prvý rozpočet",
  budgetPanelEmpty: "Nastavte cieľ pre príjmy alebo výdavky",
  budgetPanelEmptyGuest: "Prihláste sa a nastavte ciele výdavkov",
  budgetPanelEmptyReader: "Táto kniha nemá žiadne rozpočty",
  budgetNoBudgetsFoundReader:
    "V tejto knihe nie sú nastavené žiadne ciele výdavkov.",
  ledgerEmptyHintReader: "Potiahnutím nadol obnovíte.",
  budgetPanelRowValue:
    "{{actual}} z {{budget}}, využité {{percent}} %, {{status}}",
  budgetPanelRowValueIncome:
    "{{actual}} z cieľa {{budget}}, dosiahnuté {{percent}} %, {{status}}",
  budgetPanelRowValueNoBudget: "{{actual}} z {{budget}}, {{status}}",
  budgetPercentUsed: "Využité {{percent}} %",
  budgetPercentReached: "Dosiahnuté {{percent}} %",
  budgetStartsOn: "Začína {{date}}",
  budgetLoadFailed: "Načítanie rozpočtov zlyhalo",
  budgetIntervalDaily: "Denne",
  budgetIntervalWeekly: "Týždenne",
  budgetIntervalMonthly: "Mesačne",
  budgetIntervalQuarterly: "Štvrťročne",
  budgetIntervalYearly: "Ročne",
  budgetIntervalFiscalYear: "Podľa fiškálneho roka",
  budgetIntervalFiscalQuarter: "Podľa fiškálneho štvrťroka",
  budgetIntervalAdjDaily: "denný",
  budgetIntervalAdjWeekly: "týždenný",
  budgetIntervalAdjMonthly: "mesačný",
  budgetIntervalAdjQuarterly: "štvrťročný",
  budgetIntervalAdjYearly: "ročný",
  budgetIntervalAdjFiscalYear: "fiškálny ročný",
  budgetIntervalAdjFiscalQuarter: "fiškálny štvrťročný",
  // add / update budget
  budgetAdd: "Pridať rozpočet",
  budgetUpdate: "Aktualizovať rozpočet",
  budgetAccountPlaceholder: "Expenses:Groceries",
  budgetAccountNotSelected: "Nie je vybraný účet",
  budgetReplacesCurrent: "Nahradí aktuálny rozpočet tohto účtu.",
  budgetAccountsOnly: "Rozpočet sa vzťahuje len na účty príjmov a výdavkov.",
  budgetAccountHelp:
    "Rozpočet sa vzťahuje na jeden účet. Novší záznam pre rovnaký účet a menu platí od svojho dátumu.",
  budgetInterval: "Interval",
  budgetIntervalNotWritable:
    "Aplikácia nedokáže uložiť rozpočet podľa fiškálneho roka ani fiškálneho štvrťroka. Ak chcete tento rozpočet aktualizovať, vyberte iný interval.",
  budgetCurrencyNotAllowed:
    "Účet {{name}} je otvorený len pre {{currencies}}, preto kniha odmietne {{currency}}.",
  budgetSelectInterval: "Vyberte interval",
  budgetAmount: "Suma",
  budgetAmountInvalid: "Zadajte číslo, napríklad 500 alebo 49.99.",
  budgetSaveFailed: "Uloženie rozpočtu zlyhalo",
  // delete
  budgetDelete: "Odstrániť",
  budgetUpdateNamed: "Aktualizovať rozpočet pre {{account}}, {{currency}}",
  budgetDeleteNamed: "Odstrániť záznam rozpočtu z {{date}}, {{amount}}",
  budgetDeleteTitle: "Odstrániť rozpočet",
  budgetDeleteMessage:
    "Odstrániť {{interval}} rozpočet {{amount}} pre {{account}} platný od {{date}}? Odstráni sa jeden záznam a nedá sa to vrátiť späť.",
  budgetDeleteFailed: "Odstránenie rozpočtu zlyhalo",
  budgetDeleteChanged:
    "Tento záznam rozpočtu bol inde zmenený. História sa obnovila; skúste to znova.",

  // The month's AI allowance is spent (receipt capture)
  agentQuotaBody:
    "Vyčerpal si limit AI na tento mesiac. Obnoví sa budúci mesiac.",

  createLedgerTitle: "Nová kniha",
  createLedgerSubmit: "Vytvoriť",
  createLedgerName: "Názov",
  createLedgerNamePlaceholder: "my-book",
  createLedgerNameRequired: "Zadajte názov knihy.",
  createLedgerNameMaxLength: "Názov môže mať najviac 100 znakov.",
  createLedgerDescriptionMaxLength: "Popis môže mať najviac 2048 znakov.",
  createLedgerNameInvalid:
    "Použite aspoň jedno latinské písmeno (A–Z) alebo číslicu (0–9): názov sa stane súčasťou webovej adresy knihy.",
  createLedgerNameConflict: "Kniha s týmto názvom už existuje.",
  createLedgerNameReserved:
    "Tento názov patril premenovanej knihe a stále na ňu presmerúva. Vyberte iný názov.",
  createLedgerCreated: "{{name}} vytvorený",
  createLedgerSlugPreview: "Vytvorí sa ako {{slug}}",
  createLedgerDescription: "Popis",
  createLedgerDescriptionPlaceholder: "Voliteľné",
  createLedgerPrivate: "Súkromná",
  createLedgerTemplate: "Šablóna",
  createLedgerTemplateStarter: "Úvodná",
  createLedgerTemplateStarterHint:
    "Prázdna kniha so štandardnou účtovou osnovou.",
  createLedgerTemplateSample: "Ukážka",
  createLedgerTemplateSampleHint:
    "Ukážkové transakcie na preskúmanie aplikácie.",
  createLedgerCurrency: "Mena",
  createLedgerCurrencyHint:
    "Mena, v ktorej kniha vykazuje. Účty môžu obsahovať aj iné meny.",
  createLedgerCurrencyInvalid: "Zadajte kód meny, napríklad USD alebo EUR.",
  createLedgerCurrencyUnsupported:
    "Tento server zatiaľ nevie nastaviť menu. Vyberte USD alebo aktualizujte server.",
  ledgerOwnerLimitReached:
    "Táto kniha dosiahla limit vlastníka {{limit}} záznamov. Zvýšiť ho môže iba vlastník.",
  ledgerOwnLimitReached:
    "Táto kniha dosiahla limit vášho plánu {{limit}} záznamov.",
  ledgerOwnerSizeLimitReached:
    "Táto zmena by zväčšila knihu na {{size}}, nad limit veľkosti vlastníka {{limit}}. Odstránenie súborov alebo záznamov uvoľní miesto. Zvýšiť limit môže iba vlastník.",
  ledgerOwnSizeLimitReached:
    "Táto zmena by zväčšila knihu na {{size}}, nad limit veľkosti vášho plánu {{limit}}. Odstránenie súborov alebo záznamov uvoľní miesto.",
  createLedgerPlanLimit:
    "Dosiahli ste limit kníh svojho plánu {{plan}} ({{limit}}).",
  createLedgerTierLimit:
    "Bol dosiahnutý limit kníh. Ďalšiu knihu nie je možné vytvoriť.",
  createLedgerGenericError: "Knihu sa nepodarilo vytvoriť. Skúste to znova.",
  createLedgerUnconfirmed:
    "Server nepotvrdil novú knihu. Ťuknite znova na Vytvoriť; nevytvorí sa dvakrát.",
  createLedgerDrawerRow: "Nová kniha",
  createLedgerEmptyTitle: "Zatiaľ žiadne knihy",
  createLedgerEmptyBody: "Vytvorte knihu alebo objavte verejné príklady.",
  createLedgerEmptyCreate: "Vytvoriť",
  createLedgerEmptyDiscover: "Objaviť",
  ledgerGuardTitle: "Nie je vybratá kniha",
  ledgerGuardMessage:
    "Vytvorte knihu alebo objavte jednu, aby ste mohli pokračovať.",
  removePosting: "Odstrániť zápis",
  toggleAmountSign: "Prepnúť znamienko sumy",
  postingSignToggle: "Znamienko pre {{account}}",
  signPlus: "Plus",
  signMinus: "Mínus",
  incomeExpenseChartSummary: {
    one: "Príjmy a výdavky za {{count}} mesiac. Príjmy {{income}}, výdavky {{expense}}, čisté {{net}}.",
    few: "Príjmy a výdavky za {{count}} mesiace. Príjmy {{income}}, výdavky {{expense}}, čisté {{net}}.",
    many: "Príjmy a výdavky za {{count}} mesiaca. Príjmy {{income}}, výdavky {{expense}}, čisté {{net}}.",
    other:
      "Príjmy a výdavky za {{count}} mesiacov. Príjmy {{income}}, výdavky {{expense}}, čisté {{net}}.",
  },
  cashFlowChartSummary:
    "Peňažný tok z príjmov do výdavkov. Príjmy {{income}}, výdavky {{expenses}}.",
  cashFlowChartSummaryWithSavings:
    "Peňažný tok z príjmov do výdavkov. Príjmy {{income}}, výdavky {{expenses}}, úspory {{savings}}.",
  cashFlowChartSummaryWithShortfall:
    "Peňažný tok z príjmov do výdavkov. Príjmy {{income}}, výdavky {{expenses}}, z úspor {{shortfall}}.",
  sankeyIncomeNodeLabel: "{{name}} (príjmy)",
  sankeyExpensesNodeLabel: "{{name}} (výdavky)",
  ledgerNavigateUp: "O úroveň vyššie",
  ledgerNavigateUpTo: "Hore do {{folder}}",
  openLedgerDrawer: "Otvoriť menu",
  back: "Späť",
  postingAmountLabel: "Suma pre {{account}}",
  postingNumber: "Riadok {{number}}",
  postingAmountHint:
    "Zadajte sumu. Tlačidlom znamienka prepnete medzi plusom a mínusom.",
  expandAccount: "Rozbaliť {{account}}",
  collapseAccount: "Zbaliť {{account}}",
  breakdownRowShareSpending: "{{amount}}, {{percent}} % z výdavkov",
  breakdownRowShareEarnings: "{{amount}}, {{percent}} % z príjmov",
  budgetChartSummary: {
    one: "Rozpočet verzus skutočnosť za {{span}}. Skutočnosť {{actual}} z rozpočtu {{budget}} za {{count}} obdobie, {{missed}}.",
    few: "Rozpočet verzus skutočnosť za {{span}}. Skutočnosť {{actual}} z rozpočtu {{budget}} za {{count}} obdobia, {{missed}}.",
    many: "Rozpočet verzus skutočnosť za {{span}}. Skutočnosť {{actual}} z rozpočtu {{budget}} za {{count}} obdobia, {{missed}}.",
    other:
      "Rozpočet verzus skutočnosť za {{span}}. Skutočnosť {{actual}} z rozpočtu {{budget}} za {{count}} období, {{missed}}.",
  },
  budgetSummaryOverTarget: "{{count}} nad cieľom",
  budgetSummaryBelowTarget: "{{count}} pod cieľom",
  feedSourceLedger: "Kniha",
  feedSourceBlog: "Blog",
  feedSourceRelease: "Vydanie",
  reportsThroughLatestMonth:
    "Zobrazuje sa posledný mesiac so záznamami: {{month}}.",
  merchantTotalAtRates: "{{amount}} pri zapísaných kurzoch",
  merchantScheduledTotal: "{{amount}} naplánované",
  merchantTotalAsPaid: "{{amount}} tak, ako bolo zaplatené",
  feedCommittedTo: "Commit do {{ledger}}",
  feedCreatedLedger: "Vytvorená kniha {{ledger}}",
  feedPushCommits: {
    one: "{{count}} commit",
    few: "{{count}} commity",
    many: "{{count}} commitu",
    other: "{{count}} commitov",
  },
  profile: "Profil",
  signedInAs: "Prihlásený ako {{name}}, {{email}}",
  openSettings: "Otvorí nastavenia",
  profileFirstName: "Meno",
  profileLastName: "Priezvisko",
  profileUsername: "Používateľské meno",
  profileUsernameHint:
    "Webové adresy vašich kníh začínajú vaším používateľským menom, takže jeho zmena zmení aj ich.",
  profileUsernameRequired: "Zadajte používateľské meno",
  profileNameTooLong: "Najviac 100 znakov.",
  profileUsernameRule:
    "Použite 1 až 20 znakov: malé písmená a–z a číslice 0–9, medzi nimi môžu byť jednotlivé podčiarkovníky.",
  profileUsernameReserved: "Toto používateľské meno je vyhradené. Zvoľte iné.",
  profileUsernameTaken: "Toto používateľské meno je už obsadené",
  profileEmail: "E-mail",
  profileEmailReadOnly: "E-mail tu nemožno zmeniť",
  profileNotSet: "Nenastavené",
  profilePhotoFromGravatar: "Fotka z Gravataru",
  profileAddGravatar: "Pridajte fotku na Gravatar",
  profileUpdated: "Profil bol aktualizovaný",
  multiplePostings: "Viacero zápisov",
};
