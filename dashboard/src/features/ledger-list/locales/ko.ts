import koDashboardPage from "../pages/dashboard-page/locales/ko";
import koGalleryPage from "../pages/gallery-page/locales/ko";
import koWelcomePage from "../pages/welcome-page/locales/ko";
import { buildLedgerFormTranslations } from "../ledger-form-translations";

export type { TranslationEntry } from "../pages/dashboard-page/locales/ko";

const koLedgerList = {
  ...koDashboardPage,
  ...koGalleryPage,
  ...koWelcomePage,
  ...buildLedgerFormTranslations({
    "page.dashboard.ledgerTemplate": "템플릿",
    "page.dashboard.starterTemplate": "시작 템플릿",
    "page.dashboard.starterTemplateDescription":
      "표준 계정과목표를 갖춘 빈 장부입니다.",
    "page.dashboard.sampleTemplate": "샘플 원장",
    "page.dashboard.sampleTemplateDescription":
      "현실적인 샘플 활동이 포함된 상세한 다중 파일 원장입니다.",
    "page.dashboard.ledgerCurrency": "통화",
    "page.dashboard.ledgerCurrencyDescription":
      "장부 보고에 사용하는 통화입니다. 계정에는 다른 통화도 담을 수 있습니다.",
    "page.dashboard.ledgerCurrencyInvalid": "목록에서 통화를 선택하세요.",
  }),
};

export default koLedgerList;
