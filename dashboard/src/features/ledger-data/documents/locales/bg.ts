export interface TranslationEntry {
  message: string;
  description: string;
}

const bgDocuments: Record<string, TranslationEntry> = {
  "page.documents.documents": {
    message: "Документи",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "Име на файл",
    description: "Table column header for filename",
  },
  "page.documents.links": {
    message: "Връзки",
    description: "Table column header for links",
  },
  "page.documents.meta": {
    message: "Мета",
    description: "Table column header for metadata",
  },
  "page.documents.noDocumentsFound": {
    message: "Няма намерени документи в тази книга.",
    description: "Empty state message for no documents",
  },
  "page.documents.noDocumentsFoundDescription": {
    message:
      "Добавете документи към файловете на книгата, за да ги видите тук.",
    description: "Empty state description for no documents",
  },
  "page.documents.noDocumentsMatchFilters": {
    message: "Няма документи, които съответстват на текущите ви филтри.",
    description:
      "Empty state title on the Documents page when the Time, Account or filter field in the header is set and no document matches",
  },
  "page.documents.noDocumentsMatchFiltersDescription": {
    message: "Променете или изчистете филтрите, за да видите други документи.",
    description:
      "Empty state description on the Documents page under an active Time, Account or filter field",
  },
  "page.documents.tags": {
    message: "Етикети",
    description: "Table column header for tags",
  },
};

export default bgDocuments;
