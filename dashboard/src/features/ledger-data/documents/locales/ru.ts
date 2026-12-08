export interface TranslationEntry {
  message: string;
  description: string;
}

const ruDocuments: Record<string, TranslationEntry> = {
  "page.documents.documents": {
    message: "Документы",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "Имя файла",
    description: "Table column header for filename",
  },
  "page.documents.links": {
    message: "Ссылки",
    description: "Table column header for links",
  },
  "page.documents.meta": {
    message: "Мета",
    description: "Table column header for metadata",
  },
  "page.documents.noDocumentsFound": {
    message: "Документы в этой книге не найдены.",
    description: "Empty state message for no documents",
  },
  "page.documents.noDocumentsFoundDescription": {
    message: "Добавьте документы в файлы вашей книги, чтобы увидеть их здесь.",
    description: "Empty state description for no documents",
  },
  "page.documents.noDocumentsMatchFilters": {
    message: "Нет документов, соответствующих вашим текущим фильтрам.",
    description:
      "Empty state title on the Documents page when the Time, Account or filter field in the header is set and no document matches",
  },
  "page.documents.noDocumentsMatchFiltersDescription": {
    message: "Измените или сбросьте фильтры, чтобы увидеть другие документы.",
    description:
      "Empty state description on the Documents page under an active Time, Account or filter field",
  },
  "page.documents.tags": {
    message: "Теги",
    description: "Table column header for tags",
  },
};

export default ruDocuments;
