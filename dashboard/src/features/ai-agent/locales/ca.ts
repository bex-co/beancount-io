export interface TranslationEntry {
  message: string;
  description: string;
}

const caAiAgent: Record<string, TranslationEntry> = {
  "aiAgent.title": {
    message: "Pregunta a Beancount.io",
    description: "Title for AI chat feature",
  },
  "aiAgent.placeholder": {
    message:
      "Pregunta sobre el vostre llibre major o adjunta un rebut o extracte…",
    description: "Input placeholder text",
  },
  "aiAgent.readOnlyTitle": {
    message: "Assistent de només lectura",
    description: "Title of the agent permission notice",
  },
  "aiAgent.readOnlyDescription": {
    message:
      "Podeu fer preguntes i analitzar fitxers. Els canvis requereixen permís d'escriptura, però puc preparar-los per a vós.",
    description: "Explanation shown when the agent cannot change the ledger",
  },
  "aiAgent.welcome": {
    message:
      "Hola! Sóc el vostre assistent d'IA per a Beancount, aquí per ajudar-vos amb la vostra comptabilitat en text pla.\n\n" +
      "Puc:\n" +
      "• Explicar la sintaxi de Beancount i depurar errors\n" +
      "• Guiar-vos en l'escriptura de transaccions, comptes i directives\n" +
      "• Respondre preguntes de comptabilitat i teneduria de llibres\n" +
      "• Ajudar amb consultes, informes i bones pràctiques\n\n" +
      "Què voleu saber?",
    description: "Welcome message shown when chat loads",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "Pregunteu-me qualsevol cosa sobre aquest llibre major...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "Preguntar",
    description: "Button text to submit quick question",
  },
  "aiAgent.stop": {
    message: "Atura",
    description: "Accessible name for stopping an in-progress AI response",
  },
  "aiAgent.stopped": {
    message: "Generació aturada",
    description: "Toast shown after the user stops an in-progress AI response",
  },
  "aiAgent.upgradeTitle": {
    message: "Queden pocs tokens d'IA",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message:
      "Tokens utilitzats aquest mes ({used} de {max}). Canvieu a un pla superior per obtenir-ne més.",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "Actualitzar",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "Premium",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "Creixement",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "Organització",
    description: "Organization tier name",
  },
  "aiAgent.perMonth": {
    message: "/mes",
    description: "Per month pricing suffix",
  },
  "aiAgent.tokensPerMonth": {
    message: "{count} tokens / mes",
    description: "Number of AI tokens included in a tier",
  },
  "aiAgent.popular": {
    message: "Popular",
    description: "Badge label for the most popular tier",
  },
  "aiAgent.editApproval.title": {
    message: "Sol·licitud d'edició",
    description: "Title for the file edit approval card",
  },
  "aiAgent.editApproval.approve": {
    message: "Aprova",
    description: "Button to approve an AI file edit",
  },
  "aiAgent.editApproval.deny": {
    message: "Denega",
    description: "Button to deny an AI file edit",
  },
  "aiAgent.editApproval.approved": {
    message: "Aprovat",
    description: "Badge shown after user approved the edit",
  },
  "aiAgent.editApproval.denied": {
    message: "Denegat",
    description: "Badge shown after user denied the edit",
  },
  "aiAgent.editApproval.newFile": {
    message: "Fitxer nou",
    description: "Label in diff block when creating a new file",
  },
  "aiAgent.editApproval.replaceFile": {
    message: "Substitueix el fitxer",
    description: "Label in diff block when replacing an entire file",
  },
  "aiAgent.editApproval.deleteFile": {
    message: "Suprimeix el fitxer",
    description: "Label in diff block when deleting a file",
  },
  "aiAgent.receiptApproval.title": {
    message: "Registra la transacció del rebut",
    description: "Title of the receipt transaction approval card",
  },
  "aiAgent.receiptApproval.preparing": {
    message: "S'està preparant la transacció…",
    description: "Status while the receipt transaction is being prepared",
  },
  "aiAgent.receiptApproval.recorded": {
    message: "Transacció registrada",
    description: "Status after the receipt transaction was recorded",
  },
  "aiAgent.receiptApproval.failed": {
    message: "No s'ha pogut registrar la transacció",
    description: "Error when recording the receipt transaction failed",
  },
  "aiAgent.receiptApproval.date": {
    message: "Data",
    description: "Label for the receipt transaction date",
  },
  "aiAgent.receiptApproval.payee": {
    message: "Beneficiari",
    description: "Label for the receipt transaction payee",
  },
  "aiAgent.receiptApproval.amount": {
    message: "Import",
    description: "Label for the receipt transaction amount",
  },
  "aiAgent.receiptApproval.expense": {
    message: "Despesa",
    description: "Label for the receipt expense account",
  },
  "aiAgent.receiptApproval.payment": {
    message: "Pagament",
    description: "Label for the receipt payment account",
  },
  "aiAgent.receiptApproval.description": {
    message: "Descripció",
    description:
      "Label for the receipt transaction's description (its narration in the ledger)",
  },
  "aiAgent.receiptApproval.document": {
    message: "Compte de documents",
    description: "Label for the account the receipt document is attached to",
  },
  "aiAgent.signInToAsk": {
    message:
      "Inicieu la sessió per fer preguntes sobre aquest llibre comptable.",
    description: "Notice beside the Ask composer for signed-out visitors",
  },
  "aiAgent.signInToAttach": {
    message:
      "La vostra pregunta serà aquí quan inicieu la sessió. Torneu a triar el fitxer quan hi torneu.",
    description: "Sign-in prompt when a visitor tries to attach a file",
  },
  "aiAgent.attachFile": {
    message: "Adjunta un fitxer",
    description: "Aria label for the attach file button in the chat input",
  },
  "aiAgent.removeAttachment": {
    message: "Elimina {fileName}",
    description:
      "Aria label for removing a staged attachment; {fileName} is the attachment file name",
  },
  "aiAgent.attachmentUploadFailure": {
    message: "No s’ha pogut adjuntar «{fileName}». {reason}",
    description:
      "Visible and announced attachment failure with the file name and localized reason",
  },
  "aiAgent.attachmentUnreadable": {
    message:
      "Aquest tipus de fitxer no es pot llegir. Adjunteu un fitxer PDF, CSV, OFX, JPEG, PNG, GIF o WebP. Abans, deseu el full de càlcul com a CSV, o la imatge d'un altre format com a JPEG o PNG.",
    description:
      "Reason a file is refused, before upload or once sent, because the assistant cannot read its type, such as HEIC or Excel, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.attachmentTooLarge": {
    message:
      "Els fitxers adjunts poden ocupar fins a {limit}. Exporteu un interval de dates més curt o deseu l'escaneig o la foto amb una resolució més baixa.",
    description:
      "Reason a file is refused before upload because it is over the size limit, shown after '{fileName} could not be attached.'; {limit} is the formatted limit, such as 20 MB",
  },
  "aiAgent.attachmentGone": {
    message:
      "El fitxer pujat ja no està disponible. Torneu a adjuntar el fitxer.",
    description:
      "Reason a sent file is refused because its upload was deleted or belongs to another account, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.attachmentsTooLarge": {
    message:
      "Els fitxers CSV, OFX i altres fitxers de text d'un mateix missatge poden ocupar fins a {limit} en total. Adjunteu menys fitxers o exporteu un interval de dates més curt.",
    description:
      "Reason a sent file is refused because the text files of one message are over the size limit together, though each may be under it, shown after '{fileName} could not be attached.'; {limit} is the formatted limit, such as 20 MB",
  },
  "aiAgent.attachmentOverAllowance": {
    message:
      "El fitxer necessita més tokens d'IA dels que us queden aquest mes. Adjunteu fitxers de text de fins a {limit} en total o espereu que els tokens es renovin el {date}.",
    description:
      "Reason a sent text file is refused because its message's text files need more AI tokens than are left this month, shown after '{fileName} could not be attached.'; {limit} is how much text still fits, such as 41 KB, and {date} is when the tokens renew, a date and time formatted in the app language",
  },
  "aiAgent.attachmentOverAllowanceNoneFits": {
    message:
      "El fitxer necessita més tokens d'IA dels que us queden aquest mes. Envieu la pregunta sense el fitxer o espereu que els tokens es renovin el {date}.",
    description:
      "Same refusal as aiAgent.attachmentOverAllowance when so few AI tokens are left that no text file fits; {date} is when they renew, a date and time formatted in the app language",
  },
  "aiAgent.attachmentUndecodable": {
    message:
      "La codificació del text del fitxer no es pot llegir. Deseu el fitxer com a UTF-8 i torneu a adjuntar-lo.",
    description:
      "Reason a sent text file, such as a CSV saved as Shift_JIS, is refused because its encoding cannot be decoded, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.scrollToBottom": {
    message: "Desplaçar-se al final",
    description: "Aria label for the scroll to bottom button in the chat",
  },
  "aiAgent.attachment": {
    message: "fitxer adjunt",
    description: "Fallback filename for an attachment",
  },
  "aiAgent.toolList": {
    message: "Llista",
    description: "Label for the list-files AI tool",
  },
  "aiAgent.toolRead": {
    message: "Llegir",
    description: "Label for the read-file AI tool",
  },
  "aiAgent.toolReadReceipt": {
    message: "Lectura del rebut",
    description: "Label for the AI tool that reads the details of a receipt",
  },
  "aiAgent.toolStopped": {
    message: "Aturat",
    description:
      "Activity status when an AI tool did not finish before the reply ended",
  },
  "aiAgent.checkingLedgerContext": {
    message: "Comprovació del context del llibre major",
    description: "Status while AI tools inspect a ledger",
  },
  "aiAgent.checkedFiles": {
    message: "S'han comprovat {count} fitxers",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.checkedFiles_one": {
    message: "S'ha comprovat {count} fitxer",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - singular form",
  },
  "aiAgent.checkedFiles_many": {
    message: "S'han comprovat {count} fitxers",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - form for large round counts such as millions",
  },
  "aiAgent.checkedFiles_other": {
    message: "S'han comprovat {count} fitxers",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - plural form",
  },
  "aiAgent.ranQueries": {
    message: "S'han executat {count} consultes",
    description:
      "Summary of queries run by AI tools - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.ranQueries_one": {
    message: "S'ha executat {count} consulta",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - singular form",
  },
  "aiAgent.ranQueries_many": {
    message: "S'han executat {count} consultes",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - form for large round counts such as millions",
  },
  "aiAgent.ranQueries_other": {
    message: "S'han executat {count} consultes",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - plural form",
  },
  "aiAgent.usedTools": {
    message: "S'han utilitzat {count} eines",
    description:
      "Summary of tools used by the AI - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.usedTools_one": {
    message: "S'ha utilitzat {count} eina",
    description:
      "Summary of tools used by the AI - interpolation: {count} - singular form",
  },
  "aiAgent.usedTools_many": {
    message: "S'han utilitzat {count} eines",
    description:
      "Summary of tools used by the AI - interpolation: {count} - form for large round counts such as millions",
  },
  "aiAgent.usedTools_other": {
    message: "S'han utilitzat {count} eines",
    description:
      "Summary of tools used by the AI - interpolation: {count} - plural form",
  },
  "aiAgent.unknownBlock": {
    message: "Bloc desconegut",
    description: "Fallback label for an unsupported AI message block",
  },
  "aiAgent.editApproval.preparingChanges": {
    message: "S'estan preparant els canvis...",
    description: "Status while AI file changes are prepared",
  },
  "aiAgent.editApproval.appliedOperations": {
    message: "S'han aplicat {count} operacions",
    description:
      "Success status for applied AI file operations - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.editApproval.appliedOperations_one": {
    message: "S'ha aplicat {count} operació",
    description:
      "Success status for applied AI file operations - interpolation: {count} - singular form",
  },
  "aiAgent.editApproval.appliedOperations_many": {
    message: "S'han aplicat {count} operacions",
    description:
      "Success status for applied AI file operations - interpolation: {count} - form for large round counts such as millions",
  },
  "aiAgent.editApproval.appliedOperations_other": {
    message: "S'han aplicat {count} operacions",
    description:
      "Success status for applied AI file operations - interpolation: {count} - plural form",
  },
  "aiAgent.editApproval.failed": {
    message: "L'edició ha fallat",
    description: "Fallback error for a failed AI file edit",
  },
  "aiAgent.starterPromptExpenses": {
    message: "Desglossar les despeses del mes passat",
    description: "Starter prompt chip asking about top recent expenses",
  },
  "aiAgent.starterPromptNetWorth": {
    message: "Resumeix la tendència del meu patrimoni net",
    description: "Starter prompt chip asking for a net worth summary",
  },
  "aiAgent.starterPromptAssets": {
    message: "Mostra la meva distribució actual d'actius",
    description: "Starter prompt chip asking for current asset allocation",
  },
  "aiAgent.starterPromptReview": {
    message: "Trobar assentaments sense categoria o inusuals",
    description:
      "Starter prompt chip asking to review uncategorized or unusual entries",
  },
  "aiAgent.attachFormatsHint": {
    message: "PDF, CSV o imatge de rebut",
    description:
      "Short hint beside the attach button showing supported file types",
  },
  "aiAgent.enterToSend": {
    message: "Enter per enviar",
    description: "Keyboard shortcut hint beside the send button",
  },
  "aiAgent.newChat": {
    message: "Nou xat",
    description: "Button label to reset and start a new AI agent conversation",
  },
  "aiAgent.generating": {
    message: "Generant…",
    description:
      "Short status label beside the stop button while a response is generating",
  },
  "aiAgent.replyCutOff": {
    message:
      "Aquesta resposta s’ha aturat abans d’acabar. Demaneu que continuï o feu una pregunta més concreta.",
    description:
      "Notice above the message box when the assistant's last reply ended early",
  },
  "aiAgent.tokensUsedUp": {
    message: "Heu esgotat els tokens d'IA d'aquest mes. Es renoven el {date}.",
    description:
      "Shown when the month's AI tokens stopped the assistant's reply between two steps, or refused the next message - interpolation: {date} is when they renew, a date and time formatted in the app language",
  },
  "aiAgent.tokensUsedUpNoDate": {
    message: "Heu esgotat els tokens d'IA d'aquest mes.",
    description:
      "Shown when the month's AI tokens stopped the assistant's reply or refused the next message, and when they renew is unknown",
  },
  "aiAgent.restorePrompt": {
    message: "Restaurar consulta",
    description:
      "Button label in error banner to copy the failed message back into the composer",
  },
};

export default caAiAgent;
