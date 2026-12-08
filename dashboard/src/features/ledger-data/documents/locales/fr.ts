export interface TranslationEntry {
  message: string;
  description: string;
}

const frDocuments: Record<string, TranslationEntry> = {
  "page.documents.documents": {
    message: "Documents",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "Nom de fichier",
    description: "Table column header for filename",
  },
  "page.documents.links": {
    message: "Liens",
    description: "Table column header for links",
  },
  "page.documents.meta": {
    message: "Méta",
    description: "Table column header for metadata",
  },
  "page.documents.noDocumentsFound": {
    message: "Aucun document trouvé dans ce grand livre.",
    description: "Empty state message for no documents",
  },
  "page.documents.noDocumentsFoundDescription": {
    message:
      "Ajoutez des documents à vos fichiers de grand livre pour les voir ici.",
    description: "Empty state description for no documents",
  },
  "page.documents.noDocumentsMatchFilters": {
    message: "Aucun document ne correspond à vos filtres actuels.",
    description:
      "Empty state title on the Documents page when the Time, Account or filter field in the header is set and no document matches",
  },
  "page.documents.noDocumentsMatchFiltersDescription": {
    message: "Modifiez ou effacez les filtres pour voir d'autres documents.",
    description:
      "Empty state description on the Documents page under an active Time, Account or filter field",
  },
  "page.documents.tags": {
    message: "Étiquettes",
    description: "Table column header for tags",
  },
};

export default frDocuments;
