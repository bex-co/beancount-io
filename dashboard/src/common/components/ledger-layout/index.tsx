import { BillingStatusBanner } from "@/common/components/billing/billing-status-banner";
import { FailedRenewalBanner } from "@/common/components/billing/failed-renewal-banner";
import {
  useParams,
  useNavigate,
  useLocation,
  useRouter,
  useRouterState,
  trimPathRight,
  Outlet,
} from "@tanstack/react-router";
import { SidebarProvider } from "@/common/components/ui/sidebar.tsx";
import { SIDEBAR_ROW_DIRECTION } from "@/common/components/ui/sidebar-row";
import { ErrorBoundary } from "@/common/components/error-boundary";
import { RefreshFailedPrintNotice } from "@/common/components/refresh-failed-print-notice";
import { SkipToContentLink } from "@/common/components/skip-to-content";
import { MAIN_CONTENT_ID } from "@/common/lib/main-content";
import { parseLedgerFilterSearch } from "@/common/lib/ledger-search-params/parse";
import { destinationMatch } from "@/common/lib/router/destination-match";
import { filesWorkspaceLedger } from "@/common/lib/router/files-workspace-path";
import { ReportLoadingState } from "@/common/components/state-components";
import { LedgerLayoutError } from "./ledger-layout-error";
import { LedgerLayoutLoading } from "./ledger-layout-loading";
import { useQuery } from "@apollo/client/react";
import { GetLedgerDocument } from "@/graphql/definitions.ts";
import { LedgerSearchParamsProvider } from "@/common/providers/ledger-search-params-provider";
import { createLedgerId } from "@/common/lib/utils/encode.ts";
import { LedgerLayoutBackgroundQueries } from "./ledger-layout-background-queries";
import { LedgerProvider } from "@/common/providers/ledger-provider";
import { LedgerPrintAppearance } from "@/common/providers/theme-provider/ledger-print-appearance";
import { LedgerSidebar } from "./ledger-sidebar";
import { LimitRefusalReaderProvider } from "./limit-refusal-reader-provider";
import { cn } from "@/common/lib/utils/utils.ts";
import { LayoutHeader } from "./layout-header";
import { isReactNative } from "@/common/providers/react-native-bridge-provider/react-native-bridge";
import { useRefreshFailedToast } from "@/common/hooks/use-refresh-failed-toast";
import { memo, Suspense, useState } from "react";

const COMMIT_DETAIL_PATH = /\/commit\/[^/]+\/?$/i;

/**
 * The page under the header and sidebar, in its own Suspense boundary: React
 * hydrates and commits the ledger's header and sidebar first, so their
 * controls accept a click while the page's own tables and cards still hydrate
 * (w1/m51). Memoized, so a layout render does not reach the page while it is
 * still dehydrated.
 */
const LedgerPage = memo(function LedgerPage() {
  return (
    <Suspense fallback={<ReportLoadingState />}>
      <Outlet />
    </Suspense>
  );
});

/**
 * Ledger layout component
 * Provides consistent sidebar and header layout for all ledger pages
 */
