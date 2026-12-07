export interface TranslationEntry {
  message: string;
  description: string;
}

const caWelcomePage: Record<string, TranslationEntry> = {
  "page.welcome.createNewLedgerDescription": {
    message:
      "Creeu un llibre de Beancount nou per començar a gestionar les vostres finances.",
    description: "Description in create ledger dialog",
  },
  "page.welcome.createYourFirstLedger": {
    message: "Crea el vostre primer llibre",
    description: "Button text to create first ledger",
  },
  "page.welcome.ledgerCreatedSuccess": {
    message: "Llibre creat correctament",
    description: "Toast notification when ledger created",
  },
};

export default caWelcomePage;
