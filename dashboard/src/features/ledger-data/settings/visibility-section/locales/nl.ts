export interface TranslationEntry {
  message: string;
  description: string;
}

const nlVisibilitySection: Record<string, TranslationEntry> = {
  "page.settings.makePublicTitle": {
    message: "Dit grootboek openbaar maken?",
    description:
      "Title of the confirmation before a private ledger becomes public",
  },
  "page.settings.makePublicDescription": {
    message:
      "Iedereen met de link, en zoekmachines, kan dan de transacties, saldi, bestanden en volledige wijzigingsgeschiedenis van dit grootboek zien, inclusief elke eerdere versie van elk bestand en de naam en het e-mailadres van de auteur van elke wijziging.",
    description: "What becomes visible when a private ledger is made public",
  },
  "page.settings.makePublic": {
    message: "Openbaar maken",
    description: "Button that confirms making a private ledger public",
  },
  "page.settings.publicLedger": {
    message: "Openbaar grootboek",
    description: "Label when ledger is public",
  },
  "page.settings.publicLedgerDescription": {
    message:
      "Je grootboek is openbaar. Iedereen met de link kan het bekijken, ook de volledige wijzigingsgeschiedenis: elke eerdere versie van elk bestand en de naam en het e-mailadres van de auteur van elke wijziging.",
    description: "Description for public ledger state",
  },
  "page.settings.embedCode": {
    message: "Insluitcode",
    description: "Label for embed code field",
  },
  "page.settings.copied": {
    message: "Gekopieerd!",
    description: "Confirmation message when text is copied",
  },
  "page.settings.visibility": {
    message: "Zichtbaarheid",
    description: "Section title for visibility settings",
  },
  "page.settings.visibilityDescription": {
    message: "Bepaal wie toegang heeft tot je grootboek",
    description: "Description for visibility settings section",
  },
  "page.settings.sharingDescription": {
    message: "Deel je openbare grootboek met anderen",
    description: "Description for sharing settings section",
  },
  "page.settings.shareableUrl": {
    message: "Deelbare URL",
    description: "Label for shareable URL field",
  },
  "page.settings.sharing": {
    message: "Openbaar delen",
    description: "Subsection title for public sharing options",
  },
  "page.settings.privateLedgerDescription": {
    message:
      "Je grootboek is privé. Alleen jij en medewerkers hebben er toegang toe.",
    description: "Description for private ledger state",
  },
  "page.settings.privateLedger": {
    message: "Privé grootboek",
    description: "Label when ledger is private",
  },
  "page.settings.embedViewOnBeancount": {
    message: "Bekijken op Beancount.io",
    description:
      "Link label in the generated embed code pointing back to Beancount.io",
  },
  "page.settings.copyUrlFailed": {
    message: "Kopiëren van URL mislukt",
    description: "Toast when copying the shareable URL failed",
  },
  "page.settings.copyCodeFailed": {
    message: "Kopiëren van code mislukt",
    description: "Toast when copying the embed code failed",
  },
  "page.settings.copyShareableUrl": {
    message: "Deelbare URL kopiëren",
    description: "Accessible name for the button that copies the shareable URL",
  },
  "page.settings.copyEmbedCode": {
    message: "Insluitcode kopiëren",
    description: "Accessible name for the button that copies the embed code",
  },
  "page.settings.visibilityDescriptionReadOnly": {
    message:
      "Wie toegang heeft tot dit grootboek. Alleen beheerders van het grootboek kunnen dit wijzigen.",
    description:
      "Visibility section description shown to viewers who cannot change it",
  },
  "page.settings.publicLedgerDescriptionReadOnly": {
    message:
      "Dit grootboek is openbaar. Iedereen met de link kan het bekijken.",
    description:
      "Public ledger state described to viewers who cannot change it",
  },
  "page.settings.privateLedgerDescriptionReadOnly": {
    message:
      "Dit grootboek is privé. Alleen de eigenaar en medewerkers hebben toegang.",
    description:
      "Private ledger state described to viewers who cannot change it",
  },
};

export default nlVisibilitySection;
