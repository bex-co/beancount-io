export interface TranslationEntry {
  message: string;
  description: string;
}

const zhCommon: Record<string, TranslationEntry> = {
  "common.filteredTransactions_other": {
    message: "{count} 笔交易中显示 {shown} 笔",
    description:
      "Polite filter feedback in Smart Import and Bank Sync. The noun agrees with the total {count}. The number of matches is {shown}.",
  },
  "common.moreItemsLoaded_other": {
    message: "已加载另外 {count} 项",
    description: "Polite feedback with the number of newly loaded list items",
  },
  "common.noMoreResults": {
    message: "没有更多结果",
    description: "Visible end-of-list feedback after all results have loaded",
  },
  "common.showingResultsRange": {
    message: "显示第 {first}–{last} 项，共 {total} 项",
    description: "Current pagination range and total result count",
  },

  "common.writeAccess.signIn": {
    message: "登录",
    description: "Link to sign in from a write-only page",
  },
  "common.accountColumn": {
    message: "账户",
    description: "Table column header for account names",
  },
  "common.actions": {
    message: "操作",
    description: "Table header for actions column",
  },
  "common.back": {
    message: "返回",
    description: "Button label to go back to previous page",
  },
  "common.bankAlsoConnected": {
    message:
      "{institution} 还连接到 {ledgers}。那里的连接也可能中断，届时需要重新登录。那里不会删除任何内容。",
    description:
      "Follows the question before a bank is disconnected or a ledger is deleted, which ends the user's connection to that bank. The same user has connected the same bank to other ledgers, and some banks then end those connections too; it is not known whether this one does - interpolation: {institution} is the bank's name, {ledgers} a list of one or more ledger names",
  },
  "common.beancountLogo": {
    message: "Beancount 标志",
    description: "Alt text for Beancount logo",
  },
  "common.cancel": {
    message: "取消",
    description: "Button label to cancel action",
  },
  "common.clearInput": {
    message: "清除",
    description: "Aria label for clear input button",
  },
  "common.closeDialog": {
    message: "关闭",
    description: "Screen reader label for close dialog button",
  },
  "common.closeMessage": {
    message: "关闭消息",
    description:
      "Screen reader label for the button that closes a toast message",
  },
  "common.collaboratorsLimit": {
    message: "协作者限制",
    description: "Title for collaborator limit information",
  },
  "common.collaboratorsLimitReached": {
    message: "协作者限制已达上限",
    description: "Title when collaborator limit is reached",
  },
  "common.collaboratorsUsage_other": {
    message: "协作者 {used} / {max} 人",
    description: "Collaborator quota usage, pluralized by the limit",
  },
  "common.copied": {
    message: "已复制",
    description: "Status message indicating content was copied",
  },
  "common.copy": {
    message: "复制",
    description: "Button label to copy content",
  },
  "common.delete": {
    message: "删除",
    description: "Button label to delete item",
  },
  "common.directives": {
    message: "指令",
    description:
      "Unit label for beancount directive count (e.g. '842 / 1000 directives')",
  },
  "common.directivesLimitApproaching": {
    message: "即将达到免费计划上限",
    description:
      "Secondary text shown when a ledger's directive usage is between 90% and 100% of the free-tier limit",
  },
  "common.directivesLimitReached": {
    message: "已达到免费计划上限",
    description:
      "Secondary text shown when a ledger's directive usage is at or over the free-tier limit",
  },
  "common.edit": {
    message: "编辑",
    description: "Button label to edit item",
  },
  "common.editorFailedToLoad": {
    message: "编辑器加载失败。重新加载页面后再试一次。",
    description:
      "Message shown when editor initialization fails, with page reload as recovery",
  },
  "common.errorDescription": {
    message: "我们遇到了意外错误。请重试或返回上一页。",
    description: "Error page description",
  },
  "common.errorDetails": {
    message: "错误详情",
    description: "Label for expandable error details section",
  },
  "common.errorOccurred": {
    message: "发生错误",
    description: "Generic error message for error pages",
  },
  "common.errorTitle": {
    message: "出错了",
    description: "Error page title",
  },
  "common.failedToLoadData": {
    message: "加载数据失败",
    description: "Error title when data fails to load",
  },
  "common.failedToLoadLedger": {
    message: "加载账本失败",
    description: "Error title when ledger fails to load",
  },
  "common.goBack": {
    message: "返回",
    description: "Button text to go back to previous page",
  },
  "common.goHome": {
    message: "返回首页",
    description: "Button text to return to home page",
  },
  "common.goToNextPage": {
    message: "转到下一页",
    description: "Aria label for next page button",
  },
  "common.goToPreviousPage": {
    message: "转到上一页",
    description: "Aria label for previous page button",
  },
  "common.import": {
    message: "导入",
    description: "Label for import dropdown button",
  },
  "common.manualImport": {
    message: "添加条目",
    description: "Label for add entry menu item (opens new entry dialog)",
  },
  "common.manualImportDesc": {
    message: "交易、余额或备注",
    description: "Description for add entry menu item",
  },
  "common.smartImport": {
    message: "智能导入",
    description: "Label for smart import menu item (navigates to import page)",
  },
  "common.smartImportDesc": {
    message: "银行账单、CSV、PDF 或扫描件",
    description: "Description for smart import menu item",
  },
  "common.linkImport": {
    message: "连接银行",
    description:
      "Label for link account menu item (navigates to Plaid bank linking page)",
  },
  "common.linkImportDesc": {
    message: "自动同步交易",
    description:
      "Description for link account menu item, emphasizing automatic sync via Plaid vs. manual/file import",
  },
  "common.uploadReceipt": {
    message: "上传收据",
    description:
      "Label for upload receipt menu item (navigates to receipt page)",
  },
  "common.uploadReceiptDesc": {
    message: "用 AI 扫描收据图片或 PDF",
    description: "Description for upload receipt menu item",
  },
  "common.invalidParameters": {
    message: "无效的 URL 参数",
    description: "Title for validation error page",
  },
  "common.invalidParametersDescription": {
    message: "提供的 URL 参数无效。请检查链接并重试。",
    description: "Description for validation error page",
  },
  "common.ledgerNavigation": {
    message: "账本",
    description: "Accessible name for the ledger sidebar navigation landmark",
  },
  "common.ledgerSettings": {
    message: "账本设置",
    description:
      "Navigation label for ledger-specific settings page in sidebar",
  },
  "common.ledgersLimit": {
    message: "账本限制",
    description: "Title for ledger limit information",
  },
  "common.ledgersLimitReached": {
    message: "账本限制已达上限",
    description: "Title when ledger limit is reached",
  },
  "common.ledgersUsage_other": {
    message: "账本 {used} / {max} 本",
    description: "Ledger quota usage, pluralized by the limit",
  },
  "common.loading": {
    message: "加载中...",
    description: "Loading state message",
  },
  "common.loadingData": {
    message: "正在加载数据...",
    description: "Generic loading state message",
  },
  "common.morePages": {
    message: "更多页面",
    description: "Screen reader label for pagination ellipsis",
  },
  "common.nearLimit": {
    message: "接近上限",
    description: "Indicator that user is close to their limit",
  },
  "common.networkConnectionFailed": {
    message: "网络连接失败",
    description: "Error title when network connection fails",
  },
  "common.networkErrorDescription": {
    message: "无法连接到服务器。请检查网络连接后重试。",
    description: "Detailed description of network error",
  },
  "common.next": {
    message: "下一步",
    description: "Button label to proceed to next step",
  },
  "common.nextPage": {
    message: "下一个",
    description: "Text label for next page button",
  },
  "common.noDataFound": {
    message: "未找到数据。",
    description: "Message when no data is available",
  },
  "common.notifications": {
    message: "通知",
    description:
      "Accessible name of the region every toast notification appears in; its keyboard shortcut (alt+T) is appended after it",
  },
  "common.noResultsFound": {
    message: "未找到结果。",
    description: "Message when search returns no results",
  },
  "common.otherColumn": {
    message: "其他",
    description: "Table column header for other currencies/amounts",
  },
  "common.authorizationLinkInvalid": {
    message: "登录链接不完整",
    description:
      "Title of the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.authorizationLinkInvalidDescription": {
    message:
      "此授权链接缺少信息或已过期。请从将你带到这里的应用或服务重新开始。",
    description:
      "Explanation on the 404 page for a malformed or expired OAuth authorization link",
  },
  "common.attachmentUnavailable": {
    message: "附件不可用",
    description:
      "Title of the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.attachmentUnavailableDescription": {
    message: "此文件不在账本中，或你没有访问权限。请打开账本查看当前的附件。",
    description:
      "Explanation on the 404 page for a ledger attachment link that is missing or not accessible",
  },
  "common.pageNotFound": {
    message: "页面未找到",
    description: "Title for 404 page",
  },
  "common.pageNotFoundDescription": {
    message: "你查找的页面不存在或已移动到其他位置。",
    description: "Description for 404 page",
  },
  "common.paginationNav": {
    message: "分页",
    description: "Aria label for pagination navigation",
  },
  "common.previous": {
    message: "上一个",
    description: "Text label for previous page button",
  },
  "common.relatedPages": {
    message: "相关页面",
    description: "Aria label for related pages navigation",
  },
  "common.save": {
    message: "保存",
    description: "Button label to save changes",
  },
  "common.saving": {
    message: "保存...",
    description: "Saving state message",
  },
  "common.seeAlso": {
    message: "相关页面",
    description: "Heading for related pages navigation section",
  },
  "common.selectAView": {
    message: "选择视图",
    description: "Placeholder for responsive tab trigger",
  },
  "common.dashboardNavigation": {
    message: "仪表板",
    description:
      "Accessible name for the dashboard sidebar navigation landmark",
  },
  "common.dateInputFormat": {
    message: "按 {pattern} 或 {iso} 格式输入日期",
    description:
      "Tooltip on date inputs naming the accepted formats. {pattern} is the active language's date order and {iso} is the ISO fallback.",
  },
  "common.selectDate": {
    message: "选择日期",
    description: "Screen reader label for date picker button",
  },
  "common.userMenu": {
    message: "用户菜单",
    description: "Accessible name for the user account menu trigger",
  },
  "common.settings": {
    message: "设置",
    description: "Navigation label for settings page",
  },
  "common.sidebar": {
    message: "侧边栏",
    description: "Title for sidebar",
  },
  "common.sidebarDescription": {
    message: "显示移动侧边栏。",
    description: "Description of mobile sidebar for screen readers",
  },
  "common.skipToContent": {
    message: "跳到主要内容",
    description:
      "Skip link that moves keyboard focus past the primary sidebar into the main content region",
  },
  "common.stars": {
    message: "星标",
    description: "Navigation label for starred ledgers page",
  },
  "common.status": {
    message: "状态",
    description: "Table column header for status",
  },
  "common.toggleAccountChildren": {
    message: "展开或折叠 {account} 的子账户",
    description:
      "Accessible name for statement hierarchy expand/collapse buttons",
  },
  "common.toggleSidebar": {
    message: "切换侧边栏",
    description: "Tooltip for toggle sidebar button",
  },
  "common.tryAgain": {
    message: "重试",
    description: "Button to retry failed action",
  },
  "common.unexpectedError": {
    message: "加载账本时发生意外错误。",
    description: "Generic unexpected error message",
  },
  "common.unknown": {
    message: "未知",
    description: "Placeholder for unknown or missing values",
  },
  "common.updating": {
    message: "更新...",
    description: "Updating state message",
  },
  "common.upgradeToPro": {
    message: "升级到 Pro",
    description:
      "Short CTA button shown in the sidebar directive-usage indicator once a ledger is approaching or over its free-tier directive limit",
  },
  "common.billedTwiceAppStore": {
    message:
      "你正在重复付费：通过 Stripe 和 App Store。请在“账单”中取消其一，或在 iPhone 或 iPad 上取消。",
    description:
      "Banner: an account billed by Stripe and the App Store at once",
  },
  "common.billedTwiceGooglePlay": {
    message:
      "你正在重复付费：通过 Stripe 和 Google Play。请在“账单”中取消其一，或在 Google Play 上取消。",
    description: "Banner: an account billed by Stripe and Google Play at once",
  },
  "common.billedTwiceByStores": {
    message: "你正在重复付费：有两个商店订阅正在续订。请在购买处取消其一。",
    description: "Banner: an account with two store subscriptions renewing",
  },
  "common.googlePlayPaymentProblem": {
    message: "Google Play 无法为此计划扣款。请更新付款方式以保留计划。",
    description: "Banner: Google Play could not collect a renewal",
  },
  "common.upgradeInIosApp": {
    message: "在 iOS 应用中升级",
    description: "Where an App Store subscriber upgrades",
  },
  "common.upgradeInAndroidApp": {
    message: "在 Android 应用中升级",
    description: "Where a Google Play subscriber upgrades",
  },
  "common.ownerCanRaiseLimit": {
    message: "只有此账本的所有者可以提高此上限。",
    description: "A collaborator at a limit only the ledger owner can raise",
  },
  "common.ledgerSize": {
    message: "账本大小",
    description:
      "Label in the sidebar usage card: the space the open ledger's files take, attached documents included",
  },
  "common.ledgerSizeUsage": {
    message: "已用 {used}，共 {limit}",
    description:
      "The open ledger's size against the limit its owner's plan sets, in the sidebar usage card, e.g. '12.3 MB of 100 MB'. {used} and {limit} are sizes already written with their units",
  },
  "common.ledgerSizeLimitApproaching": {
    message: "即将达到此账本的大小上限",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size is between 90% and 100% of the plan's size limit",
  },
  "common.ledgerSizeLimitReached": {
    message: "此账本已达到大小上限。删除文件或分录可以释放空间。",
    description:
      "The ledger owner, in the sidebar usage card, when the ledger's size has reached the plan's size limit",
  },
  "common.upgradeForSpace": {
    message: "升级以获得更多空间",
    description:
      "Short button in the sidebar usage card that opens Billing on the next plan, whose ledgers may be larger",
  },
  "common.ownerLedgerSizeLimit": {
    message:
      "此账本即将达到所有者的大小上限（{limit}）。删除文件或分录可以释放空间；只有所有者可以提高上限。",
    description:
      "A collaborator, in the sidebar usage card, when the ledger is at 90% or more of the size limit its owner's plan sets. {limit} is a size such as '100 MB'",
  },
  "common.upgradeToUnlock": {
    message: "升级以解锁",
    description: "Button text to upgrade subscription",
  },
  "common.userEmailFallback": {
    message: "user@example.com",
    description: "Fallback email when user email is not available",
  },
  "common.userFallback": {
    message: "用户",
    description: "Fallback username when user data is not available",
  },
  "common.download": {
    message: "下载",
    description: "Auto-generated from code usage",
  },
  "common.downloadFailed": {
    message: "无法下载文件，请重试。",
    description:
      "Error shown when the browser could not generate a file download",
  },
  "common.moreActions": {
    message: "更多操作",
    description: "Label for dropdown menu with additional actions",
  },
  "common.learnMore": {
    message: "了解更多",
    description: "Link text to learn more about a topic",
  },
  "common.pageDescription.account": {
    message: "查看{ledgerName}的详细账户信息。分析交易、余额和账户历史。",
    description: "Description for account page",
  },
  "common.pageDescription.ask": {
    message:
      "查询余额、核对交易，或上传收据与对账单（PDF、CSV、图片）来更新 {ledgerName}。",
    description: "Description for AI ask page",
  },
  "common.pageDescription.balanceSheet": {
    message: "查看{ledgerName}的资产负债表。在任何时间点分析资产、负债和权益。",
    description: "Description for balance sheet page",
  },
  "common.pageDescription.cashFlow": {
    message:
      "查看{ledgerName}的现金流量表。追踪经营、投资和筹资活动产生的现金变动。",
    description: "Description for cash flow page",
  },
  "common.pageDescription.commodities": {
    message: "查看 {ledgerName} 中记录的价格对，以及每一对的汇率历史。",
    description: "Description for commodities page",
  },
  "common.pageDescription.documents": {
    message: "浏览{ledgerName}中附加到交易的文档。查看收据、发票和支持文档。",
    description: "Description for documents page",
  },
  "common.pageDescription.errors": {
    message:
      "查看{ledgerName}中的解析和验证错误。修复问题以确保准确的财务报告。",
    description: "Description for errors page",
  },
  "common.pageDescription.events": {
    message:
      "查看 {ledgerName} 中记录的事件指令。每条记录都有日期、类型和描述，例如居住地或雇主的变更。",
    description: "Description for events page",
  },
  "common.pageDescription.holdings": {
    message:
      "分析你在{ledgerName}中的当前持仓和投资组合。查看资产配置、市场价值和未实现收益。",
    description: "Description for holdings page",
  },
  "common.pageDescription.import": {
    message:
      "从银行对账单或收据添加交易到 {ledgerName}。支持 CSV、PDF、OFX 和图像文件，最大 10 MB。",
    description: "Description for import page",
  },
  "common.pageDescription.incomeStatement": {
    message:
      "查看{ledgerName}的收入和支出。跟踪收入、成本和盈利能力随时间的变化。",
    description: "Description for income statement page",
  },
  "common.pageDescription.overview": {
    message:
      "{ledgerName}的财务仪表板。查看账户余额、净资产趋势和收入/支出摘要。",
    description: "Description for overview page",
  },
  "common.pageDescription.query": {
    message:
      "对{ledgerName}运行BQL（Beancount查询语言）查询。使用类似SQL的语法过滤和分析你的财务数据。",
    description: "Description for query page",
  },
  "common.pageDescription.settings": {
    message: "配置{ledgerName}的设置。管理账本的名称、描述、可见性和协作者。",
    description: "Description for settings page",
  },
  "common.pageDescription.statistics": {
    message:
      "查看{ledgerName}的账本统计信息。分析交易计数、账户使用情况和数据质量指标。",
    description: "Description for statistics page",
  },
  "common.pageDescription.trialBalance": {
    message: "查看{ledgerName}的试算平衡表。验证所有账户的借方和贷方是否相等。",
    description: "Description for trial balance page",
  },
  "common.postings": {
    message: "记账分录",
    description: "Auto-generated from code usage",
  },
  "common.relatedLinks.balanceSheet": {
    message: "资产负债表",
    description: "Link label for balance sheet page",
  },
  "common.relatedLinks.cashFlow": {
    message: "现金流量表",
    description: "Link label for cash flow page",
  },
  "common.relatedLinks.commodities": {
    message: "商品",
    description: "Link label for commodities page",
  },
  "common.relatedLinks.documents": {
    message: "文档",
    description: "Link label for documents page",
  },
  "common.relatedLinks.errors": {
    message: "错误",
    description: "Link label for errors page",
  },
  "common.relatedLinks.events": {
    message: "事件",
    description: "Link label for events page",
  },
  "common.relatedLinks.files": {
    message: "文件",
    description: "Link label for files page",
  },
  "common.relatedLinks.holdings": {
    message: "持仓",
    description: "Link label for holdings page",
  },
  "common.relatedLinks.import": {
    message: "导入",
    description: "Link label for import page",
  },
  "common.relatedLinks.incomeStatement": {
    message: "损益表",
    description: "Link label for income statement page",
  },
  "common.relatedLinks.journal": {
    message: "日记账",
    description: "Link label for journal page",
  },
  "common.relatedLinks.overview": {
    message: "概览",
    description: "Link label for overview page",
  },
  "common.relatedLinks.query": {
    message: "查询",
    description: "Link label for query page",
  },
  "common.relatedLinks.statistics": {
    message: "统计",
    description: "Link label for statistics page",
  },
  "common.relatedLinks.trialBalance": {
    message: "试算平衡表",
    description: "Link label for trial balance page",
  },
  "common.relatedLinks.versionHistory": {
    message: "版本历史",
    description: "Link label for version history page",
  },
  "common.results": {
    message: "结果",
    description: "Auto-generated from code usage",
  },
  "common.success": {
    message: "成功",
    description: "Auto-generated from code usage",
  },
  "common.assets": {
    message: "资产",
    description: "Assets category in accounting",
  },
  "component.conversionSelect.atCost": {
    message: "按成本",
    description: "Conversion option for cost-based display",
  },
  "component.conversionSelect.atMarketValue": {
    message: "按市值",
    description: "Conversion option for market value display",
  },
  "common.reports": {
    message: "报表",
    description: "Navigation group label for financial reports",
  },
  "common.advanced": {
    message: "高级",
    description: "Navigation group label for advanced ledger tools",
  },
  "common.helpAndSupport": {
    message: "帮助与支持",
    description: "Accessible label for the help and support menu",
  },
  "common.helpCenter": {
    message: "帮助中心",
    description: "Menu item linking to product documentation",
  },
  "common.helpCenterDescription": {
    message: "浏览指南和文档",
    description: "Description for the help center menu item",
  },
  "common.communitySupport": {
    message: "社区支持",
    description: "Menu item linking to the community support channel",
  },
  "common.communitySupportDescription": {
    message: "在 Telegram 上向社区提问",
    description: "Description for the community support menu item",
  },
  "common.requestFeature": {
    message: "功能请求",
    description: "Menu item linking to the feature request page on GitHub",
  },
  "common.requestFeatureDescription": {
    message: "在 GitHub 上分享想法或报告问题",
    description: "Description for the request a feature menu item",
  },
  "common.balanceSheet": {
    message: "资产负债表",
    description: "Navigation label for balance sheet financial report",
  },
  "component.searchControls.filters": {
    message: "筛选",
    description: "Button that opens reporting filters on narrow layouts",
  },
  "component.searchControls.done": {
    message: "完成",
    description:
      "Button at the foot of the phone filter sheet: filters apply as they are chosen, so this returns to the results",
  },
  "component.searchControls.filtersTitle": {
    message: "筛选",
    description: "Title of the narrow reporting filters sheet",
  },
  "component.searchControls.filtersDescription": {
    message: "更改此页面的时间、账户或收款人/标签范围。",
    description: "Description under the narrow filters sheet title",
  },
  "component.searchControls.clearAll": {
    message: "清除全部",
    description: "Button text to clear all filters",
  },
  "component.conversionSelect.convertedTo": {
    message: "转换为",
    description: "Prefix for currency conversion option",
  },
  "component.intervalSelect.daily": {
    message: "每日",
    description: "Daily interval option",
  },
  "common.equity": {
    message: "权益",
    description: "Equity category in accounting",
  },
  "component.errorState.title": {
    message: "加载数据时出错",
    description: "Error message when data fails to load",
  },
  "common.expenses": {
    message: "开支",
    description: "Expenses category in accounting",
  },
  "component.searchControls.failedToLoad": {
    message: "加载筛选选项失败",
    description: "Error message when filter options fail to load",
  },
  "component.searchControls.filterByTagPayee": {
    message: "按标签、收款人等筛选...",
    description: "Placeholder for filter input with tags and payees",
  },
  "component.markFilterLink.filterJournal": {
    message: "按 {mark} 筛选日记账",
    description:
      "Accessible name and tooltip of a #tag or ^link badge that opens the Journal filtered by it; {mark} is the tag or link, prefix included",
  },
  "component.markFilterLink.addToFilter": {
    message: "按 {mark} 筛选",
    description:
      "Accessible name and tooltip of a #tag or ^link on a Journal row that adds it to the filter of the list it is in; {mark} is the tag or link, prefix included",
  },
  "common.income": {
    message: "收入",
    description: "Income category in accounting",
  },
  "common.cashFlow": {
    message: "现金流量表",
    description: "Navigation label for cash flow financial report",
  },
  "common.incomeStatement": {
    message: "损益表",
    description: "Navigation label for income statement financial report",
  },
  "common.liabilities": {
    message: "负债",
    description: "Liabilities category in accounting",
  },
  "common.netProfit": {
    message: "净利润",
    description: "Label for net profit section",
  },
  "common.netWorth": {
    message: "净值",
    description: "Label for net worth section",
  },
  "component.accountCombobox.noAccountsFound": {
    message: "未找到账户",
    description: "Message when no accounts match search",
  },
  "component.suggestions.unavailable": {
    message: "无法加载建议。你仍然可以直接输入。",
    description:
      "Notice under a form field when its suggestions failed to load; the field still accepts typed text",
  },
  "component.sourceFileCombobox.placeholder": {
    message: "搜索文件...",
    description: "Placeholder for ledger file search",
  },
  "component.sourceFileCombobox.noFilesFound": {
    message: "未找到文件",
    description: "Message when no ledger files match search",
  },
  "component.emptyState.title": {
    message: "无可用数据",
    description: "Title when no data is available",
  },
  "component.emptyState.noDataForFilters": {
    message: "所选筛选条件无数据",
    description: "Auto-generated from code usage",
  },
  "component.combobox.noMatchesFound": {
    message: "未找到匹配项",
    description: "Message when search returns no results in combobox",
  },
  "component.ledgerActivity.committed": {
    message: "提交到 {ledger}",
    description:
      "Activity line for a commit to a ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "component.ledgerActivity.created": {
    message: "已创建账本 {ledger}",
    description:
      "Activity line for a newly created ledger, on the dashboard home's Activity feed and a profile's Recent Activity; {ledger} is the ledger's name",
  },
  "common.overview": {
    message: "概览",
    description: "Navigation label for overview/dashboard page",
  },
  "component.errorState.retry": {
    message: "请稍后重试",
    description: "Generic retry message",
  },
  "component.intervalSelect.quarterly": {
    message: "每季度",
    description: "Quarterly interval option",
  },
  "component.accountCombobox.placeholder": {
    message: "搜索账户...",
    description: "Placeholder for account search",
  },
  "component.accountCombobox.accountList": {
    message: "账户",
    description:
      "Accessible name of the list of accounts under the account search field",
  },
  "component.conversionSelect.placeholder": {
    message: "选择转换",
    description: "Placeholder for conversion select dropdown",
  },
  "component.intervalSelect.placeholder": {
    message: "选择时间段",
    description: "Placeholder for interval select dropdown",
  },
  "component.searchControls.time": {
    message: "时间",
    description: "Placeholder for time filter",
  },
  "common.trialBalance": {
    message: "试算平衡表",
    description: "Navigation label for trial balance report",
  },
  "component.combobox.placeholder": {
    message: "输入以搜索...",
    description: "Placeholder for search input in filter combobox",
  },
  "component.conversionSelect.units": {
    message: "单位",
    description: "Conversion option for unit display",
  },
  "component.intervalSelect.yearly": {
    message: "每年",
    description: "Yearly interval option",
  },
  "component.intervalSelect.fiscalYear": {
    message: "按财年",
    description:
      "Fiscal year interval option, shown when the ledger's fiscal year is not the calendar year",
  },
  "component.intervalSelect.fiscalQuarter": {
    message: "按财季",
    description:
      "Fiscal quarter interval option, shown when the ledger's fiscal year starts on the first of a month",
  },
  "component.searchControls.account": {
    message: "账户",
    description: "Placeholder for account filter",
  },
  "common.error": {
    message: "错误",
    description: "Generic error label",
  },
  "common.draftSessionSignedOut": {
    message:
      "你已退出登录。请在新标签页中重新登录，然后返回此处保存已输入的内容。",
    description:
      "Notice next to an unsaved draft kept open when the user is signed out",
  },
  "common.signInRequired": {
    message: "需要登录",
    description:
      "Badge of a ledger's error page when the user must sign in to see it",
  },
  "common.errors.unauthenticated": {
    message: "请登录后继续。",
    description: "Error shown when the user must sign in (UNAUTHENTICATED)",
  },
  "common.errors.forbidden": {
    message: "你没有权限执行此操作。",
    description: "Error shown when the user lacks permission (FORBIDDEN)",
  },
  "common.errors.notFound": {
    message: "未找到请求的资源。",
    description: "Error shown when a resource does not exist (NOT_FOUND)",
  },
  "common.errors.badUserInput": {
    message: "部分输入信息无效，请检查后重试。",
    description: "Error shown for invalid client input (BAD_USER_INPUT)",
  },
  "common.errors.fileContentTooLarge": {
    message: "文件大小不得超过 1,048,576 字节。请将其拆分为较小的文件后重试。",
    description:
      "Shown after a whole-file write is refused for its size. MiB is mebibyte.",
  },
  "common.discardDraftTitle": {
    message: "放弃已输入的内容？",
    description:
      "Title of the confirmation before a dialog with unsaved input closes",
  },
  "common.discardDraftDescription": {
    message: "你输入的内容尚未保存。",
    description:
      "Body of the confirmation before a dialog with unsaved input closes",
  },
  "common.keepEditing": {
    message: "继续编辑",
    description: "Button that keeps the dialog and its unsaved input open",
  },
  "common.discardDraft": {
    message: "放弃",
    description: "Button that closes the dialog and discards its unsaved input",
  },
  "common.leaveReadingTitle": {
    message: "AI 正在处理，要离开吗？",
    description:
      "Title of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingDescription": {
    message: "现在离开，结果会丢失，再次尝试会重新消耗 AI 词元。",
    description:
      "Body of the question before leaving a page while AI reads an uploaded receipt or statement, or suggests accounts (AI Fill)",
  },
  "common.leaveReadingStay": {
    message: "留下",
    description: "Button that stays on the page until AI is done",
  },
  "common.leaveReadingLeave": {
    message: "离开页面",
    description: "Button that leaves the page and gives up AI's result",
  },
  "common.amountRecordedAs": {
    message: "将记录为 {value}",
    description:
      "Shown under an amount field when the booked ledger decimal differs from what was typed, such as 4,50 recorded as 4.50; {value} is that decimal",
  },
  "common.amountAmbiguous": {
    message: "“{text}”指的是哪个金额？",
    description:
      "Question under an amount field when a lone separator before three digits could be a thousands group or a decimal, as in 4.500 in German; buttons with both readings follow it. {text} is what was typed",
  },
  "common.currencyFormat": {
    message: "请用大写字母填写货币，例如 USD。",
    description:
      "Form validation for a currency that is not in Beancount's commodity syntax, such as a lowercase usd",
  },
  "common.amountTooLong": {
    message: "金额最多只能有 28 位数字。",
    description: "Form validation for an amount past the ledger's 28 digits",
  },
  "common.errors.invalidCurrency": {
    message: "“{value}”不是有效的货币。请用大写字母填写货币，例如 USD。",
    description:
      "The ledger refused a write because a currency is not valid; {value} is the currency as typed",
  },
  "common.errors.invalidAmount": {
    message: "“{value}”不是可读取的金额。请输入不超过 28 位数字的数值。",
    description:
      "The ledger refused a write because an amount is not a number it can read; {value} is the amount as sent",
  },
  "common.errors.amountTooLong": {
    message: "“{value}”超过 28 位数字。金额最多只能有 28 位数字。",
    description:
      "The ledger refused a write because an amount has more than 28 digits; {value} is the amount as sent",
  },
  "common.errors.invalidAccount": {
    message: "“{value}”不是有效的账户名称。",
    description:
      "The ledger refused a write because an account name is not valid; {value} is the name as typed",
  },
  "common.errors.invalidTag": {
    message: "“{value}”不是有效的标签。",
    description:
      "The ledger refused a write because a tag is not valid; {value} is the tag as typed",
  },
  "common.errors.invalidLink": {
    message: "“{value}”不是有效的链接。",
    description:
      "The ledger refused a write because a link is not valid; {value} is the link as typed",
  },
  "common.errors.invalidFlag": {
    message: "“{value}”不是有效的标记。",
    description:
      "The ledger refused a write because a flag is not valid; {value} is the flag as typed",
  },
  "common.errors.invalidTimeFilter": {
    message:
      "时间筛选不是此账本可识别的日期或期间。请尝试 2026、2026-08、2026-Q3、month，或 2026-01 - 2026-06 这样的范围。",
    description:
      "Error when the header Time filter cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.reversedTimeFilter": {
    message:
      "时间范围的结束日期早于开始日期。请先输入较早的日期，例如 2026-01 - 2026-06。",
    description:
      "Error when the header Time range ends before it begins. The example is literal filter syntax",
  },
  "common.errors.invalidFilterExpression": {
    message:
      '无法读取筛选表达式。请检查引号和语法，例如 payee:"Coffee" 或 #trip。',
    description:
      "Error when the header payee/tag filter expression cannot be parsed; examples are literal filter syntax",
  },
  "common.errors.filterPatternTooLong": {
    message: "“筛选”字段中的模式过长。请使用不超过 256 个字符。",
    description:
      "Error when a regular expression in the header Filter field exceeds 256 characters",
  },
  "common.errors.filterPatternTooComplex": {
    message:
      "“筛选”字段中的模式过于复杂。重复部分可能以多种方式匹配同一段文本。请删除不必要的重复，例如“.*”。",
    description:
      "Error when a regular expression in the header Filter field contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.filterTooDeep": {
    message:
      "“筛选”字段中的表达式嵌套超过 100 层。请删除多余的括号或重复的减号。",
    description:
      "Error when the expression in the header Filter field exceeds 100 nested levels",
  },
  "common.errors.tooManyIntervals": {
    message:
      "此报表会被拆分成超过单个报表可显示的区间数（最多十年的逐日区间）。请选择更长的区间，或缩小时间筛选范围。",
    description:
      "Error when the ledger refuses a report because its interval splits the period into more intervals than one report holds (3,660, ten years of days); the reader can pick a longer interval or narrow the header Time filter",
  },
  "common.errors.unsupportedConversion": {
    message: "此报表无法转换为所选货币。请选择其他转换方式。",
    description:
      "Error when the server refuses a report's conversion (the Converted to <currency> choice in the report's conversion selector); the selector is shown below the message so the reader can pick another conversion, such as At Cost",
  },
  "common.errors.invalidAccountFilter": {
    message:
      "账户筛选既不是账户名称，也不是此账本可读取的模式。请尝试 Expenses:Food，或 Assets:Bank:(Checking|Savings)、.*Food.* 这样的模式。",
    description:
      "Error when the header Account filter is neither an account name nor a pattern the ledger can compile; examples are literal account syntax",
  },
  "common.errors.accountFilterTooLong": {
    message: "账户筛选条件过长。请使用不超过 256 个字符。",
    description: "Error when the header Account filter exceeds 256 characters",
  },
  "common.errors.accountFilterTooComplex": {
    message:
      "账户筛选中的模式过于复杂。重复部分可能以多种方式匹配同一段文本。请删除不必要的重复，例如“.*”。",
    description:
      "Error when the header Account filter contains ambiguous repeats. Keep .* as written.",
  },
  "common.errors.validationFailed": {
    message: "校验失败，请检查输入内容后重试。",
    description: "Error shown when input validation fails (VALIDATION_FAILED)",
  },
  "common.errors.billedByAppStore": {
    message:
      "此计划通过 App Store 计费。请在 iPhone 或 iPad 上管理：设置 → 你的姓名 → 订阅。",
    description:
      "A Stripe action refused because the App Store bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.billedByGooglePlay": {
    message: "此计划通过 Google Play 计费。请在 Google Play 的订阅页面管理。",
    description:
      "A Stripe action refused because Google Play bills this plan (BILLED_BY_STORE)",
  },
  "common.errors.ownerLimitReached": {
    message: "此账本已达到所有者计划的上限。所有者可以提高上限。",
    description:
      "A limit set by the ledger owner's plan (RESOURCE_LIMIT_REACHED, LEDGER_OWNER)",
  },
  "common.errors.limitReached": {
    message: "你已达到一项无法通过升级解除的上限。",
    description: "A limit no plan sets (RESOURCE_LIMIT_REACHED with no owner)",
  },
  "common.errors.ledgerSizeLimitReached": {
    message:
      "此更改会使账本超出大小上限。删除文件或分录可以释放空间，只有账本所有者的计划可以提高上限。",
    description:
      "A write refused because the ledger would grow past the size limit its owner's plan sets (RESOURCE_LIMIT_REACHED, resource ledgerSizeKb), where the sizes are not known",
  },
  "common.errors.ledgerSizeOwnerUpgrade": {
    message:
      "此更改会使账本达到 {size}，超出其 {limit} 的大小上限。请删除文件或分录以释放空间，或升级套餐以提高上限。",
    description:
      "The ledger's owner, where billing is shown: a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units, such as '100.4 MB' and '100 MB'",
  },
  "common.errors.ledgerSizeOwner": {
    message:
      "此更改会使账本达到 {size}，超出其 {limit} 的大小上限。请删除文件或分录以释放空间。",
    description:
      "The ledger's owner, where billing is hidden (inside the mobile app): a write refused because the ledger would grow past its plan's size limit. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.ledgerSizeOwnerPlan": {
    message:
      "此更改会使账本达到 {size}，超出其 {limit} 的大小上限。删除文件或分录可以释放空间；只有账本所有者可以提高上限。",
    description:
      "A collaborator (or a reader not known to be the owner): a write refused because the ledger would grow past the size limit its owner's plan sets; no purchase is offered. {size} is the size the change would leave and {limit} the limit, both written with units",
  },
  "common.errors.entryMaybeSaved": {
    message:
      "这条分录仍在保存中，可能已经记入账本。再次保存前，请先查看日记账。",
    description:
      "Shown when an entry save was still in progress after every retry (w3-routine/m61)",
  },
  "common.errors.ledgerCreateUnconfirmed": {
    message: "服务器未确认新账本。请再次选择“创建账本”，不会重复创建。",
    description:
      "Shown when no answer came back to a new ledger, which may exist: creating it again opens it. Names the button of page.dashboard.createLedger",
  },
  "common.errors.conflict": {
    message: "此更改与当前状态冲突，请刷新页面后重试。",
    description:
      "Error shown when a change conflicts with current state (CONFLICT)",
  },
  "common.errors.rateLimited": {
    message: "请求过于频繁，请稍候再试。",
    description: "Error shown when the user is rate limited (RATE_LIMITED)",
  },
  "common.errors.internal": {
    message: "我们这边出了点问题，请稍后重试。",
    description:
      "Error shown for unexpected server errors (INTERNAL_SERVER_ERROR)",
  },
  "common.errors.serviceUnavailable": {
    message: "服务暂时不可用，请稍后重试。",
    description:
      "Error shown when a backing service is down (SERVICE_UNAVAILABLE)",
  },
  "common.errors.aiTokensUsed": {
    message: "本次尝试已消耗本月的部分 AI 词元。",
    description:
      "Follows the message of a failed AI request, such as a parse or a category suggestion, that the AI had answered, so it counts in the month's AI tokens",
  },
  "common.errors.resourceLimitReached": {
    message: "你已达到当前套餐的上限，升级后可继续使用。",
    description:
      "Error shown when a plan resource limit is hit (RESOURCE_LIMIT_REACHED)",
  },
  "common.errors.operationNotAllowed": {
    message: "不允许执行此操作。",
    description:
      "Error shown when business rules forbid the action (OPERATION_NOT_ALLOWED)",
  },
  "common.errors.premiumRequired": {
    message: "此功能需要高级版订阅。",
    description:
      "Error shown when a feature needs a premium plan (PREMIUM_REQUIRED)",
  },
  "common.errors.unbalanced": {
    message: "分录不平衡。请调整金额后重试。",
    description:
      "Error shown when the ledger refuses a transaction whose postings do not balance (UNBALANCED)",
  },
  "common.errors.notConfigured": {
    message: "此服务器尚未设置该功能。",
    description:
      "Lead-in shown before the server's own message and operator hint when the deployment has not configured a feature, such as the AI model or file storage (CONFIGURATION_ERROR)",
  },
  "common.writeLeftErrors": {
    message: "已保存，但账本现在报告了一个错误：{error}",
    description:
      "Warning after a write that succeeded but left the ledger with a new validation error; {error} is the first new error",
  },
  "common.viewErrors": {
    message: "查看错误",
    description: "Action that opens the ledger's Errors page",
  },
  "common.errors.wouldBreakLedger": {
    message: "这会给你的账本带来一个错误：{detail}",
    description:
      "Error shown when the ledger refuses entries that would add bean-check errors; {detail} is the ledger’s own error text, e.g. Duplicate open directive for Assets:Cash (main.bean:74)",
  },
  "common.errors.network": {
    message: "连接出现问题，请检查网络连接后重试。",
    description:
      "Error shown when the network request itself fails (offline, DNS)",
  },
  "common.errors.generic": {
    message: "出了点问题，请重试。",
    description: "Generic fallback error message for unrecognized errors",
  },
  "common.errorBoundary.title": {
    message: "出了点问题",
    description: "Title of the error boundary fallback panel",
  },
  "common.errorBoundary.description": {
    message: "此区域无法显示，页面的其他部分应可正常使用。",
    description: "Body of the error boundary fallback panel",
  },
  "common.errorBoundary.updateTitle": {
    message: "有新版本可用",
    description:
      "Title of the error boundary fallback when the page predates a deploy",
  },
  "common.errorBoundary.updateDescription": {
    message: "此页面在你打开期间已更新。请重新加载以继续。",
    description:
      "Body of the error boundary fallback when the page predates a deploy",
  },
  "common.reloadPage": {
    message: "重新加载页面",
    description: "Button that reloads the whole page",
  },
  "common.copyCode": {
    message: "复制代码",
    description: "Aria label for the copy button on code blocks",
  },
  "common.copiedToClipboard": {
    message: "已复制到剪贴板",
    description: "Toast after content was copied to the clipboard",
  },
  "common.copyFailed": {
    message: "复制失败",
    description: "Toast when copying to the clipboard failed",
  },
  "common.outOfDateRefresh": {
    message: "已过时 — 单击刷新",
    description: "Tooltip for refreshing a stale ledger",
  },
  "common.ledgerRefreshing": {
    message: "正在刷新账本…",
    description:
      "Notification after the reader starts refreshing a stale ledger",
  },
  "common.printoutOutOfDate": {
    message: "此打印件可能已过时：账本刷新失败。",
    description:
      "Line at the top of a printed ledger page or statement whose last refresh failed",
  },
  "common.view": {
    message: "查看",
    description: "Accessible label for a view selector",
  },
  "common.today": {
    message: "今天",
    description: "Button that selects today's date",
  },
  "common.author": {
    message: "作者",
    description: "Label for an author",
  },
  "common.from": {
    message: "来自",
    description: "Label for a source branch or account",
  },
  "common.to": {
    message: "至",
    description: "Label for a destination branch or account",
  },
  "common.option": {
    message: "选项",
    description: "Table heading for an option name",
  },
  "common.value": {
    message: "价值",
    description: "Table heading for an option value",
  },
  "common.otherBalancesLabel": {
    message: "{account} 的所有金额",
    description:
      "Accessible name for the control that reveals every non-primary commodity amount in a statement row. {account} is the account or summary row name.",
  },
  "common.showLess": {
    message: "收起",
    description:
      "Label that collapses a revealed list back to its compact form",
  },
  "common.moreCount": {
    message: "+{count} 更多",
    description: "Count of additional hidden items",
  },
  "common.hideCharts": {
    message: "隐藏图表",
    description: "Accessible label for hiding report charts",
  },
  "common.showCharts": {
    message: "显示图表",
    description: "Accessible label for showing report charts",
  },
  "component.combobox.useCustomValue": {
    message: "按 Enter 键以使用“{value}”",
    description: "Hint for accepting a custom combobox value",
  },
  "common.whatsNew": {
    message: "新功能",
    description:
      "Section heading and header control label for product releases",
  },
  "common.whatsNewUnread_other": {
    message: "自上次访问以来有 {count} 条更新",
    description:
      "Count of releases published since the user's last visit (plural, contains {count})",
  },
  "common.whatsNewMarkRead": {
    message: "全部标为已读",
    description: "Button that clears every unread release flag",
  },
  "common.whatsNewChangelog": {
    message: "更新日志",
    description: "Link from the What's new block to the full changelog page",
  },
  "common.whatsNewUnreadFlag": {
    message: "未读",
    description:
      "Screen-reader label for the ! flag on a release the user has not seen",
  },
  "common.whatsNewReadFlag": {
    message: "已读",
    description:
      "Screen-reader label for the * flag on a release the user has seen",
  },
  "common.whatsNewExpand": {
    message: "显示最近发布",
    description:
      "Aria label of the chevron that expands the collapsed What's new line",
  },
  "common.whatsNewCollapse": {
    message: "隐藏最近发布",
    description:
      "Aria label of the chevron that collapses the expanded What's new block",
  },
  "common.whatsNewUnread": {
    message: "自上次访问以来有 {count} 条更新",
    description:
      "Base key for plural selection; i18next picks the _one or _other variant",
  },
  "common.whatsNewUpToDate": {
    message: "你已看过全部更新",
    description:
      "Description under the What's new heading when every release has been read",
  },
  "common.failedRenewal": {
    message:
      "我们无法从 {card} 扣取 {plan} 的费用。请在 {date} 前更新，以保留 {plan}。",
    description:
      "Banner while a renewal payment is past due: the card, the plan and the next retry date",
  },
  "common.failedRenewalUpdate": {
    message: "更新付款方式",
    description: "Button that opens the billing portal to fix a failed renewal",
  },
  "common.failedRenewalYourCard": {
    message: "你的卡",
    description: "Stands in for the card name when it is unknown",
  },
  "common.failedRenewalDismiss": {
    message: "暂时关闭",
    description:
      "Accessible name of the button that hides the failed-renewal banner for this session",
  },
  "common.collapseSidebar": {
    message: "收起侧边栏",
    description:
      "Control at the bottom of the ledger sidebar that collapses it to its icon rail",
  },
  "common.expandSidebar": {
    message: "展开侧边栏",
    description:
      "Control at the bottom of the ledger sidebar's icon rail that expands it to show its labels",
  },
  "common.openAccount.currencies": {
    message: "货币",
    description:
      "Label of the optional Open Account field naming the only commodities a new account may hold",
  },
  "common.openAccount.currenciesHint": {
    message:
      "可选。该账户只能持有的货币，例如 USD 或 EUR，用逗号分隔。留空则允许任何货币。",
    description:
      "Help under the Open Account currencies field; left empty, the account is opened without a currency constraint",
  },
  "common.openAccount.booking": {
    message: "批次核销方法",
    description:
      "Label of the optional Open Account select choosing how sales reduce the account's lots (Beancount's booking method)",
  },
  "common.openAccount.bookingDefault": {
    message: "账本默认",
    description:
      "Booking method choice that writes no method, so the ledger's own default applies",
  },
  "common.openAccount.bookingHint": {
    message: "可选。卖出时选择减少哪些批次。",
    description: "Help under the Open Account booking method select",
  },
  // Sidebar labels for pages whose own catalog loads with the page (w1/m51).
  "plaid.sidebar.label": {
    message: "银行同步",
    description:
      "Main ledger sidebar nav label for the bank/Plaid page — a stable noun that covers both the not-yet-connected (connect a bank) and already-connected (review bank transactions) states, unlike an action phrase such as 'Connect Bank'",
  },
  "page.bql.query": {
    message: "查询",
    description: "Sidebar navigation label for the BQL query page",
  },
  "page.budget.budget": {
    message: "预算",
    description: "Page title and label for the budget feature",
  },
  // Shared ledger-page and billing copy; the rest of userSettings loads with
  // the settings pages (w1/m51).
  "userSettings.invite": {
    message: "邀请",
    description: "Invite action button",
  },
  "userSettings.dangerZone": {
    message: "危险区域",
    description: "Section title for dangerous account actions",
  },
  "userSettings.themeLight": {
    message: "浅色",
    description: "Light theme option",
  },
  "userSettings.themeSystem": {
    message: "跟随系统",
    description: "System theme option (follows OS preference)",
  },
  "userSettings.theme": {
    message: "主题",
    description: "Label for theme selection",
  },
  "userSettings.themeDark": {
    message: "深色",
    description: "Dark theme option",
  },
  "userSettings.currentLanguage": {
    message: "当前语言",
    description: "Label showing current language selection",
  },
  "userSettings.monthly": {
    message: "每月",
    description: "Monthly frequency option",
  },
  "userSettings.weekly": {
    message: "每周",
    description: "Weekly frequency option",
  },
  "userSettings.manageOnGooglePlay": {
    message: "在 Google Play 上管理",
    description: "Link to Google Play's subscriptions page",
  },
  "userSettings.billing": {
    message: "账单",
    description: "Section header for billing management",
  },
  "userSettings.freePlan": {
    message: "免费计划",
    description: "Display name for the free tier",
  },
  "userSettings.enterprisePlan": {
    message: "企业版",
    description: "Display name for the enterprise tier",
  },
  "userSettings.featureAutomationIntegrations": {
    message: "高级自动化与集成",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureMultiEntity": {
    message: "多实体合并",
    description: "Plan feature from the pricing table",
  },
  "userSettings.featureOidcSso": {
    message: "基于 OIDC 的单点登录（SSO）",
    description:
      "Plan feature from the pricing table; OIDC and SSO stay as written",
  },
  "userSettings.featureAutomaticBackups": {
    message: "自动备份",
    description: "Plan feature from the pricing table",
  },
  "userSettings.deferredStartAppStore": {
    message: "你的 App Store 计划将于 {date} 结束，此计划届时开始。",
    description: "A Stripe plan that starts when an App Store plan ends",
  },
  "userSettings.overlapGooglePlay": {
    message: "你的 Google Play 计划持续到 {date}，此计划今天开始扣款。",
    description:
      "A Stripe plan charged today beside a running Google Play plan",
  },
  "userSettings.deferredStartGooglePlay": {
    message: "你的 Google Play 计划将于 {date} 结束，此计划届时开始。",
    description: "A Stripe plan that starts when a Google Play plan ends",
  },
  "userSettings.billedByAppStore": {
    message: "通过 App Store 计费",
    description: "Billing source on the plan card: the App Store",
  },
  "userSettings.overlapAppStore": {
    message: "你的 App Store 计划持续到 {date}，此计划今天开始扣款。",
    description: "A Stripe plan charged today beside a running App Store plan",
  },
  "userSettings.billedByGooglePlay": {
    message: "通过 Google Play 计费",
    description: "Billing source on the plan card: Google Play",
  },
  // Sidebar, Overview and plan copy; the rest of aiAgent loads with Ask AI
  // (w31-routine/760).
  "aiAgent.title": {
    message: "询问 Beancount.io",
    description: "Title for AI chat feature",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "问我关于此账本的任何问题...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "询问",
    description: "Button text to submit quick question",
  },
  "aiAgent.upgradeTitle": {
    message: "AI 词元即将用完",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message: "你本月已使用 {used} / {max} 词元。升级套餐可获得更多词元。",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "升级",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "高级版",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "成长版",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "组织版",
    description: "Organization tier name",
  },
  "aiAgent.perMonth": {
    message: "/月",
    description: "Per month pricing suffix",
  },
  "aiAgent.tokensPerMonth": {
    message: "每月 {count} 个词元",
    description: "Number of AI tokens included in a tier",
  },
  "aiAgent.popular": {
    message: "热门",
    description: "Badge label for the most popular tier",
  },
  // Named outside their own pages, which load the rest of their keys
  // (w31-routine/761).
  "journal.addNewJournalEntry": {
    message: "添加新日记账条目",
    description: "Aria label for add new journal entry button",
  },
  "journal.balance": {
    message: "余额",
    description: "Balance entry type",
  },
  "journal.close": {
    message: "关闭",
    description: "Close account entry type filter",
  },
  "journal.custom": {
    message: "自定义",
    description: "Custom entry type filter",
  },
  "journal.commodity": {
    message: "商品",
    description: "Name of the Commodity directive type",
  },
  "journal.event": {
    message: "事件",
    description: "Name of the Event directive type",
  },
  "journal.query": {
    message: "查询",
    description: "Name of the Query directive type",
  },
  "journal.date": {
    message: "日期",
    description: "Label for date field",
  },
  "journal.document": {
    message: "文档",
    description: "Document entry type filter",
  },
  "journal.entryNotFound": {
    message: "在 {ledgerName} 中找不到条目",
    description: "Heading for a missing entry in the named ledger",
  },
  "journal.entryLinkChanged": {
    message: "该条目可能已被编辑或删除。编辑条目会更改其链接。",
    description: "Explains why a previously copied entry link may stop working",
  },
  "journal.journal": {
    message: "日记账",
    description: "Navigation label for journal/transaction history page",
  },
  "journal.newEntry": {
    message: "新建条目",
    description: "Dialog title for creating new journal entry",
  },
  "journal.noCurrenciesFound": {
    message: "未找到货币",
    description: "Message when no currencies match search",
  },
  "journal.noJournalEntriesFound": {
    message: "未找到符合当前筛选条件的日记账条目。",
    description: "Message when journal has no entries matching filters",
  },
  "journal.noNarrationsFound": {
    message: "未找到备注",
    description: "Message when no narrations match search",
  },
  "journal.noPayeesFound": {
    message: "未找到收款人",
    description: "Message when no payees match search",
  },
  "journal.note": {
    message: "备注",
    description: "Note entry type",
  },
  "journal.open": {
    message: "开立",
    description: "Open account entry type filter",
  },
  "journal.pad": {
    message: "补平",
    description: "Pad entry type filter",
  },
  "journal.price": {
    message: "价格",
    description: "Price entry type filter",
  },
  "journal.selectAccount": {
    message: "选择账户...",
    description: "Placeholder for account selection combobox",
  },
  "journal.selectCurrency": {
    message: "选择货币...",
    description: "Placeholder for currency selection combobox",
  },
  "journal.selectNarration": {
    message: "选择描述...",
    description: "Placeholder for narration selection combobox",
  },
  "journal.selectPayee": {
    message: "选择收款人...",
    description: "Placeholder for payee selection combobox",
  },
  "journal.transaction": {
    message: "交易",
    description: "Singular form of transaction",
  },
  "journal.accountNotOpen": {
    message: "{account} 在此账本中未开立。",
    description:
      "Shown under a New Entry account field naming an account the ledger never opened; {account} is the name",
  },
  "journal.alsoOpenAccount": {
    message: "同时在 {date} 开立 {account}",
    description:
      "Checkbox label that adds an open directive for {account} dated {date} to the same New Entry write",
  },
  "journal.accountClosedBefore": {
    message: "{account} 已于 {date} 关闭，早于此分录。",
    description:
      "Shown under a New Entry account field naming an account closed before the entry; {date} is its close date",
  },
  "journal.accountOpensAfter": {
    message: "{account} 于 {date} 开立，晚于此分录。",
    description:
      "Shown under a New Entry account field naming an account opened after the entry; {date} is its open date",
  },
  "journal.currencyNotAllowed": {
    message: "{account} 仅为 {currencies} 开立，账本将拒绝 {currency}。",
    description:
      "Shown under a New Entry posting whose currency its account's open directive does not allow; {currencies} is the allowed list, e.g. VACHR or USD and EUR; {currency} is the posting's",
  },
  "page.accounts.account": {
    message: "账户",
    description: "Table column header for account name",
  },
  "page.accounts.accountNeedsChild": {
    message: "在 {root} 后添加名称，例如 {example}。",
    description:
      "Validation error for a bare account root. {root} is the configured root and {example} is a valid full account name.",
  },
  "page.accounts.accountMustStartWith": {
    message: "账户必须以以下之一开头：{prefixes}",
    description: "Validation error when account prefix is invalid",
  },
  "page.accounts.accountAlreadyOpen": {
    message: "{account} 已开立（自 {date} 起）。",
    description:
      "Validation error when the account to open is already open; {account} is the name, {date} its open date",
  },
  "page.accounts.accountAlreadyClosed": {
    message: "{account} 已于 {date} 关闭，Beancount 不允许重新开立。",
    description:
      "Validation error when the account to open was opened and later closed; {account} is the name, {date} its close date",
  },
  "page.accounts.accountClosesLater": {
    message: "{account} 已在此账本中开设，将于 {date} 关闭。",
    description:
      "Validation error for a duplicate account scheduled to close. {account} is the account name and {date} is its future close date.",
  },
  "page.accounts.accountNameRequired": {
    message: "账户名称为必填项",
    description: "Validation error when account name field is empty",
  },
  "page.accounts.accountNameInvalid": {
    message: "请使用冒号分隔的账户组件，不要包含空格或空段",
    description:
      "Validation error when the account name is not a complete Beancount account token",
  },
  "page.accounts.accountNameWhitespace": {
    message: "账户名称不能包含空格。",
    description: "Validation error when the account name contains whitespace",
  },
  "page.accounts.accountNameEmptyComponent": {
    message: "请删除空的部分：不能有“::”，开头或结尾也不能有“:”。",
    description:
      "Validation error when the account name has an empty colon-separated part",
  },
  "page.accounts.accountNameComponentStart": {
    message:
      "每一部分都必须以大写字母或数字 0–9 开头，“{component}”不符合（例如 Assets:Bank）。",
    description:
      "Validation error when a part does not start with an uppercase letter or digit; {component} is that part",
  },
  "page.accounts.accountNameFirstComponentStart": {
    message:
      "紧跟在 {root} 后面的那一部分必须以大写字母或数字 0–9 开头，“{component}”不符合。再下一级的部分可以用“食”这样的字开头，例如 Expenses:Food:食物。",
    description:
      "Validation error when the part right after the root starts with a caseless or titlecase letter, which stock Beancount refuses there; {root} is the root and {component} that part",
  },
  "page.accounts.accountNameRoot": {
    message:
      "“{component}”不能作为账户名称的开头：请使用大写字母，后面接字母、数字或连字符，例如 Assets。",
    description:
      "Validation error when the account's root is not a capital letter followed by letters, digits or hyphens; {component} is the root",
  },
  "page.accounts.accountNameInvalidCharacter": {
    message: "“{component}”只能包含字母、数字和连字符。",
    description:
      "Validation error when a part contains a character other than letters, digits and hyphens; {component} is that part",
  },
  "page.accounts.accounts": {
    message: "账户",
    description: "Page title for the accounts list page",
  },
  "page.accounts.allTypes": {
    message: "所有类型",
    description: "Filter option to show all event types",
  },
  "page.accounts.closed": {
    message: "已关闭",
    description: "Badge text showing an account is closed",
  },
  "page.accounts.closes": {
    message: "将关闭",
    description: "Badge before an account's future close date",
  },
  "page.accounts.noAccountsFound": {
    message: "未找到账户",
    description: "Empty state title when no accounts exist or match filters",
  },
  "page.accounts.searchAccounts": {
    message: "搜索账户...",
    description: "Placeholder text for accounts search input",
  },
  "page.accounts.type": {
    message: "类型",
    description: "Table column header for type",
  },
  "page.commodities.commodities": {
    message: "商品",
    description: "Commodities/currencies view in ledger",
  },
  "page.documents.documents": {
    message: "文档",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "文件名",
    description: "Table column header for filename",
  },
  "page.errors.errors": {
    message: "错误",
    description: "Errors in ledger file parsing",
  },
  "page.errors.line": {
    message: "行",
    description: "Table column header for line number",
  },
  "page.events.events": {
    message: "事件",
    description: "Events in the ledger",
  },
  "page.holdings.holdings": {
    message: "持仓",
    description: "Holdings/investments view in ledger",
  },
  "page.statistics.statistics": {
    message: "统计",
    description: "Statistics about the ledger",
  },
  "page.settings.makePublicTitle": {
    message: "要公开此账本吗？",
    description:
      "Title of the confirmation before a private ledger becomes public",
  },
  "page.settings.makePublicDescription": {
    message:
      "任何拥有链接的人以及搜索引擎都将能够查看此账本的交易、余额、文件和完整的提交历史，包括每个文件的所有早期版本，以及每次提交的作者姓名和邮箱。",
    description: "What becomes visible when a private ledger is made public",
  },
  "page.settings.makePublic": {
    message: "公开",
    description: "Button that confirms making a private ledger public",
  },

  "common.earlierSaveTitle": {
    message: "这条分录可能已在之前保存时记入账本",
    description:
      "Title of the question in New Entry when the entry was not saved, because an earlier save of it, perhaps with other content, got no answer and may be in the ledger",
  },
  "common.earlierSaveDescription": {
    message:
      "这次没有保存任何内容。如果日记账中有这条分录，请在那里更正。如果没有，请过一分钟再保存，或将其保存为另一条分录。",
    description:
      "Follows common.earlierSaveTitle. The link common.earlierSaveJournal and the button common.saveAsAnother follow; the form's own button saves again",
  },
  "common.earlierSaveJournal": {
    message: "查看日记账",
    description:
      "Link in the question of common.earlierSaveTitle that opens the Journal on the day of that earlier save, in a new tab",
  },
  "common.saveAsAnother": {
    message: "保存为另一条分录",
    description:
      "Button that saves the entry as one of its own, next to the earlier one",
  },
};

export default zhCommon;
