import "../english";
import { RelatedLinks } from "@/common/components/related-links";
import { LedgerPage, LedgerPageHeading } from "@/common/components/ledger-page";
import { useQuery } from "@apollo/client/react";
import {
  GetLedgerAttributesDocument,
  GetLedgerJournalDocument,
} from "@/graphql/definitions";
import {
  Link,
  useParams,
  ClientOnly,
  useNavigate,
  useSearch,
} from "@tanstack/react-router";
import {
  JournalTable,
  type JournalTableItem,
} from "@/features/journal/components/journal-table";
import {
  DirectiveType,
  type JournalDirectiveType,
} from "@/common/types/journal";
import { Button } from "@/common/components/ui/button";
import {
  ArrowRight,
  CalendarDays,
  ListFilter,
  Plus,
  Scale,
  WalletCards,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import {
  useEffect,
  useEffectEvent,
  useState,
  useMemo,
  useRef,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import {
  includeDirectiveTypes,
  useJournalFilterState,
} from "@/features/journal/hooks/use-journal-filter-state";
import { useJournalMoney } from "@/features/journal/hooks/use-journal-money";
import { useLedgerSearchParams } from "@/common/providers/ledger-search-params-provider";
import { clearLedgerFilters } from "@/common/lib/ledger-search-params/clear";
import { makeAccountMatcher } from "@/common/lib/beancount/transaction-summary";
import { readTimeFilter } from "@/common/lib/fava-options/time-filter";
import { useFiscalYearEnd } from "@/common/hooks/use-fiscal-year-end";
import { NewDirectiveDialog } from "@/features/journal/components/new-directive-dialog";
import { EntryContextDialog } from "@/features/journal/components/entry-context-dialog";
import { ExportJournalButton } from "@/features/journal/components/export-journal-button";
import { JournalFilters } from "@/features/journal/components/journal-filters";
import { JournalPagination } from "@/features/journal/components/journal-pagination";
import {
  JournalLoadingState,
  JournalErrorState,
  JournalEmptyState,
} from "@/features/journal/components/journal-states";
import { createLedgerId } from "@/common/lib/utils/encode";
import { accountReportPredicate } from "@/common/lib/navigation/account-report";
import { cn } from "@/common/lib/utils/utils";
import { getErrorMessageKey } from "@/common/lib/errors/error-message";
import {
  isPagePending,
  useOptionalRead,
  useReadFailure,
} from "@/common/hooks/use-read-failure";
import { useTranslations } from "@/common/hooks/use-translations";
import { Authenticated } from "@/common/components/authenticated";
import { useLedger } from "@/common/providers/ledger-provider";
import { useLedgerPermission } from "@/common/hooks/use-ledger-permission";
import {
  JOURNAL_MAX_OFFSET,
  NEW_ENTRY_ACTION,
  NEW_TRANSACTION_ACTION_SEARCH,
  toDirectiveType,
  type JournalDirectiveAction,
} from "@/common/lib/ledger-action-search";
import { normalizeListSearchOffset } from "@/common/lib/list-search-params";
import { useFormatCount } from "@/common/hooks/use-format-count";

const MARKED_ENTRY_TYPES = [DirectiveType.DOCUMENT, DirectiveType.NOTE];

const JournalContent = () => {
  const { t, i18n } = useTranslations();
  const formatCount = useFormatCount();
  const fiscalYearEnd = useFiscalYearEnd();
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/journal",
  });
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const ledgerSearchParams = useLedgerSearchParams();
  const actionSearch = useSearch({
    from: "/ledger/$ledgerOwner/$ledgerName/journal",
  });
  const navigate = useNavigate({
    from: "/ledger/$ledgerOwner/$ledgerName/journal",
  });
  const { canWrite } = useLedgerPermission();
  const money = useJournalMoney(ledgerSearchParams.searchParams.account);

  // Filter state — persisted per ledger in localStorage. The keys carry the
  // ledger id so one ledger's selections never hide another's entries; the
  // page remounts per ledger (see `key` below) because the hook reads its key
  // only on mount.
  const {
    selectedDirectiveTypes: storedDirectiveTypes,
    setSelectedDirectiveTypes,
    selectedTransactionSubtypes,
    setSelectedTransactionSubtypes,
    selectedDocumentSubtypes,
    setSelectedDocumentSubtypes,
    selectedCustomSubtypes,
    setSelectedCustomSubtypes,
    showMetadata,
    setShowMetadata,
    showPostings,
    setShowPostings,
    density,
    setDensity,
  } = useJournalFilterState(`journal.${ledgerId}`);

  const showMarkedEntries = actionSearch.showMarkedEntries === true;
  // Re-coerced, as the offset is below: the API refuses a kind it does not know.
  const showEntryType = toDirectiveType(actionSearch.showEntryType);
  const requestsTypes = showMarkedEntries || showEntryType !== undefined;
  const selectedDirectiveTypes = useMemo(
    () =>
      includeDirectiveTypes(storedDirectiveTypes, [
        ...(showMarkedEntries ? MARKED_ENTRY_TYPES : []),
        ...(showEntryType ? [showEntryType] : []),
      ]),
    [showMarkedEntries, showEntryType, storedDirectiveTypes],
  );

  const applyRequestedTypes = useEffectEvent(() => {
    if (selectedDirectiveTypes !== storedDirectiveTypes) {
      setSelectedDirectiveTypes(selectedDirectiveTypes);
    }
    // Consume the request so a later picker change survives a reload.
    void navigate({
      to: "/ledger/$ledgerOwner/$ledgerName/journal",
      params: { ledgerOwner, ledgerName },
      search: (previous) => ({
        ...previous,
        showMarkedEntries: undefined,
        showEntryType: undefined,
        offset: undefined,
      }),
      replace: true,
      ignoreBlocker: true,
    });
  });

  useEffect(() => {
    if (requestsTypes) applyRequestedTypes();
  }, [requestsTypes]);

  const filterKey = useMemo(
    () =>
      JSON.stringify({
        directiveTypes: selectedDirectiveTypes,
        transactionSubtypes: selectedTransactionSubtypes,
        documentSubtypes: selectedDocumentSubtypes,
        customSubtypes: selectedCustomSubtypes,
      }),
    [
      selectedDirectiveTypes,
      selectedTransactionSubtypes,
      selectedDocumentSubtypes,
      selectedCustomSubtypes,
    ],
  );

  const limit = 60;

  // Pagination lives in the route's validated search params so a drill-down
  // into an account (or a reload, or a shared link) plus browser Back returns
  // to the page the user was reading. Page moves replace the history entry, as
  // the shared ledger filters do, so Back leaves the journal rather than
  // walking back through every page visited. Local directive/subtype edits
  // reset below; shared filter edits reset atomically in their provider so
  // history and explicit links can restore both a scope and its page offset.
  // Re-coerced here: the router still surfaces raw URL values the route schema
  // omitted, so `?offset=-5` or `?offset=abc` must not reach the query.
  const searchOffset = requestsTypes
    ? 0
    : (normalizeListSearchOffset(actionSearch.offset, JOURNAL_MAX_OFFSET) ?? 0);
  const [appliedFilterKey, setAppliedFilterKey] = useState(filterKey);
  const offset = appliedFilterKey === filterKey ? searchOffset : 0;

  const replaceOffset = (newOffset: number) => {
    // Addressed explicitly rather than with `to: "."`. This also runs from the
    // new-directive dialog's success callback, after an awaited mutation, and
    // a relative write resolves its params against whatever navigation is
    // pending. If the reader has started toward /ledger or a profile by then,
    // this page's params are gone from that destination and the write lands on
    // /ledger/undefined/undefined/journal.
    void navigate({
      to: "/ledger/$ledgerOwner/$ledgerName/journal",
      params: { ledgerOwner, ledgerName },
      search: (previous) => ({
        ...previous,
        offset: newOffset > 0 ? newOffset : undefined,
      }),
      replace: true,
      // Every other search param stays, New Entry's included, so a page move
      // discards no draft: a save that keeps New Entry open on another tab's
      // draft can list its entry's kind and return to the first page without
      // asking (w5/1301).
      ignoreBlocker: true,
    });
  };

  const setOffset: Dispatch<SetStateAction<number>> = (value) => {
    replaceOffset(typeof value === "function" ? value(offset) : value);
  };

  // A late entry completion must not navigate this page back into view
  // after the reader has left it (w4/1078).
  const pageAliveRef = useRef(true);
  useEffect(() => {
    pageAliveRef.current = true;
    return () => {
      pageAliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (appliedFilterKey === filterKey) return;
    setAppliedFilterKey(filterKey);
    if (searchOffset !== 0) replaceOffset(0);
    // replaceOffset is re-created per render; the guard above runs it once per
    // filter change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appliedFilterKey, filterKey, searchOffset]);

  // State for entry context dialog
  const [isEntryContextDialogOpen, setIsEntryContextDialogOpen] =
    useState(false);
  const [selectedEntry, setSelectedEntry] =
    useState<JournalDirectiveType | null>(null);
  const entryOpenerRef = useRef<HTMLElement | null>(null);
  // The persistent toolbar New Entry link: every New Entry opener (toolbar,
  // sidebar, Overview, a bookmarked ?action=new-entry) returns focus here.
  const newEntryLinkRef = useRef<HTMLAnchorElement | null>(null);
  const entryFallbackRef = useRef<HTMLDivElement | null>(null);

  const newEntryAction = (placement: "toolbar" | "empty") => {
    const inToolbar = placement === "toolbar";
    return (
      <Button
        asChild
        size={inToolbar ? "default" : "sm"}
        className={cn(
          "pointer-coarse:h-11",
          inToolbar ? "flex items-center gap-2" : "mt-4",
        )}
      >
        <Link
          ref={inToolbar ? newEntryLinkRef : undefined}
          to="/ledger/$ledgerOwner/$ledgerName/journal"
          params={{ ledgerOwner, ledgerName }}
          search={(previous) => ({
            ...previous,
            ...NEW_TRANSACTION_ACTION_SEARCH,
          })}
        >
          <Plus className="h-4 w-4" aria-hidden />
          {t("journal.newEntry")}
        </Link>
      </Button>
    );
  };

  const read = useQuery(GetLedgerJournalDocument, {
    variables: {
      ledgerId: ledgerId,
      query: {
        directiveTypes:
          selectedDirectiveTypes.length > 0
            ? selectedDirectiveTypes
            : undefined,
        transactionSubtypes:
          selectedTransactionSubtypes.length > 0
            ? selectedTransactionSubtypes
            : undefined,
        documentSubtypes:
          selectedDocumentSubtypes.length > 0
            ? selectedDocumentSubtypes
            : undefined,
        customSubtypes:
          selectedCustomSubtypes.length > 0
            ? selectedCustomSubtypes
            : undefined,
        time: ledgerSearchParams.searchParams.time,
        filter: ledgerSearchParams.searchParams.filter,
        account: ledgerSearchParams.searchParams.account,
        offset,
        limit,
      },
    },
    fetchPolicy: "cache-and-network",
  });
  const { data, loading, error, refetch } = read;
  const noEntries = !data?.getLedgerJournal.data.length;
  const pending = isPagePending(read, noEntries);
  const { failure, retrying, retry } = useReadFailure([read], {
    empty: noEntries,
  });
  const accountFilterConfirmed = !loading && !error && !!data?.getLedgerJournal;
  const currentFilters = useRef({
    search: ledgerSearchParams.searchParams,
    accountFilterConfirmed,
  });
  useEffect(() => {
    const search = ledgerSearchParams.searchParams;
    const previous = currentFilters.current;
    currentFilters.current = {
      search,
      accountFilterConfirmed:
        accountFilterConfirmed ||
        (search.account === previous.search.account &&
          previous.accountFilterConfirmed),
    };
  }, [ledgerSearchParams.searchParams, accountFilterConfirmed]);

  // Type assertion for now - the data will be properly typed once GraphQL schema is updated
  const allJournalData = useMemo(
    () =>
      (data?.getLedgerJournal.data || []) as unknown as JournalDirectiveType[],
    [data?.getLedgerJournal.data],
  );

  // Transform JournalDirectiveType[] to JournalTableItem[]
  const journalTableData = useMemo<JournalTableItem[]>(
    () =>
      allJournalData.map((directive) => ({
        directive,
      })),
    [allJournalData],
  );

  const rawTotal = data?.getLedgerJournal.total;
  const total = typeof rawTotal === "number" ? rawTotal : 0;
  const paginationScope = JSON.stringify({
    ledgerId,
    filterKey,
    ...ledgerSearchParams.searchParams,
  });
  const [paginationSnapshot, setPaginationSnapshot] = useState({
    scope: paginationScope,
    total: 0,
  });
  if (
    !loading &&
    !error &&
    typeof rawTotal === "number" &&
    (paginationSnapshot.scope !== paginationScope ||
      paginationSnapshot.total !== rawTotal)
  ) {
    setPaginationSnapshot({ scope: paginationScope, total: rawTotal });
  }
  const paginationTotal =
    paginationSnapshot.scope === paginationScope ? paginationSnapshot.total : 0;
  const firstVisibleEntry = total === 0 ? 0 : Math.min(offset + 1, total);
  const lastVisibleEntry = Math.min(offset + journalTableData.length, total);

  // A URL may ask for a page past the end (stale link, deleted entries). Once
  // the real total is known, fall back to the last page instead of showing an
  // empty journal.
  useEffect(() => {
    if (
      loading ||
      error ||
      typeof rawTotal !== "number" ||
      offset === 0 ||
      offset < total
    )
      return;
    replaceOffset(Math.max(0, Math.floor((total - 1) / limit) * limit));
    // replaceOffset is re-created per render; the guard above makes this a
    // one-shot correction.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, error, rawTotal, offset, total]);

  return (
    <>
      <JournalHeading
        summary={
          // Unknown while it loads, and when the read failed: "0 entries"
          // would say the ledger is empty.
          (loading && total === 0) || failure
            ? undefined
            : t("journal.entryCount", {
                count: total,
                shown: formatCount(total),
              })
        }
        actions={
          <Authenticated>
            <div className="flex shrink-0 items-center gap-2">
              <ExportJournalButton
                ledgerId={ledgerId}
                account={ledgerSearchParams.searchParams.account}
                filter={ledgerSearchParams.searchParams.filter}
                time={ledgerSearchParams.searchParams.time}
              />
              {canWrite && newEntryAction("toolbar")}
            </div>
          </Authenticated>
        }
      />
      <div
        ref={entryFallbackRef}
        tabIndex={-1}
        // Clipped to its corners without becoming a scroller, so the list's
        // column and day headings can stay pinned as the page scrolls.
        className="overflow-clip rounded-xl border bg-card shadow-sm outline-none"
      >
        <div className="border-b bg-muted/20 px-2 py-2 sm:px-3">
          <JournalFilters
            selectedDirectiveTypes={selectedDirectiveTypes}
            onDirectiveTypesChange={setSelectedDirectiveTypes}
            selectedTransactionSubtypes={selectedTransactionSubtypes}
            onTransactionSubtypesChange={setSelectedTransactionSubtypes}
            selectedDocumentSubtypes={selectedDocumentSubtypes}
            onDocumentSubtypesChange={setSelectedDocumentSubtypes}
            selectedCustomSubtypes={selectedCustomSubtypes}
            onCustomSubtypesChange={setSelectedCustomSubtypes}
            showMetadata={showMetadata}
            onShowMetadataChange={setShowMetadata}
            showPostings={showPostings}
            onShowPostingsChange={setShowPostings}
            density={density}
            onDensityChange={setDensity}
          />
        </div>
        <JournalScope ledgerOwner={ledgerOwner} ledgerName={ledgerName} />

        {failure ? (
          <div>
            <JournalErrorState
              error={failure}
              message={
                // The server's own "try again later" sat above a Try Again
                // button; here, say what a failed read leaves untouched.
                getErrorMessageKey(failure) === "common.errors.internal"
                  ? t("journal.readFailedLedgerUnchanged")
                  : t(getErrorMessageKey(failure))
              }
              onRetry={retry}
              retrying={retrying}
            />
          </div>
        ) : pending ? (
          <JournalLoadingState density={density} />
        ) : noEntries ? (
          <JournalEmptyState
            action={canWrite && newEntryAction("empty")}
            onClearFilters={
              ledgerSearchParams.searchParams.time ||
              ledgerSearchParams.searchParams.account ||
              ledgerSearchParams.searchParams.filter
                ? () => clearLedgerFilters(ledgerSearchParams.setSearchParams)
                : undefined
            }
          />
        ) : (
          <JournalTable
            layout={density === "compact" ? "lines" : "days"}
            money={money}
            data={journalTableData}
            ledgerId={ledgerId}
            showMetadata={showMetadata}
            showPostings={showPostings}
            ledgerOwner={ledgerOwner}
            ledgerName={ledgerName}
            onEntryClick={(directive, opener) => {
              entryOpenerRef.current = opener;
              setSelectedEntry(directive);
              setIsEntryContextDialogOpen(true);
            }}
          />
        )}
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-x-4 gap-y-1 [&>div]:mt-0",
            // Nothing to page through: no strip left under the message.
            !pending && noEntries ? "p-0" : "border-t bg-muted/10 px-3 py-2",
          )}
        >
          {/* Where this page sits in the whole; the live region inside the
              pagination announces it. */}
          <span
            aria-hidden="true"
            className="text-xs text-muted-foreground tabular-nums"
          >
            {!failure && total > 0
              ? t("common.showingResultsRange", {
                  first: formatCount(firstVisibleEntry),
                  last: formatCount(lastVisibleEntry),
                  total: formatCount(total),
                })
              : ""}
          </span>
          <JournalPagination
            total={paginationTotal}
            limit={limit}
            offset={offset}
            setOffset={setOffset}
            loading={loading}
            resultCount={failure ? 0 : journalTableData.length}
            scopeKey={paginationScope}
            fallbackFocusRef={entryFallbackRef}
          />
        </div>
      </div>

      <NewDirectiveDialog
        returnFocusRef={newEntryLinkRef}
        open={canWrite && actionSearch.action === NEW_ENTRY_ACTION}
        onOpenChange={(open, options) => {
          if (!open) {
            // The dialog has already confirmed this close or saved the draft.
            void navigate({
              to: "/ledger/$ledgerOwner/$ledgerName/journal",
              params: { ledgerOwner, ledgerName },
              search: (previous) => ({
                ...previous,
                action: undefined,
                directive: undefined,
                ...(options?.saved && { offset: undefined }),
              }),
              replace: true,
              ignoreBlocker: true,
            });
          }
        }}
        activeTab={actionSearch.directive ?? "transaction"}
        onActiveTabChange={(directive: JournalDirectiveAction, options) => {
          void navigate({
            // Addressed explicitly: a save that keeps New Entry open switches
            // tabs after an awaited write, as replaceOffset explains.
            to: "/ledger/$ledgerOwner/$ledgerName/journal",
            params: { ledgerOwner, ledgerName },
            search: (previous) => ({
              ...previous,
              action: NEW_ENTRY_ACTION,
              directive,
              // A save that keeps New Entry open on another tab's draft
              // returns to the first page, as a closing save does (w5/1301).
              ...(options?.saved && { offset: undefined }),
            }),
            replace: true,
            // All tabs keep their drafts while New Entry stays open.
            ignoreBlocker: true,
          });
        }}
        ledgerId={ledgerId}
        onSuccess={({ leftErrors, type, date, accounts, transaction }) => {
          if (!pageAliveRef.current) return;
          // A write that broke the ledger already warned with its error.
          void leftErrors.then((left) => {
            if (left || !pageAliveRef.current) return;

            const { search, accountFilterConfirmed } = currentFilters.current;
            const { time, account } = search;
            const hiddenBy: ("time" | "account")[] = [];
            const range = time ? readTimeFilter(time, fiscalYearEnd) : null;
            if (range && (date < range.startDate || date > range.endDate)) {
              hiddenBy.push("time");
            }
            // Only run a pattern after the ledger has accepted this query.
            // The browser matcher relies on that validation for regex safety.
            if (
              account &&
              (accountFilterConfirmed ||
                /^[\p{L}\p{M}\p{N}:-]+$/u.test(account))
            ) {
              const matches = makeAccountMatcher(account);
              if (!accounts.some(matches)) {
                hiddenBy.push("account");
              }
            }
            if (hiddenBy.length === 0) {
              toast.success(t("journal.entryCreatedSuccess"));
              return;
            }
            const labels = {
              time: t("component.searchControls.time"),
              account: t("component.searchControls.account"),
            };
            const filters = new Intl.ListFormat(i18n.language).format(
              hiddenBy.map(
                (field) => `${labels[field]} (\u2068${search[field]}\u2069)`,
              ),
            );
            toast.success(t("journal.entryCreatedSuccess"), {
              description: t("journal.entryHiddenByFilters", { filters }),
              action: {
                label: t("journal.clearEntryFilters"),
                onClick: () => {
                  if (!pageAliveRef.current) return;
                  const fields = hiddenBy.filter(
                    (field) =>
                      currentFilters.current.search[field] === search[field],
                  );
                  if (fields.length > 0) {
                    clearLedgerFilters(
                      ledgerSearchParams.setSearchParams,
                      fields,
                    );
                  }
                },
              },
            });
          });
          // A kind of entry the Entry types leave out (a note, an Open) joins
          // them, as the picker would add it: the reader returns to the entry
          // they made, not to an unchanged count (w5/1248). An empty choice
          // lists every kind. Listing it queries the journal afresh.
          const types = includeDirectiveTypes(selectedDirectiveTypes, [type]);
          if (types !== selectedDirectiveTypes) {
            setSelectedDirectiveTypes(types);
          }
          const subtype =
            transaction?.flag === "*"
              ? "cleared"
              : transaction?.flag === "!"
                ? "pending"
                : undefined;
          if (
            subtype &&
            selectedTransactionSubtypes.length > 0 &&
            !selectedTransactionSubtypes.includes(subtype)
          ) {
            setSelectedTransactionSubtypes([
              ...selectedTransactionSubtypes,
              subtype,
            ]);
            return;
          }
          // Evict journal query cache and refetch to ensure fresh data
          if (types === selectedDirectiveTypes) void refetch();
        }}
        onEarlierSave={(type) => {
          // The user looks for it, in a tab that starts with these choices.
          setSelectedDirectiveTypes(
            includeDirectiveTypes(selectedDirectiveTypes, [type]),
          );
          if (type === DirectiveType.TRANSACTION)
            setSelectedTransactionSubtypes([]);
        }}
      />

      <EntryContextDialog
        open={isEntryContextDialogOpen}
        onOpenChange={setIsEntryContextDialogOpen}
        entry={selectedEntry}
        ledgerId={ledgerId}
        returnFocusRef={entryOpenerRef}
        fallbackFocusRef={entryFallbackRef}
        onSuccess={() => {
          void refetch();
        }}
      />
    </>
  );
};

/**
 * The page's name at every width, the ledger it reads and how many entries
 * match, with the page's actions beside it. On a phone the heading was for
 * screen readers only, so the page opened on a strip of filter chips.
 */
function JournalHeading({
  summary,
  actions,
}: {
  summary?: string;
  actions?: ReactNode;
}) {
  const { t } = useTranslations();
  const { ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/journal",
  });
  const { ledgerName: ledgerDisplayName } = useLedger();
  return (
    <LedgerPageHeading
      title={t("journal.journal")}
      context={ledgerDisplayName ?? ledgerName}
      meta={summary}
      actions={actions}
    />
  );
}

/**
 * What narrows the list, above it: on a phone or tablet the filters in
 * force (the header folds them into a sheet there), and, filtered to one
 * account, the way to its register and running balance. Rendered in the
 * page's server fallback too, so the list does not move down on hydration.
 */
function JournalScope({
  ledgerOwner,
  ledgerName,
}: {
  ledgerOwner: string;
  ledgerName: string;
}) {
  const { t } = useTranslations();
  const { searchParams, setSearchParams } = useLedgerSearchParams();
  const accountFilter = searchParams.account;
  const { data } = useOptionalRead(
    useQuery(GetLedgerAttributesDocument, {
      variables: { ledgerId: createLedgerId(ledgerOwner, ledgerName) },
      skip: !accountFilter,
      fetchPolicy: "cache-first",
    }),
  );
  const accounts = data?.getLedgerAttributes?.accounts;
  const hasAccountReport = useMemo(
    () => accountReportPredicate(accounts),
    [accounts],
  );
  const showRegister = hasAccountReport(accountFilter);
  return (
    <>
      {(searchParams.time || accountFilter || searchParams.filter) && (
        // Narrower than the header's inline filters (52rem of header, the
        // page's 49rem), the header folds them into a sheet behind a
        // count; the ones in force are named here, over the list they
        // narrowed, with the way to clear them.
        <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2 @min-[49rem]/journal-page:hidden sm:px-5">
          {(
            [
              [
                CalendarDays,
                t("component.searchControls.time"),
                searchParams.time,
              ],
              [
                WalletCards,
                t("component.searchControls.account"),
                accountFilter,
              ],
              [
                ListFilter,
                t("component.searchControls.filterByTagPayee"),
                searchParams.filter,
              ],
            ] as const
          )
            .filter(([, , value]) => value)
            .map(([Icon, label, value]) => (
              <span
                key={label}
                className="inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border bg-muted/50 px-2.5 py-1 text-[0.8125rem]"
              >
                <Icon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
                <span className="sr-only">{label}: </span>
                <span title={value} className="min-w-0 truncate">
                  {value}
                </span>
              </span>
            ))}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => clearLedgerFilters(setSearchParams)}
            className="ms-auto h-8 gap-1 px-2 text-muted-foreground hover:text-foreground pointer-coarse:h-11"
          >
            <XIcon aria-hidden="true" className="size-3.5" />
            {t("component.searchControls.clearAll")}
          </Button>
        </div>
      )}
      {showRegister && (
        // Only a literal account or parent has its own running balance.
        <div className="border-b bg-primary/[0.04] px-3 py-2 text-sm sm:px-5">
          <Link
            to="/ledger/$ledgerOwner/$ledgerName/account/$accountName"
            params={{ ledgerOwner, ledgerName, accountName: accountFilter }}
            className="inline-flex min-h-6 max-w-full items-center gap-1.5 rounded-sm font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          >
            <Scale aria-hidden="true" className="size-4 shrink-0" />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {t("journal.openRegister", { account: accountFilter })}
            </span>
            <ArrowRight
              aria-hidden="true"
              className="size-3.5 shrink-0 rtl:-scale-x-100"
            />
          </Link>
        </div>
      )}
    </>
  );
}

const LedgerJournalPage = () => {
  const { t } = useTranslations();
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName/journal",
  });

  return (
    // The ledger pages' shared column: a reading width on very wide
    // screens, so a row's name, accounts and amount stay within one sweep.
    <LedgerPage className="@container/journal-page space-y-4 sm:space-y-5">
      <ClientOnly
        fallback={
          <>
            {/* The actions' room held, so they do not arrive and push the
                journal down where they wrap under the title. */}
            <JournalHeading
              actions={
                <div aria-hidden="true" className="flex shrink-0 gap-2">
                  <div className="size-9 rounded-md border pointer-coarse:size-11 sm:w-24" />
                  <div className="h-9 w-32 rounded-md bg-primary/20 pointer-coarse:h-11" />
                </div>
              }
            />
            <div className="overflow-clip rounded-xl border bg-card shadow-sm">
              <div className="h-12 border-b bg-muted/20" />
              <JournalScope ledgerOwner={ledgerOwner} ledgerName={ledgerName} />
              <JournalLoadingState />
            </div>
          </>
        }
      >
        <JournalContent key={createLedgerId(ledgerOwner, ledgerName)} />
      </ClientOnly>
      <RelatedLinks
        links={[
          {
            label: t("common.relatedLinks.overview"),
            to: `/ledger/${ledgerOwner}/${ledgerName}`,
          },
          {
            label: t("common.relatedLinks.balanceSheet"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/balance-sheet`,
          },
          {
            label: t("common.relatedLinks.query"),
            to: `/ledger/${ledgerOwner}/${ledgerName}/query`,
          },
        ]}
      />
    </LedgerPage>
  );
};

export default LedgerJournalPage;
