export interface TranslationEntry {
  message: string;
  description: string;
}

const skAiAgent: Record<string, TranslationEntry> = {
  "aiAgent.title": {
    message: "Opýtajte sa Beancount.io",
    description: "Title for AI chat feature",
  },
  "aiAgent.placeholder": {
    message:
      "Opýtajte sa na svoju účtovnú knihu alebo priložte doklad či výpis…",
    description: "Input placeholder text",
  },
  "aiAgent.readOnlyTitle": {
    message: "Agent iba na čítanie",
    description: "Title of the agent permission notice",
  },
  "aiAgent.readOnlyDescription": {
    message:
      "Môžete klásť otázky a analyzovať súbory. Zmeny vyžadujú právo na zápis, ale môžem ich pre vás pripraviť.",
    description: "Explanation shown when the agent cannot change the ledger",
  },
  "aiAgent.welcome": {
    message:
      "Ahoj! Som váš Beancount AI asistent, tu pomáham s vaším účtovníctvom v obyčajnom texte.\n\n" +
      "Môžem:\n" +
      "• Vysvetliť syntax Beancount a odladiť chyby\n" +
      "• Viesť vás písaním transakcií, účtov a direktív\n" +
      "• Odpovedať na otázky o účtovníctve a vedení kníh\n" +
      "• Pomôcť s dotazmi, správami a osvedčenými postupmi\n\n" +
      "Čo by ste chceli vedieť?",
    description: "Welcome message shown when chat loads",
  },
  "aiAgent.quickAskPlaceholder": {
    message: "Opýtajte sa ma čokoľvek o tejto knihe...",
    description: "Placeholder for quick ask input on overview page",
  },
  "aiAgent.ask": {
    message: "Opýtať sa",
    description: "Button text to submit quick question",
  },
  "aiAgent.stop": {
    message: "Zastaviť",
    description: "Accessible name for stopping an in-progress AI response",
  },
  "aiAgent.stopped": {
    message: "Generovanie zastavené",
    description: "Toast shown after the user stops an in-progress AI response",
  },
  "aiAgent.upgradeTitle": {
    message: "Zostáva vám málo tokenov AI",
    description: "Title for upgrade panel when near AI usage cap",
  },
  "aiAgent.upgradeDescription": {
    message:
      "Využitie tokenov tento mesiac ({used} z {max}). Ak potrebujete viac, prejdite na vyšší plán.",
    description: "Description for upgrade panel showing usage",
  },
  "aiAgent.upgradeCta": {
    message: "Inovovať",
    description: "Button text to upgrade plan",
  },
  "aiAgent.premiumTier": {
    message: "Prémium",
    description: "Premium tier name",
  },
  "aiAgent.growthTier": {
    message: "Rast",
    description: "Growth tier name",
  },
  "aiAgent.organizationTier": {
    message: "Organizácia",
    description: "Organization tier name",
  },
  "aiAgent.perMonth": {
    message: "/mes.",
    description: "Per month pricing suffix",
  },
  "aiAgent.tokensPerMonth": {
    message: "{count} tokenov / mesiac",
    description: "Number of AI tokens included in a tier",
  },
  "aiAgent.popular": {
    message: "Obľúbený",
    description: "Badge label for the most popular tier",
  },
  "aiAgent.editApproval.title": {
    message: "Žiadosť o úpravu",
    description: "Title for the file edit approval card",
  },
  "aiAgent.editApproval.approve": {
    message: "Schváliť",
    description: "Button to approve an AI file edit",
  },
  "aiAgent.editApproval.deny": {
    message: "Zamietnuť",
    description: "Button to deny an AI file edit",
  },
  "aiAgent.editApproval.approved": {
    message: "Schválené",
    description: "Badge shown after user approved the edit",
  },
  "aiAgent.editApproval.denied": {
    message: "Zamietnuté",
    description: "Badge shown after user denied the edit",
  },
  "aiAgent.editApproval.newFile": {
    message: "Nový súbor",
    description: "Label in diff block when creating a new file",
  },
  "aiAgent.editApproval.replaceFile": {
    message: "Nahradiť súbor",
    description: "Label in diff block when replacing an entire file",
  },
  "aiAgent.editApproval.deleteFile": {
    message: "Odstrániť súbor",
    description: "Label in diff block when deleting a file",
  },
  "aiAgent.receiptApproval.title": {
    message: "Zaznamenať transakciu z účtenky",
    description: "Title of the receipt transaction approval card",
  },
  "aiAgent.receiptApproval.preparing": {
    message: "Pripravuje sa transakcia…",
    description: "Status while the receipt transaction is being prepared",
  },
  "aiAgent.receiptApproval.recorded": {
    message: "Transakcia zaznamenaná",
    description: "Status after the receipt transaction was recorded",
  },
  "aiAgent.receiptApproval.failed": {
    message: "Transakciu sa nepodarilo zaznamenať",
    description: "Error when recording the receipt transaction failed",
  },
  "aiAgent.receiptApproval.date": {
    message: "Dátum",
    description: "Label for the receipt transaction date",
  },
  "aiAgent.receiptApproval.payee": {
    message: "Príjemca",
    description: "Label for the receipt transaction payee",
  },
  "aiAgent.receiptApproval.amount": {
    message: "Suma",
    description: "Label for the receipt transaction amount",
  },
  "aiAgent.receiptApproval.expense": {
    message: "Výdavok",
    description: "Label for the receipt expense account",
  },
  "aiAgent.receiptApproval.payment": {
    message: "Platba",
    description: "Label for the receipt payment account",
  },
  "aiAgent.receiptApproval.description": {
    message: "Popis",
    description:
      "Label for the receipt transaction's description (its narration in the ledger)",
  },
  "aiAgent.receiptApproval.document": {
    message: "Účet dokumentov",
    description: "Label for the account the receipt document is attached to",
  },
  "aiAgent.signInToAsk": {
    message: "Prihláste sa, ak chcete klásť otázky o tejto účtovnej knihe.",
    description: "Notice beside the Ask composer for signed-out visitors",
  },
  "aiAgent.signInToAttach": {
    message:
      "Po prihlásení tu vaša otázka zostane. Keď sa vrátite, vyberte súbor znova.",
    description: "Sign-in prompt when a visitor tries to attach a file",
  },
  "aiAgent.attachFile": {
    message: "Priložiť súbor",
    description: "Aria label for the attach file button in the chat input",
  },
  "aiAgent.removeAttachment": {
    message: "Odstrániť {fileName}",
    description:
      "Aria label for removing a staged attachment; {fileName} is the attachment file name",
  },
  "aiAgent.attachmentUploadFailure": {
    message: "Súbor „{fileName}“ sa nepodarilo priložiť. {reason}",
    description:
      "Visible and announced attachment failure with the file name and localized reason",
  },
  "aiAgent.attachmentUnreadable": {
    message:
      "Tento typ súboru sa nedá prečítať. Priložte súbor PDF, CSV, OFX, JPEG, PNG, GIF alebo WebP. Tabuľku najprv uložte ako CSV a obrázok v inom formáte ako JPEG alebo PNG.",
    description:
      "Reason a file is refused, before upload or once sent, because the assistant cannot read its type, such as HEIC or Excel, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.attachmentTooLarge": {
    message:
      "Prílohy môžu mať najviac {limit}. Exportujte kratšie obdobie alebo uložte sken či fotografiu v nižšom rozlíšení.",
    description:
      "Reason a file is refused before upload because it is over the size limit, shown after '{fileName} could not be attached.'; {limit} is the formatted limit, such as 20 MB",
  },
  "aiAgent.attachmentGone": {
    message: "Nahraný súbor už nie je dostupný. Priložte súbor znova.",
    description:
      "Reason a sent file is refused because its upload was deleted or belongs to another account, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.attachmentsTooLarge": {
    message:
      "Súbory CSV, OFX a ďalšie textové súbory v jednej správe môžu mať spolu najviac {limit}. Priložte menej súborov alebo exportujte kratšie obdobie.",
    description:
      "Reason a sent file is refused because the text files of one message are over the size limit together, though each may be under it, shown after '{fileName} could not be attached.'; {limit} is the formatted limit, such as 20 MB",
  },
  "aiAgent.attachmentOverAllowance": {
    message:
      "Súbor potrebuje viac AI tokenov, než vám tento mesiac zostáva. Priložte textové súbory spolu najviac {limit} alebo počkajte, kým sa vám tokeny {date} obnovia.",
    description:
      "Reason a sent text file is refused because its message's text files need more AI tokens than are left this month, shown after '{fileName} could not be attached.'; {limit} is how much text still fits, such as 41 KB, and {date} is when the tokens renew, a date and time formatted in the app language",
  },
  "aiAgent.attachmentOverAllowanceNoneFits": {
    message:
      "Súbor potrebuje viac AI tokenov, než vám tento mesiac zostáva. Pošlite otázku bez neho alebo počkajte, kým sa vám tokeny {date} obnovia.",
    description:
      "Same refusal as aiAgent.attachmentOverAllowance when so few AI tokens are left that no text file fits; {date} is when they renew, a date and time formatted in the app language",
  },
  "aiAgent.attachmentUndecodable": {
    message:
      "Kódovanie textu v súbore sa nedá prečítať. Uložte súbor ako UTF-8 a priložte ho znova.",
    description:
      "Reason a sent text file, such as a CSV saved as Shift_JIS, is refused because its encoding cannot be decoded, shown after '{fileName} could not be attached.'",
  },
  "aiAgent.scrollToBottom": {
    message: "Posunúť sa nadol",
    description: "Aria label for the scroll to bottom button in the chat",
  },
  "aiAgent.attachment": {
    message: "príloha",
    description: "Fallback filename for an attachment",
  },
  "aiAgent.toolList": {
    message: "Zoznam",
    description: "Label for the list-files AI tool",
  },
  "aiAgent.toolRead": {
    message: "Prečítajte si",
    description: "Label for the read-file AI tool",
  },
  "aiAgent.toolReadReceipt": {
    message: "Prečítať účtenku",
    description: "Label for the AI tool that reads the details of a receipt",
  },
  "aiAgent.toolStopped": {
    message: "Zastavené",
    description:
      "Activity status when an AI tool did not finish before the reply ended",
  },
  "aiAgent.checkingLedgerContext": {
    message: "Kontrola kontextu účtovnej knihy",
    description: "Status while AI tools inspect a ledger",
  },
  "aiAgent.checkedFiles": {
    message: "Skontrolovaných {count} súborov",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.checkedFiles_one": {
    message: "Skontrolovaný {count} súbor",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - singular form",
  },
  "aiAgent.checkedFiles_few": {
    message: "Skontrolované {count} súbory",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - form for counts like 2-4",
  },
  "aiAgent.checkedFiles_many": {
    message: "Skontrolovaného {count} súboru",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - form for fractional counts",
  },
  "aiAgent.checkedFiles_other": {
    message: "Skontrolovaných {count} súborov",
    description:
      "Summary of files inspected by AI tools - interpolation: {count} - form for counts like 0 and 5 or more",
  },
  "aiAgent.ranQueries": {
    message: "Spustených {count} dopytov",
    description:
      "Summary of queries run by AI tools - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.ranQueries_one": {
    message: "Spustený {count} dopyt",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - singular form",
  },
  "aiAgent.ranQueries_few": {
    message: "Spustené {count} dopyty",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - form for counts like 2-4",
  },
  "aiAgent.ranQueries_many": {
    message: "Spusteného {count} dopytu",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - form for fractional counts",
  },
  "aiAgent.ranQueries_other": {
    message: "Spustených {count} dopytov",
    description:
      "Summary of queries run by AI tools - interpolation: {count} - form for counts like 0 and 5 or more",
  },
  "aiAgent.usedTools": {
    message: "Použitých {count} nástrojov",
    description:
      "Summary of tools used by the AI - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.usedTools_one": {
    message: "Použitý {count} nástroj",
    description:
      "Summary of tools used by the AI - interpolation: {count} - singular form",
  },
  "aiAgent.usedTools_few": {
    message: "Použité {count} nástroje",
    description:
      "Summary of tools used by the AI - interpolation: {count} - form for counts like 2-4",
  },
  "aiAgent.usedTools_many": {
    message: "Použitého {count} nástroja",
    description:
      "Summary of tools used by the AI - interpolation: {count} - form for fractional counts",
  },
  "aiAgent.usedTools_other": {
    message: "Použitých {count} nástrojov",
    description:
      "Summary of tools used by the AI - interpolation: {count} - form for counts like 0 and 5 or more",
  },
  "aiAgent.unknownBlock": {
    message: "Neznámy blok",
    description: "Fallback label for an unsupported AI message block",
  },
  "aiAgent.editApproval.preparingChanges": {
    message: "Pripravujú sa zmeny…",
    description: "Status while AI file changes are prepared",
  },
  "aiAgent.editApproval.appliedOperations": {
    message: "Použitých {count} operácií",
    description:
      "Success status for applied AI file operations - interpolation: {count} (base key for pluralization)",
  },
  "aiAgent.editApproval.appliedOperations_one": {
    message: "Použitá {count} operácia",
    description:
      "Success status for applied AI file operations - interpolation: {count} - singular form",
  },
  "aiAgent.editApproval.appliedOperations_few": {
    message: "Použité {count} operácie",
    description:
      "Success status for applied AI file operations - interpolation: {count} - form for counts like 2-4",
  },
  "aiAgent.editApproval.appliedOperations_many": {
    message: "Použitej {count} operácie",
    description:
      "Success status for applied AI file operations - interpolation: {count} - form for fractional counts",
  },
  "aiAgent.editApproval.appliedOperations_other": {
    message: "Použitých {count} operácií",
    description:
      "Success status for applied AI file operations - interpolation: {count} - form for counts like 0 and 5 or more",
  },
  "aiAgent.editApproval.failed": {
    message: "Úprava zlyhala",
    description: "Fallback error for a failed AI file edit",
  },
  "aiAgent.starterPromptExpenses": {
    message: "Rozpísať výdavky za minulý mesiac",
    description: "Starter prompt chip asking about top recent expenses",
  },
  "aiAgent.starterPromptNetWorth": {
    message: "Zhrň vývoj môjho čistého imania",
    description: "Starter prompt chip asking for a net worth summary",
  },
  "aiAgent.starterPromptAssets": {
    message: "Zobraz moje aktuálne rozloženie aktív",
    description: "Starter prompt chip asking for current asset allocation",
  },
  "aiAgent.starterPromptReview": {
    message: "Nájsť nezaradené alebo nezvyčajné položky",
    description:
      "Starter prompt chip asking to review uncategorized or unusual entries",
  },
  "aiAgent.attachFormatsHint": {
    message: "PDF, CSV alebo fotografia dokladu",
    description:
      "Short hint beside the attach button showing supported file types",
  },
  "aiAgent.enterToSend": {
    message: "Enter na odoslanie",
    description: "Keyboard shortcut hint beside the send button",
  },
  "aiAgent.newChat": {
    message: "Nový čet",
    description: "Button label to reset and start a new AI agent conversation",
  },
  "aiAgent.generating": {
    message: "Generuje sa…",
    description:
      "Short status label beside the stop button while a response is generating",
  },
  "aiAgent.replyCutOff": {
    message:
      "Táto odpoveď sa zastavila skôr, než bola dokončená. Požiadajte o pokračovanie alebo položte konkrétnejšiu otázku.",
    description:
      "Notice above the message box when the assistant's last reply ended early",
  },
  "aiAgent.tokensUsedUp": {
    message: "Minuli ste AI tokeny na tento mesiac. Obnovia sa {date}.",
    description:
      "Shown when the month's AI tokens stopped the assistant's reply between two steps, or refused the next message - interpolation: {date} is when they renew, a date and time formatted in the app language",
  },
  "aiAgent.tokensUsedUpNoDate": {
    message: "Minuli ste AI tokeny na tento mesiac.",
    description:
      "Shown when the month's AI tokens stopped the assistant's reply or refused the next message, and when they renew is unknown",
  },
  "aiAgent.restorePrompt": {
    message: "Obnoviť otázku",
    description:
      "Button label in error banner to copy the failed message back into the composer",
  },
};

export default skAiAgent;
