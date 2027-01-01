import type { TranslationEntry } from "@/i18n";

const koPlaid: Record<string, TranslationEntry> = {
  // Common
  "plaid.pageTitle": {
    message: "연결된 계좌",
    description:
      "Page heading for ledger bank connections and imported transactions",
  },
  "plaid.access.adminOnly": {
    message: "장부 소유자나 관리자만 은행을 연결하고 관리할 수 있습니다.",
    description:
      "Notice shown when the viewer cannot administer ledger bank connections",
  },

  // Onboarding State - Header
  "plaid.onboarding.title": {
    message: "계정 연결",
    description: "Main title for onboarding page",
  },
  "plaid.onboarding.subtitle": {
    message: "은행 수준의 암호화로 안전하게 거래 내역을 자동으로 가져오기",
    description: "Subtitle for onboarding page",
  },

  // Onboarding State - Hero Section
  "plaid.onboarding.hero.title": {
    message: "회계 워크플로우 간소화",
    description: "Hero section title",
  },
  "plaid.onboarding.hero.description": {
    message:
      "Plaid를 통해 은행 계좌를 연결하여 거래 내역을 자동으로 가져오고, 수동 데이터 입력 시간을 절약하며, 원장을 실시간으로 최신 상태로 유지하세요.",
    description: "Hero section description",
  },
  "plaid.onboarding.hero.institutionsCount": {
    message: "11,000개 이상의 금융기관",
    description: "Feature highlight - number of supported institutions",
  },
  "plaid.onboarding.hero.bankLevelSecurity": {
    message: "은행 수준의 보안",
    description: "Feature highlight - security feature",
  },
  "plaid.onboarding.hero.realTimeSync": {
    message: "실시간 동기화",
    description: "Feature highlight - real-time syncing",
  },
  "plaid.onboarding.getStarted": {
    message: "시작하기",
    description: "Button text to start connecting bank",
  },

  // Onboarding State - Benefits
  "plaid.onboarding.benefits.title": {
    message: "은행을 연결하는 이유",
    description: "Benefits section title",
  },
  "plaid.onboarding.benefits.automaticImport.title": {
    message: "자동 가져오기",
    description: "Benefit card title for automatic import",
  },
  "plaid.onboarding.benefits.automaticImport.description": {
    message:
      "은행 계좌의 거래 내역을 실시간으로 자동 가져와 수동 입력 시간을 대폭 절감하세요. 데이터 입력이 아닌 분석에 집중할 수 있습니다.",
    description: "Benefit card description for automatic import",
  },
  "plaid.onboarding.benefits.bankLevelSecurity.title": {
    message: "은행 수준의 보안",
    description: "Benefit card title for security",
  },
  "plaid.onboarding.benefits.bankLevelSecurity.description": {
    message:
      "Plaid는 256비트 암호화를 사용하며 수천 개의 금융기관에서 신뢰받고 있습니다. 고객님의 인증 정보는 당사 서버에 저장되지 않습니다.",
    description: "Benefit card description for security",
  },
  "plaid.onboarding.benefits.privacyFirst.title": {
    message: "개인정보 보호 우선",
    description: "Benefit card title for privacy",
  },
  "plaid.onboarding.benefits.privacyFirst.description": {
    message:
      "고객님의 은행 인증 정보를 저장하거나 데이터를 판매하지 않습니다. 재무 정보는 업계 최고 수준의 개인정보 보호 기준으로 보호됩니다.",
    description: "Benefit card description for privacy",
  },

  // Onboarding State - How It Works
  "plaid.onboarding.howItWorks.title": {
    message: "이용 방법",
    description: "How it works section title",
  },
  "plaid.onboarding.howItWorks.description": {
    message: "몇 가지 간단한 단계로 은행 계좌를 연결하세요",
    description: "How it works section description",
  },
  "plaid.onboarding.howItWorks.step1.title": {
    message: "은행 선택",
    description: "Step 1 title",
  },
  "plaid.onboarding.howItWorks.step1.description": {
    message: "11,000개 이상의 지원 금융기관에서 검색",
    description: "Step 1 description",
  },
  "plaid.onboarding.howItWorks.step2.title": {
    message: "안전한 인증",
    description: "Step 2 title",
  },
  "plaid.onboarding.howItWorks.step2.description": {
    message: "은행의 인증 시스템을 통해 안전하게 로그인",
    description: "Step 2 description",
  },
  "plaid.onboarding.howItWorks.step3.title": {
    message: "가져오기 시작",
    description: "Step 3 title",
  },
  "plaid.onboarding.howItWorks.step3.description": {
    message: "거래 내역이 원장에 자동으로 동기화됩니다",
    description: "Step 3 description",
  },

  // Management State
  "plaid.management.connectAnother": {
    message: "다른 은행 연결",
    description:
      "Button text to connect another bank, shown when at least one bank is already connected",
  },
  "plaid.management.connectBank": {
    message: "은행 연결",
    description:
      "Button text to connect a bank, shown on the connections page when no bank is connected yet",
  },
  "plaid.management.connectionsTitle": {
    message: "은행 연결",
    description: "Section title for the list of connected banks",
  },
  "plaid.management.connectionsSubtitle": {
    message: "계좌 매핑을 관리하고, 동기화하고, 은행 연결을 해제하세요.",
    description: "Section subtitle for the list of connected banks",
  },
  "plaid.management.noConnectionsTitle": {
    message: "연결된 은행 없음",
    description:
      "Empty state title on the connections page when no bank is connected",
  },
  "plaid.management.noConnectionsDescription": {
    message: "은행을 연결하여 거래 내역을 자동으로 가져오세요.",
    description:
      "Empty state description on the connections page when no bank is connected",
  },
  "plaid.management.sync": {
    message: "동기화",
    description: "Button text to sync transactions across every connected bank",
  },
  "plaid.management.syncing": {
    message: "동기화 중...",
    description: "Button text while syncing every connected bank",
  },
  "plaid.management.manageBanks": {
    message: "은행 관리",
    description:
      "Button text linking to the dedicated bank-connection management page",
  },
  "plaid.management.toast.error": {
    message: "오류",
    description: "Generic error toast title",
  },
  "plaid.management.toast.syncAllComplete": {
    message: "동기화 완료",
    description: "Toast title after syncing every connected bank",
  },
  "plaid.management.toast.syncAllCompleteDescription": {
    message: "{banks}에서 {transactions} 동기화했습니다.",
    description:
      "Toast description after syncing every connected bank - interpolation: {transactions} is plaid.management.toast.syncAllTransactionsPart, {banks} is plaid.management.toast.syncAllBanksPart; each fragment is pluralized on its own count",
  },
  "plaid.management.toast.syncAllTransactionsPart": {
    message: "새 거래 {count}건을",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {transactions}: the number of new transactions synced, worded to fit that sentence - interpolation: {count} (base key for pluralization)",
  },
  "plaid.management.toast.syncAllTransactionsPart_other": {
    message: "새 거래 {count}건을",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {transactions}: the number of new transactions synced, worded to fit that sentence - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.management.toast.syncAllBanksPart": {
    message: "은행 {count}곳",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {banks}: the number of banks synced, in the grammatical case that sentence needs - interpolation: {count} (base key for pluralization)",
  },
  "plaid.management.toast.syncAllBanksPart_other": {
    message: "은행 {count}곳",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {banks}: the number of banks synced, in the grammatical case that sentence needs - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.management.toast.syncAllSkipped": {
    message: "은행 {count}곳을 다시 연결해야 합니다",
    description:
      "Toast title noting banks skipped by Sync All because they require reauthentication - interpolation: {count} (base key for pluralization)",
  },
  "plaid.management.toast.syncAllSkipped_other": {
    message: "은행 {count}곳을 다시 연결해야 합니다",
    description:
      "Toast title noting banks skipped by Sync All because they require reauthentication - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.management.toast.syncAllStopped": {
    message: "은행 {count}곳을 동기화할 수 없습니다",
    description:
      "Toast title noting disabled banks, which no sign-in and no retry can sync; the bank's card on plaid.management.manageBanks says why - interpolation: {count} (base key for pluralization)",
  },
  "plaid.management.toast.syncAllStopped_other": {
    message: "은행 {count}곳을 동기화할 수 없습니다",
    description:
      "Toast title noting disabled banks, which no sign-in and no retry can sync; the bank's card on plaid.management.manageBanks says why - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.management.toast.syncAllFailedDescription": {
    message: "거래를 동기화하지 못했습니다. 다시 시도해 주세요.",
    description: "Toast description when Sync All fails",
  },
  "plaid.management.toast.syncLoginRequiredDescription": {
    message: "은행에 다시 로그인해야 합니다. 은행 관리에서 다시 연결하세요.",
    description:
      "Toast description when Sync fails because a bank's login expired and the user must sign in to the bank again; Manage Banks is the page named by plaid.management.manageBanks, where plaid.institutionDetail.reconnectBank does it",
  },
  "plaid.bankLinkUnreadable": {
    message:
      "서버가 저장된 은행 연결을 더 이상 읽을 수 없습니다. 서버의 비밀 키가 실수로 변경되었다면 서버 관리자가 이전 키로 되돌리면 되고, 아무것도 사라지지 않습니다. 그렇지 않다면 은행 연결을 해제한 후 다시 연결하세요. 이때 계좌 매핑과 아직 검토를 기다리는 거래가 삭제됩니다.",
    description:
      "Toast description when a bank action (Sync, Reconnect Bank, Manage accounts) fails because the server can no longer decrypt its stored connection to the bank, as after its AUTH_SECRET changed; disconnecting is plaid.institutionDetail.disconnect",
  },

  // Bank Account List
  "plaid.bankAccount.linkedOn": {
    message: "{date}에 연결됨",
    description:
      "Date when bank was linked - interpolation: {date} for formatted date",
  },
  "plaid.bankAccount.status.active": {
    message: "활성",
    description: "Status badge for active bank connection",
  },
  "plaid.bankAccount.status.reauthRequired": {
    message: "재인증 필요",
    description: "Status badge when reauthentication is required",
  },
  "plaid.bankAccount.status.disabled": {
    message: "비활성",
    description: "Status badge for disabled bank connection",
  },

  // Institution Detail - Header
  "plaid.institutionDetail.lastSynced": {
    message: "마지막 동기화",
    description: "Label for last sync timestamp",
  },
  "plaid.institutionDetail.transactionsCount_other": {
    message: "거래 {count}건",
    description: "Transaction count display - interpolation: {count}",
  },
  "plaid.institutionDetail.syncFailed": {
    message: "실패",
    description: "Label when sync fails",
  },
  "plaid.institutionDetail.accessEndsSoon": {
    message:
      "이 은행은 아직 동기화되고 있지만 곧 접근이 종료됩니다. 새 거래를 계속 받으려면 지금 다시 연결하세요.",
    description:
      "Shown on the card of an active bank after Plaid has warned that access to it will end within seven days; plaid.institutionDetail.reconnectBank is the button beside it",
  },
  "plaid.institutionDetail.reconnectUnsupported": {
    message:
      "이 은행을 연결하는 Plaid가 이 연결에 대한 재로그인을 더 이상 지원하지 않습니다. 새 연결은 아직 가능할 수도 있습니다. 보관하려는 거래를 가져온 다음 은행 연결을 해제하고 다시 연결하세요. 연결을 해제하면 계좌 매핑과 아직 검토를 기다리는 거래가 삭제됩니다.",
    description:
      "Shown on a bank's card in place of plaid.institutionDetail.reconnectBank, after Reconnect has failed because Plaid no longer supports the bank",
  },
  "plaid.institutionDetail.reconnecting": {
    message: "재연결 중...",
    description: "Button text while reconnecting",
  },
  "plaid.institutionDetail.reconnectBank": {
    message: "은행 재연결",
    description: "Button text to reconnect bank",
  },
  "plaid.institutionDetail.disconnecting": {
    message: "연결 해제 중...",
    description: "Button text while disconnecting",
  },
  "plaid.institutionDetail.disconnect": {
    message: "연결 해제",
    description: "Button text to disconnect bank",
  },
  "plaid.institutionDetail.disconnectTitle": {
    message: "은행 계좌 연결 해제",
    description: "Alert dialog title for disconnect confirmation",
  },
  "plaid.institutionDetail.disconnectDescription": {
    message:
      "{institutionName} 연결을 해제하시겠습니까? 동기화가 중단되고 계좌 매핑과 아직 검토를 기다리는 거래가 삭제됩니다. 장부의 항목은 그대로 남습니다.",
    description:
      "In the question before a bank is disconnected (plaid.institutionDetail.disconnectTitle) - interpolation: {institutionName} is the bank's name. Shown until the number of transactions is known",
  },
  "plaid.institutionDetail.disconnectDescriptionNoneWaiting": {
    message:
      "{institutionName} 연결을 해제하시겠습니까? 동기화가 중단되고 계좌 매핑이 삭제됩니다. 장부의 항목은 그대로 남습니다.",
    description:
      "In the question before a bank is disconnected (plaid.institutionDetail.disconnectTitle) - interpolation: {institutionName} is the bank's name. For a bank none of whose transactions wait for review",
  },
  "plaid.institutionDetail.disconnectDescriptionWaiting_other": {
    message:
      "{institutionName} 연결을 해제하시겠습니까? 동기화가 중단되고 계좌 매핑과 아직 검토를 기다리는 거래 {count}건이 삭제됩니다. 장부의 항목은 그대로 남습니다.",
    description:
      "In the question before a bank is disconnected (plaid.institutionDetail.disconnectTitle) - interpolation: {institutionName} is the bank's name, and {count} how many of its transactions the user has not put in the ledger yet",
  },
  "plaid.institutionDetail.cancel": {
    message: "취소",
    description: "Cancel button text",
  },

  // Institution Detail - Toast Messages
  "plaid.institutionDetail.toast.bankDisconnected": {
    message: "은행 연결이 해제되었습니다",
    description: "Toast title when bank is disconnected",
  },
  "plaid.institutionDetail.toast.bankDisconnectedDescription": {
    message: "{institutionName} 연결이 해제되었습니다.",
    description:
      "Toast description for disconnect - interpolation: {institutionName}",
  },
  "plaid.institutionDetail.toast.error": {
    message: "오류",
    description: "Generic error toast title",
  },
  "plaid.institutionDetail.toast.disconnectError": {
    message: "은행 계좌 연결 해제에 실패했습니다.",
    description: "Toast description for disconnect error",
  },

  // Account Mapping
  "plaid.accountMapping.selectAccount": {
    message: "계좌 매핑을 설정할 은행 계좌를 선택하세요",
    description: "Placeholder message when no account is selected",
  },
  "plaid.accountMapping.noAccounts": {
    message: "이 은행에서 계좌를 찾을 수 없습니다",
    description: "Message when no accounts are available",
  },
  "plaid.accountMapping.manageAccounts": {
    message: "계좌 관리",
    description:
      "Button that opens Plaid Link so the user can add or remove accounts under a bank",
  },
  "plaid.accountMapping.manageAccountsHint": {
    message: "이 은행이 공유하는 계좌를 추가하거나 제거합니다",
    description: "Tooltip explaining what the manage accounts button does",
  },
  "plaid.accountMapping.manageAccountsRequiresReauth": {
    message: "먼저 이 은행을 다시 연결하세요",
    description:
      "Tooltip shown when the manage accounts button is disabled because the bank needs reauthentication",
  },
  "plaid.accountMapping.addAccounts": {
    message: "계좌 추가",
    description:
      "Button shown in the empty state that opens Plaid Link to share accounts",
  },
  "plaid.accountMapping.manageAccountsLoading": {
    message: "계좌를 업데이트하는 중…",
    description: "Loading label while the manage accounts flow is running",
  },
  "plaid.accountMapping.manageAccountsPreparing": {
    message: "준비 중…",
    description: "Loading label while the Plaid link token is being created",
  },
  "plaid.accountMapping.manageAccountsWaiting": {
    message: "은행 응답을 기다리는 중…",
    description: "Loading label while the user is inside the Plaid Link dialog",
  },
  "plaid.accountMapping.manageAccountsReconciling": {
    message: "변경 사항을 적용하는 중…",
    description: "Loading label while the account list is being reconciled",
  },
  "plaid.accountMapping.manageAccountsUpdatedTitle": {
    message: "계좌가 업데이트되었습니다",
    description: "Toast title after the account list changed",
  },
  "plaid.accountMapping.manageAccountsUpdated": {
    message: "{added}개 추가, {removed}개 제거되었습니다.",
    description: "Toast body summarising how the account list changed",
  },
  "plaid.accountMapping.accountsRemoved": {
    message:
      "더 이상 공유되지 않아 계좌 매핑과 함께 삭제한 계좌: {accounts}. 장부의 항목은 그대로 남습니다. 계좌를 다시 공유하려면 은행 카드에서 계좌 관리를 선택하세요.",
    description:
      "Toast body after Reconnect or Manage accounts, when the user left accounts out in Plaid's window - interpolation: {accounts} is a list of their names, one or more; plaid.accountMapping.manageAccounts is a button on the bank's card",
  },
  "plaid.accountMapping.accountsRemovedWaiting_other": {
    message:
      "더 이상 공유되지 않아 계좌 매핑과 함께 삭제한 계좌: {accounts}. 아직 검토를 기다리던 거래 {count}건도 삭제했습니다. 장부의 항목은 그대로 남습니다. 계좌를 다시 공유하려면 은행 카드에서 계좌 관리를 선택하세요.",
    description:
      "Toast body after Reconnect or Manage accounts, when the user left accounts out in Plaid's window - interpolation: {accounts} is a list of their names, one or more, and {count} is how many of their transactions the user had not put in the ledger yet; plaid.accountMapping.manageAccounts is a button on the bank's card",
  },
  "plaid.accountMapping.manageAccountsNoChangesTitle": {
    message: "계좌 변경 없음",
    description: "Toast title when the account list came back identical",
  },
  "plaid.accountMapping.manageAccountsNoChanges": {
    message:
      "변경된 내용이 없습니다. 일부 은행은 자체 앱이나 웹사이트에서만 공유 계좌를 변경할 수 있습니다.",
    description:
      "Toast body when Plaid completed without offering account selection",
  },
  "plaid.accountMapping.manageAccountsFailedTitle": {
    message: "계좌를 업데이트할 수 없습니다",
    description: "Toast title when the manage accounts flow failed",
  },
  "plaid.accountMapping.manageAccountsFailed": {
    message:
      "은행에는 변경 사항이 저장되었을 수 있습니다. 계좌 관리를 다시 열어 시도하세요.",
    description: "Toast body when the manage accounts flow failed",
  },
  "plaid.accountMapping.manageAccountsCancelledTitle": {
    message: "계좌 변경이 취소되었습니다",
    description: "Toast title when the user closed Plaid Link with an error",
  },
  "plaid.accountMapping.manageAccountsCancelled": {
    message: "계좌를 변경하지 않은 채 Plaid Link가 닫혔습니다.",
    description: "Toast body when the user closed Plaid Link with an error",
  },
  "plaid.accountMapping.title": {
    message: "계좌",
    description:
      "Section label for the account mapping list within a bank card",
  },
  "plaid.accountMapping.currency": {
    message: "통화",
    description: "Label for the account's ledger currency selector",
  },
  "plaid.accountMapping.beancountAccount": {
    message: "Beancount 계좌",
    description: "Label for beancount account input",
  },
  "plaid.accountMapping.placeholder": {
    message: "Assets:Checking",
    description: "Placeholder for account input",
  },
  "plaid.accountMapping.saving": {
    message: "저장 중...",
    description: "Button text while saving",
  },
  "plaid.accountMapping.save": {
    message: "저장",
    description: "Save button text",
  },
  "plaid.accountMapping.cancel": {
    message: "취소",
    description: "Cancel button text",
  },
  "plaid.accountMapping.notMapped": {
    message: "매핑되지 않음",
    description: "Label for unmapped account",
  },
  "plaid.accountMapping.edit": {
    message: "편집",
    description: "Edit button text",
  },
  "plaid.accountMapping.setMapping": {
    message: "매핑 설정",
    description: "Button text to set mapping for unmapped account",
  },
  "plaid.accountMapping.aiSuggested": {
    message: "AI 추천",
    description: "Badge/hint shown next to an AI-prefilled account mapping",
  },
  "plaid.accountMapping.suggestedAccount": {
    message: "AI 추천: {account}",
    description:
      "Inline hint showing the AI-suggested account for an unmapped account - interpolation: {account}",
  },
  "plaid.accountMapping.suggesting": {
    message: "AI 추천을 가져오는 중...",
    description: "Loading label while AI mapping suggestions are fetched",
  },
  "plaid.accountMapping.acceptAllSuggestions": {
    message: "모든 추천 수락 ({count})",
    description:
      "Button text to accept every AI-suggested mapping at once - interpolation: {count}",
  },
  "plaid.accountMapping.accepting": {
    message: "수락하는 중...",
    description: "Button text while accepting all suggestions",
  },

  // Account Mapping - Toast Messages
  "plaid.accountMapping.toast.invalidAccount": {
    message: "잘못된 계좌",
    description: "Toast title for invalid account",
  },
  "plaid.accountMapping.toast.invalidAccountDescription": {
    message: "유효한 Beancount 계좌 이름을 입력해 주세요.",
    description: "Toast description for invalid account",
  },
  "plaid.accountMapping.toast.mappingSaved": {
    message: "매핑이 저장되었습니다",
    description: "Toast title for successful mapping save",
  },
  "plaid.accountMapping.toast.mappingSavedDescription": {
    message:
      "{accountName}이(가) {ledgerAccount}에 매핑되었습니다 ({currency})",
    description:
      "Toast description for mapping save - interpolation: {accountName}, {ledgerAccount}, {currency}",
  },
  "plaid.accountMapping.toast.error": {
    message: "오류",
    description: "Generic error toast title",
  },
  "plaid.accountMapping.toast.errorDescription": {
    message: "계좌 매핑 저장에 실패했습니다.",
    description: "Toast description for save error",
  },
  "plaid.accountMapping.toast.acceptedAll": {
    message: "추천 수락됨",
    description: "Toast title after accepting all AI mapping suggestions",
  },
  "plaid.accountMapping.toast.acceptedAllDescription": {
    message: "AI 추천을 사용해 계좌 {count}개를 매핑했습니다.",
    description:
      "Toast description after accepting all AI mapping suggestions - interpolation: {count} (base key for pluralization)",
  },
  "plaid.accountMapping.toast.acceptedAllDescription_other": {
    message: "AI 추천을 사용해 계좌 {count}개를 매핑했습니다.",
    description:
      "Toast description after accepting all AI mapping suggestions - interpolation: {count} - the only form; this language has no plural inflection",
  },

  // Account Detail Page

  // Transaction Review Table
  "plaid.transactionReview.noPendingTitle": {
    message: "은행 거래가 없습니다",
    description:
      "Title shown when there are no unsynced bank transactions awaiting review",
  },
  "plaid.transactionReview.noPendingDescription": {
    message: "모든 거래가 원장에 동기화되었거나 새로운 거래가 없습니다.",
    description: "Description when no pending transactions",
  },
  "plaid.transactionReview.title": {
    message: "은행 거래",
    description:
      "Card title for the list of unsynced bank transactions awaiting review before submission to the ledger",
  },
  "plaid.transactionReview.description": {
    message: "{count}건의 거래를 검토하고 원장에 제출",
    description:
      "Card description for the transaction review table - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.description_other": {
    message: "{count}건의 거래를 검토하고 원장에 제출",
    description:
      "Card description for the transaction review table - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.transactionReview.submitting": {
    message: "제출 중...",
    description: "Button text while submitting",
  },
  "plaid.transactionReview.submit": {
    message: "제출",
    description: "Submit button text",
  },
  "plaid.transactionReview.searchPlaceholder": {
    message: "가맹점 또는 설명으로 검색...",
    description: "Search input placeholder",
  },
  "plaid.transactionReview.accountsUnread": {
    message:
      "은행 계좌를 불러오지 못했습니다. 그래서 금액에 통화가 표시되지 않으며 은행이나 계좌로 필터링할 수 없습니다.",
    description:
      "Alert above the bank transactions when the list of bank accounts could not be read - followed by the reason and a Try Again button",
  },
  "plaid.transactionReview.filterByBank": {
    message: "은행으로 필터링",
    description:
      "Accessible name for the dropdown that narrows the table to one connected bank",
  },
  "plaid.transactionReview.allBanks": {
    message: "모든 은행",
    description: "Bank filter option that turns bank filtering off",
  },
  "plaid.transactionReview.filterByAccount": {
    message: "은행 계좌로 필터링",
    description:
      "Accessible name for the dropdown that narrows the table to one bank account (the Plaid account, not the Beancount ledger account)",
  },
  "plaid.transactionReview.allAccounts": {
    message: "모든 은행 계좌",
    description: "Bank account filter option that turns account filtering off",
  },
  "plaid.transactionReview.accountsSelected_other": {
    message: "계좌 {count}개 선택됨",
    description:
      "Bank account filter trigger when several accounts are picked - interpolation: {count}",
  },
  "plaid.transactionReview.noMatchingTransactions": {
    message: "현재 필터와 일치하는 거래가 없습니다.",
    description:
      "Shown in place of table rows when the search box or the bank/account filters exclude every transaction",
  },
  "plaid.transactionReview.clearFilters": {
    message: "필터 지우기",
    description:
      "Button that resets the search box and the bank and account filters",
  },
  "plaid.transactionReview.hiddenSelectedNotice": {
    message:
      "선택한 거래 {count}건이 현재 필터로 숨겨져 있지만 제출 또는 삭제 대상에 포함됩니다.",
    description:
      "Notice shown when selected rows fall outside the active filters - they are still submitted or deleted - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.hiddenSelectedNotice_other": {
    message:
      "선택한 거래 {count}건이 현재 필터로 숨겨져 있지만 제출 또는 삭제 대상에 포함됩니다.",
    description:
      "Notice shown when selected rows fall outside the active filters - they are still submitted or deleted - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.transactionReview.setForSelected": {
    message: "선택 항목에 설정",
    description:
      "Button in the Target account column header that gives every selected transaction the same target account",
  },
  "plaid.transactionReview.setForSelectedNoSelection": {
    message: "먼저 거래를 선택해야 대상 계좌를 설정할 수 있습니다.",
    description:
      "Reason shown (tooltip and screen-reader text) while the Set for selected button is disabled because no transaction is selected",
  },
  "plaid.transactionReview.bulkTitle": {
    message: "선택한 거래 {count}건의 대상 계좌 설정",
    description:
      "Heading of the Set for selected panel - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.bulkTitle_other": {
    message: "선택한 거래 {count}건의 대상 계좌 설정",
    description:
      "Heading of the Set for selected panel - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.bulkHiddenNote": {
    message: "그중 {count}건은 현재 필터로 숨겨져 있지만 함께 설정됩니다.",
    description:
      "Note in the Set for selected panel when selected rows fall outside the active filters - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.bulkHiddenNote_other": {
    message: "그중 {count}건은 현재 필터로 숨겨져 있지만 함께 설정됩니다.",
    description:
      "Note in the Set for selected panel when selected rows fall outside the active filters - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.bulkReplaceExisting": {
    message: "이미 설정된 대상 계좌 {count}건도 바꾸기",
    description:
      "Switch label in the Set for selected panel; off keeps targets already set (AI Fill or hand-picked) - interpolation: {count} is how many selected rows already have a target (base key for pluralization)",
  },
  "plaid.transactionReview.bulkReplaceExisting_other": {
    message: "이미 설정된 대상 계좌 {count}건도 바꾸기",
    description:
      "Switch label in the Set for selected panel - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.bulkWillSet": {
    message: "거래 {count}건에 이 계좌가 설정됩니다.",
    description:
      "Summary in the Set for selected panel of how many rows Apply will change - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.bulkWillSet_other": {
    message: "거래 {count}건에 이 계좌가 설정됩니다.",
    description:
      "Summary in the Set for selected panel of how many rows Apply will change - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.bulkApply": {
    message: "적용",
    description:
      "Button in the Set for selected panel that gives the selected transactions the chosen target account",
  },
  "plaid.transactionReview.toast.targetAccountSet": {
    message: "대상 계좌를 설정했습니다",
    description:
      "Toast title after the Set for selected panel has applied an account",
  },
  "plaid.transactionReview.toast.targetAccountSetDescription": {
    message: "거래 {count}건의 대상 계좌를 {account}(으)로 설정했습니다.",
    description:
      "Toast description after Set for selected - interpolation: {count}, {account} (base key for pluralization)",
  },
  "plaid.transactionReview.toast.targetAccountSetDescription_other": {
    message: "거래 {count}건의 대상 계좌를 {account}(으)로 설정했습니다.",
    description:
      "Toast description after Set for selected - interpolation: {count}, {account} - plural form",
  },
  "plaid.transactionReview.selectFilePlaceholder": {
    message: "가져올 파일을 선택하세요",
    description: "Placeholder for the target ledger file picker",
  },
  "plaid.transactionReview.missingAccountsAlert": {
    message: "선택한 거래 {count}건은 제출 전에 대상 계좌가 필요합니다.",
    description:
      "Alert message for missing target accounts - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.missingAccountsAlert_other": {
    message: "선택한 거래 {count}건은 제출 전에 대상 계좌가 필요합니다.",
    description:
      "Alert message for missing target accounts - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.transactionReview.selectAll": {
    message: "모두 선택",
    description: "Checkbox label to select all transactions",
  },
  "plaid.transactionReview.date": {
    message: "날짜",
    description: "Table header for date column",
  },
  "plaid.transactionReview.source": {
    message: "은행",
    description: "Table header for the source institution/account column",
  },
  "plaid.transactionReview.sourceAccount": {
    message: "원본 계좌",
    description:
      "Table header for the editable Beancount source-account column, defaults from the account mapping",
  },
  "plaid.transactionReview.merchant": {
    message: "가맹점",
    description: "Table header for merchant column",
  },
  "plaid.transactionReview.descriptionColumn": {
    message: "설명",
    description: "Table header for description column",
  },
  "plaid.transactionReview.amount": {
    message: "금액",
    description: "Table header for amount column",
  },
  "plaid.transactionReview.targetAccount": {
    message: "대상 계좌",
    description: "Table header for target account column",
  },
  "plaid.transactionReview.aiProcessing": {
    message: "AI 처리 중...",
    description: "Button text while AI is processing",
  },
  "plaid.transactionReview.aiFill": {
    message: "AI 자동 입력",
    description: "Button text for AI categorization",
  },
  "plaid.transactionReview.selectAccountPlaceholder": {
    message: "계좌 선택...",
    description: "Placeholder for account selection dropdown",
  },

  // Transaction Review - Toast Messages
  "plaid.transactionReview.toast.categorizationComplete": {
    message: "분류 완료",
    description: "Toast title when AI categorization completes",
  },
  "plaid.transactionReview.toast.categorizationCompleteDescription_other": {
    message: "AI가 {count}건의 거래에 계좌를 제안했습니다.",
    description:
      "Toast description for categorization complete - interpolation: {count}",
  },
  "plaid.transactionReview.toast.categorizationNoneApplied": {
    message: "대상 계정을 채울 만큼 신뢰도가 높은 제안이 없었습니다.",
    description:
      "Toast description when AI Fill completed but no suggestion for a row on the page was confident enough to fill its target account",
  },
  "plaid.transactionReview.toast.categorizationFailed": {
    message: "분류 실패",
    description: "Toast title when AI categorization fails",
  },
  "plaid.transactionReview.toast.categorizationFailedDescription": {
    message: "거래 분류에 실패했습니다. 다시 시도해 주세요.",
    description: "Toast description for categorization failure",
  },
  "plaid.transactionReview.toast.noTransactionsSelected": {
    message: "선택된 거래가 없습니다",
    description: "Toast title when no transactions are selected",
  },
  "plaid.transactionReview.toast.noTransactionsSelectedDescription": {
    message: "제출할 거래를 하나 이상 선택해 주세요.",
    description: "Toast description for no transactions selected",
  },
  "plaid.transactionReview.toast.missingTargetAccounts": {
    message: "대상 계좌 누락",
    description: "Toast title for missing target accounts",
  },
  "plaid.transactionReview.toast.missingTargetAccountsDescription": {
    message: "선택한 거래 {count}건에 대상 계좌가 필요합니다.",
    description:
      "Toast description for missing accounts - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.toast.missingTargetAccountsDescription_other": {
    message: "선택한 거래 {count}건에 대상 계좌가 필요합니다.",
    description:
      "Toast description for missing accounts - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.transactionReview.toast.transactionsSubmitted": {
    message: "거래가 제출되었습니다",
    description: "Toast title when transactions are submitted",
  },
  "plaid.transactionReview.toast.transactionsSubmittedDescription_other": {
    message: "{count}건의 거래가 원장에 추가되었습니다.",
    description:
      "Toast description for submitted transactions - interpolation: {count}",
  },
  "plaid.transactionReview.toast.submissionFailed": {
    message: "제출 실패",
    description: "Toast title when submission fails",
  },
  "plaid.transactionReview.toast.submissionFailedDescription": {
    message: "거래 제출에 실패했습니다. 다시 시도해 주세요.",
    description: "Toast description for submission failure",
  },
  "plaid.transactionReview.toast.submissionUnconfirmed": {
    message:
      "이미 제출되었을 수 있습니다. 다시 제출하기 전에 분개장을 확인하세요.",
    description:
      "Follows the reason a Submit failed when no answer came back from the ledger, so that the transactions may have been added. Shown beside Submit, or in a message on another page",
  },
  "plaid.transactionReview.delete": {
    message: "삭제",
    description: "Delete button text",
  },
  "plaid.transactionReview.deleting": {
    message: "삭제 중...",
    description: "Button text while deleting",
  },
  "plaid.transactionReview.deleteConfirmTitle": {
    message: "거래를 삭제할까요?",
    description: "Confirmation dialog title for bulk-deleting transactions",
  },
  "plaid.transactionReview.deleteConfirmDescription": {
    message:
      "선택한 거래 {count}건이 이 목록에서 영구적으로 삭제됩니다. 이 작업은 취소할 수 없습니다.",
    description:
      "Confirmation dialog description for bulk-deleting transactions - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.deleteConfirmDescription_other": {
    message:
      "선택한 거래 {count}건이 이 목록에서 영구적으로 삭제됩니다. 이 작업은 취소할 수 없습니다.",
    description:
      "Confirmation dialog description for bulk-deleting transactions - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.transactionReview.toast.transactionsDeleted": {
    message: "거래 삭제됨",
    description: "Toast title when transactions are deleted",
  },
  "plaid.transactionReview.toast.transactionsDeletedDescription": {
    message: "이 목록에서 거래 {count}건을 삭제했습니다.",
    description:
      "Toast description for deleted transactions - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.toast.transactionsDeletedDescription_other": {
    message: "이 목록에서 거래 {count}건을 삭제했습니다.",
    description:
      "Toast description for deleted transactions - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.transactionReview.toast.deletionFailed": {
    message: "삭제 실패",
    description: "Toast title when deletion fails",
  },
  "plaid.transactionReview.toast.deletionFailedDescription": {
    message: "거래를 삭제하지 못했습니다. 다시 시도해 주세요.",
    description: "Toast description for deletion failure",
  },
  "plaid.transactionReview.toast.deletionUnconfirmed": {
    message: "이미 삭제되었을 수 있습니다. 다시 삭제해도 안전합니다.",
    description:
      "Follows the reason a Delete failed when no answer came back, so that the transactions may be gone from the Bank Sync list. Shown in the Delete confirmation, or in a message on another page",
  },
  "plaid.transactionReview.refusal.alreadySynced": {
    message:
      "{row}은(는) 이미 원장에 있습니다. 실패한 것처럼 보였던 이전 제출로 추가되었을 수 있습니다.",
    description:
      "Shown beside Submit when the ledger refuses a row it already imported - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.alreadyInLedger": {
    message:
      "{row}은(는) 이미 원장에 있습니다. 다시 제출하지 말고 이 목록에서 삭제하세요.",
    description:
      "Shown beside Submit when the ledger already holds an entry imported from this bank row - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.pendingInLedger": {
    message:
      "{row}은(는) 이미 원장에 보류 중인 거래로 있습니다. 분개장에서 해당 거래의 날짜와 금액을 이 행에 맞게 수정한 다음, 이 행을 제출하지 말고 목록에서 삭제하세요.",
    description:
      "Shown beside Submit when the ledger already holds the entry imported from this charge while it was pending, perhaps with another date and amount - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.mayBeInLedger": {
    message:
      "은행에서 {row}을(를) 두 번 보냈을 수 있습니다. 날짜와 금액이 같은 거래가 원장이나 이번 제출에 있습니다. 같은 거래라면 이 목록에서 삭제하세요. 다른 거래라면 원장에 직접 추가한 다음 이 목록에서 삭제하세요.",
    description:
      "Shown beside Submit when the ledger, or the same submit, has a transaction of this row's date and amount from before the bank account got a new ID, which may be the same one - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.cannotDeleteSynced": {
    message: "{row}은(는) 이미 원장에 있으므로 이 목록에서 삭제할 수 없습니다.",
    description:
      "Shown in the Delete confirmation when a selected row was already imported into the ledger - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.alreadySyncedRows": {
    message:
      "{rows}은(는) 이미 원장에 있습니다. 실패한 것처럼 보였던 이전 제출로 추가되었을 수 있습니다.",
    description:
      "Shown beside Submit when the ledger refuses several rows it already imported - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.alreadyInLedgerRows": {
    message:
      "{rows}은(는) 이미 원장에 있습니다. 다시 제출하지 말고 이 목록에서 삭제하세요.",
    description:
      "Shown beside Submit when the ledger already holds entries imported from several of these bank rows - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.pendingInLedgerRows": {
    message:
      "{rows}은(는) 이미 원장에 보류 중인 거래로 있습니다. 분개장에서 각 거래의 날짜와 금액을 해당 행에 맞게 수정한 다음, 이 행들을 제출하지 말고 목록에서 삭제하세요.",
    description:
      "Shown beside Submit when the ledger already holds the entries imported from several of these charges while they were pending, perhaps with other dates and amounts - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.mayBeInLedgerRows": {
    message:
      "은행에서 다음 거래를 두 번 보냈을 수 있습니다: {rows}. 날짜와 금액이 같은 거래가 원장이나 이번 제출에 있습니다. 같은 거래는 이 목록에서 삭제하세요. 나머지는 원장에 직접 추가한 다음 이 목록에서 삭제하세요.",
    description:
      "Shown beside Submit when the ledger, or the same submit, has transactions of these rows' dates and amounts from before the bank account got a new ID, which may be the same ones - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.cannotDeleteSyncedRows": {
    message:
      "{rows}은(는) 이미 원장에 있으므로 이 목록에서 삭제할 수 없습니다.",
    description:
      "Shown in the Delete confirmation when several selected rows were already imported into the ledger - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.rowGone": {
    message:
      "{row}은(는) 더 이상 이 목록에 없습니다. 은행 동기화로 대체되었거나 다른 곳에서 제출 또는 삭제되었을 수 있습니다.",
    description:
      "Shown after a refused Submit or Delete when a selected row is no longer staged on the server, once the list was read again without it - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.rowsGone": {
    message:
      "{rows}은(는) 더 이상 이 목록에 없습니다. 은행 동기화로 대체되었거나 다른 곳에서 제출 또는 삭제되었을 수 있습니다.",
    description:
      "Shown after a refused Submit or Delete when several selected rows are no longer staged on the server, once the list was read again without them - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.othersKept": {
    message: "이제 목록이 최신 상태이며 나머지 선택 항목은 그대로입니다.",
    description:
      "Follows the reason a Submit or Delete was refused, when the rows it was about have left the list and other rows are still selected",
  },
  "plaid.transactionReview.refusal.moreRows": {
    message: "다른 {count}건",
    description:
      "Last item of the list of rows in a refusal that names only the first ten, as in 'A, B and 3 more' - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.refusal.moreRows_other": {
    message: "다른 {count}건",
    description:
      "Last item of the list of rows in a refusal that names only the first ten, as in 'A, B and 3 more' - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.refusal.fileNotFound": {
    message: "파일 {file}이(가) 이 원장에 없습니다. 다른 파일을 선택하세요.",
    description:
      "Shown beside Submit when the chosen target file does not exist in the ledger - interpolation: {file} is the file path",
  },
  "plaid.transactionReview.refusal.optionFile": {
    message:
      "원장의 {option} 옵션이 이 거래를 {file}(으)로 보내지만, 이 파일은 사용할 수 없습니다. 가져올 파일을 선택하거나 옵션을 수정하세요.",
    description:
      "Shown beside Submit when no target file is chosen and the ledger's own option for where transactions go names a file outside the ledger or with a name not every system can store - interpolation: {option} is the option's name as written in the ledger (transaction_file), {file} is the file path",
  },
  "plaid.transactionReview.refusal.accountNotMapped": {
    message:
      "{account}에 원장 계정이 없습니다. 해당 행에 원본 계좌를 지정하거나 계좌 관리에서 연결하세요.",
    description:
      "Shown beside Submit when a bank account has no ledger account mapped and a row of it has no source account - interpolation: {account} is the bank account's name",
  },
  "plaid.transactionReview.duplicates.title": {
    message: "선택한 거래 {count}건이 이미 원장에 있을 수 있습니다",
    description:
      "Title of the question beside Submit about selected bank rows that look like transactions the ledger has already, as after a bank was disconnected and connected again - interpolation: {count} is how many - base key for pluralization",
  },
  "plaid.transactionReview.duplicates.title_other": {
    message: "선택한 거래 {count}건이 이미 원장에 있을 수 있습니다",
    description:
      "Title of the question beside Submit about selected bank rows that look like transactions the ledger has already, as after a bank was disconnected and connected again - interpolation: {count} is how many - plural form",
  },
  "plaid.transactionReview.duplicates.description": {
    message:
      "각 거래가 어떤 거래와 비슷한지 목록에 표시됩니다. 같은 거래라면 이 목록에서 삭제하세요. 제출하면 금액이 두 번 계산됩니다. 은행 연결을 해제했다가 다시 연결하면 이전 거래가 한 번 더 전송됩니다.",
    description:
      "What to do about the selected bank rows that look like transactions in the ledger. The list marks each row with plaid.transactionReview.duplicates.like, and the buttons plaid.transactionReview.duplicates.submitOthers and plaid.transactionReview.duplicates.submitAnyway follow",
  },
  "plaid.transactionReview.duplicates.submitOthers": {
    message: "나머지만 제출",
    description:
      "Button that submits the selected bank rows except those that look like transactions in the ledger",
  },
  "plaid.transactionReview.duplicates.submitAnyway": {
    message: "그래도 제출",
    description:
      "Button that submits all selected bank rows, also those that look like transactions in the ledger",
  },
  "plaid.transactionReview.duplicates.like": {
    message: "원장의 {transaction}와(과) 비슷함",
    description:
      "Mark on a bank row that may be in the ledger already - interpolation: {transaction} is the ledger's transaction, its payee then its date in parentheses",
  },
  "plaid.transactionReview.duplicates.notCheckedDescription": {
    message:
      "원장을 확인할 수 없어 아무것도 제출되지 않았습니다. 잠시 후 다시 제출하세요. 그래도 제출하면 이미 원장에 있는 거래는 두 번 계산됩니다.",
    description:
      "What the question beside Submit says when the ledger did not answer whether it has the selected bank rows, in place of plaid.transactionReview.duplicates.description. Submit again is the ordinary Submit button, and submit anyway is the button plaid.transactionReview.duplicates.submitAnyway",
  },
  "plaid.transactionReview.duplicates.notChecked": {
    message: "원장과 대조하지 못함",
    description:
      "Mark on a bank row (a transaction) of which the ledger did not say whether it has it, in place of plaid.transactionReview.duplicates.like",
  },
  "plaid.institutionNotFound": {
    message: "기관을 찾을 수 없습니다",
    description: "Empty state when a Plaid institution is unavailable",
  },
  "plaid.transactionReview.selectTransaction": {
    message: "거래 선택 {transaction}",
    description: "Accessible label for selecting a Plaid transaction",
  },
  "plaid.connection.cancelled": {
    message: "연결이 취소되었습니다.",
    description: "Toast title when Plaid connection is cancelled",
  },
  "plaid.connection.linkClosed": {
    message: "Plaid 링크가 닫혔습니다.",
    description: "Toast description when Plaid Link closes",
  },
  "plaid.connection.alreadyExists": {
    message: "연결이 이미 존재합니다",
    description: "Toast title for a duplicate Plaid connection",
  },
  "plaid.connection.alreadyExistsDescription": {
    message:
      "{institution}은(는) 이미 이 장부에 연결되어 있습니다. 계좌를 추가하거나 제거하려면 은행 카드에서 계좌 관리를 선택하세요.",
    description:
      "Toast description shown when the user connects a bank that the ledger has already - interpolation: {institution} is the bank's name; plaid.accountMapping.manageAccounts is a button on the bank's card",
  },
  "plaid.connection.alreadyNeedsSignIn": {
    message:
      "{institution}은(는) 이미 연결되어 있지만 다시 로그인해야 합니다. 다시 연결하면서 같은 계좌를 선택하세요. 선택하지 않은 계좌는 매핑 및 검토 대기 중인 거래와 함께 여기에서 삭제됩니다.",
    description:
      "Toast description shown when the user connects a bank that the ledger has already - interpolation: {institution} is the bank's name. That bank needs a new sign-in, or will within days; plaid.institutionDetail.reconnectBank is the button beside it",
  },
  "plaid.connection.alreadyEnded": {
    message:
      "{institution}은(는) 이미 연결되어 있지만 새 거래가 들어오지 않으며, 다시 로그인해도 달라지지 않습니다. 할 수 있는 일은 은행 카드에 나와 있습니다.",
    description:
      "Toast description shown when the user connects a bank that the ledger has already - interpolation: {institution} is the bank's name. No sign-in can make that bank sync again; the bank's card says why and what helps",
  },
  "plaid.connection.showBank": {
    message: "은행 보기",
    description:
      "Button on the toast about a bank that the ledger has already; leads to the bank's card",
  },
  "plaid.connection.connected": {
    message: "은행이 연결되었습니다",
    description: "Toast title when a bank was connected",
  },
  "plaid.connection.connectedDescription": {
    message: "{institutionName} 연결이 완료되었습니다.",
    description:
      "Toast description when a bank was connected - interpolation: {institutionName}",
  },
  "plaid.connection.failed": {
    message: "연결 실패",
    description: "Toast title when Plaid connection fails",
  },
  "plaid.connection.ledgerDeleted": {
    message: "이 장부가 삭제되어 은행이 연결되지 않았습니다.",
    description:
      "Toast description when the ledger was deleted while a bank was being connected to it",
  },
  "plaid.connection.accountDeleted": {
    message: "계정이 삭제되어 은행이 연결되지 않았습니다.",
    description:
      "Toast description when the user's Beancount.io account was deleted while they connected a bank",
  },
  "plaid.connection.connecting": {
    message: "연결 중…",
    description: "Status while connecting a bank",
  },
  "plaid.connection.preparing": {
    message: "준비 중…",
    description: "Status while preparing Plaid Link",
  },
  "plaid.connection.waitingForAuthorization": {
    message: "승인을 기다리는 중…",
    description: "Status while waiting for Plaid authorization",
  },
  "plaid.connection.finalizing": {
    message: "마무리 중…",
    description: "Status while finalizing a Plaid connection",
  },
  "plaid.reauth.reconnected": {
    message: "은행이 다시 연결됨",
    description: "Toast title after reconnecting a bank",
  },
  "plaid.reauth.reconnectedDescription": {
    message: "귀하의 은행 계좌가 성공적으로 다시 연결되었습니다.",
    description: "Toast description after reconnecting a bank",
  },
  "plaid.reauth.statusUpdateFailed": {
    message: "상태 업데이트 실패",
    description: "Toast title when a reconnected bank status cannot update",
  },
  "plaid.reauth.statusUpdateFailedDescription": {
    message:
      "재연결에 성공했지만 상태 업데이트에 실패했습니다. 페이지를 새로고침하세요.",
    description:
      "Toast description when status update fails after reconnection",
  },
  "plaid.reauth.cancelled": {
    message: "재연결이 취소되었습니다.",
    description: "Toast title when bank reconnection is cancelled",
  },
  "plaid.reauth.linkClosed": {
    message: "Plaid Link가 재접속 없이 종료되었습니다.",
    description: "Toast description when Plaid Link closes during reconnection",
  },
  "plaid.reauth.failed": {
    message: "재연결 실패",
    description: "Toast title when bank reconnection fails",
  },
  "plaid.reauth.reconnecting": {
    message: "다시 연결하는 중…",
    description: "Status while reconnecting a bank",
  },
  "plaid.reauth.updatingStatus": {
    message: "상태 업데이트 중…",
    description: "Status while updating a reconnected bank",
  },
};

export default koPlaid;
