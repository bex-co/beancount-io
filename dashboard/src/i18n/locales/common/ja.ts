export interface TranslationEntry {
  message: string;
  description: string;
}

const jaCommon: Record<string, TranslationEntry> = {
  "common.filteredTransactions_other": {
    message: "{count}件の取引のうち{shown}件",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.moreItemsLoaded_other": {
    message: "さらに {count} 件を読み込みました",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.noMoreResults": {
    message: "これ以上の結果はありません",
    description: "Visible end-of-list feedback after all results have loaded",
  },
  "common.showingResultsRange": {
    message: "{total} 件中 {first}–{last} 件を表示",
    description: "Current pagination range and total result count",
  },

  "common.writeAccess.signIn": {
    message: "ログイン",
    description: "Link to sign in from a write-only page",
  },
  "common.accountColumn": {
    message: "アカウント",
    description: "Table column header for account names",
  },
  "common.actions": {
    message: "アクション",
    description: "Plural form of actions",
  },
  "common.back": {
    message: "戻る",
    description: "Button label to go back to previous page",
  },
  "common.bankAlsoConnected": {
    message:
      "{institution} は {ledgers} にも接続されています。そちらでも連携が止まり、再ログインが必要になる場合があります。そちらでは何も削除されません。",
    description:
      "Follows the question before a bank is disconnected or a ledger is deleted, which ends the user's connection to that bank. The same user has connected the same bank to other ledgers, and some banks then end those connections too; it is not known whether this one does - interpolation: {institution} is the bank's name, {ledgers} a list of one or more ledger names",
  },
  "common.beancountLogo": {
    message: "Beancount ロゴ",
    description: "Alt text for Beancount logo",
  },
  "common.cancel": {
    message: "キャンセル",
    description: "Button label to cancel action",
  },
  "common.clearInput": {
    message: "クリア",
    description: "Aria label for clear input button",
  },
  "common.closeDialog": {
    message: "閉じる",
    description: "Screen reader label for close dialog button",
  },
  "common.closeMessage": {
    message: "メッセージを閉じる",
    description:
      "Screen reader label for the button that closes a toast message",
  },
  "common.collaboratorsLimit": {
    message: "コラボレーター制限",
    description: "Title for collaborator limit information",
  },
  "common.collaboratorsLimitReached": {
    message: "コラボレーター制限に達しました",
    description: "Title when collaborator limit is reached",
  },
  "common.collaboratorsUsage_other": {
    message: "コラボレーター {max} 人中 {used} 人",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.copied": {
    message: "コピーしました",
    description: "Status message indicating content was copied",
  },
  "common.copy": {
    message: "コピー",
    description: "Button label to copy content",
  },
  "common.delete": {
    message: "削除",
    description: "Button label to delete item",
  },
  "common.directives": {
    message: "ディレクティブ",
    description:
      "Unit label for beancount directive count (e.g. '842 / 1000 directives')",
  },
  "common.directivesLimitApproaching": {
    message: "無料プランの上限に近づいています",
    description:
      "Secondary text shown when a ledger's directive usage is between 90% and 100% of the free-tier limit",
  },
  "common.directivesLimitReached": {
    message: "無料プランの上限に達しました",
    description:
      "Secondary text shown when a ledger's directive usage is at or over the free-tier limit",
  },
  "common.edit": {
    message: "編集",
    description: "Button label to edit item",
  },
  "common.editorFailedToLoad": {
    message:
      "エディターを読み込めませんでした。ページを再読み込みして、もう一度お試しください。",
    description:
      "Message shown when editor initialization fails, with page reload as recovery",
  },
  "common.errorDescription": {
    message:
      "予期しないエラーが発生しました。もう一度お試しいただくか、前のページに戻ってください。",
    description: "Error page description",
  },
  "common.errorDetails": {
    message: "エラーの詳細",
    description: "Label for expandable error details section",
  },
  "common.errorOccurred": {
    message: "エラーが発生しました",
    description: "Generic error message for error pages",
  },
  "common.errorTitle": {
    message: "問題が発生しました",
    description: "Error page title",
  },
  "common.failedToLoadData": {
    message: "データの読み込みに失敗しました",
    description: "Error title when data fails to load",
  },
  "common.failedToLoadLedger": {
    message: "台帳の読み込みに失敗しました",
    description: "Error title when ledger fails to load",
  },
  "common.goBack": {
    message: "戻る",
    description: "Button text to go back to previous page",
  },
  "common.goHome": {
    message: "ホームへ",
    description: "Button text to return to home page",
  },
  "common.goToNextPage": {
    message: "次のページへ",
    description: "Aria label for next page button",
  },
  "common.goToPreviousPage": {
    message: "前のページへ",
    description: "Aria label for previous page button",
  },
  "common.import": {
    message: "インポート",
    description: "Label for import dropdown button",
  },
  "common.manualImport": {
    message: "エントリを追加",
    description: "Label for add entry menu item (opens new entry dialog)",
  },
  "common.manualImportDesc": {
    message: "取引、残高、またはメモ",
    description: "Description for add entry menu item",
  },
  "common.smartImport": {
    message: "スマートインポート",
    description: "Label for smart import menu item (navigates to import page)",
  },
  "common.smartImportDesc": {
    message: "銀行明細、CSV、PDF、またはスキャン画像",
    description: "Description for smart import menu item",
  },
  "common.linkImport": {
    message: "銀行を接続",
    description:
      "Label for link account menu item (navigates to Plaid bank linking page)",
  },
  "common.linkImportDesc": {
    message: "取引を自動的に同期",
    description:
      "Description for link account menu item, emphasizing automatic sync via Plaid vs. manual/file import",
  },
  "common.uploadReceipt": {
    message: "レシートをアップロード",
    description:
      "Label for upload receipt menu item (navigates to receipt page)",
  },
  "common.uploadReceiptDesc": {
    message: "AIでレシートをスキャン",
    description: "Description for upload receipt menu item",
  },
  "common.invalidParameters": {
    message: "URLパラメーターが無効です",
    description: "Title for validation error page",
  },
  "common.invalidParametersDescription": {
    message:
      "指定されたURLパラメーターは有効ではありません。リンクを確認してもう一度お試しください。",
    description: "Description for validation error page",
  },
  "common.ledgerNavigation": {
    message: "台帳",
    description: "Accessible name for the ledger sidebar navigation landmark",
  },
  "common.ledgerSettings": {
    message: "台帳設定",
    description:
      "Navigation label for ledger-specific settings page in sidebar",
  },
  "common.ledgersLimit": {
    message: "台帳制限",
    description: "Title for ledger limit information",
  },
  "common.ledgersLimitReached": {
    message: "台帳制限に達しました",
    description: "Title when ledger limit is reached",
  },
  "common.ledgersUsage_other": {
    message: "台帳 {max} 件中 {used} 件",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.loading": {
    message: "読み込み中...",
    description: "Loading state message",
  },
  "common.loadingData": {
    message: "データを読み込み中...",
    description: "Generic loading state message",
  },
  "common.morePages": {
    message: "さらにページ",
    description: "Screen reader label for pagination ellipsis",
  },
  "common.nearLimit": {
    message: "制限に近づいています",
    description: "Indicator that user is close to their limit",
  },
  "common.networkConnectionFailed": {
    message: "ネットワーク接続に失敗しました",
    description: "Error title when network connection fails",
  },
  "common.networkErrorDescription": {
    message:
      "サーバーに接続できません。インターネット接続を確認してもう一度お試しください。",
    description: "Detailed description of network error",
  },
  "common.next": {
    message: "次へ",
    description: "Button label to proceed to next step",
  },
  "common.nextPage": {
    message: "次へ",
    description: "Text label for next page button",
  },
  "common.noDataFound": {
    message: "データが見つかりません。",
    description: "Message when no data is available",
  },
  "common.notifications": {
    message: "通知",
    description:
      "Accessible name of the region every toast notification appears in; its keyboard shortcut (alt+T) is appended after it",
  },
  "common.noResultsFound": {
    message: "結果が見つかりません。",
    description: "Message when search returns no results",
  },
  "common.otherColumn": {
    message: "その他",
    description: "Table column header for other currencies/amounts",
  },
  "common.authorizationLinkInvalid": {
    message: "サインインリンクが不完全です",
    description:
      "Title of the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.authorizationLinkInvalidDescription": {
    message:
      "この認可リンクには情報が不足しているか、有効期限が切れています。ここに案内したアプリまたはサービスからやり直してください。",
    description:
      "Explanation on the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.attachmentUnavailable": {
    message: "添付ファイルを利用できません",
    description:
      "Title of the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.attachmentUnavailableDescription": {
    message:
      "このファイルは台帳にないか、アクセス権がありません。台帳を開いて現在の添付ファイルを確認してください。",
    description:
      "Explanation on the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.pageNotFound": {
    message: "ページが見つかりません",
    description: "Title for 404 page",
  },
  "common.pageNotFoundDescription": {
    message: "お探しのページは存在しないか、別の場所に移動されました。",
    description: "Description for 404 page",
  },
  "common.paginationNav": {
    message: "ページネーション",
    description: "Aria label for pagination navigation",
  },
  "common.previous": {
    message: "前へ",
    description: "Text label for previous page button",
  },
  "common.relatedPages": {
    message: "関連ページ",
    description: "Aria label for related pages navigation",
  },
  "common.save": {
    message: "保存",
    description: "Button label to save changes",
  },
  "common.saving": {
    message: "保存中...",
    description: "Saving state message",
  },
  "common.seeAlso": {
    message: "関連ページ",
    description: "Heading for related pages navigation section",
  },
  "common.selectAView": {
    message: "ビューを選択",
    description: "Placeholder for responsive tab trigger",
  },
  "common.dashboardNavigation": {
    message: "ダッシュボード",
    description:
      "Accessible name for the dashboard sidebar navigation landmark",
  },
  "common.dateInputFormat": {
    message: "{pattern} または {iso} の形式で日付を入力",
    description:
      "Tooltip on date inputs naming the accepted formats. {pattern} is the active language's date order and {iso} is the ISO fallback.",
  },
  "common.selectDate": {
    message: "日付を選択",
    description: "Screen reader label for date picker button",
  },
  "common.userMenu": {
    message: "ユーザーメニュー",
    description: "Accessible name for the user account menu trigger",
  },
  "common.settings": {
    message: "設定",
    description: "Navigation label for settings page",
  },
  "common.sidebar": {
    message: "サイドバー",
    description: "Title for sidebar",
  },
  "common.sidebarDescription": {
    message: "モバイルサイドバーを表示します。",
    description: "Description of mobile sidebar for screen readers",
  },
  "common.skipToContent": {
    message: "メインコンテンツへスキップ",
    description:
      "Skip link that moves keyboard focus past the primary sidebar into the main content region",
  },
  "common.stars": {
    message: "スター",
    description: "Navigation label for starred ledgers page",
  },
  "common.status": {
    message: "ステータス",
    description: "Table column header for status",
  },
  "common.toggleAccountChildren": {
    message: "{account} の子アカウントを切り替え",
    description:
      "Accessible name for statement hierarchy expand/collapse buttons",
  },
  "common.toggleSidebar": {
    message: "サイドバーを切り替え",
    description: "Tooltip for toggle sidebar button",
  },
  "common.tryAgain": {
    message: "再試行",
    description: "Button to retry failed action",
  },
  "common.unexpectedError": {
    message: "台帳の読み込み中に予期しないエラーが発生しました。",
    description: "Generic unexpected error message",
  },
  "common.unknown": {
    message: "不明",
    description: "Placeholder for unknown or missing values",
  },
  "common.updating": {
    message: "更新中...",
    description: "Updating state message",
  },
  "common.upgradeToPro": {
    message: "Pro にアップグレード",
    description:
      "Short CTA button shown in the sidebar directive-usage indicator once a ledger is approaching or over its free-tier directive limit",
  },
  "common.billedTwiceAppStore": {
    message:
      "二重に支払っています: Stripe と App Store。請求設定、または iPhone や iPad でどちらかを解約してください。",
    description:
      "Banner: an account billed by Stripe and the App Store at once",
  },
  "common.billedTwiceGooglePlay": {
    message:
      "二重に支払っています: Stripe と Google Play。請求設定、または Google Play でどちらかを解約してください。",
    description: "Banner: an account billed by Stripe and Google Play at once",
  },
  "common.billedTwiceByStores": {
    message:
      "二重に支払っています: ストアのサブスクリプションが 2 件更新されます。購入した場所で 1 件を解約してください。",
    description: "Banner: an account with two store subscriptions renewing",
  },
  "common.googlePlayPaymentProblem": {
    message:
      "Google Play でこのプランの料金を請求できませんでした。プランを維持するには支払い方法を更新してください。",
    description: "Banner: Google Play could not collect a renewal",
  },
  "common.upgradeInIosApp": {
    message: "iOS アプリでアップグレード",
    description: "Where an App Store subscriber upgrades",
  },
  "common.upgradeInAndroidApp": {
    message: "Android アプリでアップグレード",
    description: "Where a Google Play subscriber upgrades",
  },
  "common.ownerCanRaiseLimit": {
    message: "この上限を引き上げられるのは、この台帳の所有者のみです。",
    description: "A collaborator at a limit only the ledger owner can raise",
  },
  "common.ledgerSize": {
    message: "台帳のサイズ",
    description:
      "Label in the sidebar usage card: the space the open ledger's files take, attached documents included",
  },
  "common.ledgerSizeUsage": {
    message: "{limit} 中 {used}",
    description:
      "The open ledger's size against the limit its owner's plan sets, in the sidebar usage card, e.g. '12.3 MB of 100 MB'. {used} and {limit} are sizes already written with their units",
  },
  "common.ledgerSizeLimitApproaching": {
    message: "この台帳のサイズ上限に近づいています",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size is between 90% and 100% of the plan's size limit",
  },
  "common.ledgerSizeLimitReached": {
    message:
      "この台帳はサイズの上限に達しました。ファイルや記帳を削除すると空き容量が増えます。",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size has reached the plan's size limit",
  },
  "common.upgradeForSpace": {
    message: "アップグレードして容量を増やす",
    description:
      "Short button in the sidebar usage card that opens Billing on the next plan, whose ledgers may be larger",
  },
  "common.ownerLedgerSizeLimit": {
    message:
      "この台帳は所有者のサイズ上限（{limit}）に近づいています。ファイルや記帳を削除すると空き容量が増えます。上限を引き上げられるのは所有者のみです。",
    description:
      "A collaborator, in the sidebar usage card, when the ledger is at 90% or more of the size limit its owner's plan sets. {limit} is a size such as '100 MB'",
  },
  "common.upgradeToUnlock": {
    message: "アップグレードしてロック解除",
    description: "Button text to upgrade subscription",
  },
  "common.userEmailFallback": {
    message: "user@example.com",
    description: "Fallback email when user email is not available",
  },
  "common.userFallback": {
    message: "ユーザー",
    description: "Fallback username when user data is not available",
  },
  "common.download": {
    message: "ダウンロード",
    description: "Auto-generated from code usage",
  },
  "common.downloadFailed": {
    message: "ファイルをダウンロードできませんでした。もう一度お試しください。",
    description:
      "Error shown when the browser could not generate a file download",
  },
  "common.moreActions": {
    message: "その他のアクション",
    description: "Label for dropdown menu with additional actions",
  },
  "common.learnMore": {
    message: "詳細を見る",
    description: "Link text to learn more about a topic",
  },
  "common.pageDescription.account": {
    message:
      "{ledgerName}の詳細なアカウント情報を表示します。取引、残高、アカウント履歴を分析できます。",
    description: "Description for account page",
  },
  "common.pageDescription.ask": {
    message:
      "残高の照会や取引の確認、領収書や明細（PDF・CSV・画像）の添付で {ledgerName} を更新できます。",
    description: "Description for AI ask page",
  },
  "common.pageDescription.balanceSheet": {
    message:
      "{ledgerName}の貸借対照表を表示します。任意の時点での資産、負債、純資産を分析できます。",
    description: "Description for balance sheet page",
  },
  "common.pageDescription.cashFlow": {
    message:
      "{ledgerName}のキャッシュフロー計算書を表示します。営業活動、投資活動、財務活動による資金の動きを時系列で追跡します。",
    description: "Description for cash flow page",
  },
  "common.pageDescription.commodities": {
    message:
      "{ledgerName}に記録された価格ペアと、それぞれの為替レート履歴を表示します。",
    description: "Description for commodities page",
  },
  "common.pageDescription.documents": {
    message:
      "{ledgerName}の取引に添付されたドキュメントを閲覧します。領収書、請求書、サポート資料を表示できます。",
    description: "Description for documents page",
  },
  "common.pageDescription.errors": {
    message:
      "{ledgerName}の解析・検証エラーを表示します。正確な財務レポートのために問題を修正してください。",
    description: "Description for errors page",
  },
  "common.pageDescription.events": {
    message:
      "{ledgerName}に記録されたイベントディレクティブを表示します。各エントリには日付、種類、説明があります（例: 居住地や勤務先の変更）。",
    description: "Description for events page",
  },
  "common.pageDescription.holdings": {
    message:
      "{ledgerName}の現在の保有資産とポートフォリオを分析します。資産配分、市場価値、未実現損益を表示できます。",
    description: "Description for holdings page",
  },
  "common.pageDescription.import": {
    message:
      "銀行明細または領収書から{ledgerName}に取引を追加します。CSV、PDF、OFX、10MB以下の画像ファイルに対応しています。",
    description: "Description for import page",
  },
  "common.pageDescription.incomeStatement": {
    message:
      "{ledgerName}の収入と支出を表示します。収益、コスト、収益性を時系列で追跡できます。",
    description: "Description for income statement page",
  },
  "common.pageDescription.overview": {
    message:
      "{ledgerName}の財務ダッシュボード。口座残高、純資産トレンド、収入/支出の概要を表示できます。",
    description: "Description for overview page",
  },
  "common.pageDescription.query": {
    message:
      "{ledgerName}でBQL（Beancount Query Language）クエリを実行します。SQLに似た構文で財務データをフィルタリング・分析できます。",
    description: "Description for query page",
  },
  "common.pageDescription.settings": {
    message:
      "{ledgerName}の設定を構成します。元帳の名前、説明、公開設定、コラボレーターを管理できます。",
    description: "Description for settings page",
  },
  "common.pageDescription.statistics": {
    message:
      "{ledgerName}の台帳統計を表示します。取引数、アカウント利用状況、データ品質指標を分析できます。",
    description: "Description for statistics page",
  },
  "common.pageDescription.trialBalance": {
    message:
      "{ledgerName}の試算表を表示します。すべてのアカウントで借方と貸方が一致していることを確認できます。",
    description: "Description for trial balance page",
  },
  "common.postings": {
    message: "転記",
    description: "Auto-generated from code usage",
  },
  "common.relatedLinks.balanceSheet": {
    message: "貸借対照表",
    description: "Link label for balance sheet page",
  },
  "common.relatedLinks.cashFlow": {
    message: "キャッシュフロー計算書",
    description: "Link label for cash flow page",
  },
  "common.relatedLinks.commodities": {
    message: "商品",
    description: "Link label for commodities page",
  },
  "common.relatedLinks.documents": {
    message: "ドキュメント",
    description: "Link label for documents page",
  },
  "common.relatedLinks.errors": {
    message: "エラー",
    description: "Link label for errors page",
  },
  "common.relatedLinks.events": {
    message: "イベント",
    description: "Link label for events page",
  },
  "common.relatedLinks.files": {
    message: "ファイル",
    description: "Link label for files page",
  },
  "common.relatedLinks.holdings": {
    message: "保有資産",
    description: "Link label for holdings page",
  },
  "common.relatedLinks.import": {
    message: "インポート",
    description: "Link label for import page",
  },
  "common.relatedLinks.incomeStatement": {
    message: "損益計算書",
    description: "Link label for income statement page",
  },
  "common.relatedLinks.journal": {
    message: "仕訳帳",
    description: "Link label for journal page",
  },
  "common.relatedLinks.overview": {
    message: "概要",
    description: "Link label for overview page",
  },
  "common.relatedLinks.query": {
    message: "クエリ",
    description: "Link label for query page",
  },
  "common.relatedLinks.statistics": {
    message: "統計",
    description: "Link label for statistics page",
  },
  "common.relatedLinks.trialBalance": {
    message: "試算表",
    description: "Link label for trial balance page",
  },
  "common.relatedLinks.versionHistory": {
    message: "バージョン履歴",
    description: "Link label for version history page",
  },
  "common.results": {
    message: "結果",
    description: "Auto-generated from code usage",
  },
  "common.success": {
    message: "成功",
    description: "Auto-generated from code usage",
  },
  "common.assets": {
    message: "資産",
    description: "Assets category in accounting",
  },
  "component.conversionSelect.atCost": {
    message: "コストで",
    description: "Conversion option for cost-based display",
  },
  "component.conversionSelect.atMarketValue": {
    message: "市場価値で",
    description: "Conversion option for market value display",
  },
  "common.reports": {
    message: "レポート",
    description: "Navigation group label for financial reports",
  },
  "common.advanced": {
    message: "詳細",
    description: "Navigation group label for advanced ledger tools",
  },
  "common.helpAndSupport": {
    message: "ヘルプとサポート",
    description: "Accessible label for the help and support menu",
  },
  "common.helpCenter": {
    message: "ヘルプセンター",
    description: "Menu item linking to product documentation",
  },
  "common.helpCenterDescription": {
    message: "ガイドとドキュメントを見る",
    description: "Description for the help center menu item",
  },
  "common.communitySupport": {
    message: "コミュニティサポート",
    description: "Menu item linking to the community support channel",
  },
  "common.communitySupportDescription": {
    message: "Telegramでコミュニティに質問する",
    description: "Description for the community support menu item",
  },
  "common.requestFeature": {
    message: "機能をリクエスト",
    description: "Menu item linking to the feature request page on GitHub",
  },
  "common.requestFeatureDescription": {
    message: "GitHubでアイデアを共有したりバグを報告する",
    description: "Description for the request a feature menu item",
  },
  "common.balanceSheet": {
    message: "貸借対照表",
    description: "Navigation label for balance sheet financial report",
  },
  "component.searchControls.filters": {
    message: "フィルタ",
    description: "Button that opens reporting filters on narrow layouts",
  },
  "component.searchControls.done": {
    message: "完了",
    description:
      "Button at the foot of the phone filter sheet: filters apply as they are chosen, so this returns to the results",
  },
  "component.searchControls.filtersTitle": {
    message: "フィルタ",
    description: "Title of the narrow reporting filters sheet",
  },
  "component.searchControls.filtersDescription": {
    message: "このページの期間・勘定科目・支払先/タグを変更します。",
    description: "Description under the narrow filters sheet title",
  },
  "component.searchControls.clearAll": {
    message: "すべてクリア",
    description: "Button text to clear all filters",
  },
  "component.conversionSelect.convertedTo": {
    message: "に変換",
    description: "Prefix for currency conversion option",
  },
  "component.intervalSelect.daily": {
    message: "毎日",
    description: "Daily interval option",
  },
  "common.equity": {
    message: "純資産",
    description: "Equity category in accounting",
  },
  "component.errorState.title": {
    message: "データの読み込みエラー",
    description: "Error message when data fails to load",
  },
  "common.expenses": {
    message: "費用",
    description: "Expenses category in accounting",
  },
  "component.searchControls.failedToLoad": {
    message: "フィルターオプションの読み込みに失敗しました",
    description: "Error message when filter options fail to load",
  },
  "component.searchControls.filterByTagPayee": {
    message: "タグ、支払先などでフィルター...",
    description: "Placeholder for filter input with tags and payees",
  },
  "component.markFilterLink.filterJournal": {
    message: "{mark} で仕訳帳を絞り込む",
    description:
      "Accessible name and tooltip of a #tag or ^link badge that opens the Journal filtered by it; {mark} is the tag or link, prefix included",
  },
  "component.markFilterLink.addToFilter": {
    message: "{mark} で絞り込む",
    description:
      "Accessible name and tooltip of a #tag or ^link on a Journal row that adds it to the filter of the list it is in; {mark} is the tag or link, prefix included",
  },
  "common.income": {
    message: "収入",
    description: "Income category in accounting",
  },
  "common.cashFlow": {
    message: "キャッシュフロー計算書",
    description: "Navigation label for cash flow financial report",
  },
  "common.incomeStatement": {
    message: "損益計算書",
    description: "Navigation label for income statement financial report",
  },
  "common.liabilities": {
    message: "負債",
    description: "Liabilities category in accounting",
  },
  "common.netProfit": {
    message: "純利益",
    description: "Label for net profit section",
  },
  "common.netWorth": {
    message: "純資産",
    description: "Label for net worth section",
  },
  "component.accountCombobox.noAccountsFound": {
    message: "口座が見つかりません",
    description: "Message when no accounts match search",
  },
  "component.suggestions.unavailable": {
    message: "候補を読み込めませんでした。値は直接入力できます。",
    description:
      "Notice under a form field when its suggestions failed to load; the field still accepts typed text",
  },
  "component.sourceFileCombobox.placeholder": {
    message: "ファイルを検索...",
    description: "Placeholder for ledger file search",
  },
  "component.sourceFileCombobox.noFilesFound": {
    message: "ファイルが見つかりません",
    description: "Message when no ledger files match search",
  },
  "component.emptyState.title": {
    message: "データがありません",
    description: "Title when no data is available",
  },
  "component.emptyState.noDataForFilters": {
    message: "選択したフィルターのデータがありません",
    description: "Auto-generated from code usage",
  },
  "component.combobox.noMatchesFound": {
    message: "一致するものが見つかりません",
    description: "Message when search returns no results in combobox",
  },
  "component.ledgerActivity.committed": {
    message: "{ledger} にコミット",
    description:
      "Activity line for a commit to a ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "component.ledgerActivity.created": {
    message: "台帳 {ledger} を作成",
    description:
      "Activity line for a newly created ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "common.overview": {
    message: "概要",
    description: "Navigation label for overview/dashboard page",
  },
  "component.errorState.retry": {
    message: "後でもう一度お試しください",
    description: "Generic retry message",
  },
  "component.intervalSelect.quarterly": {
    message: "四半期",
    description: "Quarterly interval option",
  },
  "component.accountCombobox.placeholder": {
    message: "口座を検索...",
    description: "Placeholder for account search",
  },
  "component.accountCombobox.accountList": {
    message: "口座",
    description:
      "Accessible name of the list of accounts under the account search field",
  },
  "component.conversionSelect.placeholder": {
    message: "変換を選択",
    description: "Placeholder for conversion select dropdown",
  },
  "component.intervalSelect.placeholder": {
    message: "期間を選択",
    description: "Placeholder for interval select dropdown",
  },
  "component.searchControls.time": {
    message: "期間",
    description: "Placeholder for time filter",
  },
  "common.trialBalance": {
    message: "試算表",
    description: "Navigation label for trial balance report",
  },
  "component.combobox.placeholder": {
    message: "検索するには入力...",
    description: "Placeholder for search input in filter combobox",
  },
  "component.conversionSelect.units": {
    message: "単位",
    description: "Conversion option for unit display",
  },
  "component.intervalSelect.yearly": {
    message: "年次",
    description: "Yearly interval option",
  },
  "component.intervalSelect.fiscalYear": {
    message: "会計年度ごと",
    description:
      "Fiscal year interval option, shown when the ledger's fiscal year is not the calendar year",
  },
  "component.intervalSelect.fiscalQuarter": {
    message: "会計四半期ごと",
    description:
      "Fiscal quarter interval option, shown when the ledger's fiscal year starts on the first of a month",
  },
  "component.searchControls.account": {
    message: "口座",
    description: "Placeholder for account filter",
  },
  "common.error": {
    message: "エラー",
    description: "Generic error label",
  },
  "common.draftSessionSignedOut": {
    message:
      "サインアウトされました。新しいタブで再度サインインしてから、ここに戻って入力内容を保存してください。",
    description:
      "Notice next to an unsaved draft kept open when the user is signed out",
  },
  "common.signInRequired": {
    message: "サインインが必要です",
    description:
      "Badge of a ledger's error page when the user must sign in to see it",
  },
  "common.errors.unauthenticated": {
    message: "続行するにはサインインしてください。",
    description: "Error shown when the user must sign in (UNAUTHENTICATED)",
  },
  "common.errors.forbidden": {
    message: "この操作を行う権限がありません。",
    description: "Error shown when the user lacks permission (FORBIDDEN)",
  },
  "common.errors.notFound": {
    message: "要求されたリソースが見つかりませんでした。",
    description: "Error shown when a resource does not exist (NOT_FOUND)",
  },
  "common.errors.badUserInput": {
    message:
      "入力された情報の一部が無効です。確認してからもう一度お試しください。",
    description: "Error shown for invalid client input (BAD_USER_INPUT)",
  },
  "common.errors.fileContentTooLarge": {
    message:
      "ファイルのサイズを 1 メビバイト 以下にしてください。ファイルを小さく分割して、もう一度お試しください。",
    description:
      "Shown after a whole-file write is refused for its size. MiB is mebibyte.",
  },
  "common.discardDraftTitle": {
    message: "入力内容を破棄しますか？",
    description:
      "Title of the confirmation before a dialog with unsaved input closes",
  },
  "common.discardDraftDescription": {
    message: "入力内容はまだ保存されていません。",
    description:
      "Body of the confirmation before a dialog with unsaved input closes",
  },
  "common.keepEditing": {
    message: "編集を続ける",
    description: "Button that keeps the dialog and its unsaved input open",
  },
  "common.discardDraft": {
    message: "破棄",
    description: "Button that closes the dialog and discards its unsaved input",
  },
  "common.leaveReadingTitle": {
    message: "AI が処理中です。ページを離れますか？",
    description:
      "Title of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingDescription": {
    message: "今離れると結果は失われ、やり直すと AI トークンを再び使用します。",
    description:
      "Body of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingStay": {
    message: "留まる",
    description: "Button that stays on the page until AI is done",
  },
  "common.leaveReadingLeave": {
    message: "ページを離れる",
    description: "Button that leaves the page and gives up AI's result",
  },
  "common.amountRecordedAs": {
    message: "{value} として記録されます",
    description:
      "Shown under an amount field when the booked ledger decimal differs from what was typed, such as 4,50 recorded as 4.50; {value} is that decimal",
  },
  "common.amountAmbiguous": {
    message: "「{text}」はどちらの金額ですか？",
    description:
      "Question under an amount field when a lone separator before three digits could be a thousands group or a decimal, as in 4.500 in German; buttons with both readings follow it. {text} is what was typed",
  },
  "common.currencyFormat": {
    message: "通貨は USD のように大文字で入力してください。",
    description:
      "Form validation for a currency that is not in Beancount's commodity syntax, such as a lowercase usd",
  },
  "common.amountTooLong": {
    message: "金額は最大 28 桁までです。",
    description: "Form validation for an amount past the ledger's 28 digits",
  },
  "common.errors.invalidCurrency": {
    message:
      "「{value}」は有効な通貨ではありません。通貨は USD のように大文字で入力してください。",
    description:
      "The ledger refused a write because a currency is not valid; {value} is the currency as typed",
  },
  "common.errors.invalidAmount": {
    message:
      "「{value}」は読み取れる金額ではありません。28 桁以内の数値で入力してください。",
    description:
      "The ledger refused a write because an amount is not a number it can read; {value} is the amount as sent",
  },
  "common.errors.amountTooLong": {
    message: "「{value}」は 28 桁を超えています。金額は最大 28 桁までです。",
    description:
      "The ledger refused a write because an amount has more than 28 digits; {value} is the amount as sent",
  },
  "common.errors.invalidAccount": {
    message: "「{value}」は有効な勘定科目名ではありません。",
    description:
      "The ledger refused a write because an account name is not valid; {value} is the name as typed",
  },
  "common.errors.invalidTag": {
    message: "「{value}」は有効なタグではありません。",
    description:
      "The ledger refused a write because a tag is not valid; {value} is the tag as typed",
  },
  "common.errors.invalidLink": {
    message: "「{value}」は有効なリンクではありません。",
    description:
      "The ledger refused a write because a link is not valid; {value} is the link as typed",
  },
  "common.errors.invalidFlag": {
    message: "「{value}」は有効なフラグではありません。",
    description:
      "The ledger refused a write because a flag is not valid; {value} is the flag as typed",
  },
  "common.errors.invalidTimeFilter": {
    message:
      "期間フィルターがこの台帳で解釈できる日付や期間ではありません。2026、2026-08、2026-Q3、month、または 2026-01 - 2026-06 のような範囲を試してください。",
    description:
      "Error when the header Time filter cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.reversedTimeFilter": {
    message:
      "期間の終了が開始より前になっています。2026-01 - 2026-06 のように、早い日付を先に入力してください。",
    description:
      "Error when the header Time range ends before it begins. The example is literal filter syntax",
  },
  "common.errors.invalidFilterExpression": {
    message:
      'フィルター式を読み取れません。引用符と構文を確認してください（例：payee:"Coffee"、#trip）。',
    description:
      "Error when the header payee/tag filter expression cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.filterPatternTooLong": {
    message:
      "「フィルター」欄のパターンが長すぎます。256文字以内にしてください。",
    description:
      "Error when a regular expression in the header Filter field exceeds 256 characters",
  },
  "common.errors.filterPatternTooComplex": {
    message:
      "「フィルター」欄のパターンが複雑すぎます。繰り返し部分が同じテキストに複数の方法で一致する可能性があります。「.*」のような不要な繰り返しを削除してください。",
    description:
      "Error when a regular expression in the header Filter field contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.filterTooDeep": {
    message:
      "フィルター式の入れ子が100階層を超えています。不要な括弧や連続するマイナス記号を削除してください。",
    description:
      "Error when the expression in the header Filter field exceeds 100 nested levels",
  },
  "common.errors.tooManyIntervals": {
    message:
      "このレポートは、1 つのレポートで表示できる数より多くの区間に分かれます（最大で日単位の 10 年分）。より長い区間を選ぶか、期間フィルターを絞り込んでください。",
    description:
      "Error when the ledger refuses a report because its interval splits the period into more intervals than one report holds (3,660, ten years of days); the reader can pick a longer interval or narrow the header Time filter",
  },
  "common.errors.unsupportedConversion": {
    message:
      "このレポートは選択した通貨に変換できません。別の変換を選んでください。",
    description:
      "Error when the server refuses a report's conversion (the Converted to <currency> choice in the report's conversion selector); the selector is shown below the message so the reader can pick another conversion, such as At Cost",
  },
  "common.errors.invalidAccountFilter": {
    message:
      "口座フィルターが口座名でも、この台帳で読み取れるパターンでもありません。Expenses:Food、または Assets:Bank:(Checking|Savings) や .*Food.* のようなパターンを試してください。",
    description:
      "Error when the header Account filter is neither an account name nor a pattern the ledger can compile; examples are literal account syntax",
  },
  "common.errors.accountFilterTooLong": {
    message: "勘定科目フィルターが長すぎます。256文字以内にしてください。",
    description: "Error when the header Account filter exceeds 256 characters",
  },
  "common.errors.accountFilterTooComplex": {
    message:
      "勘定科目フィルターのパターンが複雑すぎます。繰り返し部分が同じテキストに複数の方法で一致する可能性があります。「.*」のような不要な繰り返しを削除してください。",
    description:
      "Error when the header Account filter contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.validationFailed": {
    message:
      "検証に失敗しました。入力内容を確認してからもう一度お試しください。",
    description: "Error shown when input validation fails (VALIDATION_FAILED)",
  },
  "common.errors.billedByAppStore": {
    message:
      "このプランは App Store で請求されます。iPhone または iPad で管理してください: 設定 → ユーザ名 → サブスクリプション。",
    description:
      "A Stripe action refused because the App Store bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.billedByGooglePlay": {
    message:
      "このプランは Google Play で請求されます。Google Play の定期購入ページで管理してください。",
    description:
      "A Stripe action refused because Google Play bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.ownerLimitReached": {
    message:
      "この台帳は所有者のプランの上限に達しました。所有者が上限を引き上げられます。",
    description:
      "A limit set by the ledger owner's plan (RESOURCE_LIMIT_REACHED, LEDGER_OWNER)",
  },
  "common.errors.limitReached": {
    message: "アップグレードしても変わらない上限に達しました。",
    description: "A limit no plan sets (RESOURCE_LIMIT_REACHED with no owner)",
  },
  "common.errors.ledgerSizeLimitReached": {
    message:
      "この変更を行うと台帳がサイズの上限を超えます。ファイルや記帳を削除すると空き容量が増えます。上限を引き上げられるのは台帳所有者のプランのみです。",
    description:
      "A write refused because the ledger would grow past the size limit its owner's plan sets (RESOURCE_LIMIT_REACHED, resource ledgerSizeKb), where the sizes are not known",
  },
  "common.errors.ledgerSizeOwnerUpgrade": {
    message:
      "この変更を行うと台帳のサイズが {size} になり、上限の {limit} を超えます。ファイルや記帳を削除して空き容量を増やすか、プランをアップグレードして上限を引き上げてください。",
    description:
      "The ledger's owner, where billing is shown: a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units, such as '100.4 MB' and '100 MB'",
  },
  "common.errors.ledgerSizeOwner": {
    message:
      "この変更を行うと台帳のサイズが {size} になり、上限の {limit} を超えます。ファイルや記帳を削除して空き容量を増やしてください。",
    description:
      "The ledger's owner, where billing is hidden (inside the mobile app): a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.ledgerSizeOwnerPlan": {
    message:
      "この変更を行うと台帳のサイズが {size} になり、上限の {limit} を超えます。ファイルや記帳を削除すると空き容量が増えます。上限を引き上げられるのは台帳の所有者のみです。",
    description:
      "A collaborator (or a reader not known to be the owner): a write refused because the ledger would grow past the size limit its owner's plan sets; no purchase is offered. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.entryMaybeSaved": {
    message:
      "この記帳はまだ保存中だったため、すでに台帳に入っている可能性があります。もう一度保存する前に仕訳帳を確認してください。",
    description:
      "Shown when an entry save was still in progress after every retry (w3-routine/m61)",
  },
  "common.errors.ledgerCreateUnconfirmed": {
    message:
      "サーバーから新しい台帳の作成を確認できませんでした。もう一度「台帳を作成」を選択してください。二重に作成されることはありません。",
    description:
      "Shown when no answer came back to a new ledger, which may exist: creating it again opens it. Names the button of page.dashboard.createLedger",
  },
  "common.errors.conflict": {
    message:
      "この変更は現在の状態と競合しています。ページを更新してからもう一度お試しください。",
    description:
      "Error shown when a change conflicts with current state (CONFLICT)",
  },
  "common.errors.rateLimited": {
    message:
      "リクエストが多すぎます。しばらく待ってからもう一度お試しください。",
    description: "Error shown when the user is rate limited (RATE_LIMITED)",
  },
  "common.errors.internal": {
    message: "サーバー側で問題が発生しました。後でもう一度お試しください。",
    description:
      "Error shown for unexpected server errors (INTERNAL_SERVER_ERROR)",
  },
  "common.errors.serviceUnavailable": {
    message:
      "サービスは一時的に利用できません。しばらくしてからもう一度お試しください。",
    description:
      "Error shown when a backing service is down (SERVICE_UNAVAILABLE)",
  },
  "common.errors.aiTokensUsed": {
    message: "今回の試行で今月の AI トークンの一部を使用しました。",
    description:
      "Follows the message of a failed AI request, such as a parse or a category suggestion, that the AI had answered, so it counts in the month's AI tokens",
  },
  "common.errors.resourceLimitReached": {
    message:
      "プランの上限に達しました。続行するにはアップグレードしてください。",
    description:
      "Error shown when a plan resource limit is hit (RESOURCE_LIMIT_REACHED)",
  },
  "common.errors.operationNotAllowed": {
    message: "この操作は許可されていません。",
    description:
      "Error shown when business rules forbid the action (OPERATION_NOT_ALLOWED)",
  },
  "common.errors.premiumRequired": {
    message: "この機能にはプレミアムサブスクリプションが必要です。",
    description:
      "Error shown when a feature needs a premium plan (PREMIUM_REQUIRED)",
  },
  "common.errors.unbalanced": {
    message:
      "仕訳行の貸借が一致しません。金額を修正して、もう一度お試しください。",
    description:
      "Error shown when the ledger refuses a transaction whose postings do not balance (UNBALANCED)",
  },
  "common.errors.notConfigured": {
    message: "この機能はこのサーバーで設定されていません。",
    description:
      "Lead-in shown before the server's own message and operator hint when the deployment has not configured a feature, such as the AI model or file storage (CONFIGURATION_ERROR)",
  },
  "common.writeLeftErrors": {
    message: "保存しましたが、元帳でエラーが報告されています：{error}",
    description:
      "Warning after a write that succeeded but left the ledger with a new validation error; {error} is the first new error",
  },
  "common.viewErrors": {
    message: "エラーを表示",
    description: "Action that opens the ledger's Errors page",
  },
  "common.errors.wouldBreakLedger": {
    message: "台帳にエラーが追加されます: {detail}",
    description:
      "Error shown when the ledger refuses entries that would add bean-check errors; {detail} is the ledger’s own error text, e.g. Duplicate open directive for Assets:Cash (main.bean:74)",
  },
  "common.errors.network": {
    message:
      "接続に問題があります。インターネット接続を確認してからもう一度お試しください。",
    description:
      "Error shown when the network request itself fails (offline, DNS)",
  },
  "common.errors.generic": {
    message: "問題が発生しました。もう一度お試しください。",
    description: "Generic fallback error message for unrecognized errors",
  },
  "common.errorBoundary.title": {
    message: "問題が発生しました",
    description: "Title of the error boundary fallback panel",
  },
  "common.errorBoundary.description": {
    message:
      "このセクションを表示できませんでした。ページの他の部分は引き続き利用できます。",
    description: "Body of the error boundary fallback panel",
  },
  "common.errorBoundary.updateTitle": {
    message: "新しいバージョンがあります",
    description:
      "Title of the error boundary fallback when the page predates a deploy",
  },
  "common.errorBoundary.updateDescription": {
    message:
      "このページは開いている間に更新されました。続けるには再読み込みしてください。",
    description:
      "Body of the error boundary fallback when the page predates a deploy",
  },
  "common.reloadPage": {
    message: "ページを再読み込み",
    description: "Button that reloads the whole page",
  },
  "common.copyCode": {
    message: "コードをコピー",
    description: "Aria label for the copy button on code blocks",
  },
  "common.copiedToClipboard": {
    message: "クリップボードにコピーしました",
    description: "Toast after content was copied to the clipboard",
  },
  "common.copyFailed": {
    message: "コピーに失敗しました",
    description: "Toast when copying to the clipboard failed",
  },
  "common.outOfDateRefresh": {
    message: "期限切れ — クリックして更新してください",
    description: "Tooltip for refreshing a stale ledger",
  },
  "common.ledgerRefreshing": {
    message: "台帳を更新しています…",
    description:
      "Notification after the reader starts refreshing a stale ledger",
  },
  "common.printoutOutOfDate": {
    message:
      "この印刷物の内容は最新ではない可能性があります。台帳を更新できませんでした。",
    description:
      "Line at the top of a printed ledger page or statement whose last refresh failed",
  },
  "common.view": {
    message: "表示",
    description: "Accessible label for a view selector",
  },
  "common.today": {
    message: "今日",
    description: "Button that selects today's date",
  },
  "common.author": {
    message: "著者",
    description: "Label for an author",
  },
  "common.from": {
    message: "から",
    description: "Label for a source branch or account",
  },
  "common.to": {
    message: "へ",
    description: "Label for a destination branch or account",
  },
  "common.option": {
    message: "オプション",
    description: "Table heading for an option name",
  },
  "common.value": {
    message: "値",
    description: "Table heading for an option value",
  },
  "common.otherBalancesLabel": {
    message: "{account} のすべての金額",
    description:
      "Accessible name for the control that reveals every non-primary commodity amount in a statement row. {account} is the account or summary row name.",
  },
  "common.showLess": {
    message: "表示を減らす",
    description:
      "Label that collapses a revealed list back to its compact form",
  },
  "common.moreCount": {
    message: "+{count} 詳細",
    description: "Count of additional hidden items",
  },
  "common.hideCharts": {
    message: "チャートを非表示にする",
    description: "Accessible label for hiding report charts",
  },
  "common.showCharts": {
    message: "チャートを表示する",
    description: "Accessible label for showing report charts",
  },
  "component.combobox.useCustomValue": {
    message: "Enter キーを押して「{value}」を使用します",
    description: "Hint for accepting a custom combobox value",
  },
  "common.whatsNew": {
    message: "新着情報",
    description:
      "Section heading and header control label for product releases",
  },
  "common.whatsNewUnread_other": {
    message: "前回の訪問以降 {count} 件の更新",
    description:
      "Count of releases published since the user's last visit (plural, contains {count})",
  },
  "common.whatsNewMarkRead": {
    message: "すべて既読にする",
    description: "Button that clears every unread release flag",
  },
  "common.whatsNewChangelog": {
    message: "変更履歴",
    description: "Link from the What's new block to the full changelog page",
  },
  "common.whatsNewUnreadFlag": {
    message: "未読",
    description:
      "Screen-reader label for the ! flag on a release the user has not seen",
  },
  "common.whatsNewReadFlag": {
    message: "既読",
    description:
      "Screen-reader label for the * flag on a release the user has seen",
  },
  "common.whatsNewExpand": {
    message: "最近のリリースを表示",
    description:
      "Aria label of the chevron that expands the collapsed What's new line",
  },
  "common.whatsNewCollapse": {
    message: "最近のリリースを非表示",
    description:
      "Aria label of the chevron that collapses the expanded What's new block",
  },
  "common.whatsNewUnread": {
    message: "前回の訪問以降 {count} 件の更新",
    description:
      "Base key for plural selection; i18next picks the _one or _other variant",
  },
  "common.whatsNewUpToDate": {
    message: "最新の状態です",
    description:
      "Description under the What's new heading when every release has been read",
  },
  "common.failedRenewal": {
    message:
      "{card} で {plan} のお支払いができませんでした。{plan} を継続するには、{date} までに更新してください。",
    description:
      "Banner while a renewal payment is past due: the card, the plan and the next retry date",
  },
  "common.failedRenewalUpdate": {
    message: "お支払い方法を更新",
    description: "Button that opens the billing portal to fix a failed renewal",
  },
  "common.failedRenewalYourCard": {
    message: "お使いのカード",
    description: "Stands in for the card name when it is unknown",
  },
  "common.failedRenewalDismiss": {
    message: "今は閉じる",
    description:
      "Accessible name of the button that hides the failed-renewal banner for this session",
  },
  "common.collapseSidebar": {
    message: "サイドバーを折りたたむ",
    description:
      "Control at the bottom of the ledger sidebar that collapses it to its icon rail",
  },
  "common.expandSidebar": {
    message: "サイドバーを展開",
    description:
      "Control at the bottom of the ledger sidebar's icon rail that expands it to show its labels",
  },
  "common.openAccount.currencies": {
    message: "通貨",
    description:
      "Label of the optional Open Account field naming the only commodities a new account may hold",
  },
  "common.openAccount.currenciesHint": {
    message:
      "任意。この口座が保有できる通貨を、USD や EUR のようにカンマ区切りで指定します。空欄のままにすると、どの通貨も保有できます。",
    description:
      "Help under the Open Account currencies field; left empty, the account is opened without a currency constraint",
  },
  "common.openAccount.booking": {
    message: "ロットの消込方法",
    description:
      "Label of the optional Open Account select choosing how sales reduce the account's lots (Beancount's booking method)",
  },
  "common.openAccount.bookingDefault": {
    message: "台帳の既定値",
    description:
      "Booking method choice that writes no method, so the ledger's own default applies",
  },
  "common.openAccount.bookingHint": {
    message: "任意。売却時にどのロットを減らすかを決めます。",
    description: "Help under the Open Account booking method select",
  },
  // Sidebar labels for pages whose own catalog loads with the page (w1/m51).
  "plaid.sidebar.label": {
    message: "銀行同期",
    description:
      "Main ledger sidebar nav label for the bank/Plaid page — a stable noun that covers both the not-yet-connected (connect a bank) and already-connected (review bank transactions) states, unlike an action phrase such as 'Connect Bank'",
  },
  "page.bql.query": {
    message: "クエリ",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.budget.budget": {
    message: "予算",
    description: "Page title and label for the budget feature",
  },
  // Shared ledger-page and billing copy; the rest of userSettings loads with
  // the settings pages (w1/m51).
  "userSettings.invite": {
    message: "招待",
    description: "Invite action button",
  },
  "userSettings.dangerZone": {
    message: "危険ゾーン",
    description: "Section title for dangerous account actions",
  },
  "userSettings.themeLight": {
    message: "ライト",
    description: "Light theme option",
  },
  "userSettings.themeSystem": {
    message: "システム",
    description: "System theme option (follows OS preference)",
  },
  "userSettings.theme": {
    message: "テーマ",
    description: "Label for theme selection",
  },
  "userSettings.themeDark": {
    message: "ダーク",
    description: "Dark theme option",
  },
  "userSettings.currentLanguage": {
    message: "言語",
    description: "Label showing current language selection",
  },
  "userSettings.monthly": {
    message: "毎月",
    description: "Monthly frequency option",
  },
  "userSettings.weekly": {
    message: "毎週",
    description: "Weekly frequency option",
  },
  "userSettings.manageOnGooglePlay": {
    message: "Google Play で管理",
    description: "Link to Google Play's subscriptions page",
  },
  "userSettings.billing": {
    message: "請求",
    description: "Section header for billing management",
  },
  "userSettings.freePlan": {
    message: "無料プラン",
    description: "Display name for the free tier",
  },
  "userSettings.enterprisePlan": {
    message: "エンタープライズ",
    description: "Display name for the enterprise tier",
  },
  "userSettings.featureAutomationIntegrations": {
    message: "高度な自動化と連携",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureMultiEntity": {
    message: "複数事業体の連結",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureOidcSso": {
    message: "OIDC によるシングルサインオン（SSO）",
    description:
      "Plan feature from the pricing table; OIDC and SSO stay as written",
  },
  "userSettings.featureAutomaticBackups": {
    message: "自動バックアップ",
    description: "Plan feature from the pricing table",
  },
  "userSettings.deferredStartAppStore": {
    message:
      "App Store のプランは {date} に終了します。このプランはその時点で開始します。",
    description: "A Stripe plan that starts when an App Store plan ends",
  },
  "userSettings.overlapGooglePlay": {
    message:
      "Google Play のプランは {date} まで続き、このプランは本日請求されます。",
    description:
      "A Stripe plan charged today beside a running Google Play plan",
  },
  "userSettings.deferredStartGooglePlay": {
    message:
      "Google Play のプランは {date} に終了します。このプランはその時点で開始します。",
    description: "A Stripe plan that starts when a Google Play plan ends",
  },
  "userSettings.billedByAppStore": {
    message: "App Store で請求",
    description: "Billing source on the plan card: the App Store",
  },
  "userSettings.overlapAppStore": {
    message:
      "App Store のプランは {date} まで続き、このプランは本日請求されます。",
    description: "A Stripe plan charged today beside a running App Store plan",
  },
  "userSettings.billedByGooglePlay": {
    message: "Google Play で請求",
    description: "Billing source on the plan card: Google Play",
  },
  // Sidebar, Overview and plan copy; the rest of aiAgent loads with Ask AI
  // (w31-routine/760).
  "aiAgent.title": {
    message: "Beancount.io に質問する",
    description: "Title for AI chat feature",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "この台帳について何でも聞いてください...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "質問する",
    description: "Button text to submit quick question",
  },
  "aiAgent.upgradeTitle": {
    message: "AIトークンの残りが少なくなっています",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message:
      "今月は{max}トークンのうち{used}トークンを使用しました。さらに使うにはプランをアップグレードしてください。",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "アップグレード",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "プレミアム",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "グロース",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "オーガナイゼーション",
    description: "Organization tier name",
  },
  "aiAgent.perMonth": {
    message: "/月",
    description: "Per month pricing suffix",
  },
  "aiAgent.tokensPerMonth": {
    message: "{count}トークン / 月",
    description: "Number of AI tokens included in a tier",
  },
  "aiAgent.popular": {
    message: "人気",
    description: "Badge label for the most popular tier",
  },
  // Named outside their own pages, which load the rest of their keys
  // (w31-routine/761).
  "journal.addNewJournalEntry": {
    message: "仕訳帳に新しいエントリを追加",
    description: "Aria label for add new journal entry button",
  },
  "journal.balance": {
    message: "残高",
    description: "Balance entry type",
  },
  "journal.close": {
    message: "クローズ",
    description: "Close account entry type filter",
  },
  "journal.custom": {
    message: "カスタム",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "商品",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "イベント",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "クエリ",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "日付",
    description: "Label for date field",
  },
  "journal.document": {
    message: "ドキュメント",
    description: "Document entry type filter",
  },
  "journal.entryNotFound": {
    message: "{ledgerName} にエントリが見つかりません",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message:
      "エントリは編集または削除された可能性があります。エントリを編集すると、そのリンクが変わります。",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.journal": {
    message: "仕訳帳",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.newEntry": {
    message: "新しいエントリ",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "通貨が見つかりません",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "現在のフィルターに一致する仕訳帳のエントリが見つかりません。",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noNarrationsFound": {
    message: "説明が見つかりません",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "支払先が見つかりません",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "メモ",
    description: "Note entry type",
  },
  "journal.open": {
    message: "オープン",
    description: "Open account entry type filter",
  },
  "journal.pad": {
    message: "パッド",
    description: "Pad entry type filter",
  },
  "journal.price": {
    message: "価格",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "勘定科目を選択...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "通貨を選択...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "説明を選択...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "支払先を選択...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.transaction": {
    message: "取引",
    description: "Singular form of transaction",
  },
  "journal.accountNotOpen": {
    message: "{account} はこの元帳で開設されていません。",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "{account} を {date} に開設する",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} はこの仕訳より前の {date} に閉鎖されています。",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} はこの仕訳より後の {date} に開設されます。",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message:
      "{account} は {currencies} のみで開設されているため、元帳は {currency} を拒否します。",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "page.accounts.account": {
    message: "口座",
    description: "Table column header for account name",
  },
  "page.accounts.accountNeedsChild": {
    message: "{root} の後ろに名前を追加してください（例 {example}）。",
    description:
      "Validation error for a bare account root. {root} is the configured root and {example} is a valid full account name.",
  },
  "page.accounts.accountMustStartWith": {
    message: "口座名は次のいずれかで始まる必要があります: {prefixes}",
    description: "Validation error when account prefix is invalid",
  },
  "page.accounts.accountAlreadyOpen": {
    message: "{account} はすでに開設されています（{date} から）。",
    description:
      "Validation error when the account to open is already open; {account} is the name, {date} its open date",
  },
  "page.accounts.accountAlreadyClosed": {
    message:
      "{account} は {date} に閉鎖されています。Beancount では再度開設できません。",
    description:
      "Validation error when the account to open was opened and later closed; {account} is the name, {date} its close date",
  },
  "page.accounts.accountClosesLater": {
    message:
      "{account} はこの帳簿ですでに開設されており、{date} に閉鎖されます。",
    description:
      "Validation error for a duplicate account scheduled to close. {account} is the account name and {date} is its future close date.",
  },
  "page.accounts.accountNameRequired": {
    message: "口座名は必須です",
    description: "Validation error when account name field is empty",
  },
  "page.accounts.accountNameInvalid": {
    message:
      "スペースや空の部分を含めず、コロンで区切った勘定科目名を入力してください",
    description:
      "Validation error when the account name is not a complete Beancount account token",
  },
  "page.accounts.accountNameWhitespace": {
    message: "勘定科目名にスペースは使えません。",
    description: "Validation error when the account name contains whitespace",
  },
  "page.accounts.accountNameEmptyComponent": {
    message:
      "空の部分を削除してください。「::」や先頭・末尾の「:」は使えません。",
    description:
      "Validation error when the account name has an empty colon-separated part",
  },
  "page.accounts.accountNameComponentStart": {
    message:
      "各部分は大文字または 0〜9 の数字で始める必要があります。「{component}」はそうなっていません（例：Assets:Bank）。",
    description:
      "Validation error when a part does not start with an uppercase letter or digit; {component} is that part",
  },
  "page.accounts.accountNameFirstComponentStart": {
    message:
      "{root} の直後の部分は大文字または 0〜9 の数字で始める必要があります。「{component}」はそうなっていません。その下の部分なら「食」のような文字で始められます（例：Expenses:Food:食物）。",
    description:
      "Validation error when the part right after the root starts with a caseless or titlecase letter, which stock Beancount refuses there; {root} is the root and {component} that part",
  },
  "page.accounts.accountNameRoot": {
    message:
      "「{component}」は口座名の先頭に使えません。大文字の後に文字・数字・ハイフンを続けてください（例：Assets）。",
    description:
      "Validation error when the account's root is not a capital letter followed by letters, digits or hyphens; {component} is the root",
  },
  "page.accounts.accountNameInvalidCharacter": {
    message: "「{component}」に使えるのは文字、数字、ハイフンだけです。",
    description:
      "Validation error when a part contains a character other than letters, digits and hyphens; {component} is that part",
  },
  "page.accounts.accounts": {
    message: "口座",
    description: "Page title for the accounts list page",
  },
  "page.accounts.allTypes": {
    message: "すべてのタイプ",
    description: "Filter option to show all event types",
  },
  "page.accounts.closed": {
    message: "閉鎖済み",
    description: "Badge text showing an account is closed",
  },
  "page.accounts.closes": {
    message: "閉鎖予定",
    description: "Badge before an account's future close date",
  },
  "page.accounts.noAccountsFound": {
    message: "口座が見つかりません",
    description: "Empty state title when no accounts exist or match filters",
  },
  "page.accounts.searchAccounts": {
    message: "口座を検索...",
    description: "Placeholder text for accounts search input",
  },
  "page.accounts.type": {
    message: "タイプ",
    description: "Table column header for type",
  },
  "page.commodities.commodities": {
    message: "商品",
    description: "Commodities/currencies view in ledger",
  },
  "page.documents.documents": {
    message: "ドキュメント",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "ファイル名",
    description: "Table column header for filename",
  },
  "page.errors.errors": {
    message: "エラー",
    description: "Errors in ledger file parsing",
  },
  "page.errors.line": {
    message: "行",
    description: "Table column header for line number",
  },
  "page.events.events": {
    message: "イベント",
    description: "Events in the ledger",
  },
  "page.holdings.holdings": {
    message: "保有資産",
    description: "Holdings/investments view in ledger",
  },
  "page.statistics.statistics": {
    message: "統計",
    description: "Statistics about the ledger",
  },
  "page.settings.makePublicTitle": {
    message: "この元帳を公開しますか？",
    description:
      "Title of the confirmation before a private ledger becomes public",
  },
  "page.settings.makePublicDescription": {
    message:
      "リンクを知っている人と検索エンジンが、この元帳の取引、残高、ファイル、完全な変更履歴を閲覧できるようになります。各ファイルの以前のすべてのバージョンと、各変更の作成者の名前とメールアドレスも含まれます。",
    description: "What becomes visible when a private ledger is made public",
  },
  "page.settings.makePublic": {
    message: "公開する",
    description: "Button that confirms making a private ledger public",
  },

  "common.earlierSaveTitle": {
    message: "この記帳は以前の保存ですでに台帳に入っている可能性があります",
    description:
      "Title of the question in New Entry when the entry was not saved, because an earlier save of it, perhaps with other content, got no answer and may be in the ledger",
  },
  "common.earlierSaveDescription": {
    message:
      "今回は何も保存されていません。仕訳帳にこの記帳があれば、そこで修正してください。なければ、1分ほどしてからもう一度保存するか、別の記帳として保存してください。",
    description:
      "Follows common.earlierSaveTitle. The link common.earlierSaveJournal and the button common.saveAsAnother follow; the form's own button saves again",
  },
  "common.earlierSaveJournal": {
    message: "仕訳帳を表示",
    description:
      "Link in the question of common.earlierSaveTitle that opens the Journal on the day of that earlier save, in a new tab",
  },
  "common.saveAsAnother": {
    message: "別の記帳として保存",
    description:
      "Button that saves the entry as one of its own, next to the earlier one",
  },
};

export default jaCommon;