export function LedgerLayout() {
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName",
  });
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const navigate = useNavigate();
  const location = useLocation();
  const router = useRouter();
  // Only hide an outlet whose data scope is changing. Local list/query URL
  // edits must preserve its input focus and in-flight work. Comparing matches
  // uses the same pathname encoding and also covers the first SSR navigation.
  const isRoutePending = useRouterState({
    select: (state) => {
      if (!state.isLoading) return false;
      const current = state.matches.at(-1);
      const next = destinationMatch(router, state.location);
      if (!current || !next) return true;
      // Choosing another commit in Version History keeps the workspace and
      // its loaded history pages; it shows its own pending detail (w4/246).
      if (
        current.routeId === next.routeId &&
        COMMIT_DETAIL_PATH.test(current.pathname) &&
        COMMIT_DETAIL_PATH.test(next.pathname)
      ) {
        return false;
      }
      // Opening another file or folder of the same ledger keeps the Files
      // workspace, its tree and its scroll; the editor pane shows that the
      // next one is loading.
      const filesLedger = filesWorkspaceLedger(current.pathname)?.toLowerCase();
      if (
        filesLedger !== undefined &&
        filesLedger === filesWorkspaceLedger(next.pathname)?.toLowerCase()
      ) {
        return false;
      }
      if (
        current.routeId !== next.routeId ||
        trimPathRight(current.pathname) !== trimPathRight(next.pathname)
      ) {
        return true;
      }
      const before = parseLedgerFilterSearch(current.search);
      const after = parseLedgerFilterSearch(next.search);
      return (
        before.account !== after.account ||
        before.filter !== after.filter ||
        before.time !== after.time
      );
    },
  });

  // The page on screen. The address is ahead of it while the next one loads,
  // and a page that failed would fail again if its error were cleared then.
  const shownPath = useRouterState({
    select: ({ matches }) => matches.at(-1)?.pathname,
  });

  const { data, previousData, error, refetch, loading } = useQuery(
    GetLedgerDocument,
    {
      variables: {
        ledgerId: ledgerId,
      },
      fetchPolicy: "cache-first",
    },
  );

  // A cache clear (a write, or Out of date → Refresh) refetches this query
  // with the old ledger still in `data`, and keeps it there if the refetch
  // fails. A page this layout already showed for the same ledger stays
  // mounted through both, so an unsaved file or BQL draft and the reader's
  // focus survive (w4/238, w4/m46); a failure is reported with Try again. A
  // first mount still waits for the access read (Smart Import / Upload
  // Receipt access), and a failed one still shows the error page. Apollo's
  // previousData is only reused for this same ledger.
  const ledgerKey = ledgerId.toLowerCase();
  const previousLedger = previousData?.getLedger;
  const currentLedger =
    data?.getLedger ??
    (previousLedger?.fullName.toLowerCase() === ledgerKey
      ? previousLedger
      : undefined);
  const [shownLedger, setShownLedger] = useState<string | null>(null);
  const [refresh, setRefresh] = useState<{ ledgerId: string }>();
  const keepShown = shownLedger === ledgerKey && currentLedger !== undefined;

  const handleRefresh = (completion: Promise<unknown>) => {
    const request = { ledgerId };
    setRefresh(request);
    void completion.then(() => {
      setRefresh((current) => (current === request ? undefined : current));
    });
  };

  const handleBackToDashboard = () => {
    void navigate({ to: "/ledger" });
  };

  const handleRetry = () => {
    void refetch();
  };
  useRefreshFailedToast(keepShown ? error : undefined, handleRetry, {
    stay: false,
  });

  const isCommitWorkspace = /\/(?:commits|commit\/[^/]+)\/?$/i.test(
    location.pathname,
  );
  // The Files workspace puts its tree beside the editor, so the sidebar rests
  // as its rail there and each pane scrolls on its own.
  const isFilesWorkspace = filesWorkspaceLedger(location.pathname) !== null;

  if (error && !keepShown) {
    return (
      <LedgerLayoutError
        onBackToDashboard={handleBackToDashboard}
        onRetry={handleRetry}
        error={error}
      />
    );
  }

  // If no data yet, show loading skeleton
  // This ensures server and client render the same thing during initial load
  if (!currentLedger || (loading && data?.getLedger && !keepShown)) {
    return <LedgerLayoutLoading />;
  }
  if (shownLedger !== ledgerKey) setShownLedger(ledgerKey);

  return (
    <LedgerProvider
      ledgerData={currentLedger}
      ledgerName={ledgerName}
      ledgerOwner={ledgerOwner}
    >
      <LedgerSearchParamsProvider>
        <LimitRefusalReaderProvider>
          <LedgerLayoutBackgroundQueries ledgerId={ledgerId} />
          <SidebarProvider data-ledger-layout="" railOnly={isFilesWorkspace}>
            <div
              className={cn(
                "flex h-(--visual-viewport-height,100vh) w-full",
                SIDEBAR_ROW_DIRECTION,
              )}
            >
              <SkipToContentLink />
              <LedgerSidebar
                ledgerId={ledgerId}
                currentPath={location.pathname}
              />
              <main
                aria-busy={
                  isRoutePending || refresh?.ledgerId === ledgerId || undefined
                }
                className="flex flex-1 flex-col min-w-0 w-full"
              >
                {!isReactNative() && (
                  <LayoutHeader ledgerId={ledgerId} onRefresh={handleRefresh} />
                )}
                <BillingStatusBanner />
                <FailedRenewalBanner />
                <div
                  id={MAIN_CONTENT_ID}
                  tabIndex={-1}
                  data-scroll-restoration-id="ledger-content"
                  className={cn(
                    "relative flex min-h-0 flex-1 flex-col outline-none has-[[data-disable-scroll-anchoring]]:[overflow-anchor:none]",
                    // Keep Journal focus below the pinned heading while retaining
                    // the ordinary scroll position for skip links and pagers.
                    "has-[[data-pinned-journal-heading]]:has-[.journal:focus-within]:scroll-pt-12",
                    isCommitWorkspace || isFilesWorkspace
                      ? "overflow-hidden"
                      : "overflow-auto",
                    // The viewport decides, from the first paint. One gutter
                    // for every ledger page: 16px on a phone, 24px wider.
                    // Pinned table headings offset by the same amounts.
                    "p-4 md:p-6",
                    "scroll-pb-(--toast-space)",
                  )}
                >
                  <RefreshFailedPrintNotice />
                  {/* A page ends above a toast that stays (ui/sonner.tsx).
                      Most are taller than this box, so the pane's own padding
                      would not come after them. */}
                  <div className="max-w-full flex-1 flex flex-col min-h-0 after:shrink-0 after:h-(--toast-space)">
                    {isRoutePending ? (
                      <ReportLoadingState />
                    ) : (
                      // Key by ledger so a switch never keeps the previous
                      // ledger's mounted page body under the new URL.
                      // A page that could not be loaded has LoadErrorPage. For
                      // one that fails otherwise, Try Again reruns its loader,
                      // not only this boundary (w4/264).
                      <ErrorBoundary
                        key={ledgerId}
                        resetKey={shownPath}
                        onRetry={() => router.invalidate()}
                      >
                        <LedgerPrintAppearance>
                          <LedgerPage />
                        </LedgerPrintAppearance>
                      </ErrorBoundary>
                    )}
                  </div>
                </div>
              </main>
            </div>
          </SidebarProvider>
        </LimitRefusalReaderProvider>
      </LedgerSearchParamsProvider>
    </LedgerProvider>
  );
}
