export interface TranslationEntry {
  message: string;
  description: string;
}

const nlAiAgent: Record<string, TranslationEntry> = {
  "aiAgent.title": {
    message: "Vraag Beancount.io",
    description: "Title for AI chat feature",
  },
  "aiAgent.placeholder": {
    message: "Vraag over je grootboek of voeg een bon of afschrift toe…",
    description: "Input placeholder text",
  },
  "aiAgent.readOnlyTitle": {
    message: "Alleen-lezen-agent",
    description: "Title of the agent permission notice",
  },
  "aiAgent.readOnlyDescription": {
    message:
      "Je kunt vragen stellen en bestanden analyseren. Voor wijzigingen is schrijftoegang nodig, maar ik kan ze voor je opstellen.",
    description: "Explanation shown when the agent cannot change the ledger",
  },
  "aiAgent.welcome": {
    message:
      "Hallo! Ik ben je Beancount AI-assistent, hier om je te helpen met je platte tekst boekhouden.\n\n" +
      "Ik kan:\n" +
      "• Beancount-syntaxis uitleggen en fouten debuggen\n" +
      "• Je begeleiden bij het schrijven van transacties, rekeningen en richtlijnen\n" +
      "• Boekhoudkundige en administratieve vragen beantwoorden\n" +
      "• Helpen met queries, rapporten en best practices\n\n" +
      "Wat wil je weten?",
    description: "Welcome message shown when chat loads",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "Vraag me iets over dit grootboek...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "Vragen",
    description: "Button text to submit quick question",
  },
  "aiAgent.stop": {
    message: "Stoppen",
    description: "Accessible name for stopping an in-progress AI response",
  },
  "aiAgent.stopped": {
    message: "Generatie gestopt",
    description: "Toast shown after the user stops an in-progress AI response",
  },
  "aiAgent.upgradeTitle": {
    message: "AI-tokens raken op",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message:
      "Deze maand gebruikte tokens ({used} van {max}). Stap over op een hoger abonnement voor meer tokens.",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "Upgraden",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "Premium",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "Groei",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "Organisatie",
    description: "Organization tier name",
  },
  "aiAgent.perMonth": {
    message: "/mnd",
    description: "Per month pricing suffix",
  },
  "aiAgent.tokensPerMonth": {
    message: "{count} tokens / maand",
    description: "Number of AI tokens included in a tier",
  },
  "aiAgent.popular": {
    message: "Populair",
    description: "Badge label for the most popular tier",
  },
  "aiAgent.editApproval.title": {
    message: "Bewerkingsverzoek",
    description: "Title for the file edit approval card",
  },
  "aiAgent.editApproval.approve": {
    message: "Goedkeuren",
    description: "Button to approve an AI file edit",
  },
  "aiAgent.editApproval.deny": {
    message: "Weigeren",
    description: "Button to deny an AI file edit",
  },
  "aiAgent.editApproval.approved": {
    message: "Goedgekeurd",
    description: "Badge shown after user approved the edit",
  },
  "aiAgent.editApproval.denied": {
    message: "Geweigerd",
    description: "Badge shown after user denied the edit",
  },
  "aiAgent.editApproval.newFile": {
    message: "Nieuw bestand",
    description: "Label in diff block when creating a new file",
  },
  "aiAgent.editApproval.replaceFile": {
    message: "Bestand vervangen",
    description: "Label in diff block when replacing an entire file",
  },
  "aiAgent.editApproval.deleteFile": {
    message: "Bestand verwijderen",
    description: "Label in diff block when deleting a file",
  },
  "aiAgent.receiptApproval.title": {
    message: "Bontransactie vastleggen",
    description: "Title of the receipt transaction approval card",
  },
  "aiAgent.receiptApproval.preparing": {
    message: "Transactie voorbereiden…",
    description: "Status while the receipt transaction is being prepared",
  },
  "aiAgent.receiptApproval.recorded": {
    message: "Transactie vastgelegd",
    description: "Status after the receipt transaction was recorded",
  },
  "aiAgent.receiptApproval.failed": {
    message: "Vastleggen van transactie mislukt",
    description: "Error when recording the receipt transaction failed",
  },
  "aiAgent.receiptApproval.date": {
    message: "Datum",
    description: "Label for the receipt transaction date",
  },
  "aiAgent.receiptApproval.payee": {
    message: "Begunstigde",
    description: "Label for the receipt transaction payee",
  },
  "aiAgent.receiptApproval.amount": {
    message: "Bedrag",
    description: "Label for the receipt transaction amount",
  },
  "aiAgent.receiptApproval.expense": {
    message: "Uitgave",
    description: "Label for the receipt expense account",
  },
  "aiAgent.receiptApproval.payment": {
    message: "Betaling",
    description: "Label for the receipt payment account",
  },
  "aiAgent.receiptApproval.description": {
    message: "Omschrijving",
    description:
      "Label for the receipt transaction's description (its narration in the ledger)",
  },
  "aiAgent.receiptApproval.document": {
    message: "Documentrekening",
    description: "Label for the account the receipt document is attached to",
  },
  "aiAgent.signInToAsk": {
    message: "Log in om vragen te stellen over dit grootboek.",
    description: "Notice beside the Ask composer for signed-out visitors",
  },
  "aiAgent.signInToAttach": {
    message:
      "Na het inloggen staat je vraag hier nog. Selecteer het bestand opnieuw als je terugkomt.",
    description: "Sign-in prompt when a visitor tries to attach a file",
  },
  "aiAgent.attachFile": {
    message: "Bestand bijvoegen",
    description: "Aria label for the attach file button in the chat input",
  },
  "aiAgent.removeAttachment": {
    message: "{fileName} verwijderen",
    description:
      "Aria label for removing a staged attachment; {fileName} is the attachment file name",
  },
  "aiAgent.attachmentUploadFailure": {
    message: "Kan ‘{fileName}’ niet bijvoegen. {reason}",
    description:
      "Visible and announced attachment failure with the file name and localized reason",
  },
  "aiAgent.attachmentUnreadable": {
    message:
      "Dit bestandstype kan niet worden gelezen. Voeg een PDF-, CSV-, OFX-, JPEG-, PNG-, GIF- of WebP-bestand bij. Sla een spreadsheet eerst op als CSV, of een afbeelding in een ander formaat als JPEG of PNG.",
    description:
      "Reason a file is refused, before upload or once sent, because the assistant cannot read its type, such as HEIC or Excel, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.attachmentTooLarge": {
    message:
      "Bijlagen mogen maximaal {limit} zijn. Exporteer een kortere periode, of sla de scan of foto op in een lagere resolutie.",
    description:
      "Reason a file is refused before upload because it is over the size limit, shown after '{fileName} could not be attached.'; {limit} is the formatted limit, such as 20 MB",
  },
  "aiAgent.attachmentGone": {
    message:
      "Het geüploade bestand is niet meer beschikbaar. Voeg het bestand opnieuw bij.",
    description:
      "Reason a sent file is refused because its upload was deleted or belongs to another account, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.attachmentsTooLarge": {
    message:
      "CSV-, OFX- en andere tekstbestanden in één bericht mogen samen maximaal {limit} zijn. Voeg minder bestanden bij of exporteer een kortere periode.",
    description:
      "Reason a sent file is refused because the text files of one message are over the size limit together, though each may be under it, shown after '{fileName} could not be attached.'; {limit} is the formatted limit, such as 20 MB",
  },
  "aiAgent.attachmentOverAllowance": {
    message:
      "Het bestand heeft meer AI-tokens nodig dan je deze maand nog over hebt. Voeg samen maximaal {limit} aan tekstbestanden bij of wacht tot je tokens op {date} worden vernieuwd.",
    description:
      "Reason a sent text file is refused because its message's text files need more AI tokens than are left this month, shown after '{fileName} could not be attached.'; {limit} is how much text still fits, such as 41 KB, and {date} is when the tokens renew, a date and time formatted in the app language",
  },
  "aiAgent.attachmentOverAllowanceNoneFits": {
    message:
      "Het bestand heeft meer AI-tokens nodig dan je deze maand nog over hebt. Stuur je vraag zonder het bestand of wacht tot je tokens op {date} worden vernieuwd.",
    description:
      "Same refusal as aiAgent.attachmentOverAllowance when so few AI tokens are left that no text file fits; {date} is when they renew, a date and time formatted in the app language",
  },
  "aiAgent.attachmentUndecodable": {
    message:
      "De tekstcodering van het bestand kan niet worden gelezen. Sla het bestand op als UTF-8 en voeg het opnieuw bij.",
    description:
      "Reason a sent text file, such as a CSV saved as Shift_JIS, is refused because its encoding cannot be decoded, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.scrollToBottom": {
    message: "Naar beneden scrollen",
    description: "Aria label for the scroll to bottom button in the chat",
  },
  "aiAgent.attachment": {
    message: "bijlage",
    description: "Fallback filename for an attachment",
  },
  "aiAgent.toolList": {
    message: "Lijst",
    description: "Label for the list-files AI tool",
  },
  "aiAgent.toolRead": {
    message: "Lezen",
    description: "Label for the read-file AI tool",
  },
  "aiAgent.toolReadReceipt": {
    message: "Bon lezen",
    description: "Label for the AI tool that reads the details of a receipt",
  },
  "aiAgent.toolStopped": {
    message: "Gestopt",
    description:
      "Activity status when an AI tool did not finish before the reply ended",
  },
  "aiAgent.checkingLedgerContext": {
    message: "Grootboekcontext controleren",
    description: "Status while AI tools inspect a ledger",
  },
  "aiAgent.checkedFiles": {
    message: "{count} bestanden gecontroleerd",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.checkedFiles_one": {
    message: "{count} bestand gecontroleerd",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - singular form",
  },
  "aiAgent.checkedFiles_other": {
    message: "{count} bestanden gecontroleerd",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - plural form",
  },
  "aiAgent.ranQueries": {
    message: "{count} zoekopdrachten uitgevoerd",
    description:
      "Summary of queries run by AI tools - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.ranQueries_one": {
    message: "{count} zoekopdracht uitgevoerd",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - singular form",
  },
  "aiAgent.ranQueries_other": {
    message: "{count} zoekopdrachten uitgevoerd",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - plural form",
  },
  "aiAgent.usedTools": {
    message: "{count} hulpmiddelen gebruikt",
    description:
      "Summary of tools used by the AI - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.usedTools_one": {
    message: "{count} hulpmiddel gebruikt",
    description:
      "Summary of tools used by the AI - interpolation: {count} - singular form",
  },
  "aiAgent.usedTools_other": {
    message: "{count} hulpmiddelen gebruikt",
    description:
      "Summary of tools used by the AI - interpolation: {count} - plural form",
  },
  "aiAgent.unknownBlock": {
    message: "Onbekend blok",
    description: "Fallback label for an unsupported AI message block",
  },
  "aiAgent.editApproval.preparingChanges": {
    message: "Wijzigingen voorbereiden…",
    description: "Status while AI file changes are prepared",
  },
  "aiAgent.editApproval.appliedOperations": {
    message: "{count} bewerkingen toegepast",
    description:
      "Success status for applied AI file operations - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.editApproval.appliedOperations_one": {
    message: "{count} bewerking toegepast",
    description:
      "Success status for applied AI file operations - interpolation: {count} - singular form",
  },
  "aiAgent.editApproval.appliedOperations_other": {
    message: "{count} bewerkingen toegepast",
    description:
      "Success status for applied AI file operations - interpolation: {count} - plural form",
  },
  "aiAgent.editApproval.failed": {
    message: "Bewerken mislukt",
    description: "Fallback error for a failed AI file edit",
  },
  "aiAgent.starterPromptExpenses": {
    message: "Uitgaven van vorige maand uitsplitsen",
    description: "Starter prompt chip asking about top recent expenses",
  },
  "aiAgent.starterPromptNetWorth": {
    message: "Vat de trend van mijn nettovermogen samen",
    description: "Starter prompt chip asking for a net worth summary",
  },
  "aiAgent.starterPromptAssets": {
    message: "Toon mijn huidige activaverdeling",
    description: "Starter prompt chip asking for current asset allocation",
  },
  "aiAgent.starterPromptReview": {
    message: "Ongecategoriseerde of ongebruikelijke boekingen vinden",
    description:
      "Starter prompt chip asking to review uncategorized or unusual entries",
  },
  "aiAgent.attachFormatsHint": {
    message: "PDF, CSV of bonafbeelding",
    description:
      "Short hint beside the attach button showing supported file types",
  },
  "aiAgent.enterToSend": {
    message: "Enter om te verzenden",
    description: "Keyboard shortcut hint beside the send button",
  },
  "aiAgent.newChat": {
    message: "Nieuwe chat",
    description: "Button label to reset and start a new AI agent conversation",
  },
  "aiAgent.generating": {
    message: "Genereren…",
    description:
      "Short status label beside the stop button while a response is generating",
  },
  "aiAgent.replyCutOff": {
    message:
      "Dit antwoord stopte voordat het klaar was. Vraag om verder te gaan of stel een gerichtere vraag.",
    description:
      "Notice above the message box when the assistant's last reply ended early",
  },
  "aiAgent.tokensUsedUp": {
    message:
      "Je hebt de AI-tokens van deze maand verbruikt. Ze worden op {date} vernieuwd.",
    description:
      "Shown when the month's AI tokens stopped the assistant's reply between two steps, or refused the next message - interpolation: {date} is when they renew, a date and time formatted in the app language",
  },
  "aiAgent.tokensUsedUpNoDate": {
    message: "Je hebt de AI-tokens van deze maand verbruikt.",
    description:
      "Shown when the month's AI tokens stopped the assistant's reply or refused the next message, and when they renew is unknown",
  },
  "aiAgent.restorePrompt": {
    message: "Vraag herstellen",
    description:
      "Button label in error banner to copy the failed message back into the composer",
  },
};

export default nlAiAgent;
