import skDashboardPage from "../pages/dashboard-page/locales/sk";
import skGalleryPage from "../pages/gallery-page/locales/sk";
import skWelcomePage from "../pages/welcome-page/locales/sk";
import { buildLedgerFormTranslations } from "../ledger-form-translations";

export type { TranslationEntry } from "../pages/dashboard-page/locales/sk";

const skLedgerList = {
  ...skDashboardPage,
  ...skGalleryPage,
  ...skWelcomePage,
  ...buildLedgerFormTranslations({
    "page.dashboard.ledgerTemplate": "Šablóna",
    "page.dashboard.starterTemplate": "Úvodná šablóna",
    "page.dashboard.starterTemplateDescription":
      "Prázdne knihy so štandardnou účtovnou osnovou.",
    "page.dashboard.sampleTemplate": "Vzorová účtovná kniha",
    "page.dashboard.sampleTemplateDescription":
      "Podrobná viac-súborová účtovná kniha s realistickou vzorovou aktivitou.",
    "page.dashboard.ledgerCurrency": "Mena",
    "page.dashboard.ledgerCurrencyDescription":
      "Mena, v ktorej kniha vykazuje. Účty môžu obsahovať aj iné meny.",
    "page.dashboard.ledgerCurrencyInvalid": "Vyberte menu zo zoznamu.",
  }),
};

export default skLedgerList;
