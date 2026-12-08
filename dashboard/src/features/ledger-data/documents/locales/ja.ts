export interface TranslationEntry {
  message: string;
  description: string;
}

const jaDocuments: Record<string, TranslationEntry> = {
  "page.documents.documents": {
    message: "ドキュメント",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "ファイル名",
    description: "Table column header for filename",
  },
  "page.documents.links": {
    message: "リンク",
    description: "Table column header for links",
  },
  "page.documents.meta": {
    message: "メタ",
    description: "Table column header for metadata",
  },
  "page.documents.noDocumentsFound": {
    message: "この元帳にドキュメントが見つかりません。",
    description: "Empty state message for no documents",
  },
  "page.documents.noDocumentsFoundDescription": {
    message: "元帳ファイルにドキュメントを追加するとここに表示されます。",
    description: "Empty state description for no documents",
  },
  "page.documents.noDocumentsMatchFilters": {
    message: "現在のフィルターに一致するドキュメントがありません。",
    description:
      "Empty state title on the Documents page when the Time, Account or filter field in the header is set and no document matches",
  },
  "page.documents.noDocumentsMatchFiltersDescription": {
    message:
      "ほかのドキュメントを表示するには、フィルターを変更するかクリアしてください。",
    description:
      "Empty state description on the Documents page under an active Time, Account or filter field",
  },
  "page.documents.tags": {
    message: "タグ",
    description: "Table column header for tags",
  },
};

export default jaDocuments;
