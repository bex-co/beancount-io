export interface TranslationEntry {
  message: string;
  description: string;
}

const esAiAgent: Record<string, TranslationEntry> = {
  "aiAgent.title": {
    message: "Pregunta a Beancount.io",
    description: "Title for AI chat feature",
  },
  "aiAgent.placeholder": {
    message: "Pregunta sobre tu libro contable o adjunta un recibo o extracto…",
    description: "Input placeholder text",
  },
  "aiAgent.readOnlyTitle": {
    message: "Agente de solo lectura",
    description: "Title of the agent permission notice",
  },
  "aiAgent.readOnlyDescription": {
    message:
      "Puedes hacer preguntas y analizar archivos. Los cambios requieren acceso de escritura, pero puedo prepararlos para ti.",
    description: "Explanation shown when the agent cannot change the ledger",
  },
  "aiAgent.welcome": {
    message:
      "¡Hola! Soy tu asistente de IA para Beancount, aquí para ayudarte con tu contabilidad de texto plano.\n\n" +
      "Puedo:\n" +
      "• Explicar la sintaxis de Beancount y depurar errores\n" +
      "• Guiarte en la escritura de transacciones, cuentas y directivas\n" +
      "• Responder preguntas de contabilidad y teneduría de libros\n" +
      "• Ayudar con consultas, informes y mejores prácticas\n\n" +
      "¿Qué te gustaría saber?",
    description: "Welcome message shown when chat loads",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "Pregúntame cualquier cosa sobre este libro mayor...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "Preguntar",
    description: "Button text to submit quick question",
  },
  "aiAgent.stop": {
    message: "Detener",
    description: "Accessible name for stopping an in-progress AI response",
  },
  "aiAgent.stopped": {
    message: "Generación detenida",
    description: "Toast shown after the user stops an in-progress AI response",
  },
  "aiAgent.upgradeTitle": {
    message: "Te quedan pocos tokens de IA",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message:
      "Tokens usados este mes ({used} de {max}). Cambia a un plan superior para obtener más.",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "Actualizar",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "Premium",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "Crecimiento",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "Organización",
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
    message: "Solicitud de edición",
    description: "Title for the file edit approval card",
  },
  "aiAgent.editApproval.approve": {
    message: "Aprobar",
    description: "Button to approve an AI file edit",
  },
  "aiAgent.editApproval.deny": {
    message: "Denegar",
    description: "Button to deny an AI file edit",
  },
  "aiAgent.editApproval.approved": {
    message: "Aprobado",
    description: "Badge shown after user approved the edit",
  },
  "aiAgent.editApproval.denied": {
    message: "Denegado",
    description: "Badge shown after user denied the edit",
  },
  "aiAgent.editApproval.newFile": {
    message: "Archivo nuevo",
    description: "Label in diff block when creating a new file",
  },
  "aiAgent.editApproval.replaceFile": {
    message: "Reemplazar archivo",
    description: "Label in diff block when replacing an entire file",
  },
  "aiAgent.editApproval.deleteFile": {
    message: "Eliminar archivo",
    description: "Label in diff block when deleting a file",
  },
  "aiAgent.receiptApproval.title": {
    message: "Registrar transacción del recibo",
    description: "Title of the receipt transaction approval card",
  },
  "aiAgent.receiptApproval.preparing": {
    message: "Preparando la transacción…",
    description: "Status while the receipt transaction is being prepared",
  },
  "aiAgent.receiptApproval.recorded": {
    message: "Transacción registrada",
    description: "Status after the receipt transaction was recorded",
  },
  "aiAgent.receiptApproval.failed": {
    message: "No se pudo registrar la transacción",
    description: "Error when recording the receipt transaction failed",
  },
  "aiAgent.receiptApproval.date": {
    message: "Fecha",
    description: "Label for the receipt transaction date",
  },
  "aiAgent.receiptApproval.payee": {
    message: "Beneficiario",
    description: "Label for the receipt transaction payee",
  },
  "aiAgent.receiptApproval.amount": {
    message: "Importe",
    description: "Label for the receipt transaction amount",
  },
  "aiAgent.receiptApproval.expense": {
    message: "Gasto",
    description: "Label for the receipt expense account",
  },
  "aiAgent.receiptApproval.payment": {
    message: "Pago",
    description: "Label for the receipt payment account",
  },
  "aiAgent.receiptApproval.description": {
    message: "Descripción",
    description:
      "Label for the receipt transaction's description (its narration in the ledger)",
  },
  "aiAgent.receiptApproval.document": {
    message: "Cuenta de documentos",
    description: "Label for the account the receipt document is attached to",
  },
  "aiAgent.signInToAsk": {
    message: "Inicia sesión para hacer preguntas sobre este libro contable.",
    description: "Notice beside the Ask composer for signed-out visitors",
  },
  "aiAgent.signInToAttach": {
    message:
      "Tu pregunta seguirá aquí cuando inicies sesión. Vuelve a seleccionar el archivo al regresar.",
    description: "Sign-in prompt when a visitor tries to attach a file",
  },
  "aiAgent.attachFile": {
    message: "Adjuntar archivo",
    description: "Aria label for the attach file button in the chat input",
  },
  "aiAgent.removeAttachment": {
    message: "Eliminar {fileName}",
    description:
      "Aria label for removing a staged attachment; {fileName} is the attachment file name",
  },
  "aiAgent.attachmentUploadFailure": {
    message: "No se ha podido adjuntar «{fileName}». {reason}",
    description:
      "Visible and announced attachment failure with the file name and localized reason",
  },
  "aiAgent.attachmentUnreadable": {
    message:
      "Este tipo de archivo no se puede leer. Adjunta un archivo PDF, CSV, OFX, JPEG, PNG, GIF o WebP. Antes, guarda la hoja de cálculo como CSV, o la imagen de otro formato como JPEG o PNG.",
    description:
      "Reason a file is refused, before upload or once sent, because the assistant cannot read its type, such as HEIC or Excel, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.attachmentTooLarge": {
    message:
      "Los archivos adjuntos pueden ocupar hasta {limit}. Exporta un rango de fechas más corto o guarda el escaneo o la foto con menor resolución.",
    description:
      "Reason a file is refused before upload because it is over the size limit, shown after '{fileName} could not be attached.'; {limit} is the formatted limit, such as 20 MB",
  },
  "aiAgent.attachmentGone": {
    message:
      "El archivo subido ya no está disponible. Vuelve a adjuntar el archivo.",
    description:
      "Reason a sent file is refused because its upload was deleted or belongs to another account, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.attachmentsTooLarge": {
    message:
      "Los archivos CSV, OFX y otros archivos de texto de un mismo mensaje pueden ocupar hasta {limit} en total. Adjunta menos archivos o exporta un rango de fechas más corto.",
    description:
      "Reason a sent file is refused because the text files of one message are over the size limit together, though each may be under it, shown after '{fileName} could not be attached.'; {limit} is the formatted limit, such as 20 MB",
  },
  "aiAgent.attachmentOverAllowance": {
    message:
      "El archivo necesita más tokens de IA de los que te quedan este mes. Adjunta archivos de texto de hasta {limit} en total o espera a que tus tokens se renueven el {date}.",
    description:
      "Reason a sent text file is refused because its message's text files need more AI tokens than are left this month, shown after '{fileName} could not be attached.'; {limit} is how much text still fits, such as 41 KB, and {date} is when the tokens renew, a date and time formatted in the app language",
  },
  "aiAgent.attachmentOverAllowanceNoneFits": {
    message:
      "El archivo necesita más tokens de IA de los que te quedan este mes. Envía tu pregunta sin él o espera a que tus tokens se renueven el {date}.",
    description:
      "Same refusal as aiAgent.attachmentOverAllowance when so few AI tokens are left that no text file fits; {date} is when they renew, a date and time formatted in the app language",
  },
  "aiAgent.attachmentUndecodable": {
    message:
      "No se puede leer la codificación del texto del archivo. Guarda el archivo como UTF-8 y vuelve a adjuntarlo.",
    description:
      "Reason a sent text file, such as a CSV saved as Shift_JIS, is refused because its encoding cannot be decoded, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.scrollToBottom": {
    message: "Desplazarse al final",
    description: "Aria label for the scroll to bottom button in the chat",
  },
  "aiAgent.attachment": {
    message: "archivo adjunto",
    description: "Fallback filename for an attachment",
  },
  "aiAgent.toolList": {
    message: "Lista",
    description: "Label for the list-files AI tool",
  },
  "aiAgent.toolRead": {
    message: "Leer",
    description: "Label for the read-file AI tool",
  },
  "aiAgent.toolReadReceipt": {
    message: "Leer recibo",
    description: "Label for the AI tool that reads the details of a receipt",
  },
  "aiAgent.toolStopped": {
    message: "Detenido",
    description:
      "Activity status when an AI tool did not finish before the reply ended",
  },
  "aiAgent.checkingLedgerContext": {
    message: "Comprobación del contexto del libro mayor",
    description: "Status while AI tools inspect a ledger",
  },
  "aiAgent.checkedFiles": {
    message: "{count} archivos revisados",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.checkedFiles_one": {
    message: "{count} archivo revisado",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - singular form",
  },
  "aiAgent.checkedFiles_many": {
    message: "{count} archivos revisados",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - form for large round counts such as millions",
  },
  "aiAgent.checkedFiles_other": {
    message: "{count} archivos revisados",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - plural form",
  },
  "aiAgent.ranQueries": {
    message: "{count} consultas ejecutadas",
    description:
      "Summary of queries run by AI tools - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.ranQueries_one": {
    message: "{count} consulta ejecutada",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - singular form",
  },
  "aiAgent.ranQueries_many": {
    message: "{count} consultas ejecutadas",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - form for large round counts such as millions",
  },
  "aiAgent.ranQueries_other": {
    message: "{count} consultas ejecutadas",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - plural form",
  },
  "aiAgent.usedTools": {
    message: "{count} herramientas usadas",
    description:
      "Summary of tools used by the AI - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.usedTools_one": {
    message: "{count} herramienta usada",
    description:
      "Summary of tools used by the AI - interpolation: {count} - singular form",
  },
  "aiAgent.usedTools_many": {
    message: "{count} herramientas usadas",
    description:
      "Summary of tools used by the AI - interpolation: {count} - form for large round counts such as millions",
  },
  "aiAgent.usedTools_other": {
    message: "{count} herramientas usadas",
    description:
      "Summary of tools used by the AI - interpolation: {count} - plural form",
  },
  "aiAgent.unknownBlock": {
    message: "Bloque desconocido",
    description: "Fallback label for an unsupported AI message block",
  },
  "aiAgent.editApproval.preparingChanges": {
    message: "Preparando cambios…",
    description: "Status while AI file changes are prepared",
  },
  "aiAgent.editApproval.appliedOperations": {
    message: "{count} operaciones aplicadas",
    description:
      "Success status for applied AI file operations - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.editApproval.appliedOperations_one": {
    message: "{count} operación aplicada",
    description:
      "Success status for applied AI file operations - interpolation: {count} - singular form",
  },
  "aiAgent.editApproval.appliedOperations_many": {
    message: "{count} operaciones aplicadas",
    description:
      "Success status for applied AI file operations - interpolation: {count} - form for large round counts such as millions",
  },
  "aiAgent.editApproval.appliedOperations_other": {
    message: "{count} operaciones aplicadas",
    description:
      "Success status for applied AI file operations - interpolation: {count} - plural form",
  },
  "aiAgent.editApproval.failed": {
    message: "Edición fallida",
    description: "Fallback error for a failed AI file edit",
  },
  "aiAgent.starterPromptExpenses": {
    message: "Desglosar los gastos del mes pasado",
    description: "Starter prompt chip asking about top recent expenses",
  },
  "aiAgent.starterPromptNetWorth": {
    message: "Resume la tendencia de mi patrimonio neto",
    description: "Starter prompt chip asking for a net worth summary",
  },
  "aiAgent.starterPromptAssets": {
    message: "Muestra mi distribución actual de activos",
    description: "Starter prompt chip asking for current asset allocation",
  },
  "aiAgent.starterPromptReview": {
    message: "Buscar asientos sin categoría o inusuales",
    description:
      "Starter prompt chip asking to review uncategorized or unusual entries",
  },
  "aiAgent.attachFormatsHint": {
    message: "PDF, CSV o imagen de recibo",
    description:
      "Short hint beside the attach button showing supported file types",
  },
  "aiAgent.enterToSend": {
    message: "Enter para enviar",
    description: "Keyboard shortcut hint beside the send button",
  },
  "aiAgent.newChat": {
    message: "Nuevo chat",
    description: "Button label to reset and start a new AI agent conversation",
  },
  "aiAgent.generating": {
    message: "Generando…",
    description:
      "Short status label beside the stop button while a response is generating",
  },
  "aiAgent.replyCutOff": {
    message:
      "Esta respuesta se detuvo antes de terminar. Pide que continúe o haz una pregunta más concreta.",
    description:
      "Notice above the message box when the assistant's last reply ended early",
  },
  "aiAgent.tokensUsedUp": {
    message: "Has usado los tokens de IA de este mes. Se renuevan el {date}.",
    description:
      "Shown when the month's AI tokens stopped the assistant's reply between two steps, or refused the next message - interpolation: {date} is when they renew, a date and time formatted in the app language",
  },
  "aiAgent.tokensUsedUpNoDate": {
    message: "Has usado los tokens de IA de este mes.",
    description:
      "Shown when the month's AI tokens stopped the assistant's reply or refused the next message, and when they renew is unknown",
  },
  "aiAgent.restorePrompt": {
    message: "Restaurar consulta",
    description:
      "Button label in error banner to copy the failed message back into the composer",
  },
};

export default esAiAgent;
