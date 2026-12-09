import faDashboardPage from "../pages/dashboard-page/locales/fa";
import faGalleryPage from "../pages/gallery-page/locales/fa";
import faWelcomePage from "../pages/welcome-page/locales/fa";
import { buildLedgerFormTranslations } from "../ledger-form-translations";

export type { TranslationEntry } from "../pages/dashboard-page/locales/fa";

const faLedgerList = {
  ...faDashboardPage,
  ...faGalleryPage,
  ...faWelcomePage,
  ...buildLedgerFormTranslations({
    "page.dashboard.ledgerTemplate": "الگو",
    "page.dashboard.starterTemplate": "الگوی شروع",
    "page.dashboard.starterTemplateDescription":
      "دفترهای خالی با یک نمودار حساب استاندارد.",
    "page.dashboard.sampleTemplate": "دفتر نمونه",
    "page.dashboard.sampleTemplateDescription":
      "یک دفتر تفصیلی چندفایلی با فعالیت نمونه واقع‌گرایانه.",
    "page.dashboard.ledgerCurrency": "ارز",
    "page.dashboard.ledgerCurrencyDescription":
      "ارزی که گزارش‌های دفتر با آن نمایش داده می‌شود. حساب‌ها همچنان می‌توانند ارزهای دیگری داشته باشند.",
    "page.dashboard.ledgerCurrencyInvalid": "یک ارز از فهرست انتخاب کنید.",
  }),
};

export default faLedgerList;
