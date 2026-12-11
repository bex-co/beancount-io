import type {
  GetUserRepositoriesQuery,
  GetUserRepositoriesQueryVariables,
  UserRepository,
} from "@/graphql/definitions";

/**
 * `getUserRepositories` over one profile's ledgers, as backend-v2 answers it
 * (w3-routine/m70), for tests that fake the API: `q` matches a name or
 * description ignoring case, `sort` orders by update (newest first) or name
 * (A–Z), and `total` counts every match.
 */
export function ledgerPage(
  ledgers: UserRepository[],
  variables: GetUserRepositoriesQueryVariables,
): GetUserRepositoriesQuery {
  const q = variables.q?.toLowerCase();
  const matches = ledgers
    .filter(
      (ledger) =>
        !q ||
        `${ledger.name} ${ledger.description ?? ""}`.toLowerCase().includes(q),
    )
    .sort((a, b) =>
      variables.sort === "name"
        ? a.name.localeCompare(b.name)
        : b.updatedAt.localeCompare(a.updatedAt),
    );
  const limit = variables.limit ?? 20;
  const start = ((variables.page ?? 1) - 1) * limit;
  return {
    getUserRepositories: {
      __typename: "UserRepositoryPage",
      total: matches.length,
      repositories: matches.slice(start, start + limit),
    },
  };
}

/**
 * `useProfileLedgers` as one server page over `ledgers` would answer it, for
 * tests about the tabs around the collection.
 */
export function localProfileLedgers(ledgers: UserRepository[], show: number) {
  return {
    ledgers: ledgers.slice(0, show),
    total: ledgers.length,
    inventory: ledgers.length,
    hasMore: show < ledgers.length,
    loading: false,
    refreshing: false,
    error: undefined,
    refreshError: undefined,
    retry: () => {},
    retrying: false,
    loadingMore: false,
    loadMoreError: null,
    retryLoadMore: () => {},
  };
}
