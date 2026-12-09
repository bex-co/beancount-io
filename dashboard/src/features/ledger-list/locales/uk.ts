import ukDashboardPage from "../pages/dashboard-page/locales/uk";
import ukGalleryPage from "../pages/gallery-page/locales/uk";
import ukWelcomePage from "../pages/welcome-page/locales/uk";
import { buildLedgerFormTranslations } from "../ledger-form-translations";

export type { TranslationEntry } from "../pages/dashboard-page/locales/uk";

const ukLedgerList = {
  ...ukDashboardPage,
  ...ukGalleryPage,
  ...ukWelcomePage,
  ...buildLedgerFormTranslations({
    "page.dashboard.ledgerTemplate": "Шаблон",
    "page.dashboard.starterTemplate": "Початковий шаблон",
    "page.dashboard.starterTemplateDescription":
      "Порожні книги зі стандартним планом рахунків.",
    "page.dashboard.sampleTemplate": "Приклад книги",
    "page.dashboard.sampleTemplateDescription":
      "Докладна книга з кількох файлів із реалістичними прикладами операцій.",
    "page.dashboard.ledgerCurrency": "Валюта",
    "page.dashboard.ledgerCurrencyDescription":
      "Валюта, у якій звітує книга. Рахунки можуть містити й інші валюти.",
    "page.dashboard.ledgerCurrencyInvalid": "Виберіть валюту зі списку.",
  }),
};

export default ukLedgerList;
