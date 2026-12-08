export interface TranslationEntry {
  message: string;
  description: string;
}

const skDocuments: Record<string, TranslationEntry> = {
  "page.documents.documents": {
    message: "Dokumenty",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "Názov súboru",
    description: "Table column header for filename",
  },
  "page.documents.links": {
    message: "Odkazy",
    description: "Table column header for links",
  },
  "page.documents.meta": {
    message: "Metadáta",
    description: "Table column header for metadata",
  },
  "page.documents.noDocumentsFound": {
    message: "V tejto knihe neboli nájdené žiadne dokumenty.",
    description: "Empty state message for no documents",
  },
  "page.documents.noDocumentsFoundDescription": {
    message:
      "Pridajte dokumenty do súborov vašej knihy, aby ste ich tu videli.",
    description: "Empty state description for no documents",
  },
  "page.documents.noDocumentsMatchFilters": {
    message: "Žiadne dokumenty nezodpovedajú vašim aktuálnym filtrom.",
    description:
      "Empty state title on the Documents page when the Time, Account or filter field in the header is set and no document matches",
  },
  "page.documents.noDocumentsMatchFiltersDescription": {
    message: "Zmeňte alebo vymažte filtre, aby ste videli ďalšie dokumenty.",
    description:
      "Empty state description on the Documents page under an active Time, Account or filter field",
  },
  "page.documents.tags": {
    message: "Štítky",
    description: "Table column header for tags",
  },
};

export default skDocuments;
