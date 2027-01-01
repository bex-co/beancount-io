export interface TranslationEntry {
  message: string;
  description: string;
}

const koCommon: Record<string, TranslationEntry> = {
  "common.filteredTransactions_other": {
    message: "거래 {count}건 중 {shown}건",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.moreItemsLoaded_other": {
    message: "항목 {count}개를 더 불러왔습니다",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.noMoreResults": {
    message: "더 이상 결과가 없습니다",
    description: "Visible end-of-list feedback after all results have loaded",
  },
  "common.showingResultsRange": {
    message: "전체 {total}개 중 {first}–{last}개 표시",
    description: "Current pagination range and total result count",
  },

  "common.writeAccess.signIn": {
    message: "로그인",
    description: "Link to sign in from a write-only page",
  },
  "common.accountColumn": {
    message: "계정",
    description: "Table column header for account names",
  },
  "common.actions": {
    message: "작업",
    description: "Plural form of actions",
  },
  "common.back": {
    message: "뒤로",
    description: "Button label to go back to previous page",
  },
  "common.bankAlsoConnected": {
    message:
      "{institution} 은행은 {ledgers}에도 연결되어 있습니다. 그곳에서도 연결이 끊겨 다시 로그인해야 할 수 있습니다. 그곳에서는 아무것도 삭제되지 않습니다.",
    description:
      "Follows the question before a bank is disconnected or a ledger is deleted, which ends the user's connection to that bank. The same user has connected the same bank to other ledgers, and some banks then end those connections too; it is not known whether this one does - interpolation: {institution} is the bank's name, {ledgers} a list of one or more ledger names",
  },
  "common.beancountLogo": {
    message: "Beancount 로고",
    description: "Alt text for Beancount logo",
  },
  "common.cancel": {
    message: "취소",
    description: "Button label to cancel action",
  },
  "common.clearInput": {
    message: "지우기",
    description: "Aria label for clear input button",
  },
  "common.closeDialog": {
    message: "닫기",
    description: "Screen reader label for close dialog button",
  },
  "common.closeMessage": {
    message: "메시지 닫기",
    description:
      "Screen reader label for the button that closes a toast message",
  },
  "common.collaboratorsLimit": {
    message: "협력자 제한",
    description: "Title for collaborator limit information",
  },
  "common.collaboratorsLimitReached": {
    message: "협력자 제한에 도달했습니다",
    description: "Title when collaborator limit is reached",
  },
  "common.collaboratorsUsage_other": {
    message: "협력자 {max}명 중 {used}명",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.copied": {
    message: "복사됨",
    description: "Status message indicating content was copied",
  },
  "common.copy": {
    message: "복사",
    description: "Button label to copy content",
  },
  "common.delete": {
    message: "삭제",
    description: "Button label to delete item",
  },
  "common.directives": {
    message: "지시어",
    description:
      "Unit label for beancount directive count (e.g. '842 / 1000 directives')",
  },
  "common.directivesLimitApproaching": {
    message: "무료 플랜 한도에 가까워지고 있습니다",
    description:
      "Secondary text shown when a ledger's directive usage is between 90% and 100% of the free-tier limit",
  },
  "common.directivesLimitReached": {
    message: "무료 플랜 한도에 도달했습니다",
    description:
      "Secondary text shown when a ledger's directive usage is at or over the free-tier limit",
  },
  "common.edit": {
    message: "편집",
    description: "Button label to edit item",
  },
  "common.editorFailedToLoad": {
    message:
      "편집기를 불러오지 못했습니다. 페이지를 새로고침하여 다시 시도하세요.",
    description:
      "Message shown when editor initialization fails, with page reload as recovery",
  },
  "common.errorDescription": {
    message:
      "예기치 못한 오류가 발생했습니다. 다시 시도하거나 이전 페이지로 돌아가세요.",
    description: "Error page description",
  },
  "common.errorDetails": {
    message: "오류 세부 정보",
    description: "Label for expandable error details section",
  },
  "common.errorOccurred": {
    message: "오류가 발생했습니다",
    description: "Generic error message for error pages",
  },
  "common.errorTitle": {
    message: "문제가 발생했습니다",
    description: "Error page title",
  },
  "common.failedToLoadData": {
    message: "데이터 불러오기 실패",
    description: "Error title when data fails to load",
  },
  "common.failedToLoadLedger": {
    message: "장부 불러오기 실패",
    description: "Error title when ledger fails to load",
  },
  "common.goBack": {
    message: "뒤로 가기",
    description: "Button text to go back to previous page",
  },
  "common.goHome": {
    message: "홈으로",
    description: "Button text to return to home page",
  },
  "common.goToNextPage": {
    message: "다음 페이지로",
    description: "Aria label for next page button",
  },
  "common.goToPreviousPage": {
    message: "이전 페이지로",
    description: "Aria label for previous page button",
  },
  "common.import": {
    message: "가져오기",
    description: "Label for import dropdown button",
  },
  "common.manualImport": {
    message: "항목 추가",
    description: "Label for add entry menu item (opens new entry dialog)",
  },
  "common.manualImportDesc": {
    message: "거래, 잔액 또는 메모",
    description: "Description for add entry menu item",
  },
  "common.smartImport": {
    message: "스마트 가져오기",
    description: "Label for smart import menu item (navigates to import page)",
  },
  "common.smartImportDesc": {
    message: "은행 명세서, CSV, PDF 또는 스캔",
    description: "Description for smart import menu item",
  },
  "common.linkImport": {
    message: "은행 연결",
    description:
      "Label for link account menu item (navigates to Plaid bank linking page)",
  },
  "common.linkImportDesc": {
    message: "거래 자동 동기화",
    description:
      "Description for link account menu item, emphasizing automatic sync via Plaid vs. manual/file import",
  },
  "common.uploadReceipt": {
    message: "영수증 업로드",
    description:
      "Label for upload receipt menu item (navigates to receipt page)",
  },
  "common.uploadReceiptDesc": {
    message: "AI로 영수증 스캔",
    description: "Description for upload receipt menu item",
  },
  "common.invalidParameters": {
    message: "잘못된 URL 매개변수",
    description: "Title for validation error page",
  },
  "common.invalidParametersDescription": {
    message:
      "제공된 URL 매개변수가 유효하지 않습니다. 링크를 확인하고 다시 시도해 주세요.",
    description: "Description for validation error page",
  },
  "common.ledgerNavigation": {
    message: "장부",
    description: "Accessible name for the ledger sidebar navigation landmark",
  },
  "common.ledgerSettings": {
    message: "장부 설정",
    description:
      "Navigation label for ledger-specific settings page in sidebar",
  },
  "common.ledgersLimit": {
    message: "장부 제한",
    description: "Title for ledger limit information",
  },
  "common.ledgersLimitReached": {
    message: "장부 제한에 도달했습니다",
    description: "Title when ledger limit is reached",
  },
  "common.ledgersUsage_other": {
    message: "장부 {max}개 중 {used}개",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.loading": {
    message: "불러오는 중...",
    description: "Loading state message",
  },
  "common.loadingData": {
    message: "데이터 불러오는 중...",
    description: "Generic loading state message",
  },
  "common.morePages": {
    message: "더 많은 페이지",
    description: "Screen reader label for pagination ellipsis",
  },
  "common.nearLimit": {
    message: "제한에 가까워짐",
    description: "Indicator that user is close to their limit",
  },
  "common.networkConnectionFailed": {
    message: "네트워크 연결에 실패했습니다",
    description: "Error title when network connection fails",
  },
  "common.networkErrorDescription": {
    message:
      "서버에 연결할 수 없습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.",
    description: "Detailed description of network error",
  },
  "common.next": {
    message: "다음",
    description: "Button label to proceed to next step",
  },
  "common.nextPage": {
    message: "다음",
    description: "Text label for next page button",
  },
  "common.noDataFound": {
    message: "데이터를 찾을 수 없습니다.",
    description: "Message when no data is available",
  },
  "common.notifications": {
    message: "알림",
    description:
      "Accessible name of the region every toast notification appears in; its keyboard shortcut (alt+T) is appended after it",
  },
  "common.noResultsFound": {
    message: "결과를 찾을 수 없습니다.",
    description: "Message when search returns no results",
  },
  "common.otherColumn": {
    message: "기타",
    description: "Table column header for other currencies/amounts",
  },
  "common.authorizationLinkInvalid": {
    message: "로그인 링크가 불완전합니다",
    description:
      "Title of the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.authorizationLinkInvalidDescription": {
    message:
      "이 인증 링크에 정보가 빠져 있거나 만료되었습니다. 이곳으로 안내한 앱이나 서비스에서 다시 시작하세요.",
    description:
      "Explanation on the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.attachmentUnavailable": {
    message: "첨부 파일을 사용할 수 없습니다",
    description:
      "Title of the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.attachmentUnavailableDescription": {
    message:
      "이 파일은 원장에 없거나 접근 권한이 없습니다. 원장을 열어 현재 첨부 파일을 확인하세요.",
    description:
      "Explanation on the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.pageNotFound": {
    message: "페이지를 찾을 수 없습니다",
    description: "Title for 404 page",
  },
  "common.pageNotFoundDescription": {
    message: "찾으시는 페이지가 존재하지 않거나 다른 위치로 이동되었습니다.",
    description: "Description for 404 page",
  },
  "common.paginationNav": {
    message: "페이지 탐색",
    description: "Aria label for pagination navigation",
  },
  "common.previous": {
    message: "이전",
    description: "Text label for previous page button",
  },
  "common.relatedPages": {
    message: "관련 페이지",
    description: "Aria label for related pages navigation",
  },
  "common.save": {
    message: "저장",
    description: "Button label to save changes",
  },
  "common.saving": {
    message: "저장 중...",
    description: "Saving state message",
  },
  "common.seeAlso": {
    message: "관련 페이지",
    description: "Heading for related pages navigation section",
  },
  "common.selectAView": {
    message: "보기 선택",
    description: "Placeholder for responsive tab trigger",
  },
  "common.dashboardNavigation": {
    message: "대시보드",
    description:
      "Accessible name for the dashboard sidebar navigation landmark",
  },
  "common.dateInputFormat": {
    message: "{pattern} 또는 {iso} 형식으로 날짜 입력",
    description:
      "Tooltip on date inputs naming the accepted formats. {pattern} is the active language's date order and {iso} is the ISO fallback.",
  },
  "common.selectDate": {
    message: "날짜 선택",
    description: "Screen reader label for date picker button",
  },
  "common.userMenu": {
    message: "사용자 메뉴",
    description: "Accessible name for the user account menu trigger",
  },
  "common.settings": {
    message: "설정",
    description: "Navigation label for settings page",
  },
  "common.sidebar": {
    message: "사이드바",
    description: "Title for sidebar",
  },
  "common.sidebarDescription": {
    message: "모바일 사이드바를 표시합니다.",
    description: "Description of mobile sidebar for screen readers",
  },
  "common.skipToContent": {
    message: "본문으로 건너뛰기",
    description:
      "Skip link that moves keyboard focus past the primary sidebar into the main content region",
  },
  "common.stars": {
    message: "별표",
    description: "Navigation label for starred ledgers page",
  },
  "common.status": {
    message: "상태",
    description: "Table column header for status",
  },
  "common.toggleAccountChildren": {
    message: "{account}의 하위 계정 펼치기/접기",
    description:
      "Accessible name for statement hierarchy expand/collapse buttons",
  },
  "common.toggleSidebar": {
    message: "사이드바 전환",
    description: "Tooltip for toggle sidebar button",
  },
  "common.tryAgain": {
    message: "다시 시도",
    description: "Button to retry failed action",
  },
  "common.unexpectedError": {
    message: "장부를 불러오는 중 예기치 못한 오류가 발생했습니다.",
    description: "Generic unexpected error message",
  },
  "common.unknown": {
    message: "알 수 없음",
    description: "Placeholder for unknown or missing values",
  },
  "common.updating": {
    message: "업데이트 중...",
    description: "Updating state message",
  },
  "common.upgradeToPro": {
    message: "Pro로 업그레이드",
    description:
      "Short CTA button shown in the sidebar directive-usage indicator once a ledger is approaching or over its free-tier directive limit",
  },
  "common.billedTwiceAppStore": {
    message:
      "이중으로 결제하고 있습니다: Stripe와 App Store. 결제 설정이나 iPhone 또는 iPad에서 하나를 취소하세요.",
    description:
      "Banner: an account billed by Stripe and the App Store at once",
  },
  "common.billedTwiceGooglePlay": {
    message:
      "이중으로 결제하고 있습니다: Stripe와 Google Play. 결제 설정이나 Google Play에서 하나를 취소하세요.",
    description: "Banner: an account billed by Stripe and Google Play at once",
  },
  "common.billedTwiceByStores": {
    message:
      "이중으로 결제하고 있습니다: 스토어 구독 두 개가 갱신됩니다. 구매한 곳에서 하나를 취소하세요.",
    description: "Banner: an account with two store subscriptions renewing",
  },
  "common.googlePlayPaymentProblem": {
    message:
      "Google Play에서 이 플랜을 청구하지 못했습니다. 플랜을 유지하려면 결제 수단을 업데이트하세요.",
    description: "Banner: Google Play could not collect a renewal",
  },
  "common.upgradeInIosApp": {
    message: "iOS 앱에서 업그레이드",
    description: "Where an App Store subscriber upgrades",
  },
  "common.upgradeInAndroidApp": {
    message: "Android 앱에서 업그레이드",
    description: "Where a Google Play subscriber upgrades",
  },
  "common.ownerCanRaiseLimit": {
    message: "이 원장의 소유자만 이 한도를 늘릴 수 있습니다.",
    description: "A collaborator at a limit only the ledger owner can raise",
  },
  "common.ledgerSize": {
    message: "원장 크기",
    description:
      "Label in the sidebar usage card: the space the open ledger's files take, attached documents included",
  },
  "common.ledgerSizeUsage": {
    message: "{limit} 중 {used}",
    description:
      "The open ledger's size against the limit its owner's plan sets, in the sidebar usage card, e.g. '12.3 MB of 100 MB'. {used} and {limit} are sizes already written with their units",
  },
  "common.ledgerSizeLimitApproaching": {
    message: "이 원장의 크기 한도에 가까워지고 있습니다",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size is between 90% and 100% of the plan's size limit",
  },
  "common.ledgerSizeLimitReached": {
    message:
      "이 원장이 크기 한도에 도달했습니다. 파일이나 항목을 삭제하면 공간이 확보됩니다.",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size has reached the plan's size limit",
  },
  "common.upgradeForSpace": {
    message: "업그레이드하여 공간 늘리기",
    description:
      "Short button in the sidebar usage card that opens Billing on the next plan, whose ledgers may be larger",
  },
  "common.ownerLedgerSizeLimit": {
    message:
      "이 원장이 소유자의 크기 한도({limit})에 가까워졌습니다. 파일이나 항목을 삭제하면 공간이 확보됩니다. 소유자만 한도를 늘릴 수 있습니다.",
    description:
      "A collaborator, in the sidebar usage card, when the ledger is at 90% or more of the size limit its owner's plan sets. {limit} is a size such as '100 MB'",
  },
  "common.upgradeToUnlock": {
    message: "업그레이드하여 잠금 해제",
    description: "Button text to upgrade subscription",
  },
  "common.userEmailFallback": {
    message: "user@example.com",
    description: "Fallback email when user email is not available",
  },
  "common.userFallback": {
    message: "사용자",
    description: "Fallback username when user data is not available",
  },
  "common.download": {
    message: "다운로드",
    description: "Auto-generated from code usage",
  },
  "common.downloadFailed": {
    message: "파일을 다운로드하지 못했습니다. 다시 시도해 주세요.",
    description:
      "Error shown when the browser could not generate a file download",
  },
  "common.moreActions": {
    message: "추가 작업",
    description: "Label for dropdown menu with additional actions",
  },
  "common.learnMore": {
    message: "자세히 알아보기",
    description: "Link text to learn more about a topic",
  },
  "common.pageDescription.account": {
    message:
      "{ledgerName}의 상세 계정 정보를 봅니다. 거래, 잔액, 계정 내역을 분석할 수 있습니다.",
    description: "Description for account page",
  },
  "common.pageDescription.ask": {
    message:
      "잔액을 조회하고 거래를 점검하거나 영수증과 명세서(PDF, CSV, 이미지)를 첨부해 {ledgerName} 장부를 업데이트하세요.",
    description: "Description for AI ask page",
  },
  "common.pageDescription.balanceSheet": {
    message:
      "{ledgerName}의 재무상태표를 봅니다. 어느 시점에서든 자산, 부채, 자본을 분석할 수 있습니다.",
    description: "Description for balance sheet page",
  },
  "common.pageDescription.cashFlow": {
    message:
      "{ledgerName}의 현금흐름표를 확인하세요. 영업, 투자, 재무 활동의 현금 흐름을 시간에 따라 추적하세요.",
    description: "Description for cash flow page",
  },
  "common.pageDescription.commodities": {
    message: "{ledgerName}에 기록된 가격 쌍과 각각의 환율 이력을 봅니다.",
    description: "Description for commodities page",
  },
  "common.pageDescription.documents": {
    message:
      "{ledgerName}의 거래에 첨부된 문서를 탐색합니다. 영수증, 청구서, 지원 문서를 볼 수 있습니다.",
    description: "Description for documents page",
  },
  "common.pageDescription.errors": {
    message:
      "{ledgerName}의 파싱 및 유효성 검사 오류를 봅니다. 정확한 재무 보고서를 위해 문제를 수정하세요.",
    description: "Description for errors page",
  },
  "common.pageDescription.events": {
    message:
      "{ledgerName}에 기록된 이벤트 지시문을 봅니다. 각 항목에는 날짜, 유형, 설명이 있습니다. 예를 들어 거주지나 근무처의 변경입니다.",
    description: "Description for events page",
  },
  "common.pageDescription.holdings": {
    message:
      "{ledgerName}의 현재 보유 자산과 포트폴리오를 분석합니다. 자산 배분, 시장 가치, 미실현 손익을 볼 수 있습니다.",
    description: "Description for holdings page",
  },
  "common.pageDescription.import": {
    message:
      "은행 명세서 또는 영수증에서 {ledgerName}에 거래를 추가합니다. CSV, PDF, OFX, 10MB 이하의 이미지 파일을 지원합니다.",
    description: "Description for import page",
  },
  "common.pageDescription.incomeStatement": {
    message:
      "{ledgerName}의 수입과 지출을 봅니다. 수익, 비용, 수익성을 시간별로 추적할 수 있습니다.",
    description: "Description for income statement page",
  },
  "common.pageDescription.overview": {
    message:
      "{ledgerName}의 재무 대시보드. 계좌 잔액, 순자산 트렌드, 수입/지출 요약을 볼 수 있습니다.",
    description: "Description for overview page",
  },
  "common.pageDescription.query": {
    message:
      "{ledgerName}에서 BQL(Beancount Query Language) 쿼리를 실행합니다. SQL과 유사한 구문으로 재무 데이터를 필터링하고 분석할 수 있습니다.",
    description: "Description for query page",
  },
  "common.pageDescription.settings": {
    message:
      "{ledgerName}의 설정을 구성합니다. 장부 이름, 설명, 공개 설정, 협력자를 관리할 수 있습니다.",
    description: "Description for settings page",
  },
  "common.pageDescription.statistics": {
    message:
      "{ledgerName}의 장부 통계를 봅니다. 거래 수, 계정 사용량, 데이터 품질 지표를 분석할 수 있습니다.",
    description: "Description for statistics page",
  },
  "common.pageDescription.trialBalance": {
    message:
      "{ledgerName}의 시산표를 봅니다. 모든 계정에서 차변과 대변이 일치하는지 확인할 수 있습니다.",
    description: "Description for trial balance page",
  },
  "common.postings": {
    message: "전기",
    description: "Auto-generated from code usage",
  },
  "common.relatedLinks.balanceSheet": {
    message: "재무상태표",
    description: "Link label for balance sheet page",
  },
  "common.relatedLinks.cashFlow": {
    message: "현금흐름표",
    description: "Link label for cash flow page",
  },
  "common.relatedLinks.commodities": {
    message: "상품",
    description: "Link label for commodities page",
  },
  "common.relatedLinks.documents": {
    message: "문서",
    description: "Link label for documents page",
  },
  "common.relatedLinks.errors": {
    message: "오류",
    description: "Link label for errors page",
  },
  "common.relatedLinks.events": {
    message: "이벤트",
    description: "Link label for events page",
  },
  "common.relatedLinks.files": {
    message: "파일",
    description: "Link label for files page",
  },
  "common.relatedLinks.holdings": {
    message: "보유 자산",
    description: "Link label for holdings page",
  },
  "common.relatedLinks.import": {
    message: "가져오기",
    description: "Link label for import page",
  },
  "common.relatedLinks.incomeStatement": {
    message: "손익계산서",
    description: "Link label for income statement page",
  },
  "common.relatedLinks.journal": {
    message: "분개장",
    description: "Link label for journal page",
  },
  "common.relatedLinks.overview": {
    message: "개요",
    description: "Link label for overview page",
  },
  "common.relatedLinks.query": {
    message: "쿼리",
    description: "Link label for query page",
  },
  "common.relatedLinks.statistics": {
    message: "통계",
    description: "Link label for statistics page",
  },
  "common.relatedLinks.trialBalance": {
    message: "시산표",
    description: "Link label for trial balance page",
  },
  "common.relatedLinks.versionHistory": {
    message: "버전 기록",
    description: "Link label for version history page",
  },
  "common.results": {
    message: "결과",
    description: "Auto-generated from code usage",
  },
  "common.success": {
    message: "성공",
    description: "Auto-generated from code usage",
  },
  "common.assets": {
    message: "자산",
    description: "Assets category in accounting",
  },
  "component.conversionSelect.atCost": {
    message: "원가 기준",
    description: "Conversion option for cost-based display",
  },
  "component.conversionSelect.atMarketValue": {
    message: "시장 가치 기준",
    description: "Conversion option for market value display",
  },
  "common.reports": {
    message: "보고서",
    description: "Navigation group label for financial reports",
  },
  "common.advanced": {
    message: "고급",
    description: "Navigation group label for advanced ledger tools",
  },
  "common.helpAndSupport": {
    message: "도움말 및 지원",
    description: "Accessible label for the help and support menu",
  },
  "common.helpCenter": {
    message: "도움말 센터",
    description: "Menu item linking to product documentation",
  },
  "common.helpCenterDescription": {
    message: "가이드 및 문서 보기",
    description: "Description for the help center menu item",
  },
  "common.communitySupport": {
    message: "커뮤니티 지원",
    description: "Menu item linking to the community support channel",
  },
  "common.communitySupportDescription": {
    message: "Telegram 커뮤니티에 질문하기",
    description: "Description for the community support menu item",
  },
  "common.requestFeature": {
    message: "기능 요청",
    description: "Menu item linking to the feature request page on GitHub",
  },
  "common.requestFeatureDescription": {
    message: "GitHub에서 아이디어 공유 또는 버그 신고",
    description: "Description for the request a feature menu item",
  },
  "common.balanceSheet": {
    message: "재무상태표",
    description: "Navigation label for balance sheet financial report",
  },
  "component.searchControls.filters": {
    message: "필터",
    description: "Button that opens reporting filters on narrow layouts",
  },
  "component.searchControls.done": {
    message: "완료",
    description:
      "Button at the foot of the phone filter sheet: filters apply as they are chosen, so this returns to the results",
  },
  "component.searchControls.filtersTitle": {
    message: "필터",
    description: "Title of the narrow reporting filters sheet",
  },
  "component.searchControls.filtersDescription": {
    message: "이 페이지의 기간, 계정 또는 수취인/태그를 변경합니다.",
    description: "Description under the narrow filters sheet title",
  },
  "component.searchControls.clearAll": {
    message: "모두 지우기",
    description: "Button text to clear all filters",
  },
  "component.conversionSelect.convertedTo": {
    message: "로 변환",
    description: "Prefix for currency conversion option",
  },
  "component.intervalSelect.daily": {
    message: "매일",
    description: "Daily interval option",
  },
  "common.equity": {
    message: "자본",
    description: "Equity category in accounting",
  },
  "component.errorState.title": {
    message: "데이터 불러오기 오류",
    description: "Error message when data fails to load",
  },
  "common.expenses": {
    message: "지출",
    description: "Expenses category in accounting",
  },
  "component.searchControls.failedToLoad": {
    message: "필터 옵션 불러오기 실패",
    description: "Error message when filter options fail to load",
  },
  "component.searchControls.filterByTagPayee": {
    message: "태그, 수취인 등으로 필터...",
    description: "Placeholder for filter input with tags and payees",
  },
  "component.markFilterLink.filterJournal": {
    message: "{mark}(으)로 분개장 필터링",
    description:
      "Accessible name and tooltip of a #tag or ^link badge that opens the Journal filtered by it; {mark} is the tag or link, prefix included",
  },
  "component.markFilterLink.addToFilter": {
    message: "{mark}(으)로 필터링",
    description:
      "Accessible name and tooltip of a #tag or ^link on a Journal row that adds it to the filter of the list it is in; {mark} is the tag or link, prefix included",
  },
  "common.income": {
    message: "수입",
    description: "Income category in accounting",
  },
  "common.cashFlow": {
    message: "현금흐름표",
    description: "Navigation label for cash flow financial report",
  },
  "common.incomeStatement": {
    message: "손익계산서",
    description: "Navigation label for income statement financial report",
  },
  "common.liabilities": {
    message: "부채",
    description: "Liabilities category in accounting",
  },
  "common.netProfit": {
    message: "순이익",
    description: "Label for net profit section",
  },
  "common.netWorth": {
    message: "순자산",
    description: "Label for net worth section",
  },
  "component.accountCombobox.noAccountsFound": {
    message: "계정을 찾을 수 없습니다",
    description: "Message when no accounts match search",
  },
  "component.suggestions.unavailable": {
    message: "추천 항목을 불러오지 못했습니다. 값은 직접 입력할 수 있습니다.",
    description:
      "Notice under a form field when its suggestions failed to load; the field still accepts typed text",
  },
  "component.sourceFileCombobox.placeholder": {
    message: "파일 검색...",
    description: "Placeholder for ledger file search",
  },
  "component.sourceFileCombobox.noFilesFound": {
    message: "파일을 찾을 수 없습니다",
    description: "Message when no ledger files match search",
  },
  "component.emptyState.title": {
    message: "데이터 없음",
    description: "Title when no data is available",
  },
  "component.emptyState.noDataForFilters": {
    message: "선택한 필터에 대한 데이터 없음",
    description: "Auto-generated from code usage",
  },
  "component.combobox.noMatchesFound": {
    message: "일치하는 항목 없음",
    description: "Message when search returns no results in combobox",
  },
  "component.ledgerActivity.committed": {
    message: "{ledger}에 커밋",
    description:
      "Activity line for a commit to a ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "component.ledgerActivity.created": {
    message: "장부 {ledger} 생성",
    description:
      "Activity line for a newly created ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "common.overview": {
    message: "개요",
    description: "Navigation label for overview/dashboard page",
  },
  "component.errorState.retry": {
    message: "나중에 다시 시도해 주세요",
    description: "Generic retry message",
  },
  "component.intervalSelect.quarterly": {
    message: "분기",
    description: "Quarterly interval option",
  },
  "component.accountCombobox.placeholder": {
    message: "계정 검색...",
    description: "Placeholder for account search",
  },
  "component.accountCombobox.accountList": {
    message: "계정",
    description:
      "Accessible name of the list of accounts under the account search field",
  },
  "component.conversionSelect.placeholder": {
    message: "변환 선택",
    description: "Placeholder for conversion select dropdown",
  },
  "component.intervalSelect.placeholder": {
    message: "기간 선택",
    description: "Placeholder for interval select dropdown",
  },
  "component.searchControls.time": {
    message: "기간",
    description: "Placeholder for time filter",
  },
  "common.trialBalance": {
    message: "시산표",
    description: "Navigation label for trial balance report",
  },
  "component.combobox.placeholder": {
    message: "검색하려면 입력...",
    description: "Placeholder for search input in filter combobox",
  },
  "component.conversionSelect.units": {
    message: "단위",
    description: "Conversion option for unit display",
  },
  "component.intervalSelect.yearly": {
    message: "연간",
    description: "Yearly interval option",
  },
  "component.intervalSelect.fiscalYear": {
    message: "회계연도별",
    description:
      "Fiscal year interval option, shown when the ledger's fiscal year is not the calendar year",
  },
  "component.intervalSelect.fiscalQuarter": {
    message: "회계분기별",
    description:
      "Fiscal quarter interval option, shown when the ledger's fiscal year starts on the first of a month",
  },
  "component.searchControls.account": {
    message: "계정",
    description: "Placeholder for account filter",
  },
  "common.error": {
    message: "오류",
    description: "Generic error label",
  },
  "common.draftSessionSignedOut": {
    message:
      "로그아웃되었습니다. 새 탭에서 다시 로그인한 후 여기로 돌아와 입력한 내용을 저장하세요.",
    description:
      "Notice next to an unsaved draft kept open when the user is signed out",
  },
  "common.signInRequired": {
    message: "로그인 필요",
    description:
      "Badge of a ledger's error page when the user must sign in to see it",
  },
  "common.errors.unauthenticated": {
    message: "계속하려면 로그인하세요.",
    description: "Error shown when the user must sign in (UNAUTHENTICATED)",
  },
  "common.errors.forbidden": {
    message: "이 작업을 수행할 권한이 없습니다.",
    description: "Error shown when the user lacks permission (FORBIDDEN)",
  },
  "common.errors.notFound": {
    message: "요청한 리소스를 찾을 수 없습니다.",
    description: "Error shown when a resource does not exist (NOT_FOUND)",
  },
  "common.errors.badUserInput": {
    message: "입력한 정보 중 일부가 잘못되었습니다. 확인 후 다시 시도하세요.",
    description: "Error shown for invalid client input (BAD_USER_INPUT)",
  },
  "common.errors.fileContentTooLarge": {
    message:
      "파일 크기는 1 메비바이트 이하여야 합니다. 더 작은 파일로 나눈 다음 다시 시도하세요.",
    description:
      "Shown after a whole-file write is refused for its size. MiB is mebibyte.",
  },
  "common.discardDraftTitle": {
    message: "입력한 내용을 버릴까요?",
    description:
      "Title of the confirmation before a dialog with unsaved input closes",
  },
  "common.discardDraftDescription": {
    message: "입력한 내용은 저장되지 않았습니다.",
    description:
      "Body of the confirmation before a dialog with unsaved input closes",
  },
  "common.keepEditing": {
    message: "계속 편집",
    description: "Button that keeps the dialog and its unsaved input open",
  },
  "common.discardDraft": {
    message: "버리기",
    description: "Button that closes the dialog and discards its unsaved input",
  },
  "common.leaveReadingTitle": {
    message: "AI가 처리 중입니다. 나가시겠습니까?",
    description:
      "Title of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingDescription": {
    message:
      "지금 나가면 결과가 사라지고, 다시 시도하면 AI 토큰이 또 사용됩니다.",
    description:
      "Body of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingStay": {
    message: "머물기",
    description: "Button that stays on the page until AI is done",
  },
  "common.leaveReadingLeave": {
    message: "페이지 나가기",
    description: "Button that leaves the page and gives up AI's result",
  },
  "common.amountRecordedAs": {
    message: "{value}(으)로 기록됩니다",
    description:
      "Shown under an amount field when the booked ledger decimal differs from what was typed, such as 4,50 recorded as 4.50; {value} is that decimal",
  },
  "common.amountAmbiguous": {
    message: "“{text}”은(는) 어느 금액인가요?",
    description:
      "Question under an amount field when a lone separator before three digits could be a thousands group or a decimal, as in 4.500 in German; buttons with both readings follow it. {text} is what was typed",
  },
  "common.currencyFormat": {
    message: "통화는 USD처럼 대문자로 입력하세요.",
    description:
      "Form validation for a currency that is not in Beancount's commodity syntax, such as a lowercase usd",
  },
  "common.amountTooLong": {
    message: "금액은 최대 28자리까지 입력할 수 있습니다.",
    description: "Form validation for an amount past the ledger's 28 digits",
  },
  "common.errors.invalidCurrency": {
    message:
      "“{value}”은(는) 유효한 통화가 아닙니다. 통화는 USD처럼 대문자로 입력하세요.",
    description:
      "The ledger refused a write because a currency is not valid; {value} is the currency as typed",
  },
  "common.errors.invalidAmount": {
    message:
      "“{value}”은(는) 읽을 수 있는 금액이 아닙니다. 28자리 이내의 숫자로 입력하세요.",
    description:
      "The ledger refused a write because an amount is not a number it can read; {value} is the amount as sent",
  },
  "common.errors.amountTooLong": {
    message:
      "“{value}”은(는) 28자리를 넘습니다. 금액은 최대 28자리까지 입력할 수 있습니다.",
    description:
      "The ledger refused a write because an amount has more than 28 digits; {value} is the amount as sent",
  },
  "common.errors.invalidAccount": {
    message: "“{value}”은(는) 유효한 계정 이름이 아닙니다.",
    description:
      "The ledger refused a write because an account name is not valid; {value} is the name as typed",
  },
  "common.errors.invalidTag": {
    message: "“{value}”은(는) 유효한 태그가 아닙니다.",
    description:
      "The ledger refused a write because a tag is not valid; {value} is the tag as typed",
  },
  "common.errors.invalidLink": {
    message: "“{value}”은(는) 유효한 링크가 아닙니다.",
    description:
      "The ledger refused a write because a link is not valid; {value} is the link as typed",
  },
  "common.errors.invalidFlag": {
    message: "“{value}”은(는) 유효한 플래그가 아닙니다.",
    description:
      "The ledger refused a write because a flag is not valid; {value} is the flag as typed",
  },
  "common.errors.invalidTimeFilter": {
    message:
      "기간 필터가 이 원장이 이해하는 날짜나 기간이 아닙니다. 2026, 2026-08, 2026-Q3, month 또는 2026-01 - 2026-06 같은 범위를 사용해 보세요.",
    description:
      "Error when the header Time filter cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.reversedTimeFilter": {
    message:
      "시간 범위의 종료일이 시작일보다 앞섭니다. 2026-01 - 2026-06처럼 더 이른 날짜를 먼저 입력하세요.",
    description:
      "Error when the header Time range ends before it begins. The example is literal filter syntax",
  },
  "common.errors.invalidFilterExpression": {
    message:
      '필터 식을 읽을 수 없습니다. 따옴표와 구문을 확인하세요(예: payee:"Coffee", #trip).',
    description:
      "Error when the header payee/tag filter expression cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.filterPatternTooLong": {
    message: "필터 필드의 패턴이 너무 깁니다. 256자 이하로 입력하세요.",
    description:
      "Error when a regular expression in the header Filter field exceeds 256 characters",
  },
  "common.errors.filterPatternTooComplex": {
    message:
      "필터 필드의 패턴이 너무 복잡합니다. 반복 부분이 같은 텍스트와 여러 방식으로 일치할 수 있습니다. ‘.*’ 같은 불필요한 반복을 제거하세요.",
    description:
      "Error when a regular expression in the header Filter field contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.filterTooDeep": {
    message:
      "필터 표현식의 중첩이 100단계를 넘습니다. 불필요한 괄호나 연속된 빼기 기호를 제거하세요.",
    description:
      "Error when the expression in the header Filter field exceeds 100 nested levels",
  },
  "common.errors.tooManyIntervals": {
    message:
      "이 보고서는 보고서 하나가 표시할 수 있는 것보다 많은 구간으로 나뉩니다(최대 일 단위 10년). 더 긴 구간을 선택하거나 기간 필터를 좁혀 주세요.",
    description:
      "Error when the ledger refuses a report because its interval splits the period into more intervals than one report holds (3,660, ten years of days); the reader can pick a longer interval or narrow the header Time filter",
  },
  "common.errors.unsupportedConversion": {
    message:
      "이 보고서는 선택한 통화로 변환할 수 없습니다. 다른 변환을 선택하세요.",
    description:
      "Error when the server refuses a report's conversion (the Converted to <currency> choice in the report's conversion selector); the selector is shown below the message so the reader can pick another conversion, such as At Cost",
  },
  "common.errors.invalidAccountFilter": {
    message:
      "계정 필터가 계정 이름도, 이 원장이 읽을 수 있는 패턴도 아닙니다. Expenses:Food 또는 Assets:Bank:(Checking|Savings), .*Food.* 같은 패턴을 사용해 보세요.",
    description:
      "Error when the header Account filter is neither an account name nor a pattern the ledger can compile; examples are literal account syntax",
  },
  "common.errors.accountFilterTooLong": {
    message: "계정 필터가 너무 깁니다. 256자 이하로 입력하세요.",
    description: "Error when the header Account filter exceeds 256 characters",
  },
  "common.errors.accountFilterTooComplex": {
    message:
      "계정 필터의 패턴이 너무 복잡합니다. 반복 부분이 같은 텍스트와 여러 방식으로 일치할 수 있습니다. ‘.*’ 같은 불필요한 반복을 제거하세요.",
    description:
      "Error when the header Account filter contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.validationFailed": {
    message:
      "유효성 검사에 실패했습니다. 입력 내용을 확인하고 다시 시도하세요.",
    description: "Error shown when input validation fails (VALIDATION_FAILED)",
  },
  "common.errors.billedByAppStore": {
    message:
      "이 플랜은 App Store로 청구됩니다. iPhone 또는 iPad에서 관리하세요: 설정 → 사용자 이름 → 구독.",
    description:
      "A Stripe action refused because the App Store bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.billedByGooglePlay": {
    message:
      "이 플랜은 Google Play로 청구됩니다. Google Play의 구독 페이지에서 관리하세요.",
    description:
      "A Stripe action refused because Google Play bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.ownerLimitReached": {
    message:
      "이 원장이 소유자 플랜의 한도에 도달했습니다. 소유자가 한도를 늘릴 수 있습니다.",
    description:
      "A limit set by the ledger owner's plan (RESOURCE_LIMIT_REACHED, LEDGER_OWNER)",
  },
  "common.errors.limitReached": {
    message: "업그레이드해도 바뀌지 않는 한도에 도달했습니다.",
    description: "A limit no plan sets (RESOURCE_LIMIT_REACHED with no owner)",
  },
  "common.errors.ledgerSizeLimitReached": {
    message:
      "이 변경으로 원장이 크기 한도를 넘게 됩니다. 파일이나 항목을 삭제하면 공간이 확보되며, 원장 소유자의 플랜만 한도를 늘릴 수 있습니다.",
    description:
      "A write refused because the ledger would grow past the size limit its owner's plan sets (RESOURCE_LIMIT_REACHED, resource ledgerSizeKb), where the sizes are not known",
  },
  "common.errors.ledgerSizeOwnerUpgrade": {
    message:
      "이 변경으로 원장 크기가 {size}에 이르러 크기 한도({limit})를 넘게 됩니다. 파일이나 항목을 삭제해 공간을 확보하거나, 플랜을 업그레이드해 한도를 늘리세요.",
    description:
      "The ledger's owner, where billing is shown: a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units, such as '100.4 MB' and '100 MB'",
  },
  "common.errors.ledgerSizeOwner": {
    message:
      "이 변경으로 원장 크기가 {size}에 이르러 크기 한도({limit})를 넘게 됩니다. 파일이나 항목을 삭제해 공간을 확보하세요.",
    description:
      "The ledger's owner, where billing is hidden (inside the mobile app): a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.ledgerSizeOwnerPlan": {
    message:
      "이 변경으로 원장 크기가 {size}에 이르러 크기 한도({limit})를 넘게 됩니다. 파일이나 항목을 삭제하면 공간이 확보되며, 원장 소유자만 한도를 늘릴 수 있습니다.",
    description:
      "A collaborator (or a reader not known to be the owner): a write refused because the ledger would grow past the size limit its owner's plan sets; no purchase is offered. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.entryMaybeSaved": {
    message:
      "이 항목은 아직 저장 중이었으므로 이미 장부에 있을 수 있습니다. 다시 저장하기 전에 분개장을 확인하세요.",
    description:
      "Shown when an entry save was still in progress after every retry (w3-routine/m61)",
  },
  "common.errors.ledgerCreateUnconfirmed": {
    message:
      "서버에서 새 장부가 만들어졌는지 확인하지 못했습니다. “장부 만들기”를 다시 선택하세요. 두 번 만들어지지 않습니다.",
    description:
      "Shown when no answer came back to a new ledger, which may exist: creating it again opens it. Names the button of page.dashboard.createLedger",
  },
  "common.errors.conflict": {
    message:
      "이 변경 사항이 현재 상태와 충돌합니다. 페이지를 새로 고친 후 다시 시도하세요.",
    description:
      "Error shown when a change conflicts with current state (CONFLICT)",
  },
  "common.errors.rateLimited": {
    message: "요청이 너무 많습니다. 잠시 후 다시 시도하세요.",
    description: "Error shown when the user is rate limited (RATE_LIMITED)",
  },
  "common.errors.internal": {
    message: "서버에 문제가 발생했습니다. 나중에 다시 시도하세요.",
    description:
      "Error shown for unexpected server errors (INTERNAL_SERVER_ERROR)",
  },
  "common.errors.serviceUnavailable": {
    message: "서비스를 일시적으로 사용할 수 없습니다. 잠시 후 다시 시도하세요.",
    description:
      "Error shown when a backing service is down (SERVICE_UNAVAILABLE)",
  },
  "common.errors.aiTokensUsed": {
    message: "이번 시도에 이번 달 AI 토큰의 일부가 사용되었습니다.",
    description:
      "Follows the message of a failed AI request, such as a parse or a category suggestion, that the AI had answered, so it counts in the month's AI tokens",
  },
  "common.errors.resourceLimitReached": {
    message: "플랜 한도에 도달했습니다. 계속하려면 업그레이드하세요.",
    description:
      "Error shown when a plan resource limit is hit (RESOURCE_LIMIT_REACHED)",
  },
  "common.errors.operationNotAllowed": {
    message: "이 작업은 허용되지 않습니다.",
    description:
      "Error shown when business rules forbid the action (OPERATION_NOT_ALLOWED)",
  },
  "common.errors.premiumRequired": {
    message: "이 기능을 사용하려면 프리미엄 구독이 필요합니다.",
    description:
      "Error shown when a feature needs a premium plan (PREMIUM_REQUIRED)",
  },
  "common.errors.unbalanced": {
    message: "분개가 균형이 맞지 않습니다. 금액을 조정한 후 다시 시도하세요.",
    description:
      "Error shown when the ledger refuses a transaction whose postings do not balance (UNBALANCED)",
  },
  "common.errors.notConfigured": {
    message: "이 기능은 이 서버에 설정되어 있지 않습니다.",
    description:
      "Lead-in shown before the server's own message and operator hint when the deployment has not configured a feature, such as the AI model or file storage (CONFIGURATION_ERROR)",
  },
  "common.writeLeftErrors": {
    message: "저장했지만 원장에서 이제 오류가 보고됩니다: {error}",
    description:
      "Warning after a write that succeeded but left the ledger with a new validation error; {error} is the first new error",
  },
  "common.viewErrors": {
    message: "오류 보기",
    description: "Action that opens the ledger's Errors page",
  },
  "common.errors.wouldBreakLedger": {
    message: "장부에 오류가 추가됩니다: {detail}",
    description:
      "Error shown when the ledger refuses entries that would add bean-check errors; {detail} is the ledger’s own error text, e.g. Duplicate open directive for Assets:Cash (main.bean:74)",
  },
  "common.errors.network": {
    message: "연결에 문제가 있습니다. 인터넷 연결을 확인하고 다시 시도하세요.",
    description:
      "Error shown when the network request itself fails (offline, DNS)",
  },
  "common.errors.generic": {
    message: "문제가 발생했습니다. 다시 시도하세요.",
    description: "Generic fallback error message for unrecognized errors",
  },
  "common.errorBoundary.title": {
    message: "문제가 발생했습니다",
    description: "Title of the error boundary fallback panel",
  },
  "common.errorBoundary.description": {
    message:
      "이 섹션을 표시할 수 없습니다. 페이지의 나머지 부분은 계속 사용할 수 있습니다.",
    description: "Body of the error boundary fallback panel",
  },
  "common.errorBoundary.updateTitle": {
    message: "새 버전을 사용할 수 있습니다",
    description:
      "Title of the error boundary fallback when the page predates a deploy",
  },
  "common.errorBoundary.updateDescription": {
    message:
      "이 페이지를 열어 둔 동안 업데이트되었습니다. 계속하려면 새로 고치세요.",
    description:
      "Body of the error boundary fallback when the page predates a deploy",
  },
  "common.reloadPage": {
    message: "페이지 새로 고침",
    description: "Button that reloads the whole page",
  },
  "common.copyCode": {
    message: "코드 복사",
    description: "Aria label for the copy button on code blocks",
  },
  "common.copiedToClipboard": {
    message: "클립보드에 복사되었습니다",
    description: "Toast after content was copied to the clipboard",
  },
  "common.copyFailed": {
    message: "복사에 실패했습니다",
    description: "Toast when copying to the clipboard failed",
  },
  "common.outOfDateRefresh": {
    message: "오래됨 — 새로 고치려면 클릭하세요.",
    description: "Tooltip for refreshing a stale ledger",
  },
  "common.ledgerRefreshing": {
    message: "원장을 새로 고치는 중…",
    description:
      "Notification after the reader starts refreshing a stale ledger",
  },
  "common.printoutOutOfDate": {
    message:
      "이 인쇄물은 최신 내용이 아닐 수 있습니다. 원장을 새로 고치지 못했습니다.",
    description:
      "Line at the top of a printed ledger page or statement whose last refresh failed",
  },
  "common.view": {
    message: "보기",
    description: "Accessible label for a view selector",
  },
  "common.today": {
    message: "오늘",
    description: "Button that selects today's date",
  },
  "common.author": {
    message: "작성자",
    description: "Label for an author",
  },
  "common.from": {
    message: "보낸 사람",
    description: "Label for a source branch or account",
  },
  "common.to": {
    message: "받는 사람",
    description: "Label for a destination branch or account",
  },
  "common.option": {
    message: "옵션",
    description: "Table heading for an option name",
  },
  "common.value": {
    message: "가치",
    description: "Table heading for an option value",
  },
  "common.otherBalancesLabel": {
    message: "{account}의 모든 금액",
    description:
      "Accessible name for the control that reveals every non-primary commodity amount in a statement row. {account} is the account or summary row name.",
  },
  "common.showLess": {
    message: "간략히 보기",
    description:
      "Label that collapses a revealed list back to its compact form",
  },
  "common.moreCount": {
    message: "+{count} 더 보기",
    description: "Count of additional hidden items",
  },
  "common.hideCharts": {
    message: "차트 숨기기",
    description: "Accessible label for hiding report charts",
  },
  "common.showCharts": {
    message: "차트 표시",
    description: "Accessible label for showing report charts",
  },
  "component.combobox.useCustomValue": {
    message: '"{value}"을(를) 사용하려면 Enter 키를 누르세요.',
    description: "Hint for accepting a custom combobox value",
  },
  "common.whatsNew": {
    message: "새로운 소식",
    description:
      "Section heading and header control label for product releases",
  },
  "common.whatsNewUnread_other": {
    message: "마지막 방문 이후 {count}개의 업데이트",
    description:
      "Count of releases published since the user's last visit (plural, contains {count})",
  },
  "common.whatsNewMarkRead": {
    message: "모두 읽음으로 표시",
    description: "Button that clears every unread release flag",
  },
  "common.whatsNewChangelog": {
    message: "변경 내역",
    description: "Link from the What's new block to the full changelog page",
  },
  "common.whatsNewUnreadFlag": {
    message: "읽지 않음",
    description:
      "Screen-reader label for the ! flag on a release the user has not seen",
  },
  "common.whatsNewReadFlag": {
    message: "읽음",
    description:
      "Screen-reader label for the * flag on a release the user has seen",
  },
  "common.whatsNewExpand": {
    message: "최근 릴리스 보기",
    description:
      "Aria label of the chevron that expands the collapsed What's new line",
  },
  "common.whatsNewCollapse": {
    message: "최근 릴리스 숨기기",
    description:
      "Aria label of the chevron that collapses the expanded What's new block",
  },
  "common.whatsNewUnread": {
    message: "마지막 방문 이후 {count}개의 업데이트",
    description:
      "Base key for plural selection; i18next picks the _one or _other variant",
  },
  "common.whatsNewUpToDate": {
    message: "모두 확인했습니다",
    description:
      "Description under the What's new heading when every release has been read",
  },
  "common.failedRenewal": {
    message:
      "{card}(으)로 {plan} 요금을 결제하지 못했습니다. {plan}을(를) 유지하려면 {date}까지 업데이트하세요.",
    description:
      "Banner while a renewal payment is past due: the card, the plan and the next retry date",
  },
  "common.failedRenewalUpdate": {
    message: "결제 수단 업데이트",
    description: "Button that opens the billing portal to fix a failed renewal",
  },
  "common.failedRenewalYourCard": {
    message: "카드",
    description: "Stands in for the card name when it is unknown",
  },
  "common.failedRenewalDismiss": {
    message: "지금은 닫기",
    description:
      "Accessible name of the button that hides the failed-renewal banner for this session",
  },
  "common.collapseSidebar": {
    message: "사이드바 접기",
    description:
      "Control at the bottom of the ledger sidebar that collapses it to its icon rail",
  },
  "common.expandSidebar": {
    message: "사이드바 펼치기",
    description:
      "Control at the bottom of the ledger sidebar's icon rail that expands it to show its labels",
  },
  "common.openAccount.currencies": {
    message: "통화",
    description:
      "Label of the optional Open Account field naming the only commodities a new account may hold",
  },
  "common.openAccount.currenciesHint": {
    message:
      "선택 사항. 이 계정이 보유할 수 있는 통화만 USD, EUR처럼 쉼표로 구분해 입력합니다. 비워 두면 모든 통화를 허용합니다.",
    description:
      "Help under the Open Account currencies field; left empty, the account is opened without a currency constraint",
  },
  "common.openAccount.booking": {
    message: "로트 처리 방식",
    description:
      "Label of the optional Open Account select choosing how sales reduce the account's lots (Beancount's booking method)",
  },
  "common.openAccount.bookingDefault": {
    message: "원장 기본값",
    description:
      "Booking method choice that writes no method, so the ledger's own default applies",
  },
  "common.openAccount.bookingHint": {
    message: "선택 사항. 매도 시 어떤 로트를 줄일지 정합니다.",
    description: "Help under the Open Account booking method select",
  },
  // Sidebar labels for pages whose own catalog loads with the page (w1/m51).
  "plaid.sidebar.label": {
    message: "은행 동기화",
    description:
      "Main ledger sidebar nav label for the bank/Plaid page — a stable noun that covers both the not-yet-connected (connect a bank) and already-connected (review bank transactions) states, unlike an action phrase such as 'Connect Bank'",
  },
  "page.bql.query": {
    message: "쿼리",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.budget.budget": {
    message: "예산",
    description: "Page title and label for the budget feature",
  },
  // Shared ledger-page and billing copy; the rest of userSettings loads with
  // the settings pages (w1/m51).
  "userSettings.invite": {
    message: "초대",
    description: "Invite action button",
  },
  "userSettings.dangerZone": {
    message: "위험 구역",
    description: "Section title for dangerous account actions",
  },
  "userSettings.themeLight": {
    message: "라이트",
    description: "Light theme option",
  },
  "userSettings.themeSystem": {
    message: "시스템",
    description: "System theme option (follows OS preference)",
  },
  "userSettings.theme": {
    message: "테마",
    description: "Label for theme selection",
  },
  "userSettings.themeDark": {
    message: "다크",
    description: "Dark theme option",
  },
  "userSettings.currentLanguage": {
    message: "언어",
    description: "Label showing current language selection",
  },
  "userSettings.monthly": {
    message: "매월",
    description: "Monthly frequency option",
  },
  "userSettings.weekly": {
    message: "매주",
    description: "Weekly frequency option",
  },
  "userSettings.manageOnGooglePlay": {
    message: "Google Play에서 관리",
    description: "Link to Google Play's subscriptions page",
  },
  "userSettings.billing": {
    message: "청구",
    description: "Section header for billing management",
  },
  "userSettings.freePlan": {
    message: "무료 플랜",
    description: "Display name for the free tier",
  },
  "userSettings.enterprisePlan": {
    message: "엔터프라이즈",
    description: "Display name for the enterprise tier",
  },
  "userSettings.featureAutomationIntegrations": {
    message: "고급 자동화 및 연동",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureMultiEntity": {
    message: "여러 법인 통합",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureOidcSso": {
    message: "OIDC 기반 통합 인증(SSO)",
    description:
      "Plan feature from the pricing table; OIDC and SSO stay as written",
  },
  "userSettings.featureAutomaticBackups": {
    message: "자동 백업",
    description: "Plan feature from the pricing table",
  },
  "userSettings.deferredStartAppStore": {
    message: "App Store 플랜은 {date}에 종료됩니다. 이 플랜은 그때 시작됩니다.",
    description: "A Stripe plan that starts when an App Store plan ends",
  },
  "userSettings.overlapGooglePlay": {
    message:
      "Google Play 플랜은 {date}까지 유지되며 이 플랜은 오늘 청구됩니다.",
    description:
      "A Stripe plan charged today beside a running Google Play plan",
  },
  "userSettings.deferredStartGooglePlay": {
    message:
      "Google Play 플랜은 {date}에 종료됩니다. 이 플랜은 그때 시작됩니다.",
    description: "A Stripe plan that starts when a Google Play plan ends",
  },
  "userSettings.billedByAppStore": {
    message: "App Store로 청구",
    description: "Billing source on the plan card: the App Store",
  },
  "userSettings.overlapAppStore": {
    message: "App Store 플랜은 {date}까지 유지되며 이 플랜은 오늘 청구됩니다.",
    description: "A Stripe plan charged today beside a running App Store plan",
  },
  "userSettings.billedByGooglePlay": {
    message: "Google Play로 청구",
    description: "Billing source on the plan card: Google Play",
  },
  // Sidebar, Overview and plan copy; the rest of aiAgent loads with Ask AI
  // (w31-routine/760).
  "aiAgent.title": {
    message: "Beancount.io에 질문하기",
    description: "Title for AI chat feature",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "이 장부에 대해 무엇이든 물어보세요...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "질문",
    description: "Button text to submit quick question",
  },
  "aiAgent.upgradeTitle": {
    message: "AI 토큰이 얼마 남지 않았습니다",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message:
      "이번 달 토큰 {max}개 중 {used}개를 사용했습니다. 더 사용하려면 요금제를 업그레이드하세요.",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "업그레이드",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "프리미엄",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "그로스",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "조직",
    description: "Organization tier name",
  },
  "aiAgent.perMonth": {
    message: "/월",
    description: "Per month pricing suffix",
  },
  "aiAgent.tokensPerMonth": {
    message: "{count}토큰 / 월",
    description: "Number of AI tokens included in a tier",
  },
  "aiAgent.popular": {
    message: "인기",
    description: "Badge label for the most popular tier",
  },
  // Named outside their own pages, which load the rest of their keys
  // (w31-routine/761).
  "journal.addNewJournalEntry": {
    message: "새 분개장 항목 추가",
    description: "Aria label for add new journal entry button",
  },
  "journal.balance": {
    message: "잔액",
    description: "Balance entry type",
  },
  "journal.close": {
    message: "닫기",
    description: "Close account entry type filter",
  },
  "journal.custom": {
    message: "사용자 정의",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "상품",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "이벤트",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "쿼리",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "날짜",
    description: "Label for date field",
  },
  "journal.document": {
    message: "문서",
    description: "Document entry type filter",
  },
  "journal.entryNotFound": {
    message: "{ledgerName}에서 항목을 찾을 수 없습니다",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "항목이 수정되거나 삭제되었을 수 있습니다. 항목을 수정하면 링크가 변경됩니다.",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.journal": {
    message: "분개장",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.newEntry": {
    message: "새 항목",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "통화를 찾을 수 없습니다",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "현재 필터에 맞는 분개장 항목이 없습니다.",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noNarrationsFound": {
    message: "서술을 찾을 수 없습니다",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "수취인을 찾을 수 없습니다",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "메모",
    description: "Note entry type",
  },
  "journal.open": {
    message: "열기",
    description: "Open account entry type filter",
  },
  "journal.pad": {
    message: "패드",
    description: "Pad entry type filter",
  },
  "journal.price": {
    message: "가격",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "계정 선택...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "통화 선택...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "서술 선택...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "수취인 선택...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.transaction": {
    message: "거래",
    description: "Singular form of transaction",
  },
  "journal.accountNotOpen": {
    message: "{account} 계정은 이 원장에서 열려 있지 않습니다.",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "{date}에 {account} 계정도 열기",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} 계정은 이 항목보다 앞선 {date}에 닫혔습니다.",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} 계정은 이 항목 이후인 {date}에 열립니다.",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "{account} 계정은 {currencies}만 허용하도록 열려 있어 원장이 {currency}을(를) 거부합니다.",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "page.accounts.account": {
    message: "계정",
    description: "Table column header for account name",
  },
  "page.accounts.accountNeedsChild": {
    message: "{root} 뒤에 이름을 추가하세요. 예를 들면 {example}입니다.",
    description:
      "Validation error for a bare account root. {root} is the configured root and {example} is a valid full account name.",
  },
  "page.accounts.accountMustStartWith": {
    message: "계정명은 다음 중 하나로 시작해야 합니다: {prefixes}",
    description: "Validation error when account prefix is invalid",
  },
  "page.accounts.accountAlreadyOpen": {
    message: "{account} 계정은 이미 열려 있습니다({date}부터).",
    description:
      "Validation error when the account to open is already open; {account} is the name, {date} its open date",
  },
  "page.accounts.accountAlreadyClosed": {
    message:
      "{account} 계정은 {date}에 닫혔으며 Beancount에서는 다시 열 수 없습니다.",
    description:
      "Validation error when the account to open was opened and later closed; {account} is the name, {date} its close date",
  },
  "page.accounts.accountClosesLater": {
    message:
      "{account} 계정은 이 원장에 이미 열려 있으며 {date}에 닫힐 예정입니다.",
    description:
      "Validation error for a duplicate account scheduled to close. {account} is the account name and {date} is its future close date.",
  },
  "page.accounts.accountNameRequired": {
    message: "계정명은 필수입니다",
    description: "Validation error when account name field is empty",
  },
  "page.accounts.accountNameInvalid": {
    message: "공백이나 빈 부분 없이 콜론으로 구분된 계정 구성요소를 사용하세요",
    description:
      "Validation error when the account name is not a complete Beancount account token",
  },
  "page.accounts.accountNameWhitespace": {
    message: "계정 이름에는 공백을 사용할 수 없습니다.",
    description: "Validation error when the account name contains whitespace",
  },
  "page.accounts.accountNameEmptyComponent": {
    message: "빈 부분을 제거하세요. “::”이나 앞뒤의 “:”는 사용할 수 없습니다.",
    description:
      "Validation error when the account name has an empty colon-separated part",
  },
  "page.accounts.accountNameComponentStart": {
    message:
      "각 부분은 대문자나 0~9 숫자로 시작해야 합니다. “{component}”은(는) 그렇지 않습니다(예: Assets:Bank).",
    description:
      "Validation error when a part does not start with an uppercase letter or digit; {component} is that part",
  },
  "page.accounts.accountNameFirstComponentStart": {
    message:
      "{root} 바로 다음 부분은 대문자나 0~9 숫자로 시작해야 합니다. “{component}”은(는) 그렇지 않습니다. 그 아래 부분은 “食” 같은 글자로 시작할 수 있습니다(예: Expenses:Food:食物).",
    description:
      "Validation error when the part right after the root starts with a caseless or titlecase letter, which stock Beancount refuses there; {root} is the root and {component} that part",
  },
  "page.accounts.accountNameRoot": {
    message:
      "“{component}”(으)로는 계정명을 시작할 수 없습니다. 대문자 뒤에 문자, 숫자 또는 하이픈을 붙이세요(예: Assets).",
    description:
      "Validation error when the account's root is not a capital letter followed by letters, digits or hyphens; {component} is the root",
  },
  "page.accounts.accountNameInvalidCharacter": {
    message: "“{component}”에는 문자, 숫자, 하이픈만 사용할 수 있습니다.",
    description:
      "Validation error when a part contains a character other than letters, digits and hyphens; {component} is that part",
  },
  "page.accounts.accounts": {
    message: "계정",
    description: "Page title for the accounts list page",
  },
  "page.accounts.allTypes": {
    message: "모든 유형",
    description: "Filter option to show all event types",
  },
  "page.accounts.closed": {
    message: "폐쇄됨",
    description: "Badge text showing an account is closed",
  },
  "page.accounts.closes": {
    message: "폐쇄 예정",
    description: "Badge before an account's future close date",
  },
  "page.accounts.noAccountsFound": {
    message: "계정을 찾을 수 없습니다",
    description: "Empty state title when no accounts exist or match filters",
  },
  "page.accounts.searchAccounts": {
    message: "계정 검색...",
    description: "Placeholder text for accounts search input",
  },
  "page.accounts.type": {
    message: "유형",
    description: "Table column header for type",
  },
  "page.commodities.commodities": {
    message: "상품",
    description: "Commodities/currencies view in ledger",
  },
  "page.documents.documents": {
    message: "문서",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "파일명",
    description: "Table column header for filename",
  },
  "page.errors.errors": {
    message: "오류",
    description: "Errors in ledger file parsing",
  },
  "page.errors.line": {
    message: "줄",
    description: "Table column header for line number",
  },
  "page.events.events": {
    message: "이벤트",
    description: "Events in the ledger",
  },
  "page.holdings.holdings": {
    message: "보유 자산",
    description: "Holdings/investments view in ledger",
  },
  "page.statistics.statistics": {
    message: "통계",
    description: "Statistics about the ledger",
  },
  "page.settings.makePublicTitle": {
    message: "이 원장을 공개할까요?",
    description:
      "Title of the confirmation before a private ledger becomes public",
  },
  "page.settings.makePublicDescription": {
    message:
      "링크가 있는 누구나, 그리고 검색 엔진이 이 원장의 거래, 잔액, 파일 및 전체 변경 기록을 볼 수 있게 됩니다. 각 파일의 모든 이전 버전과 각 변경 작성자의 이름 및 이메일도 포함됩니다.",
    description: "What becomes visible when a private ledger is made public",
  },
  "page.settings.makePublic": {
    message: "공개하기",
    description: "Button that confirms making a private ledger public",
  },

  "common.earlierSaveTitle": {
    message: "이 항목은 이전 저장으로 이미 장부에 있을 수 있습니다",
    description:
      "Title of the question in New Entry when the entry was not saved, because an earlier save of it, perhaps with other content, got no answer and may be in the ledger",
  },
  "common.earlierSaveDescription": {
    message:
      "이번에는 아무것도 저장되지 않았습니다. 분개장에 이 항목이 있으면 그곳에서 수정하세요. 없으면 1분 후에 다시 저장하거나 다른 항목으로 저장하세요.",
    description:
      "Follows common.earlierSaveTitle. The link common.earlierSaveJournal and the button common.saveAsAnother follow; the form's own button saves again",
  },
  "common.earlierSaveJournal": {
    message: "분개장 보기",
    description:
      "Link in the question of common.earlierSaveTitle that opens the Journal on the day of that earlier save, in a new tab",
  },
  "common.saveAsAnother": {
    message: "다른 항목으로 저장",
    description:
      "Button that saves the entry as one of its own, next to the earlier one",
  },
};

export default koCommon;
