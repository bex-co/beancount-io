export interface TranslationEntry {
  message: string;
  description: string;
}

const enAiAgent: Record<string, TranslationEntry> = {
  "aiAgent.title": {
    message: "Ask Beancount.io",
    description: "Title for AI chat feature",
  },
  "aiAgent.placeholder": {
    message: "Ask about your ledger, or attach a receipt or statement…",
    description: "Input placeholder text",
  },
  "aiAgent.readOnlyTitle": {
    message: "Read-only agent",
    description: "Title of the agent permission notice",
  },
  "aiAgent.readOnlyDescription": {
    message:
      "You can ask questions and analyze files. Changes require writer access, but I can draft them for you.",
    description: "Explanation shown when the agent cannot change the ledger",
  },
  "aiAgent.welcome": {
    message:
      "Hi! I'm your Beancount AI assistant, here to help with your plain-text accounting.\n\n" +
      "I can:\n" +
      "• Explain Beancount syntax and debug errors\n" +
      "• Guide you through writing transactions, accounts, and directives\n" +
      "• Answer accounting and bookkeeping questions\n" +
      "• Help with queries, reports, and best practices\n\n" +
      "What would you like to know?",
    description: "Welcome message shown when chat loads",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "Ask me anything about this ledger...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "Ask",
    description: "Button text to submit quick question",
  },
  "aiAgent.stop": {
    message: "Stop",
    description: "Accessible name for stopping an in-progress AI response",
  },
  "aiAgent.stopped": {
    message: "Generation stopped",
    description: "Toast shown after the user stops an in-progress AI response",
  },
  "aiAgent.upgradeTitle": {
    message: "Running low on AI tokens",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message: "Tokens used this month ({used} of {max}). Upgrade for more.",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "Upgrade",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "Premium",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "Growth",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "Organization",
    description: "Organization tier name",
  },
  "aiAgent.perMonth": {
    message: "/mo",
    description: "Per month pricing suffix",
  },
  "aiAgent.tokensPerMonth": {
    message: "{count} tokens / month",
    description: "Number of AI tokens included in a tier",
  },
  "aiAgent.popular": {
    message: "Popular",
    description: "Badge label for the most popular tier",
  },
  "aiAgent.editApproval.title": {
    message: "Edit Request",
    description: "Title for the file edit approval card",
  },
  "aiAgent.editApproval.approve": {
    message: "Approve",
    description: "Button to approve an AI file edit",
  },
  "aiAgent.editApproval.deny": {
    message: "Deny",
    description: "Button to deny an AI file edit",
  },
  "aiAgent.editApproval.approved": {
    message: "Approved",
    description: "Badge shown after user approved the edit",
  },
  "aiAgent.editApproval.denied": {
    message: "Denied",
    description: "Badge shown after user denied the edit",
  },
  "aiAgent.editApproval.newFile": {
    message: "New file",
    description: "Label in diff block when creating a new file",
  },
  "aiAgent.editApproval.replaceFile": {
    message: "Replace file",
    description: "Label in diff block when replacing an entire file",
  },
  "aiAgent.editApproval.deleteFile": {
    message: "Delete file",
    description: "Label in diff block when deleting a file",
  },
  "aiAgent.receiptApproval.title": {
    message: "Record receipt transaction",
    description: "Title of the receipt transaction approval card",
  },
  "aiAgent.receiptApproval.preparing": {
    message: "Preparing transaction…",
    description: "Status while the receipt transaction is being prepared",
  },
  "aiAgent.receiptApproval.recorded": {
    message: "Transaction recorded",
    description: "Status after the receipt transaction was recorded",
  },
  "aiAgent.receiptApproval.failed": {
    message: "Failed to record transaction",
    description: "Error when recording the receipt transaction failed",
  },
  "aiAgent.receiptApproval.date": {
    message: "Date",
    description: "Label for the receipt transaction date",
  },
  "aiAgent.receiptApproval.payee": {
    message: "Payee",
    description: "Label for the receipt transaction payee",
  },
  "aiAgent.receiptApproval.amount": {
    message: "Amount",
    description: "Label for the receipt transaction amount",
  },
  "aiAgent.receiptApproval.expense": {
    message: "Expense",
    description: "Label for the receipt expense account",
  },
  "aiAgent.receiptApproval.payment": {
    message: "Payment",
    description: "Label for the receipt payment account",
  },
  "aiAgent.receiptApproval.description": {
    message: "Description",
    description:
      "Label for the receipt transaction's description (its narration in the ledger)",
  },
  "aiAgent.receiptApproval.document": {
    message: "Document account",
    description: "Label for the account the receipt document is attached to",
  },
  "aiAgent.signInToAsk": {
    message: "Sign in to ask questions about this ledger.",
    description: "Notice beside the Ask composer for signed-out visitors",
  },
  "aiAgent.signInToAttach": {
    message:
      "Your question will be here after you sign in. Choose the file again when you return.",
    description: "Sign-in prompt when a visitor tries to attach a file",
  },
  "aiAgent.attachFile": {
    message: "Attach file",
    description: "Aria label for the attach file button in the chat input",
  },
  "aiAgent.removeAttachment": {
    message: "Remove {fileName}",
    description:
      "Aria label for removing a staged attachment; {fileName} is the attachment file name",
  },
  "aiAgent.attachmentUploadFailure": {
    message: "{fileName} could not be attached. {reason}",
    description:
      "Visible and announced attachment failure with the file name and localized reason",
  },
  "aiAgent.attachmentUnreadable": {
    message:
      "This file type can't be read. Attach a PDF, CSV, OFX, JPEG, PNG, GIF, or WebP file. Save a spreadsheet as CSV, or any other image as JPEG or PNG, first.",
    description:
      "Reason a file is refused, before upload or once sent, because the assistant cannot read its type, such as HEIC or Excel, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.attachmentTooLarge": {
    message:
      "Attachments can be up to {limit}. Export a shorter date range, or save the scan or photo at a lower resolution.",
    description:
      "Reason a file is refused before upload because it is over the size limit, shown after '{fileName} could not be attached.'; {limit} is the formatted limit, such as 20 MB",
  },
  "aiAgent.attachmentGone": {
    message: "The upload is no longer available. Attach the file again.",
    description:
      "Reason a sent file is refused because its upload was deleted or belongs to another account, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.attachmentsTooLarge": {
    message:
      "CSV, OFX, and other text files in one message can be up to {limit} together. Attach fewer files, or export a shorter date range.",
    description:
      "Reason a sent file is refused because the text files of one message are over the size limit together, though each may be under it, shown after '{fileName} could not be attached.'; {limit} is the formatted limit, such as 20 MB",
  },
  "aiAgent.attachmentOverAllowance": {
    message:
      "The file needs more AI tokens than you have left this month. Attach at most {limit} of text files, or wait until your tokens renew on {date}.",
    description:
      "Reason a sent text file is refused because its message's text files need more AI tokens than are left this month, shown after '{fileName} could not be attached.'; {limit} is how much text still fits, such as 41 KB, and {date} is when the tokens renew, a date and time formatted in the app language",
  },
  "aiAgent.attachmentOverAllowanceNoneFits": {
    message:
      "The file needs more AI tokens than you have left this month. Send your question without it, or wait until your tokens renew on {date}.",
    description:
      "Same refusal as aiAgent.attachmentOverAllowance when so few AI tokens are left that no text file fits; {date} is when they renew, a date and time formatted in the app language",
  },
  "aiAgent.attachmentUndecodable": {
    message:
      "The file's text encoding can't be read. Save the file as UTF-8, then attach it again.",
    description:
      "Reason a sent text file, such as a CSV saved as Shift_JIS, is refused because its encoding cannot be decoded, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.scrollToBottom": {
    message: "Scroll to bottom",
    description: "Aria label for the scroll to bottom button in the chat",
  },
  "aiAgent.attachment": {
    message: "attachment",
    description: "Fallback filename for an attachment",
  },
  "aiAgent.toolList": {
    message: "List",
    description: "Label for the list-files AI tool",
  },
  "aiAgent.toolRead": {
    message: "Read",
    description: "Label for the read-file AI tool",
  },
  "aiAgent.toolReadReceipt": {
    message: "Read receipt",
    description: "Label for the AI tool that reads the details of a receipt",
  },
  "aiAgent.toolStopped": {
    message: "Stopped",
    description:
      "Activity status when an AI tool did not finish before the reply ended",
  },
  "aiAgent.checkingLedgerContext": {
    message: "Checking ledger context",
    description: "Status while AI tools inspect a ledger",
  },
  "aiAgent.checkedFiles": {
    message: "Checked {count} files",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.checkedFiles_one": {
    message: "Checked {count} file",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - singular form",
  },
  "aiAgent.checkedFiles_other": {
    message: "Checked {count} files",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - plural form",
  },
  "aiAgent.ranQueries": {
    message: "Ran {count} queries",
    description:
      "Summary of queries run by AI tools - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.ranQueries_one": {
    message: "Ran {count} query",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - singular form",
  },
  "aiAgent.ranQueries_other": {
    message: "Ran {count} queries",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - plural form",
  },
  "aiAgent.usedTools": {
    message: "Used {count} tools",
    description:
      "Summary of tools used by the AI - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.usedTools_one": {
    message: "Used {count} tool",
    description:
      "Summary of tools used by the AI - interpolation: {count} - singular form",
  },
  "aiAgent.usedTools_other": {
    message: "Used {count} tools",
    description:
      "Summary of tools used by the AI - interpolation: {count} - plural form",
  },
  "aiAgent.unknownBlock": {
    message: "Unknown block",
    description: "Fallback label for an unsupported AI message block",
  },
  "aiAgent.editApproval.preparingChanges": {
    message: "Preparing changes…",
    description: "Status while AI file changes are prepared",
  },
  "aiAgent.editApproval.appliedOperations": {
    message: "Applied {count} operations",
    description:
      "Success status for applied AI file operations - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.editApproval.appliedOperations_one": {
    message: "Applied {count} operation",
    description:
      "Success status for applied AI file operations - interpolation: {count} - singular form",
  },
  "aiAgent.editApproval.appliedOperations_other": {
    message: "Applied {count} operations",
    description:
      "Success status for applied AI file operations - interpolation: {count} - plural form",
  },
  "aiAgent.editApproval.failed": {
    message: "Edit failed",
    description: "Fallback error for a failed AI file edit",
  },
  "aiAgent.starterPromptExpenses": {
    message: "Break down last month’s expenses",
    description: "Starter prompt chip asking about top recent expenses",
  },
  "aiAgent.starterPromptNetWorth": {
    message: "Summarize my net worth trend",
    description: "Starter prompt chip asking for a net worth summary",
  },
  "aiAgent.starterPromptAssets": {
    message: "Show my current asset allocation",
    description: "Starter prompt chip asking for current asset allocation",
  },
  "aiAgent.starterPromptReview": {
    message: "Find uncategorized or unusual entries",
    description:
      "Starter prompt chip asking to review uncategorized or unusual entries",
  },
  "aiAgent.attachFormatsHint": {
    message: "PDF, CSV, or receipt image",
    description:
      "Short hint beside the attach button showing supported file types",
  },
  "aiAgent.enterToSend": {
    message: "Enter to send",
    description: "Keyboard shortcut hint beside the send button",
  },
  "aiAgent.newChat": {
    message: "New chat",
    description: "Button label to reset and start a new AI agent conversation",
  },
  "aiAgent.generating": {
    message: "Generating…",
    description:
      "Short status label beside the stop button while a response is generating",
  },
  "aiAgent.replyCutOff": {
    message:
      "This reply stopped before it was finished. Ask to continue, or try a narrower question.",
    description:
      "Notice above the message box when the assistant's last reply ended early",
  },
  "aiAgent.tokensUsedUp": {
    message: "You've used this month's AI tokens. They renew on {date}.",
    description:
      "Shown when the month's AI tokens stopped the assistant's reply between two steps, or refused the next message - interpolation: {date} is when they renew, a date and time formatted in the app language",
  },
  "aiAgent.tokensUsedUpNoDate": {
    message: "You've used this month's AI tokens.",
    description:
      "Shown when the month's AI tokens stopped the assistant's reply or refused the next message, and when they renew is unknown",
  },
  "aiAgent.restorePrompt": {
    message: "Restore prompt",
    description:
      "Button label in error banner to copy the failed message back into the composer",
  },
};

export default enAiAgent;
