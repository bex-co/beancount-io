import { en } from "./en";
import type { Translations } from "../common/translation-types";

export const fa: Translations = {
  ...en,
  guestTryExample: "امتحان یک نمونه",
  guestChooseExample: "انتخاب نمونه",
  guestReadOnly: "نمونهٔ فقط خواندنی",
  guestSignInHint: "ورود را باز می‌کند",
  guestReadOnlyEditor: "نمونهٔ فقط‌خواندنی. برای ویرایش دفتر خودتان وارد شوید.",
  guestExit: "خروج از نمونه‌ها",
  guestIntroduction:
    "بدون حساب کاربری، گزارش‌های واقعی را بررسی کنید. این دفترها فقط خواندنی هستند.",
  guestExample0: "امور مالی روزمره",
  guestExample1: "امور مالی شرکت",
  guestExample2: "سبد رمزارز",
  guestExampleDescription0: "درآمد، هزینه، پس‌انداز و سرمایه‌گذاری.",
  guestExampleDescription1: "صورت‌های مالی عمومی NVIDIA.",
  guestExampleDescription2: "دارایی‌های دیجیتال، قیمت‌ها و ارزش بازار.",
  guestConnectionError:
    "این نمونه بارگیری نشد. اتصال را بررسی کنید و دوباره تلاش کنید.",
  guestUnavailable:
    "این نمونه دیگر عمومی یا در دسترس نیست. نمونهٔ دیگری انتخاب کنید.",
  guestNoExamples:
    "هیچ نمونهٔ عمومی در این سرور در دسترس نیست. دوباره تلاش کنید یا از صفحهٔ خوشامدگویی سرور دیگری انتخاب کنید.",
  discoveryTitle: "مرور دفترها",
  discoveryTab_yours: "دفترهای شما",
  discoveryTab_starred: "ستاره‌دار",
  discoveryTab_explore: "کاوش",
  discoverySearch: "جستجوی دفترها",
  discoveryClear: "پاک کردن جستجو",
  clearSearch: "پاک کردن جستجو",
  discoveryOpen: "باز کردن {{name}}",
  discoveryStar: "ستاره‌دار کردن {{name}}",
  discoveryUnstar: "حذف ستارهٔ {{name}}",
  discoveryPrivate: "خصوصی",
  discoveryPublic: "عمومی",
  discoveryCurrent: "فعلی",
  discoveryLoading: "در حال بارگیری دفترها…",
  discoveryLoadMore: "بارگیری بیشتر",
  discoveryRetry: "تلاش دوباره",
  discoveryNoMatches: "هیچ دفتری با جستجوی شما مطابقت ندارد.",
  discoveryEmpty_yours:
    "دفترهای شما اینجا نمایش داده می‌شوند. برای شروع دفترهای عمومی را کاوش کنید.",
  discoveryEmpty_starred:
    "یک دفتر را ستاره‌دار کنید تا دفعهٔ بعد آن را اینجا پیدا کنید.",
  discoveryEmpty_explore: "هیچ دفتر عمومی پیدا نشد.",
  discoveryLoadError: "بارگیری دفترها ممکن نشد. دوباره تلاش کنید.",
  discoveryActionError:
    "عملیات انجام نشد. اتصال و دسترسی به دفتر را بررسی کنید و دوباره تلاش کنید.",
  ledgerReadOnly:
    "این دفتر فقط خواندنی است. برای تغییرات دفتری را انتخاب کنید که اجازهٔ ویرایش آن را دارید.",
  formLedgerNotSelected: "این فرم برای دفتری است که انتخاب نشده است.",
  ledgerGoneTitle: "این دفتر دیگر در دسترس نیست",
  ledgerGoneMessage:
    "حذف، تغییر نام یا لغو اشتراک شده است. برای ادامه دفتر دیگری را انتخاب کنید.",
  ledgerEditorNotUtf8:
    "این فایل متن UTF-8 نیست. ویرایش آن در اینجا برخی نویسه‌هایش را تغییر می‌دهد، پس فقط خواندنی باز می‌شود. آن را در رایانه ویرایش کنید.",
  ledgerEditorTooLarge:
    "این فایل برای باز شدن روی تلفن بیش از حد بزرگ است، پس فقط‌خواندنی است. آن را روی رایانه ویرایش کنید.",
  ledgerEditorTooLargeToEdit:
    "این فایل بیش از ۱ مگابایت (MiB) است و از روی تلفن ذخیره نمی‌شود، پس فقط‌خواندنی است. آن را در وب یا با CLI ویرایش کنید.",

  // bottom tab bar
  home: "خانه",
  ledger: "دفتر کل",
  files: "فایل‌ها",
  journal: "روزنامه",
  settings: "تنظیمات",
  merchants: "پذیرندگان",
  openInBrowser: "باز کردن در مرورگر",
  shareLink: "اشتراک‌گذاری پیوند",
  copyLink: "کپی پیوند",
  drawerCurrentLedger: "دفتر فعلی",
  drawerNew: "جدید",
  drawerLedgerActions: "عملیات برای {{name}}",
  drawerPrivateLinkHint:
    "گیرندگان برای باز کردن این پیوند به مجوز دسترسی نیاز دارند.",
  drawerPublicLinkHint: "هر کسی با این پیوند می‌تواند این دفتر را مشاهده کند.",
  merchantsSearchPlaceholder: {
    one: "جستجوی {{count}} پذیرنده…",
    other: "جستجوی {{count}} پذیرنده…",
  },
  merchantsTransactionCount: {
    one: "{{count}} تراکنش",
    other: "{{count}} تراکنش",
  },
  merchantsEmptyTitle: "هنوز پذیرنده‌ای نیست",
  merchantsEmptyMessage:
    "طرف‌حساب‌های تراکنش‌هایتان اینجا به‌صورت فهرست قابل جستجو ظاهر می‌شوند.",
  merchantsNoSearchResults: "هیچ پذیرنده‌ای با جستجوی شما مطابقت ندارد.",
  merchantsLoadError: "بارگذاری پذیرندگان ناموفق بود",
  merchantsSortByCount: "مرتب‌سازی بر اساس تعداد تراکنش",
  merchantsSortAlphabetical: "مرتب‌سازی الفبایی",
  merchantsRecurringSection: "دوره‌ای",
  merchantsAllSection: "همهٔ پذیرندگان",
  merchantsRecurringBadge: "دوره‌ای",
  merchantsCadenceWeekly: "هفتگی",
  merchantsCadenceBiweekly: "هر ۲ هفته",
  merchantsCadenceSemimonthly: "دو بار در ماه",
  merchantsCadenceMonthly: "ماهانه",
  merchantsCadenceBimonthly: "هر ۲ ماه",
  merchantsCadenceQuarterly: "فصلی",
  merchantsCadenceSemiannual: "هر ۶ ماه",
  merchantsCadenceYearly: "سالانه",
  merchantsCadenceIrregular: "نامنظم",
  merchantsCadenceUnknown: "سابقه کافی نیست",
  merchantsCadenceInactive: "پرداخت اخیری وجود ندارد",
  merchantsNextExpected: "بعدی {{date}}",
  merchantsDueOn: "سررسید {{date}}",
  merchantsOverdue: "سررسید گذشته",
  merchantsLastPaid: "آخرین پرداخت {{date}}",
  merchantsScheduled: "زمان‌بندی‌شده برای {{date}}",
  merchantsTypicalApprox: "حدود {{amount}}",
  merchantsRecurringToggle: "دوره‌ای",
  merchantsRecurringToggleHelper:
    "اینکه این فروشنده دوره‌ای در نظر گرفته شود یا نه. انتخاب دستی بر تشخیص خودکار اولویت دارد و فقط روی این دستگاه می‌ماند.",
  merchantDetailDateRange: "{{first}} – {{last}}",
  merchantDetailLoadError: "بارگذاری فروشنده ناموفق بود",
  merchantDetailEmptyTitle: "بدون تراکنش",
  merchantDetailEmptyMessage: "هیچ تراکنشی دقیقاً با این فروشنده مطابقت ندارد.",
  merchantDetailLoadingMore: "در حال بارگذاری بیشتر…",
  // mine
  reviewApp: "دوستش دارید؟ نظر بدهید :)",
  helpCenter: "مرکز کمک",
  currentLanguage: "زبان",
  currentVersion: "نسخه",
  theme: "تم",
  themeLight: "روشن",
  themeDark: "تیره",
  themeSystem: "سیستم",
  // layout direction — only a switch that crosses it costs a restart
  restartForLayoutTitle: "برای تغییر چیدمان، برنامه را دوباره اجرا کنید",
  restartForLayoutMessage:
    "\u200F{{language}} در جهت دیگری خوانده می‌شود، بنابراین Beancount باید دوباره اجرا شود تا چیدمان درست شود. اگر رد کنید، زبان همین حالا عوض می‌شود و چیدمان دفعهٔ بعد که برنامه را باز کنید اعمال می‌شود.",
  restartNow: "اکنون دوباره اجرا کن",
  // logout alert
  logoutAlertMsg: "آیا مطمئن هستید که می‌خواهید خروج کنید؟",
  logoutAlertCancel: "لغو",
  logoutAlertConfirm: "خروج",
  logout: "خروج",
  // Offline / stale cache
  staleDataNotice:
    "اعداد ذخیره‌شده نمایش داده می‌شوند — ممکن است به‌روز نباشند",
  // delete account alert
  deleteAccountAlertMsg:
    "آیا مطمئن هستید که می‌خواهید حساب خود را حذف کنید؟ این عمل قابل بازگشت نیست و تمام داده‌های شما را برای همیشه حذف خواهد کرد.",
  deleteAccountAlertCancel: "لغو",
  deleteAccountAlertConfirm: "حذف حساب",
  deleteAccount: "حذف حساب",
  deleteAccountDescription: "حذف دائمی حساب و داده‌ها",
  ledgers: "دفترهای کل",
  deleteAccountConfirmTitle: "تأیید حذف حساب",
  deleteAccountConfirmMessage:
    'برای تأیید، لطفاً "sudo delete my account" را در زیر بنویسید:',
  deleteAccountConfirmPhrase: "sudo delete my account",
  deleteAccountConfirmMismatch:
    "عبارت را دقیقاً همان‌طور که نشان داده شده بنویسید.",
  deleteAccountConfirmPlaceholder: "عبارت را اینجا بنویسید",
  deleteAccountSuccess: "حساب حذف شد",
  deleteAccountFailed: "حذف حساب انجام نشد. دوباره تلاش کنید.",
  deleteAccountInProgress: "در حال حذف حساب…",
  deleteAccountAppStoreTitle: "هزینهٔ اشتراک App Store شما همچنان کسر می‌شود",
  deleteAccountAppStoreMessage:
    "حذف حساب، این اشتراک را لغو نمی‌کند. Apple تا زمانی که اشتراک را در تنظیمات اشتراک‌های Apple Account خود لغو نکنید، همچنان از شما هزینه دریافت می‌کند.",
  deleteAccountAppStoreContinue: "ادامه",
  // settings sections
  appSettings: "تنظیمات برنامه",
  accountSettings: "حساب",
  plan: "طرح",
  planFree: "طرح رایگان",
  planPremium: "پریمیوم",
  planGrowth: "رشد",
  planOrganization: "سازمان",
  planEnterprise: "سازمانی",
  planMonthly: "ماهانه",
  planYearly: "سالانه",
  planRenewsOn: "تمدید در {{date}}",
  planEndsOn: "پایان در {{date}}",
  planChangesOn: "در {{date}} تغییر می‌کند",
  planChangesToOn: "در {{date}} به {{plan}} تغییر می‌کند",
  planPaymentFailed: "پرداخت تمدید ناموفق بود",
  planStartsOn: "شروع در {{date}}",
  planDeferredStartAppStore:
    "طرح App Store شما در {{date}} پایان می‌یابد. این طرح از همان زمان شروع می‌شود.",
  planDeferredStartGooglePlay:
    "طرح Google Play شما در {{date}} پایان می‌یابد. این طرح از همان زمان شروع می‌شود.",
  planBilledByStripe: "پرداخت از طریق Stripe",
  planBilledByAppStore: "پرداخت از طریق App Store",
  planBilledByGooglePlay: "پرداخت از طریق Google Play",
  planManagedOnIos: "مدیریت در iPhone یا iPad",
  planManagedOnAndroid: "مدیریت در دستگاه Android",
  planSheetHeading: "انتخاب طرح",
  planRowLedgers: "دفترکل‌ها",
  planRowCollaborators: "همکاران در هر دفترکل",
  planRowEntries: "ورودی‌ها در هر دفترکل",
  planRowLedgerSize: "حجم هر دفترکل",
  planRowAiTokens: "توکن‌های دستیار هوش مصنوعی در ماه",
  planUnlimited: "نامحدود",
  planPricePerMonth: "ماهانه {{price}}",
  planPricePerYear: "سالانه {{price}}",
  planRenewalAppStore:
    "طرح‌ها تا زمانی که لغوشان نکنید، هر ماه یا هر سال با قیمت نمایش‌داده‌شده به‌طور خودکار تمدید می‌شوند. هزینه هنگام تأیید خرید از Apple Account شما کسر می‌شود و دوباره در ۲۴ ساعت پیش از پایان هر دوره. برای جلوگیری از تمدید بعدی، دست‌کم ۲۴ ساعت پیش از پایان دوره در تنظیمات اشتراک‌های Apple Account خود لغو کنید.",
  planRenewalGooglePlay:
    "طرح‌ها تا زمانی که لغوشان نکنید، هر ماه یا هر سال با قیمت نمایش‌داده‌شده به‌طور خودکار تمدید می‌شوند. هزینه هنگام تأیید خرید از حساب Google Play شما کسر می‌شود و دوباره در آغاز هر دوره. هر زمان می‌توانید در اشتراک‌های Google Play لغو کنید. طرح تا پایان دوره‌ای که پرداخت کرده‌اید باقی می‌ماند.",
  planTermsOfUse: "شرایط استفاده",
  planPrivacyPolicy: "سیاست حریم خصوصی",
  planManageSubscription: "مدیریت اشتراک",
  planRequestRefund: "درخواست بازپرداخت",
  planStoreActionFailed: "باز کردن فروشگاه ممکن نشد. دوباره تلاش کنید.",
  planSubscribe: "اشتراک",
  planChangeToThis: "تغییر به این طرح",
  planSeePlans: "مشاهدهٔ طرح‌ها",
  planOverlapAppStore:
    "طرح فعلی شما تا {{date}} ادامه دارد و App Store امروز هزینه را دریافت می‌کند.",
  planOverlapGooglePlay:
    "طرح فعلی شما تا {{date}} ادامه دارد و Google Play امروز هزینه را دریافت می‌کند.",
  planPurchaseDone: "طرح شما فعال است.",
  planChangeScheduled:
    "تغییر طرح ذخیره شد. وقتی فروشگاه آن را اعمال کند، اجرا می‌شود.",
  planChangeAtRenewal: "تغییر طرح ذخیره شد. از تمدید بعدی اجرا می‌شود.",
  planPurchaseWaiting:
    "این خرید در انتظار تأیید یا پرداخت است. طرح شما پس از تکمیل آن توسط فروشگاه شروع می‌شود.",
  planPurchaseOwnedElsewhere:
    "این خرید متعلق به حساب دیگری در Beancount است: {{email}}. برای استفاده از آن با همان حساب وارد شوید، یا به support@beancount.io بنویسید.",
  planPurchaseOwnedElsewhereUnnamed:
    "این خرید متعلق به حساب دیگری در Beancount است. برای استفاده از آن با همان حساب وارد شوید، یا به support@beancount.io بنویسید.",
  planPurchaseInvalid:
    "خرید در فروشگاه تأیید نشد. اگر هزینه‌ای از شما کسر شده است، به support@beancount.io بنویسید.",
  planPurchaseNotConfirmed:
    "خرید شما هنوز تأیید نشده است. برنامه دفعهٔ بعد که باز شود دوباره تلاش می‌کند.",
  planPurchaseFailed: "خرید انجام نشد. دوباره تلاش کنید.",
  planRestorePurchases: "بازیابی خریدها",
  planRestoreNothing: "اشتراکی برای بازیابی وجود ندارد.",
  planRestoreFailed: "خریدهای شما بازیابی نشد. لطفاً دوباره تلاش کنید.",
  planBillingGraceAppStore:
    "تمدید طرح شما در App Store انجام نشد. تا وقتی پرداخت دوباره امتحان می‌شود، طرح فعال می‌ماند. برای حفظ آن، روش پرداخت خود را به‌روز کنید.",
  planBillingGraceGooglePlay:
    "تمدید طرح شما در Google Play انجام نشد. تا وقتی پرداخت دوباره امتحان می‌شود، طرح فعال می‌ماند. برای حفظ آن، روش پرداخت خود را به‌روز کنید.",
  planBillingHoldAppStore:
    "پرداخت شما در App Store انجام نشد، برای همین طرح شما متوقف شده است. برای بازگرداندن آن، روش پرداخت خود را به‌روز کنید.",
  planBillingHoldGooglePlay:
    "پرداخت شما در Google Play انجام نشد، برای همین طرح شما در حالت تعلیق است. برای بازگرداندن آن، روش پرداخت خود را به‌روز کنید.",
  planPaysTwiceAppStore:
    "شما دو بار پرداخت می‌کنید: از طریق Stripe و App Store. طرح App Store را می‌توانید همین‌جا لغو کنید.",
  planPaysTwiceAppStoreOnAndroid:
    "شما دو بار پرداخت می‌کنید: از طریق Stripe و App Store. طرح App Store در iPhone یا iPad مدیریت می‌شود.",
  planPaysTwiceGooglePlay:
    "شما دو بار پرداخت می‌کنید: از طریق Stripe و Google Play. طرح Google Play را می‌توانید همین‌جا لغو کنید.",
  planPaysTwiceGooglePlayOnIos:
    "شما دو بار پرداخت می‌کنید: از طریق Stripe و Google Play. طرح Google Play در دستگاه Android مدیریت می‌شود.",
  planPaysTwiceStoresOnIos:
    "شما دو بار پرداخت می‌کنید: از طریق App Store و Google Play. طرح App Store را می‌توانید همین‌جا لغو کنید. طرح Google Play در دستگاه Android مدیریت می‌شود.",
  planPaysTwiceStoresOnAndroid:
    "شما دو بار پرداخت می‌کنید: از طریق App Store و Google Play. طرح Google Play را می‌توانید همین‌جا لغو کنید. طرح App Store در iPhone یا iPad مدیریت می‌شود.",
  planChangeOtherGoogleAccount:
    "این طرح با حساب Google دیگری خریده شده است. آن را از همان حساب در Google Play تغییر دهید.",
  supportSettings: "پشتیبانی",
  signIn: "ورود",
  sessionEndedNotice: "نشست شما پایان یافت. برای ادامه دوباره وارد شوید.",
  signUp: "ثبت نام",
  serverSettings: "سرور",
  serverSettingsDescription:
    "به یک سرور سازگار با Beancount.io وصل شوید. فقط از سروری که به آن اعتماد دارید استفاده کنید؛ اطلاعات ورود شما را دریافت می‌کند.",
  serverUrl: "نشانی سرور",
  serverUrlHelper:
    "نشانی پایه را وارد کنید، مانند https://ledger.example.com/. خارج از توسعهٔ محلی، HTTPS الزامی است.",
  serverUrlEmpty: "یک نشانی سرور وارد کنید.",
  serverUrlInvalid: "یک نشانی کامل HTTP یا HTTPS وارد کنید.",
  serverUrlCredentials: "نشانی سرور نمی‌تواند شامل نام کاربری یا گذرواژه باشد.",
  serverUrlQuery: "نشانی سرور نمی‌تواند شامل پرس‌وجو یا قطعه باشد.",
  serverUrlInsecure:
    "از HTTPS استفاده کنید. HTTP فقط برای localhost در نسخه‌های توسعه در دسترس است.",
  testConnection: "آزمون اتصال",
  serverConnectionSuccess: "به یک سرور سازگار با Beancount.io متصل شد.",
  serverConnectionTimeout: "سرور به‌موقع پاسخ نداد.",
  serverConnectionUnreachable: "دسترسی به این سرور ممکن نبود.",
  serverConnectionIncompatible:
    "این سرور API لازم Beancount.io را ارائه نمی‌کند.",
  serverConnectionOlder:
    "این سرور از برنامه قدیمی‌تر است. می‌توانید وصل شوید، اما ممکن است برخی قابلیت‌ها کار نکنند.",
  serverConnectionNotConfigured: "این سرور هنوز برای ورود راه‌اندازی نشده است.",
  serverConnectionMismatch:
    "این نشانی با نشانی‌ای که سرور اعلام می‌کند یکسان نیست. تنظیمات سرور را باز کنید و اتصال را آزمایش کنید.",
  serverConnectionCanonical: "این سرور خود را با نشانی {{url}} معرفی می‌کند.",
  serverUseCanonical: "استفاده از آن نشانی",
  serverConnectionAdvisory:
    "می‌توانید همچنان این نشانی را ذخیره کنید و وقتی سرور در دسترس است وارد شوید.",
  restoreDefaultServer: "بازگرداندن پیش‌فرض Beancount.io",
  backToSignIn: "بازگشت به ورود",
  signInFailed: "ورود کامل نشد. لطفاً دوباره تلاش کنید.",
  signUpFailed: "ثبت‌نام کامل نشد. لطفاً دوباره تلاش کنید.",
  addTransaction: "افزودن تراکنش",
  assets: "دارایی‌ها",
  expenses: "هزینه‌ها",
  income: "درآمد",
  quickAdd: "افزودن سریع",
  enterNewTransaction: "ثبت تراکنش جدید",
  multiPostingsTitle: "تراکنش جدید",
  addPosting: "افزودن ثبت",
  remainderLabel: "باقی‌مانده",
  autoLabel: "خودکار",
  postingAccount: "انتخاب حساب",
  multiPostingsInvalidBalance: "جمع ثبت‌ها باید صفر شود",
  multiPostingsMissingAccount: "هر ثبت به یک حساب نیاز دارد",
  multiPostingsZeroAmount: "هر ثبت به مبلغی غیر از صفر نیاز دارد",
  multiPostingsAmountFormat:
    "از ارقام و یک نقطهٔ اعشار استفاده کنید، مانند 1234.56",
  amountAmbiguous: "منظورتان از «{{text}}» کدام مبلغ است؟",
  amountRecordedAs: "به‌صورت {{value}} ثبت می‌شود",
  accountPicker: "انتخاب حساب",
  accountPickerSearchPlaceholder: "جستجوی حساب‌ها",
  accountPickerRecent: "اخیر",
  accountPickerAllTab: "همه",
  accountPickerNoResults: "حسابی مطابقت ندارد",
  accountPickerCreate: "ایجاد «%{name}»",
  accountPickerClosedOn: "\u200F{{name}} در {{date}} بسته شد",
  accountPickerOpensOn:
    "\u200F{{name}} در {{date}} باز می‌شود. برای استفاده از آن تاریخ را تغییر دهید.",
  accountPickerOpenLater:
    "حساب‌های شما در {{date}} باز می‌شوند. برای استفاده از آن‌ها تاریخ را تغییر دهید.",
  accountPickerNoAccounts: "این دفتر هنوز هیچ حسابی ندارد.",
  accountPickerNoBudgetAccounts:
    "این دفتر هنوز هیچ حساب درآمد یا هزینه‌ای ندارد.",
  accountPickerNoBudgetAccountOpen:
    "در {{date}} هیچ حساب درآمد یا هزینه‌ای باز نیست.",
  accountPickerBudgetOpensLater:
    "حساب درآمد یا هزینهٔ بعدی شما در {{date}} باز می‌شود. برای استفاده از آن تاریخ را تغییر دهید.",
  cancel: "لغو",
  confirm: "تأیید",
  saving: "در حال ذخیره…",
  deleting: "در حال حذف…",
  saveSuccess: "تراکنش ذخیره شد!",
  saveFailed: "ذخیره ناموفق",
  profilePartialSave:
    "نام کاربری ذخیره شد، اما نام شما ذخیره نشد. دوباره تلاش کنید.",
  accounts: "حساب‌ها",
  // Column header for the Accounts tab's account column. The balance column
  // reuses `balance`; each root row states its own valuation basis.
  account: "حساب",
  atCost: "\u200F{{amount}} به بهای تمام‌شده",
  postingCost: "بهای تمام‌شده {{amount}}",
  postingPrice: "قیمت {{amount}}",
  notInTotal: "در جمع لحاظ نشده: {{amounts}}",
  spendingLastMonthNotInTotal: "ماه گذشته، در جمع لحاظ نشده: {{amounts}}",
  atMarket: "\u200F{{amount}} به ارزش بازار",
  atMarketValue: "به ارزش بازار",
  pricesNotUpdatedSince: {
    one: "{{count}} قیمت از {{date}} به‌روز نشده",
    other: "{{count}} قیمت از {{date}} به‌روز نشده",
  },
  atCostNoPriceCount: {
    one: "{{count}} به بهای تمام‌شده (بدون قیمت)",
    other: "{{count}} به بهای تمام‌شده (بدون قیمت)",
  },
  notInTotalCount: {
    one: "{{count}} خارج از جمع",
    other: "{{count}} خارج از جمع",
  },
  valuationDetailsTitle: "دارایی‌ها و قیمت‌ها",
  valuationDetailsHint: "دارایی‌های پشت این مجموع را نشان می‌دهد",
  valuationNoPrice: "بدون قیمت",
  valuationNotUpdated: "به‌روز نشده",
  valuationAtCostTag: "به بهای تمام‌شده",
  valuationNotInTotalTag: "خارج از جمع",
  valuationPriceDate: "قیمت {{date}}",
  valuationLivePrice: "قیمت زنده",
  updatePricesOnWeb: "به‌روزرسانی قیمت‌ها در وب",
  costBasisLine: "بهای تمام‌شده {{cost}}، سود/زیان تحقق‌نیافته {{gain}}",
  liabilities: "بدهی‌ها",
  equity: "حقوق صاحبان سهام",
  noDataCharts: "برای نمایش نمودارها سریع اضافه کنید",
  notEnoughChartData: "هنوز داده کافی برای نمودار نیست",
  chartSummary:
    "مانده ابتدای دوره {{startValue}}. از {{start}} تا {{end}}، مانده پایانی {{endValue}}. کمترین {{low}}، بیشترین {{high}}.",
  chartPointValue: "{{period}}، {{value}}، {{change}} از ابتدا",
  chartAdjustHint: "برای حرکت میان ماه‌ها به بالا یا پایین بکشید",
  chartAdjustHintAndroid: "برای حرکت میان ماه‌ها منوی عملیات را باز کنید",
  done: "تمام",
  payee: "دریافت‌کننده",
  narration: "شرح",
  suggestions: "پیشنهادها",
  from: "از",
  to: "به",
  date: "تاریخ",
  save: "ذخیره",
  pleaseInput: "لطفاً وارد کنید…",
  inviteFriends: "دعوت دوستان",
  inviteSummary:
    "این ابزار حرفه‌ای مدیریت مالی را به اشتراک بگذارید و به دیگران کمک کنید تا آینده مالی خود را بسازند.",
  referral: "معرفی",
  copy: "کپی",
  copied: "کپی شد",
  share: "اشتراک‌گذاری",
  rewardSummary: "دعوت دوستان",
  rewardDetail:
    "این ابزار حرفه‌ای مدیریت مالی را به اشتراک بگذارید و به دیگران کمک کنید تا آینده مالی خود را بسازند.",
  recommend:
    "می‌خواهم این ابزار حرفه‌ای مدیریت مالی را که به من در سازماندهی مؤثر امور مالی‌ام کمک کرده است، به اشتراک بگذارم.",
  shareError: "اشتراک‌گذاری ناموفق",
  loading: "در حال بارگذاری…",
  "01": "ژان",
  "02": "فور",
  "03": "مار",
  "04": "آور",
  "05": "مه",
  "06": "ژون",
  "07": "ژوی",
  "08": "اوت",
  "09": "سپت",
  "10": "اکت",
  "11": "نوا",
  "12": "دسا",
  // transactions screen
  transactionsWelcomeTitle: "به تراکنش‌هایتان خوش آمدید! 🧾",
  transactionsWelcomeMessage: "هنوز هیچ تراکنشی ثبت نکرده‌اید.",
  transactionsWelcomeInstructions: "برای شروع:",
  transactionsWelcomeInstruction2:
    "فایل‌های beancount را از رابط وب بارگذاری کنید",
  transactionsWelcomeInstruction3: "داده‌های حسابداری موجود را وارد کنید",
  transactionsWelcomeInstructionFinal:
    "به‌محض افزودن تراکنش‌ها، اینجا نمایش داده می‌شوند.",
  transactionsNoSearchResults:
    "هیچ تراکنشی با جست‌وجو یا فیلترهای شما مطابقت ندارد.",
  transactionsLoadError: "بارگذاری تراکنش‌ها ناموفق بود",
  transactionsAccountFilterRefused: "فیلتر حساب را نمی‌توان به کار برد.",
  clearAccountFilter: "پاک کردن فیلتر حساب",
  // transactions filter modal
  filters: "فیلترها",
  filtersActive: "فعال: {{count}}",
  clearAccount: "پاک کردن حساب",
  filterStatus: "وضعیت",
  filterDateRange: "بازهٔ زمانی",
  filterDateRangeInvalid: "تاریخ پایان باید برابر یا پس از تاریخ شروع باشد.",
  filterAccount: "حساب",
  allAccounts: "همهٔ حساب‌ها",
  rangeCustom: "دلخواه",
  startDate: "از",
  endDate: "تا",
  apply: "اعمال",
  reset: "بازنشانی",
  // shared labels & the open-account flow
  transactions: "تراکنش‌ها",
  search: "جست‌وجو",
  unknown: "نامشخص",
  openAccount: "افتتاح حساب",
  accountType: "نوع حساب",
  currency: "واحد پول",
  openDate: "تاریخ افتتاح",
  chooseAccountType: "نوع حساب را انتخاب کنید",
  chooseCurrency: "واحد پول را انتخاب کنید",
  openAccountNamePlaceholder: "Bank:Checking",
  openAccountNoCurrency: "بدون واحد پول",
  openAccountOtherCurrency: "دیگر…",
  openAccountOtherCurrencyTitle: "ارز دیگر",
  openAccountOtherCurrencyMessage:
    "کد ارز یا دارایی را وارد کنید، مثلاً EUR یا VTI.",
  openAccountCurrencyInvalid:
    "از حروف بزرگ انگلیسی، ارقام و ' . _ - استفاده کنید و با یک حرف شروع کنید، مانند EUR یا VTI.",
  openAccountSaving: "در حال افتتاح…",
  openAccountFailed: "افتتاح حساب ناموفق بود. دوباره تلاش کنید.",
  ledgerWouldBreak: "این کار یک خطا به دفتر شما اضافه می‌کند: {{detail}}",
  ledgerRefusalLine: "خط {{line}}",
  ledgerRefusalNearEntry: "نزدیک این ورودی",
  ledgerRefusalUnbalanced: "ثبت‌ها تراز نیستند، {{residual}} باقی مانده است",
  ledgerRefusalQuoteHint:
    'برای گذاشتن گیومه درون متن، آن را به شکل \\" بنویسید.',
  ledgerWriteOffline: "آفلاین هستید. چیزی ذخیره نشد.",
  ledgerWriteUnconfirmed:
    "سرور ذخیره‌سازی را تأیید نکرد. پیش از تلاش دوباره بررسی کنید.",
  ledgerWriteEarlierSave:
    "ذخیره نشد. این ورودی ممکن است از ذخیرهٔ پیشین در دفتر شما باشد.",
  earlierSaveHint:
    "اگر ورودی پیشین را پیدا کردید، آن را همان‌جا اصلاح کنید. اگر نه، یک دقیقهٔ دیگر دوباره ذخیره کنید یا این را به‌عنوان ورودی دیگری ذخیره کنید.",
  earlierSaveCheck: "بررسی دفتر",
  earlierSaveAnother: "ذخیره به‌عنوان ورودی دیگر",
  saveAnywayHint:
    "اگر ورودی به همین شکل درست است، می‌توانید در هر صورت آن را ذخیره کنید.",
  saveAnyway: "ذخیره در هر صورت",
  ledgerDeleteOffline: "آفلاین هستید. چیزی حذف نشد.",
  ledgerDeleteUnconfirmed:
    "سرور حذف را تأیید نکرد. پیش از تلاش دوباره بررسی کنید.",
  ledgerWriteRateLimited:
    "تغییرات زیادی هم‌زمان انجام شد. کمی صبر کنید و دوباره امتحان کنید.",
  savedListUpdating: "تغییر ذخیره شد. فهرست هنوز در حال به‌روزرسانی است.",
  ledgerInvalidAccount: "\u200F{{value}} نام حساب معتبری نیست.",
  ledgerInvalidCurrency: "\u200F{{value}} واحد پول معتبری نیست.",
  ledgerInvalidTag:
    "\u200F\u2066#{{value}}\u2069 را نمی‌توان به‌عنوان برچسب به کار برد. فقط از حروف A–Z، ارقام و - _ . / استفاده کنید.",
  ledgerInvalidLink:
    "\u200F\u2066^{{value}}\u2069 را نمی‌توان به‌عنوان پیوند به کار برد. فقط از حروف A–Z، ارقام و - _ . / استفاده کنید.",
  ledgerInvalidFlag: "\u200F{{value}} را نمی‌توان به‌عنوان پرچم به کار برد.",
  ledgerEntryOneAtATime: "هر بار فقط یک ورودی را ویرایش کنید.",
  ledgerEntryIndent: "ردیف‌های تراکنش را زیر خط تاریخ تورفتگی بدهید.",
  ledgerEntryDashedDate:
    "تاریخ را به صورت {{date}} بنویسید. همان تاریخ است، به شکلی که برنامه ذخیره می‌کند.",
  ledgerEntryDateIndented:
    "تاریخ باید در ابتدای خط باشد: فاصلهٔ پیش از آن را حذف کنید.",
  ledgerEntryNotAnEntry:
    "گزینه‌ها، افزونه‌ها و شامل‌شدن‌ها ورودی نیستند. آن‌ها را در ویرایشگر فایل دفتر تغییر دهید.",
  ledgerEntryControlCharacter:
    "این ویرایش یک نویسه کنترلی نامرئی ({{code}}) اضافه می‌کند. آن را حذف کنید و دوباره ذخیره کنید.",
  openAccountInvalidRoot: "یک نوع حساب معتبر انتخاب کنید.",
  openAccountNameRequired: "دست‌کم یک بخش از نام حساب را وارد کنید.",
  openAccountEmptyComponent: "بخش‌های نام حساب نمی‌توانند خالی باشند.",
  openAccountNamePreview: "با نام {{account}} ایجاد می‌شود",
  openAccountAlreadyOpen: "\u200F{{account}} از قبل در این دفتر باز شده است.",
  openAccountClosesLater:
    "\u200F{{account}} از قبل در این دفتر باز شده است و در {{date}} بسته می‌شود.",
  openAccountOpensLater:
    "\u200F{{account}} از قبل در این دفتر است و در {{date}} باز می‌شود.",
  openAccountClosed:
    "\u200F{{account}} در {{date}} بسته شد و دوباره باز نمی‌شود.",
  openAccountFirstComponentStart:
    "بخشِ درست بعد از {{root}} باید با حرف بزرگ یا رقم 0 تا 9 شروع شود — «{{component}}» این‌طور نیست. بخش‌های پایین‌تر می‌توانند با حرفی مانند 食 شروع شوند، برای نمونه Expenses:Food:食物.",
  openAccountUppercaseComponent:
    "هر بخش نام حساب باید با حرف بزرگ یا رقم آغاز شود.",
  openAccountInvalidCharacters:
    "در نام حساب‌ها فقط از حروف، ارقام و خط تیره استفاده کنید.",
  transaction: "تراکنش",
  transactionActions: "اقدامات تراکنش",
  loadingMore: "در حال بارگذاری بیشتر…",
  noMoreEntries: "رکورد دیگری نیست",
  loadMoreFailed: "بارگذاری ورودی‌های بیشتر ممکن نشد.",
  a11yTapToExpand: "برای باز کردن دو بار ضربه بزنید",
  a11yTapToCollapse: "برای بستن دو بار ضربه بزنید",
  noEntries: "بدون رکورد",
  accountDetailUnavailable: "این حساب در دفتر کل انتخاب‌شده موجود نیست.",
  accountDetailUnknown: "در این دفتر حسابی با نام {{account}} وجود ندارد.",
  transactionDetailUnavailable: "این تراکنش در دفتر کل انتخاب‌شده موجود نیست.",
  transactionDetailRemoved:
    "این تراکنش تغییر کرده یا حذف شده است. برای دیدن فهرست فعلی برگردید.",
  entryDetailRemoved:
    "این مورد تغییر کرده یا حذف شده است. برای دیدن فهرست فعلی برگردید.",
  transactionErrorOpenFile: "باز کردن در ویرایشگر فایل",
  pluginCopyNotice:
    "یک افزونه این ورودی را از ورودی دیگری ساخته است، پس اینجا نمی‌توان آن را ویرایش یا حذف کرد.",
  pluginCopyOpenSource: "باز کردن ورودی منبع",
  paddingNotice:
    "\u200FBeancount این تعدیل را برای بررسی تراز اضافه کرده است، بنابراین اینجا قابل ویرایش یا حذف نیست.",
  editEntry: "ویرایش مورد",
  merchantDetailUnavailable: "این فروشنده در دفتر کل انتخاب‌شده موجود نیست.",
  commitDetailUnavailable: "این تغییر در دفتر کل انتخاب‌شده موجود نیست.",
  commitDetailGone: "این تغییر دیگر در دسترس نیست.",
  fileEditorUnavailable: "این فایل در دفتر انتخاب‌شده در دسترس نیست.",
  journalLoadError: "بارگذاری روزنامه ناموفق بود",
  // entry context (transactions screen)
  journalError: "خطا", // TODO: needs native speaker review
  journalNoData: "داده‌های زمینه ورودی در دسترس نیست", // TODO: needs native speaker review
  journalEntryContext: "زمینه ورودی", // TODO: needs native speaker review
  journalBalancesBefore: "موجودی قبل از ورودی", // TODO: needs native speaker review
  journalBalancesAfter: "موجودی بعد از ورودی", // TODO: needs native speaker review
  journalSource: "کد منبع", // TODO: needs native speaker review
  // directive types & entry filters
  open: "افتتاح",
  dateSectionHeaderTotal: "{{date}}، جمع {{total}}",
  close: "بستن",
  balance: "مانده",
  balanceOffBy: "اختلاف {{amount}}",
  note: "یادداشت",
  document: "سند",
  pad: "تعدیل",
  price: "قیمت",
  custom: "سفارشی",
  event: "رویداد",
  query: "پرس‌وجو",
  commodity: "ارز یا دارایی",
  cleared: "تأییدشده",
  pending: "در انتظار",
  entryUpcoming: "آینده",
  entryForecast: "پیش‌بینی",
  entryNotBooked: "ثبت نشده، محاسبه نمی‌شود",
  other: "سایر",
  budget: "بودجه",
  metadata: "فراداده",
  accountOwnPostings: "\u200F{{name}} (خود حساب)",
  accountClosedOn: "بسته، {{date}}",
  postings: "ثبت‌ها",
  details: "جزئیات",
  tags: "برچسب‌ها",
  links: "پیوندها",
  showMarkedTransactions: "نمایش تراکنش‌های دارای {{mark}}",
  // reports tab
  reports: "گزارش‌ها",
  netProfit: "سود خالص",
  cashFlow: "جریان نقدی",
  cashFlowRefunds: "بازپرداخت‌ها",
  cashFlowClawbacks: "بازپس‌گیری‌ها",
  moneyFlow: "جریان پول",
  cashFlowEmpty: "در این بازه جریان نقدی نیست",
  savings: "پس‌انداز",
  // feed
  latestUpdates: "آخرین تغییرات",
  // unmatched route fallback
  notFoundTitle: "صفحه پیدا نشد",
  notFoundBody: "این پیوند به هیچ جایی در برنامه نمی‌رسد.",
  notFoundGoHome: "رفتن به خانه",
  // home dashboard
  seeAll: "دیدن همه",
  seeAllCard: "دیدن همه: {{title}}",
  seeAllAccounts: "دیدن همه حساب‌ها",
  netWorth: "ارزش خالص",
  noAccounts: "بدون حساب",
  reportsNoExpenses: "در این بازه هزینه‌ای نیست",
  reportsNoIncome: "در این بازه درآمدی نیست",
  recentTransactions: "تراکنش‌های اخیر",
  recentTransactionsEmpty: "هنوز تراکنشی نیست",
  recentTransactionsUpcoming:
    "تا امروز چیزی ثبت نشده است. ثبت‌های آینده در بخش تراکنش‌ها فهرست شده‌اند.",
  recentTransactionsEmptyRange: "در این بازه تراکنشی نیست",
  spending: "هزینه‌ها",
  spendingSubtitle: "این ماه در برابر ماه گذشته",
  spendingChartSummary:
    "هزینه‌ها: ماه گذشته {{lastMonth}}، این ماه {{thisMonth}}.",
  spendingEmpty: "هنوز هزینه‌ای ثبت نشده",
  spendingEmptyRecent: "این ماه و ماه گذشته هزینه‌ای ثبت نشده",
  thisMonth: "این ماه",
  lastMonth: "ماه گذشته",
  range1M: "۱م",
  range3M: "۳م",
  range6M: "۶م",
  rangeYTD: "از آغاز سال",
  range1Y: "۱س",
  rangeLastYear: "سال قبل",
  rangeAll: "همه",
  rangeSpoken1M: "۱ ماه",
  rangeSpoken3M: "۳ ماه",
  rangeSpoken6M: "۶ ماه",
  rangeSpokenYTD: "از آغاز سال",
  rangeSpoken1Y: "۱ سال",
  rangeSpokenLastYear: "سال قبل",
  rangeSpokenAll: "همه زمان‌ها",
  // edit / delete transaction
  editTransaction: "ویرایش تراکنش",
  deleteTransaction: "حذف",
  deleteTransactionTitle: "حذف تراکنش",
  deleteTransactionMessage:
    "از حذف این تراکنش مطمئن هستید؟ این کار برگشت‌پذیر نیست.",
  deleteSuccess: "تراکنش حذف شد",
  deleteFailed: "حذف تراکنش ناموفق بود",
  deleteTransactionChanged:
    "این تراکنش در جای دیگری تغییر کرده است. برگردید و آن را دوباره باز کنید تا حذفش کنید.",
  deleteAnywayHint:
    "اگر این تراکنش باید حذف شود، می‌توانید در هر صورت آن را حذف کنید.",
  deleteAnyway: "حذف در هر صورت",
  editSuccess: "تراکنش ذخیره شد",
  editFailed: "ذخیرهٔ تراکنش ناموفق بود",
  editTransactionEmpty:
    "ورودی خالی ذخیره نمی‌شود. برای حذف تراکنش، از گزینه حذف در صفحه جزئیات آن استفاده کنید.",
  editTransactionLoadFailed: "بارگیری تراکنش ناموفق بود",
  editTransactionSource:
    "متن اصلی beancount را در زیر ویرایش کنید. جمع کنترلی منسوخ یا beancount نامعتبر با خطا رد می‌شود.",
  editConflict:
    "این تراکنش جای دیگری تغییر کرده است. دوباره بارگذاری کنید و تلاش کنید.",
  editEntrySuccess: "مورد ذخیره شد",
  editEntryFailed: "ذخیرهٔ مورد ناموفق بود",
  editEntryEmpty:
    "ورودی خالی ذخیره نمی‌شود. برای حذف این مورد، آن را در ویرایشگر فایل دفتر پاک کنید.",
  editEntryLoadFailed: "بارگیری مورد ناموفق بود",
  editEntryConflict:
    "این مورد جای دیگری تغییر کرده است. دوباره بارگذاری کنید و تلاش کنید.",
  // receipt capture
  scanReceipt: "اسکن رسید",
  receiptTakePhoto: "گرفتن عکس",
  receiptChooseLibrary: "انتخاب از گالری",
  receiptFlash: "فلاش",
  receiptFlashOff: "خاموش",
  receiptFlashOn: "روشن",
  receiptRetake: "عکس دوباره",
  receiptTryAgain: "تلاش دوباره",
  receiptUpload: "بارگذاری",
  receiptOpenSettings: "باز کردن تنظیمات",
  receiptAllowCamera: "اجازهٔ دوربین",
  receiptCancel: "لغو",
  receiptUploading: "در حال بارگذاری عکس…",
  receiptUploadingProgress: "در حال بارگذاری عکس… {{percent}}٪",
  receiptParsing: "هوش مصنوعی رسید شما را می‌خواند…",
  receiptRevealTitle: "این چیزی است که خواندیم",
  receiptRevealSpoken: "رسید خوانده شد: {{summary}}",
  // Deliberately a proposal: nothing is written to the ledger until the user
  // saves on the next screen.
  receiptRevealHint:
    "هنوز چیزی ذخیره نشده — جزئیات را در صفحهٔ بعد بررسی کنید.",
  total: "جمع کل",
  receiptParseFailed: "خواندن رسید ممکن نشد. دوباره تلاش کنید.",
  receiptParseFailedCharged:
    "خواندن رسید ممکن نشد. این تلاش بخشی از سهم هوش مصنوعی این ماه را مصرف کرد.",
  receiptNotAvailable: "اسکن رسید روی این سرور راه‌اندازی نشده است.",
  receiptUploadFailed: "بارگذاری ناموفق بود. دوباره تلاش کنید.",
  receiptCameraPermission:
    "برای عکس‌گرفتن از رسید، دسترسی به دوربین لازم است. آن را در تنظیمات فعال کنید.",
  receiptLibraryPermission:
    "برای انتخاب رسید، دسترسی به گالری لازم است. آن را در تنظیمات فعال کنید.",
  receiptCameraNotReady:
    "دوربین آماده نیست. دوباره تلاش کنید یا از عکس‌ها انتخاب کنید.",
  receiptTooLarge:
    "این تصویر برای خوانده شدن بیش از حد بزرگ است (بیش از ۵ مگابایت یا بیش از ۸۰۰۰ پیکسل در هر ضلع). تصویر کوچک‌تری انتخاب کنید.",
  receiptCurrencyFromLedger:
    "واحد پول از رسید خوانده نشد. مبالغ به {{currency}}، واحد پول دفتر شما، هستند.",
  // notifications
  notificationsBell: "اعلان‌ها",
  notificationsTitle: "اعلان‌ها",
  notificationsErrorsSection: "خطاهای دفتر کل",
  notificationsChangesSection: "تغییرات اخیر",
  notificationsShowMoreErrors: "نمایش بیشتر ({{count}})",
  notificationsLedgerHealthy: "دفتر کل سالم است — بدون خطا.",
  notificationsNoChanges: "تغییر اخیری نیست.",
  notificationsShowOlder: "نمایش تغییرات قدیمی‌تر",
  commitNoMessage: "(بدون پیام)",
  // commit detail
  commitDetailAuthor: "نویسنده",
  commitDetailStats: "آمار",
  commitDetailFiles: "فایل‌ها",
  commitFileAdded: "افزوده شد",
  commitFileDeleted: "حذف شد",
  commitFileRenamedFrom: "تغییر نام از {{name}}",
  commitDetailDiff: "تفاوت‌ها",
  commitDetailShowMore: {
    one: "نمایش {{count}} خط بیشتر",
    other: "نمایش {{count}} خط بیشتر",
  },
  commitDetailNoDiff: "تفاوتی در دسترس نیست.",
  commitDetailAdditions: {
    one: "+{{count}} خط",
    other: "+{{count}} خط",
  },
  commitDetailDeletions: {
    one: "-{{count}} خط",
    other: "-{{count}} خط",
  },
  // ledger file browser
  ledgerLoadError: "بارگذاری ناموفق بود",
  ledgerEmpty: "بدون فایل",
  ledgerEmptyHint:
    "اینجا یک فایل دفتر کل بسازید، یا برای تازه‌سازی به پایین بکشید.",
  ledgerRefreshHint: "برای بارگذاری دوبارهٔ این پوشه به پایین بکشید.",
  ledgerCreateFile: "ساخت فایل",
  ledgerCreateFileTitle: "فایل جدید دفتر کل",
  ledgerCreateFileMessage:
    "یک نام یکتا برای فایل \u200E.bean یا \u200E.beancount وارد کنید. اگر پسوند را ننویسید، \u200E.bean افزوده می‌شود.",
  ledgerCreateFilePlaceholder: "investments.bean",
  ledgerCreateFileSuccess: "\u200F{{name}} ساخته شد",
  ledgerCreateFileSuccessIn: "\u200F{{name}} در {{ledger}} ایجاد شد",
  ledgerCreateFileFailed: "ساخت فایل ناموفق بود",
  ledgerCreateFileInclude:
    "به main.bean اضافه شود تا تراکنش‌های آن محاسبه شوند",
  ledgerCreateFileIncludeFailed:
    "\u200F{{name}} ایجاد شد، اما به main.bean اضافه نشد. تا زمانی که گنجانده نشود، تراکنش‌های آن محاسبه نمی‌شوند.",
  ledgerFileNameExists: "فایلی با نام {{name}} از قبل وجود دارد",
  ledgerFolderNameExists: "پوشه‌ای با نام {{name}} از قبل وجود دارد",
  ledgerFileNameExtension:
    "از نامی با پسوند \u200E.bean یا \u200E.beancount استفاده کنید",
  ledgerFileNamePath: "از نامی بدون \\، .. یا نام پوشهٔ خالی استفاده کنید",
  ledgerFileNameGit: "ساخت فایل در \u200E.git ممکن نیست",
  ledgerFileNamePortable:
    'از < > : " | ? *، بخش‌هایی که به نقطه یا فاصله ختم می‌شوند و نام‌هایی مانند con یا nul خودداری کنید',
  ledgerDeleteFile: "حذف {{name}}",
  ledgerFilesFolderLabel: "\u200F{{name}}، پوشه",
  ledgerFilesFileLabel: "\u200F{{name}}، فایل",
  ledgerFileNotText: "در برنامه باز نمی‌شود",
  ledgerDeleteFileTitle: "حذف فایل دفتر کل",
  ledgerDeleteFileMessage: "\u200F«{{name}}» حذف شود؟ این کار برگشت‌پذیر نیست.",
  ledgerDeleteFileConfirm: "حذف",
  ledgerDeleteFileIncludedMessage:
    "\u200F«{{name}}» در {{includers}} درج شده است. درج حذف شود و فایل پاک شود؟ این کار قابل بازگشت نیست.",
  ledgerDeleteFileRemoveInclude: "حذف درج و پاک کردن",
  ledgerDeleteFileSuccess: "\u200F{{name}} حذف شد",
  ledgerDeleteFileFailed: "حذف فایل ناموفق بود",
  ledgerDeleteFileChanged:
    "این فایل جای دیگری تغییر کرده است. فهرست به‌روز شد؛ دوباره تلاش کنید.",
  ledgerMainFileProtected: "\u200Fmain.bean را نمی‌توان حذف کرد",
  // ledger file editor
  ledgerEditorSave: "ذخیره",
  ledgerEditorSaving: "در حال ذخیره…",
  ledgerEditorLoading: "در حال بارگذاری…",
  ledgerEditorSaveSuccess: "فایل ذخیره شد",
  ledgerEditorSaveFailed: "ذخیره ناموفق بود",
  ledgerEditorSaveLeftErrorsTitle: "ذخیره شد، با یک خطای تازه در دفتر",
  ledgerEditorSaveLeftErrors:
    "فایل ذخیره شد، اما دفتر شما اکنون خطایی دارد که پیش‌تر نداشت: {{error}}",
  ledgerEditorViewErrors: "مشاهدهٔ خطاها",
  ledgerEditorLoadFailed: "بارگذاری فایل ناموفق بود",
  ledgerEditorFileUnavailable: "این فایل دیگر در دفتر کل نیست.",
  ledgerEditorBackToFiles: "بازگشت به فایل‌ها",
  ledgerEditorUnsavedTitle: "تغییرات ذخیره‌نشده",
  ledgerEditorUnsavedMessage: "تغییرات شما کنار گذاشته شود؟",
  ledgerEditorDiscardChanges: "کنار گذاشتن",
  ledgerEditorConflictTitle: "فایل تغییر کرد",
  ledgerEditorConflictMessage:
    "این فایل از راه دور تغییر کرده است. متن شما روی آن ذخیره شود، یا متن را کپی کنید و نسخهٔ جدید بارگیری شود؟",
  ledgerEditorOverwrite: "بازنویسی",
  ledgerEditorCopyReload: "کپی و بارگیری مجدد",
  ledgerEditorOverwriteTitle: "تغییرات راه دور بازنویسی شود؟",
  ledgerEditorOverwriteMessage:
    "متن شما جایگزین نسخهٔ ذخیره‌شده در جای دیگر می‌شود. تغییرات آن از بین می‌رود.",
  ledgerEditorFileGoneTitle: "فایل حذف شد",
  ledgerEditorFileGoneMessage:
    "این فایل جای دیگری حذف یا جابه‌جا شده و ذخیره نمی‌شود. متن شما هنوز اینجاست: آن را کپی کنید یا به‌صورت فایل جدید در همان مسیر ذخیره کنید.",
  ledgerEditorRecreate: "ذخیره به‌عنوان فایل جدید",
  ledgerEditorSaveFailedHint: "متن شما هنوز اینجاست. کمی بعد دوباره تلاش کنید.",
  ledgerEditorAccessRemoved:
    "دیگر نمی‌توانید این دفترکل را ویرایش کنید. متن شما هنوز اینجاست: برای نگه داشتن آن را کپی کنید.",
  ledgerEditorAccessUnread:
    "بررسی نشد که آیا می‌توانید این دفترکل را ویرایش کنید.",
  ledgerEditorCopyFailed: "متن شما کپی نشد، بنابراین فایل دوباره بارگیری نشد.",
  ledgerEditorReload: "بارگذاری دوباره",
  ledgerEditorKeepEditing: "ادامهٔ ویرایش",
  keyboardAccessoryInsert: "درج {{symbol}}",
  keyboardInsertDate: "درج تاریخ امروز",
  keyboardInsertCleared: "درج پرچم تأییدشده",
  keyboardInsertPending: "درج پرچم در انتظار",
  keyboardInsertQuotes: "درج گیومه",
  keyboardInsertColon: "درج دونقطه",
  keyboardInsertTab: "درج جهش (تب)",
  keyboardInsertMinus: "درج منفی",
  keyboardInsertTag: "درج برچسب",
  keyboardInsertLink: "درج پیوند",
  keyboardAccessoryDismiss: "پنهان کردن صفحه‌کلید",
  ledgerEditorErrorLine: "خط {{line}}",
  ledgerEditorJumpToLine: "رفتن به خط {{line}}",
  ledgerEditorErrorCount: {
    one: "{{count}} خطا",
    other: "{{count}} خطا",
  },
  // budget — dated spending/income targets per account, stored as
  // `custom "budget"` directives. Copy mirrors the dashboard's page.budget.*
  // namespace so the two clients speak the same language.
  budgetActual: "واقعی",
  budgetVariance: "اختلاف",
  budgetAboveTarget: "بالاتر از هدف",
  budgetBelowTarget: "پایین‌تر از هدف",
  budgetOnTarget: "در هدف",
  budgetInProgress: "در جریان",
  budgetHistoryCount: {
    one: "{{count}} مورد",
    other: "{{count}} مورد",
  },
  budgetNoBudgetsFound: "هیچ بودجه‌ای یافت نشد",
  budgetNoBudgetsFoundDescription:
    "برای یک حساب درآمد یا هزینه هدفی تعیین کنید تا پیگیری آغاز شود.",
  budgetEmptyStateCta: "افزودن اولین بودجه",
  budgetPanelEmpty: "برای درآمد یا هزینه هدف تعیین کنید",
  budgetPanelEmptyGuest: "برای تعیین هدف هزینه وارد شوید",
  budgetPanelEmptyReader: "این دفتر بودجه‌ای ندارد",
  budgetNoBudgetsFoundReader: "در این دفتر هدف هزینه‌ای تعیین نشده است.",
  ledgerEmptyHintReader: "برای تازه‌سازی به پایین بکشید.",
  budgetPanelRowValue:
    "\u200F{{actual}} از {{budget}}، {{percent}}٪ مصرف‌شده، {{status}}",
  budgetPanelRowValueIncome:
    "\u200F{{actual}} از هدف {{budget}}، {{percent}}٪ محقق‌شده، {{status}}",
  budgetPanelRowValueNoBudget: "\u200F{{actual}} از {{budget}}، {{status}}",
  budgetPercentUsed: "{{percent}}٪ مصرف‌شده",
  budgetPercentReached: "{{percent}}٪ محقق‌شده",
  budgetStartsOn: "شروع از {{date}}",
  budgetLoadFailed: "بارگذاری بودجه‌ها ناموفق بود",
  budgetIntervalDaily: "روزانه",
  budgetIntervalWeekly: "هفتگی",
  budgetIntervalMonthly: "ماهانه",
  budgetIntervalQuarterly: "فصلی",
  budgetIntervalYearly: "سالانه",
  budgetIntervalFiscalYear: "بر اساس سال مالی",
  budgetIntervalFiscalQuarter: "بر اساس فصل مالی",
  budgetIntervalAdjDaily: "روزانه",
  budgetIntervalAdjWeekly: "هفتگی",
  budgetIntervalAdjMonthly: "ماهانه",
  budgetIntervalAdjQuarterly: "فصلی",
  budgetIntervalAdjYearly: "سالانه",
  budgetIntervalAdjFiscalYear: "سال مالی",
  budgetIntervalAdjFiscalQuarter: "فصل مالی",
  // add / update budget
  budgetAdd: "افزودن بودجه",
  budgetUpdate: "به‌روزرسانی بودجه",
  budgetAccountPlaceholder: "Expenses:Groceries",
  budgetAccountNotSelected: "حسابی انتخاب نشده است",
  budgetReplacesCurrent: "بودجه فعلی این حساب را جایگزین می‌کند.",
  budgetAccountsOnly: "بودجه فقط برای حساب‌های درآمد و هزینه اعمال می‌شود.",
  budgetAccountHelp:
    "هر بودجه برای یک حساب اعمال می‌شود. مورد جدیدتر برای همان حساب و ارز از تاریخ خود اعمال می‌شود.",
  budgetInterval: "بازه زمانی",
  budgetIntervalNotWritable:
    "برنامه نمی‌تواند بودجه بر اساس سال مالی یا فصل مالی را ذخیره کند. برای به‌روزرسانی این بودجه، بازه زمانی دیگری انتخاب کنید.",
  budgetCurrencyNotAllowed:
    "\u200F{{name}} فقط برای {{currencies}} باز است، پس دفتر {{currency}} را نمی‌پذیرد.",
  budgetSelectInterval: "انتخاب بازه زمانی",
  budgetAmount: "مبلغ",
  budgetAmountInvalid: "یک عدد وارد کنید، مثلاً 500 یا 49.99.",
  budgetSaveFailed: "ذخیره بودجه ناموفق بود",
  // delete
  budgetDelete: "حذف",
  budgetUpdateNamed: "به‌روزرسانی بودجهٔ {{account}}، {{currency}}",
  budgetDeleteNamed: "حذف ردیف بودجهٔ {{date}}، {{amount}}",
  budgetDeleteTitle: "حذف بودجه",
  budgetDeleteMessage:
    "بودجه {{interval}} به مبلغ {{amount}} برای {{account}} با اعتبار از {{date}} حذف شود؟ این کار تنها یک مورد را حذف می‌کند و قابل بازگشت نیست.",
  budgetDeleteFailed: "حذف بودجه ناموفق بود",
  budgetDeleteChanged:
    "این مورد بودجه جای دیگری تغییر کرده است. تاریخچه به‌روز شد؛ دوباره تلاش کنید.",

  // The month's AI allowance is spent (receipt capture)
  agentQuotaBody:
    "سهم هوش مصنوعی این ماه را مصرف کرده‌ای. ماه آینده بازنشانی می‌شود.",

  createLedgerTitle: "دفترکل جدید",
  createLedgerSubmit: "ایجاد",
  createLedgerName: "نام",
  createLedgerNamePlaceholder: "my-book",
  createLedgerNameRequired: "یک نام برای دفترکل وارد کنید.",
  createLedgerNameMaxLength: "نام باید حداکثر ۱۰۰ نویسه باشد.",
  createLedgerDescriptionMaxLength: "توضیحات حداکثر می‌تواند ۲۰۴۸ نویسه باشد.",
  createLedgerNameInvalid:
    "دست‌کم یک حرف لاتین (A–Z) یا یک رقم لاتین (0 تا 9) به کار ببرید: این نام بخشی از نشانی وب دفترکل می‌شود.",
  createLedgerNameConflict: "دفترکلی با این نام از قبل وجود دارد.",
  createLedgerNameReserved:
    "این نام متعلق به دفتری بود که تغییر نام داده و هنوز به آن هدایت می‌شود. نام دیگری انتخاب کنید.",
  createLedgerCreated: "\u200F{{name}} ساخته شد",
  createLedgerSlugPreview: "با نام {{slug}} ایجاد می‌شود",
  createLedgerDescription: "توضیح",
  createLedgerDescriptionPlaceholder: "اختیاری",
  createLedgerPrivate: "خصوصی",
  createLedgerTemplate: "قالب",
  createLedgerTemplateStarter: "شروع",
  createLedgerTemplateStarterHint: "دفترکل خالی با سرفصل‌های استاندارد.",
  createLedgerTemplateSample: "نمونه",
  createLedgerTemplateSampleHint: "تراکنش‌های نمونه برای کاوش در برنامه.",
  createLedgerCurrency: "ارز",
  createLedgerCurrencyHint:
    "ارزی که گزارش‌های دفتر با آن نمایش داده می‌شود. حساب‌ها همچنان می‌توانند ارزهای دیگری داشته باشند.",
  createLedgerCurrencyInvalid: "یک کد ارز مانند USD یا EUR انتخاب کنید.",
  createLedgerCurrencyUnsupported:
    "این سرور هنوز نمی‌تواند ارز را تعیین کند. USD را انتخاب کنید یا سرور را به‌روزرسانی کنید.",
  ledgerOwnerLimitReached:
    "این دفترکل به سقف {{limit}} ورودی مالک خود رسیده است. فقط مالک می‌تواند آن را افزایش دهد.",
  ledgerOwnLimitReached: "این دفترکل به سقف {{limit}} ورودی طرح شما رسیده است.",
  ledgerOwnerSizeLimitReached:
    "این تغییر حجم دفترکل را به {{size}} می‌رساند که از سقف حجم {{limit}} مالک آن بیشتر است. حذف فایل‌ها یا ورودی‌ها فضا آزاد می‌کند. فقط مالک می‌تواند سقف را افزایش دهد.",
  ledgerOwnSizeLimitReached:
    "این تغییر حجم دفترکل را به {{size}} می‌رساند که از سقف حجم {{limit}} طرح شما بیشتر است. حذف فایل‌ها یا ورودی‌ها فضا آزاد می‌کند.",
  createLedgerPlanLimit:
    "به سقف دفترکل طرح {{plan}} خود رسیده‌اید ({{limit}}).",
  createLedgerTierLimit:
    "به سقف تعداد دفترکل رسیده‌اید. ایجاد دفترکل دیگری امکان‌پذیر نیست.",
  createLedgerGenericError: "ایجاد دفترکل ممکن نشد. دوباره تلاش کنید.",
  createLedgerUnconfirmed:
    "سرور دفترکل جدید را تأیید نکرد. دوباره روی «ایجاد» بزنید؛ دو بار ایجاد نمی‌شود.",
  createLedgerDrawerRow: "دفترکل جدید",
  createLedgerEmptyTitle: "هنوز دفترکلی ندارید",
  createLedgerEmptyBody: "یک دفترکل بسازید یا نمونه‌های عمومی را کشف کنید.",
  createLedgerEmptyCreate: "ایجاد",
  createLedgerEmptyDiscover: "کشف",
  ledgerGuardTitle: "دفترکلی انتخاب نشده",
  ledgerGuardMessage: "برای ادامه یک دفترکل بسازید یا کشف کنید.",
  removePosting: "حذف ثبت",
  toggleAmountSign: "تغییر علامت مبلغ",
  postingSignToggle: "علامت برای {{account}}",
  signPlus: "مثبت",
  signMinus: "منفی",
  incomeExpenseChartSummary: {
    one: "درآمد و هزینه در {{count}} ماه. درآمد {{income}}، هزینه {{expense}}، خالص {{net}}.",
    other:
      "درآمد و هزینه در {{count}} ماه. درآمد {{income}}، هزینه {{expense}}، خالص {{net}}.",
  },
  cashFlowChartSummary:
    "جریان نقدی از درآمد به هزینه. درآمد {{income}}، هزینه {{expenses}}.",
  cashFlowChartSummaryWithSavings:
    "جریان نقدی از درآمد به هزینه. درآمد {{income}}، هزینه {{expenses}}، پس‌انداز {{savings}}.",
  cashFlowChartSummaryWithShortfall:
    "جریان نقدی از درآمد به هزینه. درآمد {{income}}، هزینه {{expenses}}، از پس‌انداز {{shortfall}}.",
  sankeyIncomeNodeLabel: "{{name}} (درآمد)",
  sankeyExpensesNodeLabel: "{{name}} (هزینه)",
  ledgerNavigateUp: "رفتن به پوشه بالاتر",
  ledgerNavigateUpTo: "بازگشت به {{folder}}",
  openLedgerDrawer: "باز کردن منو",
  back: "بازگشت",
  postingAmountLabel: "مبلغ {{account}}",
  postingNumber: "سطر {{number}}",
  postingAmountHint:
    "مبلغ را وارد کنید. برای تغییر بین مثبت و منفی از دکمه علامت استفاده کنید.",
  expandAccount: "باز کردن {{account}}",
  collapseAccount: "بستن {{account}}",
  breakdownRowShareSpending: "\u200F{{amount}}، {{percent}}٪ از هزینه‌ها",
  breakdownRowShareEarnings: "\u200F{{amount}}، {{percent}}٪ از درآمد",
  budgetChartSummary: {
    one: "بودجه در برابر واقعی برای {{span}}. واقعی {{actual}} از بودجه {{budget}} در {{count}} دوره، {{missed}}.",
    other:
      "بودجه در برابر واقعی برای {{span}}. واقعی {{actual}} از بودجه {{budget}} در {{count}} دوره، {{missed}}.",
  },
  budgetSummaryOverTarget: "{{count}} دوره بیش از هدف",
  budgetSummaryBelowTarget: "{{count}} دوره کمتر از هدف",
  feedSourceLedger: "دفتر",
  feedSourceBlog: "وبلاگ",
  feedSourceRelease: "انتشار",
  reportsThroughLatestMonth: "نمایش تا {{month}}، آخرین ماهی که ثبت دارد.",
  merchantTotalAtRates: "\u200F{{amount}} با نرخ‌های ثبت‌شده",
  merchantScheduledTotal: "\u200F{{amount}} زمان‌بندی‌شده",
  merchantTotalAsPaid: "\u200F{{amount}} به ارز پرداخت",
  feedCommittedTo: "تغییر در {{ledger}}",
  feedCreatedLedger: "دفتر {{ledger}} ساخته شد",
  feedPushCommits: {
    one: "{{count}} تغییر",
    other: "{{count}} تغییر",
  },
  profile: "نمایه",
  signedInAs: "واردشده با {{name}}، {{email}}",
  openSettings: "تنظیمات را باز می‌کند",
  profileFirstName: "نام",
  profileLastName: "نام خانوادگی",
  profileUsername: "نام کاربری",
  profileUsernameHint:
    "نشانی وب دفترهای کل شما با نام کاربری‌تان شروع می‌شود، پس تغییر آن نشانی‌ها را هم تغییر می‌دهد.",
  profileUsernameRequired: "یک نام کاربری وارد کنید",
  profileNameTooLong: "حداکثر ۱۰۰ نویسه.",
  profileUsernameRule:
    "از ۱ تا ۲۰ نویسه استفاده کنید: حروف کوچک a–z و ارقام 0–9، و زیرخط فقط به‌صورت تکی و میان آن‌ها.",
  profileUsernameReserved:
    "این نام کاربری رزرو شده است. نام دیگری انتخاب کنید.",
  profileUsernameTaken: "این نام کاربری قبلاً گرفته شده است",
  profileEmail: "ایمیل",
  profileEmailReadOnly: "ایمیل را اینجا نمی‌توان تغییر داد",
  profileNotSet: "تنظیم نشده",
  profilePhotoFromGravatar: "عکس از Gravatar",
  profileAddGravatar: "افزودن عکس در Gravatar",
  profileUpdated: "نمایه به‌روزرسانی شد",
  multiplePostings: "چند ثبت",
};
