export interface TranslationEntry {
  message: string;
  description: string;
}

const faCommon: Record<string, TranslationEntry> = {
  "common.filteredTransactions_one": {
    message: "{shown} از {count} تراکنش",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.filteredTransactions_other": {
    message: "{shown} از {count} تراکنش",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.moreItemsLoaded_one": {
    message: "{count} مورد دیگر بارگیری شد",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.moreItemsLoaded_other": {
    message: "{count} مورد دیگر بارگیری شد",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.noMoreResults": {
    message: "نتیجه دیگری وجود ندارد",
    description: "Visible end-of-list feedback after all results have loaded",
  },
  "common.showingResultsRange": {
    message: "نمایش {first}–{last} از {total}",
    description: "Current pagination range and total result count",
  },

  "common.writeAccess.signIn": {
    message: "ورود",
    description: "Link to sign in from a write-only page",
  },
  "common.accountColumn": {
    message: "حساب",
    description: "Table column header for account names",
  },
  "common.actions": {
    message: "اقدامات",
    description: "Table header for actions column",
  },
  "common.back": {
    message: "بازگشت",
    description: "Button label to go back to previous page",
  },
  "common.bankAlsoConnected": {
    message:
      "{institution} به {ledgers} نیز متصل است. ممکن است اتصال آن در آنجا هم قطع شود و به ورود مجدد نیاز پیدا کند. در آنجا چیزی حذف نمی‌شود.",
    description:
      "Follows the question before a bank is disconnected or a ledger is deleted, which ends the user's connection to that bank. The same user has connected the same bank to other ledgers, and some banks then end those connections too; it is not known whether this one does - interpolation: {institution} is the bank's name, {ledgers} a list of one or more ledger names",
  },
  "common.beancountLogo": {
    message: "لوگوی Beancount",
    description: "Alt text for Beancount logo",
  },
  "common.cancel": {
    message: "لغو",
    description: "Button label to cancel action",
  },
  "common.clearInput": {
    message: "پاک کردن",
    description: "Aria label for clear input button",
  },
  "common.closeDialog": {
    message: "بستن",
    description: "Screen reader label for close dialog button",
  },
  "common.closeMessage": {
    message: "بستن پیام",
    description:
      "Screen reader label for the button that closes a toast message",
  },
  "common.collaboratorsLimit": {
    message: "محدودیت همکاران",
    description: "Title for collaborator limit information",
  },
  "common.collaboratorsLimitReached": {
    message: "محدودیت همکاران به پایان رسید",
    description: "Title when collaborator limit is reached",
  },
  "common.collaboratorsUsage_one": {
    message: "{used} از {max} همکار",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.collaboratorsUsage_other": {
    message: "{used} از {max} همکار",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.copied": {
    message: "کپی شد",
    description: "Status message indicating content was copied",
  },
  "common.copy": {
    message: "کپی",
    description: "Button label to copy content",
  },
  "common.delete": {
    message: "حذف",
    description: "Button label to delete item",
  },
  "common.directives": {
    message: "دستورالعمل",
    description:
      "Unit label for beancount directive count (e.g. '842 / 1000 directives')",
  },
  "common.directivesLimitApproaching": {
    message: "در حال نزدیک شدن به سقف طرح رایگان خود هستید",
    description:
      "Secondary text shown when a ledger's directive usage is between 90% and 100% of the free-tier limit",
  },
  "common.directivesLimitReached": {
    message: "به سقف طرح رایگان رسیده‌اید",
    description:
      "Secondary text shown when a ledger's directive usage is at or over the free-tier limit",
  },
  "common.edit": {
    message: "ویرایش",
    description: "Button label to edit item",
  },
  "common.editorFailedToLoad": {
    message:
      "ویرایشگر بارگذاری نشد. برای تلاش دوباره، صفحه را دوباره بارگذاری کنید.",
    description:
      "Message shown when editor initialization fails, with page reload as recovery",
  },
  "common.errorDescription": {
    message:
      "با خطای غیرمنتظره‌ای مواجه شدیم. لطفاً دوباره تلاش کنید یا به صفحه قبلی برگردید.",
    description: "Error page description",
  },
  "common.errorDetails": {
    message: "جزئیات خطا",
    description: "Label for expandable error details section",
  },
  "common.errorOccurred": {
    message: "خطایی رخ داد",
    description: "Generic error message for error pages",
  },
  "common.errorTitle": {
    message: "مشکلی پیش آمد",
    description: "Error page title",
  },
  "common.failedToLoadData": {
    message: "بارگذاری داده‌ها ناموفق بود",
    description: "Error title when data fails to load",
  },
  "common.failedToLoadLedger": {
    message: "بارگذاری دفتر ناموفق بود",
    description: "Error title when ledger fails to load",
  },
  "common.goBack": {
    message: "بازگشت",
    description: "Button text to go back to previous page",
  },
  "common.goHome": {
    message: "رفتن به خانه",
    description: "Button text to return to home page",
  },
  "common.goToNextPage": {
    message: "رفتن به صفحه بعد",
    description: "Aria label for next page button",
  },
  "common.goToPreviousPage": {
    message: "رفتن به صفحه قبل",
    description: "Aria label for previous page button",
  },
  "common.import": {
    message: "واردکردن",
    description: "Label for import dropdown button",
  },
  "common.manualImport": {
    message: "افزودن ورودی",
    description: "Label for add entry menu item (opens new entry dialog)",
  },
  "common.manualImportDesc": {
    message: "تراکنش، موجودی یا یادداشت",
    description: "Description for add entry menu item",
  },
  "common.smartImport": {
    message: "واردات هوشمند",
    description: "Label for smart import menu item (navigates to import page)",
  },
  "common.smartImportDesc": {
    message: "صورت‌حساب بانکی، CSV، PDF یا اسکن",
    description: "Description for smart import menu item",
  },
  "common.linkImport": {
    message: "اتصال بانک",
    description:
      "Label for link account menu item (navigates to Plaid bank linking page)",
  },
  "common.linkImportDesc": {
    message: "همگام‌سازی خودکار تراکنش‌ها",
    description:
      "Description for link account menu item, emphasizing automatic sync via Plaid vs. manual/file import",
  },
  "common.uploadReceipt": {
    message: "آپلود رسید",
    description:
      "Label for upload receipt menu item (navigates to receipt page)",
  },
  "common.uploadReceiptDesc": {
    message: "اسکن رسید با هوش مصنوعی",
    description: "Description for upload receipt menu item",
  },
  "common.invalidParameters": {
    message: "پارامترهای URL نامعتبر",
    description: "Title for validation error page",
  },
  "common.invalidParametersDescription": {
    message:
      "پارامترهای URL ارائه شده معتبر نیستند. لطفاً لینک را بررسی کرده و دوباره تلاش کنید.",
    description: "Description for validation error page",
  },
  "common.ledgerNavigation": {
    message: "دفتر",
    description: "Accessible name for the ledger sidebar navigation landmark",
  },
  "common.ledgerSettings": {
    message: "تنظیمات دفتر",
    description:
      "Navigation label for ledger-specific settings page in sidebar",
  },
  "common.ledgersLimit": {
    message: "محدودیت دفتر",
    description: "Title for ledger limit information",
  },
  "common.ledgersLimitReached": {
    message: "محدودیت دفتر به پایان رسید",
    description: "Title when ledger limit is reached",
  },
  "common.ledgersUsage_one": {
    message: "{used} از {max} دفتر",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.ledgersUsage_other": {
    message: "{used} از {max} دفتر",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.loading": {
    message: "در حال بارگذاری...",
    description: "Loading state message",
  },
  "common.loadingData": {
    message: "در حال بارگذاری داده‌ها...",
    description: "Generic loading state message",
  },
  "common.morePages": {
    message: "صفحات بیشتر",
    description: "Screen reader label for pagination ellipsis",
  },
  "common.nearLimit": {
    message: "نزدیک به محدودیت",
    description: "Indicator that user is close to their limit",
  },
  "common.networkConnectionFailed": {
    message: "اتصال شبکه ناموفق بود",
    description: "Error title when network connection fails",
  },
  "common.networkErrorDescription": {
    message:
      "امکان اتصال به سرور وجود ندارد. لطفاً اتصال اینترنت خود را بررسی کرده و دوباره تلاش کنید.",
    description: "Detailed description of network error",
  },
  "common.next": {
    message: "بعدی",
    description: "Button label to proceed to next step",
  },
  "common.nextPage": {
    message: "بعدی",
    description: "Text label for next page button",
  },
  "common.noDataFound": {
    message: "داده‌ای یافت نشد.",
    description: "Message when no data is available",
  },
  "common.notifications": {
    message: "اعلان‌ها",
    description:
      "Accessible name of the region every toast notification appears in; its keyboard shortcut (alt+T) is appended after it",
  },
  "common.noResultsFound": {
    message: "نتیجه‌ای یافت نشد.",
    description: "Message when search returns no results",
  },
  "common.otherColumn": {
    message: "سایر",
    description: "Table column header for other currencies/amounts",
  },
  "common.authorizationLinkInvalid": {
    message: "پیوند ورود ناقص است",
    description:
      "Title of the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.authorizationLinkInvalidDescription": {
    message:
      "این پیوند مجوز اطلاعات کافی ندارد یا منقضی شده است. دوباره از برنامه یا سرویسی که شما را به اینجا فرستاد شروع کنید.",
    description:
      "Explanation on the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.attachmentUnavailable": {
    message: "پیوست در دسترس نیست",
    description:
      "Title of the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.attachmentUnavailableDescription": {
    message:
      "این فایل در دفتر نیست یا به آن دسترسی ندارید. دفتر را باز کنید تا پیوست‌های فعلی آن را پیدا کنید.",
    description:
      "Explanation on the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.pageNotFound": {
    message: "صفحه یافت نشد",
    description: "Title for 404 page",
  },
  "common.pageNotFoundDescription": {
    message:
      "صفحه‌ای که به دنبال آن هستید وجود ندارد یا به مکان دیگری منتقل شده است.",
    description: "Description for 404 page",
  },
  "common.paginationNav": {
    message: "صفحه‌بندی",
    description: "Aria label for pagination navigation",
  },
  "common.previous": {
    message: "قبلی",
    description: "Text label for previous page button",
  },
  "common.relatedPages": {
    message: "صفحات مرتبط",
    description: "Aria label for related pages navigation",
  },
  "common.save": {
    message: "ذخیره",
    description: "Button label to save changes",
  },
  "common.saving": {
    message: "در حال ذخیره...",
    description: "Saving state message",
  },
  "common.seeAlso": {
    message: "صفحات مرتبط",
    description: "Heading for related pages navigation section",
  },
  "common.selectAView": {
    message: "انتخاب نما",
    description: "Placeholder for responsive tab trigger",
  },
  "common.dashboardNavigation": {
    message: "داشبورد",
    description:
      "Accessible name for the dashboard sidebar navigation landmark",
  },
  "common.dateInputFormat": {
    message: "تاریخ را به قالب {pattern} یا {iso} وارد کنید",
    description:
      "Tooltip on date inputs naming the accepted formats. {pattern} is the active language's date order and {iso} is the ISO fallback.",
  },
  "common.selectDate": {
    message: "انتخاب تاریخ",
    description: "Screen reader label for date picker button",
  },
  "common.userMenu": {
    message: "منوی کاربر",
    description: "Accessible name for the user account menu trigger",
  },
  "common.settings": {
    message: "تنظیمات",
    description: "Navigation label for settings page",
  },
  "common.sidebar": {
    message: "نوار کناری",
    description: "Title for sidebar",
  },
  "common.sidebarDescription": {
    message: "نوار کناری موبایل را نمایش می‌دهد.",
    description: "Description of mobile sidebar for screen readers",
  },
  "common.skipToContent": {
    message: "پرش به محتوای اصلی",
    description:
      "Skip link that moves keyboard focus past the primary sidebar into the main content region",
  },
  "common.stars": {
    message: "ستاره‌ها",
    description: "Navigation label for starred ledgers page",
  },
  "common.status": {
    message: "وضعیت",
    description: "Table column header for status",
  },
  "common.toggleAccountChildren": {
    message: "باز و بسته کردن زیر‌حساب‌های {account}",
    description:
      "Accessible name for statement hierarchy expand/collapse buttons",
  },
  "common.toggleSidebar": {
    message: "تغییر وضعیت نوار کناری",
    description: "Tooltip for toggle sidebar button",
  },
  "common.tryAgain": {
    message: "تلاش مجدد",
    description: "Button to retry failed action",
  },
  "common.unexpectedError": {
    message: "خطای غیرمنتظره‌ای در بارگذاری دفتر رخ داد.",
    description: "Generic unexpected error message",
  },
  "common.unknown": {
    message: "نامشخص",
    description: "Placeholder for unknown or missing values",
  },
  "common.updating": {
    message: "به‌روزرسانی...",
    description: "Updating state message",
  },
  "common.upgradeToPro": {
    message: "ارتقا به Pro",
    description:
      "Short CTA button shown in the sidebar directive-usage indicator once a ledger is approaching or over its free-tier directive limit",
  },
  "common.billedTwiceAppStore": {
    message:
      "شما دو بار پرداخت می‌کنید: از طریق Stripe و App Store. یکی را در بخش صورتحساب یا در iPhone یا iPad خود لغو کنید.",
    description:
      "Banner: an account billed by Stripe and the App Store at once",
  },
  "common.billedTwiceGooglePlay": {
    message:
      "شما دو بار پرداخت می‌کنید: از طریق Stripe و Google Play. یکی را در بخش صورتحساب یا در Google Play لغو کنید.",
    description: "Banner: an account billed by Stripe and Google Play at once",
  },
  "common.billedTwiceByStores": {
    message:
      "شما دو بار پرداخت می‌کنید: دو اشتراک فروشگاهی در حال تمدید است. یکی را همان‌جا که خریده‌اید لغو کنید.",
    description: "Banner: an account with two store subscriptions renewing",
  },
  "common.googlePlayPaymentProblem": {
    message:
      "Google Play نتوانست هزینه این طرح را دریافت کند. برای حفظ آن، روش پرداخت خود را به‌روز کنید.",
    description: "Banner: Google Play could not collect a renewal",
  },
  "common.upgradeInIosApp": {
    message: "در برنامه iOS ارتقا دهید",
    description: "Where an App Store subscriber upgrades",
  },
  "common.upgradeInAndroidApp": {
    message: "در برنامه Android ارتقا دهید",
    description: "Where a Google Play subscriber upgrades",
  },
  "common.ownerCanRaiseLimit": {
    message: "فقط مالک این دفتر می‌تواند این سقف را افزایش دهد.",
    description: "A collaborator at a limit only the ledger owner can raise",
  },
  "common.ledgerSize": {
    message: "حجم دفتر",
    description:
      "Label in the sidebar usage card: the space the open ledger's files take, attached documents included",
  },
  "common.ledgerSizeUsage": {
    message: "{used} از {limit}",
    description:
      "The open ledger's size against the limit its owner's plan sets, in the sidebar usage card, e.g. '12.3 MB of 100 MB'. {used} and {limit} are sizes already written with their units",
  },
  "common.ledgerSizeLimitApproaching": {
    message: "در حال نزدیک شدن به سقف حجم این دفتر هستید",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size is between 90% and 100% of the plan's size limit",
  },
  "common.ledgerSizeLimitReached": {
    message:
      "این دفتر به سقف حجم خود رسیده است. حذف فایل‌ها یا ثبت‌ها فضا آزاد می‌کند.",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size has reached the plan's size limit",
  },
  "common.upgradeForSpace": {
    message: "ارتقا برای فضای بیشتر",
    description:
      "Short button in the sidebar usage card that opens Billing on the next plan, whose ledgers may be larger",
  },
  "common.ownerLedgerSizeLimit": {
    message:
      "این دفتر به سقف حجم مالک خود ({limit}) نزدیک است. حذف فایل‌ها یا ثبت‌ها فضا آزاد می‌کند؛ فقط مالک می‌تواند سقف را افزایش دهد.",
    description:
      "A collaborator, in the sidebar usage card, when the ledger is at 90% or more of the size limit its owner's plan sets. {limit} is a size such as '100 MB'",
  },
  "common.upgradeToUnlock": {
    message: "ارتقا برای باز کردن",
    description: "Button text to upgrade subscription",
  },
  "common.userEmailFallback": {
    message: "user@example.com",
    description: "Fallback email when user email is not available",
  },
  "common.userFallback": {
    message: "کاربر",
    description: "Fallback username when user data is not available",
  },
  "common.download": {
    message: "دانلود",
    description: "Auto-generated from code usage",
  },
  "common.downloadFailed": {
    message: "دانلود فایل ممکن نشد. لطفاً دوباره تلاش کنید.",
    description:
      "Error shown when the browser could not generate a file download",
  },
  "common.moreActions": {
    message: "اقدامات بیشتر",
    description: "Label for dropdown menu with additional actions",
  },
  "common.learnMore": {
    message: "اطلاعات بیشتر",
    description: "Link text to learn more about a topic",
  },
  "common.pageDescription.account": {
    message:
      "نمای جزئیات حساب برای {ledgerName}. تجزیه و تحلیل تراکنش‌ها، موجودی‌ها و سابقه حساب.",
    description: "Description for account page",
  },
  "common.pageDescription.ask": {
    message:
      "مانده حساب‌ها را بررسی کنید، تراکنش‌ها را ببینید یا رسید و صورت‌حساب (PDF، CSV، تصویر) پیوست کنید تا {ledgerName} به‌روز شود.",
    description: "Description for AI ask page",
  },
  "common.pageDescription.balanceSheet": {
    message:
      "نمای ترازنامه برای {ledgerName}. تجزیه و تحلیل دارایی‌ها، بدهی‌ها و حقوق صاحبان سهام در هر نقطه زمانی.",
    description: "Description for balance sheet page",
  },
  "common.pageDescription.cashFlow": {
    message:
      "صورت جریان نقدینگی {ledgerName} را ببینید. جریان‌های نقدی عملیاتی، سرمایه‌گذاری و تامین مالی را در طول زمان دنبال کنید.",
    description: "Description for cash flow page",
  },
  "common.pageDescription.commodities": {
    message:
      "جفت‌های قیمتی ثبت‌شده در {ledgerName} و تاریخچه نرخ تبدیل هر کدام را ببینید.",
    description: "Description for commodities page",
  },
  "common.pageDescription.documents": {
    message:
      "مشاهده اسناد پیوست شده به تراکنش‌ها در {ledgerName}. بررسی رسیدها، فاکتورها و مستندات پشتیبان.",
    description: "Description for documents page",
  },
  "common.pageDescription.errors": {
    message:
      "نمای خطاهای تجزیه و اعتبارسنجی در {ledgerName}. رفع مشکلات برای اطمینان از گزارش‌های مالی دقیق.",
    description: "Description for errors page",
  },
  "common.pageDescription.events": {
    message:
      "دستورهای رویداد ثبت‌شده در {ledgerName} را ببینید. هر مورد یک تاریخ، یک نوع و یک توضیح دارد — برای نمونه تغییر محل زندگی یا کارفرما.",
    description: "Description for events page",
  },
  "common.pageDescription.holdings": {
    message:
      "تجزیه و تحلیل دارایی‌های فعلی و پرتفوی در {ledgerName}. مشاهده تخصیص دارایی، ارزش‌های بازار و سودهای تحقق نیافته.",
    description: "Description for holdings page",
  },
  "common.pageDescription.import": {
    message:
      "افزودن تراکنش‌ها به {ledgerName} از صورت‌حساب‌های بانکی یا رسیدها. پشتیبانی از CSV، PDF، OFX و تصاویر تا 10 مگابایت.",
    description: "Description for import page",
  },
  "common.pageDescription.incomeStatement": {
    message:
      "نمای درآمد و هزینه برای {ledgerName}. پیگیری درآمد، هزینه و سودآوری در طول زمان.",
    description: "Description for income statement page",
  },
  "common.pageDescription.overview": {
    message:
      "داشبورد مالی برای {ledgerName}. بررسی موجودی حساب‌ها، روندهای خالص دارایی و خلاصه درآمد/هزینه.",
    description: "Description for overview page",
  },
  "common.pageDescription.query": {
    message:
      "اجرای پرس‌وجوهای BQL (زبان پرس‌وجوی Beancount) روی {ledgerName}. فیلتر و تجزیه و تحلیل داده‌های مالی با نحو شبیه SQL.",
    description: "Description for query page",
  },
  "common.pageDescription.settings": {
    message:
      "پیکربندی تنظیمات برای {ledgerName}. مدیریت نام، توضیحات، سطح دسترسی و همکاران دفتر.",
    description: "Description for settings page",
  },
  "common.pageDescription.statistics": {
    message:
      "نمای آمار دفتر کل برای {ledgerName}. تجزیه و تحلیل تعداد تراکنش‌ها، استفاده از حساب و معیارهای کیفیت داده.",
    description: "Description for statistics page",
  },
  "common.pageDescription.trialBalance": {
    message:
      "نمای تراز آزمایشی برای {ledgerName}. تأیید بدهکار و بستانکار در همه حساب‌ها.",
    description: "Description for trial balance page",
  },
  "common.postings": {
    message: "ردیف‌های حسابداری",
    description: "Auto-generated from code usage",
  },
  "common.relatedLinks.balanceSheet": {
    message: "ترازنامه",
    description: "Link label for balance sheet page",
  },
  "common.relatedLinks.cashFlow": {
    message: "جریان نقدینگی",
    description: "Link label for cash flow page",
  },
  "common.relatedLinks.commodities": {
    message: "کالاها و ارزها",
    description: "Link label for commodities page",
  },
  "common.relatedLinks.documents": {
    message: "اسناد",
    description: "Link label for documents page",
  },
  "common.relatedLinks.errors": {
    message: "خطاها",
    description: "Link label for errors page",
  },
  "common.relatedLinks.events": {
    message: "رویدادها",
    description: "Link label for events page",
  },
  "common.relatedLinks.files": {
    message: "فایل‌ها",
    description: "Link label for files page",
  },
  "common.relatedLinks.holdings": {
    message: "دارایی‌های نگهداری شده",
    description: "Link label for holdings page",
  },
  "common.relatedLinks.import": {
    message: "وارد کردن",
    description: "Link label for import page",
  },
  "common.relatedLinks.incomeStatement": {
    message: "صورت سود و زیان",
    description: "Link label for income statement page",
  },
  "common.relatedLinks.journal": {
    message: "دفتر روزنامه",
    description: "Link label for journal page",
  },
  "common.relatedLinks.overview": {
    message: "خلاصه",
    description: "Link label for overview page",
  },
  "common.relatedLinks.query": {
    message: "پرس‌وجو",
    description: "Link label for query page",
  },
  "common.relatedLinks.statistics": {
    message: "آمار",
    description: "Link label for statistics page",
  },
  "common.relatedLinks.trialBalance": {
    message: "تراز آزمایشی",
    description: "Link label for trial balance page",
  },
  "common.relatedLinks.versionHistory": {
    message: "تاریخچه نسخه",
    description: "Link label for version history page",
  },
  "common.results": {
    message: "نتایج",
    description: "Auto-generated from code usage",
  },
  "common.success": {
    message: "موفقیت",
    description: "Auto-generated from code usage",
  },
  "common.assets": {
    message: "دارایی‌ها",
    description: "Assets category in accounting",
  },
  "component.conversionSelect.atCost": {
    message: "به بهای تمام شده",
    description: "Conversion option for cost-based display",
  },
  "component.conversionSelect.atMarketValue": {
    message: "به ارزش بازار",
    description: "Conversion option for market value display",
  },
  "common.reports": {
    message: "گزارش‌ها",
    description: "Navigation group label for financial reports",
  },
  "common.advanced": {
    message: "پیشرفته",
    description: "Navigation group label for advanced ledger tools",
  },
  "common.helpAndSupport": {
    message: "راهنما و پشتیبانی",
    description: "Accessible label for the help and support menu",
  },
  "common.helpCenter": {
    message: "مرکز راهنما",
    description: "Menu item linking to product documentation",
  },
  "common.helpCenterDescription": {
    message: "راهنماها و مستندات را مرور کنید",
    description: "Description for the help center menu item",
  },
  "common.communitySupport": {
    message: "پشتیبانی انجمن",
    description: "Menu item linking to the community support channel",
  },
  "common.communitySupportDescription": {
    message: "از انجمن در تلگرام بپرسید",
    description: "Description for the community support menu item",
  },
  "common.requestFeature": {
    message: "درخواست قابلیت جدید",
    description: "Menu item linking to the feature request page on GitHub",
  },
  "common.requestFeatureDescription": {
    message: "اشتراک ایده‌ها یا گزارش خطاها در گیت‌هاب",
    description: "Description for the request a feature menu item",
  },
  "common.balanceSheet": {
    message: "ترازنامه",
    description: "Navigation label for balance sheet financial report",
  },
  "component.searchControls.filters": {
    message: "فیلترها",
    description: "Button that opens reporting filters on narrow layouts",
  },
  "component.searchControls.done": {
    message: "انجام شد",
    description:
      "Button at the foot of the phone filter sheet: filters apply as they are chosen, so this returns to the results",
  },
  "component.searchControls.filtersTitle": {
    message: "فیلترها",
    description: "Title of the narrow reporting filters sheet",
  },
  "component.searchControls.filtersDescription": {
    message: "بازه زمانی، حساب یا payee/برچسب این صفحه را تغییر دهید.",
    description: "Description under the narrow filters sheet title",
  },
  "component.searchControls.clearAll": {
    message: "پاک کردن همه",
    description: "Button text to clear all filters",
  },
  "component.conversionSelect.convertedTo": {
    message: "تبدیل شده به",
    description: "Prefix for currency conversion option",
  },
  "component.intervalSelect.daily": {
    message: "روزانه",
    description: "Daily interval option",
  },
  "common.equity": {
    message: "حقوق صاحبان سهام",
    description: "Equity category in accounting",
  },
  "component.errorState.title": {
    message: "خطا در بارگذاری داده‌ها",
    description: "Error message when data fails to load",
  },
  "common.expenses": {
    message: "هزینه‌ها",
    description: "Expenses category in accounting",
  },
  "component.searchControls.failedToLoad": {
    message: "بارگذاری گزینه‌های فیلتر ناموفق بود",
    description: "Error message when filter options fail to load",
  },
  "component.searchControls.filterByTagPayee": {
    message: "فیلتر بر اساس برچسب، دریافت‌کننده، ...",
    description: "Placeholder for filter input with tags and payees",
  },
  "component.markFilterLink.filterJournal": {
    message: "فیلتر دفتر روزنامه بر اساس {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link badge that opens the Journal filtered by it; {mark} is the tag or link, prefix included",
  },
  "component.markFilterLink.addToFilter": {
    message: "فیلتر بر اساس {mark}",
    description:
      "Accessible name and tooltip of a #tag or ^link on a Journal row that adds it to the filter of the list it is in; {mark} is the tag or link, prefix included",
  },
  "common.income": {
    message: "درآمد",
    description: "Income category in accounting",
  },
  "common.cashFlow": {
    message: "جریان نقدینگی",
    description: "Navigation label for cash flow financial report",
  },
  "common.incomeStatement": {
    message: "صورت سود و زیان",
    description: "Navigation label for income statement financial report",
  },
  "common.liabilities": {
    message: "بدهی‌ها",
    description: "Liabilities category in accounting",
  },
  "common.netProfit": {
    message: "سود خالص",
    description: "Label for net profit section",
  },
  "common.netWorth": {
    message: "ارزش خالص",
    description: "Label for net worth section",
  },
  "component.accountCombobox.noAccountsFound": {
    message: "حسابی یافت نشد",
    description: "Message when no accounts match search",
  },
  "component.suggestions.unavailable": {
    message: "پیشنهادها بارگیری نشدند. همچنان می‌توانید مقداری وارد کنید.",
    description:
      "Notice under a form field when its suggestions failed to load; the field still accepts typed text",
  },
  "component.sourceFileCombobox.placeholder": {
    message: "جستجوی فایل‌ها...",
    description: "Placeholder for ledger file search",
  },
  "component.sourceFileCombobox.noFilesFound": {
    message: "فایلی یافت نشد",
    description: "Message when no ledger files match search",
  },
  "component.emptyState.title": {
    message: "داده‌ای موجود نیست",
    description: "Title when no data is available",
  },
  "component.emptyState.noDataForFilters": {
    message: "داده‌ای برای فیلترهای انتخابی وجود ندارد",
    description: "Auto-generated from code usage",
  },
  "component.combobox.noMatchesFound": {
    message: "موردی یافت نشد",
    description: "Message when search returns no results in combobox",
  },
  "component.ledgerActivity.committed": {
    message: "تغییر در {ledger}",
    description:
      "Activity line for a commit to a ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "component.ledgerActivity.created": {
    message: "دفتر {ledger} ساخته شد",
    description:
      "Activity line for a newly created ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "common.overview": {
    message: "خلاصه",
    description: "Navigation label for overview/dashboard page",
  },
  "component.errorState.retry": {
    message: "لطفاً بعداً دوباره تلاش کنید",
    description: "Generic retry message",
  },
  "component.intervalSelect.quarterly": {
    message: "فصلی",
    description: "Quarterly interval option",
  },
  "component.accountCombobox.placeholder": {
    message: "جستجوی حساب‌ها...",
    description: "Placeholder for account search",
  },
  "component.accountCombobox.accountList": {
    message: "حساب‌ها",
    description:
      "Accessible name of the list of accounts under the account search field",
  },
  "component.conversionSelect.placeholder": {
    message: "انتخاب تبدیل",
    description: "Placeholder for conversion select dropdown",
  },
  "component.intervalSelect.placeholder": {
    message: "انتخاب دوره زمانی",
    description: "Placeholder for interval select dropdown",
  },
  "component.searchControls.time": {
    message: "زمان",
    description: "Placeholder for time filter",
  },
  "common.trialBalance": {
    message: "تراز آزمایشی",
    description: "Navigation label for trial balance report",
  },
  "component.combobox.placeholder": {
    message: "برای جستجو تایپ کنید...",
    description: "Placeholder for search input in filter combobox",
  },
  "component.conversionSelect.units": {
    message: "واحدها",
    description: "Conversion option for unit display",
  },
  "component.intervalSelect.yearly": {
    message: "سالانه",
    description: "Yearly interval option",
  },
  "component.intervalSelect.fiscalYear": {
    message: "بر اساس سال مالی",
    description:
      "Fiscal year interval option, shown when the ledger's fiscal year is not the calendar year",
  },
  "component.intervalSelect.fiscalQuarter": {
    message: "بر اساس فصل مالی",
    description:
      "Fiscal quarter interval option, shown when the ledger's fiscal year starts on the first of a month",
  },
  "component.searchControls.account": {
    message: "حساب",
    description: "Placeholder for account filter",
  },
  "common.error": {
    message: "خطا",
    description: "Generic error label",
  },
  "common.draftSessionSignedOut": {
    message:
      "از حساب خود خارج شده‌اید. در زبانه‌ای جدید دوباره وارد شوید، سپس به اینجا برگردید تا نوشته‌تان را ذخیره کنید.",
    description:
      "Notice next to an unsaved draft kept open when the user is signed out",
  },
  "common.signInRequired": {
    message: "ورود لازم است",
    description:
      "Badge of a ledger's error page when the user must sign in to see it",
  },
  "common.errors.unauthenticated": {
    message: "برای ادامه وارد شوید.",
    description: "Error shown when the user must sign in (UNAUTHENTICATED)",
  },
  "common.errors.forbidden": {
    message: "شما اجازه انجام این عملیات را ندارید.",
    description: "Error shown when the user lacks permission (FORBIDDEN)",
  },
  "common.errors.notFound": {
    message: "منبع درخواستی یافت نشد.",
    description: "Error shown when a resource does not exist (NOT_FOUND)",
  },
  "common.errors.badUserInput": {
    message:
      "برخی از اطلاعات واردشده نامعتبر است. لطفاً بررسی کنید و دوباره تلاش کنید.",
    description: "Error shown for invalid client input (BAD_USER_INPUT)",
  },
  "common.errors.fileContentTooLarge": {
    message:
      "حجم فایل باید حداکثر ۱٬۰۴۸٬۵۷۶ بایت باشد. آن را به فایل‌های کوچک‌تر تقسیم کنید و دوباره تلاش کنید.",
    description:
      "Shown after a whole-file write is refused for its size. MiB is mebibyte.",
  },
  "common.discardDraftTitle": {
    message: "نوشته‌هایتان دور ریخته شود؟",
    description:
      "Title of the confirmation before a dialog with unsaved input closes",
  },
  "common.discardDraftDescription": {
    message: "آنچه وارد کرده‌اید ذخیره نشده است.",
    description:
      "Body of the confirmation before a dialog with unsaved input closes",
  },
  "common.keepEditing": {
    message: "ادامه ویرایش",
    description: "Button that keeps the dialog and its unsaved input open",
  },
  "common.discardDraft": {
    message: "دور ریختن",
    description: "Button that closes the dialog and discards its unsaved input",
  },
  "common.leaveReadingTitle": {
    message: "هوش مصنوعی در حال کار است. خارج می‌شوید؟",
    description:
      "Title of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingDescription": {
    message:
      "اگر اکنون خارج شوید، نتیجه از دست می‌رود و تلاش دوباره باز هم توکن هوش مصنوعی مصرف می‌کند.",
    description:
      "Body of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingStay": {
    message: "ماندن",
    description: "Button that stays on the page until AI is done",
  },
  "common.leaveReadingLeave": {
    message: "خروج از صفحه",
    description: "Button that leaves the page and gives up AI's result",
  },
  "common.amountRecordedAs": {
    message: "به‌صورت {value} ثبت می‌شود",
    description:
      "Shown under an amount field when the booked ledger decimal differs from what was typed, such as 4,50 recorded as 4.50; {value} is that decimal",
  },
  "common.amountAmbiguous": {
    message: "منظورتان از «{text}» کدام مبلغ است؟",
    description:
      "Question under an amount field when a lone separator before three digits could be a thousands group or a decimal, as in 4.500 in German; buttons with both readings follow it. {text} is what was typed",
  },
  "common.currencyFormat": {
    message: "واحد پول را با حروف بزرگ لاتین بنویسید، مانند USD.",
    description:
      "Form validation for a currency that is not in Beancount's commodity syntax, such as a lowercase usd",
  },
  "common.amountTooLong": {
    message: "مبلغ‌ها حداکثر می‌توانند 28 رقم داشته باشند.",
    description: "Form validation for an amount past the ledger's 28 digits",
  },
  "common.errors.invalidCurrency": {
    message:
      "«{value}» واحد پول معتبری نیست. واحدهای پول را با حروف بزرگ لاتین بنویسید، مانند USD.",
    description:
      "The ledger refused a write because a currency is not valid; {value} is the currency as typed",
  },
  "common.errors.invalidAmount": {
    message:
      "«{value}» مبلغ معتبری نیست. آن را به‌صورت عددی با حداکثر 28 رقم بنویسید.",
    description:
      "The ledger refused a write because an amount is not a number it can read; {value} is the amount as sent",
  },
  "common.errors.amountTooLong": {
    message:
      "«{value}» بیش از 28 رقم دارد. مبلغ‌ها حداکثر می‌توانند 28 رقم داشته باشند.",
    description:
      "The ledger refused a write because an amount has more than 28 digits; {value} is the amount as sent",
  },
  "common.errors.invalidAccount": {
    message: "«{value}» نام حساب معتبری نیست.",
    description:
      "The ledger refused a write because an account name is not valid; {value} is the name as typed",
  },
  "common.errors.invalidTag": {
    message: "«{value}» برچسب معتبری نیست.",
    description:
      "The ledger refused a write because a tag is not valid; {value} is the tag as typed",
  },
  "common.errors.invalidLink": {
    message: "«{value}» پیوند معتبری نیست.",
    description:
      "The ledger refused a write because a link is not valid; {value} is the link as typed",
  },
  "common.errors.invalidFlag": {
    message: "«{value}» نشان معتبری نیست.",
    description:
      "The ledger refused a write because a flag is not valid; {value} is the flag as typed",
  },
  "common.errors.invalidTimeFilter": {
    message:
      "فیلتر زمان تاریخ یا دوره‌ای نیست که این دفتر بفهمد. 2026، 2026-08، 2026-Q3، month یا بازه‌ای مثل 2026-01 - 2026-06 را امتحان کنید.",
    description:
      "Error when the header Time filter cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.reversedTimeFilter": {
    message:
      "تاریخ پایان بازهٔ زمانی پیش از تاریخ شروع آن است. ابتدا تاریخ زودتر را وارد کنید، مثلاً \u20662026-01 - 2026-06\u2069.",
    description:
      "Error when the header Time range ends before it begins. The example is literal filter syntax",
  },
  "common.errors.invalidFilterExpression": {
    message:
      'عبارت فیلتر قابل خواندن نیست. نقل‌قول‌ها و نحو آن را بررسی کنید، مثلاً payee:"Coffee" یا #trip.',
    description:
      "Error when the header payee/tag filter expression cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.filterPatternTooLong": {
    message:
      "یکی از الگوهای فیلد «فیلتر» بیش از حد طولانی است. حداکثر ۲۵۶ نویسه وارد کنید.",
    description:
      "Error when a regular expression in the header Filter field exceeds 256 characters",
  },
  "common.errors.filterPatternTooComplex": {
    message:
      "یکی از الگوهای فیلد «فیلتر» بیش از حد پیچیده است. بخش تکرارشونده می‌تواند به چند روش با یک متن یکسان مطابقت داشته باشد. تکرار اضافی، مانند «.*»، را حذف کنید.",
    description:
      "Error when a regular expression in the header Filter field contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.filterTooDeep": {
    message:
      "عبارت فیلتر بیش از ۱۰۰ سطح تودرتو دارد. پرانتزهای اضافی یا علامت‌های منفی تکراری را حذف کنید.",
    description:
      "Error when the expression in the header Filter field exceeds 100 nested levels",
  },
  "common.errors.tooManyIntervals": {
    message:
      "این گزارش به بازه‌هایی بیش از آنچه یک گزارش می‌تواند نشان دهد تقسیم می‌شود (حداکثر ده سال به‌صورت روزانه). بازهٔ بلندتری انتخاب کنید یا فیلتر زمان را محدودتر کنید.",
    description:
      "Error when the ledger refuses a report because its interval splits the period into more intervals than one report holds (3,660, ten years of days); the reader can pick a longer interval or narrow the header Time filter",
  },
  "common.errors.unsupportedConversion": {
    message:
      "این گزارش را نمی‌توان به ارز انتخاب‌شده تبدیل کرد. تبدیل دیگری انتخاب کنید.",
    description:
      "Error when the server refuses a report's conversion (the Converted to <currency> choice in the report's conversion selector); the selector is shown below the message so the reader can pick another conversion, such as At Cost",
  },
  "common.errors.invalidAccountFilter": {
    message:
      "فیلتر حساب نام حساب یا الگویی نیست که این دفتر بتواند بخواند. Expenses:Food یا الگویی مثل Assets:Bank:(Checking|Savings) یا .*Food.* را امتحان کنید.",
    description:
      "Error when the header Account filter is neither an account name nor a pattern the ledger can compile; examples are literal account syntax",
  },
  "common.errors.accountFilterTooLong": {
    message: "فیلتر حساب بیش از حد طولانی است. حداکثر ۲۵۶ نویسه وارد کنید.",
    description: "Error when the header Account filter exceeds 256 characters",
  },
  "common.errors.accountFilterTooComplex": {
    message:
      "الگوی فیلتر حساب بیش از حد پیچیده است. بخش تکرارشونده می‌تواند به چند روش با یک متن یکسان مطابقت داشته باشد. تکرار اضافی، مانند «.*»، را حذف کنید.",
    description:
      "Error when the header Account filter contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.validationFailed": {
    message:
      "اعتبارسنجی ناموفق بود. لطفاً اطلاعات را بررسی کنید و دوباره تلاش کنید.",
    description: "Error shown when input validation fails (VALIDATION_FAILED)",
  },
  "common.errors.billedByAppStore": {
    message:
      "این طرح از طریق App Store پرداخت می‌شود. آن را در iPhone یا iPad خود مدیریت کنید: تنظیمات ← نام شما ← اشتراک‌ها.",
    description:
      "A Stripe action refused because the App Store bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.billedByGooglePlay": {
    message:
      "این طرح از طریق Google Play پرداخت می‌شود. آن را در صفحه اشتراک‌های Google Play مدیریت کنید.",
    description:
      "A Stripe action refused because Google Play bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.ownerLimitReached": {
    message:
      "این دفتر به سقف طرح مالک خود رسیده است. مالک می‌تواند آن را افزایش دهد.",
    description:
      "A limit set by the ledger owner's plan (RESOURCE_LIMIT_REACHED, LEDGER_OWNER)",
  },
  "common.errors.limitReached": {
    message: "به سقفی رسیده‌اید که با ارتقا تغییر نمی‌کند.",
    description: "A limit no plan sets (RESOURCE_LIMIT_REACHED with no owner)",
  },
  "common.errors.ledgerSizeLimitReached": {
    message:
      "این تغییر حجم دفتر را از سقف آن بیشتر می‌کند. حذف فایل‌ها یا ثبت‌ها فضا آزاد می‌کند و فقط طرح مالک دفتر می‌تواند سقف را افزایش دهد.",
    description:
      "A write refused because the ledger would grow past the size limit its owner's plan sets (RESOURCE_LIMIT_REACHED, resource ledgerSizeKb), where the sizes are not known",
  },
  "common.errors.ledgerSizeOwnerUpgrade": {
    message:
      "این تغییر حجم دفتر را به {size} می‌رساند که از سقف {limit} آن بیشتر است. برای آزاد کردن فضا فایل‌ها یا ثبت‌ها را حذف کنید، یا برای افزایش سقف، طرح خود را ارتقا دهید.",
    description:
      "The ledger's owner, where billing is shown: a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units, such as '100.4 MB' and '100 MB'",
  },
  "common.errors.ledgerSizeOwner": {
    message:
      "این تغییر حجم دفتر را به {size} می‌رساند که از سقف {limit} آن بیشتر است. برای آزاد کردن فضا فایل‌ها یا ثبت‌ها را حذف کنید.",
    description:
      "The ledger's owner, where billing is hidden (inside the mobile app): a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.ledgerSizeOwnerPlan": {
    message:
      "این تغییر حجم دفتر را به {size} می‌رساند که از سقف {limit} آن بیشتر است. حذف فایل‌ها یا ثبت‌ها فضا آزاد می‌کند؛ فقط مالک دفتر می‌تواند سقف را افزایش دهد.",
    description:
      "A collaborator (or a reader not known to be the owner): a write refused because the ledger would grow past the size limit its owner's plan sets; no purchase is offered. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.entryMaybeSaved": {
    message:
      "این ثبت هنوز در حال ذخیره بود، پس ممکن است از قبل در دفتر شما باشد. پیش از ذخیرهٔ دوباره، دفتر روزنامه را بررسی کنید.",
    description:
      "Shown when an entry save was still in progress after every retry (w3-routine/m61)",
  },
  "common.errors.ledgerCreateUnconfirmed": {
    message:
      "سرور دفتر جدید را تأیید نکرد. دوباره «ایجاد دفتر» را انتخاب کنید؛ دو بار ایجاد نمی‌شود.",
    description:
      "Shown when no answer came back to a new ledger, which may exist: creating it again opens it. Names the button of page.dashboard.createLedger",
  },
  "common.errors.conflict": {
    message:
      "این تغییر با وضعیت فعلی در تضاد است. صفحه را تازه‌سازی کنید و دوباره تلاش کنید.",
    description:
      "Error shown when a change conflicts with current state (CONFLICT)",
  },
  "common.errors.rateLimited": {
    message: "درخواست‌های بیش از حد. لطفاً کمی صبر کنید و دوباره تلاش کنید.",
    description: "Error shown when the user is rate limited (RATE_LIMITED)",
  },
  "common.errors.internal": {
    message: "مشکلی از سمت ما پیش آمد. لطفاً بعداً دوباره تلاش کنید.",
    description:
      "Error shown for unexpected server errors (INTERNAL_SERVER_ERROR)",
  },
  "common.errors.serviceUnavailable": {
    message: "سرویس موقتاً در دسترس نیست. لطفاً کمی بعد دوباره تلاش کنید.",
    description:
      "Error shown when a backing service is down (SERVICE_UNAVAILABLE)",
  },
  "common.errors.aiTokensUsed": {
    message: "این تلاش بخشی از توکن‌های هوش مصنوعی این ماه را مصرف کرد.",
    description:
      "Follows the message of a failed AI request, such as a parse or a category suggestion, that the AI had answered, so it counts in the month's AI tokens",
  },
  "common.errors.resourceLimitReached": {
    message: "به سقف طرح خود رسیده‌اید. برای ادامه طرح خود را ارتقا دهید.",
    description:
      "Error shown when a plan resource limit is hit (RESOURCE_LIMIT_REACHED)",
  },
  "common.errors.operationNotAllowed": {
    message: "این عملیات مجاز نیست.",
    description:
      "Error shown when business rules forbid the action (OPERATION_NOT_ALLOWED)",
  },
  "common.errors.premiumRequired": {
    message: "این قابلیت به اشتراک پرمیوم نیاز دارد.",
    description:
      "Error shown when a feature needs a premium plan (PREMIUM_REQUIRED)",
  },
  "common.errors.unbalanced": {
    message:
      "ردیف‌های سند تراز نیستند. یک مبلغ را اصلاح کنید و دوباره تلاش کنید.",
    description:
      "Error shown when the ledger refuses a transaction whose postings do not balance (UNBALANCED)",
  },
  "common.errors.notConfigured": {
    message: "این قابلیت روی این سرور راه\u200cاندازی نشده است.",
    description:
      "Lead-in shown before the server's own message and operator hint when the deployment has not configured a feature, such as the AI model or file storage (CONFIGURATION_ERROR)",
  },
  "common.writeLeftErrors": {
    message: "ذخیره شد، اما دفتر شما اکنون یک خطا گزارش می‌کند: {error}",
    description:
      "Warning after a write that succeeded but left the ledger with a new validation error; {error} is the first new error",
  },
  "common.viewErrors": {
    message: "مشاهدهٔ خطاها",
    description: "Action that opens the ledger's Errors page",
  },
  "common.errors.wouldBreakLedger": {
    message: "این کار یک خطا به دفتر شما اضافه می‌کند: {detail}",
    description:
      "Error shown when the ledger refuses entries that would add bean-check errors; {detail} is the ledger’s own error text, e.g. Duplicate open directive for Assets:Cash (main.bean:74)",
  },
  "common.errors.network": {
    message:
      "مشکل در اتصال. اتصال اینترنت خود را بررسی کنید و دوباره تلاش کنید.",
    description:
      "Error shown when the network request itself fails (offline, DNS)",
  },
  "common.errors.generic": {
    message: "مشکلی پیش آمد. دوباره تلاش کنید.",
    description: "Generic fallback error message for unrecognized errors",
  },
  "common.errorBoundary.title": {
    message: "مشکلی پیش آمد",
    description: "Title of the error boundary fallback panel",
  },
  "common.errorBoundary.description": {
    message: "نمایش این بخش ممکن نشد. بقیه صفحه باید همچنان کار کند.",
    description: "Body of the error boundary fallback panel",
  },
  "common.errorBoundary.updateTitle": {
    message: "نسخهٔ جدیدی در دسترس است",
    description:
      "Title of the error boundary fallback when the page predates a deploy",
  },
  "common.errorBoundary.updateDescription": {
    message:
      "این صفحه در زمانی که باز بود به‌روزرسانی شد. برای ادامه، آن را دوباره بارگیری کنید.",
    description:
      "Body of the error boundary fallback when the page predates a deploy",
  },
  "common.reloadPage": {
    message: "بارگیری دوبارهٔ صفحه",
    description: "Button that reloads the whole page",
  },
  "common.copyCode": {
    message: "کپی کد",
    description: "Aria label for the copy button on code blocks",
  },
  "common.copiedToClipboard": {
    message: "در کلیپ‌بورد کپی شد",
    description: "Toast after content was copied to the clipboard",
  },
  "common.copyFailed": {
    message: "کپی ناموفق بود",
    description: "Toast when copying to the clipboard failed",
  },
  "common.outOfDateRefresh": {
    message: "قدیمی است — برای بازخوانی کلیک کنید",
    description: "Tooltip for refreshing a stale ledger",
  },
  "common.ledgerRefreshing": {
    message: "در حال بازخوانی دفتر…",
    description:
      "Notification after the reader starts refreshing a stale ledger",
  },
  "common.printoutOutOfDate": {
    message: "این نسخهٔ چاپی ممکن است قدیمی باشد: بازخوانی دفتر ممکن نشد.",
    description:
      "Line at the top of a printed ledger page or statement whose last refresh failed",
  },
  "common.view": {
    message: "مشاهده",
    description: "Accessible label for a view selector",
  },
  "common.today": {
    message: "امروز",
    description: "Button that selects today's date",
  },
  "common.author": {
    message: "نویسنده",
    description: "Label for an author",
  },
  "common.from": {
    message: "از",
    description: "Label for a source branch or account",
  },
  "common.to": {
    message: "به",
    description: "Label for a destination branch or account",
  },
  "common.option": {
    message: "گزینه",
    description: "Table heading for an option name",
  },
  "common.value": {
    message: "ارزش",
    description: "Table heading for an option value",
  },
  "common.otherBalancesLabel": {
    message: "همه مبالغ برای {account}",
    description:
      "Accessible name for the control that reveals every non-primary commodity amount in a statement row. {account} is the account or summary row name.",
  },
  "common.showLess": {
    message: "نمایش کمتر",
    description:
      "Label that collapses a revealed list back to its compact form",
  },
  "common.moreCount": {
    message: "+{count} بیشتر",
    description: "Count of additional hidden items",
  },
  "common.hideCharts": {
    message: "نمودارها را پنهان کنید",
    description: "Accessible label for hiding report charts",
  },
  "common.showCharts": {
    message: "نمایش نمودارها",
    description: "Accessible label for showing report charts",
  },
  "component.combobox.useCustomValue": {
    message: 'برای استفاده از "{value}" Enter را فشار دهید',
    description: "Hint for accepting a custom combobox value",
  },
  "common.whatsNew": {
    message: "تازه‌ها",
    description:
      "Section heading and header control label for product releases",
  },
  "common.whatsNewUnread_one": {
    message: "{count} به‌روزرسانی از آخرین بازدید شما",
    description:
      "Count of releases published since the user's last visit (singular, contains {count})",
  },
  "common.whatsNewUnread_other": {
    message: "{count} به‌روزرسانی از آخرین بازدید شما",
    description:
      "Count of releases published since the user's last visit (plural, contains {count})",
  },
  "common.whatsNewMarkRead": {
    message: "علامت‌گذاری همه به‌عنوان خوانده‌شده",
    description: "Button that clears every unread release flag",
  },
  "common.whatsNewChangelog": {
    message: "فهرست تغییرات",
    description: "Link from the What's new block to the full changelog page",
  },
  "common.whatsNewUnreadFlag": {
    message: "خوانده‌نشده",
    description:
      "Screen-reader label for the ! flag on a release the user has not seen",
  },
  "common.whatsNewReadFlag": {
    message: "خوانده‌شده",
    description:
      "Screen-reader label for the * flag on a release the user has seen",
  },
  "common.whatsNewExpand": {
    message: "نمایش انتشارهای اخیر",
    description:
      "Aria label of the chevron that expands the collapsed What's new line",
  },
  "common.whatsNewCollapse": {
    message: "پنهان کردن انتشارهای اخیر",
    description:
      "Aria label of the chevron that collapses the expanded What's new block",
  },
  "common.whatsNewUnread": {
    message: "{count} به‌روزرسانی از آخرین بازدید شما",
    description:
      "Base key for plural selection; i18next picks the _one or _other variant",
  },
  "common.whatsNewUpToDate": {
    message: "شما به‌روز هستید",
    description:
      "Description under the What's new heading when every release has been read",
  },
  "common.failedRenewal": {
    message:
      "نتوانستیم هزینهٔ {plan} را از {card} برداشت کنیم. برای حفظ {plan} آن را تا {date} به‌روز کنید.",
    description:
      "Banner while a renewal payment is past due: the card, the plan and the next retry date",
  },
  "common.failedRenewalUpdate": {
    message: "به‌روزرسانی روش پرداخت",
    description: "Button that opens the billing portal to fix a failed renewal",
  },
  "common.failedRenewalYourCard": {
    message: "کارت شما",
    description: "Stands in for the card name when it is unknown",
  },
  "common.failedRenewalDismiss": {
    message: "فعلاً پنهان شود",
    description:
      "Accessible name of the button that hides the failed-renewal banner for this session",
  },
  "common.collapseSidebar": {
    message: "جمع کردن نوار کناری",
    description:
      "Control at the bottom of the ledger sidebar that collapses it to its icon rail",
  },
  "common.expandSidebar": {
    message: "باز کردن نوار کناری",
    description:
      "Control at the bottom of the ledger sidebar's icon rail that expands it to show its labels",
  },
  "common.openAccount.currencies": {
    message: "ارزها",
    description:
      "Label of the optional Open Account field naming the only commodities a new account may hold",
  },
  "common.openAccount.currenciesHint": {
    message:
      "اختیاری. تنها ارزهایی که این حساب می‌تواند نگه دارد، مانند USD یا EUR، که با ویرگول از هم جدا می‌شوند. برای مجاز بودن همهٔ ارزها، خالی بگذارید.",
    description:
      "Help under the Open Account currencies field; left empty, the account is opened without a currency constraint",
  },
  "common.openAccount.booking": {
    message: "روش ثبت دسته‌ها",
    description:
      "Label of the optional Open Account select choosing how sales reduce the account's lots (Beancount's booking method)",
  },
  "common.openAccount.bookingDefault": {
    message: "پیش‌فرض دفتر",
    description:
      "Booking method choice that writes no method, so the ledger's own default applies",
  },
  "common.openAccount.bookingHint": {
    message: "اختیاری. اینکه فروش کدام دسته‌ها را کاهش دهد.",
    description: "Help under the Open Account booking method select",
  },
  // Sidebar labels for pages whose own catalog loads with the page (w1/m51).
  "plaid.sidebar.label": {
    message: "همگام‌سازی بانکی",
    description:
      "Main ledger sidebar nav label for the bank/Plaid page — a stable noun that covers both the not-yet-connected (connect a bank) and already-connected (review bank transactions) states, unlike an action phrase such as 'Connect Bank'",
  },
  "page.bql.query": {
    message: "پرس‌وجو",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.budget.budget": {
    message: "بودجه",
    description: "Page title and label for the budget feature",
  },
  // Shared ledger-page and billing copy; the rest of userSettings loads with
  // the settings pages (w1/m51).
  "userSettings.invite": {
    message: "دعوت",
    description: "Invite action button",
  },
  "userSettings.dangerZone": {
    message: "منطقه خطر",
    description: "Section title for dangerous account actions",
  },
  "userSettings.themeLight": {
    message: "روشن",
    description: "Light theme option",
  },
  "userSettings.themeSystem": {
    message: "سیستم",
    description: "System theme option (follows OS preference)",
  },
  "userSettings.theme": {
    message: "تم",
    description: "Label for theme selection",
  },
  "userSettings.themeDark": {
    message: "تیره",
    description: "Dark theme option",
  },
  "userSettings.currentLanguage": {
    message: "زبان",
    description: "Label showing current language selection",
  },
  "userSettings.monthly": {
    message: "ماهانه",
    description: "Monthly frequency option",
  },
  "userSettings.weekly": {
    message: "هفتگی",
    description: "Weekly frequency option",
  },
  "userSettings.manageOnGooglePlay": {
    message: "مدیریت در Google Play",
    description: "Link to Google Play's subscriptions page",
  },
  "userSettings.billing": {
    message: "صورتحساب",
    description: "Section header for billing management",
  },
  "userSettings.freePlan": {
    message: "طرح رایگان",
    description: "Display name for the free tier",
  },
  "userSettings.enterprisePlan": {
    message: "سازمانی",
    description: "Display name for the enterprise tier",
  },
  "userSettings.featureAutomationIntegrations": {
    message: "خودکارسازی و یکپارچه‌سازی پیشرفته",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureMultiEntity": {
    message: "تجمیع چند نهاد",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureOidcSso": {
    message: "ورود یکپارچه (SSO) با OIDC",
    description:
      "Plan feature from the pricing table; OIDC and SSO stay as written",
  },
  "userSettings.featureAutomaticBackups": {
    message: "پشتیبان‌گیری خودکار",
    description: "Plan feature from the pricing table",
  },
  "userSettings.deferredStartAppStore": {
    message:
      "طرح App Store شما در {date} پایان می‌یابد. این طرح از همان زمان شروع می‌شود.",
    description: "A Stripe plan that starts when an App Store plan ends",
  },
  "userSettings.overlapGooglePlay": {
    message:
      "طرح Google Play شما تا {date} ادامه دارد و هزینه این طرح امروز دریافت می‌شود.",
    description:
      "A Stripe plan charged today beside a running Google Play plan",
  },
  "userSettings.deferredStartGooglePlay": {
    message:
      "طرح Google Play شما در {date} پایان می‌یابد. این طرح از همان زمان شروع می‌شود.",
    description: "A Stripe plan that starts when a Google Play plan ends",
  },
  "userSettings.billedByAppStore": {
    message: "پرداخت از طریق App Store",
    description: "Billing source on the plan card: the App Store",
  },
  "userSettings.overlapAppStore": {
    message:
      "طرح App Store شما تا {date} ادامه دارد و هزینه این طرح امروز دریافت می‌شود.",
    description: "A Stripe plan charged today beside a running App Store plan",
  },
  "userSettings.billedByGooglePlay": {
    message: "پرداخت از طریق Google Play",
    description: "Billing source on the plan card: Google Play",
  },
  // Sidebar, Overview and plan copy; the rest of aiAgent loads with Ask AI
  // (w31-routine/760).
  "aiAgent.title": {
    message: "از Beancount.io بپرسید",
    description: "Title for AI chat feature",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "هر چیزی در مورد این دفتر کل بپرسید...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "بپرس",
    description: "Button text to submit quick question",
  },
  "aiAgent.upgradeTitle": {
    message: "توکن‌های هوش مصنوعی رو به اتمام‌اند",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message:
      "این ماه {used} توکن از سهمیهٔ {max} توکنی خود مصرف کرده‌اید. برای دریافت توکن بیشتر، طرح خود را ارتقا دهید.",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "ارتقا",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "پریمیوم",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "رشد",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "سازمان",
    description: "Organization tier name",
  },
  "aiAgent.perMonth": {
    message: "/ماه",
    description: "Per month pricing suffix",
  },
  "aiAgent.tokensPerMonth": {
    message: "{count} توکن / ماه",
    description: "Number of AI tokens included in a tier",
  },
  "aiAgent.popular": {
    message: "محبوب",
    description: "Badge label for the most popular tier",
  },
  // Named outside their own pages, which load the rest of their keys
  // (w31-routine/761).
  "journal.addNewJournalEntry": {
    message: "افزودن ثبت روزنامه جدید",
    description: "Aria label for add new journal entry button",
  },
  "journal.balance": {
    message: "مانده",
    description: "Balance entry type",
  },
  "journal.close": {
    message: "بستن",
    description: "Close account entry type filter",
  },
  "journal.custom": {
    message: "سفارشی",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "کالا",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "رویداد",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "پرس‌وجو",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "تاریخ",
    description: "Label for date field",
  },
  "journal.document": {
    message: "سند",
    description: "Document entry type filter",
  },
  "journal.entryNotFound": {
    message: "ثبت در {ledgerName} پیدا نشد",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "ممکن است ثبت ویرایش یا حذف شده باشد. ویرایش ثبت پیوند آن را تغییر می‌دهد.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.journal": {
    message: "دفتر روزنامه",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.newEntry": {
    message: "ثبت جدید",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "ارزی یافت نشد",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "هیچ ثبت روزنامه‌ای برای فیلترهای فعلی یافت نشد.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noNarrationsFound": {
    message: "شرحی یافت نشد",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "دریافت‌کننده‌ای یافت نشد",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "یادداشت",
    description: "Note entry type",
  },
  "journal.open": {
    message: "باز کردن",
    description: "Open account entry type filter",
  },
  "journal.pad": {
    message: "تراز",
    description: "Pad entry type filter",
  },
  "journal.price": {
    message: "قیمت",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "انتخاب حساب...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "انتخاب ارز...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "انتخاب شرح...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "انتخاب دریافت‌کننده...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.transaction": {
    message: "تراکنش",
    description: "Singular form of transaction",
  },
  "journal.accountNotOpen": {
    message: "{account} در این دفتر باز نیست.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "{account} را هم در {date} باز کن",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} در {date}، پیش از این ثبت، بسته شده است.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} در {date}، پس از این ثبت، باز می‌شود.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "{account} فقط برای {currencies} باز است، پس دفتر {currency} را نمی‌پذیرد.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "page.accounts.account": {
    message: "حساب",
    description: "Table column header for account name",
  },
  "page.accounts.accountNeedsChild": {
    message: "بعد از {root} یک نام اضافه کنید، مانند {example}.",
    description:
      "Validation error for a bare account root. {root} is the configured root and {example} is a valid full account name.",
  },
  "page.accounts.accountMustStartWith": {
    message: "حساب باید با یکی از این‌ها شروع شود: {prefixes}",
    description: "Validation error when account prefix is invalid",
  },
  "page.accounts.accountAlreadyOpen": {
    message: "{account} از قبل باز است (از {date}).",
    description:
      "Validation error when the account to open is already open; {account} is the name, {date} its open date",
  },
  "page.accounts.accountAlreadyClosed": {
    message:
      "{account} در {date} بسته شده است؛ Beancount اجازهٔ بازکردن دوبارهٔ آن را نمی‌دهد.",
    description:
      "Validation error when the account to open was opened and later closed; {account} is the name, {date} its close date",
  },
  "page.accounts.accountClosesLater": {
    message:
      "\u200F{account} از قبل در این دفتر باز شده است و در {date} بسته می‌شود.",
    description:
      "Validation error for a duplicate account scheduled to close. {account} is the account name and {date} is its future close date.",
  },
  "page.accounts.accountNameRequired": {
    message: "نام حساب الزامی است",
    description: "Validation error when account name field is empty",
  },
  "page.accounts.accountNameInvalid": {
    message:
      "از اجزای حساب جداشده با دونقطه بدون فاصله یا بخش خالی استفاده کنید",
    description:
      "Validation error when the account name is not a complete Beancount account token",
  },
  "page.accounts.accountNameWhitespace": {
    message: "نام حساب نمی‌تواند فاصله داشته باشد.",
    description: "Validation error when the account name contains whitespace",
  },
  "page.accounts.accountNameEmptyComponent": {
    message: "بخش خالی را حذف کنید: بدون «::» و بدون «:» در ابتدا یا انتها.",
    description:
      "Validation error when the account name has an empty colon-separated part",
  },
  "page.accounts.accountNameComponentStart": {
    message:
      "هر بخش باید با حرف بزرگ یا رقم 0 تا 9 شروع شود — «{component}» این‌طور نیست (برای نمونه Assets:Bank).",
    description:
      "Validation error when a part does not start with an uppercase letter or digit; {component} is that part",
  },
  "page.accounts.accountNameFirstComponentStart": {
    message:
      "بخشِ درست بعد از {root} باید با حرف بزرگ یا رقم 0 تا 9 شروع شود — «{component}» این‌طور نیست. بخش‌های پایین‌تر می‌توانند با حرفی مانند 食 شروع شوند، برای نمونه Expenses:Food:食物.",
    description:
      "Validation error when the part right after the root starts with a caseless or titlecase letter, which stock Beancount refuses there; {root} is the root and {component} that part",
  },
  "page.accounts.accountNameRoot": {
    message:
      "«{component}» نمی‌تواند آغاز نام حساب باشد: از یک حرف بزرگ و پس از آن حرف، رقم یا خط تیره استفاده کنید، مانند Assets.",
    description:
      "Validation error when the account's root is not a capital letter followed by letters, digits or hyphens; {component} is the root",
  },
  "page.accounts.accountNameInvalidCharacter": {
    message: "«{component}» فقط می‌تواند حرف، رقم و خط تیره داشته باشد.",
    description:
      "Validation error when a part contains a character other than letters, digits and hyphens; {component} is that part",
  },
  "page.accounts.accounts": {
    message: "حساب‌ها",
    description: "Page title for the accounts list page",
  },
  "page.accounts.allTypes": {
    message: "همه انواع",
    description: "Filter option to show all event types",
  },
  "page.accounts.closed": {
    message: "بسته",
    description: "Badge text showing an account is closed",
  },
  "page.accounts.closes": {
    message: "بسته‌شدن در",
    description: "Badge before an account's future close date",
  },
  "page.accounts.noAccountsFound": {
    message: "هیچ حسابی یافت نشد",
    description: "Empty state title when no accounts exist or match filters",
  },
  "page.accounts.searchAccounts": {
    message: "جستجوی حساب‌ها...",
    description: "Placeholder text for accounts search input",
  },
  "page.accounts.type": {
    message: "نوع",
    description: "Table column header for type",
  },
  "page.commodities.commodities": {
    message: "کالاها و ارزها",
    description: "Commodities/currencies view in ledger",
  },
  "page.documents.documents": {
    message: "اسناد",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "نام فایل",
    description: "Table column header for filename",
  },
  "page.errors.errors": {
    message: "خطاها",
    description: "Errors in ledger file parsing",
  },
  "page.errors.line": {
    message: "خط",
    description: "Table column header for line number",
  },
  "page.events.events": {
    message: "رویدادها",
    description: "Events in the ledger",
  },
  "page.holdings.holdings": {
    message: "دارایی‌های نگهداری شده",
    description: "Holdings/investments view in ledger",
  },
  "page.statistics.statistics": {
    message: "آمار",
    description: "Statistics about the ledger",
  },
  "page.settings.makePublicTitle": {
    message: "این دفتر عمومی شود؟",
    description:
      "Title of the confirmation before a private ledger becomes public",
  },
  "page.settings.makePublicDescription": {
    message:
      "هر کسی که پیوند را داشته باشد، و موتورهای جستجو، می‌توانند تراکنش‌ها، مانده‌ها، فایل‌ها و تاریخچهٔ کامل تغییرات این دفتر را ببینند، از جمله هر نسخهٔ پیشین هر فایل و نام و ایمیل نویسندهٔ هر تغییر.",
    description: "What becomes visible when a private ledger is made public",
  },
  "page.settings.makePublic": {
    message: "عمومی کن",
    description: "Button that confirms making a private ledger public",
  },

  "common.earlierSaveTitle": {
    message: "این ثبت ممکن است از ذخیرهٔ پیشین در دفتر شما باشد",
    description:
      "Title of the question in New Entry when the entry was not saved, because an earlier save of it, perhaps with other content, got no answer and may be in the ledger",
  },
  "common.earlierSaveDescription": {
    message:
      "این بار چیزی ذخیره نشد. اگر دفتر روزنامه این ثبت را نشان می‌دهد، آن را همان‌جا اصلاح کنید. اگر نشان نمی‌دهد، یک دقیقهٔ دیگر دوباره ذخیره کنید یا آن را به‌عنوان ثبتی دیگر ذخیره کنید.",
    description:
      "Follows common.earlierSaveTitle. The link common.earlierSaveJournal and the button common.saveAsAnother follow; the form's own button saves again",
  },
  "common.earlierSaveJournal": {
    message: "مشاهده دفتر روزنامه",
    description:
      "Link in the question of common.earlierSaveTitle that opens the Journal on the day of that earlier save, in a new tab",
  },
  "common.saveAsAnother": {
    message: "ذخیره به‌عنوان ثبتی دیگر",
    description:
      "Button that saves the entry as one of its own, next to the earlier one",
  },
};

export default faCommon;
