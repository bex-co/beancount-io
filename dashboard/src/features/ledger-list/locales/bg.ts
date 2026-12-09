import bgDashboardPage from "../pages/dashboard-page/locales/bg";
import bgGalleryPage from "../pages/gallery-page/locales/bg";
import bgWelcomePage from "../pages/welcome-page/locales/bg";
import { buildLedgerFormTranslations } from "../ledger-form-translations";

export type { TranslationEntry } from "../pages/dashboard-page/locales/bg";

const bgLedgerList = {
  ...bgDashboardPage,
  ...bgGalleryPage,
  ...bgWelcomePage,
  ...buildLedgerFormTranslations({
    "page.dashboard.ledgerTemplate": "Шаблон",
    "page.dashboard.starterTemplate": "Начален шаблон",
    "page.dashboard.starterTemplateDescription":
      "Празни книги със стандартен сметкоплан.",
    "page.dashboard.sampleTemplate": "Примерна книга",
    "page.dashboard.sampleTemplateDescription":
      "Подробна книга с няколко файла и реалистична примерна активност.",
    "page.dashboard.ledgerCurrency": "Валута",
    "page.dashboard.ledgerCurrencyDescription":
      "Валутата, в която се отчитат книгите. Сметките могат да съдържат и други валути.",
    "page.dashboard.ledgerCurrencyInvalid": "Изберете валута от списъка.",
  }),
};

export default bgLedgerList;
