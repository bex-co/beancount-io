export interface TranslationEntry {
  message: string;
  description: string;
}

const faDocuments: Record<string, TranslationEntry> = {
  "page.documents.documents": {
    message: "اسناد",
    description: "Documents attached to ledger entries",
  },
  "page.documents.filename": {
    message: "نام فایل",
    description: "Table column header for filename",
  },
  "page.documents.links": {
    message: "پیوندها",
    description: "Table column header for links",
  },
  "page.documents.meta": {
    message: "فراداده",
    description: "Table column header for metadata",
  },
  "page.documents.noDocumentsFound": {
    message: "هیچ سندی در این دفتر یافت نشد.",
    description: "Empty state message for no documents",
  },
  "page.documents.noDocumentsFoundDescription": {
    message:
      "اسناد را به فایل‌های دفتر خود اضافه کنید تا اینجا نمایش داده شوند.",
    description: "Empty state description for no documents",
  },
  "page.documents.noDocumentsMatchFilters": {
    message: "هیچ سندی با فیلترهای فعلی شما مطابقت ندارد.",
    description:
      "Empty state title on the Documents page when the Time, Account or filter field in the header is set and no document matches",
  },
  "page.documents.noDocumentsMatchFiltersDescription": {
    message: "برای دیدن سندهای دیگر، فیلترها را تغییر دهید یا پاک کنید.",
    description:
      "Empty state description on the Documents page under an active Time, Account or filter field",
  },
  "page.documents.tags": {
    message: "برچسب‌ها",
    description: "Table column header for tags",
  },
};

export default faDocuments;
