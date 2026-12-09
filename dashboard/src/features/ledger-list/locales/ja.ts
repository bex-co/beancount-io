import jaDashboardPage from "../pages/dashboard-page/locales/ja";
import jaGalleryPage from "../pages/gallery-page/locales/ja";
import jaWelcomePage from "../pages/welcome-page/locales/ja";
import { buildLedgerFormTranslations } from "../ledger-form-translations";

export type { TranslationEntry } from "../pages/dashboard-page/locales/ja";

const jaLedgerList = {
  ...jaDashboardPage,
  ...jaGalleryPage,
  ...jaWelcomePage,
  ...buildLedgerFormTranslations({
    "page.dashboard.ledgerTemplate": "テンプレート",
    "page.dashboard.starterTemplate": "スターターテンプレート",
    "page.dashboard.starterTemplateDescription":
      "標準の勘定科目表を持つ空の帳簿です。",
    "page.dashboard.sampleTemplate": "サンプル元帳",
    "page.dashboard.sampleTemplateDescription":
      "現実的なサンプル取引を含む詳細な複数ファイルの元帳です。",
    "page.dashboard.ledgerCurrency": "通貨",
    "page.dashboard.ledgerCurrencyDescription":
      "帳簿のレポートに使う通貨です。勘定科目では他の通貨も使えます。",
    "page.dashboard.ledgerCurrencyInvalid": "一覧から通貨を選んでください。",
  }),
};

export default jaLedgerList;
