export interface TranslationEntry {
  message: string;
  description: string;
}

const koDocuments: Record<string, TranslationEntry> = {
  "page.documents.documents": {
    message: "문서",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "파일명",
    description: "Table column header for filename",
  },
  "page.documents.links": {
    message: "링크",
    description: "Table column header for links",
  },
  "page.documents.meta": {
    message: "메타",
    description: "Table column header for metadata",
  },
  "page.documents.noDocumentsFound": {
    message: "이 장부에서 문서를 찾을 수 없습니다.",
    description: "Empty state message for no documents",
  },
  "page.documents.noDocumentsFoundDescription": {
    message: "장부 파일에 문서를 추가하면 여기에 표시됩니다.",
    description: "Empty state description for no documents",
  },
  "page.documents.noDocumentsMatchFilters": {
    message: "현재 필터에 맞는 문서가 없습니다.",
    description:
      "Empty state title on the Documents page when the Time, Account or filter field in the header is set and no document matches",
  },
  "page.documents.noDocumentsMatchFiltersDescription": {
    message: "다른 문서를 보려면 필터를 변경하거나 지우세요.",
    description:
      "Empty state description on the Documents page under an active Time, Account or filter field",
  },
  "page.documents.tags": {
    message: "태그",
    description: "Table column header for tags",
  },
};

export default koDocuments;
