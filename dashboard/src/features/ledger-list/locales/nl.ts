import nlDashboardPage from "../pages/dashboard-page/locales/nl";
import nlGalleryPage from "../pages/gallery-page/locales/nl";
import nlWelcomePage from "../pages/welcome-page/locales/nl";
import { buildLedgerFormTranslations } from "../ledger-form-translations";

export type { TranslationEntry } from "../pages/dashboard-page/locales/nl";

const nlLedgerList = {
  ...nlDashboardPage,
  ...nlGalleryPage,
  ...nlWelcomePage,
  ...buildLedgerFormTranslations({
    "page.dashboard.ledgerTemplate": "Sjabloon",
    "page.dashboard.starterTemplate": "Startsjabloon",
    "page.dashboard.starterTemplateDescription":
      "Lege boeken met een standaard rekeningschema.",
    "page.dashboard.sampleTemplate": "Voorbeeldgrootboek",
    "page.dashboard.sampleTemplateDescription":
      "Een gedetailleerd grootboek met meerdere bestanden en realistische voorbeeldactiviteit.",
    "page.dashboard.ledgerCurrency": "Valuta",
    "page.dashboard.ledgerCurrencyDescription":
      "De valuta waarin je boeken rapporteren. Rekeningen kunnen ook andere valuta bevatten.",
    "page.dashboard.ledgerCurrencyInvalid": "Kies een valuta uit de lijst.",
  }),
};

export default nlLedgerList;
