import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  useHydrated,
  useNavigate,
  useRouter,
  useSearch,
} from "@tanstack/react-router";
import {
  BookOpen,
  ChevronDown,
  Loader2,
  Search,
  SearchX,
  X,
} from "lucide-react";
import { Button } from "@/common/components/ui/button";
import { Input } from "@/common/components/ui/input";
import { useTranslations } from "@/common/hooks/use-translations";
import { useFormatCount } from "@/common/hooks/use-format-count";
import { useRefreshFailedToast } from "@/common/hooks/use-refresh-failed-toast";
import type { UserRepository } from "@/graphql/definitions";
import { RepositoryListItem } from "./repository-list-item";
import { SocialListError } from "./social-list-error";
import { useProfileLedgers } from "../hooks/use-profile-ledgers";
import {
  normalizeListSearchCount,
  normalizeListSearchText,
} from "@/common/lib/list-search-params";
import { keepListScrollKey } from "@/common/lib/navigation/list-scroll-restoration";
import {
  DEFAULT_LEDGER_COLLECTION_SORT,
  isLedgerCollectionSort,
  LEDGER_COLLECTION_MAX_SHOW,
  LEDGER_COLLECTION_PAGE_SIZE as PAGE_SIZE,
  type LedgerCollectionSort,
  type UserProfileSearch,
} from "../lib/search";

/** The one route this collection reads from and writes to. */
const PROFILE_ROUTE = "/ledger/$username" as const;

/** Delay before a keystroke reaches the URL, so typing adds no history churn. */
const QUERY_URL_DEBOUNCE_MS = 250;

/**
 * A profile's ledgers, searched, sorted and paged by the server across all of
 * them (w3-routine/m70). `profileRepositories` is the profile read's own
 * newest 50, used only while the API predates the paged read.
 */
