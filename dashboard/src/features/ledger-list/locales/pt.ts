import ptDashboardPage from "../pages/dashboard-page/locales/pt";
import ptGalleryPage from "../pages/gallery-page/locales/pt";
import ptWelcomePage from "../pages/welcome-page/locales/pt";
import { buildLedgerFormTranslations } from "../ledger-form-translations";

export type { TranslationEntry } from "../pages/dashboard-page/locales/pt";

const ptLedgerList = {
  ...ptDashboardPage,
  ...ptGalleryPage,
  ...ptWelcomePage,
  ...buildLedgerFormTranslations({
    "page.dashboard.ledgerTemplate": "Modelo",
    "page.dashboard.starterTemplate": "Modelo inicial",
    "page.dashboard.starterTemplateDescription":
      "Livros vazios com um plano de contas padrão.",
    "page.dashboard.sampleTemplate": "Livro-razão de exemplo",
    "page.dashboard.sampleTemplateDescription":
      "Um livro-razão detalhado com vários arquivos e atividade de exemplo realista.",
    "page.dashboard.ledgerCurrency": "Moeda",
    "page.dashboard.ledgerCurrencyDescription":
      "A moeda em que seus livros são apresentados. As contas podem conter outras moedas.",
    "page.dashboard.ledgerCurrencyInvalid": "Escolha uma moeda da lista.",
  }),
};

export default ptLedgerList;
