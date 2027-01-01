export interface TranslationEntry {
  message: string;
  description: string;
}

const faPlaid: Record<string, TranslationEntry> = {
  // Common
  "plaid.pageTitle": {
    message: "حساب‌های متصل",
    description:
      "Page heading for ledger bank connections and imported transactions",
  },
  "plaid.access.adminOnly": {
    message:
      "فقط مالک دفتر حسابداری یا یک مدیر می‌تواند بانک‌ها را متصل و مدیریت کند.",
    description:
      "Notice shown when the viewer cannot administer ledger bank connections",
  },

  // Onboarding State - Header
  "plaid.onboarding.title": {
    message: "اتصال یک حساب",
    description: "Main title for onboarding page",
  },
  "plaid.onboarding.subtitle": {
    message: "وارد کردن خودکار تراکنش‌ها با رمزگذاری امن در سطح بانکی",
    description: "Subtitle for onboarding page",
  },

  // Onboarding State - Hero Section
  "plaid.onboarding.hero.title": {
    message: "گردش کار حسابداری خود را ساده کنید",
    description: "Hero section title",
  },
  "plaid.onboarding.hero.description": {
    message:
      "حساب‌های بانکی خود را از طریق Plaid متصل کنید تا تراکنش‌ها به‌طور خودکار وارد شوند، ساعت‌ها در ورود دستی داده‌ها صرفه‌جویی کنید و دفتر کل خود را به‌صورت لحظه‌ای به‌روز نگه دارید.",
    description: "Hero section description",
  },
  "plaid.onboarding.hero.institutionsCount": {
    message: "بیش از ۱۱٬۰۰۰ موسسه",
    description: "Feature highlight - number of supported institutions",
  },
  "plaid.onboarding.hero.bankLevelSecurity": {
    message: "امنیت در سطح بانکی",
    description: "Feature highlight - security feature",
  },
  "plaid.onboarding.hero.realTimeSync": {
    message: "همگام‌سازی لحظه‌ای",
    description: "Feature highlight - real-time syncing",
  },
  "plaid.onboarding.getStarted": {
    message: "شروع کنید",
    description: "Button text to start connecting bank",
  },

  // Onboarding State - Benefits
  "plaid.onboarding.benefits.title": {
    message: "چرا بانک خود را متصل کنید؟",
    description: "Benefits section title",
  },
  "plaid.onboarding.benefits.automaticImport.title": {
    message: "ورود خودکار",
    description: "Benefit card title for automatic import",
  },
  "plaid.onboarding.benefits.automaticImport.description": {
    message:
      "با وارد کردن خودکار و لحظه‌ای تراکنش‌ها از حساب‌های بانکی خود، ساعت‌ها در ورود دستی صرفه‌جویی کنید. به جای ورود داده‌ها، روی تحلیل تمرکز کنید.",
    description: "Benefit card description for automatic import",
  },
  "plaid.onboarding.benefits.bankLevelSecurity.title": {
    message: "امنیت در سطح بانکی",
    description: "Benefit card title for security",
  },
  "plaid.onboarding.benefits.bankLevelSecurity.description": {
    message:
      "Plaid از رمزگذاری ۲۵۶ بیتی استفاده می‌کند و هزاران موسسه مالی به آن اعتماد دارند. اطلاعات ورود شما هرگز روی سرورهای ما ذخیره نمی‌شود.",
    description: "Benefit card description for security",
  },
  "plaid.onboarding.benefits.privacyFirst.title": {
    message: "اولویت با حریم خصوصی",
    description: "Benefit card title for privacy",
  },
  "plaid.onboarding.benefits.privacyFirst.description": {
    message:
      "ما هرگز اطلاعات ورود بانکی شما را ذخیره نمی‌کنیم و داده‌هایتان را نمی‌فروشیم. اطلاعات مالی شما با استانداردهای پیشرو حریم خصوصی محافظت می‌شود.",
    description: "Benefit card description for privacy",
  },

  // Onboarding State - How It Works
  "plaid.onboarding.howItWorks.title": {
    message: "نحوه کار",
    description: "How it works section title",
  },
  "plaid.onboarding.howItWorks.description": {
    message: "حساب بانکی خود را تنها در چند مرحله ساده متصل کنید",
    description: "How it works section description",
  },
  "plaid.onboarding.howItWorks.step1.title": {
    message: "بانک خود را انتخاب کنید",
    description: "Step 1 title",
  },
  "plaid.onboarding.howItWorks.step1.description": {
    message: "در میان بیش از ۱۱٬۰۰۰ موسسه مالی پشتیبانی‌شده جستجو کنید",
    description: "Step 1 description",
  },
  "plaid.onboarding.howItWorks.step2.title": {
    message: "احراز هویت امن",
    description: "Step 2 title",
  },
  "plaid.onboarding.howItWorks.step2.description": {
    message: "از طریق سیستم احراز هویت بانک خود به‌صورت امن وارد شوید",
    description: "Step 2 description",
  },
  "plaid.onboarding.howItWorks.step3.title": {
    message: "شروع وارد کردن",
    description: "Step 3 title",
  },
  "plaid.onboarding.howItWorks.step3.description": {
    message: "تراکنش‌های شما به‌طور خودکار با دفتر کل شما همگام‌سازی می‌شوند",
    description: "Step 3 description",
  },

  // Management State
  "plaid.management.connectAnother": {
    message: "اتصال بانکی دیگر",
    description:
      "Button text to connect another bank, shown when at least one bank is already connected",
  },
  "plaid.management.connectBank": {
    message: "اتصال یک بانک",
    description:
      "Button text to connect a bank, shown on the connections page when no bank is connected yet",
  },
  "plaid.management.connectionsTitle": {
    message: "اتصال‌های بانکی",
    description: "Section title for the list of connected banks",
  },
  "plaid.management.connectionsSubtitle": {
    message: "نگاشت حساب‌ها، همگام‌سازی و قطع اتصال بانک‌ها را مدیریت کنید.",
    description: "Section subtitle for the list of connected banks",
  },
  "plaid.management.noConnectionsTitle": {
    message: "بدون بانک متصل",
    description:
      "Empty state title on the connections page when no bank is connected",
  },
  "plaid.management.noConnectionsDescription": {
    message: "برای وارد کردن خودکار تراکنش‌ها، یک بانک متصل کنید.",
    description:
      "Empty state description on the connections page when no bank is connected",
  },
  "plaid.management.sync": {
    message: "همگام‌سازی",
    description: "Button text to sync transactions across every connected bank",
  },
  "plaid.management.syncing": {
    message: "در حال همگام‌سازی...",
    description: "Button text while syncing every connected bank",
  },
  "plaid.management.manageBanks": {
    message: "مدیریت بانک‌ها",
    description:
      "Button text linking to the dedicated bank-connection management page",
  },
  "plaid.management.toast.error": {
    message: "خطا",
    description: "Generic error toast title",
  },
  "plaid.management.toast.syncAllComplete": {
    message: "همگام‌سازی کامل شد",
    description: "Toast title after syncing every connected bank",
  },
  "plaid.management.toast.syncAllCompleteDescription": {
    message: "{transactions} از {banks} همگام‌سازی شد.",
    description:
      "Toast description after syncing every connected bank - interpolation: {transactions} is plaid.management.toast.syncAllTransactionsPart, {banks} is plaid.management.toast.syncAllBanksPart; each fragment is pluralized on its own count",
  },
  "plaid.management.toast.syncAllTransactionsPart": {
    message: "{count} تراکنش جدید",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {transactions}: the number of new transactions synced, worded to fit that sentence - interpolation: {count} (base key for pluralization)",
  },
  "plaid.management.toast.syncAllTransactionsPart_one": {
    message: "{count} تراکنش جدید",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {transactions}: the number of new transactions synced, worded to fit that sentence - interpolation: {count} - singular form",
  },
  "plaid.management.toast.syncAllTransactionsPart_other": {
    message: "{count} تراکنش جدید",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {transactions}: the number of new transactions synced, worded to fit that sentence - interpolation: {count} - plural form",
  },
  "plaid.management.toast.syncAllBanksPart": {
    message: "{count} بانک",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {banks}: the number of banks synced, in the grammatical case that sentence needs - interpolation: {count} (base key for pluralization)",
  },
  "plaid.management.toast.syncAllBanksPart_one": {
    message: "{count} بانک",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {banks}: the number of banks synced, in the grammatical case that sentence needs - interpolation: {count} - singular form",
  },
  "plaid.management.toast.syncAllBanksPart_other": {
    message: "{count} بانک",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {banks}: the number of banks synced, in the grammatical case that sentence needs - interpolation: {count} - plural form",
  },
  "plaid.management.toast.syncAllSkipped": {
    message: "{count} بانک نیاز به اتصال مجدد دارد",
    description:
      "Toast title noting banks skipped by Sync All because they require reauthentication - interpolation: {count} (base key for pluralization)",
  },
  "plaid.management.toast.syncAllSkipped_one": {
    message: "{count} بانک نیاز به اتصال مجدد دارد",
    description:
      "Toast title noting banks skipped by Sync All because they require reauthentication - interpolation: {count} - singular form",
  },
  "plaid.management.toast.syncAllSkipped_other": {
    message: "{count} بانک نیاز به اتصال مجدد دارد",
    description:
      "Toast title noting banks skipped by Sync All because they require reauthentication - interpolation: {count} - plural form",
  },
  "plaid.management.toast.syncAllStopped": {
    message: "{count} بانک قابل همگام‌سازی نیستند",
    description:
      "Toast title noting disabled banks, which no sign-in and no retry can sync; the bank's card on plaid.management.manageBanks says why - interpolation: {count} (base key for pluralization)",
  },
  "plaid.management.toast.syncAllStopped_one": {
    message: "{count} بانک قابل همگام‌سازی نیست",
    description:
      "Toast title noting disabled banks, which no sign-in and no retry can sync; the bank's card on plaid.management.manageBanks says why - interpolation: {count} - singular form",
  },
  "plaid.management.toast.syncAllStopped_other": {
    message: "{count} بانک قابل همگام‌سازی نیستند",
    description:
      "Toast title noting disabled banks, which no sign-in and no retry can sync; the bank's card on plaid.management.manageBanks says why - interpolation: {count} - plural form",
  },
  "plaid.management.toast.syncAllFailedDescription": {
    message: "همگام‌سازی تراکنش‌ها ناموفق بود. لطفاً دوباره تلاش کنید.",
    description: "Toast description when Sync All fails",
  },
  "plaid.management.toast.syncLoginRequiredDescription": {
    message:
      "یکی از بانک‌ها نیاز به ورود مجدد شما دارد. آن را در «مدیریت بانک‌ها» دوباره متصل کنید.",
    description:
      "Toast description when Sync fails because a bank's login expired and the user must sign in to the bank again; Manage Banks is the page named by plaid.management.manageBanks, where plaid.institutionDetail.reconnectBank does it",
  },
  "plaid.bankLinkUnreadable": {
    message:
      "سرور دیگر نمی‌تواند اتصال ذخیره‌شده خود به بانک را بخواند. اگر کلید محرمانه سرور به‌اشتباه تغییر کرده باشد، مدیر سرور می‌تواند کلید قبلی را برگرداند و چیزی از دست نمی‌رود. در غیر این صورت، اتصال بانک را قطع کنید و دوباره آن را متصل کنید؛ با این کار نگاشت حساب‌های آن و تراکنش‌هایی که هنوز در انتظار بررسی هستند حذف می‌شوند.",
    description:
      "Toast description when a bank action (Sync, Reconnect Bank, Manage accounts) fails because the server can no longer decrypt its stored connection to the bank, as after its AUTH_SECRET changed; disconnecting is plaid.institutionDetail.disconnect",
  },

  // Bank Account List
  "plaid.bankAccount.linkedOn": {
    message: "متصل‌شده در {date}",
    description:
      "Date when bank was linked - interpolation: {date} for formatted date",
  },
  "plaid.bankAccount.status.active": {
    message: "فعال",
    description: "Status badge for active bank connection",
  },
  "plaid.bankAccount.status.reauthRequired": {
    message: "نیاز به احراز هویت مجدد",
    description: "Status badge when reauthentication is required",
  },
  "plaid.bankAccount.status.disabled": {
    message: "غیرفعال",
    description: "Status badge for disabled bank connection",
  },

  // Institution Detail - Header
  "plaid.institutionDetail.lastSynced": {
    message: "آخرین همگام‌سازی",
    description: "Label for last sync timestamp",
  },
  "plaid.institutionDetail.transactionsCount_one": {
    message: "{count} تراکنش",
    description: "Transaction count display - interpolation: {count}",
  },
  "plaid.institutionDetail.transactionsCount_other": {
    message: "{count} تراکنش",
    description: "Transaction count display - interpolation: {count}",
  },
  "plaid.institutionDetail.syncFailed": {
    message: "ناموفق",
    description: "Label when sync fails",
  },
  "plaid.institutionDetail.accessEndsSoon": {
    message:
      "این بانک هنوز همگام‌سازی می‌شود، اما دسترسی به آن به‌زودی پایان می‌یابد. برای ادامه دریافت تراکنش‌های جدید، همین حالا دوباره آن را متصل کنید.",
    description:
      "Shown on the card of an active bank after Plaid has warned that access to it will end within seven days; plaid.institutionDetail.reconnectBank is the button beside it",
  },
  "plaid.institutionDetail.reconnectUnsupported": {
    message:
      "Plaid که این بانک را متصل می‌کند، دیگر از ورود مجدد برای این اتصال پشتیبانی نمی‌کند. شاید بانک هنوز اتصال جدیدی را بپذیرد: تراکنش‌هایی را که می‌خواهید نگه دارید وارد دفتر کنید، سپس اتصال بانک را قطع کنید و دوباره آن را متصل کنید. با قطع اتصال، نگاشت حساب‌های آن و تراکنش‌هایی که هنوز در انتظار بررسی هستند حذف می‌شوند.",
    description:
      "Shown on a bank's card in place of plaid.institutionDetail.reconnectBank, after Reconnect has failed because Plaid no longer supports the bank",
  },
  "plaid.institutionDetail.reconnecting": {
    message: "در حال اتصال مجدد...",
    description: "Button text while reconnecting",
  },
  "plaid.institutionDetail.reconnectBank": {
    message: "اتصال مجدد بانک",
    description: "Button text to reconnect bank",
  },
  "plaid.institutionDetail.disconnecting": {
    message: "در حال قطع اتصال...",
    description: "Button text while disconnecting",
  },
  "plaid.institutionDetail.disconnect": {
    message: "قطع اتصال",
    description: "Button text to disconnect bank",
  },
  "plaid.institutionDetail.disconnectTitle": {
    message: "قطع اتصال حساب بانکی",
    description: "Alert dialog title for disconnect confirmation",
  },
  "plaid.institutionDetail.disconnectDescription": {
    message:
      "آیا مطمئن هستید که می‌خواهید اتصال {institutionName} را قطع کنید؟ همگام‌سازی متوقف می‌شود و نگاشت حساب‌های آن و تراکنش‌هایی که هنوز در انتظار بررسی هستند حذف می‌شوند. ورودی‌های دفتر شما باقی می‌مانند.",
    description:
      "In the question before a bank is disconnected (plaid.institutionDetail.disconnectTitle) - interpolation: {institutionName} is the bank's name. Shown until the number of transactions is known",
  },
  "plaid.institutionDetail.disconnectDescriptionNoneWaiting": {
    message:
      "آیا مطمئن هستید که می‌خواهید اتصال {institutionName} را قطع کنید؟ همگام‌سازی متوقف می‌شود و نگاشت حساب‌های آن حذف می‌شود. ورودی‌های دفتر شما باقی می‌مانند.",
    description:
      "In the question before a bank is disconnected (plaid.institutionDetail.disconnectTitle) - interpolation: {institutionName} is the bank's name. For a bank none of whose transactions wait for review",
  },
  "plaid.institutionDetail.disconnectDescriptionWaiting_one": {
    message:
      "آیا مطمئن هستید که می‌خواهید اتصال {institutionName} را قطع کنید؟ همگام‌سازی متوقف می‌شود و نگاشت حساب‌های آن و {count} تراکنش که هنوز در انتظار بررسی است حذف می‌شوند. ورودی‌های دفتر شما باقی می‌مانند.",
    description:
      "In the question before a bank is disconnected (plaid.institutionDetail.disconnectTitle) - interpolation: {institutionName} is the bank's name, and {count} how many of its transactions the user has not put in the ledger yet",
  },
  "plaid.institutionDetail.disconnectDescriptionWaiting_other": {
    message:
      "آیا مطمئن هستید که می‌خواهید اتصال {institutionName} را قطع کنید؟ همگام‌سازی متوقف می‌شود و نگاشت حساب‌های آن و {count} تراکنش که هنوز در انتظار بررسی هستند حذف می‌شوند. ورودی‌های دفتر شما باقی می‌مانند.",
    description:
      "In the question before a bank is disconnected (plaid.institutionDetail.disconnectTitle) - interpolation: {institutionName} is the bank's name, and {count} how many of its transactions the user has not put in the ledger yet",
  },
  "plaid.institutionDetail.cancel": {
    message: "لغو",
    description: "Cancel button text",
  },

  // Institution Detail - Toast Messages
  "plaid.institutionDetail.toast.bankDisconnected": {
    message: "اتصال بانک قطع شد",
    description: "Toast title when bank is disconnected",
  },
  "plaid.institutionDetail.toast.bankDisconnectedDescription": {
    message: "اتصال {institutionName} قطع شد.",
    description:
      "Toast description for disconnect - interpolation: {institutionName}",
  },
  "plaid.institutionDetail.toast.error": {
    message: "خطا",
    description: "Generic error toast title",
  },
  "plaid.institutionDetail.toast.disconnectError": {
    message: "قطع اتصال حساب بانکی ناموفق بود.",
    description: "Toast description for disconnect error",
  },

  // Account Mapping
  "plaid.accountMapping.selectAccount": {
    message: "برای پیکربندی نگاشت حساب‌ها، یک حساب بانکی انتخاب کنید",
    description: "Placeholder message when no account is selected",
  },
  "plaid.accountMapping.noAccounts": {
    message: "هیچ حسابی برای این بانک یافت نشد",
    description: "Message when no accounts are available",
  },
  "plaid.accountMapping.manageAccounts": {
    message: "مدیریت حساب‌ها",
    description:
      "Button that opens Plaid Link so the user can add or remove accounts under a bank",
  },
  "plaid.accountMapping.manageAccountsHint": {
    message: "حساب‌هایی را که این بانک به اشتراک می‌گذارد اضافه یا حذف کنید",
    description: "Tooltip explaining what the manage accounts button does",
  },
  "plaid.accountMapping.manageAccountsRequiresReauth": {
    message: "ابتدا این بانک را دوباره متصل کنید",
    description:
      "Tooltip shown when the manage accounts button is disabled because the bank needs reauthentication",
  },
  "plaid.accountMapping.addAccounts": {
    message: "افزودن حساب",
    description:
      "Button shown in the empty state that opens Plaid Link to share accounts",
  },
  "plaid.accountMapping.manageAccountsLoading": {
    message: "در حال به‌روزرسانی حساب‌ها…",
    description: "Loading label while the manage accounts flow is running",
  },
  "plaid.accountMapping.manageAccountsPreparing": {
    message: "در حال آماده‌سازی…",
    description: "Loading label while the Plaid link token is being created",
  },
  "plaid.accountMapping.manageAccountsWaiting": {
    message: "در انتظار بانک شما…",
    description: "Loading label while the user is inside the Plaid Link dialog",
  },
  "plaid.accountMapping.manageAccountsReconciling": {
    message: "در حال اعمال تغییرات…",
    description: "Loading label while the account list is being reconciled",
  },
  "plaid.accountMapping.manageAccountsUpdatedTitle": {
    message: "حساب‌ها به‌روزرسانی شد",
    description: "Toast title after the account list changed",
  },
  "plaid.accountMapping.manageAccountsUpdated": {
    message: "{added} افزوده شد، {removed} حذف شد.",
    description: "Toast body summarising how the account list changed",
  },
  "plaid.accountMapping.accountsRemoved": {
    message:
      "حساب‌هایی که دیگر به اشتراک گذاشته نمی‌شوند و همراه با نگاشت خود از اینجا حذف شدند: {accounts}. ورودی‌های دفتر شما باقی می‌مانند. برای اشتراک‌گذاری دوباره یک حساب، در کارت بانک «مدیریت حساب‌ها» را انتخاب کنید.",
    description:
      "Toast body after Reconnect or Manage accounts, when the user left accounts out in Plaid's window - interpolation: {accounts} is a list of their names, one or more; plaid.accountMapping.manageAccounts is a button on the bank's card",
  },
  "plaid.accountMapping.accountsRemovedWaiting_one": {
    message:
      "حساب‌هایی که دیگر به اشتراک گذاشته نمی‌شوند و همراه با نگاشت خود از اینجا حذف شدند: {accounts}. {count} تراکنش که هنوز در انتظار بررسی بود نیز حذف شد. ورودی‌های دفتر شما باقی می‌مانند. برای اشتراک‌گذاری دوباره یک حساب، در کارت بانک «مدیریت حساب‌ها» را انتخاب کنید.",
    description:
      "Toast body after Reconnect or Manage accounts, when the user left accounts out in Plaid's window - interpolation: {accounts} is a list of their names, one or more, and {count} is how many of their transactions the user had not put in the ledger yet; plaid.accountMapping.manageAccounts is a button on the bank's card",
  },
  "plaid.accountMapping.accountsRemovedWaiting_other": {
    message:
      "حساب‌هایی که دیگر به اشتراک گذاشته نمی‌شوند و همراه با نگاشت خود از اینجا حذف شدند: {accounts}. {count} تراکنش که هنوز در انتظار بررسی بودند نیز حذف شدند. ورودی‌های دفتر شما باقی می‌مانند. برای اشتراک‌گذاری دوباره یک حساب، در کارت بانک «مدیریت حساب‌ها» را انتخاب کنید.",
    description:
      "Toast body after Reconnect or Manage accounts, when the user left accounts out in Plaid's window - interpolation: {accounts} is a list of their names, one or more, and {count} is how many of their transactions the user had not put in the ledger yet; plaid.accountMapping.manageAccounts is a button on the bank's card",
  },
  "plaid.accountMapping.manageAccountsNoChangesTitle": {
    message: "تغییری در حساب‌ها نبود",
    description: "Toast title when the account list came back identical",
  },
  "plaid.accountMapping.manageAccountsNoChanges": {
    message:
      "چیزی تغییر نکرد. برخی بانک‌ها فقط از طریق برنامه یا وب‌سایت خودشان امکان تغییر حساب‌های به‌اشتراک‌گذاشته‌شده را می‌دهند.",
    description:
      "Toast body when Plaid completed without offering account selection",
  },
  "plaid.accountMapping.manageAccountsFailedTitle": {
    message: "به‌روزرسانی حساب‌ها ممکن نشد",
    description: "Toast title when the manage accounts flow failed",
  },
  "plaid.accountMapping.manageAccountsFailed": {
    message:
      "ممکن است بانک شما تغییر را ذخیره کرده باشد. «مدیریت حساب‌ها» را دوباره باز کنید و تلاش کنید.",
    description: "Toast body when the manage accounts flow failed",
  },
  "plaid.accountMapping.manageAccountsCancelledTitle": {
    message: "تغییرات حساب لغو شد",
    description: "Toast title when the user closed Plaid Link with an error",
  },
  "plaid.accountMapping.manageAccountsCancelled": {
    message: "Plaid Link بدون تغییر هیچ حسابی بسته شد.",
    description: "Toast body when the user closed Plaid Link with an error",
  },
  "plaid.accountMapping.title": {
    message: "حساب‌ها",
    description:
      "Section label for the account mapping list within a bank card",
  },
  "plaid.accountMapping.currency": {
    message: "ارز",
    description: "Label for the account's ledger currency selector",
  },
  "plaid.accountMapping.beancountAccount": {
    message: "حساب Beancount",
    description: "Label for beancount account input",
  },
  "plaid.accountMapping.placeholder": {
    message: "Assets:Checking",
    description: "Placeholder for account input",
  },
  "plaid.accountMapping.saving": {
    message: "در حال ذخیره...",
    description: "Button text while saving",
  },
  "plaid.accountMapping.save": {
    message: "ذخیره",
    description: "Save button text",
  },
  "plaid.accountMapping.cancel": {
    message: "لغو",
    description: "Cancel button text",
  },
  "plaid.accountMapping.notMapped": {
    message: "نگاشت نشده",
    description: "Label for unmapped account",
  },
  "plaid.accountMapping.edit": {
    message: "ویرایش",
    description: "Edit button text",
  },
  "plaid.accountMapping.setMapping": {
    message: "تنظیم نگاشت",
    description: "Button text to set mapping for unmapped account",
  },
  "plaid.accountMapping.aiSuggested": {
    message: "پیشنهاد هوش مصنوعی",
    description: "Badge/hint shown next to an AI-prefilled account mapping",
  },
  "plaid.accountMapping.suggestedAccount": {
    message: "پیشنهاد هوش مصنوعی: {account}",
    description:
      "Inline hint showing the AI-suggested account for an unmapped account - interpolation: {account}",
  },
  "plaid.accountMapping.suggesting": {
    message: "در حال دریافت پیشنهادهای هوش مصنوعی...",
    description: "Loading label while AI mapping suggestions are fetched",
  },
  "plaid.accountMapping.acceptAllSuggestions": {
    message: "پذیرش همه پیشنهادها ({count})",
    description:
      "Button text to accept every AI-suggested mapping at once - interpolation: {count}",
  },
  "plaid.accountMapping.accepting": {
    message: "در حال پذیرش...",
    description: "Button text while accepting all suggestions",
  },

  // Account Mapping - Toast Messages
  "plaid.accountMapping.toast.invalidAccount": {
    message: "حساب نامعتبر",
    description: "Toast title for invalid account",
  },
  "plaid.accountMapping.toast.invalidAccountDescription": {
    message: "لطفاً یک نام حساب Beancount معتبر وارد کنید.",
    description: "Toast description for invalid account",
  },
  "plaid.accountMapping.toast.mappingSaved": {
    message: "نگاشت ذخیره شد",
    description: "Toast title for successful mapping save",
  },
  "plaid.accountMapping.toast.mappingSavedDescription": {
    message: "{accountName} به {ledgerAccount} ({currency}) نگاشت شد",
    description:
      "Toast description for mapping save - interpolation: {accountName}, {ledgerAccount}, {currency}",
  },
  "plaid.accountMapping.toast.error": {
    message: "خطا",
    description: "Generic error toast title",
  },
  "plaid.accountMapping.toast.errorDescription": {
    message: "ذخیره نگاشت حساب ناموفق بود.",
    description: "Toast description for save error",
  },
  "plaid.accountMapping.toast.acceptedAll": {
    message: "پیشنهادها پذیرفته شد",
    description: "Toast title after accepting all AI mapping suggestions",
  },
  "plaid.accountMapping.toast.acceptedAllDescription": {
    message: "{count} حساب با استفاده از پیشنهادهای هوش مصنوعی نگاشت شد.",
    description:
      "Toast description after accepting all AI mapping suggestions - interpolation: {count} (base key for pluralization)",
  },
  "plaid.accountMapping.toast.acceptedAllDescription_one": {
    message: "{count} حساب با استفاده از پیشنهادهای هوش مصنوعی نگاشت شد.",
    description:
      "Toast description after accepting all AI mapping suggestions - interpolation: {count} - singular form",
  },
  "plaid.accountMapping.toast.acceptedAllDescription_other": {
    message: "{count} حساب با استفاده از پیشنهادهای هوش مصنوعی نگاشت شد.",
    description:
      "Toast description after accepting all AI mapping suggestions - interpolation: {count} - plural form",
  },

  // Account Detail Page

  // Transaction Review Table
  "plaid.transactionReview.noPendingTitle": {
    message: "بدون تراکنش بانکی",
    description:
      "Title shown when there are no unsynced bank transactions awaiting review",
  },
  "plaid.transactionReview.noPendingDescription": {
    message:
      "همه تراکنش‌ها با دفتر کل شما همگام‌سازی شده‌اند یا تراکنش جدیدی وجود ندارد.",
    description: "Description when no pending transactions",
  },
  "plaid.transactionReview.title": {
    message: "تراکنش‌های بانکی",
    description:
      "Card title for the list of unsynced bank transactions awaiting review before submission to the ledger",
  },
  "plaid.transactionReview.description": {
    message: "{count} تراکنش را بررسی و به دفتر کل خود ارسال کنید",
    description:
      "Card description for the transaction review table - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.description_one": {
    message: "{count} تراکنش را بررسی و به دفتر کل خود ارسال کنید",
    description:
      "Card description for the transaction review table - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.description_other": {
    message: "{count} تراکنش را بررسی و به دفتر کل خود ارسال کنید",
    description:
      "Card description for the transaction review table - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.submitting": {
    message: "در حال ارسال...",
    description: "Button text while submitting",
  },
  "plaid.transactionReview.submit": {
    message: "ارسال",
    description: "Submit button text",
  },
  "plaid.transactionReview.searchPlaceholder": {
    message: "جستجو بر اساس فروشنده یا توضیحات...",
    description: "Search input placeholder",
  },
  "plaid.transactionReview.accountsUnread": {
    message:
      "حساب‌های بانکی شما بارگذاری نشد؛ به همین دلیل مبلغ‌ها بدون ارز نمایش داده می‌شوند و نمی‌توانید بر اساس بانک یا حساب فیلتر کنید.",
    description:
      "Alert above the bank transactions when the list of bank accounts could not be read - followed by the reason and a Try Again button",
  },
  "plaid.transactionReview.filterByBank": {
    message: "فیلتر بر اساس بانک",
    description:
      "Accessible name for the dropdown that narrows the table to one connected bank",
  },
  "plaid.transactionReview.allBanks": {
    message: "همه بانک‌ها",
    description: "Bank filter option that turns bank filtering off",
  },
  "plaid.transactionReview.filterByAccount": {
    message: "فیلتر بر اساس حساب بانکی",
    description:
      "Accessible name for the dropdown that narrows the table to one bank account (the Plaid account, not the Beancount ledger account)",
  },
  "plaid.transactionReview.allAccounts": {
    message: "همه حساب‌های بانکی",
    description: "Bank account filter option that turns account filtering off",
  },
  "plaid.transactionReview.accountsSelected_one": {
    message: "{count} حساب انتخاب شد",
    description:
      "Bank account filter trigger when several accounts are picked - interpolation: {count}",
  },
  "plaid.transactionReview.accountsSelected_other": {
    message: "{count} حساب انتخاب شد",
    description:
      "Bank account filter trigger when several accounts are picked - interpolation: {count}",
  },
  "plaid.transactionReview.noMatchingTransactions": {
    message: "هیچ تراکنشی با فیلترهای فعلی مطابقت ندارد.",
    description:
      "Shown in place of table rows when the search box or the bank/account filters exclude every transaction",
  },
  "plaid.transactionReview.clearFilters": {
    message: "پاک کردن فیلترها",
    description:
      "Button that resets the search box and the bank and account filters",
  },
  "plaid.transactionReview.hiddenSelectedNotice": {
    message:
      "{count} تراکنش انتخاب‌شده با فیلترهای فعلی پنهان شده‌اند، اما همچنان ارسال یا حذف می‌شوند.",
    description:
      "Notice shown when selected rows fall outside the active filters - they are still submitted or deleted - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.hiddenSelectedNotice_one": {
    message:
      "{count} تراکنش انتخاب‌شده با فیلترهای فعلی پنهان شده است، اما همچنان ارسال یا حذف می‌شود.",
    description:
      "Notice shown when selected rows fall outside the active filters - they are still submitted or deleted - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.hiddenSelectedNotice_other": {
    message:
      "{count} تراکنش انتخاب‌شده با فیلترهای فعلی پنهان شده‌اند، اما همچنان ارسال یا حذف می‌شوند.",
    description:
      "Notice shown when selected rows fall outside the active filters - they are still submitted or deleted - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.setForSelected": {
    message: "تنظیم برای انتخاب‌شده‌ها",
    description:
      "Button in the Target account column header that gives every selected transaction the same target account",
  },
  "plaid.transactionReview.setForSelectedNoSelection": {
    message: "ابتدا تراکنش‌ها را انتخاب کنید تا حساب مقصد آن‌ها را تنظیم کنید.",
    description:
      "Reason shown (tooltip and screen-reader text) while the Set for selected button is disabled because no transaction is selected",
  },
  "plaid.transactionReview.bulkTitle": {
    message: "تنظیم حساب مقصد برای {count} تراکنش انتخاب‌شده",
    description:
      "Heading of the Set for selected panel - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.bulkTitle_one": {
    message: "تنظیم حساب مقصد برای {count} تراکنش انتخاب‌شده",
    description:
      "Heading of the Set for selected panel - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.bulkTitle_other": {
    message: "تنظیم حساب مقصد برای {count} تراکنش انتخاب‌شده",
    description:
      "Heading of the Set for selected panel - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.bulkHiddenNote": {
    message:
      "{count} مورد از آن‌ها با فیلترهای فعلی پنهان شده‌اند و آن‌ها هم تنظیم می‌شوند.",
    description:
      "Note in the Set for selected panel when selected rows fall outside the active filters - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.bulkHiddenNote_one": {
    message:
      "{count} مورد از آن‌ها با فیلترهای فعلی پنهان شده است و آن هم تنظیم می‌شود.",
    description:
      "Note in the Set for selected panel when a selected row falls outside the active filters - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.bulkHiddenNote_other": {
    message:
      "{count} مورد از آن‌ها با فیلترهای فعلی پنهان شده‌اند و آن‌ها هم تنظیم می‌شوند.",
    description:
      "Note in the Set for selected panel when selected rows fall outside the active filters - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.bulkReplaceExisting": {
    message: "همچنین {count} حساب مقصد از پیش تنظیم‌شده جایگزین شود",
    description:
      "Switch label in the Set for selected panel; off keeps targets already set (AI Fill or hand-picked) - interpolation: {count} is how many selected rows already have a target (base key for pluralization)",
  },
  "plaid.transactionReview.bulkReplaceExisting_one": {
    message: "همچنین {count} حساب مقصد از پیش تنظیم‌شده جایگزین شود",
    description:
      "Switch label in the Set for selected panel - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.bulkReplaceExisting_other": {
    message: "همچنین {count} حساب مقصد از پیش تنظیم‌شده جایگزین شود",
    description:
      "Switch label in the Set for selected panel - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.bulkWillSet": {
    message: "{count} تراکنش به این حساب اختصاص می‌یابد.",
    description:
      "Summary in the Set for selected panel of how many rows Apply will change - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.bulkWillSet_one": {
    message: "{count} تراکنش به این حساب اختصاص می‌یابد.",
    description:
      "Summary in the Set for selected panel of how many rows Apply will change - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.bulkWillSet_other": {
    message: "{count} تراکنش به این حساب اختصاص می‌یابد.",
    description:
      "Summary in the Set for selected panel of how many rows Apply will change - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.bulkApply": {
    message: "اعمال",
    description:
      "Button in the Set for selected panel that gives the selected transactions the chosen target account",
  },
  "plaid.transactionReview.toast.targetAccountSet": {
    message: "حساب مقصد تنظیم شد",
    description:
      "Toast title after the Set for selected panel has applied an account",
  },
  "plaid.transactionReview.toast.targetAccountSetDescription": {
    message: "{count} تراکنش اکنون به {account} می‌رود.",
    description:
      "Toast description after Set for selected - interpolation: {count}, {account} (base key for pluralization)",
  },
  "plaid.transactionReview.toast.targetAccountSetDescription_one": {
    message: "{count} تراکنش اکنون به {account} می‌رود.",
    description:
      "Toast description after Set for selected - interpolation: {count}, {account} - singular form",
  },
  "plaid.transactionReview.toast.targetAccountSetDescription_other": {
    message: "{count} تراکنش اکنون به {account} می‌رود.",
    description:
      "Toast description after Set for selected - interpolation: {count}, {account} - plural form",
  },
  "plaid.transactionReview.selectFilePlaceholder": {
    message: "انتخاب کنید در کدام فایل وارد شود",
    description: "Placeholder for the target ledger file picker",
  },
  "plaid.transactionReview.missingAccountsAlert": {
    message: "{count} تراکنش انتخاب‌شده پیش از ارسال به حساب مقصد نیاز دارند.",
    description:
      "Alert message for missing target accounts - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.missingAccountsAlert_one": {
    message: "{count} تراکنش انتخاب‌شده پیش از ارسال به حساب مقصد نیاز دارد.",
    description:
      "Alert message for missing target accounts - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.missingAccountsAlert_other": {
    message: "{count} تراکنش انتخاب‌شده پیش از ارسال به حساب مقصد نیاز دارند.",
    description:
      "Alert message for missing target accounts - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.selectAll": {
    message: "انتخاب همه",
    description: "Checkbox label to select all transactions",
  },
  "plaid.transactionReview.date": {
    message: "تاریخ",
    description: "Table header for date column",
  },
  "plaid.transactionReview.source": {
    message: "بانک",
    description: "Table header for the source institution/account column",
  },
  "plaid.transactionReview.sourceAccount": {
    message: "حساب مبدأ",
    description:
      "Table header for the editable Beancount source-account column, defaults from the account mapping",
  },
  "plaid.transactionReview.merchant": {
    message: "فروشنده",
    description: "Table header for merchant column",
  },
  "plaid.transactionReview.descriptionColumn": {
    message: "توضیحات",
    description: "Table header for description column",
  },
  "plaid.transactionReview.amount": {
    message: "مبلغ",
    description: "Table header for amount column",
  },
  "plaid.transactionReview.targetAccount": {
    message: "حساب مقصد",
    description: "Table header for target account column",
  },
  "plaid.transactionReview.aiProcessing": {
    message: "هوش مصنوعی...",
    description: "Button text while AI is processing",
  },
  "plaid.transactionReview.aiFill": {
    message: "تکمیل با هوش مصنوعی",
    description: "Button text for AI categorization",
  },
  "plaid.transactionReview.selectAccountPlaceholder": {
    message: "انتخاب حساب...",
    description: "Placeholder for account selection dropdown",
  },

  // Transaction Review - Toast Messages
  "plaid.transactionReview.toast.categorizationComplete": {
    message: "دسته‌بندی کامل شد",
    description: "Toast title when AI categorization completes",
  },
  "plaid.transactionReview.toast.categorizationCompleteDescription_one": {
    message: "هوش مصنوعی برای {count} تراکنش حساب پیشنهاد داد.",
    description:
      "Toast description for categorization complete - interpolation: {count}",
  },
  "plaid.transactionReview.toast.categorizationCompleteDescription_other": {
    message: "هوش مصنوعی برای {count} تراکنش حساب پیشنهاد داد.",
    description:
      "Toast description for categorization complete - interpolation: {count}",
  },
  "plaid.transactionReview.toast.categorizationNoneApplied": {
    message: "هیچ پیشنهادی آن‌قدر مطمئن نبود که یک حساب مقصد را پر کند.",
    description:
      "Toast description when AI Fill completed but no suggestion for a row on the page was confident enough to fill its target account",
  },
  "plaid.transactionReview.toast.categorizationFailed": {
    message: "دسته‌بندی ناموفق بود",
    description: "Toast title when AI categorization fails",
  },
  "plaid.transactionReview.toast.categorizationFailedDescription": {
    message: "دسته‌بندی تراکنش‌ها ناموفق بود. لطفاً دوباره تلاش کنید.",
    description: "Toast description for categorization failure",
  },
  "plaid.transactionReview.toast.noTransactionsSelected": {
    message: "هیچ تراکنشی انتخاب نشده است",
    description: "Toast title when no transactions are selected",
  },
  "plaid.transactionReview.toast.noTransactionsSelectedDescription": {
    message: "لطفاً دست‌کم یک تراکنش را برای ارسال انتخاب کنید.",
    description: "Toast description for no transactions selected",
  },
  "plaid.transactionReview.toast.missingTargetAccounts": {
    message: "حساب‌های مقصد مشخص نشده‌اند",
    description: "Toast title for missing target accounts",
  },
  "plaid.transactionReview.toast.missingTargetAccountsDescription": {
    message: "{count} تراکنش انتخاب‌شده به حساب مقصد نیاز دارند.",
    description:
      "Toast description for missing accounts - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.toast.missingTargetAccountsDescription_one": {
    message: "{count} تراکنش انتخاب‌شده به حساب مقصد نیاز دارد.",
    description:
      "Toast description for missing accounts - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.toast.missingTargetAccountsDescription_other": {
    message: "{count} تراکنش انتخاب‌شده به حساب مقصد نیاز دارند.",
    description:
      "Toast description for missing accounts - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.toast.transactionsSubmitted": {
    message: "تراکنش‌ها ارسال شدند",
    description: "Toast title when transactions are submitted",
  },
  "plaid.transactionReview.toast.transactionsSubmittedDescription_one": {
    message: "{count} تراکنش به دفتر کل شما اضافه شد.",
    description:
      "Toast description for submitted transactions - interpolation: {count}",
  },
  "plaid.transactionReview.toast.transactionsSubmittedDescription_other": {
    message: "{count} تراکنش به دفتر کل شما اضافه شد.",
    description:
      "Toast description for submitted transactions - interpolation: {count}",
  },
  "plaid.transactionReview.toast.submissionFailed": {
    message: "ارسال ناموفق بود",
    description: "Toast title when submission fails",
  },
  "plaid.transactionReview.toast.submissionFailedDescription": {
    message: "ارسال تراکنش‌ها ناموفق بود. لطفاً دوباره تلاش کنید.",
    description: "Toast description for submission failure",
  },
  "plaid.transactionReview.toast.submissionUnconfirmed": {
    message:
      "ممکن است ارسال با این حال انجام شده باشد؛ پیش از ارسال دوباره، دفتر روزنامه را بررسی کنید.",
    description:
      "Follows the reason a Submit failed when no answer came back from the ledger, so that the transactions may have been added. Shown beside Submit, or in a message on another page",
  },
  "plaid.transactionReview.delete": {
    message: "حذف",
    description: "Delete button text",
  },
  "plaid.transactionReview.deleting": {
    message: "در حال حذف...",
    description: "Button text while deleting",
  },
  "plaid.transactionReview.deleteConfirmTitle": {
    message: "تراکنش‌ها حذف شوند؟",
    description: "Confirmation dialog title for bulk-deleting transactions",
  },
  "plaid.transactionReview.deleteConfirmDescription": {
    message:
      "با این کار {count} تراکنش انتخاب‌شده برای همیشه از این فهرست حذف می‌شود. این عملیات قابل بازگشت نیست.",
    description:
      "Confirmation dialog description for bulk-deleting transactions - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.deleteConfirmDescription_one": {
    message:
      "با این کار {count} تراکنش انتخاب‌شده برای همیشه از این فهرست حذف می‌شود. این عملیات قابل بازگشت نیست.",
    description:
      "Confirmation dialog description for bulk-deleting transactions - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.deleteConfirmDescription_other": {
    message:
      "با این کار {count} تراکنش انتخاب‌شده برای همیشه از این فهرست حذف می‌شود. این عملیات قابل بازگشت نیست.",
    description:
      "Confirmation dialog description for bulk-deleting transactions - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.toast.transactionsDeleted": {
    message: "تراکنش‌ها حذف شدند",
    description: "Toast title when transactions are deleted",
  },
  "plaid.transactionReview.toast.transactionsDeletedDescription": {
    message: "{count} تراکنش از این فهرست حذف شد.",
    description:
      "Toast description for deleted transactions - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.toast.transactionsDeletedDescription_one": {
    message: "{count} تراکنش از این فهرست حذف شد.",
    description:
      "Toast description for deleted transactions - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.toast.transactionsDeletedDescription_other": {
    message: "{count} تراکنش از این فهرست حذف شد.",
    description:
      "Toast description for deleted transactions - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.toast.deletionFailed": {
    message: "حذف ناموفق بود",
    description: "Toast title when deletion fails",
  },
  "plaid.transactionReview.toast.deletionFailedDescription": {
    message: "تراکنش‌ها حذف نشدند. دوباره تلاش کنید.",
    description: "Toast description for deletion failure",
  },
  "plaid.transactionReview.toast.deletionUnconfirmed": {
    message:
      "ممکن است حذف با این حال انجام شده باشد. حذف دوباره مشکلی ایجاد نمی‌کند.",
    description:
      "Follows the reason a Delete failed when no answer came back, so that the transactions may be gone from the Bank Sync list. Shown in the Delete confirmation, or in a message on another page",
  },
  "plaid.transactionReview.refusal.alreadySynced": {
    message:
      "{row} از قبل در دفتر کل شما هست، شاید از ارسالی قبلی که به نظر ناموفق بود.",
    description:
      "Shown beside Submit when the ledger refuses a row it already imported - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.alreadyInLedger": {
    message:
      "{row} از قبل در دفتر کل شما هست. به‌جای ارسال دوباره، آن را از این فهرست حذف کنید.",
    description:
      "Shown beside Submit when the ledger already holds an entry imported from this bank row - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.pendingInLedger": {
    message:
      "{row} از قبل به‌صورت تراکنش در انتظار در دفتر کل شما هست. در دفتر روزنامه، تاریخ و مبلغ آن تراکنش را با این ردیف یکی کنید و سپس به‌جای ارسال، ردیف را از این فهرست حذف کنید.",
    description:
      "Shown beside Submit when the ledger already holds the entry imported from this charge while it was pending, perhaps with another date and amount - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.mayBeInLedger": {
    message:
      "شاید بانک شما {row} را دو بار فرستاده باشد: تراکنشی با همان تاریخ و مبلغ در دفتر کل شما یا در همین ارسال هست. اگر همان تراکنش است، آن را از این فهرست حذف کنید. اگر نیست، آن را دستی به دفتر کل خود اضافه کنید و سپس از این فهرست حذف کنید.",
    description:
      "Shown beside Submit when the ledger, or the same submit, has a transaction of this row's date and amount from before the bank account got a new ID, which may be the same one - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.cannotDeleteSynced": {
    message:
      "{row} از قبل در دفتر کل شما هست، پس نمی‌توان آن را از این فهرست حذف کرد.",
    description:
      "Shown in the Delete confirmation when a selected row was already imported into the ledger - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.alreadySyncedRows": {
    message:
      "{rows} از قبل در دفتر کل شما هستند، شاید از ارسالی قبلی که به نظر ناموفق بود.",
    description:
      "Shown beside Submit when the ledger refuses several rows it already imported - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.alreadyInLedgerRows": {
    message:
      "{rows} از قبل در دفتر کل شما هستند. به‌جای ارسال دوباره، آن‌ها را از این فهرست حذف کنید.",
    description:
      "Shown beside Submit when the ledger already holds entries imported from several of these bank rows - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.pendingInLedgerRows": {
    message:
      "{rows} از قبل به‌صورت تراکنش‌های در انتظار در دفتر کل شما هستند. در دفتر روزنامه، تاریخ و مبلغ هر یک از آن تراکنش‌ها را با ردیف خودش یکی کنید و سپس به‌جای ارسال، ردیف‌ها را از این فهرست حذف کنید.",
    description:
      "Shown beside Submit when the ledger already holds the entries imported from several of these charges while they were pending, perhaps with other dates and amounts - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.mayBeInLedgerRows": {
    message:
      "شاید بانک شما این تراکنش‌ها را دو بار فرستاده باشد: {rows}. تراکنش‌هایی با همان تاریخ‌ها و مبلغ‌ها در دفتر کل شما یا در همین ارسال هستند. آن‌هایی را که همان تراکنش‌اند از این فهرست حذف کنید. بقیه را دستی به دفتر کل خود اضافه کنید و سپس از این فهرست حذف کنید.",
    description:
      "Shown beside Submit when the ledger, or the same submit, has transactions of these rows' dates and amounts from before the bank account got a new ID, which may be the same ones - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.cannotDeleteSyncedRows": {
    message:
      "{rows} از قبل در دفتر کل شما هستند، پس نمی‌توان آن‌ها را از این فهرست حذف کرد.",
    description:
      "Shown in the Delete confirmation when several selected rows were already imported into the ledger - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.rowGone": {
    message:
      "{row} دیگر در این فهرست نیست. شاید همگام‌سازی بانکی آن را جایگزین کرده باشد، یا در جای دیگری ارسال یا حذف شده باشد.",
    description:
      "Shown after a refused Submit or Delete when a selected row is no longer staged on the server, once the list was read again without it - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.rowsGone": {
    message:
      "{rows} دیگر در این فهرست نیستند. شاید همگام‌سازی بانکی آن‌ها را جایگزین کرده باشد، یا در جای دیگری ارسال یا حذف شده باشند.",
    description:
      "Shown after a refused Submit or Delete when several selected rows are no longer staged on the server, once the list was read again without them - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.othersKept": {
    message: "فهرست اکنون به‌روز است و بقیهٔ انتخاب‌های شما تغییری نکرده است.",
    description:
      "Follows the reason a Submit or Delete was refused, when the rows it was about have left the list and other rows are still selected",
  },
  "plaid.transactionReview.refusal.moreRows": {
    message: "{count} مورد دیگر",
    description:
      "Last item of the list of rows in a refusal that names only the first ten, as in 'A, B and 3 more' - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.refusal.moreRows_one": {
    message: "{count} مورد دیگر",
    description:
      "Last item of the list of rows in a refusal that names only the first ten, as in 'A, B and 3 more' - interpolation: {count} - singular form",
  },
  "plaid.transactionReview.refusal.moreRows_other": {
    message: "{count} مورد دیگر",
    description:
      "Last item of the list of rows in a refusal that names only the first ten, as in 'A, B and 3 more' - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.refusal.fileNotFound": {
    message: "فایل {file} در این دفتر کل نیست. فایل دیگری انتخاب کنید.",
    description:
      "Shown beside Submit when the chosen target file does not exist in the ledger - interpolation: {file} is the file path",
  },
  "plaid.transactionReview.refusal.optionFile": {
    message:
      "گزینه {option} در دفتر کل این تراکنش‌ها را به {file} می‌فرستد که قابل استفاده نیست. فایلی برای وارد کردن انتخاب کنید یا گزینه را اصلاح کنید.",
    description:
      "Shown beside Submit when no target file is chosen and the ledger's own option for where transactions go names a file outside the ledger or with a name not every system can store - interpolation: {option} is the option's name as written in the ledger (transaction_file), {file} is the file path",
  },
  "plaid.transactionReview.refusal.accountNotMapped": {
    message:
      "{account} حساب دفتر کل ندارد. برای ردیف‌های آن یک حساب مبدأ تعیین کنید یا آن را در «مدیریت حساب‌ها» نگاشت کنید.",
    description:
      "Shown beside Submit when a bank account has no ledger account mapped and a row of it has no source account - interpolation: {account} is the bank account's name",
  },
  "plaid.transactionReview.duplicates.title": {
    message: "{count} تراکنش انتخاب‌شده شاید از پیش در دفتر کل شما باشد",
    description:
      "Title of the question beside Submit about selected bank rows that look like transactions the ledger has already, as after a bank was disconnected and connected again - interpolation: {count} is how many - base key for pluralization",
  },
  "plaid.transactionReview.duplicates.title_one": {
    message: "{count} تراکنش انتخاب‌شده شاید از پیش در دفتر کل شما باشد",
    description:
      "Title of the question beside Submit about selected bank rows that look like transactions the ledger has already, as after a bank was disconnected and connected again - interpolation: {count} is how many - singular form",
  },
  "plaid.transactionReview.duplicates.title_other": {
    message: "{count} تراکنش انتخاب‌شده شاید از پیش در دفتر کل شما باشد",
    description:
      "Title of the question beside Submit about selected bank rows that look like transactions the ledger has already, as after a bank was disconnected and connected again - interpolation: {count} is how many - plural form",
  },
  "plaid.transactionReview.duplicates.description": {
    message:
      "فهرست نشان می‌دهد هر کدام به کدام تراکنش شبیه است. اگر همان تراکنش است، آن را از این فهرست حذف کنید: اگر آن را ارسال کنید، پول دو بار حساب می‌شود. وقتی اتصال بانکی را قطع و دوباره برقرار می‌کنید، تراکنش‌های پیشین خود را بار دیگر می‌فرستد.",
    description:
      "What to do about the selected bank rows that look like transactions in the ledger. The list marks each row with plaid.transactionReview.duplicates.like, and the buttons plaid.transactionReview.duplicates.submitOthers and plaid.transactionReview.duplicates.submitAnyway follow",
  },
  "plaid.transactionReview.duplicates.submitOthers": {
    message: "ارسال فقط بقیه",
    description:
      "Button that submits the selected bank rows except those that look like transactions in the ledger",
  },
  "plaid.transactionReview.duplicates.submitAnyway": {
    message: "ارسال در هر صورت",
    description:
      "Button that submits all selected bank rows, also those that look like transactions in the ledger",
  },
  "plaid.transactionReview.duplicates.like": {
    message: "شبیه {transaction} در دفتر کل شما",
    description:
      "Mark on a bank row that may be in the ledger already - interpolation: {transaction} is the ledger's transaction, its payee then its date in parentheses",
  },
  "plaid.transactionReview.duplicates.notCheckedDescription": {
    message:
      "چیزی ارسال نشد، چون بررسی دفتر کل شما ممکن نبود. کمی بعد دوباره ارسال کنید. اگر در هر صورت ارسال کنید، آنچه از پیش در دفتر کل شما هست دو بار حساب می‌شود.",
    description:
      "What the question beside Submit says when the ledger did not answer whether it has the selected bank rows, in place of plaid.transactionReview.duplicates.description. Submit again is the ordinary Submit button, and submit anyway is the button plaid.transactionReview.duplicates.submitAnyway",
  },
  "plaid.transactionReview.duplicates.notChecked": {
    message: "با دفتر کل شما بررسی نشد",
    description:
      "Mark on a bank row (a transaction) of which the ledger did not say whether it has it, in place of plaid.transactionReview.duplicates.like",
  },
  "plaid.institutionNotFound": {
    message: "موسسه یافت نشد",
    description: "Empty state when a Plaid institution is unavailable",
  },
  "plaid.transactionReview.selectTransaction": {
    message: "تراکنش {transaction} را انتخاب کنید",
    description: "Accessible label for selecting a Plaid transaction",
  },
  "plaid.connection.cancelled": {
    message: "اتصال لغو شد",
    description: "Toast title when Plaid connection is cancelled",
  },
  "plaid.connection.linkClosed": {
    message: "لینک پلید بسته شد.",
    description: "Toast description when Plaid Link closes",
  },
  "plaid.connection.alreadyExists": {
    message: "اتصال از قبل وجود دارد",
    description: "Toast title for a duplicate Plaid connection",
  },
  "plaid.connection.alreadyExistsDescription": {
    message:
      "{institution} از قبل به این دفتر متصل است. برای افزودن یا حذف حساب‌ها، در کارت بانک «مدیریت حساب‌ها» را انتخاب کنید.",
    description:
      "Toast description shown when the user connects a bank that the ledger has already - interpolation: {institution} is the bank's name; plaid.accountMapping.manageAccounts is a button on the bank's card",
  },
  "plaid.connection.alreadyNeedsSignIn": {
    message:
      "{institution} از قبل متصل است، اما باید دوباره وارد شوید. آن را دوباره متصل کنید و همان حساب‌ها را انتخاب کنید؛ حسابی که انتخاب نکنید، همراه با نگاشت و تراکنش‌های در انتظار بررسی‌اش از اینجا حذف می‌شود.",
    description:
      "Toast description shown when the user connects a bank that the ledger has already - interpolation: {institution} is the bank's name. That bank needs a new sign-in, or will within days; plaid.institutionDetail.reconnectBank is the button beside it",
  },
  "plaid.connection.alreadyEnded": {
    message:
      "{institution} از قبل متصل است، اما تراکنش جدیدی نمی‌رسد و ورود مجدد این را تغییر نمی‌دهد. در کارت بانک نوشته شده است که چه کاری می‌توانید انجام دهید.",
    description:
      "Toast description shown when the user connects a bank that the ledger has already - interpolation: {institution} is the bank's name. No sign-in can make that bank sync again; the bank's card says why and what helps",
  },
  "plaid.connection.showBank": {
    message: "نمایش بانک",
    description:
      "Button on the toast about a bank that the ledger has already; leads to the bank's card",
  },
  "plaid.connection.connected": {
    message: "بانک وصل شد",
    description: "Toast title when a bank was connected",
  },
  "plaid.connection.connectedDescription": {
    message: "اتصال {institutionName} برقرار شد.",
    description:
      "Toast description when a bank was connected - interpolation: {institutionName}",
  },
  "plaid.connection.failed": {
    message: "اتصال انجام نشد",
    description: "Toast title when Plaid connection fails",
  },
  "plaid.connection.ledgerDeleted": {
    message: "این دفتر حذف شده است، بنابراین بانک متصل نشد.",
    description:
      "Toast description when the ledger was deleted while a bank was being connected to it",
  },
  "plaid.connection.accountDeleted": {
    message: "حساب شما حذف شده است، بنابراین بانک متصل نشد.",
    description:
      "Toast description when the user's Beancount.io account was deleted while they connected a bank",
  },
  "plaid.connection.connecting": {
    message: "در حال اتصال…",
    description: "Status while connecting a bank",
  },
  "plaid.connection.preparing": {
    message: "آماده سازی…",
    description: "Status while preparing Plaid Link",
  },
  "plaid.connection.waitingForAuthorization": {
    message: "در انتظار مجوز…",
    description: "Status while waiting for Plaid authorization",
  },
  "plaid.connection.finalizing": {
    message: "در حال نهایی شدن…",
    description: "Status while finalizing a Plaid connection",
  },
  "plaid.reauth.reconnected": {
    message: "بانک دوباره وصل شد",
    description: "Toast title after reconnecting a bank",
  },
  "plaid.reauth.reconnectedDescription": {
    message: "حساب بانکی شما با موفقیت دوباره وصل شد.",
    description: "Toast description after reconnecting a bank",
  },
  "plaid.reauth.statusUpdateFailed": {
    message: "به روز رسانی وضعیت ناموفق بود",
    description: "Toast title when a reconnected bank status cannot update",
  },
  "plaid.reauth.statusUpdateFailedDescription": {
    message:
      "اتصال مجدد با موفقیت انجام شد، اما وضعیت به‌روزرسانی نشد. لطفا صفحه را رفرش کنید",
    description:
      "Toast description when status update fails after reconnection",
  },
  "plaid.reauth.cancelled": {
    message: "اتصال مجدد لغو شد",
    description: "Toast title when bank reconnection is cancelled",
  },
  "plaid.reauth.linkClosed": {
    message: "پیوند Plaid بدون اتصال مجدد بسته شد.",
    description: "Toast description when Plaid Link closes during reconnection",
  },
  "plaid.reauth.failed": {
    message: "اتصال مجدد انجام نشد",
    description: "Toast title when bank reconnection fails",
  },
  "plaid.reauth.reconnecting": {
    message: "در حال اتصال مجدد…",
    description: "Status while reconnecting a bank",
  },
  "plaid.reauth.updatingStatus": {
    message: "در حال به روز رسانی وضعیت…",
    description: "Status while updating a reconnected bank",
  },
};

export default faPlaid;
