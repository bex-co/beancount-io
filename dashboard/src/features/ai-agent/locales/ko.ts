import type { TranslationEntry } from "@/i18n";

const koAiAgent: Record<string, TranslationEntry> = {
  "aiAgent.title": {
    message: "Beancount.io에 질문하기",
    description: "Title for AI chat feature",
  },
  "aiAgent.placeholder": {
    message: "원장에 대해 질문하거나 영수증·명세서를 첨부하세요…",
    description: "Input placeholder text",
  },
  "aiAgent.readOnlyTitle": {
    message: "읽기 전용 에이전트",
    description: "Title of the agent permission notice",
  },
  "aiAgent.readOnlyDescription": {
    message:
      "질문하고 파일을 분석할 수 있습니다. 변경하려면 쓰기 권한이 필요하지만 변경안을 작성해 드릴 수 있습니다.",
    description: "Explanation shown when the agent cannot change the ledger",
  },
  "aiAgent.welcome": {
    message:
      "안녕하세요! 저는 Beancount AI 어시스턴트입니다. 일반 텍스트 회계를 도와드립니다.\n\n" +
      "제가 할 수 있는 것:\n" +
      "• Beancount 문법 설명 및 오류 디버깅\n" +
      "• 거래, 계정, 지시어 작성 가이드\n" +
      "• 회계 및 장부 관련 질문 답변\n" +
      "• 쿼리, 보고서, 모범 사례 지원\n\n" +
      "무엇을 알고 싶으신가요?",
    description: "Welcome message shown when chat loads",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "이 장부에 대해 무엇이든 물어보세요...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "질문",
    description: "Button text to submit quick question",
  },
  "aiAgent.stop": {
    message: "중지",
    description: "Accessible name for stopping an in-progress AI response",
  },
  "aiAgent.stopped": {
    message: "생성이 중지되었습니다",
    description: "Toast shown after the user stops an in-progress AI response",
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
  "aiAgent.editApproval.title": {
    message: "편집 요청",
    description: "Title for the file edit approval card",
  },
  "aiAgent.editApproval.approve": {
    message: "승인",
    description: "Button to approve an AI file edit",
  },
  "aiAgent.editApproval.deny": {
    message: "거부",
    description: "Button to deny an AI file edit",
  },
  "aiAgent.editApproval.approved": {
    message: "승인됨",
    description: "Badge shown after user approved the edit",
  },
  "aiAgent.editApproval.denied": {
    message: "거부됨",
    description: "Badge shown after user denied the edit",
  },
  "aiAgent.editApproval.newFile": {
    message: "새 파일",
    description: "Label in diff block when creating a new file",
  },
  "aiAgent.editApproval.replaceFile": {
    message: "파일 교체",
    description: "Label in diff block when replacing an entire file",
  },
  "aiAgent.editApproval.deleteFile": {
    message: "파일 삭제",
    description: "Label in diff block when deleting a file",
  },
  "aiAgent.receiptApproval.title": {
    message: "영수증 거래 기록",
    description: "Title of the receipt transaction approval card",
  },
  "aiAgent.receiptApproval.preparing": {
    message: "거래 준비 중…",
    description: "Status while the receipt transaction is being prepared",
  },
  "aiAgent.receiptApproval.recorded": {
    message: "거래가 기록되었습니다",
    description: "Status after the receipt transaction was recorded",
  },
  "aiAgent.receiptApproval.failed": {
    message: "거래 기록에 실패했습니다",
    description: "Error when recording the receipt transaction failed",
  },
  "aiAgent.receiptApproval.date": {
    message: "날짜",
    description: "Label for the receipt transaction date",
  },
  "aiAgent.receiptApproval.payee": {
    message: "수취인",
    description: "Label for the receipt transaction payee",
  },
  "aiAgent.receiptApproval.amount": {
    message: "금액",
    description: "Label for the receipt transaction amount",
  },
  "aiAgent.receiptApproval.expense": {
    message: "지출",
    description: "Label for the receipt expense account",
  },
  "aiAgent.receiptApproval.payment": {
    message: "결제",
    description: "Label for the receipt payment account",
  },
  "aiAgent.receiptApproval.description": {
    message: "설명",
    description:
      "Label for the receipt transaction's description (its narration in the ledger)",
  },
  "aiAgent.receiptApproval.document": {
    message: "문서 계정",
    description: "Label for the account the receipt document is attached to",
  },
  "aiAgent.signInToAsk": {
    message: "이 장부에 대해 질문하려면 로그인하세요.",
    description: "Notice beside the Ask composer for signed-out visitors",
  },
  "aiAgent.signInToAttach": {
    message:
      "로그인한 후에도 질문은 여기에 남아 있습니다. 돌아오면 파일을 다시 선택하세요.",
    description: "Sign-in prompt when a visitor tries to attach a file",
  },
  "aiAgent.attachFile": {
    message: "파일 첨부",
    description: "Aria label for the attach file button in the chat input",
  },
  "aiAgent.removeAttachment": {
    message: "{fileName} 제거",
    description:
      "Aria label for removing a staged attachment; {fileName} is the attachment file name",
  },
  "aiAgent.attachmentUploadFailure": {
    message: "‘{fileName}’ 파일을 첨부하지 못했습니다. {reason}",
    description:
      "Visible and announced attachment failure with the file name and localized reason",
  },
  "aiAgent.attachmentUnreadable": {
    message:
      "이 파일 형식은 읽을 수 없습니다. PDF, CSV, OFX, JPEG, PNG, GIF 또는 WebP 파일을 첨부하세요. 스프레드시트는 CSV로, 다른 형식의 이미지는 JPEG 또는 PNG로 먼저 저장하세요.",
    description:
      "Reason a file is refused, before upload or once sent, because the assistant cannot read its type, such as HEIC or Excel, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.attachmentTooLarge": {
    message:
      "첨부 파일은 최대 {limit}까지 가능합니다. 더 짧은 기간으로 내보내거나 스캔본 또는 사진을 더 낮은 해상도로 저장하세요.",
    description:
      "Reason a file is refused before upload because it is over the size limit, shown after '{fileName} could not be attached.'; {limit} is the formatted limit, such as 20 MB",
  },
  "aiAgent.attachmentGone": {
    message:
      "업로드한 파일을 더 이상 사용할 수 없습니다. 파일을 다시 첨부하세요.",
    description:
      "Reason a sent file is refused because its upload was deleted or belongs to another account, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.attachmentsTooLarge": {
    message:
      "메시지 하나에 첨부하는 CSV, OFX 및 기타 텍스트 파일은 합쳐서 최대 {limit}까지 가능합니다. 파일 수를 줄이거나 더 짧은 기간으로 내보내세요.",
    description:
      "Reason a sent file is refused because the text files of one message are over the size limit together, though each may be under it, shown after '{fileName} could not be attached.'; {limit} is the formatted limit, such as 20 MB",
  },
  "aiAgent.attachmentOverAllowance": {
    message:
      "이 파일에는 이번 달에 남은 것보다 많은 AI 토큰이 필요합니다. 텍스트 파일을 합쳐서 {limit} 이하로 첨부하거나, 토큰이 다시 채워지는 {date}까지 기다려 주세요.",
    description:
      "Reason a sent text file is refused because its message's text files need more AI tokens than are left this month, shown after '{fileName} could not be attached.'; {limit} is how much text still fits, such as 41 KB, and {date} is when the tokens renew, a date and time formatted in the app language",
  },
  "aiAgent.attachmentOverAllowanceNoneFits": {
    message:
      "이 파일에는 이번 달에 남은 것보다 많은 AI 토큰이 필요합니다. 파일 없이 질문을 보내거나, 토큰이 다시 채워지는 {date}까지 기다려 주세요.",
    description:
      "Same refusal as aiAgent.attachmentOverAllowance when so few AI tokens are left that no text file fits; {date} is when they renew, a date and time formatted in the app language",
  },
  "aiAgent.attachmentUndecodable": {
    message:
      "파일의 텍스트 인코딩을 읽을 수 없습니다. 파일을 UTF-8로 저장한 후 다시 첨부하세요.",
    description:
      "Reason a sent text file, such as a CSV saved as Shift_JIS, is refused because its encoding cannot be decoded, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.scrollToBottom": {
    message: "맨 아래로 스크롤",
    description: "Aria label for the scroll to bottom button in the chat",
  },
  "aiAgent.attachment": {
    message: "첨부 파일",
    description: "Fallback filename for an attachment",
  },
  "aiAgent.toolList": {
    message: "목록",
    description: "Label for the list-files AI tool",
  },
  "aiAgent.toolRead": {
    message: "읽기",
    description: "Label for the read-file AI tool",
  },
  "aiAgent.toolReadReceipt": {
    message: "영수증 읽기",
    description: "Label for the AI tool that reads the details of a receipt",
  },
  "aiAgent.toolStopped": {
    message: "중지됨",
    description:
      "Activity status when an AI tool did not finish before the reply ended",
  },
  "aiAgent.checkingLedgerContext": {
    message: "원장 컨텍스트 확인",
    description: "Status while AI tools inspect a ledger",
  },
  "aiAgent.checkedFiles": {
    message: "파일 {count}개를 확인했습니다",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.checkedFiles_other": {
    message: "파일 {count}개를 확인했습니다",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "aiAgent.ranQueries": {
    message: "쿼리 {count}개를 실행했습니다",
    description:
      "Summary of queries run by AI tools - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.ranQueries_other": {
    message: "쿼리 {count}개를 실행했습니다",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "aiAgent.usedTools": {
    message: "도구 {count}개를 사용했습니다",
    description:
      "Summary of tools used by the AI - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.usedTools_other": {
    message: "도구 {count}개를 사용했습니다",
    description:
      "Summary of tools used by the AI - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "aiAgent.unknownBlock": {
    message: "알 수 없는 블록",
    description: "Fallback label for an unsupported AI message block",
  },
  "aiAgent.editApproval.preparingChanges": {
    message: "변경 준비 중…",
    description: "Status while AI file changes are prepared",
  },
  "aiAgent.editApproval.appliedOperations": {
    message: "작업 {count}개를 적용했습니다",
    description:
      "Success status for applied AI file operations - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.editApproval.appliedOperations_other": {
    message: "작업 {count}개를 적용했습니다",
    description:
      "Success status for applied AI file operations - interpolation: {count} - the only form; this language has no plural inflection",
  },
  "aiAgent.editApproval.failed": {
    message: "편집 실패",
    description: "Fallback error for a failed AI file edit",
  },
  "aiAgent.starterPromptExpenses": {
    message: "지난달 주요 지출 분석하기",
    description: "Starter prompt chip asking about top recent expenses",
  },
  "aiAgent.starterPromptNetWorth": {
    message: "순자산 추이를 요약해 주세요",
    description: "Starter prompt chip asking for a net worth summary",
  },
  "aiAgent.starterPromptAssets": {
    message: "현재 자산 배분 현황을 보여 주세요",
    description: "Starter prompt chip asking for current asset allocation",
  },
  "aiAgent.starterPromptReview": {
    message: "미분류 또는 이상 거래 찾기",
    description:
      "Starter prompt chip asking to review uncategorized or unusual entries",
  },
  "aiAgent.attachFormatsHint": {
    message: "PDF, CSV 또는 영수증 이미지",
    description:
      "Short hint beside the attach button showing supported file types",
  },
  "aiAgent.enterToSend": {
    message: "Enter로 전송",
    description: "Keyboard shortcut hint beside the send button",
  },
  "aiAgent.newChat": {
    message: "새 대화",
    description: "Button label to reset and start a new AI agent conversation",
  },
  "aiAgent.generating": {
    message: "생성 중…",
    description:
      "Short status label beside the stop button while a response is generating",
  },
  "aiAgent.replyCutOff": {
    message:
      "답변이 완료되기 전에 중단되었습니다. 계속해 달라고 요청하거나 더 구체적으로 질문해 주세요.",
    description:
      "Notice above the message box when the assistant's last reply ended early",
  },
  "aiAgent.tokensUsedUp": {
    message: "이번 달 AI 토큰을 모두 사용했습니다. {date}에 다시 채워집니다.",
    description:
      "Shown when the month's AI tokens stopped the assistant's reply between two steps, or refused the next message - interpolation: {date} is when they renew, a date and time formatted in the app language",
  },
  "aiAgent.tokensUsedUpNoDate": {
    message: "이번 달 AI 토큰을 모두 사용했습니다.",
    description:
      "Shown when the month's AI tokens stopped the assistant's reply or refused the next message, and when they renew is unknown",
  },
  "aiAgent.restorePrompt": {
    message: "프롬프트 복원",
    description:
      "Button label in error banner to copy the failed message back into the composer",
  },
};

export default koAiAgent;
