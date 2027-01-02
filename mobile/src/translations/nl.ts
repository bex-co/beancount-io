import { en } from "./en";
import type { Translations } from "../common/translation-types";

export const nl: Translations = {
  ...en,
  guestTryExample: "Probeer een voorbeeld",
  guestChooseExample: "Kies een voorbeeld",
  guestReadOnly: "Alleen-lezen voorbeeld",
  guestSignInHint: "Opent het inloggen",
  guestReadOnlyEditor:
    "Voorbeeld alleen-lezen. Meld je aan om je eigen grootboek te bewerken.",
  guestExit: "Voorbeelden verlaten",
  guestIntroduction:
    "Bekijk echte rapporten zonder account. Deze boeken zijn alleen-lezen.",
  guestExample0: "Dagelijkse financiën",
  guestExample1: "Bedrijfsfinanciën",
  guestExample2: "Cryptoportefeuille",
  guestExampleDescription0: "Inkomsten, uitgaven, spaargeld en beleggingen.",
  guestExampleDescription1: "De openbare financiële verslagen van NVIDIA.",
  guestExampleDescription2: "Digitale bezittingen, prijzen en marktwaarden.",
  guestConnectionError:
    "Dit voorbeeld kon niet worden geladen. Controleer je verbinding en probeer het opnieuw.",
  guestUnavailable:
    "Dit voorbeeld is niet meer openbaar of beschikbaar. Kies een ander voorbeeld.",
  guestNoExamples:
    "Op deze server zijn geen openbare voorbeelden beschikbaar. Probeer het opnieuw of kies een andere server op het welkomstscherm.",
  discoveryTitle: "Boekhoudingen bekijken",
  discoveryTab_yours: "Je boeken",
  discoveryTab_starred: "Favorieten",
  discoveryTab_explore: "Ontdekken",
  discoverySearch: "Boeken zoeken",
  discoveryClear: "Zoekopdracht wissen",
  clearSearch: "Zoekopdracht wissen",
  discoveryOpen: "{{name}} openen",
  discoveryStar: "{{name}} als favoriet opslaan",
  discoveryUnstar: "{{name}} uit favorieten verwijderen",
  discoveryPrivate: "Privé",
  discoveryPublic: "Openbaar",
  discoveryCurrent: "Huidig",
  discoveryLoading: "Boeken laden…",
  discoveryLoadMore: "Meer laden",
  discoveryRetry: "Opnieuw proberen",
  discoveryNoMatches: "Geen boeken komen overeen met je zoekopdracht.",
  discoveryEmpty_yours:
    "Je boeken verschijnen hier. Ontdek openbare boeken om te beginnen.",
  discoveryEmpty_starred:
    "Sla een boek op als favoriet om het hier later terug te vinden.",
  discoveryEmpty_explore: "Geen openbare boeken gevonden.",
  discoveryLoadError: "Boeken konden niet worden geladen. Probeer het opnieuw.",
  discoveryActionError:
    "De actie kon niet worden voltooid. Controleer je verbinding en toegang tot het boek en probeer het opnieuw.",
  ledgerReadOnly:
    "Dit boek is alleen-lezen. Kies een boek dat je kunt bewerken om wijzigingen aan te brengen.",
  formLedgerNotSelected:
    "Dit formulier is voor een boek dat niet is geselecteerd.",
  ledgerGoneTitle: "Dit boek is niet meer beschikbaar",
  ledgerGoneMessage:
    "Het is verwijderd, hernoemd of niet meer gedeeld. Kies een ander boek om verder te gaan.",
  ledgerEditorNotUtf8:
    "Dit bestand is geen UTF-8-tekst. Als je het hier bewerkt, veranderen sommige tekens, dus het opent alleen-lezen. Bewerk het op een computer.",
  ledgerEditorTooLarge:
    "Dit bestand is te groot om op je telefoon te openen en is daarom alleen-lezen. Bewerk het op een computer.",
  ledgerEditorTooLargeToEdit:
    "Dit bestand is groter dan 1 MiB, meer dan je vanaf je telefoon kunt opslaan, en is daarom alleen-lezen. Bewerk het op het web of met de CLI.",

  // bottom tab bar
  home: "Home",
  ledger: "Grootboek",
  files: "Bestanden",
  journal: "Journaal",
  settings: "Instellingen",
  merchants: "Winkels",
  openInBrowser: "Openen in browser",
  shareLink: "Link delen",
  copyLink: "Link kopiëren",
  drawerCurrentLedger: "Huidig grootboek",
  drawerNew: "Nieuw",
  drawerLedgerActions: "Acties voor {{name}}",
  drawerPrivateLinkHint:
    "Ontvangers hebben toegang nodig om deze link te openen.",
  drawerPublicLinkHint: "Iedereen met de link kan deze boekhouding bekijken.",
  merchantsSearchPlaceholder: {
    one: "{{count}} winkel zoeken…",
    other: "{{count}} winkels zoeken…",
  },
  merchantsTransactionCount: {
    one: "{{count}} transactie",
    other: "{{count}} transacties",
  },
  merchantsEmptyTitle: "Nog geen winkels",
  merchantsEmptyMessage:
    "Begunstigden uit je transacties verschijnen hier als een doorzoekbare directory.",
  merchantsNoSearchResults: "Geen winkels komen overeen met je zoekopdracht.",
  merchantsLoadError: "Winkels laden mislukt",
  merchantsSortByCount: "Sorteren op aantal transacties",
  merchantsSortAlphabetical: "Alfabetisch sorteren",
  merchantsRecurringSection: "Terugkerend",
  merchantsAllSection: "Alle winkels",
  merchantsRecurringBadge: "Terugkerend",
  merchantsCadenceWeekly: "Wekelijks",
  merchantsCadenceBiweekly: "Om de 2 weken",
  merchantsCadenceSemimonthly: "Twee keer per maand",
  merchantsCadenceMonthly: "Maandelijks",
  merchantsCadenceBimonthly: "Elke 2 maanden",
  merchantsCadenceQuarterly: "Per kwartaal",
  merchantsCadenceSemiannual: "Elke 6 maanden",
  merchantsCadenceYearly: "Jaarlijks",
  merchantsCadenceIrregular: "Onregelmatig",
  merchantsCadenceUnknown: "Te weinig geschiedenis",
  merchantsCadenceInactive: "Geen recente betalingen",
  merchantsNextExpected: "Volgende {{date}}",
  merchantsDueOn: "Vervalt op {{date}}",
  merchantsOverdue: "Achterstallig",
  merchantsLastPaid: "Laatst betaald {{date}}",
  merchantsScheduled: "Gepland op {{date}}",
  merchantsTypicalApprox: "ongeveer {{amount}}",
  merchantsRecurringToggle: "Terugkerend",
  merchantsRecurringToggleHelper:
    "Of deze handelaar als terugkerend geldt. Handmatige keuze wint van detectie en blijft op dit apparaat.",
  merchantDetailDateRange: "{{first}} – {{last}}",
  merchantDetailLoadError: "Handelaar laden mislukt",
  merchantDetailEmptyTitle: "Geen transacties",
  merchantDetailEmptyMessage:
    "Geen transacties komen exact overeen met deze handelaar.",
  merchantDetailLoadingMore: "Meer laden…",
  // mine
  reviewApp: "Bevalt het? Geef een review :)",
  helpCenter: "Helpcentrum",
  currentLanguage: "Taal",
  currentVersion: "Versie",
  theme: "Thema",
  themeLight: "Licht",
  themeDark: "Donker",
  themeSystem: "Systeem",
  // layout direction — only a switch that crosses it costs a restart
  restartForLayoutTitle: "Opnieuw starten om de indeling te wijzigen",
  restartForLayoutMessage:
    "{{language}} leest de andere kant op, dus Beancount moet opnieuw starten om zichzelf correct in te delen. Sla je dit over, dan wijzigt de taal nu en volgt de indeling de volgende keer dat je de app opent.",
  restartNow: "Nu opnieuw starten",
  // logout alert
  logoutAlertMsg: "Weet je zeker dat je wilt uitloggen?",
  logoutAlertCancel: "Annuleren",
  logoutAlertConfirm: "Uitloggen",
  logout: "Uitloggen",
  // Offline / stale cache
  staleDataNotice: "Opgeslagen cijfers worden getoond — mogelijk verouderd",
  // delete account alert
  deleteAccountAlertMsg:
    "Weet je zeker dat je je account wilt verwijderen? Deze actie kan niet ongedaan worden gemaakt en zal al je gegevens permanent verwijderen.",
  deleteAccountAlertCancel: "Annuleren",
  deleteAccountAlertConfirm: "Account verwijderen",
  deleteAccount: "Account verwijderen",
  deleteAccountDescription: "Account en gegevens permanent verwijderen",
  ledgers: "Grootboeken",
  deleteAccountConfirmTitle: "Account verwijdering bevestigen",
  deleteAccountConfirmMessage:
    'Om te bevestigen, typ "sudo delete my account" hieronder:',
  deleteAccountConfirmPhrase: "sudo delete my account",
  deleteAccountConfirmMismatch: "Typ de zin precies zoals getoond.",
  deleteAccountConfirmPlaceholder: "Typ de zin hier",
  deleteAccountSuccess: "Account verwijderd",
  deleteAccountFailed:
    "Het account kon niet worden verwijderd. Probeer het opnieuw.",
  deleteAccountInProgress: "Account wordt verwijderd…",
  deleteAccountAppStoreTitle:
    "Je App Store-abonnement wordt nog steeds gefactureerd",
  deleteAccountAppStoreMessage:
    "Je account verwijderen zegt het niet op. Apple blijft je kosten in rekening brengen totdat je het opzegt in de abonnementsinstellingen van je Apple Account.",
  deleteAccountAppStoreContinue: "Doorgaan",
  // settings sections
  appSettings: "App-instellingen",
  accountSettings: "Account",
  plan: "Abonnement",
  planFree: "Gratis abonnement",
  planPremium: "Premium",
  planGrowth: "Groei",
  planOrganization: "Organisatie",
  planEnterprise: "Zakelijk",
  planMonthly: "Maandelijks",
  planYearly: "Jaarlijks",
  planRenewsOn: "Wordt verlengd op {{date}}",
  planEndsOn: "Eindigt op {{date}}",
  planChangesOn: "Wijzigt op {{date}}",
  planChangesToOn: "Wijzigt op {{date}} naar {{plan}}",
  planPaymentFailed: "Verlengingsbetaling mislukt",
  planStartsOn: "Begint op {{date}}",
  planDeferredStartAppStore:
    "Je App Store-abonnement eindigt op {{date}}. Dit abonnement begint dan.",
  planDeferredStartGooglePlay:
    "Je Google Play-abonnement eindigt op {{date}}. Dit abonnement begint dan.",
  planBilledByStripe: "Gefactureerd via Stripe",
  planBilledByAppStore: "Gefactureerd via de App Store",
  planBilledByGooglePlay: "Gefactureerd via Google Play",
  planManagedOnIos: "Beheerd op iPhone of iPad",
  planManagedOnAndroid: "Beheerd op een Android-apparaat",
  planSheetHeading: "Kies een abonnement",
  planRowLedgers: "Grootboeken",
  planRowCollaborators: "Medewerkers per grootboek",
  planRowEntries: "Boekingen per grootboek",
  planRowLedgerSize: "Grootte per grootboek",
  planRowAiTokens: "AI-assistenttokens per maand",
  planUnlimited: "Onbeperkt",
  planPricePerMonth: "{{price}} per maand",
  planPricePerYear: "{{price}} per jaar",
  planRenewalAppStore:
    "Abonnementen worden automatisch verlengd tegen de getoonde prijs, elke maand of elk jaar, totdat je opzegt. Je Apple Account wordt belast wanneer je de aankoop bevestigt en opnieuw binnen 24 uur voor het einde van elke periode. Zeg minstens 24 uur voor het einde van de periode op in de abonnementsinstellingen van je Apple Account om de volgende verlenging te stoppen.",
  planRenewalGooglePlay:
    "Abonnementen worden automatisch verlengd tegen de getoonde prijs, elke maand of elk jaar, totdat je opzegt. Je Google Play-account wordt belast wanneer je de aankoop bevestigt en opnieuw aan het begin van elke periode. Je kunt altijd opzeggen bij de abonnementen in Google Play. Het abonnement blijft tot het einde van de betaalde periode.",
  planTermsOfUse: "Gebruiksvoorwaarden",
  planPrivacyPolicy: "Privacybeleid",
  planManageSubscription: "Abonnement beheren",
  planRequestRefund: "Terugbetaling aanvragen",
  planStoreActionFailed: "Kon de store niet openen. Probeer het opnieuw.",
  planSubscribe: "Abonneren",
  planChangeToThis: "Overstappen naar dit abonnement",
  planSeePlans: "Abonnementen bekijken",
  planOverlapAppStore:
    "Je huidige abonnement loopt door tot {{date}}, en de App Store brengt vandaag kosten in rekening.",
  planOverlapGooglePlay:
    "Je huidige abonnement loopt door tot {{date}}, en Google Play brengt vandaag kosten in rekening.",
  planPurchaseDone: "Je abonnement is actief.",
  planChangeScheduled:
    "Je abonnementswijziging is opgeslagen. Die gaat in zodra de store hem toepast.",
  planChangeAtRenewal:
    "Je abonnementswijziging is opgeslagen. Die gaat in bij de volgende verlenging.",
  planPurchaseWaiting:
    "Deze aankoop wacht op goedkeuring of betaling. Je abonnement start zodra de store de aankoop afrondt.",
  planPurchaseOwnedElsewhere:
    "Deze aankoop hoort bij een ander Beancount-account, {{email}}. Log in met dat account om hem te gebruiken, of schrijf naar support@beancount.io.",
  planPurchaseOwnedElsewhereUnnamed:
    "Deze aankoop hoort bij een ander Beancount-account. Log in met dat account om hem te gebruiken, of schrijf naar support@beancount.io.",
  planPurchaseInvalid:
    "De aankoop in de store kon niet worden bevestigd. Schrijf naar support@beancount.io als je kosten hebt betaald.",
  planPurchaseNotConfirmed:
    "Je aankoop kon nog niet worden bevestigd. De app probeert het opnieuw wanneer je hem weer opent.",
  planPurchaseFailed: "De aankoop is niet gelukt. Probeer het opnieuw.",
  planRestorePurchases: "Aankopen herstellen",
  planRestoreNothing: "Er is geen abonnement om te herstellen.",
  planRestoreFailed:
    "Je aankopen konden niet worden hersteld. Probeer het opnieuw.",
  planBillingGraceAppStore:
    "De App Store kon je abonnement niet verlengen. Het blijft actief terwijl de betaling opnieuw wordt geprobeerd. Werk je betaalmethode bij om het te houden.",
  planBillingGraceGooglePlay:
    "Google Play kon je abonnement niet verlengen. Het blijft actief terwijl de betaling opnieuw wordt geprobeerd. Werk je betaalmethode bij om het te houden.",
  planBillingHoldAppStore:
    "De App Store kon je betaling niet innen, dus je abonnement is gepauzeerd. Werk je betaalmethode bij om het te herstellen.",
  planBillingHoldGooglePlay:
    "Google Play kon je betaling niet innen, dus je abonnement staat in de wacht. Werk je betaalmethode bij om het te herstellen.",
  planPaysTwiceAppStore:
    "Je betaalt dubbel: via Stripe en de App Store. Je kunt het App Store-abonnement hier opzeggen.",
  planPaysTwiceAppStoreOnAndroid:
    "Je betaalt dubbel: via Stripe en de App Store. Het App Store-abonnement wordt beheerd op iPhone of iPad.",
  planPaysTwiceGooglePlay:
    "Je betaalt dubbel: via Stripe en Google Play. Je kunt het Google Play-abonnement hier opzeggen.",
  planPaysTwiceGooglePlayOnIos:
    "Je betaalt dubbel: via Stripe en Google Play. Het Google Play-abonnement wordt beheerd op een Android-apparaat.",
  planPaysTwiceStoresOnIos:
    "Je betaalt dubbel: via de App Store en Google Play. Je kunt het App Store-abonnement hier opzeggen. Het Google Play-abonnement wordt beheerd op een Android-apparaat.",
  planPaysTwiceStoresOnAndroid:
    "Je betaalt dubbel: via de App Store en Google Play. Je kunt het Google Play-abonnement hier opzeggen. Het App Store-abonnement wordt beheerd op iPhone of iPad.",
  planChangeOtherGoogleAccount:
    "Dit abonnement is gekocht met een ander Google-account. Wijzig het vanuit dat account in Google Play.",
  supportSettings: "Ondersteuning",
  signIn: "Inloggen",
  sessionEndedNotice:
    "Je sessie is beëindigd. Meld je opnieuw aan om verder te gaan.",
  signUp: "Registreren",
  serverSettings: "Serverinstellingen",
  serverSettingsDescription:
    "Maak verbinding met een compatibele Beancount.io-server. Gebruik alleen een server die je vertrouwt; deze ontvangt je inloggegevens.",
  serverUrl: "Server-URL",
  serverUrlHelper:
    "Voer de basis-URL in, bijvoorbeeld https://ledger.example.com/. HTTPS is verplicht buiten lokale ontwikkeling.",
  serverUrlEmpty: "Voer een server-URL in.",
  serverUrlInvalid: "Voer een volledige HTTP- of HTTPS-URL in.",
  serverUrlCredentials:
    "Server-URL's mogen geen gebruikersnaam of wachtwoord bevatten.",
  serverUrlQuery: "Server-URL's mogen geen query of fragment bevatten.",
  serverUrlInsecure:
    "Gebruik HTTPS. HTTP is alleen beschikbaar voor localhost in ontwikkelbuilds.",
  testConnection: "Verbinding testen",
  serverConnectionSuccess: "Verbonden met een compatibele Beancount.io-server.",
  serverConnectionTimeout: "De server reageerde niet op tijd.",
  serverConnectionUnreachable: "Deze server kan niet worden bereikt.",
  serverConnectionIncompatible:
    "Deze server biedt niet de vereiste Beancount.io-API.",
  serverConnectionOlder:
    "Deze server is ouder dan de app. Je kunt verbinden, maar sommige functies werken mogelijk niet.",
  serverConnectionNotConfigured:
    "Deze server is nog niet ingesteld voor inloggen.",
  serverConnectionMismatch:
    "Dit adres komt niet overeen met het adres dat de server opgeeft. Open de serverinstellingen en test de verbinding.",
  serverConnectionCanonical: "Deze server meldt zich aan als {{url}}.",
  serverUseCanonical: "Dat adres gebruiken",
  serverConnectionAdvisory:
    "Je kunt deze URL toch opslaan en inloggen wanneer de server beschikbaar is.",
  restoreDefaultServer: "Standaardinstelling van Beancount.io herstellen",
  backToSignIn: "Terug naar inloggen",
  signInFailed: "Inloggen kon niet worden voltooid. Probeer het opnieuw.",
  signUpFailed: "Registratie kon niet worden voltooid. Probeer het opnieuw.",
  addTransaction: "Transactie toevoegen",
  assets: "Activa",
  expenses: "Uitgaven",
  income: "Inkomsten",
  quickAdd: "Snel toevoegen",
  enterNewTransaction: "Nieuwe transactie invoeren",
  multiPostingsTitle: "Nieuwe transactie",
  addPosting: "Boeking toevoegen",
  remainderLabel: "Restant",
  autoLabel: "auto",
  postingAccount: "Account kiezen",
  multiPostingsInvalidBalance: "De boekingen moeten samen nul zijn",
  multiPostingsMissingAccount: "Elke boeking heeft een account nodig",
  multiPostingsZeroAmount: "Elke boeking heeft een bedrag anders dan nul nodig",
  multiPostingsAmountFormat:
    "Gebruik cijfers en één decimaalpunt, zoals 1234.56",
  amountAmbiguous: "Welk bedrag bedoel je met ‘{{text}}’?",
  amountRecordedAs: "Wordt geboekt als {{value}}",
  accountPicker: "Account kiezen",
  accountPickerSearchPlaceholder: "Rekeningen zoeken",
  accountPickerRecent: "Recent",
  accountPickerAllTab: "Alle",
  accountPickerNoResults: "Geen overeenkomende rekeningen",
  accountPickerCreate: '"%{name}" aanmaken',
  accountPickerClosedOn: "{{name}} is gesloten op {{date}}",
  accountPickerOpensOn:
    "{{name}} wordt geopend op {{date}}. Wijzig de datum om het te gebruiken.",
  accountPickerOpenLater:
    "Je rekeningen worden geopend op {{date}}. Wijzig de datum om ze te gebruiken.",
  accountPickerNoAccounts: "Dit grootboek heeft nog geen rekeningen.",
  accountPickerNoBudgetAccounts:
    "Dit grootboek heeft nog geen inkomsten- of uitgavenrekeningen.",
  accountPickerNoBudgetAccountOpen:
    "Op {{date}} is er geen inkomsten- of uitgavenrekening open.",
  accountPickerBudgetOpensLater:
    "Je volgende inkomsten- of uitgavenrekening wordt geopend op {{date}}. Wijzig de datum om deze te gebruiken.",
  cancel: "Annuleren",
  confirm: "Bevestigen",
  saving: "Opslaan…",
  deleting: "Verwijderen…",
  saveSuccess: "Transactie opgeslagen!",
  saveFailed: "Opslaan mislukt",
  profilePartialSave:
    "De gebruikersnaam is opgeslagen, maar je naam kon niet worden opgeslagen. Probeer het opnieuw.",
  accounts: "Accounts",
  // Column header for the Accounts tab's account column. The balance column
  // reuses `balance`; each root row states its own valuation basis.
  account: "Account",
  atCost: "{{amount}} tegen kostprijs",
  postingCost: "kostprijs {{amount}}",
  postingPrice: "prijs {{amount}}",
  notInTotal: "Niet in totaal: {{amounts}}",
  spendingLastMonthNotInTotal: "Vorige maand, niet in het totaal: {{amounts}}",
  atMarket: "{{amount}} tegen marktwaarde",
  atMarketValue: "Tegen marktwaarde",
  pricesNotUpdatedSince: {
    one: "{{count}} prijs niet bijgewerkt sinds {{date}}",
    other: "{{count}} prijzen niet bijgewerkt sinds {{date}}",
  },
  atCostNoPriceCount: {
    one: "{{count}} tegen kostprijs (geen prijs)",
    other: "{{count}} tegen kostprijs (geen prijs)",
  },
  notInTotalCount: {
    one: "{{count}} niet in totaal",
    other: "{{count}} niet in totaal",
  },
  valuationDetailsTitle: "Bezittingen en prijzen",
  valuationDetailsHint: "Toont de bezittingen achter dit totaal",
  valuationNoPrice: "Geen prijs",
  valuationNotUpdated: "Niet bijgewerkt",
  valuationAtCostTag: "Tegen kostprijs",
  valuationNotInTotalTag: "Niet in totaal",
  valuationPriceDate: "Prijs {{date}}",
  valuationLivePrice: "Live prijs",
  updatePricesOnWeb: "Prijzen bijwerken op het web",
  costBasisLine: "Kostprijs {{cost}} · Ongerealiseerd resultaat {{gain}}",
  liabilities: "Passiva",
  equity: "Eigen vermogen",
  noDataCharts: "Snel toevoegen om grafieken te tonen",
  notEnoughChartData: "Nog niet genoeg gegevens voor een grafiek",
  chartSummary:
    "Beginsaldo {{startValue}}. Van {{start}} tot {{end}}, eindsaldo {{endValue}}. Laagste {{low}}, hoogste {{high}}.",
  chartPointValue: "{{period}}, {{value}}, {{change}} sinds het begin",
  chartAdjustHint: "Veeg omhoog of omlaag om door de maanden te gaan",
  chartAdjustHintAndroid: "Open het actiemenu om door de maanden te gaan",
  done: "Klaar",
  payee: "Begunstigde",
  narration: "Beschrijving",
  suggestions: "Suggesties",
  from: "Van",
  to: "Naar",
  date: "Datum",
  save: "Opslaan",
  pleaseInput: "Voer in…",
  inviteFriends: "Vrienden uitnodigen",
  inviteSummary:
    "Deel deze professionele tool voor financieel beheer en help anderen hun financiële toekomst op te bouwen.",
  referral: "Verwijzing",
  copy: "Kopiëren",
  copied: "Gekopieerd",
  share: "Delen",
  rewardSummary: "Vrienden uitnodigen",
  rewardDetail:
    "Deel deze professionele tool voor financieel beheer en help anderen hun financiële toekomst op te bouwen.",
  recommend:
    "Ik zou deze professionele tool voor financieel beheer willen delen die mij heeft geholpen mijn financiën effectief te organiseren.",
  shareError: "Delen mislukt",
  loading: "laden…",
  "01": "JAN",
  "02": "FEB",
  "03": "MRT",
  "04": "APR",
  "05": "MEI",
  "06": "JUN",
  "07": "JUL",
  "08": "AUG",
  "09": "SEP",
  "10": "OKT",
  "11": "NOV",
  "12": "DEC",
  // transactions screen
  transactionsWelcomeTitle: "Welkom bij je transacties! 🧾",
  transactionsWelcomeMessage: "Je hebt nog geen transacties vastgelegd.",
  transactionsWelcomeInstructions: "Om te beginnen:",
  transactionsWelcomeInstruction2:
    "Upload beancount-bestanden via de webinterface",
  transactionsWelcomeInstruction3: "Importeer bestaande boekhoudgegevens",
  transactionsWelcomeInstructionFinal:
    "Zodra je transacties toevoegt, verschijnen ze hier.",
  transactionsNoSearchResults:
    "Geen transacties komen overeen met je zoekopdracht of filters.",
  transactionsLoadError: "Laden van transacties mislukt",
  transactionsAccountFilterRefused:
    "Het rekeningfilter kan niet worden gebruikt.",
  clearAccountFilter: "Rekeningfilter wissen",
  // transactions filter modal
  filters: "Filters",
  filtersActive: "Actief: {{count}}",
  clearAccount: "Rekening wissen",
  filterStatus: "Status",
  filterDateRange: "Periode",
  filterDateRangeInvalid: "De einddatum moet op of na de startdatum liggen.",
  filterAccount: "Account",
  allAccounts: "Alle accounts",
  rangeCustom: "Aangepast",
  startDate: "Van",
  endDate: "Tot",
  apply: "Toepassen",
  reset: "Herstellen",
  // shared labels & the open-account flow
  transactions: "Transacties",
  search: "Zoeken",
  unknown: "Onbekend",
  openAccount: "Account openen",
  accountType: "Accounttype",
  currency: "Valuta",
  openDate: "Openingsdatum",
  chooseAccountType: "Kies een accounttype",
  chooseCurrency: "Kies een valuta",
  openAccountNamePlaceholder: "Bank:Checking",
  openAccountNoCurrency: "Geen valuta",
  openAccountOtherCurrency: "Overig…",
  openAccountOtherCurrencyTitle: "Andere valuta",
  openAccountOtherCurrencyMessage:
    "Voer een valuta- of effectcode in, zoals EUR of VTI.",
  openAccountCurrencyInvalid:
    "Gebruik hoofdletters, cijfers en ' . _ -, beginnend met een letter, zoals EUR of VTI.",
  openAccountSaving: "Openen…",
  openAccountFailed: "Account openen is mislukt. Probeer het opnieuw.",
  ledgerWouldBreak: "Dit zou een fout aan je grootboek toevoegen: {{detail}}",
  ledgerRefusalLine: "regel {{line}}",
  ledgerRefusalNearEntry: "in de buurt van deze boeking",
  ledgerRefusalUnbalanced:
    "de boekingen zijn niet in balans, er blijft {{residual}} over",
  ledgerRefusalQuoteHint: 'Een aanhalingsteken in tekst schrijf je als \\".',
  ledgerWriteOffline: "Je bent offline. Er is niets opgeslagen.",
  ledgerWriteUnconfirmed:
    "De server heeft het opslaan niet bevestigd. Controleer het voordat je het opnieuw probeert.",
  ledgerWriteEarlierSave:
    "Niet opgeslagen. Deze boeking staat mogelijk al in je grootboek door een eerdere poging.",
  earlierSaveHint:
    "Vind je de eerdere boeking, corrigeer haar dan daar. Zo niet, sla dan over een minuut opnieuw op, of sla deze op als een andere boeking.",
  earlierSaveCheck: "Grootboek bekijken",
  earlierSaveAnother: "Opslaan als andere boeking",
  saveAnywayHint: "Als de boeking zo klopt, kun je haar toch opslaan.",
  saveAnyway: "Toch opslaan",
  ledgerDeleteOffline: "Je bent offline. Er is niets verwijderd.",
  ledgerDeleteUnconfirmed:
    "De server heeft het verwijderen niet bevestigd. Controleer het voordat je het opnieuw probeert.",
  ledgerWriteRateLimited:
    "Te veel wijzigingen tegelijk. Wacht even en probeer het opnieuw.",
  savedListUpdating: "Wijziging opgeslagen. De lijst wordt nog bijgewerkt.",
  ledgerInvalidAccount: "{{value}} is geen geldige accountnaam.",
  ledgerInvalidCurrency: "{{value}} is geen geldige valuta.",
  ledgerInvalidTag:
    "#{{value}} kan niet als tag worden gebruikt. Gebruik alleen de letters A–Z, cijfers en - _ . /",
  ledgerInvalidLink:
    "^{{value}} kan niet als link worden gebruikt. Gebruik alleen de letters A–Z, cijfers en - _ . /",
  ledgerInvalidFlag: "{{value}} kan niet als vlag worden gebruikt.",
  ledgerEntryOneAtATime: "Bewerk één boeking tegelijk.",
  ledgerEntryIndent: "Laat de boekingsregels inspringen onder de datumregel.",
  ledgerEntryDashedDate:
    "Schrijf de datum als {{date}}. Het is dezelfde datum, in de vorm die de app opslaat.",
  ledgerEntryDateIndented:
    "De datum moet aan het begin van de regel staan: verwijder de spatie ervoor.",
  ledgerEntryNotAnEntry:
    "Opties, plugins en includes zijn geen boekingen. Wijzig ze in de bestandseditor van het grootboek.",
  ledgerEntryControlCharacter:
    "Deze bewerking voegt een onzichtbaar stuurteken ({{code}}) toe. Verwijder het en sla opnieuw op.",
  openAccountInvalidRoot: "Kies een geldig accounttype.",
  openAccountNameRequired: "Voer minstens één naamdeel in.",
  openAccountEmptyComponent: "Naamdelen mogen niet leeg zijn.",
  openAccountNamePreview: "Wordt aangemaakt als {{account}}",
  openAccountAlreadyOpen: "{{account}} is al geopend in dit grootboek.",
  openAccountClosesLater:
    "{{account}} is al geopend in dit grootboek en wordt gesloten op {{date}}.",
  openAccountOpensLater:
    "{{account}} staat al in dit grootboek en opent op {{date}}.",
  openAccountClosed:
    "{{account}} is gesloten op {{date}} en kan niet opnieuw worden geopend.",
  openAccountFirstComponentStart:
    "Het deel direct na {{root}} moet beginnen met een hoofdletter of een cijfer 0–9 — “{{component}}” doet dat niet. Een deel daaronder mag beginnen met een letter als 食, zoals in Expenses:Food:食物.",
  openAccountUppercaseComponent:
    "Elk naamdeel moet met een hoofdletter of cijfer beginnen.",
  openAccountInvalidCharacters:
    "Gebruik in accountnamen alleen letters, cijfers en koppeltekens.",
  transaction: "Transactie",
  transactionActions: "Transactieacties",
  loadingMore: "Meer laden…",
  noMoreEntries: "Geen verdere vermeldingen",
  loadMoreFailed: "Meer boekingen laden is mislukt.",
  a11yTapToExpand: "Tik twee keer om uit te vouwen",
  a11yTapToCollapse: "Tik twee keer om in te klappen",
  noEntries: "Geen boekingen",
  accountDetailUnavailable:
    "Dit account is niet beschikbaar in het geselecteerde grootboek.",
  accountDetailUnknown:
    "Dit grootboek bevat geen account met de naam {{account}}.",
  transactionDetailUnavailable:
    "Deze transactie is niet beschikbaar in het geselecteerde grootboek.",
  transactionDetailRemoved:
    "Deze transactie is gewijzigd of verwijderd. Ga terug om de actuele lijst te zien.",
  entryDetailRemoved:
    "Deze boeking is gewijzigd of verwijderd. Ga terug om de actuele lijst te zien.",
  transactionErrorOpenFile: "Openen in de bestandseditor",
  pluginCopyNotice:
    "Een plug-in heeft deze boeking uit een andere gemaakt, dus je kunt hem hier niet bewerken of verwijderen.",
  pluginCopyOpenSource: "Bronboeking openen",
  paddingNotice:
    "Beancount heeft deze correctie ingevoegd voor een saldocontrole, dus ze kan hier niet worden bewerkt of verwijderd.",
  editEntry: "Boeking bewerken",
  merchantDetailUnavailable:
    "Deze handelaar is niet beschikbaar in het geselecteerde grootboek.",
  commitDetailUnavailable:
    "Deze wijziging is niet beschikbaar in het geselecteerde grootboek.",
  commitDetailGone: "Deze commit is niet meer beschikbaar.",
  fileEditorUnavailable:
    "Dit bestand is niet beschikbaar in het geselecteerde grootboek.",
  journalLoadError: "Laden van journaal mislukt",
  // entry context (transactions screen)
  journalError: "Fout",
  journalNoData: "Geen contextgegevens van vermelding beschikbaar",
  dateSectionHeaderTotal: "{{date}}, totaal {{total}}",
  journalEntryContext: "Context van vermelding",
  journalBalancesBefore: "Saldi voor vermelding",
  journalBalancesAfter: "Saldi na vermelding",
  journalSource: "Broncode",
  // directive types & entry filters
  open: "Openen",
  close: "Sluiten",
  balance: "Saldo",
  balanceOffBy: "Afwijking {{amount}}",
  note: "Notitie",
  document: "Document",
  pad: "Aanvulling",
  price: "Koers",
  custom: "Eigen",
  event: "Gebeurtenis",
  query: "Query",
  commodity: "Valuta of effect",
  cleared: "Bevestigd",
  pending: "In afwachting",
  entryUpcoming: "Aankomend",
  entryForecast: "Prognose",
  entryNotBooked: "Niet geboekt, telt niet mee",
  other: "Overige",
  budget: "Budget",
  metadata: "Metadata",
  accountOwnPostings: "{{name}} (eigen)",
  accountClosedOn: "Gesloten · {{date}}",
  postings: "Boekingen",
  details: "Details",
  tags: "Tags",
  links: "Links",
  showMarkedTransactions: "Transacties met {{mark}} tonen",
  // reports tab
  reports: "Rapporten",
  netProfit: "Nettowinst",
  cashFlow: "Kasstroom",
  cashFlowRefunds: "Terugbetalingen",
  cashFlowClawbacks: "Terugvorderingen",
  moneyFlow: "Geldstroom",
  cashFlowEmpty: "Geen kasstroom in deze periode",
  savings: "Spaargeld",
  // feed
  latestUpdates: "Laatste wijzigingen",
  // unmatched route fallback
  notFoundTitle: "Pagina niet gevonden",
  notFoundBody: "Die link leidt nergens heen in de app.",
  notFoundGoHome: "Ga naar start",
  // home dashboard
  seeAll: "Alles bekijken",
  seeAllCard: "Alles bekijken: {{title}}",
  seeAllAccounts: "Alle rekeningen bekijken",
  netWorth: "Nettovermogen",
  noAccounts: "Geen accounts",
  reportsNoExpenses: "Geen uitgaven in deze periode",
  reportsNoIncome: "Geen inkomsten in deze periode",
  recentTransactions: "Recente transacties",
  recentTransactionsEmpty: "Nog geen transacties",
  recentTransactionsUpcoming:
    "Tot vandaag niets. Geplande boekingen staan onder Transacties.",
  recentTransactionsEmptyRange: "Geen transacties in deze periode",
  spending: "Uitgaven",
  spendingSubtitle: "Deze maand vergeleken met vorige maand",
  spendingChartSummary:
    "Uitgaven: vorige maand {{lastMonth}}, deze maand {{thisMonth}}.",
  spendingEmpty: "Nog geen uitgaven",
  spendingEmptyRecent: "Geen uitgaven deze maand of vorige maand",
  thisMonth: "Deze maand",
  lastMonth: "Vorige maand",
  range1M: "1M",
  range3M: "3M",
  range6M: "6M",
  rangeYTD: "JTD",
  range1Y: "1J",
  rangeLastYear: "VJ",
  rangeAll: "ALLES",
  rangeSpoken1M: "1 maand",
  rangeSpoken3M: "3 maanden",
  rangeSpoken6M: "6 maanden",
  rangeSpokenYTD: "Dit jaar tot nu",
  rangeSpoken1Y: "1 jaar",
  rangeSpokenLastYear: "Vorig jaar",
  rangeSpokenAll: "Alle tijd",
  // edit / delete transaction
  editTransaction: "Transactie bewerken",
  deleteTransaction: "Verwijderen",
  deleteTransactionTitle: "Transactie verwijderen",
  deleteTransactionMessage:
    "Weet je zeker dat je deze transactie wilt verwijderen? Dit kan niet ongedaan worden gemaakt.",
  deleteSuccess: "Transactie verwijderd",
  deleteFailed: "Verwijderen van transactie mislukt",
  deleteTransactionChanged:
    "Deze transactie is elders gewijzigd. Ga terug en open haar opnieuw om haar te verwijderen.",
  deleteAnywayHint: "Als de transactie weg moet, kun je haar toch verwijderen.",
  deleteAnyway: "Toch verwijderen",
  editSuccess: "Transactie opgeslagen",
  editFailed: "Opslaan van transactie mislukt",
  editTransactionEmpty:
    "Een lege boeking kan niet worden opgeslagen. Gebruik Verwijderen in de details om de transactie te verwijderen.",
  editTransactionLoadFailed: "Transactie laden mislukt",
  editTransactionSource:
    "Bewerk hieronder de beancount-brontekst. Een verouderde controlesom of ongeldige beancount wordt met een foutmelding geweigerd.",
  editConflict:
    "De transactie is elders gewijzigd. Herlaad en probeer het opnieuw.",
  editEntrySuccess: "Boeking opgeslagen",
  editEntryFailed: "Opslaan van boeking mislukt",
  editEntryEmpty:
    "Een lege boeking kan niet worden opgeslagen. Verwijder de boeking in de bestandseditor van het grootboek.",
  editEntryLoadFailed: "Boeking laden mislukt",
  editEntryConflict:
    "De boeking is elders gewijzigd. Herlaad en probeer het opnieuw.",
  // receipt capture
  scanReceipt: "Bon scannen",
  receiptTakePhoto: "Foto maken",
  receiptChooseLibrary: "Kies uit bibliotheek",
  receiptFlash: "Flits",
  receiptFlashOff: "Uit",
  receiptFlashOn: "Aan",
  receiptRetake: "Opnieuw",
  receiptTryAgain: "Opnieuw proberen",
  receiptUpload: "Uploaden",
  receiptOpenSettings: "Instellingen openen",
  receiptAllowCamera: "Camera toestaan",
  receiptCancel: "Annuleren",
  receiptUploading: "Foto uploaden…",
  receiptUploadingProgress: "Foto uploaden… {{percent}}%",
  receiptParsing: "AI leest je bon…",
  receiptRevealTitle: "Dit hebben we gelezen",
  receiptRevealSpoken: "Bon gelezen: {{summary}}",
  // Deliberately a proposal: nothing is written to the ledger until the user
  // saves on the next screen.
  receiptRevealHint:
    "Nog niets opgeslagen — controleer de details op het volgende scherm.",
  total: "Totaal",
  receiptParseFailed: "Kon de bon niet lezen. Probeer het opnieuw.",
  receiptParseFailedCharged:
    "Kon de bon niet lezen. Deze poging heeft een deel van je AI-tegoed van deze maand verbruikt.",
  receiptNotAvailable: "Bonnen scannen is op deze server niet ingesteld.",
  receiptUploadFailed: "Uploaden mislukt. Probeer het opnieuw.",
  receiptCameraPermission:
    "Toegang tot de camera is nodig om je bon te fotograferen. Zet dit aan in Instellingen.",
  receiptLibraryPermission:
    "Toegang tot de fotobibliotheek is nodig om een bon te kiezen. Zet dit aan in Instellingen.",
  receiptCameraNotReady:
    "De camera is niet gereed. Probeer het opnieuw of kies uit je foto's.",
  receiptTooLarge:
    "Deze afbeelding is te groot om te lezen (meer dan 5 MB, of meer dan 8000 pixels per zijde). Kies een kleinere.",
  receiptCurrencyFromLedger:
    "De valuta kon niet van de bon worden gelezen. Bedragen zijn in {{currency}}, de valuta van je grootboek.",
  // notifications
  notificationsBell: "Meldingen",
  notificationsTitle: "Meldingen",
  notificationsErrorsSection: "Grootboekfouten",
  notificationsChangesSection: "Recente wijzigingen",
  notificationsShowMoreErrors: "Meer tonen ({{count}})",
  notificationsLedgerHealthy: "Het grootboek is in orde — geen fouten.",
  notificationsNoChanges: "Geen recente wijzigingen.",
  notificationsShowOlder: "Oudere wijzigingen tonen",
  commitNoMessage: "(geen bericht)",
  // commit detail
  commitDetailAuthor: "Auteur",
  commitDetailStats: "Statistieken",
  commitDetailFiles: "Bestanden",
  commitFileAdded: "Toegevoegd",
  commitFileDeleted: "Verwijderd",
  commitFileRenamedFrom: "Hernoemd van {{name}}",
  commitDetailDiff: "Verschillen",
  commitDetailShowMore: {
    one: "{{count}} regel meer tonen",
    other: "{{count}} regels meer tonen",
  },
  commitDetailNoDiff: "Geen verschillen beschikbaar.",
  commitDetailAdditions: {
    one: "+{{count}} regel",
    other: "+{{count}} regels",
  },
  commitDetailDeletions: {
    one: "-{{count}} regel",
    other: "-{{count}} regels",
  },
  // ledger file browser
  ledgerLoadError: "Laden mislukt",
  ledgerEmpty: "Geen bestanden",
  ledgerEmptyHint:
    "Maak hier een grootboekbestand aan, of trek omlaag om te vernieuwen.",
  ledgerRefreshHint: "Trek omlaag om deze map opnieuw te laden.",
  ledgerCreateFile: "Bestand aanmaken",
  ledgerCreateFileTitle: "Nieuw grootboekbestand",
  ledgerCreateFileMessage:
    "Voer een unieke .bean- of .beancount-bestandsnaam in. Zonder extensie wordt .bean toegevoegd.",
  ledgerCreateFilePlaceholder: "investments.bean",
  ledgerCreateFileSuccess: "{{name}} aangemaakt",
  ledgerCreateFileSuccessIn: "{{name}} aangemaakt in {{ledger}}",
  ledgerCreateFileFailed: "Aanmaken van bestand mislukt",
  ledgerCreateFileInclude:
    "Toevoegen aan main.bean zodat de boekingen meetellen",
  ledgerCreateFileIncludeFailed:
    "{{name}} is aangemaakt, maar kon niet aan main.bean worden toegevoegd. De boekingen tellen pas mee als het bestand is opgenomen.",
  ledgerFileNameExists: "Er bestaat al een bestand met de naam {{name}}",
  ledgerFolderNameExists: "Er bestaat al een map met de naam {{name}}",
  ledgerFileNameExtension: "Gebruik een naam op .bean of .beancount",
  ledgerFileNamePath: "Gebruik een naam zonder \\, .. of lege mapnamen",
  ledgerFileNameGit: "Bestanden in .git kunnen niet worden gemaakt",
  ledgerFileNamePortable:
    'Vermijd < > : " | ? *, delen die op een punt of spatie eindigen en namen als con of nul',
  ledgerDeleteFile: "{{name}} verwijderen",
  ledgerFilesFolderLabel: "{{name}}, map",
  ledgerFilesFileLabel: "{{name}}, bestand",
  ledgerFileNotText: "Kan niet in de app worden geopend",
  ledgerDeleteFileTitle: "Grootboekbestand verwijderen",
  ledgerDeleteFileMessage:
    '"{{name}}" verwijderen? Dit kan niet ongedaan worden gemaakt.',
  ledgerDeleteFileConfirm: "Verwijderen",
  ledgerDeleteFileIncludedMessage:
    "“{{name}}” wordt ingesloten door {{includers}}. De include verwijderen en het bestand wissen? Dit kan niet ongedaan worden gemaakt.",
  ledgerDeleteFileRemoveInclude: "Include verwijderen en wissen",
  ledgerDeleteFileSuccess: "{{name}} verwijderd",
  ledgerDeleteFileFailed: "Verwijderen van bestand mislukt",
  ledgerDeleteFileChanged:
    "Dit bestand is elders gewijzigd. De lijst is vernieuwd; probeer het opnieuw.",
  ledgerMainFileProtected: "main.bean kan niet worden verwijderd",
  // ledger file editor
  ledgerEditorSave: "Opslaan",
  ledgerEditorSaving: "Opslaan…",
  ledgerEditorLoading: "Laden…",
  ledgerEditorSaveSuccess: "Bestand opgeslagen",
  ledgerEditorSaveFailed: "Opslaan mislukt",
  ledgerEditorSaveLeftErrorsTitle:
    "Opgeslagen, met een nieuwe fout in het grootboek",
  ledgerEditorSaveLeftErrors:
    "Het bestand is opgeslagen, maar je grootboek heeft nu een fout die het eerst niet had: {{error}}",
  ledgerEditorViewErrors: "Fouten bekijken",
  ledgerEditorLoadFailed: "Laden van bestand mislukt",
  ledgerEditorFileUnavailable: "Dit bestand staat niet meer in het grootboek.",
  ledgerEditorBackToFiles: "Terug naar bestanden",
  ledgerEditorUnsavedTitle: "Niet-opgeslagen wijzigingen",
  ledgerEditorUnsavedMessage: "Je wijzigingen verwerpen?",
  ledgerEditorDiscardChanges: "Verwerpen",
  ledgerEditorConflictTitle: "Bestand gewijzigd",
  ledgerEditorConflictMessage:
    "Dit bestand is extern gewijzigd. Je tekst eroverheen opslaan, of je tekst kopiëren en de nieuwe versie laden?",
  ledgerEditorOverwrite: "Overschrijven",
  ledgerEditorCopyReload: "Kopiëren en herladen",
  ledgerEditorOverwriteTitle: "Externe wijzigingen overschrijven?",
  ledgerEditorOverwriteMessage:
    "Je tekst vervangt de elders opgeslagen versie. Die wijzigingen gaan verloren.",
  ledgerEditorFileGoneTitle: "Bestand verwijderd",
  ledgerEditorFileGoneMessage:
    "Dit bestand is elders verwijderd of verplaatst en kan niet worden opgeslagen. Je tekst staat er nog: kopieer hem of sla hem op als nieuw bestand op hetzelfde pad.",
  ledgerEditorRecreate: "Opslaan als nieuw bestand",
  ledgerEditorSaveFailedHint:
    "Je tekst staat er nog. Probeer het zo meteen opnieuw.",
  ledgerEditorAccessRemoved:
    "Je kunt dit grootboek niet meer bewerken. Je tekst staat er nog: kopieer hem om hem te bewaren.",
  ledgerEditorAccessUnread:
    "Kon niet controleren of je dit grootboek kunt bewerken.",
  ledgerEditorCopyFailed:
    "Je tekst kon niet worden gekopieerd, dus het bestand is niet herladen.",
  ledgerEditorReload: "Herladen",
  ledgerEditorKeepEditing: "Doorgaan met bewerken",
  keyboardAccessoryInsert: "{{symbol}} invoegen",
  keyboardInsertDate: "Datum van vandaag invoegen",
  keyboardInsertCleared: "Vlag voor afgeletterd invoegen",
  keyboardInsertPending: "Vlag voor in behandeling invoegen",
  keyboardInsertQuotes: "Aanhalingstekens invoegen",
  keyboardInsertColon: "Dubbele punt invoegen",
  keyboardInsertTab: "Tab invoegen",
  keyboardInsertMinus: "Min invoegen",
  keyboardInsertTag: "Tag invoegen",
  keyboardInsertLink: "Link invoegen",
  keyboardAccessoryDismiss: "Toetsenbord verbergen",
  ledgerEditorErrorLine: "regel {{line}}",
  ledgerEditorJumpToLine: "Ga naar regel {{line}}",
  ledgerEditorErrorCount: {
    one: "{{count}} fout",
    other: "{{count}} fouten",
  },
  // budget — dated spending/income targets per account, stored as
  // `custom "budget"` directives. Copy mirrors the dashboard's page.budget.*
  // namespace so the two clients speak the same language.
  budgetActual: "Werkelijk",
  budgetVariance: "Verschil",
  budgetAboveTarget: "Boven doel",
  budgetBelowTarget: "Onder doel",
  budgetOnTarget: "Op doel",
  budgetInProgress: "Loopt",
  budgetHistoryCount: {
    one: "{{count}} regel",
    other: "{{count}} regels",
  },
  budgetNoBudgetsFound: "Geen budgetten gevonden",
  budgetNoBudgetsFoundDescription:
    "Stel voor een inkomsten- of uitgavenrekening een doel in om te gaan volgen.",
  budgetEmptyStateCta: "Je eerste budget toevoegen",
  budgetPanelEmpty: "Stel een doel in voor inkomsten of uitgaven",
  budgetPanelEmptyGuest: "Meld je aan om uitgavendoelen in te stellen",
  budgetPanelEmptyReader: "Dit grootboek heeft geen budgetten",
  budgetNoBudgetsFoundReader:
    "In dit grootboek zijn geen uitgavendoelen ingesteld.",
  ledgerEmptyHintReader: "Trek omlaag om te vernieuwen.",
  budgetPanelRowValue:
    "{{actual}} van {{budget}}, {{percent}}% gebruikt, {{status}}",
  budgetPanelRowValueIncome:
    "{{actual}} van {{budget}} doel, {{percent}}% bereikt, {{status}}",
  budgetPanelRowValueNoBudget: "{{actual}} van {{budget}}, {{status}}",
  budgetPercentUsed: "{{percent}}% gebruikt",
  budgetPercentReached: "{{percent}}% bereikt",
  budgetStartsOn: "Begint op {{date}}",
  budgetLoadFailed: "Budgetten konden niet worden geladen",
  budgetIntervalDaily: "Dagelijks",
  budgetIntervalWeekly: "Wekelijks",
  budgetIntervalMonthly: "Maandelijks",
  budgetIntervalQuarterly: "Per kwartaal",
  budgetIntervalYearly: "Jaarlijks",
  budgetIntervalFiscalYear: "Per boekjaar",
  budgetIntervalFiscalQuarter: "Per boekjaarkwartaal",
  budgetIntervalAdjDaily: "dagelijkse",
  budgetIntervalAdjWeekly: "wekelijkse",
  budgetIntervalAdjMonthly: "maandelijkse",
  budgetIntervalAdjQuarterly: "driemaandelijkse",
  budgetIntervalAdjYearly: "jaarlijkse",
  budgetIntervalAdjFiscalYear: "op het boekjaar gebaseerde",
  budgetIntervalAdjFiscalQuarter: "op het boekjaarkwartaal gebaseerde",
  // add / update budget
  budgetAdd: "Budget toevoegen",
  budgetUpdate: "Budget bijwerken",
  budgetAccountPlaceholder: "Expenses:Groceries",
  budgetAccountNotSelected: "Geen rekening gekozen",
  budgetReplacesCurrent: "Vervangt het huidige budget van deze rekening.",
  budgetAccountsOnly:
    "Budgetten gelden alleen voor inkomsten- en uitgavenrekeningen.",
  budgetAccountHelp:
    "Budgetten gelden voor één rekening. Een nieuwere regel voor dezelfde rekening en valuta geldt vanaf de datum.",
  budgetInterval: "Interval",
  budgetIntervalNotWritable:
    "De app kan geen budget per boekjaar of boekjaarkwartaal opslaan. Kies een ander interval om dit budget bij te werken.",
  budgetCurrencyNotAllowed:
    "{{name}} is alleen geopend voor {{currencies}}, dus het grootboek weigert {{currency}}.",
  budgetSelectInterval: "Interval selecteren",
  budgetAmount: "Bedrag",
  budgetAmountInvalid: "Voer een getal in, zoals 500 of 49.99.",
  budgetSaveFailed: "Budget kon niet worden opgeslagen",
  // delete
  budgetDelete: "Verwijderen",
  budgetUpdateNamed: "Budget voor {{account}} bijwerken, {{currency}}",
  budgetDeleteNamed: "Budgetregel van {{date}} verwijderen, {{amount}}",
  budgetDeleteTitle: "Budget verwijderen",
  budgetDeleteMessage:
    "Het {{interval}} budget van {{amount}} voor {{account}} met ingang van {{date}} verwijderen? Dit verwijdert één regel en kan niet ongedaan worden gemaakt.",
  budgetDeleteFailed: "Budget kon niet worden verwijderd",
  budgetDeleteChanged:
    "Deze budgetregel is elders gewijzigd. De geschiedenis is vernieuwd; probeer het opnieuw.",

  // The month's AI allowance is spent (receipt capture)
  agentQuotaBody:
    "Je AI-tegoed van deze maand is op. Het wordt volgende maand hersteld.",

  createLedgerTitle: "Nieuw grootboek",
  createLedgerSubmit: "Maken",
  createLedgerName: "Naam",
  createLedgerNamePlaceholder: "my-book",
  createLedgerNameRequired: "Voer een grootboeknaam in.",
  createLedgerNameMaxLength: "De naam mag maximaal 100 tekens zijn.",
  createLedgerDescriptionMaxLength:
    "De beschrijving mag maximaal 2048 tekens bevatten.",
  createLedgerNameInvalid:
    "Gebruik minstens één Latijnse letter (A–Z) of één cijfer (0–9): de naam wordt onderdeel van het webadres van het grootboek.",
  createLedgerNameConflict: "Er bestaat al een grootboek met deze naam.",
  createLedgerNameReserved:
    "Die naam hoorde bij een hernoemd grootboek en verwijst er nog naar door. Kies een andere naam.",
  createLedgerCreated: "{{name}} aangemaakt",
  createLedgerSlugPreview: "Wordt aangemaakt als {{slug}}",
  createLedgerDescription: "Beschrijving",
  createLedgerDescriptionPlaceholder: "Optioneel",
  createLedgerPrivate: "Privé",
  createLedgerTemplate: "Sjabloon",
  createLedgerTemplateStarter: "Start",
  createLedgerTemplateStarterHint:
    "Leeg grootboek met een standaard rekeningschema.",
  createLedgerTemplateSample: "Voorbeeld",
  createLedgerTemplateSampleHint:
    "Voorbeeldtransacties om de app te verkennen.",
  createLedgerCurrency: "Valuta",
  createLedgerCurrencyHint:
    "De valuta waarin je boeken rapporteren. Rekeningen kunnen ook andere valuta bevatten.",
  createLedgerCurrencyInvalid: "Kies een valutacode zoals USD of EUR.",
  createLedgerCurrencyUnsupported:
    "Deze server kan nog geen valuta instellen. Kies USD of werk de server bij.",
  ledgerOwnerLimitReached:
    "Dit grootboek heeft de limiet van {{limit}} boekingen van de eigenaar bereikt. Alleen de eigenaar kan die verhogen.",
  ledgerOwnLimitReached:
    "Dit grootboek heeft de limiet van {{limit}} boekingen van je abonnement bereikt.",
  ledgerOwnerSizeLimitReached:
    "Door deze wijziging zou het grootboek {{size}} worden, boven de groottelimiet van {{limit}} van de eigenaar. Bestanden of boekingen verwijderen maakt ruimte vrij. Alleen de eigenaar kan de limiet verhogen.",
  ledgerOwnSizeLimitReached:
    "Door deze wijziging zou het grootboek {{size}} worden, boven de groottelimiet van {{limit}} van je abonnement. Bestanden of boekingen verwijderen maakt ruimte vrij.",
  createLedgerPlanLimit:
    "Je hebt de grootboeklimiet van je abonnement {{plan}} bereikt ({{limit}}).",
  createLedgerTierLimit:
    "De grootboeklimiet is bereikt. Er kan geen nieuw grootboek worden aangemaakt.",
  createLedgerGenericError:
    "Kon het grootboek niet maken. Probeer het opnieuw.",
  createLedgerUnconfirmed:
    "De server heeft het nieuwe grootboek niet bevestigd. Tik opnieuw op Maken; het wordt niet twee keer gemaakt.",
  createLedgerDrawerRow: "Nieuw grootboek",
  createLedgerEmptyTitle: "Nog geen grootboeken",
  createLedgerEmptyBody: "Maak een grootboek of ontdek openbare voorbeelden.",
  createLedgerEmptyCreate: "Maken",
  createLedgerEmptyDiscover: "Ontdekken",
  ledgerGuardTitle: "Geen grootboek geselecteerd",
  ledgerGuardMessage: "Maak een grootboek of ontdek er een om door te gaan.",
  removePosting: "Boeking verwijderen",
  toggleAmountSign: "Teken van bedrag wisselen",
  postingSignToggle: "Teken voor {{account}}",
  signPlus: "Plus",
  signMinus: "Min",
  incomeExpenseChartSummary: {
    one: "Inkomsten en uitgaven over {{count}} maand. Inkomsten {{income}}, uitgaven {{expense}}, netto {{net}}.",
    other:
      "Inkomsten en uitgaven over {{count}} maanden. Inkomsten {{income}}, uitgaven {{expense}}, netto {{net}}.",
  },
  cashFlowChartSummary:
    "Kasstroom van inkomsten naar uitgaven. Inkomsten {{income}}, uitgaven {{expenses}}.",
  cashFlowChartSummaryWithSavings:
    "Kasstroom van inkomsten naar uitgaven. Inkomsten {{income}}, uitgaven {{expenses}}, spaargeld {{savings}}.",
  cashFlowChartSummaryWithShortfall:
    "Kasstroom van inkomsten naar uitgaven. Inkomsten {{income}}, uitgaven {{expenses}}, uit spaargeld {{shortfall}}.",
  sankeyIncomeNodeLabel: "{{name}} (inkomsten)",
  sankeyExpensesNodeLabel: "{{name}} (uitgaven)",
  ledgerNavigateUp: "Eén map omhoog",
  ledgerNavigateUpTo: "Omhoog naar {{folder}}",
  openLedgerDrawer: "Menu openen",
  back: "Terug",
  postingAmountLabel: "Bedrag voor {{account}}",
  postingNumber: "Boekingsregel {{number}}",
  postingAmountHint:
    "Voer het bedrag in. Gebruik de tekenknop om tussen positief en negatief te wisselen.",
  expandAccount: "{{account}} uitklappen",
  collapseAccount: "{{account}} inklappen",
  breakdownRowShareSpending: "{{amount}}, {{percent}}% van de uitgaven",
  breakdownRowShareEarnings: "{{amount}}, {{percent}}% van de inkomsten",
  budgetChartSummary: {
    one: "Budget versus werkelijk voor {{span}}. Werkelijk {{actual}} van {{budget}} begroot over {{count}} periode, {{missed}}.",
    other:
      "Budget versus werkelijk voor {{span}}. Werkelijk {{actual}} van {{budget}} begroot over {{count}} periodes, {{missed}}.",
  },
  budgetSummaryOverTarget: "{{count}} boven het doel",
  budgetSummaryBelowTarget: "{{count}} onder het doel",
  feedSourceLedger: "Grootboek",
  feedSourceBlog: "Blog",
  feedSourceRelease: "Uitgave",
  reportsThroughLatestMonth:
    "Weergegeven tot en met {{month}}, de laatste maand met boekingen.",
  merchantTotalAtRates: "{{amount}} tegen de geboekte koersen",
  merchantScheduledTotal: "{{amount}} gepland",
  merchantTotalAsPaid: "{{amount}} zoals betaald",
  feedCommittedTo: "Commit in {{ledger}}",
  feedCreatedLedger: "Grootboek {{ledger}} aangemaakt",
  feedPushCommits: {
    one: "{{count}} commit",
    other: "{{count}} commits",
  },
  profile: "Profiel",
  signedInAs: "Ingelogd als {{name}}, {{email}}",
  openSettings: "Opent de instellingen",
  profileFirstName: "Voornaam",
  profileLastName: "Achternaam",
  profileUsername: "Gebruikersnaam",
  profileUsernameHint:
    "De webadressen van je grootboeken beginnen met je gebruikersnaam, dus als je die wijzigt, veranderen ze mee.",
  profileUsernameRequired: "Voer een gebruikersnaam in",
  profileNameTooLong: "Maximaal 100 tekens.",
  profileUsernameRule:
    "Gebruik 1–20 tekens: kleine letters a–z en cijfers 0–9, met alleen daartussen losse underscores.",
  profileUsernameReserved:
    "Die gebruikersnaam is gereserveerd. Kies een andere.",
  profileUsernameTaken: "Die gebruikersnaam is al in gebruik",
  profileEmail: "E-mail",
  profileEmailReadOnly: "Je e-mailadres kan hier niet worden gewijzigd",
  profileNotSet: "Niet ingesteld",
  profilePhotoFromGravatar: "Foto van Gravatar",
  profileAddGravatar: "Voeg een foto toe op Gravatar",
  profileUpdated: "Profiel bijgewerkt",
  multiplePostings: "Meerdere boekingen",
};
