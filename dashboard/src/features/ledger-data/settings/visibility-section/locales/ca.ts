export interface TranslationEntry {
  message: string;
  description: string;
}

const caVisibilitySection: Record<string, TranslationEntry> = {
  "page.settings.makePublicTitle": {
    message: "Voleu fer públic aquest llibre?",
    description:
      "Title of the confirmation before a private ledger becomes public",
  },
  "page.settings.makePublicDescription": {
    message:
      "Qualsevol persona amb l'enllaç, i els cercadors, podran veure les transaccions, els saldos, els fitxers i l'historial complet de canvis d'aquest llibre, incloent-hi cada versió anterior de cada fitxer i el nom i el correu electrònic de l'autor de cada canvi.",
    description: "What becomes visible when a private ledger is made public",
  },
  "page.settings.makePublic": {
    message: "Fes-lo públic",
    description: "Button that confirms making a private ledger public",
  },
  "page.settings.publicLedger": {
    message: "Llibre públic",
    description: "Label when ledger is public",
  },
  "page.settings.publicLedgerDescription": {
    message:
      "El vostre llibre és públic. Qualsevol persona amb l'enllaç pot veure'l, inclòs l'historial complet de canvis: cada versió anterior de cada fitxer i el nom i el correu electrònic de l'autor de cada canvi.",
    description: "Description for public ledger state",
  },
  "page.settings.embedCode": {
    message: "Codi d'incrustació",
    description: "Label for embed code field",
  },
  "page.settings.copied": {
    message: "Copiat!",
    description: "Confirmation message when text is copied",
  },
  "page.settings.visibility": {
    message: "Visibilitat",
    description: "Section title for visibility settings",
  },
  "page.settings.visibilityDescription": {
    message: "Controleu qui pot accedir al vostre llibre",
    description: "Description for visibility settings section",
  },
  "page.settings.sharingDescription": {
    message: "Compartiu el vostre llibre públic amb altres",
    description: "Description for sharing settings section",
  },
  "page.settings.shareableUrl": {
    message: "URL per compartir",
    description: "Label for shareable URL field",
  },
  "page.settings.sharing": {
    message: "Compartició pública",
    description: "Subsection title for public sharing options",
  },
  "page.settings.privateLedgerDescription": {
    message:
      "El vostre llibre és privat. Només vós i els col·laboradors podeu accedir-hi.",
    description: "Description for private ledger state",
  },
  "page.settings.privateLedger": {
    message: "Llibre privat",
    description: "Label when ledger is private",
  },
  "page.settings.embedViewOnBeancount": {
    message: "Mostra a Beancount.io",
    description:
      "Link label in the generated embed code pointing back to Beancount.io",
  },
  "page.settings.copyUrlFailed": {
    message: "No s'ha pogut copiar l'URL",
    description: "Toast when copying the shareable URL failed",
  },
  "page.settings.copyCodeFailed": {
    message: "No s'ha pogut copiar el codi",
    description: "Toast when copying the embed code failed",
  },
  "page.settings.copyShareableUrl": {
    message: "Copia l’URL compartible",
    description: "Accessible name for the button that copies the shareable URL",
  },
  "page.settings.copyEmbedCode": {
    message: "Copia el codi d’incrustació",
    description: "Accessible name for the button that copies the embed code",
  },
  "page.settings.visibilityDescriptionReadOnly": {
    message:
      "Qui pot accedir a aquest llibre. Només els administradors del llibre ho poden canviar.",
    description:
      "Visibility section description shown to viewers who cannot change it",
  },
  "page.settings.publicLedgerDescriptionReadOnly": {
    message:
      "Aquest llibre és públic. Qualsevol persona amb l'enllaç el pot veure.",
    description:
      "Public ledger state described to viewers who cannot change it",
  },
  "page.settings.privateLedgerDescriptionReadOnly": {
    message:
      "Aquest llibre és privat. Només el propietari i els col·laboradors hi poden accedir.",
    description:
      "Private ledger state described to viewers who cannot change it",
  },
};

export default caVisibilitySection;
