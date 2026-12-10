import { createFileRoute } from "@tanstack/react-router";
import EntryPage from "@/features/journal/pages/entry-page";
import { createLedgerHead } from "@/common/lib/seo/ledger-head";
import { loadEntryRoute } from "@/features/journal/loaders/entry-loader";
import { LedgerEntityNotFound } from "@/common/components/ledger-layout/ledger-entity-not-found";

export const Route = createFileRoute(
  "/ledger/$ledgerOwner/$ledgerName/entry/$entryHash",
)({
  component: EntryPage,
  notFoundComponent: () => (
    <LedgerEntityNotFound
      headingKey="journal.entryNotFound"
      explanationKey="journal.entryLinkChanged"
      to="/ledger/$ledgerOwner/$ledgerName/journal"
      linkKey="journal.journal"
    />
  ),
  loader: loadEntryRoute,
  head: (args) => createLedgerHead(args, "ledgerEntry"),
});
