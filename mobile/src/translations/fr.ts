import { en } from "./en";
import type { Translations } from "../common/translation-types";

export const fr: Translations = {
  ...en,
  guestTryExample: "Essayer un exemple",
  guestChooseExample: "Choisir un exemple",
  guestReadOnly: "Exemple en lecture seule",
  guestSignInHint: "Ouvre la connexion",
  guestReadOnlyEditor:
    "Exemple en lecture seule. Connectez-vous pour modifier votre propre registre.",
  guestExit: "Quitter les exemples",
  guestIntroduction:
    "Explorez de vrais rapports sans compte. Ces livres sont en lecture seule.",
  guestExample0: "Finances quotidiennes",
  guestExample1: "Finances d’entreprise",
  guestExample2: "Portefeuille crypto",
  guestExampleDescription0: "Revenus, dépenses, épargne et placements.",
  guestExampleDescription1: "Les états financiers publics de NVIDIA.",
  guestExampleDescription2: "Actifs numériques, cours et valeurs de marché.",
  guestConnectionError:
    "Impossible de charger cet exemple. Vérifiez votre connexion et réessayez.",
  guestUnavailable:
    "Cet exemple n’est plus public ou disponible. Choisissez un autre exemple.",
  guestNoExamples:
    "Aucun exemple public n’est disponible sur ce serveur. Réessayez ou choisissez un autre serveur sur l’écran d’accueil.",
  discoveryTitle: "Parcourir les livres",
  discoveryTab_yours: "Vos livres",
  discoveryTab_starred: "Favoris",
  discoveryTab_explore: "Explorer",
  discoverySearch: "Rechercher des livres",
  discoveryClear: "Effacer la recherche",
  clearSearch: "Effacer la recherche",
  discoveryOpen: "Ouvrir {{name}}",
  discoveryStar: "Ajouter {{name}} aux favoris",
  discoveryUnstar: "Retirer {{name}} des favoris",
  discoveryPrivate: "Privé",
  discoveryPublic: "Public",
  discoveryCurrent: "Actuel",
  discoveryLoading: "Chargement des livres…",
  discoveryLoadMore: "Charger la suite",
  discoveryRetry: "Réessayer",
  discoveryNoMatches: "Aucun livre ne correspond à votre recherche.",
  discoveryEmpty_yours:
    "Vos livres apparaîtront ici. Explorez les livres publics pour commencer.",
  discoveryEmpty_starred:
    "Ajoutez un livre aux favoris pour le retrouver ici la prochaine fois.",
  discoveryEmpty_explore: "Aucun livre public trouvé.",
  discoveryLoadError: "Impossible de charger les livres. Réessayez.",
  discoveryActionError:
    "Impossible de terminer cette action. Vérifiez votre connexion et votre accès au livre, puis réessayez.",
  ledgerReadOnly:
    "Ce livre est en lecture seule. Choisissez un livre que vous pouvez modifier.",
  formLedgerNotSelected:
    "Ce formulaire concerne un livre qui n’est pas sélectionné.",
  ledgerGoneTitle: "Ce livre n’est plus disponible",
  ledgerGoneMessage:
    "Il a été supprimé, renommé ou n’est plus partagé. Choisissez un autre livre pour continuer.",
  ledgerEditorNotUtf8:
    "Ce fichier n’est pas du texte UTF-8. Le modifier ici changerait certains de ses caractères ; il s’ouvre donc en lecture seule. Modifiez-le sur un ordinateur.",
  ledgerEditorTooLarge:
    "Ce fichier est trop volumineux pour s’ouvrir sur votre téléphone ; il est donc en lecture seule. Modifiez-le sur un ordinateur.",
  ledgerEditorTooLargeToEdit:
    "Ce fichier dépasse 1 Mio, plus que ce qu’on peut enregistrer depuis le téléphone ; il est donc en lecture seule. Modifiez-le sur le web ou avec la CLI.",

  // bottom tab bar
  home: "Accueil",
  ledger: "Grand livre",
  files: "Fichiers",
  journal: "Journal",
  settings: "Paramètres",
  merchants: "Commerçants",
  openInBrowser: "Ouvrir dans le navigateur",
  shareLink: "Partager le lien",
  copyLink: "Copier le lien",
  drawerCurrentLedger: "Livre actuel",
  drawerNew: "Nouveau",
  drawerLedgerActions: "Actions pour {{name}}",
  drawerPrivateLinkHint:
    "Les destinataires doivent avoir accès au livre pour ouvrir ce lien.",
  drawerPublicLinkHint:
    "Toute personne disposant du lien peut consulter ce livre.",
  merchantsSearchPlaceholder: {
    one: "Rechercher {{count}} commerçant…",
    many: "Rechercher {{count}} commerçants…",
    other: "Rechercher {{count}} commerçants…",
  },
  merchantsTransactionCount: {
    one: "{{count}} transaction",
    many: "{{count}} transactions",
    other: "{{count}} transactions",
  },
  merchantsEmptyTitle: "Aucun commerçant pour l'instant",
  merchantsEmptyMessage:
    "Les bénéficiaires de vos transactions apparaîtront ici sous forme d'annuaire consultable.",
  merchantsNoSearchResults: "Aucun commerçant ne correspond à votre recherche.",
  merchantsLoadError: "Échec du chargement des commerçants",
  merchantsSortByCount: "Trier par nombre de transactions",
  merchantsSortAlphabetical: "Trier par ordre alphabétique",
  merchantsRecurringSection: "Récurrent",
  merchantsAllSection: "Tous les commerçants",
  merchantsRecurringBadge: "Récurrent",
  merchantsCadenceWeekly: "Hebdomadaire",
  merchantsCadenceBiweekly: "Toutes les 2 semaines",
  merchantsCadenceSemimonthly: "Deux fois par mois",
  merchantsCadenceMonthly: "Mensuel",
  merchantsCadenceBimonthly: "Tous les 2 mois",
  merchantsCadenceQuarterly: "Trimestriel",
  merchantsCadenceSemiannual: "Tous les 6 mois",
  merchantsCadenceYearly: "Annuel",
  merchantsCadenceIrregular: "Irrégulier",
  merchantsCadenceUnknown: "Historique insuffisant",
  merchantsCadenceInactive: "Aucun paiement récent",
  merchantsNextExpected: "Prochain {{date}}",
  merchantsDueOn: "À payer le {{date}}",
  merchantsOverdue: "En retard",
  merchantsLastPaid: "Dernier paiement {{date}}",
  merchantsScheduled: "Prévu le {{date}}",
  merchantsTypicalApprox: "environ {{amount}}",
  merchantsRecurringToggle: "Récurrent",
  merchantsRecurringToggleHelper:
    "Si ce commerçant est traité comme récurrent. Un choix manuel prime sur la détection et reste sur cet appareil.",
  merchantDetailDateRange: "{{first}} – {{last}}",
  merchantDetailLoadError: "Échec du chargement du commerçant",
  merchantDetailEmptyTitle: "Aucune transaction",
  merchantDetailEmptyMessage:
    "Aucune transaction ne correspond exactement à ce commerçant.",
  merchantDetailLoadingMore: "Chargement…",
  // mine
  reviewApp: "Vous aimez ? Laissez un avis :)",
  helpCenter: "Centre d'aide",
  currentLanguage: "Langue",
  currentVersion: "Version",
  theme: "Thème",
  themeLight: "Clair",
  themeDark: "Sombre",
  themeSystem: "Système",
  // layout direction — only a switch that crosses it costs a restart
  restartForLayoutTitle: "Redémarrer pour changer la mise en page",
  restartForLayoutMessage:
    "{{language}} se lit dans l'autre sens, Beancount doit donc redémarrer pour se disposer correctement. Si vous passez, la langue change maintenant et la mise en page suivra à la prochaine ouverture de l'application.",
  restartNow: "Redémarrer maintenant",
  // logout alert
  logoutAlertMsg: "Êtes-vous sûr de vouloir vous déconnecter ?",
  logoutAlertCancel: "Annuler",
  logoutAlertConfirm: "Se déconnecter",
  logout: "Déconnexion",
  // Offline / stale cache
  staleDataNotice: "Chiffres en cache — ils peuvent être obsolètes",
  // delete account alert
  deleteAccountAlertMsg:
    "Êtes-vous sûr de vouloir supprimer votre compte ? Cette action ne peut pas être annulée et supprimera définitivement toutes vos données.",
  deleteAccountAlertCancel: "Annuler",
  deleteAccountAlertConfirm: "Supprimer le compte",
  deleteAccount: "Supprimer le compte",
  deleteAccountDescription: "Supprimer définitivement votre compte et données",
  ledgers: "Grands livres",
  deleteAccountConfirmTitle: "Confirmer la suppression du compte",
  deleteAccountConfirmMessage:
    'Pour confirmer, veuillez saisir "sudo delete my account" ci-dessous :',
  deleteAccountConfirmPhrase: "sudo delete my account",
  deleteAccountConfirmMismatch: "Saisissez la phrase exactement comme indiqué.",
  deleteAccountConfirmPlaceholder: "Saisissez la phrase ici",
  deleteAccountSuccess: "Compte supprimé",
  deleteAccountFailed: "Impossible de supprimer le compte. Veuillez réessayer.",
  deleteAccountInProgress: "Suppression du compte…",
  deleteAccountAppStoreTitle: "Votre abonnement App Store reste facturé",
  deleteAccountAppStoreMessage:
    "Supprimer votre compte ne le résilie pas. Apple continue de vous facturer jusqu’à ce que vous le résiliiez dans les réglages d’abonnement de votre compte Apple.",
  deleteAccountAppStoreContinue: "Continuer",
  // settings sections
  appSettings: "Paramètres de l'application",
  accountSettings: "Compte",
  plan: "Forfait",
  planFree: "Forfait gratuit",
  planPremium: "Premium",
  planGrowth: "Croissance",
  planOrganization: "Organisation",
  planEnterprise: "Entreprise",
  planMonthly: "Mensuel",
  planYearly: "Annuel",
  planRenewsOn: "Se renouvelle le {{date}}",
  planEndsOn: "Prend fin le {{date}}",
  planChangesOn: "Change le {{date}}",
  planChangesToOn: "Passe à {{plan}} le {{date}}",
  planPaymentFailed: "Échec du paiement du renouvellement",
  planStartsOn: "Commence le {{date}}",
  planDeferredStartAppStore:
    "Votre forfait App Store prend fin le {{date}}. Ce forfait commence alors.",
  planDeferredStartGooglePlay:
    "Votre forfait Google Play prend fin le {{date}}. Ce forfait commence alors.",
  planBilledByStripe: "Facturé via Stripe",
  planBilledByAppStore: "Facturé via l’App Store",
  planBilledByGooglePlay: "Facturé via Google Play",
  planManagedOnIos: "Géré sur iPhone ou iPad",
  planManagedOnAndroid: "Géré sur un appareil Android",
  planSheetHeading: "Choisir un forfait",
  planRowLedgers: "Grands livres",
  planRowCollaborators: "Collaborateurs par grand livre",
  planRowEntries: "Écritures par grand livre",
  planRowLedgerSize: "Taille par grand livre",
  planRowAiTokens: "Jetons de l’Assistant IA par mois",
  planUnlimited: "Illimité",
  planPricePerMonth: "{{price}} par mois",
  planPricePerYear: "{{price}} par an",
  planRenewalAppStore:
    "Les forfaits se renouvellent automatiquement au prix indiqué, chaque mois ou chaque année, jusqu’à leur résiliation. Votre compte Apple est débité lorsque vous confirmez l’achat, puis dans les 24 heures précédant la fin de chaque période. Pour arrêter le prochain renouvellement, résiliez au moins 24 heures avant la fin de la période dans les réglages d’abonnement de votre compte Apple.",
  planRenewalGooglePlay:
    "Les forfaits se renouvellent automatiquement au prix indiqué, chaque mois ou chaque année, jusqu’à leur résiliation. Votre compte Google Play est débité lorsque vous confirmez l’achat, puis au début de chaque période. Vous pouvez résilier à tout moment dans les abonnements Google Play. Le forfait reste actif jusqu’à la fin de la période payée.",
  planTermsOfUse: "Conditions d’utilisation",
  planPrivacyPolicy: "Politique de confidentialité",
  planManageSubscription: "Gérer l’abonnement",
  planRequestRefund: "Demander un remboursement",
  planStoreActionFailed: "Impossible d’ouvrir la boutique. Réessayez.",
  planSubscribe: "S’abonner",
  planChangeToThis: "Passer à ce forfait",
  planSeePlans: "Voir les forfaits",
  planOverlapAppStore:
    "Votre forfait actuel reste actif jusqu’au {{date}}, et l’App Store vous facture aujourd’hui.",
  planOverlapGooglePlay:
    "Votre forfait actuel reste actif jusqu’au {{date}}, et Google Play vous facture aujourd’hui.",
  planPurchaseDone: "Votre forfait est actif.",
  planChangeScheduled:
    "Votre changement de forfait est enregistré. Il prendra effet quand la boutique l’appliquera.",
  planChangeAtRenewal:
    "Votre changement de forfait est enregistré. Il prendra effet à votre prochain renouvellement.",
  planPurchaseWaiting:
    "Cet achat attend une approbation ou un paiement. Votre forfait commencera dès que la boutique l’aura finalisé.",
  planPurchaseOwnedElsewhere:
    "Cet achat appartient à un autre compte Beancount, {{email}}. Connectez-vous avec ce compte pour l’utiliser, ou écrivez à support@beancount.io.",
  planPurchaseOwnedElsewhereUnnamed:
    "Cet achat appartient à un autre compte Beancount. Connectez-vous avec ce compte pour l’utiliser, ou écrivez à support@beancount.io.",
  planPurchaseInvalid:
    "L’achat n’a pas pu être confirmé auprès de la boutique. Si vous avez été débité, écrivez à support@beancount.io.",
  planPurchaseNotConfirmed:
    "Votre achat n’a pas encore pu être confirmé. L’app réessaiera à sa prochaine ouverture.",
  planPurchaseFailed: "L’achat n’a pas abouti. Réessayez.",
  planRestorePurchases: "Restaurer les achats",
  planRestoreNothing: "Aucun abonnement à restaurer.",
  planRestoreFailed: "Impossible de restaurer vos achats. Veuillez réessayer.",
  planBillingGraceAppStore:
    "L’App Store n’a pas pu renouveler votre forfait. Il reste actif pendant que le paiement est retenté. Mettez à jour votre moyen de paiement pour le conserver.",
  planBillingGraceGooglePlay:
    "Google Play n’a pas pu renouveler votre forfait. Il reste actif pendant que le paiement est retenté. Mettez à jour votre moyen de paiement pour le conserver.",
  planBillingHoldAppStore:
    "L’App Store n’a pas pu encaisser votre paiement : votre forfait est donc suspendu. Mettez à jour votre moyen de paiement pour le rétablir.",
  planBillingHoldGooglePlay:
    "Google Play n’a pas pu encaisser votre paiement : votre forfait est donc suspendu. Mettez à jour votre moyen de paiement pour le rétablir.",
  planPaysTwiceAppStore:
    "Vous payez en double : via Stripe et l’App Store. Vous pouvez résilier ici votre forfait App Store.",
  planPaysTwiceAppStoreOnAndroid:
    "Vous payez en double : via Stripe et l’App Store. Le forfait App Store se gère sur iPhone ou iPad.",
  planPaysTwiceGooglePlay:
    "Vous payez en double : via Stripe et Google Play. Vous pouvez résilier ici votre forfait Google Play.",
  planPaysTwiceGooglePlayOnIos:
    "Vous payez en double : via Stripe et Google Play. Le forfait Google Play se gère sur un appareil Android.",
  planPaysTwiceStoresOnIos:
    "Vous payez en double : via l’App Store et Google Play. Vous pouvez résilier ici votre forfait App Store. Le forfait Google Play se gère sur un appareil Android.",
  planPaysTwiceStoresOnAndroid:
    "Vous payez en double : via l’App Store et Google Play. Vous pouvez résilier ici votre forfait Google Play. Le forfait App Store se gère sur iPhone ou iPad.",
  planChangeOtherGoogleAccount:
    "Ce forfait a été acheté avec un autre compte Google. Modifiez-le depuis ce compte dans Google Play.",
  supportSettings: "Support",
  signIn: "Se connecter",
  sessionEndedNotice:
    "Votre session a expiré. Reconnectez-vous pour continuer.",
  signUp: "S'inscrire",
  serverSettings: "Serveur",
  serverSettingsDescription:
    "Connectez-vous à un serveur Beancount.io compatible. Utilisez uniquement un serveur de confiance : il recevra vos identifiants de connexion.",
  serverUrl: "URL du serveur",
  serverUrlHelper:
    "Saisissez l'URL de base, par exemple https://ledger.example.com/. HTTPS est obligatoire hors développement local.",
  serverUrlEmpty: "Saisissez une URL de serveur.",
  serverUrlInvalid: "Saisissez une URL HTTP ou HTTPS complète.",
  serverUrlCredentials:
    "Les URL de serveur ne peuvent pas contenir de nom d'utilisateur ni de mot de passe.",
  serverUrlQuery:
    "Les URL de serveur ne peuvent pas contenir de requête ni de fragment.",
  serverUrlInsecure:
    "Utilisez HTTPS. HTTP est disponible uniquement pour localhost dans les builds de développement.",
  testConnection: "Tester la connexion",
  serverConnectionSuccess: "Connecté à un serveur Beancount.io compatible.",
  serverConnectionTimeout: "Le serveur n'a pas répondu à temps.",
  serverConnectionUnreachable: "Impossible de joindre ce serveur.",
  serverConnectionIncompatible:
    "Ce serveur n'expose pas l'API Beancount.io requise.",
  serverConnectionOlder:
    "Ce serveur est plus ancien que l'application. Vous pouvez vous connecter, mais certaines fonctions peuvent ne pas marcher.",
  serverConnectionNotConfigured:
    "Ce serveur n'est pas encore configuré pour la connexion.",
  serverConnectionMismatch:
    "Cette adresse ne correspond pas à celle que le serveur indique. Ouvrez les réglages du serveur et testez la connexion.",
  serverConnectionCanonical: "Ce serveur s'identifie comme {{url}}.",
  serverUseCanonical: "Utiliser cette adresse",
  serverConnectionAdvisory:
    "Vous pouvez tout de même enregistrer cette URL et vous connecter quand le serveur sera disponible.",
  restoreDefaultServer: "Rétablir la valeur par défaut Beancount.io",
  backToSignIn: "Retour à la connexion",
  signInFailed: "Impossible de terminer la connexion. Veuillez réessayer.",
  signUpFailed: "Impossible de terminer l'inscription. Veuillez réessayer.",
  addTransaction: "Ajouter une transaction",
  assets: "Actifs",
  expenses: "Dépenses",
  income: "Revenus",
  quickAdd: "Ajout rapide",
  enterNewTransaction: "Saisir une transaction",
  multiPostingsTitle: "Nouvelle transaction",
  addPosting: "Ajouter une écriture",
  remainderLabel: "Solde restant",
  autoLabel: "auto",
  postingAccount: "Choisir un compte",
  multiPostingsInvalidBalance: "La somme des écritures doit être nulle",
  multiPostingsMissingAccount: "Chaque écriture doit avoir un compte",
  multiPostingsZeroAmount: "Chaque écriture doit avoir un montant non nul",
  multiPostingsAmountFormat:
    "Utilisez des chiffres et un seul point décimal, par exemple 1234.56",
  amountAmbiguous: "Quel montant entendez-vous par « {{text}} » ?",
  amountRecordedAs: "Enregistré comme {{value}}",
  accountPicker: "Sélecteur de compte",
  accountPickerSearchPlaceholder: "Rechercher des comptes",
  accountPickerRecent: "Récents",
  accountPickerAllTab: "Tous",
  accountPickerNoResults: "Aucun compte correspondant",
  accountPickerCreate: "Créer « %{name} »",
  accountPickerClosedOn: "{{name}} a été clôturé le {{date}}",
  accountPickerOpensOn:
    "{{name}} ouvre le {{date}}. Changez la date pour l'utiliser.",
  accountPickerOpenLater:
    "Vos comptes ouvrent le {{date}}. Changez la date pour les utiliser.",
  accountPickerNoAccounts: "Ce grand livre n'a encore aucun compte.",
  accountPickerNoBudgetAccounts:
    "Ce grand livre n'a encore aucun compte de revenus ou de dépenses.",
  accountPickerNoBudgetAccountOpen:
    "Aucun compte de revenus ou de dépenses n'est ouvert au {{date}}.",
  accountPickerBudgetOpensLater:
    "Votre prochain compte de revenus ou de dépenses ouvre le {{date}}. Changez la date pour l'utiliser.",
  cancel: "Annuler",
  confirm: "Confirmer",
  saving: "Enregistrement…",
  deleting: "Suppression…",
  saveSuccess: "Transaction enregistrée !",
  saveFailed: "Échec de l'enregistrement",
  profilePartialSave:
    "Le nom d'utilisateur est enregistré, mais votre nom n'a pas pu l'être. Réessayez.",
  accounts: "Comptes",
  // Column header for the Accounts tab's account column. The balance column
  // reuses `balance`; each root row states its own valuation basis.
  account: "Compte",
  atCost: "{{amount}} au coût",
  postingCost: "coût {{amount}}",
  postingPrice: "prix {{amount}}",
  notInTotal: "Hors total : {{amounts}}",
  spendingLastMonthNotInTotal: "Le mois dernier, hors total : {{amounts}}",
  atMarket: "{{amount}} à la valeur de marché",
  atMarketValue: "À la valeur de marché",
  pricesNotUpdatedSince: {
    one: "{{count}} prix non mis à jour depuis le {{date}}",
    many: "{{count}} prix non mis à jour depuis le {{date}}",
    other: "{{count}} prix non mis à jour depuis le {{date}}",
  },
  atCostNoPriceCount: {
    one: "{{count}} au coût (sans prix)",
    many: "{{count}} au coût (sans prix)",
    other: "{{count}} au coût (sans prix)",
  },
  notInTotalCount: {
    one: "{{count}} hors total",
    many: "{{count}} hors total",
    other: "{{count}} hors total",
  },
  valuationDetailsTitle: "Avoirs et prix",
  valuationDetailsHint: "Affiche les avoirs derrière ce total",
  valuationNoPrice: "Sans prix",
  valuationNotUpdated: "Non mis à jour",
  valuationAtCostTag: "Au coût",
  valuationNotInTotalTag: "Hors total",
  valuationPriceDate: "Prix du {{date}}",
  valuationLivePrice: "Prix en direct",
  updatePricesOnWeb: "Mettre à jour les prix sur le web",
  costBasisLine: "Coût {{cost}} · Résultat latent {{gain}}",
  liabilities: "Passifs",
  equity: "Capitaux propres",
  noDataCharts: "Ajoutez rapidement pour afficher les graphiques",
  notEnoughChartData: "Pas encore assez de données pour le graphique",
  chartSummary:
    "Solde initial {{startValue}}. De {{start}} à {{end}}, solde final {{endValue}}. Minimum {{low}}, maximum {{high}}.",
  chartPointValue: "{{period}}, {{value}}, {{change}} depuis le début",
  chartAdjustHint: "Balayez vers le haut ou le bas pour parcourir les mois",
  chartAdjustHintAndroid: "Ouvrez le menu d'actions pour parcourir les mois",
  done: "Terminé",
  payee: "Bénéficiaire",
  narration: "Libellé",
  suggestions: "Suggestions",
  from: "De",
  to: "À",
  date: "Date",
  save: "Enregistrer",
  pleaseInput: "Veuillez saisir…",
  inviteFriends: "Inviter des amis",
  inviteSummary:
    "Partagez cet outil professionnel de gestion financière et aidez les autres à bâtir leur avenir financier.",
  referral: "Parrainage",
  copy: "Copier",
  copied: "Copié",
  share: "Partager",
  rewardSummary: "Inviter des amis",
  rewardDetail:
    "Partagez cet outil professionnel de gestion financière et aidez les autres à bâtir leur avenir financier.",
  recommend:
    "Je souhaite partager cet outil professionnel de gestion financière qui m'a aidé à organiser efficacement mes finances.",
  shareError: "Échec du partage",
  loading: "chargement…",
  "01": "JANV",
  "02": "FÉV",
  "03": "MARS",
  "04": "AVR",
  "05": "MAI",
  "06": "JUIN",
  "07": "JUIL",
  "08": "AOÛT",
  "09": "SEPT",
  "10": "OCT",
  "11": "NOV",
  "12": "DÉC",
  // transactions screen
  transactionsWelcomeTitle: "Bienvenue dans vos transactions ! 🧾",
  transactionsWelcomeMessage:
    "Vous n'avez encore enregistré aucune transaction.",
  transactionsWelcomeInstructions: "Pour commencer :",
  transactionsWelcomeInstruction2:
    "Importez des fichiers beancount depuis l'interface web",
  transactionsWelcomeInstruction3: "Importez vos données comptables existantes",
  transactionsWelcomeInstructionFinal:
    "Dès que vous ajoutez des transactions, elles apparaissent ici.",
  transactionsNoSearchResults:
    "Aucune transaction ne correspond à votre recherche ou à vos filtres.",
  transactionsLoadError: "Échec du chargement des transactions",
  transactionsAccountFilterRefused:
    "Le filtre de compte ne peut pas être utilisé.",
  clearAccountFilter: "Effacer le filtre de compte",
  // transactions filter modal
  filters: "Filtres",
  filtersActive: "Actifs : {{count}}",
  clearAccount: "Effacer le compte",
  filterStatus: "Statut",
  filterDateRange: "Période",
  filterDateRangeInvalid:
    "La date de fin doit être égale ou postérieure à la date de début.",
  filterAccount: "Compte",
  allAccounts: "Tous les comptes",
  rangeCustom: "Personnalisée",
  startDate: "Du",
  endDate: "Au",
  apply: "Appliquer",
  reset: "Réinitialiser",
  // shared labels & the open-account flow
  transactions: "Transactions",
  search: "Rechercher",
  unknown: "Inconnu",
  openAccount: "Ouvrir un compte",
  accountType: "Type de compte",
  currency: "Devise",
  openDate: "Date d'ouverture",
  chooseAccountType: "Choisir le type de compte",
  chooseCurrency: "Choisir la devise",
  openAccountNamePlaceholder: "Bank:Checking",
  openAccountNoCurrency: "Aucune devise",
  openAccountOtherCurrency: "Autre…",
  openAccountOtherCurrencyTitle: "Autre devise",
  openAccountOtherCurrencyMessage:
    "Saisissez un code de devise ou d'actif, comme EUR ou VTI.",
  openAccountCurrencyInvalid:
    "Utilisez des majuscules, des chiffres et ' . _ -, en commençant par une lettre, comme EUR ou VTI.",
  openAccountSaving: "Ouverture…",
  openAccountFailed: "Impossible d'ouvrir le compte. Veuillez réessayer.",
  ledgerWouldBreak:
    "Cela ajouterait une erreur à votre grand livre : {{detail}}",
  ledgerRefusalLine: "ligne {{line}}",
  ledgerRefusalNearEntry: "près de cette écriture",
  ledgerRefusalUnbalanced:
    "les écritures ne sont pas équilibrées, il reste {{residual}}",
  ledgerRefusalQuoteHint:
    'Pour mettre un guillemet dans un texte, écrivez-le \\".',
  ledgerWriteOffline: "Vous êtes hors ligne. Rien n'a été enregistré.",
  ledgerWriteUnconfirmed:
    "Le serveur n'a pas confirmé l'enregistrement. Vérifiez avant de réessayer.",
  ledgerWriteEarlierSave:
    "Non enregistré. Cette écriture est peut-être déjà dans votre grand livre après un enregistrement précédent.",
  earlierSaveHint:
    "Si vous trouvez l'écriture précédente, corrigez-la à cet endroit. Sinon, enregistrez à nouveau dans une minute, ou enregistrez celle-ci comme une autre écriture.",
  earlierSaveCheck: "Vérifier le grand livre",
  earlierSaveAnother: "Enregistrer comme une autre écriture",
  saveAnywayHint:
    "Si l'écriture est correcte telle quelle, vous pouvez l'enregistrer quand même.",
  saveAnyway: "Enregistrer quand même",
  ledgerDeleteOffline: "Vous êtes hors ligne. Rien n'a été supprimé.",
  ledgerDeleteUnconfirmed:
    "Le serveur n'a pas confirmé la suppression. Vérifiez avant de réessayer.",
  ledgerWriteRateLimited:
    "Trop de modifications à la fois. Patientez un instant et réessayez.",
  savedListUpdating: "Modification enregistrée. La liste se met encore à jour.",
  ledgerInvalidAccount: "{{value}} n'est pas un nom de compte valide.",
  ledgerInvalidCurrency: "{{value}} n'est pas une devise valide.",
  ledgerInvalidTag:
    "#{{value}} ne peut pas servir d'étiquette. Utilisez uniquement les lettres A–Z, des chiffres et - _ . /",
  ledgerInvalidLink:
    "^{{value}} ne peut pas servir de lien. Utilisez uniquement les lettres A–Z, des chiffres et - _ . /",
  ledgerInvalidFlag: "{{value}} ne peut pas servir de drapeau.",
  ledgerEntryOneAtATime: "Modifiez une seule écriture à la fois.",
  ledgerEntryIndent: "Indentez les lignes de mouvement sous la ligne de date.",
  ledgerEntryDashedDate:
    "Écrivez la date sous la forme {{date}}. C'est la même date, dans la forme qu'enregistre l'application.",
  ledgerEntryDateIndented:
    "La date doit commencer la ligne : supprimez l'espace qui la précède.",
  ledgerEntryNotAnEntry:
    "Les options, les plugins et les inclusions ne sont pas des écritures. Modifiez-les dans l'éditeur de fichier du grand livre.",
  ledgerEntryControlCharacter:
    "Cette modification ajoute un caractère de contrôle invisible ({{code}}). Supprimez-le et enregistrez à nouveau.",
  openAccountInvalidRoot: "Choisissez un type de compte valide.",
  openAccountNameRequired: "Saisissez au moins un élément du nom.",
  openAccountEmptyComponent: "Les éléments du nom ne peuvent pas être vides.",
  openAccountNamePreview: "Sera créé sous le nom {{account}}",
  openAccountAlreadyOpen: "{{account}} est déjà ouvert dans ce grand livre.",
  openAccountClosesLater:
    "{{account}} est déjà ouvert dans ce grand livre et sera clôturé le {{date}}.",
  openAccountOpensLater:
    "{{account}} figure déjà dans ce grand livre et s'ouvre le {{date}}.",
  openAccountClosed:
    "{{account}} a été clôturé le {{date}} et ne peut pas être rouvert.",
  openAccountFirstComponentStart:
    "La partie juste après {{root}} doit commencer par une majuscule ou un chiffre de 0 à 9 — « {{component}} » ne le fait pas. Une partie plus bas peut commencer par une lettre comme 食, par exemple Expenses:Food:食物.",
  openAccountUppercaseComponent:
    "Chaque élément du nom doit commencer par une majuscule ou un chiffre.",
  openAccountInvalidCharacters:
    "N'utilisez que des lettres, des chiffres et des traits d'union dans les noms de compte.",
  transaction: "Transaction",
  transactionActions: "Actions de la transaction",
  loadingMore: "Chargement en cours…",
  noMoreEntries: "Aucune autre entrée",
  loadMoreFailed: "Impossible de charger d'autres écritures.",
  a11yTapToExpand: "Touchez deux fois pour développer",
  a11yTapToCollapse: "Touchez deux fois pour réduire",
  noEntries: "Aucune entrée",
  accountDetailUnavailable:
    "Ce compte n'est pas disponible dans le grand livre sélectionné.",
  accountDetailUnknown: "Aucun compte nommé {{account}} dans ce grand livre.",
  transactionDetailUnavailable:
    "Cette transaction n'est pas disponible dans le grand livre sélectionné.",
  transactionDetailRemoved:
    "Cette transaction a été modifiée ou supprimée. Revenez en arrière pour voir la liste à jour.",
  entryDetailRemoved:
    "Cette écriture a été modifiée ou supprimée. Revenez en arrière pour voir la liste à jour.",
  transactionErrorOpenFile: "Ouvrir dans l'éditeur de fichiers",
  pluginCopyNotice:
    "Un plugin a généré cette écriture à partir d'une autre ; elle ne peut donc pas être modifiée ni supprimée ici.",
  pluginCopyOpenSource: "Ouvrir l'écriture source",
  paddingNotice:
    "Beancount a inséré cet ajustement pour une vérification de solde ; il ne peut donc pas être modifié ni supprimé ici.",
  editEntry: "Modifier l'écriture",
  merchantDetailUnavailable:
    "Ce marchand n'est pas disponible dans le grand livre sélectionné.",
  commitDetailUnavailable:
    "Cette modification n'est pas disponible dans le grand livre sélectionné.",
  commitDetailGone: "Ce commit n'est plus disponible.",
  fileEditorUnavailable:
    "Ce fichier n’est pas disponible dans le registre sélectionné.",
  journalLoadError: "Échec du chargement du journal",
  // entry context (transactions screen)
  journalError: "Erreur",
  journalNoData: "Aucune donnée de contexte d'entrée disponible",
  dateSectionHeaderTotal: "{{date}}, total du jour {{total}}",
  journalEntryContext: "Contexte de l'entrée",
  journalBalancesBefore: "Soldes avant l'entrée",
  journalBalancesAfter: "Soldes après l'entrée",
  journalSource: "Code source",
  // directive types & entry filters
  open: "Ouverture",
  close: "Clôture",
  balance: "Solde",
  balanceOffBy: "Écart de {{amount}}",
  note: "Note",
  document: "Document",
  pad: "Ajustement",
  price: "Cours",
  custom: "Personnalisée",
  event: "Événement",
  query: "Requête",
  commodity: "Devise ou actif",
  cleared: "Pointée",
  pending: "En attente",
  entryUpcoming: "À venir",
  entryForecast: "Prévision",
  entryNotBooked: "Non comptabilisée, non comptée",
  other: "Autres",
  budget: "Budget",
  metadata: "Métadonnées",
  accountOwnPostings: "{{name}} (propres)",
  accountClosedOn: "Clôturé · {{date}}",
  postings: "Écritures",
  details: "Détails",
  tags: "Étiquettes",
  links: "Liens",
  showMarkedTransactions: "Afficher les transactions avec {{mark}}",
  // reports tab
  reports: "Rapports",
  netProfit: "Résultat net",
  cashFlow: "Flux de trésorerie",
  cashFlowRefunds: "Remboursements",
  cashFlowClawbacks: "Reprises",
  moneyFlow: "Flux d’argent",
  cashFlowEmpty: "Aucun flux de trésorerie sur cette période",
  savings: "Épargne",
  // feed
  latestUpdates: "Dernières modifications",
  // unmatched route fallback
  notFoundTitle: "Page introuvable",
  notFoundBody: "Ce lien ne mène nulle part dans l'application.",
  notFoundGoHome: "Aller à l'accueil",
  // home dashboard
  seeAll: "Tout voir",
  seeAllCard: "Tout voir : {{title}}",
  seeAllAccounts: "Voir tous les comptes",
  netWorth: "Patrimoine net",
  noAccounts: "Aucun compte",
  reportsNoExpenses: "Aucune dépense sur cette période",
  reportsNoIncome: "Aucun revenu sur cette période",
  recentTransactions: "Transactions récentes",
  recentTransactionsEmpty: "Pas encore de transactions",
  recentTransactionsUpcoming:
    "Rien jusqu'à aujourd'hui. Les écritures à venir figurent dans Transactions.",
  recentTransactionsEmptyRange: "Aucune transaction sur cette période",
  spending: "Dépenses",
  spendingSubtitle: "Ce mois-ci par rapport au mois dernier",
  spendingChartSummary:
    "Dépenses : le mois dernier {{lastMonth}}, ce mois-ci {{thisMonth}}.",
  spendingEmpty: "Aucune dépense pour l'instant",
  spendingEmptyRecent: "Aucune dépense ce mois-ci ni le mois dernier",
  thisMonth: "Ce mois-ci",
  lastMonth: "Mois dernier",
  range1M: "1M",
  range3M: "3M",
  range6M: "6M",
  rangeYTD: "ANN",
  range1Y: "1A",
  rangeLastYear: "AP",
  rangeAll: "TOUT",
  rangeSpoken1M: "1 mois",
  rangeSpoken3M: "3 mois",
  rangeSpoken6M: "6 mois",
  rangeSpokenYTD: "Depuis le début de l'année",
  rangeSpoken1Y: "1 an",
  rangeSpokenLastYear: "Année dernière",
  rangeSpokenAll: "Toute la période",
  // edit / delete transaction
  editTransaction: "Modifier la transaction",
  deleteTransaction: "Supprimer",
  deleteTransactionTitle: "Supprimer la transaction",
  deleteTransactionMessage:
    "Voulez-vous vraiment supprimer cette transaction ? Cette action est irréversible.",
  deleteSuccess: "Transaction supprimée",
  deleteFailed: "Échec de la suppression de la transaction",
  deleteTransactionChanged:
    "Cette transaction a été modifiée ailleurs. Revenez en arrière et rouvrez-la pour la supprimer.",
  deleteAnywayHint:
    "Si la transaction doit être supprimée, vous pouvez la supprimer quand même.",
  deleteAnyway: "Supprimer quand même",
  editSuccess: "Transaction enregistrée",
  editFailed: "Échec de l'enregistrement de la transaction",
  editTransactionEmpty:
    "Une écriture vide ne peut pas être enregistrée. Pour supprimer la transaction, utilisez Supprimer dans son détail.",
  editTransactionLoadFailed: "Échec du chargement de la transaction",
  editTransactionSource:
    "Modifiez le source beancount ci-dessous. Une somme de contrôle obsolète ou un beancount invalide sera refusé avec une erreur.",
  editConflict:
    "La transaction a été modifiée ailleurs. Rechargez puis réessayez.",
  editEntrySuccess: "Écriture enregistrée",
  editEntryFailed: "Échec de l'enregistrement de l'écriture",
  editEntryEmpty:
    "Une écriture vide ne peut pas être enregistrée. Pour supprimer l'écriture, effacez-la dans l'éditeur de fichier du grand livre.",
  editEntryLoadFailed: "Échec du chargement de l'écriture",
  editEntryConflict:
    "L'écriture a été modifiée ailleurs. Rechargez puis réessayez.",
  // receipt capture
  scanReceipt: "Scanner un reçu",
  receiptTakePhoto: "Prendre une photo",
  receiptChooseLibrary: "Choisir dans la galerie",
  receiptFlash: "Flash",
  receiptFlashOff: "Désactivé",
  receiptFlashOn: "Activé",
  receiptRetake: "Reprendre",
  receiptTryAgain: "Réessayer",
  receiptUpload: "Envoyer",
  receiptOpenSettings: "Ouvrir Réglages",
  receiptAllowCamera: "Autoriser la caméra",
  receiptCancel: "Annuler",
  receiptUploading: "Envoi de la photo…",
  receiptUploadingProgress: "Envoi de la photo… {{percent}} %",
  receiptParsing: "L'IA lit votre reçu…",
  receiptRevealTitle: "Voici ce que nous avons lu",
  receiptRevealSpoken: "Reçu lu : {{summary}}",
  // Deliberately a proposal: nothing is written to the ledger until the user
  // saves on the next screen.
  receiptRevealHint:
    "Rien n'est encore enregistré — vérifiez les détails à l'écran suivant.",
  total: "Total",
  receiptParseFailed: "Impossible de lire le reçu. Veuillez réessayer.",
  receiptParseFailedCharged:
    "Impossible de lire le reçu. Cette tentative a utilisé une partie de votre quota d'IA du mois.",
  receiptNotAvailable:
    "La numérisation des reçus n'est pas configurée sur ce serveur.",
  receiptUploadFailed: "Échec de l'envoi. Veuillez réessayer.",
  receiptCameraPermission:
    "L'accès à l'appareil photo est nécessaire pour photographier votre reçu. Activez-le dans Réglages.",
  receiptLibraryPermission:
    "L'accès à la galerie est nécessaire pour choisir un reçu. Activez-le dans Réglages.",
  receiptCameraNotReady:
    "L'appareil photo n'est pas prêt. Réessayez ou choisissez dans vos photos.",
  receiptTooLarge:
    "Cette image est trop grande pour être lue (plus de 5 Mo, ou plus de 8000 pixels par côté). Choisissez-en une plus petite.",
  receiptCurrencyFromLedger:
    "La devise n'a pas pu être lue sur le reçu. Les montants sont en {{currency}}, la devise de votre livre.",
  // notifications
  notificationsBell: "Notifications",
  notificationsTitle: "Notifications",
  notificationsErrorsSection: "Erreurs du grand livre",
  notificationsChangesSection: "Modifications récentes",
  notificationsShowMoreErrors: "Afficher plus ({{count}})",
  notificationsLedgerHealthy: "Le grand livre est sain — aucune erreur.",
  notificationsNoChanges: "Aucune modification récente.",
  notificationsShowOlder: "Afficher les modifications plus anciennes",
  commitNoMessage: "(sans message)",
  // commit detail
  commitDetailAuthor: "Auteur",
  commitDetailStats: "Statistiques",
  commitDetailFiles: "Fichiers",
  commitFileAdded: "Ajouté",
  commitFileDeleted: "Supprimé",
  commitFileRenamedFrom: "Renommé depuis {{name}}",
  commitDetailDiff: "Différences",
  commitDetailShowMore: {
    one: "Afficher {{count}} ligne de plus",
    many: "Afficher {{count}} lignes de plus",
    other: "Afficher {{count}} lignes de plus",
  },
  commitDetailNoDiff: "Aucune différence disponible.",
  commitDetailAdditions: {
    one: "+{{count}} ligne",
    many: "+{{count}} lignes",
    other: "+{{count}} lignes",
  },
  commitDetailDeletions: {
    one: "-{{count}} ligne",
    many: "-{{count}} lignes",
    other: "-{{count}} lignes",
  },
  // ledger file browser
  ledgerLoadError: "Échec du chargement",
  ledgerEmpty: "Aucun fichier",
  ledgerEmptyHint:
    "Créez ici un fichier de grand livre, ou tirez vers le bas pour actualiser.",
  ledgerRefreshHint: "Tirez vers le bas pour recharger ce dossier.",
  ledgerCreateFile: "Créer un fichier",
  ledgerCreateFileTitle: "Nouveau fichier de grand livre",
  ledgerCreateFileMessage:
    "Saisissez un nom de fichier .bean ou .beancount unique. Sans extension, .bean est ajouté.",
  ledgerCreateFilePlaceholder: "investments.bean",
  ledgerCreateFileSuccess: "{{name}} créé",
  ledgerCreateFileSuccessIn: "{{name}} créé dans {{ledger}}",
  ledgerCreateFileFailed: "Échec de la création du fichier",
  ledgerCreateFileInclude:
    "Ajouter à main.bean pour que ses écritures comptent",
  ledgerCreateFileIncludeFailed:
    "{{name}} a été créé, mais n'a pas pu être ajouté à main.bean. Ses écritures ne compteront pas tant qu'il n'est pas inclus.",
  ledgerFileNameExists: "Un fichier nommé {{name}} existe déjà",
  ledgerFolderNameExists: "Un dossier nommé {{name}} existe déjà",
  ledgerFileNameExtension: "Utilisez un nom en .bean ou .beancount",
  ledgerFileNamePath: "Utilisez un nom sans \\, .. ni nom de dossier vide",
  ledgerFileNameGit: "Impossible de créer des fichiers dans .git",
  ledgerFileNamePortable:
    'Évitez < > : " | ? *, un élément se terminant par un point ou une espace, et des noms comme con ou nul',
  ledgerDeleteFile: "Supprimer {{name}}",
  ledgerFilesFolderLabel: "{{name}}, dossier",
  ledgerFilesFileLabel: "{{name}}, fichier",
  ledgerFileNotText: "Impossible de l'ouvrir dans l'app",
  ledgerDeleteFileTitle: "Supprimer le fichier de grand livre",
  ledgerDeleteFileMessage:
    'Supprimer "{{name}}" ? Cette action est irréversible.',
  ledgerDeleteFileConfirm: "Supprimer",
  ledgerDeleteFileIncludedMessage:
    "« {{name}} » est inclus par {{includers}}. Retirer l’inclusion et supprimer le fichier ? Cette action est irréversible.",
  ledgerDeleteFileRemoveInclude: "Retirer l’inclusion et supprimer",
  ledgerDeleteFileSuccess: "{{name}} supprimé",
  ledgerDeleteFileFailed: "Échec de la suppression du fichier",
  ledgerDeleteFileChanged:
    "Ce fichier a été modifié ailleurs. La liste a été actualisée ; réessayez.",
  ledgerMainFileProtected: "main.bean ne peut pas être supprimé",
  // ledger file editor
  ledgerEditorSave: "Enregistrer",
  ledgerEditorSaving: "Enregistrement…",
  ledgerEditorLoading: "Chargement…",
  ledgerEditorSaveSuccess: "Fichier enregistré",
  ledgerEditorSaveFailed: "Échec de l'enregistrement",
  ledgerEditorSaveLeftErrorsTitle:
    "Enregistré, avec une nouvelle erreur dans le registre",
  ledgerEditorSaveLeftErrors:
    "Le fichier est enregistré, mais votre registre contient maintenant une erreur qu'il n'avait pas : {{error}}",
  ledgerEditorViewErrors: "Voir les erreurs",
  ledgerEditorLoadFailed: "Échec du chargement du fichier",
  ledgerEditorFileUnavailable: "Ce fichier n'est plus dans le grand livre.",
  ledgerEditorBackToFiles: "Retour aux fichiers",
  ledgerEditorUnsavedTitle: "Modifications non enregistrées",
  ledgerEditorUnsavedMessage: "Abandonner vos modifications ?",
  ledgerEditorDiscardChanges: "Abandonner",
  ledgerEditorConflictTitle: "Fichier modifié",
  ledgerEditorConflictMessage:
    "Ce fichier a été modifié à distance. Enregistrer votre texte par-dessus, ou le copier et charger la nouvelle version ?",
  ledgerEditorOverwrite: "Écraser",
  ledgerEditorCopyReload: "Copier et recharger",
  ledgerEditorOverwriteTitle: "Écraser les modifications distantes ?",
  ledgerEditorOverwriteMessage:
    "Votre texte remplace la version enregistrée ailleurs. Ses modifications seront perdues.",
  ledgerEditorFileGoneTitle: "Fichier supprimé",
  ledgerEditorFileGoneMessage:
    "Ce fichier a été supprimé ou déplacé ailleurs et ne peut pas être enregistré. Votre texte est toujours là : copiez-le ou enregistrez-le comme nouveau fichier au même chemin.",
  ledgerEditorRecreate: "Enregistrer comme nouveau fichier",
  ledgerEditorSaveFailedHint:
    "Votre texte est toujours là. Réessayez dans un instant.",
  ledgerEditorAccessRemoved:
    "Vous ne pouvez plus modifier ce grand livre. Votre texte est toujours là : copiez-le pour le conserver.",
  ledgerEditorAccessUnread:
    "Impossible de vérifier si vous pouvez modifier ce grand livre.",
  ledgerEditorCopyFailed:
    "Impossible de copier votre texte ; le fichier n'a donc pas été rechargé.",
  ledgerEditorReload: "Recharger",
  ledgerEditorKeepEditing: "Continuer",
  keyboardAccessoryInsert: "Insérer {{symbol}}",
  keyboardInsertDate: "Insérer la date du jour",
  keyboardInsertCleared: "Insérer le drapeau pointé",
  keyboardInsertPending: "Insérer le drapeau en attente",
  keyboardInsertQuotes: "Insérer des guillemets",
  keyboardInsertColon: "Insérer deux-points",
  keyboardInsertTab: "Insérer une tabulation",
  keyboardInsertMinus: "Insérer un moins",
  keyboardInsertTag: "Insérer une étiquette",
  keyboardInsertLink: "Insérer un lien",
  keyboardAccessoryDismiss: "Masquer le clavier",
  ledgerEditorErrorLine: "ligne {{line}}",
  ledgerEditorJumpToLine: "Aller à la ligne {{line}}",
  ledgerEditorErrorCount: {
    one: "{{count}} erreur",
    many: "{{count}} erreurs",
    other: "{{count}} erreurs",
  },
  // budget — dated spending/income targets per account, stored as
  // `custom "budget"` directives. Copy mirrors the dashboard's page.budget.*
  // namespace so the two clients speak the same language.
  budgetActual: "Réel",
  budgetVariance: "Écart",
  budgetAboveTarget: "Au-dessus de l’objectif",
  budgetBelowTarget: "En dessous de l’objectif",
  budgetOnTarget: "Objectif atteint",
  budgetInProgress: "En cours",
  budgetHistoryCount: {
    one: "{{count}} entrée",
    many: "{{count}} entrées",
    other: "{{count}} entrées",
  },
  budgetNoBudgetsFound: "Aucun budget trouvé",
  budgetNoBudgetsFoundDescription:
    "Définissez un objectif pour un compte de revenus ou de dépenses afin de commencer le suivi.",
  budgetEmptyStateCta: "Ajouter votre premier budget",
  budgetPanelEmpty: "Définir un objectif de revenus ou de dépenses",
  budgetPanelEmptyGuest: "Connectez-vous pour fixer des objectifs de dépenses",
  budgetPanelEmptyReader: "Ce registre n'a pas de budgets",
  budgetNoBudgetsFoundReader:
    "Aucun objectif de dépenses n'a été défini dans ce registre.",
  ledgerEmptyHintReader: "Tirez vers le bas pour actualiser.",
  budgetPanelRowValue:
    "{{actual}} sur {{budget}}, {{percent}} % utilisé, {{status}}",
  budgetPanelRowValueIncome:
    "{{actual}} sur un objectif de {{budget}}, {{percent}} % atteint, {{status}}",
  budgetPanelRowValueNoBudget: "{{actual}} sur {{budget}}, {{status}}",
  budgetPercentUsed: "{{percent}} % utilisé",
  budgetPercentReached: "{{percent}} % atteint",
  budgetStartsOn: "Commence le {{date}}",
  budgetLoadFailed: "Échec du chargement des budgets",
  budgetIntervalDaily: "Quotidien",
  budgetIntervalWeekly: "Hebdomadaire",
  budgetIntervalMonthly: "Mensuel",
  budgetIntervalQuarterly: "Trimestriel",
  budgetIntervalYearly: "Annuel",
  budgetIntervalFiscalYear: "Par exercice fiscal",
  budgetIntervalFiscalQuarter: "Par trimestre fiscal",
  budgetIntervalAdjDaily: "quotidien",
  budgetIntervalAdjWeekly: "hebdomadaire",
  budgetIntervalAdjMonthly: "mensuel",
  budgetIntervalAdjQuarterly: "trimestriel",
  budgetIntervalAdjYearly: "annuel",
  budgetIntervalAdjFiscalYear: "par exercice fiscal",
  budgetIntervalAdjFiscalQuarter: "par trimestre fiscal",
  // add / update budget
  budgetAdd: "Ajouter un budget",
  budgetUpdate: "Mettre à jour le budget",
  budgetAccountPlaceholder: "Expenses:Groceries",
  budgetAccountNotSelected: "Aucun compte choisi",
  budgetReplacesCurrent: "Remplace le budget actuel de ce compte.",
  budgetAccountsOnly:
    "Un budget ne s'applique qu'à un compte de revenus ou de dépenses.",
  budgetAccountHelp:
    "Un budget s’applique à un seul compte. Une entrée plus récente pour le même compte et la même devise prend effet à sa date.",
  budgetInterval: "Intervalle",
  budgetIntervalNotWritable:
    "L’application ne peut pas enregistrer un budget par exercice fiscal ou par trimestre fiscal. Choisissez un autre intervalle pour mettre à jour ce budget.",
  budgetCurrencyNotAllowed:
    "{{name}} n’est ouvert que pour {{currencies}}, donc le grand livre refusera {{currency}}.",
  budgetSelectInterval: "Choisir un intervalle",
  budgetAmount: "Montant",
  budgetAmountInvalid: "Saisissez un nombre, par exemple 500 ou 49.99.",
  budgetSaveFailed: "Échec de l’enregistrement du budget",
  // delete
  budgetDelete: "Supprimer",
  budgetUpdateNamed: "Mettre à jour le budget de {{account}}, {{currency}}",
  budgetDeleteNamed: "Supprimer l'entrée de budget du {{date}}, {{amount}}",
  budgetDeleteTitle: "Supprimer le budget",
  budgetDeleteMessage:
    "Supprimer le budget {{interval}} de {{amount}} pour {{account}} en vigueur au {{date}} ? Cela supprime une seule entrée et est irréversible.",
  budgetDeleteFailed: "Échec de la suppression du budget",
  budgetDeleteChanged:
    "Cette entrée de budget a été modifiée ailleurs. L'historique a été actualisé ; réessayez.",

  // The month's AI allowance is spent (receipt capture)
  agentQuotaBody:
    "Vous avez épuisé votre quota d'IA du mois. Il se réinitialise le mois prochain.",

  createLedgerTitle: "Nouveau grand livre",
  createLedgerSubmit: "Créer",
  createLedgerName: "Nom",
  createLedgerNamePlaceholder: "my-book",
  createLedgerNameRequired: "Saisissez un nom de grand livre.",
  createLedgerNameMaxLength: "Le nom doit comporter au plus 100 caractères.",
  createLedgerDescriptionMaxLength:
    "La description peut contenir 2048 caractères au maximum.",
  createLedgerNameInvalid:
    "Utilisez au moins une lettre latine (A–Z) ou un chiffre (0–9) : le nom fera partie de l'adresse web du grand livre.",
  createLedgerNameConflict: "Un grand livre portant ce nom existe déjà.",
  createLedgerNameReserved:
    "Ce nom appartenait à un registre renommé et y redirige encore. Choisissez un autre nom.",
  createLedgerCreated: "{{name}} créé",
  createLedgerSlugPreview: "Sera créé sous le nom {{slug}}",
  createLedgerDescription: "Description du grand livre",
  createLedgerDescriptionPlaceholder: "Facultatif (laisser vide)",
  createLedgerPrivate: "Privé",
  createLedgerTemplate: "Modèle",
  createLedgerTemplateStarter: "Débutant",
  createLedgerTemplateStarterHint:
    "Grand livre vide avec un plan comptable standard.",
  createLedgerTemplateSample: "Exemple",
  createLedgerTemplateSampleHint:
    "Transactions d'exemple pour explorer l'application.",
  createLedgerCurrency: "Devise",
  createLedgerCurrencyHint:
    "La devise dans laquelle vos livres sont présentés. Les comptes peuvent contenir d’autres devises.",
  createLedgerCurrencyInvalid: "Choisissez un code de devise comme USD ou EUR.",
  createLedgerCurrencyUnsupported:
    "Ce serveur ne peut pas encore définir de devise. Choisissez USD ou mettez le serveur à jour.",
  ledgerOwnerLimitReached:
    "Ce grand livre a atteint la limite de {{limit}} écritures de son propriétaire. Seul le propriétaire peut l’augmenter.",
  ledgerOwnLimitReached:
    "Ce grand livre a atteint la limite de {{limit}} écritures de votre forfait.",
  ledgerOwnerSizeLimitReached:
    "Cette modification porterait le grand livre à {{size}}, au-delà de la limite de taille de {{limit}} de son propriétaire. Supprimer des fichiers ou des écritures libère de l’espace. Seul le propriétaire peut augmenter la limite.",
  ledgerOwnSizeLimitReached:
    "Cette modification porterait le grand livre à {{size}}, au-delà de la limite de taille de {{limit}} de votre forfait. Supprimer des fichiers ou des écritures libère de l’espace.",
  createLedgerPlanLimit:
    "Vous avez atteint la limite de grands livres de votre forfait {{plan}} ({{limit}}).",
  createLedgerTierLimit:
    "La limite de grands livres est atteinte. Impossible d'en créer un autre.",
  createLedgerGenericError: "Impossible de créer le grand livre. Réessayez.",
  createLedgerUnconfirmed:
    "Le serveur n'a pas confirmé le nouveau grand livre. Touchez à nouveau Créer. Il ne sera pas créé deux fois.",
  createLedgerDrawerRow: "Nouveau grand livre",
  createLedgerEmptyTitle: "Aucun grand livre pour l'instant",
  createLedgerEmptyBody:
    "Créez un grand livre ou découvrez des exemples publics.",
  createLedgerEmptyCreate: "Créer",
  createLedgerEmptyDiscover: "Découvrir",
  ledgerGuardTitle: "Aucun grand livre sélectionné",
  ledgerGuardMessage: "Créez un grand livre ou découvrez-en un pour continuer.",
  removePosting: "Supprimer l'écriture",
  toggleAmountSign: "Inverser le signe du montant",
  postingSignToggle: "Signe pour {{account}}",
  signPlus: "Plus",
  signMinus: "Moins",
  incomeExpenseChartSummary: {
    one: "Revenus et dépenses sur {{count}} mois. Revenus {{income}}, dépenses {{expense}}, net {{net}}.",
    many: "Revenus et dépenses sur {{count}} mois. Revenus {{income}}, dépenses {{expense}}, net {{net}}.",
    other:
      "Revenus et dépenses sur {{count}} mois. Revenus {{income}}, dépenses {{expense}}, net {{net}}.",
  },
  cashFlowChartSummary:
    "Flux de trésorerie des revenus vers les dépenses. Revenus {{income}}, dépenses {{expenses}}.",
  cashFlowChartSummaryWithSavings:
    "Flux de trésorerie des revenus vers les dépenses. Revenus {{income}}, dépenses {{expenses}}, épargne {{savings}}.",
  cashFlowChartSummaryWithShortfall:
    "Flux de trésorerie des revenus vers les dépenses. Revenus {{income}}, dépenses {{expenses}}, prélevé sur l'épargne {{shortfall}}.",
  sankeyIncomeNodeLabel: "{{name}} (revenus)",
  sankeyExpensesNodeLabel: "{{name}} (dépenses)",
  ledgerNavigateUp: "Remonter d'un dossier",
  ledgerNavigateUpTo: "Remonter à {{folder}}",
  openLedgerDrawer: "Ouvrir le menu",
  back: "Retour",
  postingAmountLabel: "Montant de {{account}}",
  postingNumber: "Écriture {{number}}",
  postingAmountHint:
    "Saisissez le montant. Utilisez le bouton de signe pour passer du positif au négatif.",
  expandAccount: "Développer {{account}}",
  collapseAccount: "Replier {{account}}",
  breakdownRowShareSpending: "{{amount}}, {{percent}} % des dépenses",
  breakdownRowShareEarnings: "{{amount}}, {{percent}} % des revenus",
  budgetChartSummary: {
    one: "Budget et réel pour {{span}}. Réel {{actual}} sur {{budget}} budgété sur {{count}} période, {{missed}}.",
    many: "Budget et réel pour {{span}}. Réel {{actual}} sur {{budget}} budgété sur {{count}} périodes, {{missed}}.",
    other:
      "Budget et réel pour {{span}}. Réel {{actual}} sur {{budget}} budgété sur {{count}} périodes, {{missed}}.",
  },
  budgetSummaryOverTarget: "{{count}} au-dessus de l'objectif",
  budgetSummaryBelowTarget: "{{count}} en dessous de l'objectif",
  feedSourceLedger: "Livre",
  feedSourceBlog: "Blog",
  feedSourceRelease: "Version",
  reportsThroughLatestMonth:
    "Affichage jusqu'à {{month}}, le dernier mois avec des écritures.",
  merchantTotalAtRates: "{{amount}} aux taux enregistrés",
  merchantScheduledTotal: "{{amount}} prévu",
  merchantTotalAsPaid: "{{amount}} tel que payé",
  feedCommittedTo: "Commit dans {{ledger}}",
  feedCreatedLedger: "Livre {{ledger}} créé",
  feedPushCommits: {
    one: "{{count}} commit",
    many: "{{count}} commits",
    other: "{{count}} commits",
  },
  profile: "Profil",
  signedInAs: "Connecté en tant que {{name}}, {{email}}",
  openSettings: "Ouvre les paramètres",
  profileFirstName: "Prénom",
  profileLastName: "Nom",
  profileUsername: "Nom d’utilisateur",
  profileUsernameHint:
    "Les adresses web de vos grands livres commencent par votre nom d’utilisateur : le changer les modifie aussi.",
  profileUsernameRequired: "Saisissez un nom d’utilisateur",
  profileNameTooLong: "100 caractères au maximum.",
  profileUsernameRule:
    "Utilisez 1 à 20 caractères : minuscules a–z et chiffres 0–9, avec des tirets bas isolés, uniquement entre eux.",
  profileUsernameReserved:
    "Ce nom d’utilisateur est réservé. Choisissez-en un autre.",
  profileUsernameTaken: "Ce nom d’utilisateur est déjà pris",
  profileEmail: "E-mail",
  profileEmailReadOnly: "L’e-mail ne peut pas être modifié ici",
  profileNotSet: "Non renseigné",
  profilePhotoFromGravatar: "Photo depuis Gravatar",
  profileAddGravatar: "Ajoutez une photo sur Gravatar",
  profileUpdated: "Profil mis à jour",
  multiplePostings: "Plusieurs écritures",
};
