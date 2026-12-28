import { createFileRoute } from "@tanstack/react-router";
import PRReviewPage from "@/features/git/pull-requests/pages/pr-review-page";
import { createLedgerHead } from "@/common/lib/seo/ledger-head";
import { denyFramingHeaders } from "@/common/lib/http/frame-headers";
import { loadPullRequestRoute } from "@/features/git/pull-requests/loaders/pull-request-loader";
import { LedgerEntityNotFound } from "@/common/components/ledger-layout/ledger-entity-not-found";

export const Route = createFileRoute(
  "/ledger/$ledgerOwner/$ledgerName/pull/$prNumber",
)({
  component: PRReviewPage,
  notFoundComponent: () => (
    <LedgerEntityNotFound
      headingKey="pullRequests.prNotFound"
      to="/ledger/$ledgerOwner/$ledgerName/commits"
      linkKey="commits.versionHistory"
    />
  ),
  loader: loadPullRequestRoute,
  head: (args) => createLedgerHead(args, "ledgerPullRequest"),
  headers: denyFramingHeaders,
});
