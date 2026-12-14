import { useState, useEffect, useRef } from "react";
import { isCompositionKey } from "@/common/lib/keyboard/is-composition-key";
import { smoothScrollBehavior } from "@/common/lib/motion";
import {
  Link,
  useHydrated,
  useLocation,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { useLazyQuery } from "@apollo/client/react";
import { Search, Loader2, X } from "lucide-react";
import { Card, CardContent } from "@/common/components/ui/card";
import { Input } from "@/common/components/ui/input";
import { Alert, AlertDescription } from "@/common/components/ui/alert";
import { cn } from "@/common/lib/utils/utils";
import {
  SearchLedgersDocument,
  type SearchLedgersQuery,
  type SearchLedgersQueryVariables,
} from "@/graphql/definitions";
import { useDebounce } from "@/common/hooks/use-debounce";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import { isPlainClick } from "@/common/lib/navigation/is-plain-click";
import { useTranslations } from "@/common/hooks/use-translations";
import { getErrorMessageKey } from "@/common/lib/errors/error-message";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { PageSEO } from "@/common/components/seo/page-seo";
import { Button, buttonVariants } from "@/common/components/ui/button";
import { DashboardBackLink } from "@/common/components/dashboard-back-link";
import { ContinuationControl } from "@/common/components/continuation-control";
import { validateGallerySearch } from "./search";

const GALLERY_PAGE_SIZE = 50;

function isGalleryLocation(pathname: string): boolean {
  // Case-insensitive, as the router's own matching is (#345).
  return /^\/ledger-gallery\/?$/i.test(pathname);
}

type GalleryLedger = SearchLedgersQuery["searchLedgers"][number];

/** Pages after the first, for the one query they were requested for. */
interface Continuation {
  query: string;
  extras: GalleryLedger[];
  page: number;
  hasMore: boolean;
}

function dedupeById(ledgers: GalleryLedger[]): GalleryLedger[] {
  const seen = new Set<string>();
  return ledgers.filter((ledger) => {
    if (seen.has(ledger.id)) return false;
    seen.add(ledger.id);
    return true;
  });
}

/**
 * Empty state component for gallery search
 */
function EmptyState() {
  const { t } = useTranslations();
  return (
    <div className="flex flex-col items-center justify-center py-12 text-center">
      <Search className="h-12 w-12 text-muted-foreground mb-4" />
      <h3 className="font-semibold text-lg mb-2">
        {t("page.gallery.noLedgersFound")}
      </h3>
      <p className="text-sm text-muted-foreground max-w-sm">
        {t("page.gallery.tryAdjustingSearchQuery")}
      </p>
    </div>
  );
}

/**
 * Gallery playground page component
 * Displays a searchable combobox for finding and navigating to ledgers
 */
export default function GalleryPage() {
  const { t } = useTranslations();
  const navigate = useNavigate();
  const router = useRouter();
  const location = useLocation();
  // Read query and location together: route matches can still contain the
  // previous search while the router commits a new location.
  const urlQuery = validateGallerySearch(location.search).q ?? "";
  const hydrated = useHydrated();
  const [draft, setDraft] = useState({ location, value: urlQuery });
  const [isDropdownOpen, setIsDropdownOpen] = useState(urlQuery.length >= 2);
  const [highlightedIndex, setHighlightedIndex] = useState(-1);
  const [selfWrote, setSelfWrote] = useState<string | null>(null);
  const [openingLedger, setOpeningLedger] = useState<{ id: string } | null>(
    null,
  );
  const onGallery = isGalleryLocation(location.pathname);
  // A destination can own the URL while the Gallery still owns the screen.
  const locationChanged = onGallery && draft.location !== location;
  const ownReplacement = locationChanged && selfWrote === urlQuery;
  const searchQuery =
    locationChanged && !ownReplacement ? urlQuery : draft.value;

  if (locationChanged) {
    // Our replacement acknowledges the draft without trimming it or reopening
    // an escaped list. Back/Forward and fresh links instead restore the URL.
    setSelfWrote(null);
    setDraft({ location, value: searchQuery });
    if (!ownReplacement) {
      setOpeningLedger(null);
      setIsDropdownOpen(urlQuery.length >= 2);
      setHighlightedIndex(-1);
    }
  }

  const setSearchQuery = (value: string) => setDraft({ location, value });
  const debouncedQuery = useDebounce(searchQuery, 300);

  const [searchLedgers, { data, loading, error, variables, refetch }] =
    useLazyQuery<SearchLedgersQuery, SearchLedgersQueryVariables>(
      SearchLedgersDocument,
    );

  const normalizedQuery = searchQuery.trim();
  const normalizedDebounced = debouncedQuery.trim();
  const queryIsEligible = normalizedQuery.length >= 2;
  // Only treat Apollo results as selectable when they belong to the live query.
  // Otherwise Clear/refocus can reopen stale highlights from a previous search.
  const resultsBelongToCurrentQuery =
    queryIsEligible &&
    normalizedDebounced === normalizedQuery &&
    variables?.q === normalizedQuery;
  const currentError = resultsBelongToCurrentQuery ? error : undefined;
  const searchIsSettled =
    resultsBelongToCurrentQuery &&
    !loading &&
    !currentError &&
    data?.searchLedgers !== undefined;
  const firstPage =
    searchIsSettled && data?.searchLedgers ? data.searchLedgers : [];

  // SearchLedgers returns one page. A full page means more may follow, so
  // the list offers Show More instead of calling the first page the whole
  // result (w2/104). Pages, errors and pending requests belong to the query
  // they were sent for and never leak into another search.
  const [fetchPage] = useLazyQuery<
    SearchLedgersQuery,
    SearchLedgersQueryVariables
  >(SearchLedgersDocument, { fetchPolicy: "network-only" });
  const [continuation, setContinuation] = useState<Continuation | null>(null);
  const [loadingMoreFor, setLoadingMoreFor] = useState<string | null>(null);
  const [loadMoreFailure, setLoadMoreFailure] = useState<{
    query: string;
    error: unknown;
  } | null>(null);
  const loadMoreRequest = useRef(0);
  const pages = continuation?.query === normalizedQuery ? continuation : null;
  const searchResults = searchIsSettled
    ? dedupeById([...firstPage, ...(pages?.extras ?? [])])
    : [];
  const hasMore =
    searchIsSettled &&
    (pages ? pages.hasMore : firstPage.length === GALLERY_PAGE_SIZE);
  const loadingMore = searchIsSettled && loadingMoreFor === normalizedQuery;
  const loadMoreError =
    searchIsSettled && loadMoreFailure?.query === normalizedQuery
      ? loadMoreFailure.error
      : undefined;
  // Once a later page loads, the control stays to report the end of the list.
  const showContinuation =
    searchResults.length > 0 &&
    (hasMore || pages !== null || loadingMore || loadMoreError !== undefined);

  const loadMore = async () => {
    if (openingLedger) return;
    const query = normalizedQuery;
    const page = (pages?.page ?? 1) + 1;
    const requestId = ++loadMoreRequest.current;
    setLoadingMoreFor(query);
    setLoadMoreFailure(null);
    try {
      const result = await fetchPage({
        variables: { q: query, limit: GALLERY_PAGE_SIZE, page },
      });
      if (requestId !== loadMoreRequest.current) return;
      if (result.error) {
        setLoadMoreFailure({ query, error: result.error });
        return;
      }
      const ledgers = result.data?.searchLedgers ?? [];
      setContinuation((current) => ({
        query,
        extras: [
          ...(current?.query === query ? current.extras : []),
          ...ledgers,
        ],
        page,
        hasMore: ledgers.length === GALLERY_PAGE_SIZE,
      }));
    } catch (error) {
      if (requestId === loadMoreRequest.current) {
        setLoadMoreFailure({ query, error });
      }
    } finally {
      if (requestId === loadMoreRequest.current) setLoadingMoreFor(null);
    }
  };

  // What the reader is looking at now, for a retry that settles later.
  const liveSearch = useRef({ query: normalizedQuery, open: isDropdownOpen });
  useEffect(() => {
    liveSearch.current = { query: normalizedQuery, open: isDropdownOpen };
  });
  // Try Again re-runs the failed search unchanged (w4/1038). Its failure is
  // shown only while that search is still the one on screen, so Clear, a new
  // query or Escape never bring an old error back (w4/212). A retry that
  // lands for the open search hands focus to the field, so Arrow Down and
  // Enter can pick a result.
  const failureRef = useRef<HTMLDivElement>(null);
  const retrySearch = async () => {
    const query = variables?.q;
    await refetch();
    // Focus still on the busy Try Again, or dropped with it, was never moved.
    const active = document.activeElement;
    const lost =
      !active ||
      active === document.body ||
      Boolean(failureRef.current?.contains(active));
    if (lost && liveSearch.current.open && liveSearch.current.query === query) {
      inputRef.current?.focus();
    }
  };
  const { failure, retrying, retry } = useQueryRetry(currentError, retrySearch);
  const searchFailure = resultsBelongToCurrentQuery ? failure : undefined;

  useEffect(() => {
    if (!onGallery || normalizedQuery === urlQuery) return;
    const timer = setTimeout(() => {
      // A loader can keep this page mounted after another navigation starts.
      // Never let its pending draft overwrite that destination or a restored URL.
      if (
        !isGalleryLocation(router.latestLocation.pathname) ||
        router.latestLocation.href !== location.href ||
        router.latestLocation.state.__TSR_key !== location.state.__TSR_key
      ) {
        return;
      }
      setSelfWrote(normalizedQuery);
      void navigate({
        to: "/ledger-gallery",
        search: (previous) => ({
          ...previous,
          q: normalizedQuery || undefined,
        }),
        replace: true,
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [normalizedQuery, urlQuery, navigate, router, location, onGallery]);

  // Execute search when debounced query changes
  useEffect(() => {
    if (
      normalizedDebounced.length >= 2 &&
      normalizedDebounced === normalizedQuery
    ) {
      void searchLedgers({
        variables: {
          q: normalizedDebounced,
          limit: GALLERY_PAGE_SIZE,
        },
      });
    }
  }, [normalizedDebounced, normalizedQuery, searchLedgers]);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Handle ledger selection - navigate to ledger overview
  const handleLedgerSelect = (ledgerId: string) => {
    if (!ledgerId || openingLedger) return;
    const opening = { id: ledgerId };
    setOpeningLedger(opening);
    const settle = () =>
      setOpeningLedger((current) => (current === opening ? null : current));
    void navigate({
      to: "/ledger/$ledgerOwner/$ledgerName",
      params: decodeLedgerId(ledgerId),
    }).then(settle, settle);
  };

  const clearSearch = () => {
    setSearchQuery("");
    setIsDropdownOpen(false);
    setHighlightedIndex(-1);
  };

  // Handle input change
  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setSearchQuery(value);
    setHighlightedIndex(-1);

    // Open dropdown if there's text and it's at least 2 characters
    if (value.trim().length >= 2) {
      setIsDropdownOpen(true);
    } else {
      setIsDropdownOpen(false);
    }
  };

  // Handle input focus — never reopen stale results after Clear
  const handleInputFocus = () => {
    if (resultsBelongToCurrentQuery) {
      setIsDropdownOpen(true);
    }
  };

  // Handle keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    // An IME's arrows and Enter pick and confirm its text; they must not
    // move the highlight or open a ledger mid-composition (w4/287).
    if (openingLedger || isCompositionKey(e.nativeEvent)) return;
    // Escape must dismiss empty and non-empty open lists before result guards.
    if (e.key === "Escape") {
      e.preventDefault();
      setIsDropdownOpen(false);
      setHighlightedIndex(-1);
      // Keep focus in the field so editing continues after dismissal. The
      // `!isDropdownOpen` guard below already stops Enter from selecting from
      // the closed list.
      return;
    }

    // ArrowDown on a closed list reopens the current query's results with the
    // first active, as a combobox does; focus stays in the field (w4/976).
    // `searchResults` holds only a settled search for this exact query.
    if (e.key === "ArrowDown" && !isDropdownOpen && searchResults.length > 0) {
      e.preventDefault();
      setIsDropdownOpen(true);
      setHighlightedIndex(0);
      return;
    }

    if (!isDropdownOpen || searchResults.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        prev < searchResults.length - 1 ? prev + 1 : prev,
      );
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev > 0 ? prev - 1 : -1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (highlightedIndex >= 0 && highlightedIndex < searchResults.length) {
        handleLedgerSelect(searchResults[highlightedIndex].id);
      }
    }
  };

  // Handle click outside to close dropdown
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsDropdownOpen(false);
      }
    };

    if (isDropdownOpen && !openingLedger) {
      document.addEventListener("mousedown", handleClickOutside);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isDropdownOpen, openingLedger]);

  // Scroll highlighted item into view
  useEffect(() => {
    if (highlightedIndex >= 0 && dropdownRef.current && isDropdownOpen) {
      const item = dropdownRef.current.querySelector(
        `[data-index="${highlightedIndex}"]`,
      );
      if (item) {
        item.scrollIntoView({
          block: "nearest",
          behavior: smoothScrollBehavior(),
        });
      }
    }
  }, [highlightedIndex, isDropdownOpen]);

  return (
    <>
      <PageSEO
        titleKey="seo.ledgerGallery.title"
        descriptionKey="seo.ledgerGallery.description"
        noIndex
      />
      <div className="min-h-screen bg-background flex flex-col">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 flex-1 flex flex-col">
          {/* Header Section */}
          <header className="flex flex-col items-center justify-center py-12 sm:py-16 space-y-6">
            <div className="flex flex-col items-center space-y-4 text-center">
              <DashboardBackLink
                aria-label={t("common.back")}
                className={buttonVariants({
                  variant: "ghost",
                  size: "icon",
                  className: "h-16 w-16 sm:h-20 sm:w-20 rounded-full p-0",
                })}
              >
                <img src="/lgasset/logo.png" alt="" className="h-full w-full" />
              </DashboardBackLink>
              <div className="space-y-2">
                <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold text-foreground tracking-tight">
                  {t("page.gallery.ledgerGallery")}
                </h1>
                <p className="text-base sm:text-lg text-muted-foreground max-w-2xl">
                  {t("page.gallery.ledgerGalleryDescription")}
                </p>
              </div>
            </div>
          </header>

          {/* Content Section */}
          <main className="flex-1 flex flex-col items-center justify-start max-w-2xl w-full mx-auto pb-12">
            <Card className="w-full border-2">
              <CardContent>
                <div className="space-y-4">
                  <div ref={containerRef} className="relative">
                    <div className="relative">
                      <Input
                        ref={inputRef}
                        id="ledger-search"
                        type="text"
                        disabled={!hydrated}
                        readOnly={openingLedger !== null}
                        value={searchQuery}
                        onChange={handleInputChange}
                        onFocus={handleInputFocus}
                        onKeyDown={handleKeyDown}
                        placeholder={t("page.gallery.searchLedgersPlaceholder")}
                        autoComplete="off"
                        role="combobox"
                        aria-expanded={isDropdownOpen}
                        aria-autocomplete="list"
                        aria-controls="ledger-search-listbox"
                        aria-activedescendant={
                          isDropdownOpen &&
                          highlightedIndex >= 0 &&
                          highlightedIndex < searchResults.length
                            ? `ledger-search-option-${highlightedIndex}`
                            : undefined
                        }
                        className="w-full pr-8 h-12 text-base"
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          disabled={openingLedger !== null}
                          onClick={(e) => {
                            e.stopPropagation();
                            // Focus can reopen the previous query; clear its state last.
                            inputRef.current?.focus();
                            clearSearch();
                          }}
                          onMouseDown={(e) => e.preventDefault()}
                          className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm hover:bg-muted p-1 z-10 cursor-pointer"
                          aria-label={t("common.clearInput")}
                        >
                          <X className="h-4 w-4 text-muted-foreground" />
                        </button>
                      )}
                    </div>

                    <p
                      className={
                        openingLedger
                          ? "mt-2 text-sm text-muted-foreground [overflow-wrap:anywhere]"
                          : "sr-only"
                      }
                      role="status"
                      aria-live="polite"
                    >
                      {openingLedger
                        ? t("page.gallery.openingLedger", {
                            ledger: openingLedger.id,
                          })
                        : !queryIsEligible
                          ? t("page.gallery.minimumSearchCharacters")
                          : searchIsSettled
                            ? searchResults.length > 0
                              ? hasMore
                                ? t("page.gallery.ledgersShownMoreAvailable", {
                                    count: searchResults.length,
                                  })
                                : t("page.gallery.ledgersFound", {
                                    count: searchResults.length,
                                  })
                              : t("page.gallery.noMatchingLedgers", {
                                  query: normalizedQuery,
                                })
                            : ""}
                    </p>

                    {/* Dropdown. A failed search replaces the listbox with
                        its own alert, so Try Again is never a listbox child. */}
                    {isDropdownOpen && searchFailure ? (
                      <div
                        ref={failureRef}
                        className="absolute z-50 w-full mt-1 bg-popover text-popover-foreground rounded-md border shadow-lg p-4"
                      >
                        <Alert variant="destructive">
                          <AlertDescription className="gap-3">
                            <p>
                              {t("page.gallery.failedToSearchLedgers")}:{" "}
                              {t(getErrorMessageKey(searchFailure))}
                            </p>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={retry}
                              loading={retrying}
                            >
                              {t("common.tryAgain")}
                            </Button>
                          </AlertDescription>
                        </Alert>
                      </div>
                    ) : isDropdownOpen ? (
                      <div
                        className="absolute z-50 w-full mt-1 bg-popover text-popover-foreground rounded-md border shadow-lg"
                        onKeyDown={(e) => {
                          // Show More sits outside the field; Escape there
                          // dismisses the list as it does from the field.
                          if (openingLedger || e.key !== "Escape") return;
                          e.preventDefault();
                          // Focus reopens the list, so close it after.
                          inputRef.current?.focus();
                          setIsDropdownOpen(false);
                          setHighlightedIndex(-1);
                        }}
                      >
                        <div
                          ref={dropdownRef}
                          id="ledger-search-listbox"
                          role="listbox"
                          className="max-h-[300px] overflow-auto"
                        >
                          {queryIsEligible && !searchIsSettled ? (
                            <div className="flex items-center justify-center py-8">
                              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                            </div>
                          ) : null}

                          {searchIsSettled && searchResults.length === 0 && (
                            <div className="p-4 text-center text-sm text-muted-foreground">
                              {t("page.gallery.noLedgersFound")}
                            </div>
                          )}

                          {normalizedQuery.length < 2 && (
                            <div className="p-4 text-center text-sm text-muted-foreground">
                              {t("collaboration.typeAtLeast2Characters")}
                            </div>
                          )}

                          {searchResults.length > 0 && (
                            <div className="p-1">
                              {searchResults.map((ledger, index) => (
                                <Link
                                  key={ledger.id}
                                  to="/ledger/$ledgerOwner/$ledgerName"
                                  params={decodeLedgerId(ledger.id)}
                                  preload={false}
                                  tabIndex={-1}
                                  id={`ledger-search-option-${index}`}
                                  data-index={index}
                                  className={cn(
                                    "flex items-center justify-between rounded-md px-3 py-2 cursor-pointer transition-colors",
                                    highlightedIndex === index
                                      ? "bg-accent text-accent-foreground"
                                      : "hover:bg-accent/50",
                                  )}
                                  onClick={(event) => {
                                    if (!isPlainClick(event)) return;
                                    event.preventDefault();
                                    handleLedgerSelect(ledger.id);
                                  }}
                                  onMouseMove={() => {
                                    if (!openingLedger)
                                      setHighlightedIndex(index);
                                  }}
                                  role="option"
                                  aria-selected={highlightedIndex === index}
                                  aria-busy={
                                    openingLedger?.id === ledger.id || undefined
                                  }
                                  aria-disabled={
                                    openingLedger !== null || undefined
                                  }
                                >
                                  <div className="flex flex-col flex-1 min-w-0">
                                    <span
                                      dir="auto"
                                      className="max-w-full self-start font-medium truncate"
                                    >
                                      {ledger.name}
                                    </span>
                                    {ledger.fullName &&
                                      ledger.fullName !== ledger.name && (
                                        <span
                                          dir="auto"
                                          className="max-w-full self-start text-sm text-muted-foreground truncate"
                                        >
                                          {ledger.fullName}
                                        </span>
                                      )}
                                    {ledger.description && (
                                      <span
                                        dir="auto"
                                        className="text-xs text-muted-foreground line-clamp-1 mt-0.5"
                                      >
                                        {ledger.description}
                                      </span>
                                    )}
                                  </div>
                                  {openingLedger?.id === ledger.id ? (
                                    <Loader2
                                      aria-hidden="true"
                                      className="h-4 w-4 ml-2 shrink-0 animate-spin motion-reduce:animate-none"
                                    />
                                  ) : (
                                    <Search className="h-4 w-4 text-muted-foreground ml-2 shrink-0" />
                                  )}
                                </Link>
                              ))}
                            </div>
                          )}
                        </div>
                        {/* A continuation is never a listbox child. */}
                        {showContinuation && (
                          <ContinuationControl
                            className="flex flex-col items-center gap-2 border-t p-2"
                            buttonClassName="w-full"
                            hasMore={hasMore}
                            loading={loadingMore}
                            itemCount={searchResults.length}
                            onLoadMore={loadMore}
                            label={t("page.gallery.showMoreLedgers")}
                            retryLabel={t("common.tryAgain")}
                            errorMessage={
                              loadMoreError
                                ? `${t("page.gallery.failedToSearchLedgers")}: ${t(getErrorMessageKey(loadMoreError))}`
                                : undefined
                            }
                            getEndFocusTarget={() => inputRef.current}
                          />
                        )}
                      </div>
                    ) : null}
                  </div>

                  {!isDropdownOpen &&
                    searchIsSettled &&
                    searchResults.length === 0 && <EmptyState />}
                </div>
              </CardContent>
            </Card>
          </main>
        </div>
      </div>
    </>
  );
}
