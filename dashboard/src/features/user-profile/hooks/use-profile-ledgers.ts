import { useApolloClient, useQuery } from "@apollo/client/react";
import {
  GetUserRepositoriesDocument,
  type UserRepository,
} from "@/graphql/definitions";
import { refusesUnknownField } from "@/common/apollo/links/newer-fields-link";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { dedupeByIdentity } from "./use-paginated-social-list";
import { profileLedgerReads, type LedgerCollectionSort } from "../lib/search";

/** The profile read's own ledgers, searched and sorted here as before m70. */
function searchedHere(
  repositories: UserRepository[],
  query: string,
  sort: LedgerCollectionSort,
): UserRepository[] {
  const search = query.trim().toLocaleLowerCase();
  return repositories
    .filter((repo) =>
      `${repo.name} ${repo.description || ""}`
        .toLocaleLowerCase()
        .includes(search),
    )
    .sort((a, b) =>
      sort === "name"
        ? a.name.localeCompare(b.name)
        : (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0) ||
          a.name.localeCompare(b.name),
    );
}

/**
 * A profile's ledgers for its collection, searched, sorted and counted by the
 * server across all of them (w3-routine/m70). The first page comes from
 * `useQuery`, so the loader's prefetch renders on the server; later pages are
 * read from the cache while rendering, so a restored `show` (Back, a shared
 * link) rebuilds the list at once when they are cached, and each missing page
 * is fetched until `show` ledgers are on screen. While a new search or sort
 * loads, the previous list stays up (`refreshing`).
 */
export function useProfileLedgers({
  username,
  query,
  sort,
  show,
  profileRepositories,
}: {
  username: string;
  query: string;
  sort: LedgerCollectionSort;
  show: number;
  /** The profile read's own newest ledgers, for an API without this read. */
  profileRepositories: UserRepository[];
}) {
  const client = useApolloClient();
  const reads = profileLedgerReads(username, query, sort);
  const { data, previousData, error, refetch } = useQuery(
    GetUserRepositoriesDocument,
    // A ledger created since the profile was last opened appears on return.
    { variables: reads.page, fetchPolicy: "cache-and-network" },
  );
  const unfiltered = useQuery(GetUserRepositoriesDocument, {
    variables: reads.inventory ?? reads.page,
    skip: !reads.inventory,
  });
  const scope = JSON.stringify(reads.page);
  const firstPage = useQueryRetry(error, refetch, scope);

  // A gateway older than this read refuses it by name; until production
  // serves it, the profile read's own newest ledgers stand in (remove then).
  const fallback = refusesUnknownField(error, "Query", "getUserRepositories");
  const fallbackRows = fallback
    ? searchedHere(profileRepositories, query, sort)
    : undefined;
  const current = fallbackRows
    ? { repositories: fallbackRows, total: fallbackRows.length }
    : data?.getUserRepositories;
  const shown = current ?? previousData?.getUserRepositories;

  const rows = [...(shown?.repositories ?? [])];
  let missingPage: number | undefined;
  let exhausted = false;
  if (current) {
    const wanted = Math.min(show, current.total);
    for (let page = 2; rows.length < wanted; page++) {
      const cached = client.readQuery({
        query: GetUserRepositoriesDocument,
        variables: { ...reads.page, page },
      })?.getUserRepositories.repositories;
      if (!cached) {
        missingPage = page;
        break;
      }
      // The collection shrank since the first page was read.
      if (cached.length === 0) {
        exhausted = true;
        break;
      }
      rows.push(...cached);
    }
  }
  // The next page `show` needs and the cache lacks; its arrival re-renders
  // the list above, which then asks for the page after it.
  const more = useQuery(GetUserRepositoriesDocument, {
    variables: { ...reads.page, page: missingPage ?? 2 },
    skip: missingPage === undefined,
    ssr: false,
  });

  const ledgers = dedupeByIdentity(rows, (row) => row.fullName);
  const total = shown?.total ?? 0;
  return {
    ledgers: ledgers.slice(0, show),
    /** Ledgers matching the search, across every page. */
    total,
    /** Every ledger the profile has, whatever the search; unknown until read. */
    inventory: fallback
      ? profileRepositories.length
      : reads.inventory
        ? unfiltered.data?.getUserRepositories.total
        : shown?.total,
    hasMore: !exhausted && Math.min(ledgers.length, show) < total,
    /** Nothing to show yet: the first read is in flight. */
    loading: !shown && !firstPage.failure,
    /** A new search or sort is loading behind the previous list. */
    refreshing: !current && Boolean(shown),
    /** The first page failed; offer Try Again in its place. */
    error: current ? undefined : firstPage.failure,
    /** A background re-read failed while the list stays up. */
    refreshError: fallback || !current ? undefined : error,
    retry: firstPage.retry,
    retrying: firstPage.retrying,
    loadingMore: missingPage !== undefined && !more.error,
    loadMoreError: more.error ?? null,
    retryLoadMore: () => void more.refetch().catch(() => {}),
  };
}
