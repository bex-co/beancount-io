export interface TranslationEntry {
  message: string;
  description: string;
}

const ptDocuments: Record<string, TranslationEntry> = {
  "page.documents.documents": {
    message: "Documentos",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "Nome do arquivo",
    description: "Table column header for filename",
  },
  "page.documents.links": {
    message: "Vínculos",
    description: "Table column header for links",
  },
  "page.documents.meta": {
    message: "Meta",
    description: "Table column header for metadata",
  },
  "page.documents.noDocumentsFound": {
    message: "Nenhum documento encontrado neste livro-razão.",
    description: "Empty state message for no documents",
  },
  "page.documents.noDocumentsFoundDescription": {
    message:
      "Adicione documentos aos seus arquivos de livro-razão para vê-los aqui.",
    description: "Empty state description for no documents",
  },
  "page.documents.noDocumentsMatchFilters": {
    message: "Nenhum documento corresponde aos seus filtros atuais.",
    description:
      "Empty state title on the Documents page when the Time, Account or filter field in the header is set and no document matches",
  },
  "page.documents.noDocumentsMatchFiltersDescription": {
    message: "Altere ou limpe os filtros para ver outros documentos.",
    description:
      "Empty state description on the Documents page under an active Time, Account or filter field",
  },
  "page.documents.tags": {
    message: "Etiquetas",
    description: "Table column header for tags",
  },
};

export default ptDocuments;
