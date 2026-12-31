export interface TranslationEntry {
  message: string;
  description: string;
}

const ruAiAgent: Record<string, TranslationEntry> = {
  "aiAgent.title": {
    message: "Спросите Beancount.io",
    description: "Title for AI chat feature",
  },
  "aiAgent.placeholder": {
    message: "Спросите о вашей книге учёта или прикрепите чек либо выписку…",
    description: "Input placeholder text",
  },
  "aiAgent.readOnlyTitle": {
    message: "Агент только для чтения",
    description: "Title of the agent permission notice",
  },
  "aiAgent.readOnlyDescription": {
    message:
      "Вы можете задавать вопросы и анализировать файлы. Для изменений нужен доступ на запись, но я могу подготовить их для вас.",
    description: "Explanation shown when the agent cannot change the ledger",
  },
  "aiAgent.welcome": {
    message:
      "Здравствуйте! Я ваш ИИ-ассистент Beancount, помогаю вам с бухгалтерией в текстовом формате.\n\n" +
      "Я могу:\n" +
      "• Объяснить синтаксис Beancount и отладить ошибки\n" +
      "• Помочь в написании транзакций, счетов и директив\n" +
      "• Ответить на вопросы по бухгалтерии и учёту\n" +
      "• Помочь с запросами, отчётами и лучшими практиками\n\n" +
      "Что вы хотите узнать?",
    description: "Welcome message shown when chat loads",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "Спросите меня о чём-нибудь об этой книге...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "Спросить",
    description: "Button text to submit quick question",
  },
  "aiAgent.stop": {
    message: "Остановить",
    description: "Accessible name for stopping an in-progress AI response",
  },
  "aiAgent.stopped": {
    message: "Генерация остановлена",
    description: "Toast shown after the user stops an in-progress AI response",
  },
  "aiAgent.upgradeTitle": {
    message: "Токенов ИИ осталось мало",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message:
      "Использование токенов за месяц ({used} из {max}). Перейдите на более высокий тариф, чтобы получить больше.",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "Обновить",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "Премиум",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "Рост",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "Организация",
    description: "Organization tier name",
  },
  "aiAgent.perMonth": {
    message: "/мес",
    description: "Per month pricing suffix",
  },
  "aiAgent.tokensPerMonth": {
    message: "{count} токенов / месяц",
    description: "Number of AI tokens included in a tier",
  },
  "aiAgent.popular": {
    message: "Популярный",
    description: "Badge label for the most popular tier",
  },
  "aiAgent.editApproval.title": {
    message: "Запрос на изменение",
    description: "Title for the file edit approval card",
  },
  "aiAgent.editApproval.approve": {
    message: "Одобрить",
    description: "Button to approve an AI file edit",
  },
  "aiAgent.editApproval.deny": {
    message: "Отклонить",
    description: "Button to deny an AI file edit",
  },
  "aiAgent.editApproval.approved": {
    message: "Одобрено",
    description: "Badge shown after user approved the edit",
  },
  "aiAgent.editApproval.denied": {
    message: "Отклонено",
    description: "Badge shown after user denied the edit",
  },
  "aiAgent.editApproval.newFile": {
    message: "Новый файл",
    description: "Label in diff block when creating a new file",
  },
  "aiAgent.editApproval.replaceFile": {
    message: "Замена файла",
    description: "Label in diff block when replacing an entire file",
  },
  "aiAgent.editApproval.deleteFile": {
    message: "Удаление файла",
    description: "Label in diff block when deleting a file",
  },
  "aiAgent.receiptApproval.title": {
    message: "Записать транзакцию по чеку",
    description: "Title of the receipt transaction approval card",
  },
  "aiAgent.receiptApproval.preparing": {
    message: "Подготовка транзакции…",
    description: "Status while the receipt transaction is being prepared",
  },
  "aiAgent.receiptApproval.recorded": {
    message: "Транзакция записана",
    description: "Status after the receipt transaction was recorded",
  },
  "aiAgent.receiptApproval.failed": {
    message: "Не удалось записать транзакцию",
    description: "Error when recording the receipt transaction failed",
  },
  "aiAgent.receiptApproval.date": {
    message: "Дата",
    description: "Label for the receipt transaction date",
  },
  "aiAgent.receiptApproval.payee": {
    message: "Получатель",
    description: "Label for the receipt transaction payee",
  },
  "aiAgent.receiptApproval.amount": {
    message: "Сумма",
    description: "Label for the receipt transaction amount",
  },
  "aiAgent.receiptApproval.expense": {
    message: "Расход",
    description: "Label for the receipt expense account",
  },
  "aiAgent.receiptApproval.payment": {
    message: "Оплата",
    description: "Label for the receipt payment account",
  },
  "aiAgent.receiptApproval.description": {
    message: "Описание",
    description:
      "Label for the receipt transaction's description (its narration in the ledger)",
  },
  "aiAgent.receiptApproval.document": {
    message: "Счёт документов",
    description: "Label for the account the receipt document is attached to",
  },
  "aiAgent.signInToAsk": {
    message: "Войдите, чтобы задавать вопросы об этой книге.",
    description: "Notice beside the Ask composer for signed-out visitors",
  },
  "aiAgent.signInToAttach": {
    message:
      "После входа ваш вопрос останется здесь. Когда вернётесь, выберите файл ещё раз.",
    description: "Sign-in prompt when a visitor tries to attach a file",
  },
  "aiAgent.attachFile": {
    message: "Прикрепить файл",
    description: "Aria label for the attach file button in the chat input",
  },
  "aiAgent.removeAttachment": {
    message: "Удалить {fileName}",
    description:
      "Aria label for removing a staged attachment; {fileName} is the attachment file name",
  },
  "aiAgent.attachmentUploadFailure": {
    message: "Не удалось прикрепить файл «{fileName}». {reason}",
    description:
      "Visible and announced attachment failure with the file name and localized reason",
  },
  "aiAgent.attachmentUnreadable": {
    message:
      "Файлы этого типа нельзя прочитать. Прикрепите файл PDF, CSV, OFX, JPEG, PNG, GIF или WebP. Таблицу сначала сохраните как CSV, а изображение в другом формате — как JPEG или PNG.",
    description:
      "Reason a file is refused, before upload or once sent, because the assistant cannot read its type, such as HEIC or Excel, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.attachmentTooLarge": {
    message:
      "Вложения могут быть не больше {limit}. Экспортируйте более короткий период или сохраните скан или фото с меньшим разрешением.",
    description:
      "Reason a file is refused before upload because it is over the size limit, shown after '{fileName} could not be attached.'; {limit} is the formatted limit, such as 20 MB",
  },
  "aiAgent.attachmentGone": {
    message: "Загруженный файл больше не доступен. Прикрепите файл ещё раз.",
    description:
      "Reason a sent file is refused because its upload was deleted or belongs to another account, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.attachmentsTooLarge": {
    message:
      "Файлы CSV, OFX и другие текстовые файлы в одном сообщении могут занимать вместе не больше {limit}. Прикрепите меньше файлов или экспортируйте более короткий период.",
    description:
      "Reason a sent file is refused because the text files of one message are over the size limit together, though each may be under it, shown after '{fileName} could not be attached.'; {limit} is the formatted limit, such as 20 MB",
  },
  "aiAgent.attachmentOverAllowance": {
    message:
      "Для файла нужно больше ИИ-токенов, чем у вас осталось в этом месяце. Прикрепите текстовые файлы общим размером не больше {limit} или дождитесь обновления токенов {date}.",
    description:
      "Reason a sent text file is refused because its message's text files need more AI tokens than are left this month, shown after '{fileName} could not be attached.'; {limit} is how much text still fits, such as 41 KB, and {date} is when the tokens renew, a date and time formatted in the app language",
  },
  "aiAgent.attachmentOverAllowanceNoneFits": {
    message:
      "Для файла нужно больше ИИ-токенов, чем у вас осталось в этом месяце. Отправьте вопрос без файла или дождитесь обновления токенов {date}.",
    description:
      "Same refusal as aiAgent.attachmentOverAllowance when so few AI tokens are left that no text file fits; {date} is when they renew, a date and time formatted in the app language",
  },
  "aiAgent.attachmentUndecodable": {
    message:
      "Не удаётся прочитать кодировку текста в файле. Сохраните файл в UTF-8 и прикрепите его ещё раз.",
    description:
      "Reason a sent text file, such as a CSV saved as Shift_JIS, is refused because its encoding cannot be decoded, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.scrollToBottom": {
    message: "Прокрутить вниз",
    description: "Aria label for the scroll to bottom button in the chat",
  },
  "aiAgent.attachment": {
    message: "вложение",
    description: "Fallback filename for an attachment",
  },
  "aiAgent.toolList": {
    message: "Список",
    description: "Label for the list-files AI tool",
  },
  "aiAgent.toolRead": {
    message: "Читать",
    description: "Label for the read-file AI tool",
  },
  "aiAgent.toolReadReceipt": {
    message: "Прочитать чек",
    description: "Label for the AI tool that reads the details of a receipt",
  },
  "aiAgent.toolStopped": {
    message: "Остановлено",
    description:
      "Activity status when an AI tool did not finish before the reply ended",
  },
  "aiAgent.checkingLedgerContext": {
    message: "Проверка контекста реестра",
    description: "Status while AI tools inspect a ledger",
  },
  "aiAgent.checkedFiles": {
    message: "Проверено {count} файлов",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.checkedFiles_one": {
    message: "Проверен {count} файл",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - singular form",
  },
  "aiAgent.checkedFiles_few": {
    message: "Проверено {count} файла",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - form for counts like 2-4",
  },
  "aiAgent.checkedFiles_many": {
    message: "Проверено {count} файлов",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - form for counts like 5-20",
  },
  "aiAgent.checkedFiles_other": {
    message: "Проверено {count} файла",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - form for fractional counts",
  },
  "aiAgent.ranQueries": {
    message: "Выполнено {count} запросов",
    description:
      "Summary of queries run by AI tools - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.ranQueries_one": {
    message: "Выполнен {count} запрос",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - singular form",
  },
  "aiAgent.ranQueries_few": {
    message: "Выполнено {count} запроса",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - form for counts like 2-4",
  },
  "aiAgent.ranQueries_many": {
    message: "Выполнено {count} запросов",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - form for counts like 5-20",
  },
  "aiAgent.ranQueries_other": {
    message: "Выполнено {count} запроса",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - form for fractional counts",
  },
  "aiAgent.usedTools": {
    message: "Использовано {count} инструментов",
    description:
      "Summary of tools used by the AI - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.usedTools_one": {
    message: "Использован {count} инструмент",
    description:
      "Summary of tools used by the AI - interpolation: {count} - singular form",
  },
  "aiAgent.usedTools_few": {
    message: "Использовано {count} инструмента",
    description:
      "Summary of tools used by the AI - interpolation: {count} - form for counts like 2-4",
  },
  "aiAgent.usedTools_many": {
    message: "Использовано {count} инструментов",
    description:
      "Summary of tools used by the AI - interpolation: {count} - form for counts like 5-20",
  },
  "aiAgent.usedTools_other": {
    message: "Использовано {count} инструмента",
    description:
      "Summary of tools used by the AI - interpolation: {count} - form for fractional counts",
  },
  "aiAgent.unknownBlock": {
    message: "Неизвестный блок",
    description: "Fallback label for an unsupported AI message block",
  },
  "aiAgent.editApproval.preparingChanges": {
    message: "Готовимся к изменениям…",
    description: "Status while AI file changes are prepared",
  },
  "aiAgent.editApproval.appliedOperations": {
    message: "Применено {count} операций",
    description:
      "Success status for applied AI file operations - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.editApproval.appliedOperations_one": {
    message: "Применена {count} операция",
    description:
      "Success status for applied AI file operations - interpolation: {count} - singular form",
  },
  "aiAgent.editApproval.appliedOperations_few": {
    message: "Применено {count} операции",
    description:
      "Success status for applied AI file operations - interpolation: {count} - form for counts like 2-4",
  },
  "aiAgent.editApproval.appliedOperations_many": {
    message: "Применено {count} операций",
    description:
      "Success status for applied AI file operations - interpolation: {count} - form for counts like 5-20",
  },
  "aiAgent.editApproval.appliedOperations_other": {
    message: "Применено {count} операции",
    description:
      "Success status for applied AI file operations - interpolation: {count} - form for fractional counts",
  },
  "aiAgent.editApproval.failed": {
    message: "Не удалось изменить",
    description: "Fallback error for a failed AI file edit",
  },
  "aiAgent.starterPromptExpenses": {
    message: "Разобрать расходы за прошлый месяц",
    description: "Starter prompt chip asking about top recent expenses",
  },
  "aiAgent.starterPromptNetWorth": {
    message: "Подведи итог динамики моего чистого капитала",
    description: "Starter prompt chip asking for a net worth summary",
  },
  "aiAgent.starterPromptAssets": {
    message: "Покажи текущее распределение моих активов",
    description: "Starter prompt chip asking for current asset allocation",
  },
  "aiAgent.starterPromptReview": {
    message: "Найти некатегоризированные или необычные проводки",
    description:
      "Starter prompt chip asking to review uncategorized or unusual entries",
  },
  "aiAgent.attachFormatsHint": {
    message: "PDF, CSV или фото чека",
    description:
      "Short hint beside the attach button showing supported file types",
  },
  "aiAgent.enterToSend": {
    message: "Enter для отправки",
    description: "Keyboard shortcut hint beside the send button",
  },
  "aiAgent.newChat": {
    message: "Новый чат",
    description: "Button label to reset and start a new AI agent conversation",
  },
  "aiAgent.generating": {
    message: "Генерация…",
    description:
      "Short status label beside the stop button while a response is generating",
  },
  "aiAgent.replyCutOff": {
    message:
      "Этот ответ прервался, не завершившись. Попросите продолжить или задайте более конкретный вопрос.",
    description:
      "Notice above the message box when the assistant's last reply ended early",
  },
  "aiAgent.tokensUsedUp": {
    message: "Вы израсходовали ИИ-токены этого месяца. Они обновятся {date}.",
    description:
      "Shown when the month's AI tokens stopped the assistant's reply between two steps, or refused the next message - interpolation: {date} is when they renew, a date and time formatted in the app language",
  },
  "aiAgent.tokensUsedUpNoDate": {
    message: "Вы израсходовали ИИ-токены этого месяца.",
    description:
      "Shown when the month's AI tokens stopped the assistant's reply or refused the next message, and when they renew is unknown",
  },
  "aiAgent.restorePrompt": {
    message: "Восстановить запрос",
    description:
      "Button label in error banner to copy the failed message back into the composer",
  },
};

export default ruAiAgent;
