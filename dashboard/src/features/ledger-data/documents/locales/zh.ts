export interface TranslationEntry {
  message: string;
  description: string;
}

const zhDocuments: Record<string, TranslationEntry> = {
  "page.documents.documents": {
    message: "文档",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "文件名",
    description: "Table column header for filename",
  },
  "page.documents.links": {
    message: "链接",
    description: "Table column header for links",
  },
  "page.documents.meta": {
    message: "元数据",
    description: "Table column header for metadata",
  },
  "page.documents.noDocumentsFound": {
    message: "此账本中未找到文档。",
    description: "Empty state message for no documents",
  },
  "page.documents.noDocumentsFoundDescription": {
    message: "将文档添加到你的账本文件中以在此处查看。",
    description: "Empty state description for no documents",
  },
  "page.documents.noDocumentsMatchFilters": {
    message: "没有文档符合你当前的筛选条件。",
    description:
      "Empty state title on the Documents page when the Time, Account or filter field in the header is set and no document matches",
  },
  "page.documents.noDocumentsMatchFiltersDescription": {
    message: "更改或清除筛选条件以查看其他文档。",
    description:
      "Empty state description on the Documents page under an active Time, Account or filter field",
  },
  "page.documents.tags": {
    message: "标签",
    description: "Table column header for tags",
  },
};

export default zhDocuments;
