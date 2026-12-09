import zhDashboardPage from "../pages/dashboard-page/locales/zh";
import zhGalleryPage from "../pages/gallery-page/locales/zh";
import zhWelcomePage from "../pages/welcome-page/locales/zh";
import { buildLedgerFormTranslations } from "../ledger-form-translations";

export type { TranslationEntry } from "../pages/dashboard-page/locales/zh";

const zhLedgerList = {
  ...zhDashboardPage,
  ...zhGalleryPage,
  ...zhWelcomePage,
  ...buildLedgerFormTranslations({
    "page.dashboard.ledgerTemplate": "模板",
    "page.dashboard.starterTemplate": "入门模板",
    "page.dashboard.starterTemplateDescription": "带有标准科目表的空白账簿。",
    "page.dashboard.sampleTemplate": "示例账本",
    "page.dashboard.sampleTemplateDescription":
      "包含逼真示例活动的详细多文件账本。",
    "page.dashboard.ledgerCurrency": "货币",
    "page.dashboard.ledgerCurrencyDescription":
      "账本报表使用的货币。账户仍可持有其他货币。",
    "page.dashboard.ledgerCurrencyInvalid": "请从列表中选择货币。",
  }),
};

export default zhLedgerList;
