import caDashboardPage from "../pages/dashboard-page/locales/ca";
import caGalleryPage from "../pages/gallery-page/locales/ca";
import caWelcomePage from "../pages/welcome-page/locales/ca";
import { buildLedgerFormTranslations } from "../ledger-form-translations";

export type { TranslationEntry } from "../pages/dashboard-page/locales/ca";

const caLedgerList = {
  ...caDashboardPage,
  ...caGalleryPage,
  ...caWelcomePage,
  ...buildLedgerFormTranslations({
    "page.dashboard.ledgerTemplate": "Plantilla",
    "page.dashboard.starterTemplate": "Plantilla inicial",
    "page.dashboard.starterTemplateDescription":
      "Llibres buits amb un pla de comptes estàndard.",
    "page.dashboard.sampleTemplate": "Llibre d'exemple",
    "page.dashboard.sampleTemplateDescription":
      "Un llibre detallat de diversos fitxers amb activitat d'exemple realista.",
    "page.dashboard.ledgerCurrency": "Moneda",
    "page.dashboard.ledgerCurrencyDescription":
      "La moneda en què es presenten els llibres. Els comptes poden contenir altres monedes.",
    "page.dashboard.ledgerCurrencyInvalid": "Trieu una moneda de la llista.",
  }),
};

export default caLedgerList;
