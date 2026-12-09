import ruDashboardPage from "../pages/dashboard-page/locales/ru";
import ruGalleryPage from "../pages/gallery-page/locales/ru";
import ruWelcomePage from "../pages/welcome-page/locales/ru";
import { buildLedgerFormTranslations } from "../ledger-form-translations";

export type { TranslationEntry } from "../pages/dashboard-page/locales/ru";

const ruLedgerList = {
  ...ruDashboardPage,
  ...ruGalleryPage,
  ...ruWelcomePage,
  ...buildLedgerFormTranslations({
    "page.dashboard.ledgerTemplate": "Шаблон",
    "page.dashboard.starterTemplate": "Начальный шаблон",
    "page.dashboard.starterTemplateDescription":
      "Пустые книги со стандартным планом счетов.",
    "page.dashboard.sampleTemplate": "Пример книги",
    "page.dashboard.sampleTemplateDescription":
      "Подробная книга из нескольких файлов с реалистичными примерами операций.",
    "page.dashboard.ledgerCurrency": "Валюта",
    "page.dashboard.ledgerCurrencyDescription":
      "Валюта, в которой ведётся отчётность книги. Счета могут содержать и другие валюты.",
    "page.dashboard.ledgerCurrencyInvalid": "Выберите валюту из списка.",
  }),
};

export default ruLedgerList;
