import frDashboardPage from "../pages/dashboard-page/locales/fr";
import frGalleryPage from "../pages/gallery-page/locales/fr";
import frWelcomePage from "../pages/welcome-page/locales/fr";
import { buildLedgerFormTranslations } from "../ledger-form-translations";

export type { TranslationEntry } from "../pages/dashboard-page/locales/fr";

const frLedgerList = {
  ...frDashboardPage,
  ...frGalleryPage,
  ...frWelcomePage,
  ...buildLedgerFormTranslations({
    "page.dashboard.ledgerTemplate": "Modèle",
    "page.dashboard.starterTemplate": "Modèle de démarrage",
    "page.dashboard.starterTemplateDescription":
      "Livres vides avec un plan comptable standard.",
    "page.dashboard.sampleTemplate": "Grand livre d’exemple",
    "page.dashboard.sampleTemplateDescription":
      "Un grand livre détaillé à plusieurs fichiers avec une activité d’exemple réaliste.",
    "page.dashboard.ledgerCurrency": "Devise",
    "page.dashboard.ledgerCurrencyDescription":
      "La devise dans laquelle vos livres sont présentés. Les comptes peuvent contenir d'autres devises.",
    "page.dashboard.ledgerCurrencyInvalid":
      "Choisissez une devise dans la liste.",
  }),
};

export default frLedgerList;
