import { en } from "./en";
import type { Translations } from "../common/translation-types";

export const de: Translations = {
  ...en,
  guestTryExample: "Beispiel ausprobieren",
  guestChooseExample: "Beispiel auswählen",
  guestReadOnly: "Schreibgeschütztes Beispiel",
  guestSignInHint: "Öffnet die Anmeldung",
  guestReadOnlyEditor:
    "Beispiel nur zum Lesen. Melden Sie sich an, um Ihr eigenes Hauptbuch zu bearbeiten.",
  guestExit: "Beispiele verlassen",
  guestIntroduction:
    "Entdecken Sie echte Berichte ohne Konto. Diese Bücher sind schreibgeschützt.",
  guestExample0: "Alltagsfinanzen",
  guestExample1: "Unternehmensfinanzen",
  guestExample2: "Kryptoportfolio",
  guestExampleDescription0: "Einnahmen, Ausgaben, Ersparnisse und Anlagen.",
  guestExampleDescription1: "Die öffentlichen Finanzberichte von NVIDIA.",
  guestExampleDescription2: "Digitale Vermögenswerte, Preise und Marktwerte.",
  guestConnectionError:
    "Dieses Beispiel konnte nicht geladen werden. Prüfen Sie die Verbindung und versuchen Sie es erneut.",
  guestUnavailable:
    "Dieses Beispiel ist nicht mehr öffentlich oder verfügbar. Wählen Sie ein anderes Beispiel.",
  guestNoExamples:
    "Auf diesem Server sind keine öffentlichen Beispiele verfügbar. Versuchen Sie es erneut oder wählen Sie auf dem Willkommensbildschirm einen anderen Server.",
  discoveryTitle: "Bücher durchsuchen",
  discoveryTab_yours: "Ihre Bücher",
  discoveryTab_starred: "Favoriten",
  discoveryTab_explore: "Entdecken",
  discoverySearch: "Bücher suchen",
  discoveryClear: "Suche löschen",
  clearSearch: "Suche löschen",
  discoveryOpen: "{{name}} öffnen",
  discoveryStar: "{{name}} als Favorit speichern",
  discoveryUnstar: "{{name}} aus Favoriten entfernen",
  discoveryPrivate: "Privat",
  discoveryPublic: "Öffentlich",
  discoveryCurrent: "Aktuell",
  discoveryLoading: "Bücher werden geladen…",
  discoveryLoadMore: "Mehr laden",
  discoveryRetry: "Erneut versuchen",
  discoveryNoMatches: "Keine Bücher entsprechen Ihrer Suche.",
  discoveryEmpty_yours:
    "Ihre Bücher erscheinen hier. Entdecken Sie öffentliche Bücher für den Einstieg.",
  discoveryEmpty_starred:
    "Speichern Sie ein Buch als Favorit, um es hier wiederzufinden.",
  discoveryEmpty_explore: "Keine öffentlichen Bücher gefunden.",
  discoveryLoadError:
    "Bücher konnten nicht geladen werden. Versuchen Sie es erneut.",
  discoveryActionError:
    "Die Aktion konnte nicht abgeschlossen werden. Prüfen Sie die Verbindung und den Zugriff auf das Buch und versuchen Sie es erneut.",
  ledgerReadOnly:
    "Dieses Buch ist schreibgeschützt. Wählen Sie ein Buch, das Sie bearbeiten können.",
  formLedgerNotSelected:
    "Dieses Formular gehört zu einem Buch, das nicht ausgewählt ist.",
  ledgerGoneTitle: "Dieses Buch ist nicht mehr verfügbar",
  ledgerGoneMessage:
    "Es wurde gelöscht, umbenannt oder nicht mehr freigegeben. Wählen Sie ein anderes Buch, um fortzufahren.",
  ledgerEditorNotUtf8:
    "Diese Datei ist kein UTF-8-Text. Eine Bearbeitung hier würde einige Zeichen verändern, daher wird sie schreibgeschützt geöffnet. Bearbeiten Sie sie am Computer.",
  ledgerEditorTooLarge:
    "Diese Datei ist zu groß, um sie auf dem Telefon zu öffnen, daher ist sie schreibgeschützt. Bearbeiten Sie sie auf einem Computer.",
  ledgerEditorTooLargeToEdit:
    "Diese Datei ist größer als 1 MiB und lässt sich vom Telefon aus nicht speichern, daher ist sie schreibgeschützt. Bearbeiten Sie sie im Web oder mit der CLI.",

  // bottom tab bar
  home: "Startseite",
  ledger: "Hauptbuch",
  files: "Dateien",
  journal: "Journal",
  settings: "Einstellungen",
  merchants: "Händler",
  openInBrowser: "Im Browser öffnen",
  shareLink: "Link teilen",
  copyLink: "Link kopieren",
  drawerCurrentLedger: "Aktuelles Buch",
  drawerNew: "Neu",
  drawerLedgerActions: "Aktionen für {{name}}",
  drawerPrivateLinkHint:
    "Empfänger benötigen Zugriff, um diesen Link zu öffnen.",
  drawerPublicLinkHint: "Jeder mit dem Link kann dieses Buch ansehen.",
  merchantsSearchPlaceholder: {
    one: "{{count}} Händler suchen…",
    other: "{{count}} Händler suchen…",
  },
  merchantsTransactionCount: {
    one: "{{count}} Transaktion",
    other: "{{count}} Transaktionen",
  },
  merchantsEmptyTitle: "Noch keine Händler",
  merchantsEmptyMessage:
    "Zahlungsempfänger aus Ihren Transaktionen erscheinen hier als durchsuchbares Verzeichnis.",
  merchantsNoSearchResults: "Keine Händler entsprechen Ihrer Suche.",
  merchantsLoadError: "Händler konnten nicht geladen werden",
  merchantsSortByCount: "Nach Transaktionsanzahl sortieren",
  merchantsSortAlphabetical: "Alphabetisch sortieren",
  merchantsRecurringSection: "Wiederkehrend",
  merchantsAllSection: "Alle Händler",
  merchantsRecurringBadge: "Wiederkehrend",
  merchantsCadenceWeekly: "Wöchentlich",
  merchantsCadenceBiweekly: "Alle 2 Wochen",
  merchantsCadenceSemimonthly: "Zweimal im Monat",
  merchantsCadenceMonthly: "Monatlich",
  merchantsCadenceBimonthly: "Alle 2 Monate",
  merchantsCadenceQuarterly: "Vierteljährlich",
  merchantsCadenceSemiannual: "Alle 6 Monate",
  merchantsCadenceYearly: "Jährlich",
  merchantsCadenceIrregular: "Unregelmäßig",
  merchantsCadenceUnknown: "Zu wenig Verlauf",
  merchantsCadenceInactive: "Keine aktuellen Zahlungen",
  merchantsNextExpected: "Nächste {{date}}",
  merchantsDueOn: "Fällig am {{date}}",
  merchantsOverdue: "Überfällig",
  merchantsLastPaid: "Zuletzt bezahlt {{date}}",
  merchantsScheduled: "Geplant für {{date}}",
  merchantsTypicalApprox: "etwa {{amount}}",
  merchantsRecurringToggle: "Wiederkehrend",
  merchantsRecurringToggleHelper:
    "Ob dieser Händler als wiederkehrend gilt. Manuelle Wahl schlägt die Erkennung und bleibt auf diesem Gerät.",
  merchantDetailDateRange: "{{first}} – {{last}}",
  merchantDetailLoadError: "Händler konnte nicht geladen werden",
  merchantDetailEmptyTitle: "Keine Transaktionen",
  merchantDetailEmptyMessage:
    "Keine Transaktionen stimmen genau mit diesem Händler überein.",
  merchantDetailLoadingMore: "Mehr laden…",
  // mine
  reviewApp: "Gefällt es Ihnen? Hinterlassen Sie eine Bewertung :)",
  helpCenter: "Hilfezentrum",
  currentLanguage: "Sprache",
  currentVersion: "Version",
  theme: "Design",
  themeLight: "Hell",
  themeDark: "Dunkel",
  themeSystem: "System",
  // layout direction — only a switch that crosses it costs a restart
  restartForLayoutTitle: "Zum Ändern des Layouts neu starten",
  restartForLayoutMessage:
    "{{language}} wird in die andere Richtung gelesen, daher muss Beancount neu starten, um sich korrekt anzuordnen. Wenn Sie das überspringen, wechselt die Sprache sofort — das Layout folgt beim nächsten Öffnen der App.",
  restartNow: "Jetzt neu starten",
  // logout alert
  logoutAlertMsg: "Sind Sie sicher, dass Sie sich abmelden möchten?",
  logoutAlertCancel: "Abbrechen",
  logoutAlertConfirm: "Abmelden",
  logout: "Abmelden",
  // Offline / stale cache
  staleDataNotice: "Zwischengespeicherte Zahlen — möglicherweise veraltet",
  // delete account alert
  deleteAccountAlertMsg:
    "Sind Sie sicher, dass Sie Ihr Konto löschen möchten? Diese Aktion kann nicht rückgängig gemacht werden und löscht alle Ihre Daten dauerhaft.",
  deleteAccountAlertCancel: "Abbrechen",
  deleteAccountAlertConfirm: "Konto löschen",
  deleteAccount: "Konto löschen",
  deleteAccountDescription: "Konto und Daten dauerhaft entfernen",
  ledgers: "Hauptbücher",
  deleteAccountConfirmTitle: "Kontolöschung bestätigen",
  deleteAccountConfirmMessage:
    'Bitte geben Sie "sudo delete my account" ein, um zu bestätigen:',
  deleteAccountConfirmPhrase: "sudo delete my account",
  deleteAccountConfirmMismatch:
    "Geben Sie den Satz genau so ein, wie er angezeigt wird.",
  deleteAccountConfirmPlaceholder: "Geben Sie die Phrase hier ein",
  deleteAccountSuccess: "Konto gelöscht",
  deleteAccountFailed:
    "Das Konto konnte nicht gelöscht werden. Bitte versuchen Sie es erneut.",
  deleteAccountInProgress: "Konto wird gelöscht…",
  deleteAccountAppStoreTitle: "Ihr App Store-Abo wird weiter abgerechnet",
  deleteAccountAppStoreMessage:
    "Das Löschen Ihres Kontos kündigt es nicht. Apple belastet Sie weiter, bis Sie das Abo in den Abo-Einstellungen Ihres Apple Accounts kündigen.",
  deleteAccountAppStoreContinue: "Fortfahren",
  // settings sections
  appSettings: "App-Einstellungen",
  accountSettings: "Konto",
  plan: "Plan",
  planFree: "Kostenloser Plan",
  planPremium: "Premium",
  planGrowth: "Wachstum",
  planOrganization: "Organisation",
  planEnterprise: "Unternehmen",
  planMonthly: "Monatlich",
  planYearly: "Jährlich",
  planRenewsOn: "Verlängert sich am {{date}}",
  planEndsOn: "Endet am {{date}}",
  planChangesOn: "Ändert sich am {{date}}",
  planChangesToOn: "Wechselt am {{date}} zu {{plan}}",
  planPaymentFailed: "Verlängerungszahlung fehlgeschlagen",
  planStartsOn: "Beginnt am {{date}}",
  planDeferredStartAppStore:
    "Ihr App-Store-Plan endet am {{date}}. Dieser Plan beginnt dann.",
  planDeferredStartGooglePlay:
    "Ihr Google-Play-Plan endet am {{date}}. Dieser Plan beginnt dann.",
  planBilledByStripe: "Abrechnung über Stripe",
  planBilledByAppStore: "Abrechnung über den App Store",
  planBilledByGooglePlay: "Abrechnung über Google Play",
  planManagedOnIos: "Verwaltung auf iPhone oder iPad",
  planManagedOnAndroid: "Verwaltung auf einem Android-Gerät",
  planSheetHeading: "Plan auswählen",
  planRowLedgers: "Hauptbücher",
  planRowCollaborators: "Mitwirkende pro Hauptbuch",
  planRowEntries: "Einträge pro Hauptbuch",
  planRowLedgerSize: "Größe pro Hauptbuch",
  planRowAiTokens: "KI-Assistent-Tokens pro Monat",
  planUnlimited: "Unbegrenzt",
  planPricePerMonth: "{{price}} pro Monat",
  planPricePerYear: "{{price}} pro Jahr",
  planRenewalAppStore:
    "Pläne verlängern sich automatisch zum angezeigten Preis, monatlich oder jährlich, bis Sie kündigen. Ihr Apple Account wird belastet, wenn Sie den Kauf bestätigen, und erneut innerhalb von 24 Stunden vor dem Ende jedes Zeitraums. Um die nächste Verlängerung zu verhindern, kündigen Sie mindestens 24 Stunden vor dem Ende des Zeitraums in den Abo-Einstellungen Ihres Apple Accounts.",
  planRenewalGooglePlay:
    "Pläne verlängern sich automatisch zum angezeigten Preis, monatlich oder jährlich, bis Sie kündigen. Ihr Google Play-Konto wird belastet, wenn Sie den Kauf bestätigen, und erneut zu Beginn jedes Zeitraums. Sie können jederzeit in den Abos von Google Play kündigen. Der Plan bleibt bis zum Ende des bezahlten Zeitraums bestehen.",
  planTermsOfUse: "Nutzungsbedingungen",
  planPrivacyPolicy: "Datenschutzerklärung",
  planManageSubscription: "Abo verwalten",
  planRequestRefund: "Rückerstattung anfordern",
  planStoreActionFailed:
    "Der Store konnte nicht geöffnet werden. Bitte erneut versuchen.",
  planSubscribe: "Abonnieren",
  planChangeToThis: "Zu diesem Plan wechseln",
  planSeePlans: "Pläne ansehen",
  planOverlapAppStore:
    "Ihr aktueller Plan läuft bis zum {{date}} weiter, und der App Store belastet Sie heute.",
  planOverlapGooglePlay:
    "Ihr aktueller Plan läuft bis zum {{date}} weiter, und Google Play belastet Sie heute.",
  planPurchaseDone: "Ihr Plan ist aktiv.",
  planChangeScheduled:
    "Ihre Planänderung ist gespeichert. Sie tritt in Kraft, sobald der Store sie übernimmt.",
  planChangeAtRenewal:
    "Ihre Planänderung ist gespeichert. Sie tritt mit der nächsten Verlängerung in Kraft.",
  planPurchaseWaiting:
    "Dieser Kauf wartet auf Genehmigung oder Zahlung. Ihr Plan beginnt, sobald der Store ihn abschließt.",
  planPurchaseOwnedElsewhere:
    "Dieser Kauf gehört zu einem anderen Beancount-Konto, {{email}}. Melden Sie sich mit diesem Konto an, um ihn zu nutzen, oder schreiben Sie an support@beancount.io.",
  planPurchaseOwnedElsewhereUnnamed:
    "Dieser Kauf gehört zu einem anderen Beancount-Konto. Melden Sie sich mit diesem Konto an, um ihn zu nutzen, oder schreiben Sie an support@beancount.io.",
  planPurchaseInvalid:
    "Der Kauf im Store konnte nicht bestätigt werden. Falls Ihnen etwas berechnet wurde, schreiben Sie an support@beancount.io.",
  planPurchaseNotConfirmed:
    "Ihr Kauf konnte noch nicht bestätigt werden. Die App versucht es beim nächsten Öffnen erneut.",
  planPurchaseFailed:
    "Der Kauf wurde nicht abgeschlossen. Bitte erneut versuchen.",
  planRestorePurchases: "Käufe wiederherstellen",
  planRestoreNothing: "Es gibt kein Abo, das wiederhergestellt werden kann.",
  planRestoreFailed:
    "Ihre Käufe konnten nicht wiederhergestellt werden. Bitte versuchen Sie es erneut.",
  planBillingGraceAppStore:
    "Der App Store konnte Ihren Plan nicht verlängern. Er bleibt aktiv, während die Zahlung erneut versucht wird. Aktualisieren Sie Ihre Zahlungsmethode, um ihn zu behalten.",
  planBillingGraceGooglePlay:
    "Google Play konnte Ihren Plan nicht verlängern. Er bleibt aktiv, während die Zahlung erneut versucht wird. Aktualisieren Sie Ihre Zahlungsmethode, um ihn zu behalten.",
  planBillingHoldAppStore:
    "Der App Store konnte Ihre Zahlung nicht einziehen, daher ist Ihr Plan pausiert. Aktualisieren Sie Ihre Zahlungsmethode, um ihn wiederherzustellen.",
  planBillingHoldGooglePlay:
    "Google Play konnte Ihre Zahlung nicht einziehen, daher ist Ihr Plan zurückgestellt. Aktualisieren Sie Ihre Zahlungsmethode, um ihn wiederherzustellen.",
  planPaysTwiceAppStore:
    "Sie zahlen doppelt: über Stripe und den App Store. Den App-Store-Plan können Sie hier kündigen.",
  planPaysTwiceAppStoreOnAndroid:
    "Sie zahlen doppelt: über Stripe und den App Store. Der App-Store-Plan wird auf iPhone oder iPad verwaltet.",
  planPaysTwiceGooglePlay:
    "Sie zahlen doppelt: über Stripe und Google Play. Den Google-Play-Plan können Sie hier kündigen.",
  planPaysTwiceGooglePlayOnIos:
    "Sie zahlen doppelt: über Stripe und Google Play. Der Google-Play-Plan wird auf einem Android-Gerät verwaltet.",
  planPaysTwiceStoresOnIos:
    "Sie zahlen doppelt: über den App Store und Google Play. Den App-Store-Plan können Sie hier kündigen. Der Google-Play-Plan wird auf einem Android-Gerät verwaltet.",
  planPaysTwiceStoresOnAndroid:
    "Sie zahlen doppelt: über den App Store und Google Play. Den Google-Play-Plan können Sie hier kündigen. Der App-Store-Plan wird auf iPhone oder iPad verwaltet.",
  planChangeOtherGoogleAccount:
    "Dieser Plan wurde mit einem anderen Google-Konto gekauft. Ändern Sie ihn mit diesem Konto in Google Play.",
  supportSettings: "Support",
  signIn: "Anmelden",
  sessionEndedNotice:
    "Ihre Sitzung ist abgelaufen. Melden Sie sich erneut an, um fortzufahren.",
  signUp: "Registrieren",
  serverSettings: "Servereinstellungen",
  serverSettingsDescription:
    "Verbinden Sie sich mit einem kompatiblen Beancount.io-Server. Verwenden Sie nur einen Server, dem Sie vertrauen; er erhält Ihre Anmeldedaten.",
  serverUrl: "Server-URL",
  serverUrlHelper:
    "Geben Sie die Basis-URL ein, zum Beispiel https://ledger.example.com/. Außerhalb der lokalen Entwicklung ist HTTPS erforderlich.",
  serverUrlEmpty: "Geben Sie eine Server-URL ein.",
  serverUrlInvalid: "Geben Sie eine vollständige HTTP- oder HTTPS-URL ein.",
  serverUrlCredentials:
    "Server-URLs dürfen keinen Benutzernamen oder kein Passwort enthalten.",
  serverUrlQuery:
    "Server-URLs dürfen keine Abfrage oder kein Fragment enthalten.",
  serverUrlInsecure:
    "Verwenden Sie HTTPS. HTTP ist nur für localhost in Entwicklungs-Builds verfügbar.",
  testConnection: "Verbindung testen",
  serverConnectionSuccess:
    "Mit einem kompatiblen Beancount.io-Server verbunden.",
  serverConnectionTimeout: "Der Server hat nicht rechtzeitig geantwortet.",
  serverConnectionUnreachable: "Dieser Server ist nicht erreichbar.",
  serverConnectionIncompatible:
    "Dieser Server stellt die erforderliche Beancount.io-API nicht bereit.",
  serverConnectionOlder:
    "Dieser Server ist älter als die App. Sie können sich verbinden, aber einige Funktionen funktionieren eventuell nicht.",
  serverConnectionNotConfigured:
    "Dieser Server ist noch nicht für die Anmeldung eingerichtet.",
  serverConnectionMismatch:
    "Diese Adresse stimmt nicht mit der vom Server gemeldeten überein. Öffnen Sie die Servereinstellungen und testen Sie die Verbindung.",
  serverConnectionCanonical: "Dieser Server meldet sich als {{url}}.",
  serverUseCanonical: "Diese Adresse verwenden",
  serverConnectionAdvisory:
    "Sie können diese URL trotzdem speichern und sich anmelden, wenn der Server verfügbar ist.",
  restoreDefaultServer: "Beancount.io-Standard wiederherstellen",
  backToSignIn: "Zurück zur Anmeldung",
  signInFailed:
    "Die Anmeldung konnte nicht abgeschlossen werden. Bitte versuchen Sie es erneut.",
  signUpFailed:
    "Die Registrierung konnte nicht abgeschlossen werden. Bitte versuchen Sie es erneut.",
  addTransaction: "Transaktion hinzufügen",
  assets: "Vermögen",
  expenses: "Ausgaben",
  income: "Einnahmen",
  quickAdd: "Schnell hinzufügen",
  enterNewTransaction: "Neue Transaktion erfassen",
  multiPostingsTitle: "Neue Transaktion",
  addPosting: "Buchung hinzufügen",
  remainderLabel: "Restbetrag",
  autoLabel: "auto",
  postingAccount: "Konto wählen",
  multiPostingsInvalidBalance: "Die Buchungen müssen in Summe null ergeben",
  multiPostingsMissingAccount: "Jede Buchung braucht ein Konto",
  multiPostingsZeroAmount: "Jede Buchung braucht einen Betrag ungleich null",
  multiPostingsAmountFormat:
    "Verwenden Sie Ziffern und einen Dezimalpunkt, z. B. 1234.56",
  amountAmbiguous: "Welchen Betrag meinen Sie mit „{{text}}“?",
  amountRecordedAs: "Wird als {{value}} gebucht",
  accountPicker: "Kontoauswahl",
  accountPickerSearchPlaceholder: "Konten suchen",
  accountPickerRecent: "Zuletzt verwendet",
  accountPickerAllTab: "Alle",
  accountPickerNoResults: "Keine passenden Konten",
  accountPickerCreate: "„%{name}“ erstellen",
  accountPickerClosedOn: "{{name}} wurde am {{date}} geschlossen",
  accountPickerOpensOn:
    "{{name}} wird am {{date}} eröffnet. Ändern Sie das Datum, um es zu verwenden.",
  accountPickerOpenLater:
    "Ihre Konten werden am {{date}} eröffnet. Ändern Sie das Datum, um sie zu verwenden.",
  accountPickerNoAccounts: "Dieses Hauptbuch hat noch keine Konten.",
  accountPickerNoBudgetAccounts:
    "Dieses Hauptbuch hat noch keine Einnahmen- oder Ausgabenkonten.",
  accountPickerNoBudgetAccountOpen:
    "Am {{date}} ist kein Einnahmen- oder Ausgabenkonto geöffnet.",
  accountPickerBudgetOpensLater:
    "Ihr nächstes Einnahmen- oder Ausgabenkonto wird am {{date}} eröffnet. Ändern Sie das Datum, um es zu verwenden.",
  cancel: "Abbrechen",
  confirm: "Bestätigen",
  saving: "Speichern…",
  deleting: "Löschen…",
  saveSuccess: "Transaktion gespeichert!",
  saveFailed: "Speichern fehlgeschlagen",
  profilePartialSave:
    "Der Benutzername wurde gespeichert, Ihr Name jedoch nicht. Bitte versuchen Sie es erneut.",
  accounts: "Konten",
  // Column header for the Accounts tab's account column. The balance column
  // reuses `balance`; each root row states its own valuation basis.
  account: "Konto",
  atCost: "{{amount}} zu Anschaffungskosten",
  postingCost: "Kosten {{amount}}",
  postingPrice: "Preis {{amount}}",
  notInTotal: "Nicht in der Summe: {{amounts}}",
  spendingLastMonthNotInTotal: "Letzter Monat, nicht enthalten: {{amounts}}",
  atMarket: "{{amount}} zum Marktwert",
  atMarketValue: "Zum Marktwert",
  pricesNotUpdatedSince: {
    one: "{{count}} Preis seit {{date}} nicht aktualisiert",
    other: "{{count}} Preise seit {{date}} nicht aktualisiert",
  },
  atCostNoPriceCount: {
    one: "{{count}} zu Anschaffungskosten (ohne Preis)",
    other: "{{count}} zu Anschaffungskosten (ohne Preis)",
  },
  notInTotalCount: {
    one: "{{count}} nicht in der Summe",
    other: "{{count}} nicht in der Summe",
  },
  valuationDetailsTitle: "Bestände und Preise",
  valuationDetailsHint: "Zeigt die Bestände hinter dieser Summe",
  valuationNoPrice: "Kein Preis",
  valuationNotUpdated: "Nicht aktualisiert",
  valuationAtCostTag: "Zu Anschaffungskosten",
  valuationNotInTotalTag: "Nicht in der Summe",
  valuationPriceDate: "Preis vom {{date}}",
  valuationLivePrice: "Live-Preis",
  updatePricesOnWeb: "Preise im Web aktualisieren",
  costBasisLine: "Anschaffungskosten {{cost}} · Unrealisierte G/V {{gain}}",
  liabilities: "Verbindlichkeiten",
  equity: "Eigenkapital",
  noDataCharts: "Schnell hinzufügen, um Diagramme anzuzeigen",
  notEnoughChartData: "Noch nicht genug Daten für ein Diagramm",
  chartSummary:
    "Anfangsbestand {{startValue}}. Von {{start}} bis {{end}}, Endbestand {{endValue}}. Tiefstwert {{low}}, Höchstwert {{high}}.",
  chartPointValue: "{{period}}, {{value}}, {{change}} seit Beginn",
  chartAdjustHint: "Nach oben oder unten wischen, um durch die Monate zu gehen",
  chartAdjustHintAndroid:
    "Öffnen Sie das Aktionsmenü, um durch die Monate zu gehen",
  done: "Fertig",
  payee: "Zahlungsempfänger",
  narration: "Beschreibung",
  suggestions: "Vorschläge",
  from: "Von",
  to: "An",
  date: "Datum",
  save: "Speichern",
  pleaseInput: "Bitte eingeben…",
  inviteFriends: "Freunde einladen",
  inviteSummary:
    "Teilen Sie dieses professionelle Finanzmanagement-Tool und helfen Sie anderen, ihre finanzielle Zukunft aufzubauen.",
  referral: "Empfehlung",
  copy: "Kopieren",
  copied: "Kopiert",
  share: "Teilen",
  rewardSummary: "Freunde einladen",
  rewardDetail:
    "Teilen Sie dieses professionelle Finanzmanagement-Tool und helfen Sie anderen, ihre finanzielle Zukunft aufzubauen.",
  recommend:
    "Ich möchte dieses professionelle Finanzmanagement-Tool teilen, das mir geholfen hat, meine Finanzen effektiv zu organisieren.",
  shareError: "Teilen fehlgeschlagen",
  loading: "laden…",
  "01": "JAN",
  "02": "FEB",
  "03": "MÄR",
  "04": "APR",
  "05": "MAI",
  "06": "JUN",
  "07": "JUL",
  "08": "AUG",
  "09": "SEP",
  "10": "OKT",
  "11": "NOV",
  "12": "DEZ",
  // transactions screen
  transactionsWelcomeTitle: "Willkommen bei Ihren Transaktionen! 🧾",
  transactionsWelcomeMessage: "Sie haben noch keine Transaktionen erfasst.",
  transactionsWelcomeInstructions: "So starten Sie:",
  transactionsWelcomeInstruction2:
    "Laden Sie beancount-Dateien über die Weboberfläche hoch",
  transactionsWelcomeInstruction3:
    "Importieren Sie vorhandene Buchhaltungsdaten",
  transactionsWelcomeInstructionFinal:
    "Sobald Sie Transaktionen hinzufügen, erscheinen sie hier.",
  transactionsNoSearchResults:
    "Keine Transaktionen entsprechen Ihrer Suche oder Ihren Filtern.",
  transactionsLoadError: "Transaktionen konnten nicht geladen werden",
  transactionsAccountFilterRefused:
    "Der Kontofilter kann nicht verwendet werden.",
  clearAccountFilter: "Kontofilter entfernen",
  // transactions filter modal
  filters: "Filter",
  filtersActive: "Aktiv: {{count}}",
  clearAccount: "Konto entfernen",
  filterStatus: "Status",
  filterDateRange: "Zeitraum",
  filterDateRangeInvalid:
    "Das Enddatum muss am oder nach dem Startdatum liegen.",
  filterAccount: "Konto",
  allAccounts: "Alle Konten",
  rangeCustom: "Benutzerdefiniert",
  startDate: "Von",
  endDate: "Bis",
  apply: "Anwenden",
  reset: "Zurücksetzen",
  // shared labels & the open-account flow
  transactions: "Transaktionen",
  search: "Suchen",
  unknown: "Unbekannt",
  openAccount: "Konto eröffnen",
  accountType: "Kontotyp",
  currency: "Währung",
  openDate: "Eröffnungsdatum",
  chooseAccountType: "Kontotyp wählen",
  chooseCurrency: "Währung wählen",
  openAccountNamePlaceholder: "Bank:Checking",
  openAccountNoCurrency: "Keine Währung",
  openAccountOtherCurrency: "Andere …",
  openAccountOtherCurrencyTitle: "Andere Währung",
  openAccountOtherCurrencyMessage:
    "Geben Sie ein Währungs- oder Wertpapierkürzel ein, zum Beispiel EUR oder VTI.",
  openAccountCurrencyInvalid:
    "Verwenden Sie Großbuchstaben, Ziffern und ' . _ -, beginnend mit einem Buchstaben, etwa EUR oder VTI.",
  openAccountSaving: "Wird eröffnet…",
  openAccountFailed:
    "Konto konnte nicht eröffnet werden. Bitte erneut versuchen.",
  ledgerWouldBreak:
    "Das würde Ihrem Hauptbuch einen Fehler hinzufügen: {{detail}}",
  ledgerRefusalLine: "Zeile {{line}}",
  ledgerRefusalNearEntry: "in der Nähe dieses Eintrags",
  ledgerRefusalUnbalanced:
    "die Buchungen sind nicht ausgeglichen, {{residual}} bleiben übrig",
  ledgerRefusalQuoteHint:
    'Ein Anführungszeichen im Text schreiben Sie als \\".',
  ledgerWriteOffline: "Sie sind offline. Es wurde nichts gespeichert.",
  ledgerWriteUnconfirmed:
    "Der Server hat das Speichern nicht bestätigt. Prüfen Sie nach, bevor Sie es erneut versuchen.",
  ledgerWriteEarlierSave:
    "Nicht gespeichert. Dieser Eintrag ist nach einem früheren Speichern möglicherweise schon in Ihrem Hauptbuch.",
  earlierSaveHint:
    "Wenn Sie den früheren Eintrag finden, korrigieren Sie ihn dort. Wenn nicht, speichern Sie in einer Minute noch einmal oder speichern Sie diesen als weiteren Eintrag.",
  earlierSaveCheck: "Hauptbuch prüfen",
  earlierSaveAnother: "Als weiteren Eintrag speichern",
  saveAnywayHint:
    "Wenn der Eintrag so stimmt, können Sie ihn trotzdem speichern.",
  saveAnyway: "Trotzdem speichern",
  ledgerDeleteOffline: "Sie sind offline. Es wurde nichts gelöscht.",
  ledgerDeleteUnconfirmed:
    "Der Server hat das Löschen nicht bestätigt. Prüfen Sie nach, bevor Sie es erneut versuchen.",
  ledgerWriteRateLimited:
    "Zu viele Änderungen auf einmal. Warten Sie kurz und versuchen Sie es erneut.",
  savedListUpdating: "Änderung gespeichert. Die Liste wird noch aktualisiert.",
  ledgerInvalidAccount: "{{value}} ist kein gültiger Kontoname.",
  ledgerInvalidCurrency: "{{value}} ist keine gültige Währung.",
  ledgerInvalidTag:
    "#{{value}} kann nicht als Tag verwendet werden. Verwenden Sie nur die Buchstaben A–Z, Ziffern und - _ . /",
  ledgerInvalidLink:
    "^{{value}} kann nicht als Link verwendet werden. Verwenden Sie nur die Buchstaben A–Z, Ziffern und - _ . /",
  ledgerInvalidFlag: "{{value}} kann nicht als Flag verwendet werden.",
  ledgerEntryOneAtATime: "Bearbeiten Sie jeweils nur einen Eintrag.",
  ledgerEntryIndent: "Rücken Sie die Buchungszeilen unter der Datumszeile ein.",
  ledgerEntryDashedDate:
    "Schreiben Sie das Datum als {{date}}. Es ist dasselbe Datum in der Form, die die App speichert.",
  ledgerEntryDateIndented:
    "Das Datum muss am Zeilenanfang stehen: Entfernen Sie das Leerzeichen davor.",
  ledgerEntryNotAnEntry:
    "Optionen, Plugins und Includes sind keine Einträge. Ändern Sie sie im Dateieditor des Buchs.",
  ledgerEntryControlCharacter:
    "Diese Bearbeitung fügt ein unsichtbares Steuerzeichen ({{code}}) ein. Entfernen Sie es und speichern Sie erneut.",
  openAccountInvalidRoot: "Wählen Sie einen gültigen Kontotyp.",
  openAccountNameRequired: "Geben Sie mindestens einen Namensbestandteil ein.",
  openAccountEmptyComponent: "Namensbestandteile dürfen nicht leer sein.",
  openAccountNamePreview: "Wird als {{account}} erstellt",
  openAccountAlreadyOpen:
    "{{account}} ist in diesem Hauptbuch bereits eröffnet.",
  openAccountClosesLater:
    "{{account}} ist in diesem Hauptbuch bereits eröffnet und wird am {{date}} geschlossen.",
  openAccountOpensLater:
    "{{account}} ist bereits in diesem Hauptbuch und wird am {{date}} eröffnet.",
  openAccountClosed:
    "{{account}} wurde am {{date}} geschlossen und kann nicht wieder eröffnet werden.",
  openAccountFirstComponentStart:
    "Der Teil direkt nach {{root}} muss mit einem Großbuchstaben oder einer Ziffer 0–9 beginnen – „{{component}}“ tut das nicht. Ein Teil darunter darf auch mit einem Zeichen wie 食 beginnen, zum Beispiel Expenses:Food:食物.",
  openAccountUppercaseComponent:
    "Jeder Namensbestandteil muss mit einem Großbuchstaben oder einer Ziffer beginnen.",
  openAccountInvalidCharacters:
    "Verwenden Sie in Kontonamen nur Buchstaben, Ziffern und Bindestriche.",
  transaction: "Transaktion",
  transactionActions: "Transaktionsaktionen",
  loadingMore: "Lädt mehr…",
  noMoreEntries: "Keine weiteren Einträge",
  loadMoreFailed: "Weitere Einträge konnten nicht geladen werden.",
  a11yTapToExpand: "Zum Aufklappen doppeltippen",
  a11yTapToCollapse: "Zum Zuklappen doppeltippen",
  noEntries: "Keine Einträge",
  accountDetailUnavailable:
    "Dieses Konto ist im ausgewählten Hauptbuch nicht verfügbar.",
  accountDetailUnknown:
    "In diesem Hauptbuch gibt es kein Konto namens {{account}}.",
  transactionDetailUnavailable:
    "Diese Buchung ist im ausgewählten Hauptbuch nicht verfügbar.",
  transactionDetailRemoved:
    "Diese Buchung wurde geändert oder entfernt. Gehen Sie zurück, um die aktuelle Liste zu sehen.",
  entryDetailRemoved:
    "Dieser Eintrag wurde geändert oder entfernt. Gehen Sie zurück, um die aktuelle Liste zu sehen.",
  transactionErrorOpenFile: "Im Dateieditor öffnen",
  pluginCopyNotice:
    "Ein Plugin hat diesen Eintrag aus einem anderen erzeugt, daher kann er hier nicht bearbeitet oder gelöscht werden.",
  pluginCopyOpenSource: "Quelleintrag öffnen",
  paddingNotice:
    "Beancount hat diesen Ausgleich für eine Saldoprüfung eingefügt und er kann hier nicht bearbeitet oder gelöscht werden.",
  editEntry: "Eintrag bearbeiten",
  merchantDetailUnavailable:
    "Dieser Händler ist im ausgewählten Hauptbuch nicht verfügbar.",
  commitDetailUnavailable:
    "Diese Änderung ist im ausgewählten Hauptbuch nicht verfügbar.",
  commitDetailGone: "Dieser Commit ist nicht mehr verfügbar.",
  fileEditorUnavailable:
    "Diese Datei ist im ausgewählten Hauptbuch nicht verfügbar.",
  journalLoadError: "Fehler beim Laden des Journals",
  // entry context (transactions screen)
  journalError: "Fehler",
  journalNoData: "Keine Eintragskontextdaten verfügbar",
  dateSectionHeaderTotal: "{{date}}, gesamt {{total}}",
  journalEntryContext: "Eintragskontext",
  journalBalancesBefore: "Salden vor Eintrag",
  journalBalancesAfter: "Salden nach Eintrag",
  journalSource: "Quellcode",
  // directive types & entry filters
  open: "Eröffnen",
  close: "Schließen",
  balance: "Saldo",
  balanceOffBy: "Abweichung {{amount}}",
  note: "Notiz",
  document: "Beleg",
  pad: "Ausgleich",
  price: "Kurs",
  custom: "Eigene",
  event: "Ereignis",
  query: "Abfrage",
  commodity: "Währung oder Wertpapier",
  cleared: "Bestätigt",
  pending: "Offen",
  entryUpcoming: "Bevorstehend",
  entryForecast: "Prognose",
  entryNotBooked: "Nicht gebucht, nicht gezählt",
  other: "Sonstige",
  budget: "Budget",
  metadata: "Metadaten",
  accountOwnPostings: "{{name}} (eigene)",
  accountClosedOn: "Geschlossen · {{date}}",
  postings: "Buchungen",
  details: "Details",
  tags: "Tags",
  links: "Links",
  showMarkedTransactions: "Transaktionen mit {{mark}} anzeigen",
  // reports tab
  reports: "Berichte",
  netProfit: "Gewinn",
  cashFlow: "Cashflow",
  cashFlowRefunds: "Erstattungen",
  cashFlowClawbacks: "Rückforderungen",
  moneyFlow: "Geldbewegung",
  cashFlowEmpty: "Kein Cashflow in diesem Zeitraum",
  savings: "Ersparnisse",
  // feed
  latestUpdates: "Neueste Änderungen",
  // unmatched route fallback
  notFoundTitle: "Seite nicht gefunden",
  notFoundBody: "Dieser Link führt nirgendwohin in der App.",
  notFoundGoHome: "Zur Startseite",
  // home dashboard
  seeAll: "Alle ansehen",
  seeAllCard: "Alle ansehen: {{title}}",
  seeAllAccounts: "Alle Konten ansehen",
  netWorth: "Nettovermögen",
  noAccounts: "Keine Konten",
  reportsNoExpenses: "Keine Ausgaben in diesem Zeitraum",
  reportsNoIncome: "Keine Einnahmen in diesem Zeitraum",
  recentTransactions: "Letzte Transaktionen",
  recentTransactionsEmpty: "Noch keine Transaktionen",
  recentTransactionsUpcoming:
    "Bis heute noch nichts. Anstehende Buchungen stehen unter Transaktionen.",
  recentTransactionsEmptyRange: "Keine Transaktionen in diesem Zeitraum",
  spending: "Ausgaben",
  spendingSubtitle: "Dieser Monat vs. Vormonat",
  spendingChartSummary:
    "Ausgaben: letzter Monat {{lastMonth}}, dieser Monat {{thisMonth}}.",
  spendingEmpty: "Noch keine Ausgaben",
  spendingEmptyRecent: "Keine Ausgaben in diesem oder im letzten Monat",
  thisMonth: "Dieser Monat",
  lastMonth: "Vormonat",
  range1M: "1M",
  range3M: "3M",
  range6M: "6M",
  rangeYTD: "YTD",
  range1Y: "1J",
  rangeLastYear: "VJ",
  rangeAll: "ALLE",
  rangeSpoken1M: "1 Monat",
  rangeSpoken3M: "3 Monate",
  rangeSpoken6M: "6 Monate",
  rangeSpokenYTD: "Jahr bis heute",
  rangeSpoken1Y: "1 Jahr",
  rangeSpokenLastYear: "Letztes Jahr",
  rangeSpokenAll: "Gesamter Zeitraum",
  // edit / delete transaction
  editTransaction: "Transaktion bearbeiten",
  deleteTransaction: "Löschen",
  deleteTransactionTitle: "Transaktion löschen",
  deleteTransactionMessage:
    "Möchten Sie diese Transaktion wirklich löschen? Diese Aktion kann nicht rückgängig gemacht werden.",
  deleteSuccess: "Transaktion gelöscht",
  deleteFailed: "Transaktion konnte nicht gelöscht werden",
  deleteTransactionChanged:
    "Diese Transaktion wurde an anderer Stelle geändert. Gehen Sie zurück und öffnen Sie sie erneut, um sie zu löschen.",
  deleteAnywayHint:
    "Wenn die Transaktion gelöscht werden soll, können Sie sie trotzdem löschen.",
  deleteAnyway: "Trotzdem löschen",
  editSuccess: "Transaktion gespeichert",
  editFailed: "Transaktion konnte nicht gespeichert werden",
  editTransactionEmpty:
    "Ein leerer Eintrag kann nicht gespeichert werden. Um die Transaktion zu entfernen, verwenden Sie „Löschen“ in ihrer Detailansicht.",
  editTransactionLoadFailed: "Transaktion konnte nicht geladen werden",
  editTransactionSource:
    "Bearbeiten Sie unten den beancount-Quelltext. Eine veraltete Prüfsumme oder ungültiges beancount wird mit einem Fehler abgelehnt.",
  editConflict:
    "Die Transaktion wurde anderswo geändert. Bitte neu laden und erneut versuchen.",
  editEntrySuccess: "Eintrag gespeichert",
  editEntryFailed: "Eintrag konnte nicht gespeichert werden",
  editEntryEmpty:
    "Ein leerer Eintrag kann nicht gespeichert werden. Um den Eintrag zu entfernen, löschen Sie ihn im Dateieditor des Buchs.",
  editEntryLoadFailed: "Eintrag konnte nicht geladen werden",
  editEntryConflict:
    "Der Eintrag wurde anderswo geändert. Bitte neu laden und erneut versuchen.",
  // receipt capture
  scanReceipt: "Beleg scannen",
  receiptTakePhoto: "Foto aufnehmen",
  receiptChooseLibrary: "Aus Mediathek wählen",
  receiptFlash: "Blitz",
  receiptFlashOff: "Aus",
  receiptFlashOn: "Ein",
  receiptRetake: "Neu",
  receiptTryAgain: "Erneut versuchen",
  receiptUpload: "Hochladen",
  receiptOpenSettings: "Einstellungen öffnen",
  receiptAllowCamera: "Kamera erlauben",
  receiptCancel: "Abbrechen",
  receiptUploading: "Foto wird hochgeladen…",
  receiptUploadingProgress: "Foto wird hochgeladen… {{percent}} %",
  receiptParsing: "Die KI liest Ihren Beleg…",
  receiptRevealTitle: "Das haben wir gelesen",
  receiptRevealSpoken: "Beleg gelesen: {{summary}}",
  // Deliberately a proposal: nothing is written to the ledger until the user
  // saves on the next screen.
  receiptRevealHint:
    "Noch nichts gespeichert — prüfen Sie die Details im nächsten Schritt.",
  total: "Summe",
  receiptParseFailed:
    "Beleg konnte nicht gelesen werden. Bitte erneut versuchen.",
  receiptParseFailedCharged:
    "Beleg konnte nicht gelesen werden. Dieser Versuch hat einen Teil des KI-Kontingents dieses Monats verbraucht.",
  receiptNotAvailable:
    "Das Scannen von Belegen ist auf diesem Server nicht eingerichtet.",
  receiptUploadFailed: "Hochladen fehlgeschlagen. Bitte erneut versuchen.",
  receiptCameraPermission:
    "Für das Foto Ihres Belegs wird Kamerazugriff benötigt. Aktivieren Sie ihn in den Einstellungen.",
  receiptLibraryPermission:
    "Für die Auswahl eines Belegs wird Zugriff auf die Mediathek benötigt. Aktivieren Sie ihn in den Einstellungen.",
  receiptCameraNotReady:
    "Die Kamera ist nicht bereit. Versuchen Sie es erneut oder wählen Sie aus Ihren Fotos.",
  receiptTooLarge:
    "Dieses Bild ist zu groß zum Auslesen (über 5 MB oder über 8000 Pixel pro Seite). Wählen Sie ein kleineres.",
  receiptCurrencyFromLedger:
    "Die Währung konnte nicht vom Beleg gelesen werden. Beträge sind in {{currency}}, der Währung Ihres Hauptbuchs.",
  // notifications
  notificationsBell: "Mitteilungen",
  notificationsTitle: "Mitteilungen",
  notificationsErrorsSection: "Hauptbuch-Fehler",
  notificationsChangesSection: "Letzte Änderungen",
  notificationsShowMoreErrors: "Mehr anzeigen ({{count}})",
  notificationsLedgerHealthy: "Hauptbuch in Ordnung — keine Fehler.",
  notificationsNoChanges: "Keine aktuellen Änderungen.",
  notificationsShowOlder: "Ältere Änderungen anzeigen",
  commitNoMessage: "(keine Nachricht)",
  // commit detail
  commitDetailAuthor: "Autor",
  commitDetailStats: "Statistik",
  commitDetailFiles: "Dateien",
  commitFileAdded: "Hinzugefügt",
  commitFileDeleted: "Gelöscht",
  commitFileRenamedFrom: "Umbenannt von {{name}}",
  commitDetailDiff: "Diff",
  commitDetailShowMore: {
    one: "{{count}} weitere Zeile anzeigen",
    other: "{{count}} weitere Zeilen anzeigen",
  },
  commitDetailNoDiff: "Kein Diff verfügbar.",
  commitDetailAdditions: {
    one: "+{{count}} Zeile",
    other: "+{{count}} Zeilen",
  },
  commitDetailDeletions: {
    one: "-{{count}} Zeile",
    other: "-{{count}} Zeilen",
  },
  // ledger file browser
  ledgerLoadError: "Laden fehlgeschlagen",
  ledgerEmpty: "Keine Dateien",
  ledgerEmptyHint:
    "Legen Sie hier eine Hauptbuchdatei an oder ziehen Sie zum Aktualisieren nach unten.",
  ledgerRefreshHint: "Ziehen Sie nach unten, um diesen Ordner erneut zu laden.",
  ledgerCreateFile: "Datei anlegen",
  ledgerCreateFileTitle: "Neue Hauptbuchdatei",
  ledgerCreateFileMessage:
    "Geben Sie einen eindeutigen .bean- oder .beancount-Dateinamen ein. Ohne Endung wird .bean ergänzt.",
  ledgerCreateFilePlaceholder: "investments.bean",
  ledgerCreateFileSuccess: "{{name}} angelegt",
  ledgerCreateFileSuccessIn: "{{name}} in {{ledger}} erstellt",
  ledgerCreateFileFailed: "Datei konnte nicht angelegt werden",
  ledgerCreateFileInclude:
    "Zu main.bean hinzufügen, damit die Buchungen zählen",
  ledgerCreateFileIncludeFailed:
    "{{name}} wurde angelegt, konnte aber nicht zu main.bean hinzugefügt werden. Die Buchungen zählen erst, wenn die Datei eingebunden ist.",
  ledgerFileNameExists: "Eine Datei namens {{name}} existiert bereits",
  ledgerFolderNameExists: "Ein Ordner namens {{name}} existiert bereits",
  ledgerFileNameExtension:
    "Verwenden Sie einen Namen mit .bean oder .beancount",
  ledgerFileNamePath:
    "Verwenden Sie einen Namen ohne \\, .. oder leere Ordnernamen",
  ledgerFileNameGit: "Dateien in .git können nicht erstellt werden",
  ledgerFileNamePortable:
    'Nicht erlaubt: < > : " | ? *, Teile, die auf Punkt oder Leerzeichen enden, und Namen wie con oder nul',
  ledgerDeleteFile: "{{name}} löschen",
  ledgerFilesFolderLabel: "{{name}}, Ordner",
  ledgerFilesFileLabel: "{{name}}, Datei",
  ledgerFileNotText: "Kann in der App nicht geöffnet werden",
  ledgerDeleteFileTitle: "Hauptbuchdatei löschen",
  ledgerDeleteFileMessage:
    '"{{name}}" löschen? Das kann nicht rückgängig gemacht werden.',
  ledgerDeleteFileConfirm: "Löschen",
  ledgerDeleteFileIncludedMessage:
    "„{{name}}“ wird von {{includers}} eingebunden. Die Einbindung entfernen und die Datei löschen? Das kann nicht rückgängig gemacht werden.",
  ledgerDeleteFileRemoveInclude: "Einbindung entfernen und löschen",
  ledgerDeleteFileSuccess: "{{name}} gelöscht",
  ledgerDeleteFileFailed: "Datei konnte nicht gelöscht werden",
  ledgerDeleteFileChanged:
    "Diese Datei wurde anderswo geändert. Die Liste wurde aktualisiert; versuchen Sie es erneut.",
  ledgerMainFileProtected: "main.bean kann nicht gelöscht werden",
  // ledger file editor
  ledgerEditorSave: "Speichern",
  ledgerEditorSaving: "Speichern…",
  ledgerEditorLoading: "Laden…",
  ledgerEditorSaveSuccess: "Datei gespeichert",
  ledgerEditorSaveFailed: "Speichern fehlgeschlagen",
  ledgerEditorSaveLeftErrorsTitle: "Gespeichert, mit neuem Fehler im Hauptbuch",
  ledgerEditorSaveLeftErrors:
    "Die Datei ist gespeichert, aber Ihr Hauptbuch hat jetzt einen Fehler, den es vorher nicht hatte: {{error}}",
  ledgerEditorViewErrors: "Fehler anzeigen",
  ledgerEditorLoadFailed: "Datei konnte nicht geladen werden",
  ledgerEditorFileUnavailable: "Diese Datei ist nicht mehr im Hauptbuch.",
  ledgerEditorBackToFiles: "Zurück zu Dateien",
  ledgerEditorUnsavedTitle: "Nicht gespeicherte Änderungen",
  ledgerEditorUnsavedMessage: "Änderungen verwerfen?",
  ledgerEditorDiscardChanges: "Verwerfen",
  ledgerEditorConflictTitle: "Datei geändert",
  ledgerEditorConflictMessage:
    "Diese Datei wurde extern geändert. Ihren Text darüber speichern oder ihn kopieren und die neue Version laden?",
  ledgerEditorOverwrite: "Überschreiben",
  ledgerEditorCopyReload: "Kopieren & neu laden",
  ledgerEditorOverwriteTitle: "Externe Änderungen überschreiben?",
  ledgerEditorOverwriteMessage:
    "Ihr Text ersetzt die anderswo gespeicherte Version. Deren Änderungen gehen verloren.",
  ledgerEditorFileGoneTitle: "Datei gelöscht",
  ledgerEditorFileGoneMessage:
    "Diese Datei wurde anderswo gelöscht oder verschoben und kann nicht gespeichert werden. Ihr Text ist noch da: Kopieren Sie ihn oder speichern Sie ihn als neue Datei unter demselben Pfad.",
  ledgerEditorRecreate: "Als neue Datei speichern",
  ledgerEditorSaveFailedHint:
    "Ihr Text ist noch da. Versuchen Sie es gleich noch einmal.",
  ledgerEditorAccessRemoved:
    "Sie können dieses Hauptbuch nicht mehr bearbeiten. Ihr Text ist noch da: Kopieren Sie ihn, um ihn zu behalten.",
  ledgerEditorAccessUnread:
    "Es konnte nicht geprüft werden, ob Sie dieses Hauptbuch bearbeiten können.",
  ledgerEditorCopyFailed:
    "Ihr Text konnte nicht kopiert werden, daher wurde die Datei nicht neu geladen.",
  ledgerEditorReload: "Neu laden",
  ledgerEditorKeepEditing: "Weiter bearbeiten",
  keyboardAccessoryInsert: "{{symbol}} einfügen",
  keyboardInsertDate: "Heutiges Datum einfügen",
  keyboardInsertCleared: "Flag „abgeglichen“ einfügen",
  keyboardInsertPending: "Flag „ausstehend“ einfügen",
  keyboardInsertQuotes: "Anführungszeichen einfügen",
  keyboardInsertColon: "Doppelpunkt einfügen",
  keyboardInsertTab: "Tabulator einfügen",
  keyboardInsertMinus: "Minus einfügen",
  keyboardInsertTag: "Tag einfügen",
  keyboardInsertLink: "Link einfügen",
  keyboardAccessoryDismiss: "Tastatur ausblenden",
  ledgerEditorErrorLine: "Zeile {{line}}",
  ledgerEditorJumpToLine: "Zu Zeile {{line}} springen",
  ledgerEditorErrorCount: {
    one: "{{count}} Fehler",
    other: "{{count}} Fehler",
  },
  // budget — dated spending/income targets per account, stored as
  // `custom "budget"` directives. Copy mirrors the dashboard's page.budget.*
  // namespace so the two clients speak the same language.
  budgetActual: "Ist",
  budgetVariance: "Abweichung",
  budgetAboveTarget: "Über dem Ziel",
  budgetBelowTarget: "Unter dem Ziel",
  budgetOnTarget: "Im Ziel",
  budgetInProgress: "Läuft",
  budgetHistoryCount: {
    one: "{{count}} Eintrag",
    other: "{{count}} Einträge",
  },
  budgetNoBudgetsFound: "Keine Budgets gefunden",
  budgetNoBudgetsFoundDescription:
    "Legen Sie für ein Einnahmen- oder Ausgabenkonto ein Ziel fest, um es zu verfolgen.",
  budgetEmptyStateCta: "Erstes Budget hinzufügen",
  budgetPanelEmpty: "Ziel für Einnahmen oder Ausgaben festlegen",
  budgetPanelEmptyGuest: "Melden Sie sich an, um Ausgabenziele festzulegen",
  budgetPanelEmptyReader: "Dieses Hauptbuch hat keine Budgets",
  budgetNoBudgetsFoundReader:
    "In diesem Hauptbuch wurden keine Ausgabenziele festgelegt.",
  ledgerEmptyHintReader: "Zum Aktualisieren nach unten ziehen.",
  budgetPanelRowValue:
    "{{actual}} von {{budget}}, {{percent}} % genutzt, {{status}}",
  budgetPanelRowValueIncome:
    "{{actual}} von {{budget}} Ziel, {{percent}} % erreicht, {{status}}",
  budgetPanelRowValueNoBudget: "{{actual}} von {{budget}}, {{status}}",
  budgetPercentUsed: "{{percent}} % genutzt",
  budgetPercentReached: "{{percent}} % erreicht",
  budgetStartsOn: "Beginnt am {{date}}",
  budgetLoadFailed: "Budgets konnten nicht geladen werden",
  budgetIntervalDaily: "Täglich",
  budgetIntervalWeekly: "Wöchentlich",
  budgetIntervalMonthly: "Monatlich",
  budgetIntervalQuarterly: "Vierteljährlich",
  budgetIntervalYearly: "Jährlich",
  budgetIntervalFiscalYear: "Pro Geschäftsjahr",
  budgetIntervalFiscalQuarter: "Pro Geschäftsquartal",
  budgetIntervalAdjDaily: "tägliche",
  budgetIntervalAdjWeekly: "wöchentliche",
  budgetIntervalAdjMonthly: "monatliche",
  budgetIntervalAdjQuarterly: "vierteljährliche",
  budgetIntervalAdjYearly: "jährliche",
  budgetIntervalAdjFiscalYear: "auf das Geschäftsjahr bezogene",
  budgetIntervalAdjFiscalQuarter: "auf das Geschäftsquartal bezogene",
  // add / update budget
  budgetAdd: "Budget hinzufügen",
  budgetUpdate: "Budget aktualisieren",
  budgetAccountPlaceholder: "Expenses:Groceries",
  budgetAccountNotSelected: "Kein Konto gewählt",
  budgetReplacesCurrent: "Ersetzt das aktuelle Budget dieses Kontos.",
  budgetAccountsOnly: "Budgets gelten nur für Einnahmen- und Ausgabenkonten.",
  budgetAccountHelp:
    "Budgets gelten für ein Konto. Ein neuerer Eintrag für dasselbe Konto und dieselbe Währung gilt ab seinem Datum.",
  budgetInterval: "Intervall",
  budgetIntervalNotWritable:
    "Budgets pro Geschäftsjahr oder Geschäftsquartal können in der App nicht gespeichert werden. Wählen Sie ein anderes Intervall, um dieses Budget zu aktualisieren.",
  budgetCurrencyNotAllowed:
    "{{name}} ist nur für {{currencies}} eröffnet, daher lehnt das Hauptbuch {{currency}} ab.",
  budgetSelectInterval: "Intervall auswählen",
  budgetAmount: "Betrag",
  budgetAmountInvalid: "Geben Sie eine Zahl ein, z. B. 500 oder 49.99.",
  budgetSaveFailed: "Budget konnte nicht gespeichert werden",
  // delete
  budgetDelete: "Löschen",
  budgetUpdateNamed: "Budget für {{account}} aktualisieren, {{currency}}",
  budgetDeleteNamed: "Budgeteintrag vom {{date}} löschen, {{amount}}",
  budgetDeleteTitle: "Budget löschen",
  budgetDeleteMessage:
    "Das {{interval}} Budget von {{amount}} für {{account}} mit Wirkung zum {{date}} löschen? Dies entfernt einen einzelnen Eintrag und kann nicht rückgängig gemacht werden.",
  budgetDeleteFailed: "Budget konnte nicht gelöscht werden",
  budgetDeleteChanged:
    "Dieser Budgeteintrag wurde anderswo geändert. Der Verlauf wurde aktualisiert; versuchen Sie es erneut.",

  // The month's AI allowance is spent (receipt capture)
  agentQuotaBody:
    "Sie haben das KI-Kontingent dieses Monats aufgebraucht. Es wird nächsten Monat zurückgesetzt.",

  createLedgerTitle: "Neues Hauptbuch",
  createLedgerSubmit: "Erstellen",
  createLedgerName: "Bezeichnung",
  createLedgerNamePlaceholder: "my-book",
  createLedgerNameRequired: "Geben Sie einen Hauptbuchnamen ein.",
  createLedgerNameMaxLength: "Der Name darf höchstens 100 Zeichen haben.",
  createLedgerDescriptionMaxLength:
    "Die Beschreibung darf höchstens 2048 Zeichen lang sein.",
  createLedgerNameInvalid:
    "Verwenden Sie mindestens einen lateinischen Buchstaben (A–Z) oder eine Ziffer (0–9): Der Name wird Teil der Webadresse des Hauptbuchs.",
  createLedgerNameConflict: "Ein Hauptbuch mit diesem Namen existiert bereits.",
  createLedgerNameReserved:
    "Dieser Name gehörte zu einem umbenannten Hauptbuch und leitet noch dorthin weiter. Wählen Sie einen anderen Namen.",
  createLedgerCreated: "{{name}} angelegt",
  createLedgerSlugPreview: "Wird als {{slug}} erstellt",
  createLedgerDescription: "Beschreibung",
  createLedgerDescriptionPlaceholder: "Optional (leer lassen)",
  createLedgerPrivate: "Privat",
  createLedgerTemplate: "Vorlage",
  createLedgerTemplateStarter: "Einstieg",
  createLedgerTemplateStarterHint: "Leeres Hauptbuch mit Standard-Kontenplan.",
  createLedgerTemplateSample: "Beispiel",
  createLedgerTemplateSampleHint: "Beispielbuchungen zum Erkunden der App.",
  createLedgerCurrency: "Währung",
  createLedgerCurrencyHint:
    "Die Währung, in der Ihre Bücher berichten. Konten können weiterhin andere Währungen enthalten.",
  createLedgerCurrencyInvalid:
    "Wählen Sie einen Währungscode wie USD oder EUR.",
  createLedgerCurrencyUnsupported:
    "Dieser Server kann noch keine Währung festlegen. Wählen Sie USD oder aktualisieren Sie den Server.",
  ledgerOwnerLimitReached:
    "Dieses Hauptbuch hat das Limit seines Eigentümers von {{limit}} Einträgen erreicht. Nur der Eigentümer kann es erhöhen.",
  ledgerOwnLimitReached:
    "Dieses Hauptbuch hat das Limit Ihres Plans von {{limit}} Einträgen erreicht.",
  ledgerOwnerSizeLimitReached:
    "Diese Änderung würde das Hauptbuch auf {{size}} bringen, über das Größenlimit seines Eigentümers von {{limit}}. Das Löschen von Dateien oder Einträgen gibt Speicherplatz frei. Nur der Eigentümer kann das Limit erhöhen.",
  ledgerOwnSizeLimitReached:
    "Diese Änderung würde das Hauptbuch auf {{size}} bringen, über das Größenlimit Ihres Plans von {{limit}}. Das Löschen von Dateien oder Einträgen gibt Speicherplatz frei.",
  createLedgerPlanLimit:
    "Sie haben das Hauptbuch-Limit Ihres Plans {{plan}} erreicht ({{limit}}).",
  createLedgerTierLimit:
    "Das Limit für Hauptbücher wurde erreicht. Es kann kein weiteres Hauptbuch erstellt werden.",
  createLedgerGenericError:
    "Hauptbuch konnte nicht erstellt werden. Bitte erneut versuchen.",
  createLedgerUnconfirmed:
    "Der Server hat das neue Hauptbuch nicht bestätigt. Tippen Sie erneut auf „Erstellen“; es wird nicht doppelt erstellt.",
  createLedgerDrawerRow: "Neues Hauptbuch",
  createLedgerEmptyTitle: "Noch keine Hauptbücher",
  createLedgerEmptyBody:
    "Erstellen Sie ein Hauptbuch oder entdecken Sie öffentliche Beispiele.",
  createLedgerEmptyCreate: "Erstellen",
  createLedgerEmptyDiscover: "Entdecken",
  ledgerGuardTitle: "Kein Hauptbuch ausgewählt",
  ledgerGuardMessage:
    "Erstellen oder entdecken Sie ein Hauptbuch, um fortzufahren.",
  removePosting: "Buchung entfernen",
  toggleAmountSign: "Vorzeichen des Betrags umschalten",
  postingSignToggle: "Vorzeichen für {{account}}",
  signPlus: "Plus",
  signMinus: "Minus",
  incomeExpenseChartSummary: {
    one: "Einnahmen und Ausgaben über {{count}} Monat. Einnahmen {{income}}, Ausgaben {{expense}}, Netto {{net}}.",
    other:
      "Einnahmen und Ausgaben über {{count}} Monate. Einnahmen {{income}}, Ausgaben {{expense}}, Netto {{net}}.",
  },
  cashFlowChartSummary:
    "Cashflow von Einnahmen zu Ausgaben. Einnahmen {{income}}, Ausgaben {{expenses}}.",
  cashFlowChartSummaryWithSavings:
    "Cashflow von Einnahmen zu Ausgaben. Einnahmen {{income}}, Ausgaben {{expenses}}, Ersparnisse {{savings}}.",
  cashFlowChartSummaryWithShortfall:
    "Cashflow von Einnahmen zu Ausgaben. Einnahmen {{income}}, Ausgaben {{expenses}}, aus Ersparnissen {{shortfall}}.",
  sankeyIncomeNodeLabel: "{{name}} (Einnahmen)",
  sankeyExpensesNodeLabel: "{{name}} (Ausgaben)",
  ledgerNavigateUp: "Eine Ebene nach oben",
  ledgerNavigateUpTo: "Nach oben zu {{folder}}",
  openLedgerDrawer: "Menü öffnen",
  back: "Zurück",
  postingAmountLabel: "Betrag für {{account}}",
  postingNumber: "Buchungszeile {{number}}",
  postingAmountHint:
    "Betrag eingeben. Mit der Vorzeichentaste zwischen positiv und negativ wechseln.",
  expandAccount: "{{account}} ausklappen",
  collapseAccount: "{{account}} einklappen",
  breakdownRowShareSpending: "{{amount}}, {{percent}} % der Ausgaben",
  breakdownRowShareEarnings: "{{amount}}, {{percent}} % der Einnahmen",
  budgetChartSummary: {
    one: "Budget gegen Ist für {{span}}. Ist {{actual}} von geplanten {{budget}} über {{count}} Periode, {{missed}}.",
    other:
      "Budget gegen Ist für {{span}}. Ist {{actual}} von geplanten {{budget}} über {{count}} Perioden, {{missed}}.",
  },
  budgetSummaryOverTarget: "{{count}} über dem Ziel",
  budgetSummaryBelowTarget: "{{count}} unter dem Ziel",
  feedSourceLedger: "Hauptbuch",
  feedSourceBlog: "Blog",
  feedSourceRelease: "Veröffentlichung",
  reportsThroughLatestMonth:
    "Angezeigt bis {{month}}, dem letzten Monat mit Buchungen.",
  merchantTotalAtRates: "{{amount}} zu den erfassten Kursen",
  merchantScheduledTotal: "{{amount}} geplant",
  merchantTotalAsPaid: "{{amount}} wie bezahlt",
  feedCommittedTo: "Commit in {{ledger}}",
  feedCreatedLedger: "Hauptbuch {{ledger}} erstellt",
  feedPushCommits: {
    one: "{{count}} Commit",
    other: "{{count}} Commits",
  },
  profile: "Profil",
  signedInAs: "Angemeldet als {{name}}, {{email}}",
  openSettings: "Öffnet die Einstellungen",
  profileFirstName: "Vorname",
  profileLastName: "Nachname",
  profileUsername: "Benutzername",
  profileUsernameHint:
    "Die Webadressen Ihrer Hauptbücher beginnen mit Ihrem Benutzernamen – wenn Sie ihn ändern, ändern sie sich mit.",
  profileUsernameRequired: "Geben Sie einen Benutzernamen ein",
  profileNameTooLong: "Höchstens 100 Zeichen.",
  profileUsernameRule:
    "Verwenden Sie 1–20 Zeichen: Kleinbuchstaben a–z und Ziffern 0–9, dazwischen auch einzelne Unterstriche.",
  profileUsernameReserved:
    "Dieser Benutzername ist reserviert. Wählen Sie einen anderen.",
  profileUsernameTaken: "Dieser Benutzername ist bereits vergeben",
  profileEmail: "E-Mail",
  profileEmailReadOnly: "Die E-Mail-Adresse kann hier nicht geändert werden",
  profileNotSet: "Nicht festgelegt",
  profilePhotoFromGravatar: "Foto von Gravatar",
  profileAddGravatar: "Foto bei Gravatar hinzufügen",
  profileUpdated: "Profil aktualisiert",
  multiplePostings: "Mehrere Buchungen",
};
