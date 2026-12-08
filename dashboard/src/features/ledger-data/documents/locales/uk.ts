export interface TranslationEntry {
  message: string;
  description: string;
}

const ukDocuments: Record<string, TranslationEntry> = {
  "page.documents.documents": {
    message: "Документи",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "Назва файлу",
    description: "Table column header for filename",
  },
  "page.documents.links": {
    message: "Посилання",
    description: "Table column header for links",
  },
  "page.documents.meta": {
    message: "Метадані",
    description: "Table column header for metadata",
  },
  "page.documents.noDocumentsFound": {
    message: "У цій книзі не знайдено документів.",
    description: "Empty state message for no documents",
  },
  "page.documents.noDocumentsFoundDescription": {
    message: "Додайте документи до файлів вашої книги, щоб побачити їх тут.",
    description: "Empty state description for no documents",
  },
  "page.documents.noDocumentsMatchFilters": {
    message: "Жоден документ не відповідає вашим поточним фільтрам.",
    description:
      "Empty state title on the Documents page when the Time, Account or filter field in the header is set and no document matches",
  },
  "page.documents.noDocumentsMatchFiltersDescription": {
    message: "Змініть або скиньте фільтри, щоб побачити інші документи.",
    description:
      "Empty state description on the Documents page under an active Time, Account or filter field",
  },
  "page.documents.tags": {
    message: "Теги",
    description: "Table column header for tags",
  },
};

export default ukDocuments;
