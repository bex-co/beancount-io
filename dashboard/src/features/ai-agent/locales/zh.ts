export interface TranslationEntry {
  message: string;
  description: string;
}

const zhAiAgent: Record<string, TranslationEntry> = {
  "aiAgent.title": {
    message: "询问 Beancount.io",
    description: "Title for AI chat feature",
  },
  "aiAgent.placeholder": {
    message: "询问关于账本的问题，或上传收据与对账单…",
    description: "Input placeholder text",
  },
  "aiAgent.readOnlyTitle": {
    message: "只读助手",
    description: "Title of the agent permission notice",
  },
  "aiAgent.readOnlyDescription": {
    message:
      "你可以提问和分析文件。更改账本需要写入权限，但我可以为你起草更改内容。",
    description: "Explanation shown when the agent cannot change the ledger",
  },
  "aiAgent.welcome": {
    message:
      "你好！我是你的 Beancount AI 助手，帮助你进行纯文本记账。\n\n" +
      "我可以：\n" +
      "• 解释 Beancount 语法并调试错误\n" +
      "• 指导你编写交易、账户和指令\n" +
      "• 回答会计和记账问题\n" +
      "• 帮助你进行查询、报表和最佳实践\n\n" +
      "你想知道什么？",
    description: "Welcome message shown when chat loads",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "问我关于此账本的任何问题...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "询问",
    description: "Button text to submit quick question",
  },
  "aiAgent.stop": {
    message: "停止",
    description: "Accessible name for stopping an in-progress AI response",
  },
  "aiAgent.stopped": {
    message: "已停止生成",
    description: "Toast shown after the user stops an in-progress AI response",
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
  "aiAgent.editApproval.title": {
    message: "编辑请求",
    description: "Title for the file edit approval card",
  },
  "aiAgent.editApproval.approve": {
    message: "批准",
    description: "Button to approve an AI file edit",
  },
  "aiAgent.editApproval.deny": {
    message: "拒绝",
    description: "Button to deny an AI file edit",
  },
  "aiAgent.editApproval.approved": {
    message: "已批准",
    description: "Badge shown after user approved the edit",
  },
  "aiAgent.editApproval.denied": {
    message: "已拒绝",
    description: "Badge shown after user denied the edit",
  },
  "aiAgent.editApproval.newFile": {
    message: "新文件",
    description: "Label in diff block when creating a new file",
  },
  "aiAgent.editApproval.replaceFile": {
    message: "替换文件",
    description: "Label in diff block when replacing an entire file",
  },
  "aiAgent.editApproval.deleteFile": {
    message: "删除文件",
    description: "Label in diff block when deleting a file",
  },
  "aiAgent.receiptApproval.title": {
    message: "记录收据交易",
    description: "Title of the receipt transaction approval card",
  },
  "aiAgent.receiptApproval.preparing": {
    message: "正在准备交易…",
    description: "Status while the receipt transaction is being prepared",
  },
  "aiAgent.receiptApproval.recorded": {
    message: "交易已记录",
    description: "Status after the receipt transaction was recorded",
  },
  "aiAgent.receiptApproval.failed": {
    message: "记录交易失败",
    description: "Error when recording the receipt transaction failed",
  },
  "aiAgent.receiptApproval.date": {
    message: "日期",
    description: "Label for the receipt transaction date",
  },
  "aiAgent.receiptApproval.payee": {
    message: "收款方",
    description: "Label for the receipt transaction payee",
  },
  "aiAgent.receiptApproval.amount": {
    message: "金额",
    description: "Label for the receipt transaction amount",
  },
  "aiAgent.receiptApproval.expense": {
    message: "支出",
    description: "Label for the receipt expense account",
  },
  "aiAgent.receiptApproval.payment": {
    message: "付款",
    description: "Label for the receipt payment account",
  },
  "aiAgent.receiptApproval.description": {
    message: "描述",
    description:
      "Label for the receipt transaction's description (its narration in the ledger)",
  },
  "aiAgent.receiptApproval.document": {
    message: "凭证账户",
    description: "Label for the account the receipt document is attached to",
  },
  "aiAgent.signInToAsk": {
    message: "请登录后再询问有关此账本的问题。",
    description: "Notice beside the Ask composer for signed-out visitors",
  },
  "aiAgent.signInToAttach": {
    message: "登录后，你的问题还会留在这里。返回后，请重新选择文件。",
    description: "Sign-in prompt when a visitor tries to attach a file",
  },
  "aiAgent.attachFile": {
    message: "附加文件",
    description: "Aria label for the attach file button in the chat input",
  },
  "aiAgent.removeAttachment": {
    message: "移除 {fileName}",
    description:
      "Aria label for removing a staged attachment; {fileName} is the attachment file name",
  },
  "aiAgent.attachmentUploadFailure": {
    message: "无法附加“{fileName}”。{reason}",
    description:
      "Visible and announced attachment failure with the file name and localized reason",
  },
  "aiAgent.attachmentUnreadable": {
    message:
      "无法读取此类型的文件。请附加 PDF、CSV、OFX、JPEG、PNG、GIF 或 WebP 文件。请先将电子表格保存为 CSV，或将其他格式的图像保存为 JPEG 或 PNG。",
    description:
      "Reason a file is refused, before upload or once sent, because the assistant cannot read its type, such as HEIC or Excel, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.attachmentTooLarge": {
    message:
      "附件最大为 {limit}。请导出较短的日期范围，或以较低的分辨率保存扫描件或照片。",
    description:
      "Reason a file is refused before upload because it is over the size limit, shown after '{fileName} could not be attached.'; {limit} is the formatted limit, such as 20 MB",
  },
  "aiAgent.attachmentGone": {
    message: "上传的文件已不可用。请重新附加该文件。",
    description:
      "Reason a sent file is refused because its upload was deleted or belongs to another account, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.attachmentsTooLarge": {
    message:
      "一条消息中的 CSV、OFX 和其他文本文件合计最大为 {limit}。请减少附加的文件，或导出较短的日期范围。",
    description:
      "Reason a sent file is refused because the text files of one message are over the size limit together, though each may be under it, shown after '{fileName} could not be attached.'; {limit} is the formatted limit, such as 20 MB",
  },
  "aiAgent.attachmentOverAllowance": {
    message:
      "该文件所需的 AI 词元超过了你本月的剩余量。请附加合计不超过 {limit} 的文本文件，或等到 {date} 词元重置。",
    description:
      "Reason a sent text file is refused because its message's text files need more AI tokens than are left this month, shown after '{fileName} could not be attached.'; {limit} is how much text still fits, such as 41 KB, and {date} is when the tokens renew, a date and time formatted in the app language",
  },
  "aiAgent.attachmentOverAllowanceNoneFits": {
    message:
      "该文件所需的 AI 词元超过了你本月的剩余量。请去掉文件后发送问题，或等到 {date} 词元重置。",
    description:
      "Same refusal as aiAgent.attachmentOverAllowance when so few AI tokens are left that no text file fits; {date} is when they renew, a date and time formatted in the app language",
  },
  "aiAgent.attachmentUndecodable": {
    message: "无法读取此文件的文本编码。请将文件保存为 UTF-8，然后重新附加。",
    description:
      "Reason a sent text file, such as a CSV saved as Shift_JIS, is refused because its encoding cannot be decoded, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.scrollToBottom": {
    message: "滚动到底部",
    description: "Aria label for the scroll to bottom button in the chat",
  },
  "aiAgent.attachment": {
    message: "附件",
    description: "Fallback filename for an attachment",
  },
  "aiAgent.toolList": {
    message: "列表",
    description: "Label for the list-files AI tool",
  },
  "aiAgent.toolRead": {
    message: "阅读",
    description: "Label for the read-file AI tool",
  },
  "aiAgent.toolReadReceipt": {
    message: "读取收据",
    description: "Label for the AI tool that reads the details of a receipt",
  },
  "aiAgent.toolStopped": {
    message: "已停止",
    description:
      "Activity status when an AI tool did not finish before the reply ended",
  },
  "aiAgent.checkingLedgerContext": {
    message: "检查账本上下文",
    description: "Status while AI tools inspect a ledger",
  },
  "aiAgent.checkedFiles": {
    message: "已检查 {count} 个文件",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.checkedFiles_other": {
    message: "已检查 {count} 个文件",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "aiAgent.ranQueries": {
    message: "已执行 {count} 个查询",
    description:
      "Summary of queries run by AI tools - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.ranQueries_other": {
    message: "已执行 {count} 个查询",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "aiAgent.usedTools": {
    message: "已使用 {count} 个工具",
    description:
      "Summary of tools used by the AI - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.usedTools_other": {
    message: "已使用 {count} 个工具",
    description:
      "Summary of tools used by the AI - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "aiAgent.unknownBlock": {
    message: "未知块",
    description: "Fallback label for an unsupported AI message block",
  },
  "aiAgent.editApproval.preparingChanges": {
    message: "准备更改...",
    description: "Status while AI file changes are prepared",
  },
  "aiAgent.editApproval.appliedOperations": {
    message: "已应用 {count} 项操作",
    description:
      "Success status for applied AI file operations - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.editApproval.appliedOperations_other": {
    message: "已应用 {count} 项操作",
    description:
      "Success status for applied AI file operations - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "aiAgent.editApproval.failed": {
    message: "编辑失败",
    description: "Fallback error for a failed AI file edit",
  },
  "aiAgent.starterPromptExpenses": {
    message: "分析上个月的主要支出",
    description: "Starter prompt chip asking about top recent expenses",
  },
  "aiAgent.starterPromptNetWorth": {
    message: "总结我的净资产变化趋势",
    description: "Starter prompt chip asking for a net worth summary",
  },
  "aiAgent.starterPromptAssets": {
    message: "查看我当前的资产配置",
    description: "Starter prompt chip asking for current asset allocation",
  },
  "aiAgent.starterPromptReview": {
    message: "查找未分类或异常分录",
    description:
      "Starter prompt chip asking to review uncategorized or unusual entries",
  },
  "aiAgent.attachFormatsHint": {
    message: "支持 PDF、CSV 或收据图片",
    description:
      "Short hint beside the attach button showing supported file types",
  },
  "aiAgent.enterToSend": {
    message: "按 Enter 发送",
    description: "Keyboard shortcut hint beside the send button",
  },
  "aiAgent.newChat": {
    message: "新对话",
    description: "Button label to reset and start a new AI agent conversation",
  },
  "aiAgent.generating": {
    message: "生成中…",
    description:
      "Short status label beside the stop button while a response is generating",
  },
  "aiAgent.replyCutOff": {
    message:
      "这条回复没有写完就停止了。你可以让它继续，或把问题问得更具体一些。",
    description:
      "Notice above the message box when the assistant's last reply ended early",
  },
  "aiAgent.tokensUsedUp": {
    message: "你已用完本月的 AI 词元，将于 {date} 重置。",
    description:
      "Shown when the month's AI tokens stopped the assistant's reply between two steps, or refused the next message - interpolation: {date} is when they renew, a date and time formatted in the app language",
  },
  "aiAgent.tokensUsedUpNoDate": {
    message: "你已用完本月的 AI 词元。",
    description:
      "Shown when the month's AI tokens stopped the assistant's reply or refused the next message, and when they renew is unknown",
  },
  "aiAgent.restorePrompt": {
    message: "恢复问题",
    description:
      "Button label in error banner to copy the failed message back into the composer",
  },
};

export default zhAiAgent;
