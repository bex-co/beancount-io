import esDashboardPage from "../pages/dashboard-page/locales/es";
import esGalleryPage from "../pages/gallery-page/locales/es";
import esWelcomePage from "../pages/welcome-page/locales/es";
import { buildLedgerFormTranslations } from "../ledger-form-translations";

export type { TranslationEntry } from "../pages/dashboard-page/locales/es";

const esLedgerList = {
  ...esDashboardPage,
  ...esGalleryPage,
  ...esWelcomePage,
  ...buildLedgerFormTranslations({
    "page.dashboard.ledgerTemplate": "Plantilla",
    "page.dashboard.starterTemplate": "Plantilla inicial",
    "page.dashboard.starterTemplateDescription":
      "Libros vacíos con un plan de cuentas estándar.",
    "page.dashboard.sampleTemplate": "Libro mayor de muestra",
    "page.dashboard.sampleTemplateDescription":
      "Un libro detallado con varios archivos y actividad de ejemplo realista.",
    "page.dashboard.ledgerCurrency": "Moneda",
    "page.dashboard.ledgerCurrencyDescription":
      "La moneda en la que se presentan tus libros. Las cuentas pueden contener otras monedas.",
    "page.dashboard.ledgerCurrencyInvalid": "Elige una moneda de la lista.",
  }),
};

export default esLedgerList;
