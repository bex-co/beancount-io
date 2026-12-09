import { buildDashboardTranslations } from "../dashboard-translations";
import { buildEmptyLedgerOverviewTranslations } from "../empty-ledger-translations";

export interface TranslationEntry {
  message: string;
  description: string;
}

const faOverview: Record<string, TranslationEntry> = {
  "page.overview.periodInProgress": {
    message: "در جریان",
    description:
      "Tooltip note on the Income vs Expenses chart for the current month, which has not ended yet",
  },
  "page.overview.chartFlows": {
    message: "جریان‌ها",
    description: "Disclosure label for the cash flow Sankey links table",
  },
  "page.overview.netWorthByMonth": {
    message: "دارایی خالص به تفکیک ماه",
    description:
      "Caption of the Net Worth card's table view, one row per month",
  },
  "page.overview.netWorthMonth": {
    message: "ماه",
    description: "Column header for the month in the Net Worth table view",
  },
  ...buildDashboardTranslations({
    accountsDescriptionAt: "مانده‌های دارایی و بدهی در {date}",
    accountsDescriptionPeriodEnd:
      "مانده‌های دارایی و بدهی در پایان دورهٔ انتخاب‌شده",
    viewPeriodBalanceSheet: "باز کردن ترازنامهٔ این دوره",
    allWidgetsHidden:
      "همه بخش‌های داشبورد پنهان هستند. برای بازگرداندن یک بخش، داشبورد را سفارشی کنید.",
    chartView: "نمایش نمودار",
    costBasis: "بهای تمام شده {amount}",
    customize: "سفارشی‌سازی",
    customizeDescription:
      "بخش‌های قابل نمایش و ترتیب آن‌ها را برای این دفتر انتخاب کنید.",
    financialPosition: "وضعیت مالی",
    fromPreviousMonth: "نسبت به ماه قبل",
    ledgerNotes: "یادداشت‌های دفتر",
    moneyIn: "ورودی پول",
    moneyMovement: "گردش پول",
    moneyOut: "خروجی پول",
    moveDown: "انتقال به پایین",
    moveUp: "انتقال به بالا",
    noMovement: "در این دوره گردش پولی وجود ندارد.",
    nothingOwed: "بدون بدهی",
    moreAccounts_one: "{count} حساب دیگر",
    moreAccounts_other: "{count} حساب دیگر",
    noRecentActivity: "هیچ تراکنش اخیر با فیلترهای فعلی مطابقت ندارد.",
    recentActivity: "فعالیت اخیر",
    recentActivityError: "تراکنش‌های اخیر بارگیری نشدند.",
    resetLayout: "بازنشانی چیدمان",
    showWidget: "نمایش بخش",
    tableView: "نمایش جدول",
    topSources: "منابع اصلی",
    topSpending: "بیشترین هزینه‌ها",
    unrealized: "سود و زیان تحقق‌نیافته {amount}",
    atCostCount_one: "{count} به بهای تمام‌شده (بدون قیمت)",
    atCostCount_other: "{count} به بهای تمام‌شده (بدون قیمت)",
    holdingPrice: "قیمت {date}",
    livePrice: "قیمت زنده",
    noPrice: "بدون قیمت",
    notInTotalCount_one: "{count} خارج از جمع کل",
    notInTotalCount_other: "{count} خارج از جمع کل",
    notInTotalTag: "خارج از جمع",
    atCostTag: "به بهای تمام شده",
    priceNotUpdated: "به‌روز نشده",
    pricesNotUpdated_one: "{count} قیمت از {date} به‌روز نشده است",
    pricesNotUpdated_other: "{count} قیمت از {date} به‌روز نشده است",
    updatePrices: "به‌روزرسانی قیمت‌ها",
    valuationDetails: "جزئیات ارزش‌گذاری",
    valuedAtMarket: "به ارزش بازار",
    viewAll: "نمایش همه",
    viewAllAccounts: "نمایش همه حساب‌ها",
    dataThrough: "تا {date}",
    shownMonth: "ماه نمایش‌داده‌شده",
    lastEntry: "آخرین ثبت {date} ({ago})",
    readMore: "ادامه مطلب",
    monthsAverage_one: "ماه قبل",
    monthsAverage_other: "میانگین {count} ماه",
    aboveAverage: "{percent} بیشتر",
    belowAverage: "{percent} کمتر",
  }),
  ...buildEmptyLedgerOverviewTranslations({
    "page.overview.emptyLedgerTitle": "دفتر کل خود را راه‌اندازی کنید",
    "page.overview.emptyLedgerDescription":
      "با یک حساب شروع کنید و سپس نخستین ثبت را اضافه کنید.",
    "page.overview.emptyLedgerReadOnlyTitle": "دفتر کل خالی",
    "page.overview.emptyLedgerReadOnlyDescription":
      "این دفتر کل هنوز فعالیتی ندارد. می‌توانید حساب‌ها، دفتر روزنامه یا فایل منبع را ببینید.",
    "page.overview.emptyLedgerOpenAccountStep": "یک حساب باز کنید",
    "page.overview.emptyLedgerOpenAccountDescription":
      "حسابی را بسازید که برای نخستین تراکنش استفاده می‌کنید.",
    "page.overview.emptyLedgerOpenAccountAction": "باز کردن حساب",
    "page.overview.emptyLedgerAddEntryStep": "نخستین ثبت را اضافه کنید",
    "page.overview.emptyLedgerAddEntryDescription":
      "یک تراکنش در دفتر روزنامه ثبت کنید یا فایل Beancount را مستقیماً ویرایش کنید.",
    "page.overview.emptyLedgerAddEntryAction": "افزودن نخستین ثبت",
    "page.overview.emptyLedgerEditFileAction": "ویرایش فایل دفتر کل",
    "page.overview.filteredEmptyTitle": "هیچ فعالیتی برای فیلترهای فعلی نیست",
    "page.overview.filteredEmptyDescription":
      "هیچ چیزی با زمان، حساب یا عبارت انتخاب‌شده هم‌خوانی ندارد. فیلترها را پاک کنید تا نمای کامل را ببینید.",
  }),
  "page.overview.cashFlow": {
    message: "جریان نقدینگی",
    description: "Title for cash flow section",
  },
  "page.overview.loading": {
    message: "در حال بارگذاری داده‌های خلاصه…",
    description: "Loading message for overview data",
  },
  "page.overview.cashFlowRolesPending": {
    message: "در حال بارگذاری نقش حساب‌ها…",
    description:
      "Pending state shown in the cash flow chart while account metadata (cash-flow-role declarations) is still loading",
  },
  "page.overview.cashFlowSavings": {
    message: "به موجودی نقد",
    description:
      "Cash flow chart destination for what the period took in (income, borrowing, sales) beyond what it paid out, which stays as cash on hand; not a ledger account, and not the same as income less spending",
  },
  "page.overview.cashFlowShortfall": {
    message: "از موجودی نقد",
    description:
      "Cash flow chart source for what the period paid out (spending, investing, repaying debt) beyond what came in, drawn from cash already on hand; not a ledger account",
  },
  "page.overview.chartUnitScope": {
    message:
      "مبالغ به {unit} نمایش داده می‌شوند. موجودی‌های {others} گنجانده نشده‌اند.",
    description:
      "Note under an overview chart when the ledger holds balances in more than one unit. {unit} is the unit the chart is drawn in; {others} is a comma-separated list of the units it leaves out.",
  },
  "page.overview.chartUnitShown": {
    message: "مبالغ به {unit} نمایش داده می‌شوند.",
    description:
      "Note under a statement's hierarchy chart that holds no balance in the page's main currency, so it is drawn in another unit the section does hold. {unit} is that unit, such as IRAUSD or EUR.",
  },
  "page.overview.starButton.star": {
    message: "ستاره",
    description: "Button label to star a ledger",
  },
  "page.overview.starButton.starred": {
    message: "ستاره‌دار",
    description: "Button label indicating the ledger is starred",
  },
};

export default faOverview;
