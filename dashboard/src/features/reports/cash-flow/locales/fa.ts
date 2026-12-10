export interface TranslationEntry {
  message: string;
  description: string;
}

const faCashFlow: Record<string, TranslationEntry> = {
  "page.cashFlow.accountClosed": {
    message: "بسته",
    description: "Status label for a closed cash account",
  },
  "page.cashFlow.accountColumn": {
    message: "حساب",
    description: "Column header for the cash account name",
  },
  "page.cashFlow.accountOpen": {
    message: "باز",
    description: "Status label for an open cash account",
  },
  "page.cashFlow.balanceColumn": {
    message: "موجودی",
    description: "Column header for the cash account balance",
  },
  "page.cashFlow.byActivity": {
    message: "بر اساس فعالیت",
    description: "Tab label for the per-activity cash flow chart",
  },
  "page.cashFlow.byActivityDescription": {
    message:
      "جریان‌های نقدی عملیاتی، سرمایه‌گذاری و تامین مالی {ledgerName} در هر بازه",
    description: "Description for the per-activity cash flow chart",
  },
  "page.cashFlow.cashAccountsDescription": {
    message:
      "حساب‌هایی که هنگام تهیه این صورت‌مالی به‌عنوان وجه نقد و معادل‌های آن در نظر گرفته شده‌اند.",
    description: "Description for the cash and equivalents status panel",
  },
  "page.cashFlow.cashAccountsTitle": {
    message: "وجه نقد و معادل‌های آن در این گزارش",
    description: "Title for the cash and equivalents status panel",
  },
  "page.cashFlow.classificationDocLink": {
    message: "نحوهٔ دسته‌بندی حساب‌ها",
    description:
      "Link text in the cash flow page header that opens the documentation on classifying accounts with cash-flow-role",
  },
  "page.cashFlow.closingCash": {
    message: "وجه نقد و معادل‌های آن در پایان دوره",
    description: "Label for the closing cash and cash equivalents balance",
  },
  "page.cashFlow.declaredRoleBadge": {
    message: "اعلام‌شده",
    description:
      "Marker shown next to cash-flow rows whose activity classification is declared in the ledger",
  },
  "page.cashFlow.declaredRoleTooltip": {
    message: "فعالیت با فراداده cash-flow-role در دفتر کل اعلام شده است",
    description:
      "Tooltip for the declared marker explaining the classification comes from cash-flow-role metadata in the ledger",
  },
  "page.cashFlow.financing": {
    message: "فعالیت‌های تامین مالی",
    description: "Section title for financing cash flows",
  },
  "page.cashFlow.hideClosedAccounts": {
    message: "پنهان کردن بسته‌ها",
    description: "Button label to hide closed cash accounts",
  },
  "page.cashFlow.investing": {
    message: "فعالیت‌های سرمایه‌گذاری",
    description: "Section title for investing cash flows",
  },
  "page.cashFlow.netCashFlow": {
    message: "جریان نقد خالص",
    description: "Tab label for the net cash flow chart",
  },
  "page.cashFlow.netCashFlowDescription": {
    message:
      "جریان نقد خالص {ledgerName} را به تفکیک ارز در طول زمان دنبال کنید",
    description: "Description for the net cash flow chart",
  },
  "page.cashFlow.netChangeInCash": {
    message: "تغییر خالص در وجه نقد و معادل‌های آن",
    description: "Label for the net change in cash and cash equivalents",
  },
  "page.cashFlow.netChangeDescription": {
    message:
      "وجه نقد و معادل‌های آن در ابتدا و پایان دوره برای {ledgerName} به همراه تغییر خالص طی دوره",
    description: "Description for the net change in cash summary card",
  },
  "page.cashFlow.netChangeWithRoundingDescription": {
    message:
      "وجه نقد و معادل‌های آن در ابتدا و پایان دوره برای {ledgerName} به همراه تغییر خالص طی دوره. اختلاف گردکردن، گردکردن بهای تمام‌شده‌ای است که Beancount در حد مجاز هر تراکنش می‌پذیرد: بخشی از تغییر خالص است، اما به هیچ فعالیتی تعلق ندارد.",
    description:
      "Description for the net change in cash summary card when it shows a rounding residual line: the cost rounding Beancount accepts in each transaction, which moved no cash and belongs to no operating, investing or financing activity",
  },
  "page.cashFlow.noCashAccounts": {
    message:
      "هیچ حسابی زیر {assets} نامی مانند {names} ندارد و هیچ‌کدام {role} را در دستور افتتاح خود اعلام نکرده است. {role} را زیر دستور افتتاح هر حساب بانکی یا کیف پول اضافه کنید.",
    description:
      'Cash flow empty state when the ledger has accounts but none counts as cash; {assets} is the ledger\'s own assets root name, {names} the account names the cash rule looks for (kept as written), and {role} the literal cash-flow-role: "cash" metadata line',
  },
  "page.cashFlow.noCashAccountsTitle": {
    message: "هیچ حسابی وجه نقد به شمار نمی‌آید",
    description:
      "Cash flow empty state title when no account in the ledger counts as cash",
  },
  "page.cashFlow.noData": {
    message: "هیچ داده جریان نقدینگی برای این دفتر یافت نشد.",
    description: "Empty state message for cash flow statement",
  },
  "page.cashFlow.noDataMatchFilters": {
    message: "با فیلترهای فعلی هیچ داده‌ای برای جریان نقدینگی یافت نشد.",
    description: "Empty cash flow statement when ledger filters are active",
  },
  "page.cashFlow.openingCash": {
    message: "وجه نقد و معادل‌های آن در ابتدای دوره",
    description: "Label for the opening cash and cash equivalents balance",
  },
  "page.cashFlow.operating": {
    message: "فعالیت‌های عملیاتی",
    description: "Section title for operating cash flows",
  },
  "page.cashFlow.pricedExchangeDescription": {
    message:
      "جریان نقدینگی هر مبلغ را به بهای تمام‌شده می‌خواند، اما در {exchanges} وجه نقد با یک نرخ به ارز دیگری تبدیل شده است، پس فعالیت‌ها نمی‌توانند تغییر وجه نقد را توضیح دهند. دوره دیگری را انتخاب کنید یا ترازنامه را ببینید. تا تطبیق صورت، خروجی گرفتن ممکن نیست.",
    description:
      "Refusal when the period holds an exchange of cash between currencies at a price; {exchanges} lists each such transaction as its ISO date and its narration in parentheses",
  },
  "page.cashFlow.reconciliationDescription": {
    message:
      "تبدیل یا فیلترهای انتخاب‌شده با گردش نقدی ثبت‌شده مطابقت ندارند. {atCost} را امتحان کنید یا فیلترهای گزارش را تغییر دهید. تا زمانی که گزارش تطبیق داده نشود، خروجی گرفتن امکان‌پذیر نیست.",
    description:
      "Recovery guidance when conversion or filtering prevents cash-flow reconciliation",
  },
  "page.cashFlow.reconciliationDescriptionAtCost": {
    message:
      "گردش‌های ثبت‌شده در این دوره با حساب‌های نقد به بهای تمام‌شده تطبیق نمی‌کنند. فیلترهای گزارش را تغییر دهید یا دفتر را از نظر خطا بررسی کنید. تا تطبیق صورت، خروجی گرفتن ممکن نیست.",
    description:
      "Recovery guidance when cash flow does not reconcile while At Cost is already selected",
  },
  "page.cashFlow.reconciliationTitle": {
    message: "جریان نقدی قابل تطبیق نیست",
    description: "Title for the unsupported cash-flow reconciliation state",
  },
  "page.cashFlow.showClosedAccounts": {
    message: "نمایش بسته‌ها",
    description: "Button label to reveal closed cash accounts",
  },
  "page.cashFlow.statusColumn": {
    message: "وضعیت",
    description: "Column header for the cash account open/closed status",
  },
  "page.cashFlow.unknownCashFlowRole": {
    message: "مقدار ناشناخته cash-flow-role، از مقدار پیش‌فرض استفاده می‌شود",
    description:
      "Note shown when an account's cash-flow-role metadata value is not a valid role and the default heuristic is used",
  },
};

export default faCashFlow;
