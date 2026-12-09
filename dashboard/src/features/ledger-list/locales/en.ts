import enDashboardPage from "../pages/dashboard-page/locales/en";
import enGalleryPage from "../pages/gallery-page/locales/en";
import enWelcomePage from "../pages/welcome-page/locales/en";
import { buildLedgerFormTranslations } from "../ledger-form-translations";

export type { TranslationEntry } from "../pages/dashboard-page/locales/en";

const enLedgerList = {
  ...enDashboardPage,
  ...enGalleryPage,
  ...enWelcomePage,
  ...buildLedgerFormTranslations({
    "page.dashboard.ledgerTemplate": "Template",
    "page.dashboard.starterTemplate": "Starter template",
    "page.dashboard.starterTemplateDescription":
      "Empty books with a standard chart of accounts.",
    "page.dashboard.sampleTemplate": "Sample ledger",
    "page.dashboard.sampleTemplateDescription":
      "A detailed multi-file ledger with realistic sample activity.",
    "page.dashboard.ledgerCurrency": "Currency",
    "page.dashboard.ledgerCurrencyDescription":
      "The currency your books report in. Accounts can still hold other currencies.",
    "page.dashboard.ledgerCurrencyInvalid": "Choose a currency from the list.",
  }),
};

export default enLedgerList;
