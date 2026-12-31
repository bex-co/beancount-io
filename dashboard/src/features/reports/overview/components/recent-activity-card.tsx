import { lazy, Suspense, useMemo, useRef, useState } from "react";
import { ChevronRight, Plus } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/common/components/ui/button";
import { Card, CardContent } from "@/common/components/ui/card";
import { ReadErrorAction } from "@/common/components/read-error-action";
import { useTranslations } from "@/common/hooks/use-translations";
import { useReadFailure } from "@/common/hooks/use-read-failure";
import { getErrorMessageKey } from "@/common/lib/errors/error-message";
import {
  isJournalTransaction,
  type JournalDirectiveType,
} from "@/common/types/journal";
import type { JournalTableItem } from "@/features/journal/components/journal-table";
import { ErrorBoundary } from "@/common/components/error-boundary";
import { KeepServerMarkup } from "@/common/components/keep-server-markup";
import { RouteChunkError } from "@/common/root-route/route-chunk-error";
import { lazyComponent } from "@/common/lib/lazy-component";
import { NEW_TRANSACTION_ACTION_SEARCH } from "@/common/lib/ledger-action-search";
import { useRecentTransactions } from "../hooks/use-recent-transactions";
import { toLocalISODate } from "../lib/overview-utils";

// The Journal's rows are drawn by the server; their code (the Journal's
// table) hydrates them after the page around them, not before (w1/m51).
const journalTable = lazyComponent(
  () => import("@/features/journal/components/journal-table"),
  (module) => module.JournalTable,
);
const JournalTable = journalTable.Component;
void journalTable.load().catch(() => {});

const rowsPending = (
  <div className="space-y-1 px-5 py-4">
    {Array.from({ length: 5 }).map((_, index) => (
      <div key={index} className="h-14 animate-pulse rounded-lg bg-muted/60" />
    ))}
  </div>
);

const EntryContextDialog = lazy(async () => {
  const module =
    await import("@/features/journal/components/entry-context-dialog");
  return { default: module.EntryContextDialog };
});

export function RecentActivityCard({
  ledgerId,
  ledgerOwner,
  ledgerName,
  account,
  filter,
  time,
  today = toLocalISODate(new Date()),
  loadedToday,
  primaryCurrency,
  incomeRoot,
  expensesRoot,
  canWrite,
}: {
  ledgerId: string;
  ledgerOwner: string;
  ledgerName: string;
  account: string;
  filter: string;
  time: string;
  today?: string;
  /** The day the route loader read the newest transactions through. */
  loadedToday?: string;
  primaryCurrency: string;
  incomeRoot: string;
  expensesRoot: string;
  canWrite: boolean;
}) {
  const { t } = useTranslations();
  const [selectedEntry, setSelectedEntry] =
    useState<JournalDirectiveType | null>(null);
  const [isEntryOpen, setIsEntryOpen] = useState(false);
  const entryOpenerRef = useRef<HTMLElement | null>(null);
  const entryFallbackRef = useRef<HTMLElement | null>(null);
  const { data, loading, refetch, read } = useRecentTransactions({
    ledgerId,
    account,
    filter,
    time,
    today,
    loadedToday,
    fetchPolicy: "cache-and-network",
  });
  const { failure, retrying, retry } = useReadFailure([read], {
    empty: data?.getLedgerJournal.data.length === 0,
    scope: JSON.stringify([ledgerId, account, filter, time, today]),
  });

  // The Journal's own rows, so an entry reads here as it does there.
  const transactions = useMemo<JournalTableItem[]>(
    () =>
      ((data?.getLedgerJournal.data ?? []) as unknown as JournalDirectiveType[])
        .filter(isJournalTransaction)
        .map((directive) => ({ directive })),
    [data?.getLedgerJournal.data],
  );
  const money = useMemo(
    () => ({
      primaryCurrency,
      // Beancount's own root names where the ledger has not renamed them.
      incomeRoot: incomeRoot || "Income",
      expensesRoot: expensesRoot || "Expenses",
      accountFilter: account,
    }),
    [account, expensesRoot, incomeRoot, primaryCurrency],
  );

  return (
    <>
      <section
        ref={entryFallbackRef}
        tabIndex={-1}
        aria-labelledby="overview-recent-activity-heading"
        className="space-y-3 outline-none"
      >
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2
            id="overview-recent-activity-heading"
            className="text-xl font-semibold tracking-tight"
          >
            {t("page.overview.recentActivity")}
          </h2>
          <div className="flex items-center gap-2">
            {canWrite && (
              <Button asChild variant="outline" size="sm">
                <Link
                  to="/ledger/$ledgerOwner/$ledgerName/journal"
                  params={{ ledgerOwner, ledgerName }}
                  search={NEW_TRANSACTION_ACTION_SEARCH}
                >
                  <Plus className="size-4" />
                  {t("journal.newEntry")}
                </Link>
              </Button>
            )}
            <Button variant="ghost" size="sm" asChild>
              <Link
                to="/ledger/$ledgerOwner/$ledgerName/journal"
                params={{ ledgerOwner, ledgerName }}
              >
                {t("page.overview.viewAll")}
                <ChevronRight className="size-4 rtl:rotate-180" />
              </Link>
            </Button>
          </div>
        </div>

        {/* The section heading names this list; a card title repeating it
            ("Transactions") was a second heading for the same thing.
            Clipped to its corners without becoming a scroller, so the
            list's day headings stay pinned as the page scrolls. */}
        <Card className="gap-0 overflow-clip py-0">
          <CardContent className="px-0">
            {failure ? (
              <div
                className="px-6 py-10 text-center text-sm text-destructive"
                role="alert"
              >
                <p>
                  {t(
                    getErrorMessageKey(
                      failure,
                      "page.overview.recentActivityError",
                    ),
                  )}
                </p>
                <ReadErrorAction
                  error={failure}
                  onRetry={retry}
                  retrying={retrying}
                  className="mt-2"
                />
              </div>
            ) : loading && !data ? (
              rowsPending
            ) : transactions.length === 0 ? (
              <div className="px-6 py-12 text-center text-sm text-muted-foreground">
                {t("page.overview.noRecentActivity")}
              </div>
            ) : (
              <KeepServerMarkup pending={rowsPending}>
                <ErrorBoundary fallback={<RouteChunkError />}>
                  <JournalTable
                    layout="days"
                    money={money}
                    data={transactions}
                    showMetadata={false}
                    showPostings={false}
                    ledgerOwner={ledgerOwner}
                    ledgerName={ledgerName}
                    label={t("page.overview.recentActivity")}
                    onEntryClick={(entry, opener) => {
                      entryOpenerRef.current = opener;
                      setSelectedEntry(entry);
                      setIsEntryOpen(true);
                    }}
                  />
                </ErrorBoundary>
              </KeepServerMarkup>
            )}
          </CardContent>
        </Card>
      </section>

      <Suspense fallback={null}>
        {isEntryOpen && (
          <EntryContextDialog
            open={isEntryOpen}
            onOpenChange={setIsEntryOpen}
            entry={selectedEntry}
            ledgerId={ledgerId}
            returnFocusRef={entryOpenerRef}
            fallbackFocusRef={entryFallbackRef}
            onSuccess={() => void refetch()}
          />
        )}
      </Suspense>
    </>
  );
}