export function LedgerCollection({
  username,
  profileRepositories,
}: {
  username: string;
  profileRepositories: UserRepository[];
}) {
  const { t } = useTranslations();
  const formatCount = useFormatCount();
  const searchInput = useRef<HTMLInputElement>(null);
  // Search and sort are server-rendered; a choice made before hydration
  // attaches their handlers is overwritten by the controlled value, so they
  // wait until they can keep it (w4/1103, as Gallery does).
  const hydrated = useHydrated();
  // Search, ordering, and the revealed count live in the profile URL beside
  // `tab`, so opening a ledger and pressing Back rebuilds this list. Writes
  // replace the history entry and the query write is debounced, so neither
  // typing nor "Show more" buries the profile in history.
  const profileSearch = useSearch({ from: PROFILE_ROUTE });
  const navigate = useNavigate({ from: PROFILE_ROUTE });
  const router = useRouter();
  // Re-coerced here because the router still surfaces raw URL values the route
  // schema omitted, so an array `?q=["x"]` or `?sort=sideways` can arrive.
  const urlQuery = normalizeListSearchText(profileSearch.q) ?? "";
  const sort: LedgerCollectionSort = isLedgerCollectionSort(profileSearch.sort)
    ? profileSearch.sort
    : DEFAULT_LEDGER_COLLECTION_SORT;
  const requestedShow =
    normalizeListSearchCount(profileSearch.show, {
      step: PAGE_SIZE,
      max: LEDGER_COLLECTION_MAX_SHOW,
    }) ?? PAGE_SIZE;

  // Addressed to this profile explicitly rather than relatively: a ledger card
  // can already have started its own route, and `to: "."` would then resolve
  // against that destination's params — which carry ledgerOwner/ledgerName, not
  // username — and navigate to /ledger/undefined.
  const updateSearch = (next: Partial<UserProfileSearch>) => {
    // Every write is gated, not just the debounced one. Sort, "Show more" and
    // the show-reset are all reachable while a card's route is in flight, and
    // during that window the router resolves both params and the `previous`
    // search against the pending destination rather than this profile.
    if (hasLeftProfile()) return;
    void navigate({
      to: PROFILE_ROUTE,
      params: { username },
      search: (previous) => ({ ...previous, ...next }),
      replace: true,
      resetScroll: false,
      state: keepListScrollKey,
    });
  };

  /**
   * True once the reader has started going somewhere else. Read at call time
   * rather than render time, so a write scheduled while the profile was
   * current still sees where the reader actually is.
   */
  function hasLeftProfile() {
    const destination =
      router.state.pendingMatches?.at(-1) ?? router.state.matches.at(-1);
    if (destination?.routeId !== PROFILE_ROUTE) return true;
    // Another profile is the same route with a different param, so the route
    // id alone would not notice it and this profile's draft would be written
    // onto someone else's URL.
    return (destination.params as { username?: string }).username !== username;
  }

  // The input stays instantly responsive while the URL catches up. A URL value
  // that no longer matches the draft came from outside (Back/Forward, a fresh
  // link), so the draft follows it.
  const [query, setQuery] = useState(urlQuery);
  const lastUrlQuery = useRef(urlQuery);
  // The value this component last wrote to the URL. `updateSearch` resolves a
  // tick later, so without this the echo of our own write is indistinguishable
  // from an external navigation — and adopting it would undo any edit made in
  // between, which is exactly how a flush-then-clear loses the clear.
  const selfWrote = useRef<string | null>(null);
  if (lastUrlQuery.current !== urlQuery) {
    lastUrlQuery.current = urlQuery;
    if (urlQuery === selfWrote.current) {
      selfWrote.current = null;
    } else if (query !== urlQuery) {
      setQuery(urlQuery);
    }
  }

  const pendingWrite = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * The single definition of committing the visible draft: skip when it already
   * matches the URL, treat an empty string as absent, and retire any timer that
   * would repeat the write.
   */
  const commitQuery = () => {
    if (pendingWrite.current) {
      clearTimeout(pendingWrite.current);
      pendingWrite.current = null;
    }
    if (query === urlQuery) return;
    selfWrote.current = query;
    updateSearch({ q: query === "" ? undefined : query });
  };

  useEffect(() => {
    if (query === urlQuery) return;
    pendingWrite.current = setTimeout(commitQuery, QUERY_URL_DEBOUNCE_MS);
    return () => {
      if (pendingWrite.current) clearTimeout(pendingWrite.current);
      pendingWrite.current = null;
    };
    // commitQuery is re-created per render; the query/URL pair drives this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, urlQuery]);

  // Editing the query collapses the list back to one page right away — it must
  // not wait for the debounced write, or a cleared search would keep showing a
  // slice the user never asked for.
  const editQuery = (value: string) => {
    setQuery(value);
    if (requestedShow > PAGE_SIZE) updateSearch({ show: undefined });
  };

  const {
    ledgers: visible,
    total,
    inventory,
    hasMore,
    loading,
    refreshing,
    error,
    refreshError,
    retry,
    retrying,
    loadingMore,
    loadMoreError,
    retryLoadMore,
  } = useProfileLedgers({
    username,
    query: urlQuery,
    sort,
    show: requestedShow,
    profileRepositories,
  });
  useRefreshFailedToast(refreshError, retry);

  const grid = useRef<HTMLDivElement>(null);
  // How many ledgers showed when a focused "Show more ledgers" was pressed.
  // While more remain the button keeps focus; the press that reveals the last
  // ones unmounts it, so focus moves to the first ledger it revealed instead
  // of falling to the page body (w5/1273, as ContinuationControl does). A
  // press that has to wait for a page keeps the mark until the page lands.
  const revealedFrom = useRef<number | null>(null);
  useLayoutEffect(() => {
    const from = revealedFrom.current;
    revealedFrom.current = null;
    if (from === null || hasMore) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const links = grid.current?.querySelectorAll<HTMLAnchorElement>("a");
    links?.[from]?.focus({ preventScroll: true });
  }, [visible.length, hasMore]);

  const clearSearch = () => {
    editQuery("");
    searchInput.current?.focus();
  };

  const hasLedgers = (inventory ?? total) > 0;
  const searching = Boolean(urlQuery.trim());

  return (
    <section aria-labelledby="ledger-collection-heading" className="min-w-0">
      <div className="mb-6">
        <h2
          id="ledger-collection-heading"
          className="flex items-center gap-3 text-xl font-semibold tracking-tight"
        >
          {t("userProfile.repositories")}{" "}
          {inventory !== undefined && (
            <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
              {formatCount(inventory)}
            </span>
          )}
        </h2>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {t("userProfile.browseDescription")}
        </p>
      </div>
      {(hasLedgers || query || urlQuery) && (
        <div className="mb-5 flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute start-3.5 top-3.5 size-4 text-muted-foreground"
            />
            <Input
              ref={searchInput}
              type="search"
              aria-label={t("userProfile.searchLedgers")}
              placeholder={t("userProfile.searchLedgers")}
              value={query}
              onChange={(event) => editQuery(event.target.value)}
              // Leaving the field is the reader saying "done editing", and it
              // fires during the gesture that departs — before a link
              // activates — so the draft lands in the entry being left.
              onBlur={commitQuery}
              disabled={!hydrated}
              className="h-11 bg-card ps-10 pe-11 shadow-none [&::-webkit-search-cancel-button]:appearance-none"
            />
            {query && (
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("userProfile.clearSearch")}
                onClick={clearSearch}
                className="absolute end-0 top-0 size-11"
              >
                <X aria-hidden="true" className="size-4" />
              </Button>
            )}
          </div>
          <div className="relative">
            <select
              aria-label={t("userProfile.sortLedgers")}
              value={sort}
              disabled={!hydrated}
              onChange={(event) => {
                const nextSort = event.target.value as LedgerCollectionSort;
                updateSearch({
                  sort:
                    nextSort === DEFAULT_LEDGER_COLLECTION_SORT
                      ? undefined
                      : nextSort,
                  show: undefined,
                });
              }}
              className="h-11 w-full cursor-pointer appearance-none disabled:cursor-not-allowed disabled:opacity-50 rounded-md border bg-card ps-3 pe-9 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:w-auto"
            >
              <option value="updated">
                {t("userProfile.recentlyUpdated")}
              </option>
              <option value="name">{t("userProfile.nameAZ")}</option>
            </select>
            <ChevronDown
              aria-hidden="true"
              className="pointer-events-none absolute end-3 top-3.5 size-4 text-muted-foreground"
            />
          </div>
        </div>
      )}
      {error ? (
        <SocialListError
          onRetry={retry}
          retrying={retrying}
          className="rounded-xl border border-dashed px-6 py-14 sm:py-14"
        />
      ) : loading ? (
        <div className="flex justify-center py-14">
          <Loader2
            aria-hidden="true"
            className="size-6 animate-spin text-muted-foreground"
          />
        </div>
      ) : visible.length === 0 ? (
        <div className="flex flex-col items-center rounded-xl border border-dashed px-6 py-14 text-center">
          {searching ? (
            <SearchX
              aria-hidden="true"
              className="mb-4 size-8 text-muted-foreground"
            />
          ) : (
            <BookOpen
              aria-hidden="true"
              className="mb-4 size-8 text-muted-foreground"
            />
          )}
          <p className="text-sm text-muted-foreground">
            {searching
              ? t("userProfile.noMatches")
              : t("userProfile.noRepositories")}
          </p>
          {query && (
            <Button variant="outline" onClick={clearSearch} className="mt-4">
              {t("userProfile.clearSearch")}
            </Button>
          )}
        </div>
      ) : (
        <div
          ref={grid}
          aria-busy={refreshing || undefined}
          className="grid grid-cols-1 gap-4 sm:grid-cols-2"
        >
          {visible.map((repo) => (
            <RepositoryListItem
              key={repo.fullName}
              {...repo}
              ownerUsername={username}
            />
          ))}
        </div>
      )}
      {!error && !loading && hasLedgers && (
        <div className="mt-6 flex flex-col items-center gap-4">
          <p role="status" className="text-xs text-muted-foreground">
            {t("userProfile.results", { shown: visible.length, total })}
          </p>
          {loadMoreError ? (
            <>
              <p role="alert" className="text-sm text-destructive">
                {t("userProfile.loadMoreError")}
              </p>
              <Button
                variant="outline"
                onClick={retryLoadMore}
                className="h-11 px-6"
              >
                {t("common.tryAgain")}
              </Button>
            </>
          ) : (
            hasMore && (
              <Button
                variant="outline"
                disabled={!hydrated}
                // Stays focusable while a page loads, so focus is not lost.
                aria-disabled={loadingMore || undefined}
                onClick={(event) => {
                  if (loadingMore) return;
                  revealedFrom.current =
                    document.activeElement === event.currentTarget
                      ? visible.length
                      : null;
                  updateSearch({ show: requestedShow + PAGE_SIZE });
                }}
                className="h-11 px-6"
              >
                {t("userProfile.showMoreLedgers")}
                {loadingMore ? (
                  <Loader2 aria-hidden="true" className="size-4 animate-spin" />
                ) : (
                  <ChevronDown aria-hidden="true" className="size-4" />
                )}
              </Button>
            )
          )}
        </div>
      )}
    </section>
  );
}
