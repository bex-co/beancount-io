import deDashboardPage from "../pages/dashboard-page/locales/de";
import deGalleryPage from "../pages/gallery-page/locales/de";
import deWelcomePage from "../pages/welcome-page/locales/de";
import { buildLedgerFormTranslations } from "../ledger-form-translations";

export type { TranslationEntry } from "../pages/dashboard-page/locales/de";

const deLedgerList = {
  ...deDashboardPage,
  ...deGalleryPage,
  ...deWelcomePage,
  ...buildLedgerFormTranslations({
    "page.dashboard.ledgerTemplate": "Vorlage",
    "page.dashboard.starterTemplate": "Startvorlage",
    "page.dashboard.starterTemplateDescription":
      "Leere Bücher mit einem Standardkontenrahmen.",
    "page.dashboard.sampleTemplate": "Beispielhauptbuch",
    "page.dashboard.sampleTemplateDescription":
      "Ein detailliertes Hauptbuch mit mehreren Dateien und realistischen Beispieldaten.",
    "page.dashboard.ledgerCurrency": "Währung",
    "page.dashboard.ledgerCurrencyDescription":
      "Die Währung, in der Ihre Bücher berichten. Konten können weiterhin andere Währungen enthalten.",
    "page.dashboard.ledgerCurrencyInvalid":
      "Wählen Sie eine Währung aus der Liste.",
  }),
};

export default deLedgerList;
