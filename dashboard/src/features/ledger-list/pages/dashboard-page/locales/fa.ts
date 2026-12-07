export interface TranslationEntry {
  message: string;
  description: string;
}

const faDashboardPage: Record<string, TranslationEntry> = {
  "page.dashboard.createLedger": {
    message: "ایجاد دفتر",
    description: "Button to create new ledger",
  },
  "page.dashboard.createNewLedger": {
    message: "ایجاد دفتر جدید",
    description: "Dialog title for creating ledger",
  },
  "page.dashboard.createNewLedgerDescription": {
    message:
      "یک دفتر Beancount جدید ایجاد کنید تا مدیریت امور مالی خود را آغاز کنید.",
    description: "Description in create ledger dialog",
  },
  "page.dashboard.dashboard": {
    message: "داشبورد",
    description: "Dashboard page title shown in sidebar header",
  },
  "page.dashboard.goToDashboard": {
    message: "رفتن به داشبورد",
    description:
      "Aria label for the home/logo button navigating to the dashboard",
  },
  "page.dashboard.deleteLedger": {
    message: "حذف دفتر",
    description: "Button tooltip or action for deleting ledger",
  },
  "page.dashboard.deleteLedgerConfirm": {
    message:
      'آیا مطمئن هستید که می‌خواهید "{name}" را حذف کنید؟ این عملیات قابل بازگشت نیست.',
    description:
      "Confirmation message for ledger deletion (contains {name} placeholder)",
  },
  "page.dashboard.deleting": {
    message: "در حال حذف...",
    description: "Button state while deleting",
  },
  "page.dashboard.descriptionOptional": {
    message: "توضیحات (اختیاری)",
    description: "Description field label with optional indicator",
  },
  "page.dashboard.editLedger": {
    message: "ویرایش دفتر",
    description: "Button tooltip for editing ledger",
  },
  "page.dashboard.editLedgerSettings": {
    message: "ویرایش تنظیمات دفتر",
    description: "Dialog title for editing ledger",
  },
  "page.dashboard.enterDescription": {
    message: "توضیحات را وارد کنید",
    description: "Placeholder for description input",
  },
  "page.dashboard.enterLedgerName": {
    message: "نام دفتر را وارد کنید",
    description: "Placeholder for ledger name input",
  },
  "page.dashboard.failedToLoadLedgers": {
    message: "بارگذاری دفاتر ناموفق بود",
    description: "Error title when ledgers fail to load",
  },
  "page.dashboard.feedError": {
    message: "بارگذاری خوراک ناموفق بود",
    description: "Error message when feed fails to load",
  },
  "page.dashboard.ledgerCreatedSuccess": {
    message: "دفتر با موفقیت ایجاد شد",
    description: "Toast notification when ledger created",
  },
  "page.dashboard.ledgerDeletedSuccess": {
    message: "دفتر با موفقیت حذف شد",
    description: "Toast notification when ledger deleted",
  },
  "page.dashboard.ledgerLimitReached": {
    message:
      "شما به محدودیت دفتر کل خود رسیده‌اید. برای ایجاد دفاتر کل بیشتر ارتقا دهید.",
    description: "Tooltip shown when save button is disabled due to limit",
  },
  "page.dashboard.ledgerName": {
    message: "نام دفتر",
    description: "Form label for ledger name field",
  },
  "page.dashboard.ledgerSettingsFor": {
    message: "تنظیمات {ledger}",
    description:
      "Accessible name and tooltip for a ledger's settings menu; {ledger} is its displayed name",
  },
  "page.dashboard.ledgerUpdatedSuccess": {
    message: "دفتر با موفقیت به‌روزرسانی شد",
    description: "Toast notification when ledger updated",
  },
  "page.dashboard.loadingLedgers": {
    message: "در حال بارگذاری دفاتر...",
    description: "Message shown while loading ledgers",
  },
  "page.dashboard.manageLedgers": {
    message: "مدیریت دفاتر Beancount خود",
    description: "Description of ledger management",
  },
  "page.dashboard.nameInvalid": {
    message:
      "دست‌کم یک حرف لاتین (A–Z) یا یک رقم به کار ببرید: نام به نشانی وب دفتر تبدیل می‌شود.",
    description: "Validation error when name contains only special characters",
  },
  "page.dashboard.nameMaxLength": {
    message: "نام در نشانی وب حداکثر می‌تواند ۱۰۰ نویسه داشته باشد",
    description: "Validation error when name exceeds limit",
  },
  "page.dashboard.descriptionMaxLength": {
    message: "توضیحات حداکثر می‌تواند ۲۰۴۸ نویسه داشته باشد.",
    description:
      "Form validation for a ledger description past the service's 2048-character limit",
  },
  "page.dashboard.nameRequired": {
    message: "نام الزامی است",
    description: "Validation error when name is missing",
  },
  "page.dashboard.noLedgersFound": {
    message: "دفتری یافت نشد",
    description: "Message when user has no ledgers",
  },
  "page.dashboard.noLedgersDescription": {
    message:
      "اولین دفتر خود را ایجاد کنید تا پیگیری امور مالی خود را آغاز کنید.",
    description:
      "Empty state description prompting the user to create their first ledger",
  },
  "page.dashboard.private": {
    message: "خصوصی",
    description: "Privacy status: private/not public",
  },
  "page.dashboard.privateAccess": {
    message: "فقط شما و همکاران می‌توانند دسترسی داشته باشند",
    description: "Description of private access level",
  },
  "page.dashboard.public": {
    message: "عمومی",
    description: "Privacy status: public/visible to all",
  },
  "page.dashboard.publicWarning": {
    message: "هر کسی با داشتن لینک می‌تواند داده‌های مالی شما را مشاهده کند",
    description: "Warning about public access level",
  },
  "page.dashboard.repositoryName": {
    message: "نام مخزن",
    description: "Label for the slugified repository name preview",
  },
  "page.dashboard.retry": {
    message: "تلاش مجدد",
    description: "Button to retry failed operation",
  },
  "page.dashboard.searchLedgers": {
    message: "جستجوی دفاتر...",
    description: "Placeholder for ledger search input",
  },
  "page.dashboard.selectLedger": {
    message: "انتخاب دفتر",
    description: "Accessible name for the ledger selection dialog",
  },
  "page.dashboard.ledgerList": {
    message: "دفاتر",
    description:
      "Accessible name of the list of ledgers under the ledger switcher's search field",
  },
  "page.dashboard.switchLedgerFrom": {
    message: "{ledger} — تغییر دفتر",
    description:
      "Accessible name for the ledger switcher, starting with the visible ledger name ({ledger})",
  },
  "page.dashboard.showMore": {
    message: "نمایش بیشتر",
    description: "Button text to load more feed items",
  },
  "page.dashboard.updateLedgerDetails": {
    message: "جزئیات دفتر خود را به‌روزرسانی کنید.",
    description: "Description in edit ledger dialog",
  },
  "page.dashboard.yourLedgers": {
    message: "دفاتر شما",
    description: "Section title for user's ledgers list",
  },
  "page.dashboard.goToAccount": {
    message: "برو به حساب {owner}",
    description: "Tooltip for navigating to owner's account page",
  },
  "page.dashboard.activity": {
    message: "فعالیت",
    description:
      "Heading of the user's ledger activity feed on the dashboard home",
  },
  "page.dashboard.activityEmpty": {
    message: "تغییرات دفترهای شما اینجا نمایش داده می‌شود.",
    description:
      "Empty state of the activity feed when the user has no ledger commits yet",
  },
  "page.dashboard.activityDescription": {
    message: "تغییرات در همه دفترهایی که می‌بینید",
    description: "Description under the Activity heading on the dashboard home",
  },
  "page.dashboard.activityRefreshFailed": {
    message:
      "فعالیت به‌روز نشد. فعالیتی که پیش‌تر بارگیری شده بود نمایش داده می‌شود.",
    description:
      "Notice above the activity cards when refreshing them failed; the cards shown are from an earlier load",
  },
};

export default faDashboardPage;
