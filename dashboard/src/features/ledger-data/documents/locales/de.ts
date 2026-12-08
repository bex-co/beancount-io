export interface TranslationEntry {
  message: string;
  description: string;
}

const deDocuments: Record<string, TranslationEntry> = {
  "page.documents.documents": {
    message: "Dokumente",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "Dateiname",
    description: "Table column header for filename",
  },
  "page.documents.links": {
    message: "Links",
    description: "Table column header for links",
  },
  "page.documents.meta": {
    message: "Meta",
    description: "Table column header for metadata",
  },
  "page.documents.noDocumentsFound": {
    message: "Keine Dokumente in diesem Hauptbuch gefunden.",
    description: "Empty state message for no documents",
  },
  "page.documents.noDocumentsFoundDescription": {
    message:
      "Fügen Sie Dokumente zu Ihren Hauptbuchdateien hinzu, um sie hier zu sehen.",
    description: "Empty state description for no documents",
  },
  "page.documents.noDocumentsMatchFilters": {
    message: "Keine Dokumente entsprechen Ihren aktuellen Filtern.",
    description:
      "Empty state title on the Documents page when the Time, Account or filter field in the header is set and no document matches",
  },
  "page.documents.noDocumentsMatchFiltersDescription": {
    message:
      "Ändern oder entfernen Sie die Filter, um weitere Dokumente zu sehen.",
    description:
      "Empty state description on the Documents page under an active Time, Account or filter field",
  },
  "page.documents.tags": {
    message: "Tags",
    description: "Table column header for tags",
  },
};

export default deDocuments;
