import type { TranslationEntry } from "@/i18n";

const jaPlaid: Record<string, TranslationEntry> = {
  // Common
  "plaid.pageTitle": {
    message: "接続済み口座",
    description:
      "Page heading for ledger bank connections and imported transactions",
  },
  "plaid.access.adminOnly": {
    message: "銀行の接続と管理ができるのは、帳簿の所有者または管理者のみです。",
    description:
      "Notice shown when the viewer cannot administer ledger bank connections",
  },

  // Onboarding State - Header
  "plaid.onboarding.title": {
    message: "口座を接続",
    description: "Main title for onboarding page",
  },
  "plaid.onboarding.subtitle": {
    message: "銀行レベルの暗号化で安全に取引を自動インポート",
    description: "Subtitle for onboarding page",
  },

  // Onboarding State - Hero Section
  "plaid.onboarding.hero.title": {
    message: "会計ワークフローを効率化",
    description: "Hero section title",
  },
  "plaid.onboarding.hero.description": {
    message:
      "Plaid を通じて銀行口座を連携し、取引を自動インポート。手動データ入力の手間を省き、台帳をリアルタイムで最新の状態に保ちます。",
    description: "Hero section description",
  },
  "plaid.onboarding.hero.institutionsCount": {
    message: "11,000以上の金融機関",
    description: "Feature highlight - number of supported institutions",
  },
  "plaid.onboarding.hero.bankLevelSecurity": {
    message: "銀行レベルのセキュリティ",
    description: "Feature highlight - security feature",
  },
  "plaid.onboarding.hero.realTimeSync": {
    message: "リアルタイム同期",
    description: "Feature highlight - real-time syncing",
  },
  "plaid.onboarding.getStarted": {
    message: "始める",
    description: "Button text to start connecting bank",
  },

  // Onboarding State - Benefits
  "plaid.onboarding.benefits.title": {
    message: "銀行を連携するメリット",
    description: "Benefits section title",
  },
  "plaid.onboarding.benefits.automaticImport.title": {
    message: "自動インポート",
    description: "Benefit card title for automatic import",
  },
  "plaid.onboarding.benefits.automaticImport.description": {
    message:
      "銀行口座の取引をリアルタイムで自動インポートし、手動入力の手間を大幅に削減。データ入力ではなく分析に集中できます。",
    description: "Benefit card description for automatic import",
  },
  "plaid.onboarding.benefits.bankLevelSecurity.title": {
    message: "銀行レベルのセキュリティ",
    description: "Benefit card title for security",
  },
  "plaid.onboarding.benefits.bankLevelSecurity.description": {
    message:
      "Plaid は256ビット暗号化を使用し、数千の金融機関から信頼されています。お客様の認証情報はサーバーに保存されません。",
    description: "Benefit card description for security",
  },
  "plaid.onboarding.benefits.privacyFirst.title": {
    message: "プライバシー優先",
    description: "Benefit card title for privacy",
  },
  "plaid.onboarding.benefits.privacyFirst.description": {
    message:
      "お客様の銀行認証情報を保存したり、データを販売することは一切ありません。財務情報は業界最高水準のプライバシー基準で保護されています。",
    description: "Benefit card description for privacy",
  },

  // Onboarding State - How It Works
  "plaid.onboarding.howItWorks.title": {
    message: "仕組み",
    description: "How it works section title",
  },
  "plaid.onboarding.howItWorks.description": {
    message: "いくつかの簡単なステップで銀行口座を連携",
    description: "How it works section description",
  },
  "plaid.onboarding.howItWorks.step1.title": {
    message: "銀行を選択",
    description: "Step 1 title",
  },
  "plaid.onboarding.howItWorks.step1.description": {
    message: "11,000以上の対応金融機関から検索",
    description: "Step 1 description",
  },
  "plaid.onboarding.howItWorks.step2.title": {
    message: "安全な認証",
    description: "Step 2 title",
  },
  "plaid.onboarding.howItWorks.step2.description": {
    message: "銀行の認証システムを通じて安全にログイン",
    description: "Step 2 description",
  },
  "plaid.onboarding.howItWorks.step3.title": {
    message: "インポート開始",
    description: "Step 3 title",
  },
  "plaid.onboarding.howItWorks.step3.description": {
    message: "取引が自動的に台帳に同期されます",
    description: "Step 3 description",
  },

  // Management State
  "plaid.management.connectAnother": {
    message: "別の銀行を連携",
    description:
      "Button text to connect another bank, shown when at least one bank is already connected",
  },
  "plaid.management.connectBank": {
    message: "銀行を連携",
    description:
      "Button text to connect a bank, shown on the connections page when no bank is connected yet",
  },
  "plaid.management.connectionsTitle": {
    message: "銀行連携",
    description: "Section title for the list of connected banks",
  },
  "plaid.management.connectionsSubtitle": {
    message: "口座マッピングの管理、同期、銀行の連携解除を行います。",
    description: "Section subtitle for the list of connected banks",
  },
  "plaid.management.noConnectionsTitle": {
    message: "銀行が連携されていません",
    description:
      "Empty state title on the connections page when no bank is connected",
  },
  "plaid.management.noConnectionsDescription": {
    message: "銀行を連携すると、取引が自動的にインポートされます。",
    description:
      "Empty state description on the connections page when no bank is connected",
  },
  "plaid.management.sync": {
    message: "同期",
    description: "Button text to sync transactions across every connected bank",
  },
  "plaid.management.syncing": {
    message: "同期中...",
    description: "Button text while syncing every connected bank",
  },
  "plaid.management.manageBanks": {
    message: "銀行を管理",
    description:
      "Button text linking to the dedicated bank-connection management page",
  },
  "plaid.management.toast.error": {
    message: "エラー",
    description: "Generic error toast title",
  },
  "plaid.management.toast.syncAllComplete": {
    message: "同期が完了しました",
    description: "Toast title after syncing every connected bank",
  },
  "plaid.management.toast.syncAllCompleteDescription": {
    message: "{banks}から{transactions}を同期しました。",
    description:
      "Toast description after syncing every connected bank - interpolation: {transactions} is plaid.management.toast.syncAllTransactionsPart, {banks} is plaid.management.toast.syncAllBanksPart; each fragment is pluralized on its own count",
  },
  "plaid.management.toast.syncAllTransactionsPart": {
    message: "{count} 件の新しい取引",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {transactions}: the number of new transactions synced, worded to fit that sentence - interpolation: {count} (base key for pluralization)",
  },
  "plaid.management.toast.syncAllTransactionsPart_other": {
    message: "{count} 件の新しい取引",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {transactions}: the number of new transactions synced, worded to fit that sentence - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.management.toast.syncAllBanksPart": {
    message: "{count} 件の銀行",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {banks}: the number of banks synced, in the grammatical case that sentence needs - interpolation: {count} (base key for pluralization)",
  },
  "plaid.management.toast.syncAllBanksPart_other": {
    message: "{count} 件の銀行",
    description:
      "Fragment of plaid.management.toast.syncAllCompleteDescription filling {banks}: the number of banks synced, in the grammatical case that sentence needs - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.management.toast.syncAllSkipped": {
    message: "{count} 件の銀行で再接続が必要です",
    description:
      "Toast title noting banks skipped by Sync All because they require reauthentication - interpolation: {count} (base key for pluralization)",
  },
  "plaid.management.toast.syncAllSkipped_other": {
    message: "{count} 件の銀行で再接続が必要です",
    description:
      "Toast title noting banks skipped by Sync All because they require reauthentication - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.management.toast.syncAllStopped": {
    message: "{count} 件の銀行を同期できません",
    description:
      "Toast title noting disabled banks, which no sign-in and no retry can sync; the bank's card on plaid.management.manageBanks says why - interpolation: {count} (base key for pluralization)",
  },
  "plaid.management.toast.syncAllStopped_other": {
    message: "{count} 件の銀行を同期できません",
    description:
      "Toast title noting disabled banks, which no sign-in and no retry can sync; the bank's card on plaid.management.manageBanks says why - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.management.toast.syncAllFailedDescription": {
    message: "取引の同期に失敗しました。もう一度お試しください。",
    description: "Toast description when Sync All fails",
  },
  "plaid.management.toast.syncLoginRequiredDescription": {
    message:
      "銀行への再ログインが必要です。「銀行を管理」で再接続してください。",
    description:
      "Toast description when Sync fails because a bank's login expired and the user must sign in to the bank again; Manage Banks is the page named by plaid.management.manageBanks, where plaid.institutionDetail.reconnectBank does it",
  },
  "plaid.bankLinkUnreadable": {
    message:
      "サーバーは、保存されている銀行への接続を読み取れなくなりました。サーバーのシークレットが誤って変更された場合は、サーバーの管理者が元の値に戻せば何も失われません。そうでない場合は、銀行を切断してからもう一度接続してください。その際、口座マッピングと確認待ちの取引は削除されます。",
    description:
      "Toast description when a bank action (Sync, Reconnect Bank, Manage accounts) fails because the server can no longer decrypt its stored connection to the bank, as after its AUTH_SECRET changed; disconnecting is plaid.institutionDetail.disconnect",
  },

  // Bank Account List
  "plaid.bankAccount.linkedOn": {
    message: "{date}に連携",
    description:
      "Date when bank was linked - interpolation: {date} for formatted date",
  },
  "plaid.bankAccount.status.active": {
    message: "有効",
    description: "Status badge for active bank connection",
  },
  "plaid.bankAccount.status.reauthRequired": {
    message: "再認証が必要",
    description: "Status badge when reauthentication is required",
  },
  "plaid.bankAccount.status.disabled": {
    message: "無効",
    description: "Status badge for disabled bank connection",
  },

  // Institution Detail - Header
  "plaid.institutionDetail.lastSynced": {
    message: "最終同期",
    description: "Label for last sync timestamp",
  },
  "plaid.institutionDetail.transactionsCount_other": {
    message: "{count}件の取引",
    description: "Transaction count display - interpolation: {count}",
  },
  "plaid.institutionDetail.syncFailed": {
    message: "失敗",
    description: "Label when sync fails",
  },
  "plaid.institutionDetail.accessEndsSoon": {
    message:
      "この銀行は現在も同期されていますが、まもなくアクセスが終了します。新しい取引を引き続き取り込むには、今すぐ再接続してください。",
    description:
      "Shown on the card of an active bank after Plaid has warned that access to it will end within seven days; plaid.institutionDetail.reconnectBank is the button beside it",
  },
  "plaid.institutionDetail.reconnectUnsupported": {
    message:
      "この銀行を接続している Plaid は、この接続での再ログインに対応しなくなりました。新しい接続であれば、まだ利用できる可能性があります。残しておきたい取引をインポートしてから、銀行を切断し、もう一度接続してください。切断すると、口座マッピングと確認待ちの取引は削除されます。",
    description:
      "Shown on a bank's card in place of plaid.institutionDetail.reconnectBank, after Reconnect has failed because Plaid no longer supports the bank",
  },
  "plaid.institutionDetail.reconnecting": {
    message: "再接続中...",
    description: "Button text while reconnecting",
  },
  "plaid.institutionDetail.reconnectBank": {
    message: "銀行を再接続",
    description: "Button text to reconnect bank",
  },
  "plaid.institutionDetail.disconnecting": {
    message: "切断中...",
    description: "Button text while disconnecting",
  },
  "plaid.institutionDetail.disconnect": {
    message: "切断",
    description: "Button text to disconnect bank",
  },
  "plaid.institutionDetail.disconnectTitle": {
    message: "銀行口座の連携を解除",
    description: "Alert dialog title for disconnect confirmation",
  },
  "plaid.institutionDetail.disconnectDescription": {
    message:
      "{institutionName}との連携を解除してもよいですか？自動同期が停止し、口座マッピングと確認待ちの取引が削除されます。台帳のエントリは残ります。",
    description:
      "In the question before a bank is disconnected (plaid.institutionDetail.disconnectTitle) - interpolation: {institutionName} is the bank's name. Shown until the number of transactions is known",
  },
  "plaid.institutionDetail.disconnectDescriptionNoneWaiting": {
    message:
      "{institutionName}との連携を解除してもよいですか？自動同期が停止し、口座マッピングが削除されます。台帳のエントリは残ります。",
    description:
      "In the question before a bank is disconnected (plaid.institutionDetail.disconnectTitle) - interpolation: {institutionName} is the bank's name. For a bank none of whose transactions wait for review",
  },
  "plaid.institutionDetail.disconnectDescriptionWaiting_other": {
    message:
      "{institutionName}との連携を解除してもよいですか？自動同期が停止し、口座マッピングと確認待ちの取引 {count} 件が削除されます。台帳のエントリは残ります。",
    description:
      "In the question before a bank is disconnected (plaid.institutionDetail.disconnectTitle) - interpolation: {institutionName} is the bank's name, and {count} how many of its transactions the user has not put in the ledger yet",
  },
  "plaid.institutionDetail.cancel": {
    message: "キャンセル",
    description: "Cancel button text",
  },

  // Institution Detail - Toast Messages
  "plaid.institutionDetail.toast.bankDisconnected": {
    message: "銀行の連携を解除しました",
    description: "Toast title when bank is disconnected",
  },
  "plaid.institutionDetail.toast.bankDisconnectedDescription": {
    message: "{institutionName}の連携を解除しました。",
    description:
      "Toast description for disconnect - interpolation: {institutionName}",
  },
  "plaid.institutionDetail.toast.error": {
    message: "エラー",
    description: "Generic error toast title",
  },
  "plaid.institutionDetail.toast.disconnectError": {
    message: "銀行口座の連携解除に失敗しました。",
    description: "Toast description for disconnect error",
  },

  // Account Mapping
  "plaid.accountMapping.selectAccount": {
    message: "口座マッピングを設定する銀行口座を選択してください",
    description: "Placeholder message when no account is selected",
  },
  "plaid.accountMapping.noAccounts": {
    message: "この銀行の口座が見つかりません",
    description: "Message when no accounts are available",
  },
  "plaid.accountMapping.manageAccounts": {
    message: "口座を管理",
    description:
      "Button that opens Plaid Link so the user can add or remove accounts under a bank",
  },
  "plaid.accountMapping.manageAccountsHint": {
    message: "この銀行が共有する口座を追加または削除します",
    description: "Tooltip explaining what the manage accounts button does",
  },
  "plaid.accountMapping.manageAccountsRequiresReauth": {
    message: "先にこの銀行を再接続してください",
    description:
      "Tooltip shown when the manage accounts button is disabled because the bank needs reauthentication",
  },
  "plaid.accountMapping.addAccounts": {
    message: "口座を追加",
    description:
      "Button shown in the empty state that opens Plaid Link to share accounts",
  },
  "plaid.accountMapping.manageAccountsLoading": {
    message: "口座を更新しています…",
    description: "Loading label while the manage accounts flow is running",
  },
  "plaid.accountMapping.manageAccountsPreparing": {
    message: "準備しています…",
    description: "Loading label while the Plaid link token is being created",
  },
  "plaid.accountMapping.manageAccountsWaiting": {
    message: "銀行の応答を待っています…",
    description: "Loading label while the user is inside the Plaid Link dialog",
  },
  "plaid.accountMapping.manageAccountsReconciling": {
    message: "変更を適用しています…",
    description: "Loading label while the account list is being reconciled",
  },
  "plaid.accountMapping.manageAccountsUpdatedTitle": {
    message: "口座を更新しました",
    description: "Toast title after the account list changed",
  },
  "plaid.accountMapping.manageAccountsUpdated": {
    message: "{added} 件追加、{removed} 件削除しました。",
    description: "Toast body summarising how the account list changed",
  },
  "plaid.accountMapping.accountsRemoved": {
    message:
      "共有されなくなったため、口座マッピングとともに削除した口座: {accounts}。台帳のエントリは残ります。口座をもう一度共有するには、銀行のカードで「口座を管理」を選択してください。",
    description:
      "Toast body after Reconnect or Manage accounts, when the user left accounts out in Plaid's window - interpolation: {accounts} is a list of their names, one or more; plaid.accountMapping.manageAccounts is a button on the bank's card",
  },
  "plaid.accountMapping.accountsRemovedWaiting_other": {
    message:
      "共有されなくなったため、口座マッピングとともに削除した口座: {accounts}。確認待ちの取引 {count} 件も削除しました。台帳のエントリは残ります。口座をもう一度共有するには、銀行のカードで「口座を管理」を選択してください。",
    description:
      "Toast body after Reconnect or Manage accounts, when the user left accounts out in Plaid's window - interpolation: {accounts} is a list of their names, one or more, and {count} is how many of their transactions the user had not put in the ledger yet; plaid.accountMapping.manageAccounts is a button on the bank's card",
  },
  "plaid.accountMapping.manageAccountsNoChangesTitle": {
    message: "口座の変更はありません",
    description: "Toast title when the account list came back identical",
  },
  "plaid.accountMapping.manageAccountsNoChanges": {
    message:
      "変更はありませんでした。銀行によっては、共有する口座を自社のアプリまたはウェブサイトからのみ変更できます。",
    description:
      "Toast body when Plaid completed without offering account selection",
  },
  "plaid.accountMapping.manageAccountsFailedTitle": {
    message: "口座を更新できませんでした",
    description: "Toast title when the manage accounts flow failed",
  },
  "plaid.accountMapping.manageAccountsFailed": {
    message:
      "銀行側では変更が保存されている可能性があります。「口座を管理」をもう一度開いてお試しください。",
    description: "Toast body when the manage accounts flow failed",
  },
  "plaid.accountMapping.manageAccountsCancelledTitle": {
    message: "口座の変更をキャンセルしました",
    description: "Toast title when the user closed Plaid Link with an error",
  },
  "plaid.accountMapping.manageAccountsCancelled": {
    message: "口座を変更せずに Plaid Link が閉じられました。",
    description: "Toast body when the user closed Plaid Link with an error",
  },
  "plaid.accountMapping.title": {
    message: "口座",
    description:
      "Section label for the account mapping list within a bank card",
  },
  "plaid.accountMapping.currency": {
    message: "通貨",
    description: "Label for the account's ledger currency selector",
  },
  "plaid.accountMapping.beancountAccount": {
    message: "Beancount 口座",
    description: "Label for beancount account input",
  },
  "plaid.accountMapping.placeholder": {
    message: "Assets:Checking",
    description: "Placeholder for account input",
  },
  "plaid.accountMapping.saving": {
    message: "保存中...",
    description: "Button text while saving",
  },
  "plaid.accountMapping.save": {
    message: "保存",
    description: "Save button text",
  },
  "plaid.accountMapping.cancel": {
    message: "キャンセル",
    description: "Cancel button text",
  },
  "plaid.accountMapping.notMapped": {
    message: "未マッピング",
    description: "Label for unmapped account",
  },
  "plaid.accountMapping.edit": {
    message: "編集",
    description: "Edit button text",
  },
  "plaid.accountMapping.setMapping": {
    message: "マッピングを設定",
    description: "Button text to set mapping for unmapped account",
  },
  "plaid.accountMapping.aiSuggested": {
    message: "AIの提案",
    description: "Badge/hint shown next to an AI-prefilled account mapping",
  },
  "plaid.accountMapping.suggestedAccount": {
    message: "AIの提案: {account}",
    description:
      "Inline hint showing the AI-suggested account for an unmapped account - interpolation: {account}",
  },
  "plaid.accountMapping.suggesting": {
    message: "AIの提案を取得中...",
    description: "Loading label while AI mapping suggestions are fetched",
  },
  "plaid.accountMapping.acceptAllSuggestions": {
    message: "すべての提案を承認（{count}）",
    description:
      "Button text to accept every AI-suggested mapping at once - interpolation: {count}",
  },
  "plaid.accountMapping.accepting": {
    message: "承認中...",
    description: "Button text while accepting all suggestions",
  },

  // Account Mapping - Toast Messages
  "plaid.accountMapping.toast.invalidAccount": {
    message: "無効な口座",
    description: "Toast title for invalid account",
  },
  "plaid.accountMapping.toast.invalidAccountDescription": {
    message: "有効な Beancount 口座名を入力してください。",
    description: "Toast description for invalid account",
  },
  "plaid.accountMapping.toast.mappingSaved": {
    message: "マッピングを保存しました",
    description: "Toast title for successful mapping save",
  },
  "plaid.accountMapping.toast.mappingSavedDescription": {
    message: "{accountName}を{ledgerAccount}にマッピングしました（{currency}）",
    description:
      "Toast description for mapping save - interpolation: {accountName}, {ledgerAccount}, {currency}",
  },
  "plaid.accountMapping.toast.error": {
    message: "エラー",
    description: "Generic error toast title",
  },
  "plaid.accountMapping.toast.errorDescription": {
    message: "口座マッピングの保存に失敗しました。",
    description: "Toast description for save error",
  },
  "plaid.accountMapping.toast.acceptedAll": {
    message: "提案を承認しました",
    description: "Toast title after accepting all AI mapping suggestions",
  },
  "plaid.accountMapping.toast.acceptedAllDescription": {
    message: "AIの提案を使用して{count}件の口座をマッピングしました。",
    description:
      "Toast description after accepting all AI mapping suggestions - interpolation: {count} (base key for pluralization)",
  },
  "plaid.accountMapping.toast.acceptedAllDescription_other": {
    message: "AIの提案を使用して{count}件の口座をマッピングしました。",
    description:
      "Toast description after accepting all AI mapping suggestions - interpolation: {count} - the only form; this language has no plural inflection",
  },

  // Account Detail Page

  // Transaction Review Table
  "plaid.transactionReview.noPendingTitle": {
    message: "銀行取引はありません",
    description:
      "Title shown when there are no unsynced bank transactions awaiting review",
  },
  "plaid.transactionReview.noPendingDescription": {
    message: "すべての取引が台帳に同期済みか、新しい取引がありません。",
    description: "Description when no pending transactions",
  },
  "plaid.transactionReview.title": {
    message: "銀行取引",
    description:
      "Card title for the list of unsynced bank transactions awaiting review before submission to the ledger",
  },
  "plaid.transactionReview.description": {
    message: "{count}件の取引を確認して台帳に送信",
    description:
      "Card description for the transaction review table - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.description_other": {
    message: "{count}件の取引を確認して台帳に送信",
    description:
      "Card description for the transaction review table - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.transactionReview.submitting": {
    message: "送信中...",
    description: "Button text while submitting",
  },
  "plaid.transactionReview.submit": {
    message: "送信",
    description: "Submit button text",
  },
  "plaid.transactionReview.searchPlaceholder": {
    message: "加盟店または説明で検索...",
    description: "Search input placeholder",
  },
  "plaid.transactionReview.accountsUnread": {
    message:
      "銀行口座を読み込めませんでした。そのため、金額に通貨が表示されず、銀行や口座で絞り込むこともできません。",
    description:
      "Alert above the bank transactions when the list of bank accounts could not be read - followed by the reason and a Try Again button",
  },
  "plaid.transactionReview.filterByBank": {
    message: "銀行で絞り込む",
    description:
      "Accessible name for the dropdown that narrows the table to one connected bank",
  },
  "plaid.transactionReview.allBanks": {
    message: "すべての銀行",
    description: "Bank filter option that turns bank filtering off",
  },
  "plaid.transactionReview.filterByAccount": {
    message: "銀行口座で絞り込む",
    description:
      "Accessible name for the dropdown that narrows the table to one bank account (the Plaid account, not the Beancount ledger account)",
  },
  "plaid.transactionReview.allAccounts": {
    message: "すべての銀行口座",
    description: "Bank account filter option that turns account filtering off",
  },
  "plaid.transactionReview.accountsSelected_other": {
    message: "{count} 件の口座を選択中",
    description:
      "Bank account filter trigger when several accounts are picked - interpolation: {count}",
  },
  "plaid.transactionReview.noMatchingTransactions": {
    message: "現在のフィルターに一致する取引はありません。",
    description:
      "Shown in place of table rows when the search box or the bank/account filters exclude every transaction",
  },
  "plaid.transactionReview.clearFilters": {
    message: "フィルターをクリア",
    description:
      "Button that resets the search box and the bank and account filters",
  },
  "plaid.transactionReview.hiddenSelectedNotice": {
    message:
      "選択した {count} 件の取引は現在のフィルターで非表示ですが、送信または削除の対象になります。",
    description:
      "Notice shown when selected rows fall outside the active filters - they are still submitted or deleted - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.hiddenSelectedNotice_other": {
    message:
      "選択した {count} 件の取引は現在のフィルターで非表示ですが、送信または削除の対象になります。",
    description:
      "Notice shown when selected rows fall outside the active filters - they are still submitted or deleted - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.transactionReview.setForSelected": {
    message: "選択分に設定",
    description:
      "Button in the Target account column header that gives every selected transaction the same target account",
  },
  "plaid.transactionReview.setForSelectedNoSelection": {
    message: "先に取引を選択して、対象口座を設定してください。",
    description:
      "Reason shown (tooltip and screen-reader text) while the Set for selected button is disabled because no transaction is selected",
  },
  "plaid.transactionReview.bulkTitle": {
    message: "選択した{count}件の取引の対象口座を設定",
    description:
      "Heading of the Set for selected panel - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.bulkTitle_other": {
    message: "選択した{count}件の取引の対象口座を設定",
    description:
      "Heading of the Set for selected panel - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.bulkHiddenNote": {
    message:
      "そのうち{count}件は現在のフィルターで非表示ですが、同様に設定されます。",
    description:
      "Note in the Set for selected panel when selected rows fall outside the active filters - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.bulkHiddenNote_other": {
    message:
      "そのうち{count}件は現在のフィルターで非表示ですが、同様に設定されます。",
    description:
      "Note in the Set for selected panel when selected rows fall outside the active filters - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.bulkReplaceExisting": {
    message: "設定済みの対象口座{count}件も置き換える",
    description:
      "Switch label in the Set for selected panel; off keeps targets already set (AI Fill or hand-picked) - interpolation: {count} is how many selected rows already have a target (base key for pluralization)",
  },
  "plaid.transactionReview.bulkReplaceExisting_other": {
    message: "設定済みの対象口座{count}件も置き換える",
    description:
      "Switch label in the Set for selected panel - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.bulkWillSet": {
    message: "{count}件の取引にこの口座が設定されます。",
    description:
      "Summary in the Set for selected panel of how many rows Apply will change - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.bulkWillSet_other": {
    message: "{count}件の取引にこの口座が設定されます。",
    description:
      "Summary in the Set for selected panel of how many rows Apply will change - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.bulkApply": {
    message: "適用",
    description:
      "Button in the Set for selected panel that gives the selected transactions the chosen target account",
  },
  "plaid.transactionReview.toast.targetAccountSet": {
    message: "対象口座を設定しました",
    description:
      "Toast title after the Set for selected panel has applied an account",
  },
  "plaid.transactionReview.toast.targetAccountSetDescription": {
    message: "{count}件の取引の対象口座を{account}に設定しました。",
    description:
      "Toast description after Set for selected - interpolation: {count}, {account} (base key for pluralization)",
  },
  "plaid.transactionReview.toast.targetAccountSetDescription_other": {
    message: "{count}件の取引の対象口座を{account}に設定しました。",
    description:
      "Toast description after Set for selected - interpolation: {count}, {account} - plural form",
  },
  "plaid.transactionReview.selectFilePlaceholder": {
    message: "インポート先のファイルを選択",
    description: "Placeholder for the target ledger file picker",
  },
  "plaid.transactionReview.missingAccountsAlert": {
    message: "選択した{count}件の取引には送信前に対象口座が必要です。",
    description:
      "Alert message for missing target accounts - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.missingAccountsAlert_other": {
    message: "選択した{count}件の取引には送信前に対象口座が必要です。",
    description:
      "Alert message for missing target accounts - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.transactionReview.selectAll": {
    message: "すべて選択",
    description: "Checkbox label to select all transactions",
  },
  "plaid.transactionReview.date": {
    message: "日付",
    description: "Table header for date column",
  },
  "plaid.transactionReview.source": {
    message: "銀行",
    description: "Table header for the source institution/account column",
  },
  "plaid.transactionReview.sourceAccount": {
    message: "取引元口座",
    description:
      "Table header for the editable Beancount source-account column, defaults from the account mapping",
  },
  "plaid.transactionReview.merchant": {
    message: "加盟店",
    description: "Table header for merchant column",
  },
  "plaid.transactionReview.descriptionColumn": {
    message: "説明",
    description: "Table header for description column",
  },
  "plaid.transactionReview.amount": {
    message: "金額",
    description: "Table header for amount column",
  },
  "plaid.transactionReview.targetAccount": {
    message: "対象口座",
    description: "Table header for target account column",
  },
  "plaid.transactionReview.aiProcessing": {
    message: "AI処理中...",
    description: "Button text while AI is processing",
  },
  "plaid.transactionReview.aiFill": {
    message: "AI自動入力",
    description: "Button text for AI categorization",
  },
  "plaid.transactionReview.selectAccountPlaceholder": {
    message: "口座を選択...",
    description: "Placeholder for account selection dropdown",
  },

  // Transaction Review - Toast Messages
  "plaid.transactionReview.toast.categorizationComplete": {
    message: "分類完了",
    description: "Toast title when AI categorization completes",
  },
  "plaid.transactionReview.toast.categorizationCompleteDescription_other": {
    message: "AIが{count}件の取引に口座を提案しました。",
    description:
      "Toast description for categorization complete - interpolation: {count}",
  },
  "plaid.transactionReview.toast.categorizationNoneApplied": {
    message: "対象勘定を入力できるほど確度の高い提案はありませんでした。",
    description:
      "Toast description when AI Fill completed but no suggestion for a row on the page was confident enough to fill its target account",
  },
  "plaid.transactionReview.toast.categorizationFailed": {
    message: "分類失敗",
    description: "Toast title when AI categorization fails",
  },
  "plaid.transactionReview.toast.categorizationFailedDescription": {
    message: "取引の分類に失敗しました。もう一度お試しください。",
    description: "Toast description for categorization failure",
  },
  "plaid.transactionReview.toast.noTransactionsSelected": {
    message: "取引が選択されていません",
    description: "Toast title when no transactions are selected",
  },
  "plaid.transactionReview.toast.noTransactionsSelectedDescription": {
    message: "送信する取引を少なくとも1件選択してください。",
    description: "Toast description for no transactions selected",
  },
  "plaid.transactionReview.toast.missingTargetAccounts": {
    message: "対象口座が未設定",
    description: "Toast title for missing target accounts",
  },
  "plaid.transactionReview.toast.missingTargetAccountsDescription": {
    message: "選択した{count}件の取引に対象口座が必要です。",
    description:
      "Toast description for missing accounts - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.toast.missingTargetAccountsDescription_other": {
    message: "選択した{count}件の取引に対象口座が必要です。",
    description:
      "Toast description for missing accounts - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.transactionReview.toast.transactionsSubmitted": {
    message: "取引を送信しました",
    description: "Toast title when transactions are submitted",
  },
  "plaid.transactionReview.toast.transactionsSubmittedDescription_other": {
    message: "{count}件の取引を台帳に追加しました。",
    description:
      "Toast description for submitted transactions - interpolation: {count}",
  },
  "plaid.transactionReview.toast.submissionFailed": {
    message: "送信失敗",
    description: "Toast title when submission fails",
  },
  "plaid.transactionReview.toast.submissionFailedDescription": {
    message: "取引の送信に失敗しました。もう一度お試しください。",
    description: "Toast description for submission failure",
  },
  "plaid.transactionReview.toast.submissionUnconfirmed": {
    message:
      "送信が完了している可能性があります。再度送信する前に仕訳帳を確認してください。",
    description:
      "Follows the reason a Submit failed when no answer came back from the ledger, so that the transactions may have been added. Shown beside Submit, or in a message on another page",
  },
  "plaid.transactionReview.delete": {
    message: "削除",
    description: "Delete button text",
  },
  "plaid.transactionReview.deleting": {
    message: "削除中...",
    description: "Button text while deleting",
  },
  "plaid.transactionReview.deleteConfirmTitle": {
    message: "取引を削除しますか？",
    description: "Confirmation dialog title for bulk-deleting transactions",
  },
  "plaid.transactionReview.deleteConfirmDescription": {
    message:
      "選択した{count}件の取引をこのリストから完全に削除します。この操作は元に戻せません。",
    description:
      "Confirmation dialog description for bulk-deleting transactions - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.deleteConfirmDescription_other": {
    message:
      "選択した{count}件の取引をこのリストから完全に削除します。この操作は元に戻せません。",
    description:
      "Confirmation dialog description for bulk-deleting transactions - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.transactionReview.toast.transactionsDeleted": {
    message: "取引を削除しました",
    description: "Toast title when transactions are deleted",
  },
  "plaid.transactionReview.toast.transactionsDeletedDescription": {
    message: "このリストから{count}件の取引を削除しました。",
    description:
      "Toast description for deleted transactions - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.toast.transactionsDeletedDescription_other": {
    message: "このリストから{count}件の取引を削除しました。",
    description:
      "Toast description for deleted transactions - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "plaid.transactionReview.toast.deletionFailed": {
    message: "削除に失敗しました",
    description: "Toast title when deletion fails",
  },
  "plaid.transactionReview.toast.deletionFailedDescription": {
    message: "取引を削除できませんでした。もう一度お試しください。",
    description: "Toast description for deletion failure",
  },
  "plaid.transactionReview.toast.deletionUnconfirmed": {
    message:
      "削除が完了している可能性があります。もう一度削除しても問題ありません。",
    description:
      "Follows the reason a Delete failed when no answer came back, so that the transactions may be gone from the Bank Sync list. Shown in the Delete confirmation, or in a message on another page",
  },
  "plaid.transactionReview.refusal.alreadySynced": {
    message:
      "{row}はすでに台帳にあります。失敗したように見えた以前の送信で追加された可能性があります。",
    description:
      "Shown beside Submit when the ledger refuses a row it already imported - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.alreadyInLedger": {
    message:
      "{row}はすでに台帳にあります。もう一度送信せず、この一覧から削除してください。",
    description:
      "Shown beside Submit when the ledger already holds an entry imported from this bank row - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.pendingInLedger": {
    message:
      "{row}は保留中の取引としてすでに台帳にあります。仕訳帳でその取引の日付と金額をこの行に合わせてから、この行を送信せずに一覧から削除してください。",
    description:
      "Shown beside Submit when the ledger already holds the entry imported from this charge while it was pending, perhaps with another date and amount - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.mayBeInLedger": {
    message:
      "{row}は、銀行から二重に送られた可能性があります。日付と金額が同じ取引が、台帳または今回の送信に含まれています。同じ取引であれば、この一覧から削除してください。別の取引であれば、手動で台帳に追加してから、この一覧から削除してください。",
    description:
      "Shown beside Submit when the ledger, or the same submit, has a transaction of this row's date and amount from before the bank account got a new ID, which may be the same one - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.cannotDeleteSynced": {
    message: "{row}はすでに台帳にあるため、この一覧から削除できません。",
    description:
      "Shown in the Delete confirmation when a selected row was already imported into the ledger - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.alreadySyncedRows": {
    message:
      "{rows}はすでに台帳にあります。失敗したように見えた以前の送信で追加された可能性があります。",
    description:
      "Shown beside Submit when the ledger refuses several rows it already imported - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.alreadyInLedgerRows": {
    message:
      "{rows}はすでに台帳にあります。もう一度送信せず、この一覧から削除してください。",
    description:
      "Shown beside Submit when the ledger already holds entries imported from several of these bank rows - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.pendingInLedgerRows": {
    message:
      "{rows}は保留中の取引としてすでに台帳にあります。仕訳帳で各取引の日付と金額をそれぞれの行に合わせてから、これらの行を送信せずに一覧から削除してください。",
    description:
      "Shown beside Submit when the ledger already holds the entries imported from several of these charges while they were pending, perhaps with other dates and amounts - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.mayBeInLedgerRows": {
    message:
      "次の取引は、銀行から二重に送られた可能性があります: {rows}。日付と金額が同じ取引が、台帳または今回の送信に含まれています。同じ取引は、この一覧から削除してください。それ以外は、手動で台帳に追加してから、この一覧から削除してください。",
    description:
      "Shown beside Submit when the ledger, or the same submit, has transactions of these rows' dates and amounts from before the bank account got a new ID, which may be the same ones - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.cannotDeleteSyncedRows": {
    message: "{rows}はすでに台帳にあるため、この一覧から削除できません。",
    description:
      "Shown in the Delete confirmation when several selected rows were already imported into the ledger - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.rowGone": {
    message:
      "{row}はこの一覧にもうありません。銀行の同期で置き換えられたか、別の場所で送信または削除された可能性があります。",
    description:
      "Shown after a refused Submit or Delete when a selected row is no longer staged on the server, once the list was read again without it - interpolation: {row} is the row as the table shows it, its merchant then its date in parentheses",
  },
  "plaid.transactionReview.refusal.rowsGone": {
    message:
      "{rows}はこの一覧にもうありません。銀行の同期で置き換えられたか、別の場所で送信または削除された可能性があります。",
    description:
      "Shown after a refused Submit or Delete when several selected rows are no longer staged on the server, once the list was read again without them - interpolation: {rows} is a list of two or more rows as the table shows them, each its merchant then its date in parentheses, perhaps ending with moreRows",
  },
  "plaid.transactionReview.refusal.othersKept": {
    message: "一覧は最新の状態になりました。ほかの選択内容は変わっていません。",
    description:
      "Follows the reason a Submit or Delete was refused, when the rows it was about have left the list and other rows are still selected",
  },
  "plaid.transactionReview.refusal.moreRows": {
    message: "ほか{count}件",
    description:
      "Last item of the list of rows in a refusal that names only the first ten, as in 'A, B and 3 more' - interpolation: {count} (base key for pluralization)",
  },
  "plaid.transactionReview.refusal.moreRows_other": {
    message: "ほか{count}件",
    description:
      "Last item of the list of rows in a refusal that names only the first ten, as in 'A, B and 3 more' - interpolation: {count} - plural form",
  },
  "plaid.transactionReview.refusal.fileNotFound": {
    message:
      "ファイル {file} はこの台帳にありません。別のファイルを選択してください。",
    description:
      "Shown beside Submit when the chosen target file does not exist in the ledger - interpolation: {file} is the file path",
  },
  "plaid.transactionReview.refusal.optionFile": {
    message:
      "台帳のオプション {option} はこれらの取引を {file} に振り分けますが、このファイルは使用できません。インポート先のファイルを選択するか、オプションを修正してください。",
    description:
      "Shown beside Submit when no target file is chosen and the ledger's own option for where transactions go names a file outside the ledger or with a name not every system can store - interpolation: {option} is the option's name as written in the ledger (transaction_file), {file} is the file path",
  },
  "plaid.transactionReview.refusal.accountNotMapped": {
    message:
      "{account}には台帳の勘定がありません。その行に取引元口座を設定するか、「口座を管理」で対応付けてください。",
    description:
      "Shown beside Submit when a bank account has no ledger account mapped and a row of it has no source account - interpolation: {account} is the bank account's name",
  },
  "plaid.transactionReview.duplicates.title": {
    message: "選択した{count}件の取引は、すでに台帳にある可能性があります",
    description:
      "Title of the question beside Submit about selected bank rows that look like transactions the ledger has already, as after a bank was disconnected and connected again - interpolation: {count} is how many - base key for pluralization",
  },
  "plaid.transactionReview.duplicates.title_other": {
    message: "選択した{count}件の取引は、すでに台帳にある可能性があります",
    description:
      "Title of the question beside Submit about selected bank rows that look like transactions the ledger has already, as after a bank was disconnected and connected again - interpolation: {count} is how many - plural form",
  },
  "plaid.transactionReview.duplicates.description": {
    message:
      "それぞれがどの取引に似ているかを一覧に表示しています。同じ取引であれば、この一覧から削除してください。送信すると、金額が二重に計上されます。銀行の接続を解除して接続し直すと、以前の取引がもう一度送られてきます。",
    description:
      "What to do about the selected bank rows that look like transactions in the ledger. The list marks each row with plaid.transactionReview.duplicates.like, and the buttons plaid.transactionReview.duplicates.submitOthers and plaid.transactionReview.duplicates.submitAnyway follow",
  },
  "plaid.transactionReview.duplicates.submitOthers": {
    message: "ほかの取引だけを送信",
    description:
      "Button that submits the selected bank rows except those that look like transactions in the ledger",
  },
  "plaid.transactionReview.duplicates.submitAnyway": {
    message: "それでも送信",
    description:
      "Button that submits all selected bank rows, also those that look like transactions in the ledger",
  },
  "plaid.transactionReview.duplicates.like": {
    message: "台帳の{transaction}に似ています",
    description:
      "Mark on a bank row that may be in the ledger already - interpolation: {transaction} is the ledger's transaction, its payee then its date in parentheses",
  },
  "plaid.transactionReview.duplicates.notCheckedDescription": {
    message:
      "台帳を確認できなかったため、何も送信されていません。しばらくしてからもう一度送信してください。それでも送信すると、すでに台帳にある取引は二重に計上されます。",
    description:
      "What the question beside Submit says when the ledger did not answer whether it has the selected bank rows, in place of plaid.transactionReview.duplicates.description. Submit again is the ordinary Submit button, and submit anyway is the button plaid.transactionReview.duplicates.submitAnyway",
  },
  "plaid.transactionReview.duplicates.notChecked": {
    message: "台帳と照合できていません",
    description:
      "Mark on a bank row (a transaction) of which the ledger did not say whether it has it, in place of plaid.transactionReview.duplicates.like",
  },
  "plaid.institutionNotFound": {
    message: "機関が見つかりません",
    description: "Empty state when a Plaid institution is unavailable",
  },
  "plaid.transactionReview.selectTransaction": {
    message: "トランザクション {transaction} を選択してください",
    description: "Accessible label for selecting a Plaid transaction",
  },
  "plaid.connection.cancelled": {
    message: "接続がキャンセルされました",
    description: "Toast title when Plaid connection is cancelled",
  },
  "plaid.connection.linkClosed": {
    message: "Plaid Link は閉鎖されました。",
    description: "Toast description when Plaid Link closes",
  },
  "plaid.connection.alreadyExists": {
    message: "接続はすでに存在します",
    description: "Toast title for a duplicate Plaid connection",
  },
  "plaid.connection.alreadyExistsDescription": {
    message:
      "{institution} はすでにこの台帳に接続されています。口座を追加または削除するには、銀行のカードで「口座を管理」を選択してください。",
    description:
      "Toast description shown when the user connects a bank that the ledger has already - interpolation: {institution} is the bank's name; plaid.accountMapping.manageAccounts is a button on the bank's card",
  },
  "plaid.connection.alreadyNeedsSignIn": {
    message:
      "{institution} はすでに接続されていますが、再ログインが必要です。再接続するときは、同じ口座を選択してください。選択しなかった口座は、マッピングと確認待ちの取引とともにここから削除されます。",
    description:
      "Toast description shown when the user connects a bank that the ledger has already - interpolation: {institution} is the bank's name. That bank needs a new sign-in, or will within days; plaid.institutionDetail.reconnectBank is the button beside it",
  },
  "plaid.connection.alreadyEnded": {
    message:
      "{institution} はすでに接続されていますが、新しい取引は取り込まれておらず、再ログインしても変わりません。できることは銀行のカードに表示されています。",
    description:
      "Toast description shown when the user connects a bank that the ledger has already - interpolation: {institution} is the bank's name. No sign-in can make that bank sync again; the bank's card says why and what helps",
  },
  "plaid.connection.showBank": {
    message: "銀行を表示",
    description:
      "Button on the toast about a bank that the ledger has already; leads to the bank's card",
  },
  "plaid.connection.connected": {
    message: "銀行を連携しました",
    description: "Toast title when a bank was connected",
  },
  "plaid.connection.connectedDescription": {
    message: "{institutionName}を連携しました。",
    description:
      "Toast description when a bank was connected - interpolation: {institutionName}",
  },
  "plaid.connection.failed": {
    message: "接続に失敗しました",
    description: "Toast title when Plaid connection fails",
  },
  "plaid.connection.ledgerDeleted": {
    message: "この台帳は削除されたため、銀行は連携されませんでした。",
    description:
      "Toast description when the ledger was deleted while a bank was being connected to it",
  },
  "plaid.connection.accountDeleted": {
    message: "アカウントが削除されたため、銀行は連携されませんでした。",
    description:
      "Toast description when the user's Beancount.io account was deleted while they connected a bank",
  },
  "plaid.connection.connecting": {
    message: "接続中…",
    description: "Status while connecting a bank",
  },
  "plaid.connection.preparing": {
    message: "準備中…",
    description: "Status while preparing Plaid Link",
  },
  "plaid.connection.waitingForAuthorization": {
    message: "承認を待っています…",
    description: "Status while waiting for Plaid authorization",
  },
  "plaid.connection.finalizing": {
    message: "最終処理中…",
    description: "Status while finalizing a Plaid connection",
  },
  "plaid.reauth.reconnected": {
    message: "銀行が再接続されました",
    description: "Toast title after reconnecting a bank",
  },
  "plaid.reauth.reconnectedDescription": {
    message: "あなたの銀行口座は正常に再接続されました。",
    description: "Toast description after reconnecting a bank",
  },
  "plaid.reauth.statusUpdateFailed": {
    message: "ステータスの更新に失敗しました",
    description: "Toast title when a reconnected bank status cannot update",
  },
  "plaid.reauth.statusUpdateFailedDescription": {
    message:
      "再接続は成功しましたが、ステータスの更新に失敗しました。ページを更新してください。",
    description:
      "Toast description when status update fails after reconnection",
  },
  "plaid.reauth.cancelled": {
    message: "再接続がキャンセルされました",
    description: "Toast title when bank reconnection is cancelled",
  },
  "plaid.reauth.linkClosed": {
    message: "Plaid Link は再接続せずに閉じられました。",
    description: "Toast description when Plaid Link closes during reconnection",
  },
  "plaid.reauth.failed": {
    message: "再接続に失敗しました",
    description: "Toast title when bank reconnection fails",
  },
  "plaid.reauth.reconnecting": {
    message: "再接続中…",
    description: "Status while reconnecting a bank",
  },
  "plaid.reauth.updatingStatus": {
    message: "ステータスを更新中…",
    description: "Status while updating a reconnected bank",
  },
};

export default jaPlaid;
