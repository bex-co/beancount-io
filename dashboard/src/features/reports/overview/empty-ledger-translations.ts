interface TranslationEntry {
  message: string;
  description: string;
}

const descriptions = {
  "page.overview.emptyLedgerTitle": "Title for writable empty-ledger setup",
  "page.overview.emptyLedgerDescription":
    "Description for writable empty-ledger setup",
  "page.overview.emptyLedgerReadOnlyTitle":
    "Title for a read-only empty ledger",
  "page.overview.emptyLedgerReadOnlyDescription":
    "Description for a read-only empty ledger",
  "page.overview.emptyLedgerOpenAccountStep":
    "First empty-ledger setup step title",
  "page.overview.emptyLedgerOpenAccountDescription":
    "First empty-ledger setup step description",
  "page.overview.emptyLedgerOpenAccountAction":
    "Action to open the account form",
  "page.overview.emptyLedgerAddEntryStep":
    "Second empty-ledger setup step title",
  "page.overview.emptyLedgerAddEntryDescription":
    "Second empty-ledger setup step description",
  "page.overview.emptyLedgerAddEntryAction":
    "Action to open the first-entry form",
  "page.overview.emptyLedgerEditFileAction":
    "Action to edit the configured ledger file",
  "page.overview.filteredEmptyTitle":
    "Title when Overview has no activity for the current filters",
  "page.overview.filteredEmptyDescription":
    "Description when Overview has no activity for the current filters",
} as const;

type EmptyLedgerTranslationKey = keyof typeof descriptions;
export function buildEmptyLedgerOverviewTranslations(
  messages: Record<EmptyLedgerTranslationKey, string>,
): Record<EmptyLedgerTranslationKey, TranslationEntry> {
  return Object.fromEntries(
    Object.entries(messages).map(([key, message]) => [
      key,
      { message, description: descriptions[key as EmptyLedgerTranslationKey] },
    ]),
  ) as Record<EmptyLedgerTranslationKey, TranslationEntry>;
}
