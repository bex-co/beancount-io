import { createFileRoute } from "@tanstack/react-router";
import CommitDetailPage from "@/features/git/commits/pages/commit-detail-page";
import { createLedgerHead } from "@/common/lib/seo/ledger-head";
import { loadCommitRoute } from "@/features/git/commits/loaders/commit-loader";
import { LedgerEntityNotFound } from "@/common/components/ledger-layout/ledger-entity-not-found";

export const Route = createFileRoute(
  "/ledger/$ledgerOwner/$ledgerName/commit/$commitSha",
)({
  component: CommitDetailPage,
  notFoundComponent: () => (
    <LedgerEntityNotFound
      headingKey="commits.notFound"
      to="/ledger/$ledgerOwner/$ledgerName/commits"
      linkKey="commits.versionHistory"
    />
  ),
  loader: loadCommitRoute,
  head: (args) => createLedgerHead(args, "ledgerCommit"),
});
