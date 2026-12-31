export interface TranslationEntry {
  message: string;
  description: string;
}

const faAiAgent: Record<string, TranslationEntry> = {
  "aiAgent.title": {
    message: "از Beancount.io بپرسید",
    description: "Title for AI chat feature",
  },
  "aiAgent.placeholder": {
    message: "درباره دفتر کل خود بپرسید یا رسید و صورت‌حساب پیوست کنید…",
    description: "Input placeholder text",
  },
  "aiAgent.readOnlyTitle": {
    message: "دستیار فقط‌خواندنی",
    description: "Title of the agent permission notice",
  },
  "aiAgent.readOnlyDescription": {
    message:
      "می‌توانید سؤال بپرسید و فایل‌ها را تحلیل کنید. تغییرات به دسترسی نوشتن نیاز دارند، اما می‌توانم آن‌ها را برایتان آماده کنم.",
    description: "Explanation shown when the agent cannot change the ledger",
  },
  "aiAgent.welcome": {
    message:
      "سلام! من دستیار هوش مصنوعی Beancount شما هستم، اینجا برای کمک به حسابداری متنی ساده شما.\n\n" +
      "می‌توانم:\n" +
      "• نحو Beancount را توضیح دهم و خطاها را رفع کنم\n" +
      "• شما را در نوشتن تراکنش‌ها، حساب‌ها و دستورالعمل‌ها راهنمایی کنم\n" +
      "• به سوالات حسابداری و دفترداری پاسخ دهم\n" +
      "• با پرس‌وجوها، گزارش‌ها و بهترین شیوه‌ها کمک کنم\n\n" +
      "چه چیزی می‌خواهید بدانید؟",
    description: "Welcome message shown when chat loads",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "هر چیزی در مورد این دفتر کل بپرسید...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "بپرس",
    description: "Button text to submit quick question",
  },
  "aiAgent.stop": {
    message: "توقف",
    description: "Accessible name for stopping an in-progress AI response",
  },
  "aiAgent.stopped": {
    message: "تولید متوقف شد",
    description: "Toast shown after the user stops an in-progress AI response",
  },
  "aiAgent.upgradeTitle": {
    message: "توکن‌های هوش مصنوعی رو به اتمام‌اند",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message:
      "این ماه {used} توکن از سهمیهٔ {max} توکنی خود مصرف کرده‌اید. برای دریافت توکن بیشتر، طرح خود را ارتقا دهید.",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "ارتقا",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "پریمیوم",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "رشد",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "سازمان",
    description: "Organization tier name",
  },
  "aiAgent.perMonth": {
    message: "/ماه",
    description: "Per month pricing suffix",
  },
  "aiAgent.tokensPerMonth": {
    message: "{count} توکن / ماه",
    description: "Number of AI tokens included in a tier",
  },
  "aiAgent.popular": {
    message: "محبوب",
    description: "Badge label for the most popular tier",
  },
  "aiAgent.editApproval.title": {
    message: "درخواست ویرایش",
    description: "Title for the file edit approval card",
  },
  "aiAgent.editApproval.approve": {
    message: "تأیید",
    description: "Button to approve an AI file edit",
  },
  "aiAgent.editApproval.deny": {
    message: "رد",
    description: "Button to deny an AI file edit",
  },
  "aiAgent.editApproval.approved": {
    message: "تأیید شد",
    description: "Badge shown after user approved the edit",
  },
  "aiAgent.editApproval.denied": {
    message: "رد شد",
    description: "Badge shown after user denied the edit",
  },
  "aiAgent.editApproval.newFile": {
    message: "فایل جدید",
    description: "Label in diff block when creating a new file",
  },
  "aiAgent.editApproval.replaceFile": {
    message: "جایگزینی فایل",
    description: "Label in diff block when replacing an entire file",
  },
  "aiAgent.editApproval.deleteFile": {
    message: "حذف فایل",
    description: "Label in diff block when deleting a file",
  },
  "aiAgent.receiptApproval.title": {
    message: "ثبت تراکنش رسید",
    description: "Title of the receipt transaction approval card",
  },
  "aiAgent.receiptApproval.preparing": {
    message: "در حال آماده‌سازی تراکنش…",
    description: "Status while the receipt transaction is being prepared",
  },
  "aiAgent.receiptApproval.recorded": {
    message: "تراکنش ثبت شد",
    description: "Status after the receipt transaction was recorded",
  },
  "aiAgent.receiptApproval.failed": {
    message: "ثبت تراکنش ناموفق بود",
    description: "Error when recording the receipt transaction failed",
  },
  "aiAgent.receiptApproval.date": {
    message: "تاریخ",
    description: "Label for the receipt transaction date",
  },
  "aiAgent.receiptApproval.payee": {
    message: "دریافت‌کننده",
    description: "Label for the receipt transaction payee",
  },
  "aiAgent.receiptApproval.amount": {
    message: "مبلغ",
    description: "Label for the receipt transaction amount",
  },
  "aiAgent.receiptApproval.expense": {
    message: "هزینه",
    description: "Label for the receipt expense account",
  },
  "aiAgent.receiptApproval.payment": {
    message: "پرداخت",
    description: "Label for the receipt payment account",
  },
  "aiAgent.receiptApproval.description": {
    message: "توضیحات",
    description:
      "Label for the receipt transaction's description (its narration in the ledger)",
  },
  "aiAgent.receiptApproval.document": {
    message: "حساب اسناد",
    description: "Label for the account the receipt document is attached to",
  },
  "aiAgent.signInToAsk": {
    message: "برای پرسیدن درباره این دفتر وارد شوید.",
    description: "Notice beside the Ask composer for signed-out visitors",
  },
  "aiAgent.signInToAttach": {
    message:
      "بعد از ورود، پرسش شما همین‌جا خواهد بود. وقتی برگشتید، فایل را دوباره انتخاب کنید.",
    description: "Sign-in prompt when a visitor tries to attach a file",
  },
  "aiAgent.attachFile": {
    message: "پیوست فایل",
    description: "Aria label for the attach file button in the chat input",
  },
  "aiAgent.removeAttachment": {
    message: "حذف {fileName}",
    description:
      "Aria label for removing a staged attachment; {fileName} is the attachment file name",
  },
  "aiAgent.attachmentUploadFailure": {
    message: "پیوست کردن «{fileName}» ممکن نبود. {reason}",
    description:
      "Visible and announced attachment failure with the file name and localized reason",
  },
  "aiAgent.attachmentUnreadable": {
    message:
      "این نوع فایل خوانده نمی‌شود. یک فایل PDF، CSV، OFX، JPEG، PNG، GIF یا WebP پیوست کنید. پیش از آن، صفحه‌گسترده را با قالب CSV و تصویر با قالب دیگر را با قالب JPEG یا PNG ذخیره کنید.",
    description:
      "Reason a file is refused, before upload or once sent, because the assistant cannot read its type, such as HEIC or Excel, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.attachmentTooLarge": {
    message:
      "پیوست‌ها حداکثر می‌توانند {limit} باشند. بازهٔ زمانی کوتاه‌تری را صادر کنید، یا اسکن یا عکس را با وضوح کمتری ذخیره کنید.",
    description:
      "Reason a file is refused before upload because it is over the size limit, shown after '{fileName} could not be attached.'; {limit} is the formatted limit, such as 20 MB",
  },
  "aiAgent.attachmentGone": {
    message: "فایل بارگذاری‌شده دیگر در دسترس نیست. فایل را دوباره پیوست کنید.",
    description:
      "Reason a sent file is refused because its upload was deleted or belongs to another account, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.attachmentsTooLarge": {
    message:
      "فایل‌های CSV، OFX و دیگر فایل‌های متنی در یک پیام روی هم حداکثر می‌توانند {limit} باشند. فایل‌های کمتری پیوست کنید یا بازهٔ زمانی کوتاه‌تری را صادر کنید.",
    description:
      "Reason a sent file is refused because the text files of one message are over the size limit together, though each may be under it, shown after '{fileName} could not be attached.'; {limit} is the formatted limit, such as 20 MB",
  },
  "aiAgent.attachmentOverAllowance": {
    message:
      "این فایل به توکن‌های هوش مصنوعی بیشتری از آنچه این ماه برایتان مانده نیاز دارد. حداکثر {limit} فایل متنی پیوست کنید یا تا تمدید توکن‌هایتان در {date} صبر کنید.",
    description:
      "Reason a sent text file is refused because its message's text files need more AI tokens than are left this month, shown after '{fileName} could not be attached.'; {limit} is how much text still fits, such as 41 KB, and {date} is when the tokens renew, a date and time formatted in the app language",
  },
  "aiAgent.attachmentOverAllowanceNoneFits": {
    message:
      "این فایل به توکن‌های هوش مصنوعی بیشتری از آنچه این ماه برایتان مانده نیاز دارد. پرسشتان را بدون آن بفرستید یا تا تمدید توکن‌هایتان در {date} صبر کنید.",
    description:
      "Same refusal as aiAgent.attachmentOverAllowance when so few AI tokens are left that no text file fits; {date} is when they renew, a date and time formatted in the app language",
  },
  "aiAgent.attachmentUndecodable": {
    message:
      "کدگذاری متن این فایل خوانده نمی‌شود. فایل را با کدگذاری UTF-8 ذخیره کنید و دوباره پیوست کنید.",
    description:
      "Reason a sent text file, such as a CSV saved as Shift_JIS, is refused because its encoding cannot be decoded, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.scrollToBottom": {
    message: "پیمایش به پایین",
    description: "Aria label for the scroll to bottom button in the chat",
  },
  "aiAgent.attachment": {
    message: "پیوست",
    description: "Fallback filename for an attachment",
  },
  "aiAgent.toolList": {
    message: "فهرست",
    description: "Label for the list-files AI tool",
  },
  "aiAgent.toolRead": {
    message: "بخوانید",
    description: "Label for the read-file AI tool",
  },
  "aiAgent.toolReadReceipt": {
    message: "خواندن رسید",
    description: "Label for the AI tool that reads the details of a receipt",
  },
  "aiAgent.toolStopped": {
    message: "متوقف شد",
    description:
      "Activity status when an AI tool did not finish before the reply ended",
  },
  "aiAgent.checkingLedgerContext": {
    message: "بررسی زمینه دفتر کل",
    description: "Status while AI tools inspect a ledger",
  },
  "aiAgent.checkedFiles": {
    message: "{count} فایل بررسی شد",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.checkedFiles_one": {
    message: "{count} فایل بررسی شد",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - singular form",
  },
  "aiAgent.checkedFiles_other": {
    message: "{count} فایل بررسی شد",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - plural form",
  },
  "aiAgent.ranQueries": {
    message: "{count} پرس‌وجو اجرا شد",
    description:
      "Summary of queries run by AI tools - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.ranQueries_one": {
    message: "{count} پرس‌وجو اجرا شد",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - singular form",
  },
  "aiAgent.ranQueries_other": {
    message: "{count} پرس‌وجو اجرا شد",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - plural form",
  },
  "aiAgent.usedTools": {
    message: "{count} ابزار استفاده شد",
    description:
      "Summary of tools used by the AI - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.usedTools_one": {
    message: "{count} ابزار استفاده شد",
    description:
      "Summary of tools used by the AI - interpolation: {count} - singular form",
  },
  "aiAgent.usedTools_other": {
    message: "{count} ابزار استفاده شد",
    description:
      "Summary of tools used by the AI - interpolation: {count} - plural form",
  },
  "aiAgent.unknownBlock": {
    message: "بلوک ناشناخته",
    description: "Fallback label for an unsupported AI message block",
  },
  "aiAgent.editApproval.preparingChanges": {
    message: "در حال آماده سازی تغییرات…",
    description: "Status while AI file changes are prepared",
  },
  "aiAgent.editApproval.appliedOperations": {
    message: "{count} عملیات اعمال شد",
    description:
      "Success status for applied AI file operations - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.editApproval.appliedOperations_one": {
    message: "{count} عملیات اعمال شد",
    description:
      "Success status for applied AI file operations - interpolation: {count} - singular form",
  },
  "aiAgent.editApproval.appliedOperations_other": {
    message: "{count} عملیات اعمال شد",
    description:
      "Success status for applied AI file operations - interpolation: {count} - plural form",
  },
  "aiAgent.editApproval.failed": {
    message: "ویرایش انجام نشد",
    description: "Fallback error for a failed AI file edit",
  },
  "aiAgent.starterPromptExpenses": {
    message: "تحلیل هزینه‌های ماه گذشته",
    description: "Starter prompt chip asking about top recent expenses",
  },
  "aiAgent.starterPromptNetWorth": {
    message: "روند دارایی خالص من را خلاصه کن",
    description: "Starter prompt chip asking for a net worth summary",
  },
  "aiAgent.starterPromptAssets": {
    message: "تخصیص فعلی دارایی‌های من را نشان بده",
    description: "Starter prompt chip asking for current asset allocation",
  },
  "aiAgent.starterPromptReview": {
    message: "یافتن ثبت‌های دسته‌بندی‌نشده یا غیرعادی",
    description:
      "Starter prompt chip asking to review uncategorized or unusual entries",
  },
  "aiAgent.attachFormatsHint": {
    message: "PDF، CSV یا تصویر رسید",
    description:
      "Short hint beside the attach button showing supported file types",
  },
  "aiAgent.enterToSend": {
    message: "ارسال با Enter",
    description: "Keyboard shortcut hint beside the send button",
  },
  "aiAgent.newChat": {
    message: "گفت‌وگوی جدید",
    description: "Button label to reset and start a new AI agent conversation",
  },
  "aiAgent.generating": {
    message: "در حال تولید…",
    description:
      "Short status label beside the stop button while a response is generating",
  },
  "aiAgent.replyCutOff": {
    message:
      "این پاسخ پیش از کامل شدن متوقف شد. بخواهید ادامه دهد یا پرسش مشخص‌تری مطرح کنید.",
    description:
      "Notice above the message box when the assistant's last reply ended early",
  },
  "aiAgent.tokensUsedUp": {
    message:
      "توکن‌های هوش مصنوعی این ماه را مصرف کرده‌اید. در {date} تمدید می‌شوند.",
    description:
      "Shown when the month's AI tokens stopped the assistant's reply between two steps, or refused the next message - interpolation: {date} is when they renew, a date and time formatted in the app language",
  },
  "aiAgent.tokensUsedUpNoDate": {
    message: "توکن‌های هوش مصنوعی این ماه را مصرف کرده‌اید.",
    description:
      "Shown when the month's AI tokens stopped the assistant's reply or refused the next message, and when they renew is unknown",
  },
  "aiAgent.restorePrompt": {
    message: "بازیابی پرسش",
    description:
      "Button label in error banner to copy the failed message back into the composer",
  },
};

export default faAiAgent;
