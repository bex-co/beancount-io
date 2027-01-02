export const en = {
  guestTryExample: "Try an example",
  guestChooseExample: "Choose an example",
  guestReadOnly: "Read-only example",
  guestSignInHint: "Opens sign in",
  guestReadOnlyEditor: "Read-only example. Sign in to edit your own ledger.",
  guestExit: "Leave examples",
  guestIntroduction:
    "Explore real reports without an account. These ledgers are read-only.",
  guestExample0: "Everyday finances",
  guestExample1: "Company finances",
  guestExample2: "Crypto portfolio",
  guestExampleDescription0: "Income, spending, savings, and investments.",
  guestExampleDescription1: "NVIDIA’s public financial statements.",
  guestExampleDescription2: "Digital assets, prices, and market values.",
  guestConnectionError:
    "Couldn’t load this example. Check your connection and try again.",
  guestUnavailable:
    "This example is no longer public or available. Choose another example.",
  guestNoExamples:
    "No public examples are available on this server. Try again or choose a different server from Welcome.",
  discoveryTitle: "Browse ledgers",
  discoveryTab_yours: "Your ledgers",
  discoveryTab_starred: "Starred",
  discoveryTab_explore: "Explore",
  discoverySearch: "Search ledgers",
  discoveryClear: "Clear search",
  clearSearch: "Clear search",
  discoveryOpen: "Open {{name}}",
  discoveryStar: "Star {{name}}",
  discoveryUnstar: "Unstar {{name}}",
  discoveryPrivate: "Private",
  discoveryPublic: "Public",
  discoveryCurrent: "Current",
  discoveryLoading: "Loading ledgers…",
  discoveryLoadMore: "Load more",
  discoveryRetry: "Try again",
  discoveryNoMatches: "No ledgers match your search.",
  discoveryEmpty_yours:
    "Your ledgers will appear here. Explore public ledgers to get started.",
  discoveryEmpty_starred: "Star a ledger to save it here for next time.",
  discoveryEmpty_explore: "No public ledgers found.",
  discoveryLoadError: "Couldn’t load ledgers. Please try again.",
  discoveryActionError:
    "Couldn’t complete that action. Check your connection and ledger access, then try again.",
  ledgerReadOnly:
    "This ledger is read-only. Choose a ledger you can edit to make changes.",
  formLedgerNotSelected: "This form is for a ledger that isn't selected.",
  ledgerGoneTitle: "This ledger is no longer available",
  ledgerGoneMessage:
    "It was deleted, renamed or unshared. Choose another ledger to continue.",
  ledgerEditorNotUtf8:
    "This file isn’t UTF-8 text. Editing it here would change some of its characters, so it opens read-only. Edit it on a computer.",
  ledgerEditorTooLarge:
    "This file is too large to open on your phone, so it is read-only. Edit it on a computer.",
  ledgerEditorTooLargeToEdit:
    "This file is over 1 MiB, more than can be saved from your phone, so it is read-only. Edit it on the web or with the CLI.",
  // bottom tab bar
  home: "Home",
  ledger: "Ledger",
  files: "Files",
  journal: "Journal",
  settings: "Settings",
  merchants: "Merchants",
  openInBrowser: "Open in browser",
  shareLink: "Share link",
  copyLink: "Copy link",
  drawerCurrentLedger: "Current ledger",
  drawerNew: "New",
  drawerLedgerActions: "Actions for {{name}}",
  drawerPrivateLinkHint: "Recipients need access to open this link.",
  drawerPublicLinkHint: "Anyone with the link can view this ledger.",
  merchantsSearchPlaceholder: {
    one: "Search {{count}} merchant…",
    other: "Search {{count}} merchants…",
  },
  merchantsTransactionCount: {
    one: "{{count}} transaction",
    other: "{{count}} transactions",
  },
  merchantsEmptyTitle: "No merchants yet",
  merchantsEmptyMessage:
    "Payees from your transactions will show up here as a searchable directory.",
  merchantsNoSearchResults: "No merchants match your search.",
  merchantsLoadError: "Failed to load merchants",
  merchantsSortByCount: "Sort by transaction count",
  merchantsSortAlphabetical: "Sort alphabetically",
  merchantsRecurringSection: "Recurring",
  merchantsAllSection: "All merchants",
  merchantsRecurringBadge: "Recurring",
  merchantsCadenceWeekly: "Weekly",
  merchantsCadenceBiweekly: "Every 2 weeks",
  merchantsCadenceSemimonthly: "Twice a month",
  merchantsCadenceMonthly: "Monthly",
  merchantsCadenceBimonthly: "Every 2 months",
  merchantsCadenceQuarterly: "Quarterly",
  merchantsCadenceSemiannual: "Every 6 months",
  merchantsCadenceYearly: "Yearly",
  merchantsCadenceIrregular: "Irregular",
  merchantsCadenceUnknown: "Not enough history",
  merchantsCadenceInactive: "No recent payments",
  merchantsNextExpected: "Next {{date}}",
  merchantsDueOn: "Due {{date}}",
  merchantsOverdue: "Overdue",
  merchantsLastPaid: "Last paid {{date}}",
  merchantsScheduled: "Scheduled {{date}}",
  // Spoken for a typical amount the row marks "~", which VoiceOver reads as
  // "tilde" or not at all (w23-routine/395).
  merchantsTypicalApprox: "about {{amount}}",
  // Setting name for the Switch (not an action label) so VoiceOver hears
  // "Recurring, on/off" instead of the contradictory "Mark as not recurring, on".
  merchantsRecurringToggle: "Recurring",
  merchantsRecurringToggleHelper:
    "Whether this merchant is treated as recurring. Manual choices beat automatic detection and stay on this device.",
  merchantDetailDateRange: "{{first}} – {{last}}",
  merchantDetailLoadError: "Failed to load merchant",
  merchantDetailEmptyTitle: "No transactions",
  merchantDetailEmptyMessage: "No transactions matched this merchant exactly.",
  merchantDetailLoadingMore: "Loading more…",
  // mine
  reviewApp: "Like it? Give it a review :)",
  helpCenter: "Help Center",
  currentLanguage: "Language",

  currentVersion: "Version",
  theme: "Theme",
  themeLight: "Light",
  themeDark: "Dark",
  themeSystem: "System",
  // layout direction — only a switch that crosses it costs a restart
  restartForLayoutTitle: "Restart to change layout",
  restartForLayoutMessage:
    "{{language}} reads in the other direction, so Beancount has to restart to lay itself out correctly. Skip it and the language changes now — the layout follows the next time you open the app.",
  restartNow: "Restart now",
  // logout alert
  logoutAlertMsg: "Are you sure you want to log out?",
  logoutAlertCancel: "Cancel",
  logoutAlertConfirm: "Logout",
  logout: "Logout",
  // Offline / stale cache
  staleDataNotice: "Showing cached numbers — they may be out of date",
  // delete account alert
  deleteAccountAlertMsg:
    "Are you sure you want to delete your account? This action cannot be undone and will permanently delete all your data.",
  deleteAccountAlertCancel: "Cancel",
  deleteAccountAlertConfirm: "Delete Account",
  deleteAccount: "Delete Account",
  deleteAccountDescription: "Permanently remove your account and data",
  ledgers: "Ledgers",
  deleteAccountConfirmTitle: "Confirm Account Deletion",
  deleteAccountConfirmMessage:
    'To confirm, please type "sudo delete my account" below:',
  deleteAccountConfirmPhrase: "sudo delete my account",
  deleteAccountConfirmMismatch: "Type the phrase exactly as shown.",
  deleteAccountConfirmPlaceholder: "Type the phrase here",
  deleteAccountSuccess: "Account deleted",
  deleteAccountFailed: "Couldn't delete your account. Please try again.",
  deleteAccountInProgress: "Deleting account…",
  deleteAccountAppStoreTitle: "Your App Store subscription keeps billing",
  deleteAccountAppStoreMessage:
    "Deleting your account doesn't cancel it. Apple keeps charging you until you cancel it in your Apple Account's subscription settings.",
  deleteAccountAppStoreContinue: "Continue",
  // settings sections
  appSettings: "App Settings",
  accountSettings: "Account",
  plan: "Plan",
  planFree: "Free",
  planPremium: "Premium",
  planGrowth: "Growth",
  planOrganization: "Organization",
  planEnterprise: "Enterprise",
  planMonthly: "Monthly",
  planYearly: "Yearly",
  planRenewsOn: "Renews on {{date}}",
  planEndsOn: "Ends on {{date}}",
  planChangesOn: "Changes on {{date}}",
  planChangesToOn: "Changes to {{plan}} on {{date}}",
  planPaymentFailed: "Renewal payment failed",
  planStartsOn: "Starts on {{date}}",
  planDeferredStartAppStore:
    "Your App Store plan ends on {{date}}. This plan starts then.",
  planDeferredStartGooglePlay:
    "Your Google Play plan ends on {{date}}. This plan starts then.",
  planBilledByStripe: "Billed through Stripe",
  planBilledByAppStore: "Billed through the App Store",
  planBilledByGooglePlay: "Billed through Google Play",
  planManagedOnIos: "Managed on iPhone or iPad",
  planManagedOnAndroid: "Managed on an Android device",
  planSheetHeading: "Choose a plan",
  planRowLedgers: "Ledgers",
  planRowCollaborators: "Collaborators per ledger",
  planRowEntries: "Ledger entries",
  planRowLedgerSize: "Ledger size",
  planRowAiTokens: "AI Assistant tokens a month",
  planUnlimited: "Unlimited",
  planPricePerMonth: "{{price}} a month",
  planPricePerYear: "{{price}} a year",
  planRenewalAppStore:
    "Plans renew automatically at the price shown, every month or every year, until you cancel. Your Apple Account is charged when you confirm the purchase and again within 24 hours before each period ends. To stop the next renewal, cancel at least 24 hours before the period ends in your Apple Account's subscription settings.",
  planRenewalGooglePlay:
    "Plans renew automatically at the price shown, every month or every year, until you cancel. Your Google Play account is charged when you confirm the purchase and again at the start of each period. You can cancel any time in Google Play's subscriptions. The plan stays until the end of the period you paid for.",
  planTermsOfUse: "Terms of Use",
  planPrivacyPolicy: "Privacy Policy",
  planManageSubscription: "Manage subscription",
  planRequestRefund: "Request a refund",
  planStoreActionFailed: "Couldn't open the store. Please try again.",
  planSubscribe: "Subscribe",
  planChangeToThis: "Switch to this plan",
  planSeePlans: "See plans",
  planOverlapAppStore:
    "Your current plan stays until {{date}}, and the App Store charges today.",
  planOverlapGooglePlay:
    "Your current plan stays until {{date}}, and Google Play charges today.",
  planPurchaseDone: "Your plan is active.",
  planChangeScheduled:
    "Your plan change is saved. It takes effect when the store applies it.",
  planChangeAtRenewal:
    "Your plan change is saved. It starts at your next renewal.",
  planPurchaseWaiting:
    "This purchase is waiting for approval or payment. Your plan starts once the store completes it.",
  planPurchaseOwnedElsewhere:
    "This purchase belongs to another Beancount account, {{email}}. Sign in with that account to use it, or write to support@beancount.io.",
  planPurchaseOwnedElsewhereUnnamed:
    "This purchase belongs to another Beancount account. Sign in with that account to use it, or write to support@beancount.io.",
  planPurchaseInvalid:
    "The store purchase couldn't be confirmed. If you were charged, write to support@beancount.io.",
  planPurchaseNotConfirmed:
    "Couldn't confirm your purchase yet. The app tries again the next time it opens.",
  planPurchaseFailed: "The purchase didn't go through. Please try again.",
  planRestorePurchases: "Restore purchases",
  planRestoreNothing: "There's no subscription to restore.",
  planRestoreFailed: "Couldn't restore your purchases. Please try again.",
  planBillingGraceAppStore:
    "The App Store couldn't renew your plan. It stays active while the payment is retried. Update your payment method to keep it.",
  planBillingGraceGooglePlay:
    "Google Play couldn't renew your plan. It stays active while the payment is retried. Update your payment method to keep it.",
  planBillingHoldAppStore:
    "The App Store couldn't take your payment, so your plan is paused. Update your payment method to restore it.",
  planBillingHoldGooglePlay:
    "Google Play couldn't take your payment, so your plan is on hold. Update your payment method to restore it.",
  planPaysTwiceAppStore:
    "You're paying twice: through Stripe and the App Store. You can cancel the App Store plan here.",
  planPaysTwiceAppStoreOnAndroid:
    "You're paying twice: through Stripe and the App Store. The App Store plan is managed on iPhone or iPad.",
  planPaysTwiceGooglePlay:
    "You're paying twice: through Stripe and Google Play. You can cancel the Google Play plan here.",
  planPaysTwiceGooglePlayOnIos:
    "You're paying twice: through Stripe and Google Play. The Google Play plan is managed on an Android device.",
  planPaysTwiceStoresOnIos:
    "You're paying twice: through the App Store and Google Play. You can cancel the App Store plan here. The Google Play plan is managed on an Android device.",
  planPaysTwiceStoresOnAndroid:
    "You're paying twice: through the App Store and Google Play. You can cancel the Google Play plan here. The App Store plan is managed on iPhone or iPad.",
  planChangeOtherGoogleAccount:
    "This plan was bought with another Google account. Change it from that account in Google Play.",
  supportSettings: "Support",
  signIn: "Sign In",
  sessionEndedNotice: "Your session ended. Sign in again to continue.",
  signUp: "Sign Up",
  serverSettings: "Server",
  serverSettingsDescription:
    "Connect to a compatible Beancount.io server. Only use a server you trust; it receives your sign-in details.",
  serverUrl: "Server URL",
  serverUrlHelper:
    "Enter the base URL, for example https://ledger.example.com/. HTTPS is required outside local development.",
  serverUrlEmpty: "Enter a server URL.",
  serverUrlInvalid: "Enter a complete HTTP or HTTPS URL.",
  serverUrlCredentials: "Server URLs cannot include a username or password.",
  serverUrlQuery: "Server URLs cannot include a query or fragment.",
  serverUrlInsecure:
    "Use HTTPS. HTTP is available only for localhost in development builds.",
  testConnection: "Test connection",
  serverConnectionSuccess: "Connected to a compatible Beancount.io server.",
  serverConnectionTimeout: "The server did not respond in time.",
  serverConnectionUnreachable: "Could not reach that server.",
  serverConnectionIncompatible:
    "This server does not expose the required Beancount.io API.",
  serverConnectionOlder:
    "This server is older than the app. You can connect, but some features may not work.",
  serverConnectionNotConfigured: "This server is not set up for sign-in yet.",
  serverConnectionMismatch:
    "This address does not match the one the server reports. Open Server settings and test the connection.",
  serverConnectionCanonical: "This server identifies as {{url}}.",
  serverUseCanonical: "Use that address",
  serverConnectionAdvisory:
    "You can still save this URL and try signing in when the server is available.",
  restoreDefaultServer: "Restore Beancount.io default",
  backToSignIn: "Back to Sign in",
  signInFailed: "Could not complete sign-in. Please try again.",
  signUpFailed: "Could not complete sign-up. Please try again.",
  addTransaction: "Add Transaction",
  assets: "Assets",
  expenses: "Expenses",
  income: "Income",
  quickAdd: "Quick Add",
  enterNewTransaction: "Enter new transaction",
  multiPostingsTitle: "New Transaction",
  addPosting: "Add posting",
  remainderLabel: "Remainder",
  autoLabel: "auto",
  postingAccount: "Select account",
  multiPostingsInvalidBalance: "Postings must sum to zero",
  multiPostingsMissingAccount: "All postings need an account",
  multiPostingsZeroAmount: "All postings need a non-zero amount",
  multiPostingsAmountFormat: "Use digits and one decimal point, like 1234.56",
  // Under an amount whose lone group of three the language reads either way
  // ("1.250" in German), and what one the language decided is booked as.
  amountAmbiguous: "Which amount do you mean by “{{text}}”?",
  amountRecordedAs: "Recorded as {{value}}",
  removePosting: "Remove posting",
  toggleAmountSign: "Toggle amount sign",
  postingSignToggle: "Sign for {{account}}",
  signPlus: "Plus",
  signMinus: "Minus",
  accountPicker: "Account Picker",
  accountPickerSearchPlaceholder: "Search accounts",
  accountPickerRecent: "Recent",
  accountPickerAllTab: "All",
  accountPickerNoResults: "No matching accounts",
  accountPickerCreate: 'Create "%{name}"',
  accountPickerClosedOn: "{{name}} was closed on {{date}}",
  accountPickerOpensOn:
    "{{name}} opens on {{date}}. Change the date to use it.",
  accountPickerOpenLater:
    "Your accounts open on {{date}}. Change the date to use them.",
  accountPickerNoAccounts: "This ledger has no accounts yet.",
  accountPickerNoBudgetAccounts:
    "This ledger has no income or expense accounts yet.",
  accountPickerNoBudgetAccountOpen:
    "No income or expense account is open on {{date}}.",
  accountPickerBudgetOpensLater:
    "Your next income or expense account opens on {{date}}. Change the date to use it.",
  cancel: "Cancel",
  confirm: "Confirm",
  saving: "Saving…",
  deleting: "Deleting…",
  saveSuccess: "Transaction saved!",
  saveFailed: "Failed to save",
  profilePartialSave:
    "Username saved, but your name couldn't be saved. Try again.",
  accounts: "Accounts",
  // Column header for the Accounts tab's account column. The balance column
  // reuses `balance`; each root row states its own valuation basis.
  account: "Account",
  atCost: "{{amount}} at cost",
  postingCost: "cost {{amount}}",
  postingPrice: "price {{amount}}",
  notInTotal: "Not in total: {{amounts}}",
  spendingLastMonthNotInTotal: "Last month, not in total: {{amounts}}",
  atMarket: "{{amount}} at market",
  atMarketValue: "At market value",
  pricesNotUpdatedSince: {
    one: "{{count}} price not updated since {{date}}",
    other: "{{count}} prices not updated since {{date}}",
  },
  atCostNoPriceCount: {
    one: "{{count}} at cost (no price)",
    other: "{{count}} at cost (no price)",
  },
  notInTotalCount: {
    one: "{{count}} not in total",
    other: "{{count}} not in total",
  },
  valuationDetailsTitle: "Holdings and prices",
  valuationDetailsHint: "Shows the holdings behind this total",
  valuationNoPrice: "No price",
  valuationNotUpdated: "Not updated",
  valuationAtCostTag: "At cost",
  valuationNotInTotalTag: "Not in total",
  valuationPriceDate: "Price {{date}}",
  valuationLivePrice: "Live price",
  updatePricesOnWeb: "Update prices on the web",
  costBasisLine: "Cost {{cost}} · Unrealized {{gain}}",
  liabilities: "Liabilities",
  equity: "Equity",
  noDataCharts: "Quick add to show charts",
  notEnoughChartData: "Not enough data to chart yet",
  chartSummary:
    "Opening balance {{startValue}}. {{start}} to {{end}}, ending {{endValue}}. Low {{low}}, high {{high}}.",
  chartPointValue: "{{period}}, {{value}}, {{change}} since start",
  chartAdjustHint: "Swipe up or down to step through the months",
  chartAdjustHintAndroid: "Open the actions menu to step through the months",
  done: "Done",
  payee: "Payee",
  narration: "Narration",
  suggestions: "Suggestions",
  from: "From",
  to: "To",
  date: "Date",
  save: "Save",
  pleaseInput: "Please input…",
  inviteFriends: "Invite Friends",
  inviteSummary:
    "Share this professional financial management tool and help others build their financial future.",
  referral: "Referral",
  copy: "Copy",
  copied: "Copied",
  share: "Share",
  rewardSummary: "Invite Friends",
  rewardDetail:
    "Share this professional financial management tool and help others build their financial future.",
  recommend:
    "I'd like to share this professional financial management tool that has helped me organize my finances effectively.",
  shareError: "Failed to share",
  loading: "loading…",
  "01": "JAN",
  "02": "FEB",
  "03": "MAR",
  "04": "APR",
  "05": "MAY",
  "06": "JUN",
  "07": "JUL",
  "08": "AUG",
  "09": "SEP",
  "10": "OCT",
  "11": "NOV",
  "12": "DEC",
  // transactions screen
  transactionsWelcomeTitle: "Welcome to your transactions! 🧾",
  transactionsWelcomeMessage: "You haven't recorded any transactions yet.",
  transactionsWelcomeInstructions: "To get started:",
  transactionsWelcomeInstruction2:
    "Upload beancount files through the web interface",
  transactionsWelcomeInstruction3: "Import existing accounting data",
  transactionsWelcomeInstructionFinal:
    "Once you add some transactions, they'll appear here.",
  transactionsNoSearchResults: "No transactions match your search or filters.",
  transactionsLoadError: "Failed to load transactions",
  transactionsAccountFilterRefused: "The account filter can't be used.",
  clearAccountFilter: "Clear account filter",
  // transactions filter modal
  filters: "Filters",
  filtersActive: "Active: {{count}}",
  clearAccount: "Clear account",
  filterStatus: "Status",
  filterDateRange: "Date range",
  filterDateRangeInvalid: "End date must be on or after the start date.",
  filterAccount: "Account",
  allAccounts: "All accounts",
  rangeCustom: "Custom",
  startDate: "Start",
  endDate: "End",
  apply: "Apply",
  reset: "Reset",
  // shared labels & the open-account flow
  transactions: "Transactions",
  search: "Search",
  unknown: "Unknown",
  openAccount: "Open Account",
  accountType: "Account type",
  currency: "Currency",
  openDate: "Open date",
  chooseAccountType: "Choose account type",
  chooseCurrency: "Choose currency",
  openAccountNamePlaceholder: "Bank:Checking",
  openAccountNoCurrency: "No currency",
  openAccountOtherCurrency: "Other…",
  openAccountOtherCurrencyTitle: "Other currency",
  openAccountOtherCurrencyMessage:
    "Enter a commodity code, such as EUR or VTI.",
  openAccountCurrencyInvalid:
    "Use capital letters, digits and ' . _ -, starting with a letter, like EUR or VTI.",
  openAccountSaving: "Opening…",
  openAccountFailed: "Couldn't open the account. Please try again.",
  ledgerWouldBreak: "This would add an error to your ledger: {{detail}}",
  ledgerRefusalLine: "line {{line}}",
  ledgerRefusalNearEntry: "near this entry",
  ledgerRefusalUnbalanced: "the postings don't balance, {{residual}} left over",
  ledgerRefusalQuoteHint: 'To put a quote inside text, write it as \\".',
  ledgerWriteOffline: "You're offline. Nothing was saved.",
  ledgerWriteUnconfirmed:
    "The server didn't confirm the save. Check before trying again.",
  ledgerWriteEarlierSave:
    "Not saved. An earlier save may already be in your ledger.",
  earlierSaveHint:
    "If you find the earlier entry, correct it there. If not, save again in a minute, or save this as another entry.",
  earlierSaveCheck: "Check ledger",
  earlierSaveAnother: "Save as another entry",
  saveAnywayHint: "If the entry is right as it is, you can save it anyway.",
  saveAnyway: "Save anyway",
  ledgerDeleteOffline: "You're offline. Nothing was deleted.",
  ledgerDeleteUnconfirmed:
    "The server didn't confirm the delete. Check before trying again.",
  ledgerWriteRateLimited:
    "Too many changes at once. Wait a moment and try again.",
  savedListUpdating: "Change saved. The list is still updating.",
  ledgerInvalidAccount: "{{value}} isn't a valid account name.",
  ledgerInvalidCurrency: "{{value}} isn't a valid currency.",
  ledgerInvalidTag:
    "#{{value}} can't be used as a tag. Use only the letters A–Z, digits and - _ . /",
  ledgerInvalidLink:
    "^{{value}} can't be used as a link. Use only the letters A–Z, digits and - _ . /",
  ledgerInvalidFlag: "{{value}} can't be used as a flag.",
  ledgerEntryOneAtATime: "Edit one entry at a time.",
  ledgerEntryIndent: "Indent postings under the date line.",
  ledgerEntryDashedDate:
    "Write the date as {{date}}. It's the same date, in the form the app saves.",
  ledgerEntryDateIndented:
    "The date must start its line: remove the space before it.",
  ledgerEntryNotAnEntry:
    "Options, plugins and includes aren't entries. Change them in the ledger file editor.",
  ledgerEntryControlCharacter:
    "This edit adds an invisible control character ({{code}}). Remove it and save again.",
  openAccountInvalidRoot: "Choose a valid account type.",
  openAccountNameRequired: "Enter at least one account name component.",
  openAccountEmptyComponent: "Account components cannot be empty.",
  openAccountNamePreview: "Will be created as {{account}}",
  openAccountAlreadyOpen: "{{account}} is already open in this ledger.",
  openAccountClosesLater:
    "{{account}} is already open in this ledger and closes on {{date}}.",
  openAccountOpensLater:
    "{{account}} is already in this ledger, opening on {{date}}.",
  openAccountClosed:
    "{{account}} was closed on {{date}} and can't be reopened.",
  openAccountFirstComponentStart:
    "The part right after {{root}} must start with a capital letter or a digit 0–9, and “{{component}}” doesn't. A part below it may start with a letter like 食, as in Expenses:Food:食物.",
  openAccountUppercaseComponent:
    "Each account component must start with an uppercase letter or a number.",
  openAccountInvalidCharacters:
    "Use only letters, numbers, and hyphens in account names.",
  transaction: "Transaction",
  transactionActions: "Transaction actions",
  loadingMore: "Loading more…",
  noMoreEntries: "No more entries",
  loadMoreFailed: "Couldn't load more entries.",
  a11yTapToExpand: "Double-tap to expand",
  a11yTapToCollapse: "Double-tap to collapse",
  noEntries: "No entries",
  accountDetailUnavailable:
    "This account isn't available in the selected ledger.",
  accountDetailUnknown: "No account named {{account}} in this ledger.",
  transactionDetailUnavailable:
    "This transaction isn't available in the selected ledger.",
  transactionDetailRemoved:
    "This transaction was changed or removed. Go back to see the current list.",
  entryDetailRemoved:
    "This entry was changed or removed. Go back to see the current list.",
  transactionErrorOpenFile: "Open in the file editor",
  pluginCopyNotice:
    "A plugin generated this entry from another one, so it can't be edited or deleted here.",
  pluginCopyOpenSource: "Open the source entry",
  paddingNotice:
    "Beancount inserted this padding for a balance check, so it can't be edited or deleted here.",
  editEntry: "Edit entry",
  merchantDetailUnavailable:
    "This merchant isn't available in the selected ledger.",
  commitDetailUnavailable:
    "This change isn't available in the selected ledger.",
  commitDetailGone: "This commit is no longer available.",
  fileEditorUnavailable: "This file isn't available in the selected ledger.",
  journalLoadError: "Failed to load journal",
  // entry context (transactions screen)
  journalError: "Error",
  journalNoData: "No entry context data available",
  dateSectionHeaderTotal: "{{date}}, total {{total}}",
  journalEntryContext: "Entry Context",
  journalBalancesBefore: "Balances Before Entry",
  journalBalancesAfter: "Balances After Entry",
  journalSource: "Source Code",
  // directive types & entry filters
  open: "Open",
  close: "Close",
  balance: "Balance",
  balanceOffBy: "Off by {{amount}}",
  note: "Note",
  document: "Document",
  pad: "Pad",
  price: "Price",
  custom: "Custom",
  event: "Event",
  query: "Query",
  commodity: "Commodity",
  cleared: "Cleared",
  pending: "Pending",
  entryUpcoming: "Upcoming",
  entryForecast: "Forecast",
  entryNotBooked: "Not booked, not counted",
  other: "Other",
  budget: "Budget",
  metadata: "Metadata",
  accountOwnPostings: "{{name}} (own)",
  accountClosedOn: "Closed · {{date}}",
  postings: "Postings",
  details: "Details",
  tags: "Tags",
  links: "Links",
  showMarkedTransactions: "Show transactions with {{mark}}",
  // reports tab
  reports: "Reports",
  netProfit: "Net Profit",
  cashFlow: "Cash flow",
  cashFlowRefunds: "Refunds",
  cashFlowClawbacks: "Clawbacks",
  moneyFlow: "Money flow",
  cashFlowEmpty: "No cash flow in this range",
  incomeExpenseChartSummary: {
    one: "Income and expenses over {{count}} month. Income {{income}}, expenses {{expense}}, net {{net}}.",
    other:
      "Income and expenses over {{count}} months. Income {{income}}, expenses {{expense}}, net {{net}}.",
  },
  cashFlowChartSummary:
    "Cash flow from income to expenses. Income {{income}}, expenses {{expenses}}.",
  cashFlowChartSummaryWithSavings:
    "Cash flow from income to expenses. Income {{income}}, expenses {{expenses}}, savings {{savings}}.",
  cashFlowChartSummaryWithShortfall:
    "Cash flow from income to expenses. Income {{income}}, expenses {{expenses}}, from savings {{shortfall}}.",
  sankeyIncomeNodeLabel: "{{name}} (income)",
  sankeyExpensesNodeLabel: "{{name}} (expenses)",
  savings: "Savings",
  // feed
  latestUpdates: "Latest Updates",
  feedSourceLedger: "Ledger",
  feedSourceBlog: "Blog",
  feedSourceRelease: "Release",
  reportsThroughLatestMonth:
    "Showing through {{month}}, the latest month with entries.",
  merchantTotalAtRates: "{{amount}} at the recorded rates",
  merchantScheduledTotal: "{{amount}} scheduled",
  merchantTotalAsPaid: "{{amount}} as paid",
  feedCommittedTo: "Committed to {{ledger}}",
  feedCreatedLedger: "Created repository {{ledger}}",
  feedPushCommits: {
    one: "{{count}} commit",
    other: "{{count}} commits",
  },
  // unmatched route fallback
  notFoundTitle: "Page not found",
  notFoundBody: "That link doesn't lead anywhere in the app.",
  notFoundGoHome: "Go to Home",
  // home dashboard
  seeAll: "See all",
  seeAllCard: "See all {{title}}",
  seeAllAccounts: "See all accounts",
  netWorth: "Net Worth",
  noAccounts: "No accounts",
  reportsNoExpenses: "No expenses in this period",
  reportsNoIncome: "No income in this period",
  recentTransactions: "Recent Transactions",
  recentTransactionsEmpty: "No transactions yet",
  recentTransactionsUpcoming:
    "Nothing up to today. Upcoming entries are listed under Transactions.",
  recentTransactionsEmptyRange: "No transactions in this range",
  spending: "Spending",
  spendingSubtitle: "This month vs. last month",
  spendingChartSummary:
    "Spending: last month {{lastMonth}}, this month {{thisMonth}}.",
  spendingEmpty: "No spending yet",
  spendingEmptyRecent: "No spending this month or last month",
  thisMonth: "This month",
  lastMonth: "Last month",
  range1M: "1M",
  range3M: "3M",
  range6M: "6M",
  rangeYTD: "YTD",
  range1Y: "1Y",
  rangeLastYear: "LY",
  rangeAll: "ALL",
  rangeSpoken1M: "1 month",
  rangeSpoken3M: "3 months",
  rangeSpoken6M: "6 months",
  rangeSpokenYTD: "Year to date",
  rangeSpoken1Y: "1 year",
  rangeSpokenLastYear: "Last year",
  rangeSpokenAll: "All time",
  // edit / delete transaction
  editTransaction: "Edit Transaction",
  deleteTransaction: "Delete",
  deleteTransactionTitle: "Delete Transaction",
  deleteTransactionMessage:
    "Are you sure you want to delete this transaction? This action cannot be undone.",
  deleteSuccess: "Transaction deleted",
  deleteFailed: "Failed to delete transaction",
  deleteTransactionChanged:
    "This transaction was changed elsewhere. Go back and open it again to delete it.",
  deleteAnywayHint:
    "If the transaction should be deleted, you can delete it anyway.",
  deleteAnyway: "Delete anyway",
  editSuccess: "Transaction saved",
  editFailed: "Failed to save transaction",
  editTransactionEmpty:
    "An empty entry can't be saved. To remove the transaction, use Delete on its detail screen.",
  editTransactionLoadFailed: "Failed to load transaction",
  editTransactionSource:
    "Edit raw beancount source below. A stale checksum or invalid beancount will be rejected with an error.",
  editConflict: "Transaction was modified elsewhere. Reload and try again.",
  // the same editor over an entry that is not a transaction (a pad)
  editEntrySuccess: "Entry saved",
  editEntryFailed: "Failed to save entry",
  editEntryEmpty:
    "An empty entry can't be saved. To remove the entry, delete it in the ledger file editor.",
  editEntryLoadFailed: "Failed to load entry",
  editEntryConflict: "Entry was modified elsewhere. Reload and try again.",
  // receipt capture
  scanReceipt: "Scan Receipt",
  receiptTakePhoto: "Take a Photo",
  receiptChooseLibrary: "Choose from Library",
  receiptFlash: "Flash",
  receiptFlashOff: "Off",
  receiptFlashOn: "On",
  receiptRetake: "Retake",
  receiptTryAgain: "Try again",
  receiptUpload: "Upload",
  receiptOpenSettings: "Open Settings",
  receiptAllowCamera: "Allow Camera",
  receiptCancel: "Cancel",
  receiptUploading: "Uploading photo…",
  receiptUploadingProgress: "Uploading photo… {{percent}}%",
  receiptParsing: "AI is reading your receipt…",
  receiptRevealTitle: "Here's what we read",
  receiptRevealSpoken: "Receipt read: {{summary}}",
  // Deliberately a proposal: nothing is written to the ledger until the user
  // saves on the next screen.
  receiptRevealHint:
    "Nothing saved yet — check the details on the next screen.",
  total: "Total",
  receiptParseFailed: "Could not read receipt. Please try again.",
  receiptParseFailedCharged:
    "Could not read receipt. This attempt used some of this month's AI allowance.",
  receiptNotAvailable: "Receipt scanning isn't set up on this server.",
  receiptUploadFailed: "Upload failed. Please try again.",
  receiptCameraPermission:
    "Camera access is needed to take a photo of your receipt. Enable it in Settings.",
  receiptLibraryPermission:
    "Photo library access is needed to choose a receipt. Enable it in Settings.",
  receiptCameraNotReady: "Camera isn't ready. Try again or choose from photos.",
  receiptTooLarge:
    "This image is too large to read (over 5 MB, or over 8000 pixels on a side). Choose a smaller one.",
  // The receipt scanner could not read the currency printed on it
  // (w3-routine/697).
  receiptCurrencyFromLedger:
    "Currency could not be read from the receipt. Amounts are in {{currency}}, your ledger's currency.",
  // notifications
  notificationsBell: "Notifications",
  notificationsTitle: "Notifications",
  notificationsErrorsSection: "Ledger Errors",
  notificationsChangesSection: "Recent Changes",
  notificationsShowMoreErrors: "Show more ({{count}})",
  notificationsLedgerHealthy: "Ledger is healthy — no errors.",
  notificationsNoChanges: "No recent changes.",
  notificationsShowOlder: "Show older changes",
  commitNoMessage: "(no message)",
  // commit detail
  commitDetailAuthor: "Author",
  commitDetailStats: "Stats",
  commitDetailFiles: "Files",
  commitFileAdded: "Added",
  commitFileDeleted: "Deleted",
  commitFileRenamedFrom: "Renamed from {{name}}",
  commitDetailDiff: "Diff",
  commitDetailShowMore: {
    one: "Show {{count}} more line",
    other: "Show {{count}} more lines",
  },
  commitDetailNoDiff: "No diff available.",
  commitDetailAdditions: {
    one: "+{{count}} addition",
    other: "+{{count}} additions",
  },
  commitDetailDeletions: {
    one: "-{{count}} deletion",
    other: "-{{count}} deletions",
  },
  // ledger file browser
  ledgerLoadError: "Failed to load",
  ledgerEmpty: "No files",
  ledgerEmptyHint: "Create a ledger file here, or pull down to refresh.",
  ledgerRefreshHint: "Pull down to try loading this folder again.",
  ledgerNavigateUp: "Go up one folder",
  ledgerNavigateUpTo: "Go up to {{folder}}",
  openLedgerDrawer: "Open menu",
  ledgerCreateFile: "Create file",
  ledgerCreateFileTitle: "New Ledger File",
  ledgerCreateFileMessage:
    "Enter a unique .bean or .beancount filename. If you omit the extension, .bean is added.",
  ledgerCreateFilePlaceholder: "investments.bean",
  ledgerCreateFileSuccess: "Created {{name}}",
  ledgerCreateFileSuccessIn: "Created {{name}} in {{ledger}}",
  ledgerCreateFileFailed: "Failed to create file",
  ledgerCreateFileInclude: "Add to main.bean so its entries count",
  ledgerCreateFileIncludeFailed:
    "Created {{name}}, but couldn't add it to main.bean. Its entries won't count until it is included.",
  ledgerFileNameExists: "A file named {{name}} already exists",
  ledgerFolderNameExists: "A folder named {{name}} already exists",
  ledgerFileNameExtension: "Use a .bean or .beancount name",
  ledgerFileNamePath: "Use a name without \\, .. or empty folder names",
  ledgerFileNameGit: "Files inside .git can't be created",
  ledgerFileNamePortable:
    'Avoid < > : " | ? *, a part ending in a dot or space, and names like con or nul',
  ledgerDeleteFile: "Delete {{name}}",
  ledgerFilesFolderLabel: "{{name}}, folder",
  ledgerFilesFileLabel: "{{name}}, file",
  ledgerFileNotText: "Can't be opened in the app",
  ledgerDeleteFileTitle: "Delete Ledger File",
  ledgerDeleteFileMessage: 'Delete "{{name}}"? This cannot be undone.',
  ledgerDeleteFileConfirm: "Delete",
  ledgerDeleteFileIncludedMessage:
    "“{{name}}” is included by {{includers}}. Remove the include and delete the file? This cannot be undone.",
  ledgerDeleteFileRemoveInclude: "Remove include and delete",
  ledgerDeleteFileSuccess: "Deleted {{name}}",
  ledgerDeleteFileFailed: "Failed to delete file",
  ledgerDeleteFileChanged:
    "This file changed elsewhere. The list was refreshed; try again.",
  ledgerMainFileProtected: "main.bean cannot be deleted",
  // ledger file editor
  ledgerEditorSave: "Save",
  ledgerEditorSaving: "Saving…",
  ledgerEditorLoading: "Loading…",
  ledgerEditorSaveSuccess: "File saved",
  ledgerEditorSaveFailed: "Failed to save",
  ledgerEditorSaveLeftErrorsTitle: "Saved, with a new ledger error",
  ledgerEditorSaveLeftErrors:
    "The file is saved, but your ledger now has an error it didn't have before: {{error}}",
  ledgerEditorViewErrors: "View errors",
  ledgerEditorLoadFailed: "Failed to load file",
  ledgerEditorFileUnavailable: "This file is no longer in the ledger.",
  ledgerEditorBackToFiles: "Back to Files",
  ledgerEditorUnsavedTitle: "Unsaved Changes",
  ledgerEditorUnsavedMessage: "Discard your changes?",
  ledgerEditorDiscardChanges: "Discard",
  ledgerEditorConflictTitle: "File Changed",
  ledgerEditorConflictMessage:
    "This file was changed remotely. Save your text over it, or copy your text and load the new version?",
  ledgerEditorOverwrite: "Overwrite",
  ledgerEditorCopyReload: "Copy & Reload",
  ledgerEditorOverwriteTitle: "Overwrite remote changes?",
  ledgerEditorOverwriteMessage:
    "Your text replaces the version saved elsewhere. Their changes are lost.",
  ledgerEditorFileGoneTitle: "File Deleted",
  ledgerEditorFileGoneMessage:
    "This file was deleted or moved elsewhere, so it can't be saved. Your text is still here: copy it, or save it as a new file at the same path.",
  ledgerEditorRecreate: "Save as New File",
  ledgerEditorSaveFailedHint: "Your text is still here. Try again in a moment.",
  ledgerEditorAccessRemoved:
    "You can no longer edit this ledger. Your text is still here: copy it to keep it.",
  ledgerEditorAccessUnread: "Couldn't check whether you can edit this ledger.",
  ledgerEditorCopyFailed:
    "Couldn't copy your text, so the file was not reloaded.",
  ledgerEditorReload: "Reload",
  ledgerEditorKeepEditing: "Keep Editing",
  keyboardAccessoryInsert: "Insert {{symbol}}",
  keyboardInsertDate: "Insert today's date",
  keyboardInsertCleared: "Insert cleared flag",
  keyboardInsertPending: "Insert pending flag",
  keyboardInsertQuotes: "Insert quotation marks",
  keyboardInsertColon: "Insert colon",
  keyboardInsertTab: "Insert tab",
  keyboardInsertMinus: "Insert minus",
  keyboardInsertTag: "Insert tag",
  keyboardInsertLink: "Insert link",
  keyboardAccessoryDismiss: "Hide keyboard",
  ledgerEditorErrorLine: "line {{line}}",
  ledgerEditorJumpToLine: "Jump to line {{line}}",
  ledgerEditorErrorCount: {
    one: "{{count}} error",
    other: "{{count}} errors",
  },
  // budget — dated spending/income targets per account, stored as
  // `custom "budget"` directives. Copy mirrors the dashboard's page.budget.*
  // namespace so the two clients speak the same language.
  budgetActual: "Actual",
  budgetVariance: "Variance",
  budgetAboveTarget: "Above target",
  budgetBelowTarget: "Below target",
  budgetOnTarget: "On target",
  budgetInProgress: "In progress",
  budgetHistoryCount: {
    one: "{{count}} entry",
    other: "{{count}} entries",
  },
  budgetNoBudgetsFound: "No budgets found",
  budgetNoBudgetsFoundDescription:
    "Set a target for an income or expense account to start tracking against it.",
  budgetEmptyStateCta: "Add your first budget",
  budgetPanelEmpty: "Set a target for income or expenses",
  budgetPanelEmptyGuest: "Sign in to set spending targets",
  budgetPanelEmptyReader: "This ledger has no budgets",
  budgetNoBudgetsFoundReader:
    "No spending targets have been set in this ledger.",
  ledgerEmptyHintReader: "Pull down to refresh.",
  budgetPanelRowValue:
    "{{actual}} of {{budget}}, {{percent}}% used, {{status}}",
  budgetPanelRowValueIncome:
    "{{actual}} of {{budget}} target, {{percent}}% reached, {{status}}",
  budgetPanelRowValueNoBudget: "{{actual}} of {{budget}}, {{status}}",
  // The Budget card's percent beside its meter, read as one stop: "25%"
  // alone said nothing of what (w23-routine/441). Home's row says the same
  // words inside budgetPanelRowValue / budgetPanelRowValueIncome.
  budgetPercentUsed: "{{percent}}% used",
  budgetPercentReached: "{{percent}}% reached",
  budgetStartsOn: "Starts {{date}}",
  budgetLoadFailed: "Failed to load budgets",
  budgetIntervalDaily: "Daily",
  budgetIntervalWeekly: "Weekly",
  budgetIntervalMonthly: "Monthly",
  budgetIntervalQuarterly: "Quarterly",
  budgetIntervalYearly: "Yearly",
  budgetIntervalFiscalYear: "Per fiscal year",
  budgetIntervalFiscalQuarter: "Per fiscal quarter",
  // The cadence as an adjective agreeing with "budget" in budgetDeleteMessage.
  budgetIntervalAdjDaily: "daily",
  budgetIntervalAdjWeekly: "weekly",
  budgetIntervalAdjMonthly: "monthly",
  budgetIntervalAdjQuarterly: "quarterly",
  budgetIntervalAdjYearly: "yearly",
  budgetIntervalAdjFiscalYear: "fiscal-year",
  budgetIntervalAdjFiscalQuarter: "fiscal-quarter",
  // add / update budget
  budgetAdd: "Add Budget",
  budgetUpdate: "Update Budget",
  budgetAccountPlaceholder: "Expenses:Groceries",
  budgetAccountNotSelected: "No account chosen",
  budgetReplacesCurrent: "Replaces this account's current budget.",
  budgetAccountsOnly: "Budgets apply only to income and expense accounts.",
  budgetAccountHelp:
    "Budgets apply to one account. A newer entry for the same account and currency takes effect on its date.",
  budgetInterval: "Interval",
  budgetIntervalNotWritable:
    "The app can’t save a budget per fiscal year or fiscal quarter. Choose another interval to update this budget.",
  budgetCurrencyNotAllowed:
    "{{name}} is open for {{currencies}} only, so the ledger will refuse {{currency}}.",
  budgetSelectInterval: "Select interval",
  budgetAmount: "Amount",
  budgetAmountInvalid: "Enter a number, like 500 or 49.99.",
  budgetSaveFailed: "Failed to save budget",
  // delete
  budgetDelete: "Delete",
  budgetUpdateNamed: "Update budget for {{account}}, {{currency}}",
  budgetDeleteNamed: "Delete budget entry of {{date}}, {{amount}}",
  budgetDeleteTitle: "Delete Budget",
  budgetDeleteMessage:
    "Delete the {{interval}} budget of {{amount}} for {{account}} effective {{date}}? This removes a single entry and cannot be undone.",
  budgetDeleteFailed: "Failed to delete budget",
  budgetDeleteChanged:
    "This budget entry changed elsewhere. The history was refreshed; try again.",

  // The month's AI allowance is spent (receipt capture)
  agentQuotaBody:
    "You've used this month's AI allowance. It resets next month.",
  // Create ledger
  createLedgerTitle: "New ledger",
  createLedgerSubmit: "Create",
  createLedgerName: "Name",
  createLedgerNamePlaceholder: "my-book",
  createLedgerNameRequired: "Enter a ledger name.",
  createLedgerNameMaxLength: "Name must be 100 characters or fewer.",
  createLedgerDescriptionMaxLength:
    "The description can be at most 2048 characters.",
  createLedgerNameInvalid:
    "Use at least one Latin letter (A–Z) or digit (0–9): the name becomes part of the ledger's web address.",
  createLedgerNameConflict: "A ledger with this name already exists.",
  createLedgerNameReserved:
    "That name belonged to a ledger that was renamed, and still redirects to it. Choose a different name.",
  createLedgerCreated: "Created {{name}}",
  createLedgerSlugPreview: "Will be created as {{slug}}",
  createLedgerDescription: "Description",
  createLedgerDescriptionPlaceholder: "Optional",
  createLedgerPrivate: "Private",
  createLedgerTemplate: "Template",
  createLedgerTemplateStarter: "Starter",
  createLedgerTemplateStarterHint:
    "Empty books with a standard chart of accounts.",
  createLedgerTemplateSample: "Sample",
  createLedgerTemplateSampleHint:
    "Example transactions so you can explore the app.",
  createLedgerCurrency: "Currency",
  createLedgerCurrencyHint:
    "The currency your books report in. Accounts can still hold other currencies.",
  createLedgerCurrencyInvalid: "Choose a currency code like USD or EUR.",
  createLedgerCurrencyUnsupported:
    "This server can't set a currency yet. Choose USD, or update the server.",
  ledgerOwnerLimitReached:
    "This ledger has reached its owner's limit of {{limit}} entries. Only the owner can raise it.",
  ledgerOwnLimitReached:
    "This ledger has reached your plan's limit of {{limit}} entries.",
  ledgerOwnerSizeLimitReached:
    "This change would bring the ledger to {{size}}, over its owner's {{limit}} size limit. Deleting files or entries frees space. Only the owner can raise the limit.",
  ledgerOwnSizeLimitReached:
    "This change would bring the ledger to {{size}}, over your plan's {{limit}} size limit. Deleting files or entries frees space.",
  createLedgerPlanLimit:
    "You've reached the ledger limit of your {{plan}} plan ({{limit}}).",
  createLedgerTierLimit:
    "The ledger limit has been reached. Another ledger cannot be created.",
  createLedgerGenericError: "Couldn't create the ledger. Please try again.",
  createLedgerUnconfirmed:
    "The server didn't confirm the new ledger. Tap Create again; it won't be created twice.",
  createLedgerDrawerRow: "New ledger",
  createLedgerEmptyTitle: "No ledgers yet",
  createLedgerEmptyBody: "Create a book or discover public examples.",
  createLedgerEmptyCreate: "Create",
  createLedgerEmptyDiscover: "Discover",
  ledgerGuardTitle: "No ledger selected",
  ledgerGuardMessage: "Create a ledger or discover one to continue.",
  back: "Back",
  postingAmountLabel: "Amount for {{account}}",
  postingNumber: "Posting {{number}}",
  postingAmountHint:
    "Enter the amount. Use the sign button to switch between positive and negative.",
  expandAccount: "Expand {{account}}",
  collapseAccount: "Collapse {{account}}",
  breakdownRowShareSpending: "{{amount}}, {{percent}}% of spending",
  breakdownRowShareEarnings: "{{amount}}, {{percent}}% of earnings",
  budgetChartSummary: {
    one: "Budget versus actual for {{span}}. Actual {{actual}} of {{budget}} budgeted across {{count}} period, {{missed}}.",
    other:
      "Budget versus actual for {{span}}. Actual {{actual}} of {{budget}} budgeted across {{count}} periods, {{missed}}.",
  },
  budgetSummaryOverTarget: "{{count}} over target",
  budgetSummaryBelowTarget: "{{count}} below target",
  profile: "Profile",
  signedInAs: "Signed in as {{name}}, {{email}}",
  openSettings: "Opens Settings",
  profileFirstName: "First name",
  profileLastName: "Last name",
  profileUsername: "Username",
  profileUsernameHint:
    "Your ledgers’ web addresses start with your username, so changing it changes them too.",
  profileUsernameRequired: "Enter a username",
  profileNameTooLong: "At most 100 characters.",
  profileUsernameRule:
    "Use 1–20 characters: lowercase a–z and digits 0–9, with single underscores only between them.",
  profileUsernameReserved: "That username is reserved. Choose another one.",
  profileUsernameTaken: "That username is already taken",
  profileEmail: "Email",
  profileEmailReadOnly: "Email can't be changed here",
  profileNotSet: "Not set",
  profilePhotoFromGravatar: "Photo from Gravatar",
  profileAddGravatar: "Add a photo on Gravatar",
  profileUpdated: "Profile updated",
  multiplePostings: "Multiple postings",
};
