import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GetUserRepositoriesQueryVariables } from "@/graphql/definitions";
import { ledgerPage } from "@/features/user-profile/__tests__/ledger-pages";
import type { RouterContext } from "@/common/types/router-context";
import {
  parseRouterSearch,
  rewriteSearchInput,
} from "@/common/lib/search-params/router-search";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { Route as ProfileRoute } from "../ledger.$username";

vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");

// The social lists and Follow are not under test; nothing here writes.
const emptyList = {
  total: 0,
  loading: false,
  loadingMore: false,
  hasMore: false,
  error: null,
  loadMoreError: null,
  loadMore: vi.fn(),
  retryLoadMore: vi.fn(),
  refetch: vi.fn(),
};
vi.mock("@/features/user-profile/hooks/use-user-followers", () => ({
  useUserFollowers: () => ({ ...emptyList, followers: [] }),
}));
vi.mock("@/features/user-profile/hooks/use-user-following", () => ({
  useUserFollowing: () => ({ ...emptyList, following: [] }),
}));
vi.mock("@/features/user-profile/hooks/use-user-starred-repos", () => ({
  useUserStarredRepos: () => ({ ...emptyList, starredRepos: [] }),
}));
vi.mock("@/features/user-profile/components/follow-button", () => ({
  FollowButton: () => null,
}));

const clients: ApolloClient[] = [];

afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
});

const ledgers = ["house", "trip"].map((name) => ({
  __typename: "UserRepository" as const,
  name,
  fullName: `alice/${name}`,
  description: null,
  isPrivate: false,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-02T00:00:00Z",
}));

/** Opens `entry` through the real route's search validation and page. */
async function mountProfile(entry: string) {
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          if (operation.operationName === "GetUserRepositories") {
            observer.next({
              data: ledgerPage(
                ledgers,
                operation.variables as GetUserRepositoriesQueryVariables,
              ),
            });
            observer.complete();
            return;
          }
          observer.next({
            data: {
              getUserProfile: {
                __typename: "PublicUserProfileResponse",
                isFollowing: false,
                profile: {
                  __typename: "UserProfile",
                  username: "alice",
                  fullName: "Alice",
                  avatarUrl: null,
                  bio: null,
                  location: null,
                  website: null,
                  followersCount: 2,
                  followingCount: 3,
                  starredReposCount: 0,
                  created: null,
                },
                activities: [],
                repositories: ledgers,
              },
            },
          });
          observer.complete();
        }),
    ),
  });
  clients.push(client);
  const localization = createLocalization();
  const rootRoute = createRootRouteWithContext<RouterContext>()({
    component: Outlet,
  });
  const profileRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/ledger/$username",
    validateSearch: ProfileRoute.options.validateSearch,
    component: ProfileRoute.options.component,
  });
  const ledgerRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/ledger/$ledgerOwner/$ledgerName",
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([profileRoute, ledgerRoute]),
    context: { client, localization, userProfile: null },
    history: createMemoryHistory({ initialEntries: [entry] }),
    parseSearch: parseRouterSearch,
    rewrite: { input: rewriteSearchInput },
    isServer: false,
  });
  await router.load();
  await act(async () => {
    render(
      <LocalizationProvider localization={localization}>
        <ApolloProvider client={client}>
          <RouterProvider router={router} />
        </ApolloProvider>
      </LocalizationProvider>,
    );
  });
  await screen.findByRole("tablist");
  return router;
}

async function expectLedgersTab() {
  await waitFor(() =>
    expect(screen.getByRole("tab", { selected: true })).toHaveAccessibleName(
      "Ledgers",
    ),
  );
  // The collection's search shows once its first page has loaded.
  expect(screen.getByRole("tabpanel", { name: "Ledgers" })).toContainElement(
    await screen.findByRole("searchbox", { name: "Search ledgers…" }),
  );
}

/**
 * The router lays the validated search over the raw URL search, so a tab the
 * schema could not read must not survive as the raw value and select nothing
 * (w5/1249, the gap left by w3-routine/630).
 */
describe("/ledger/$username ?tab=", () => {
  it.each(["follower", "bogus", "123", "%7B%7D"])(
    "an unknown ?tab=%s opens the Ledgers tab and leaves the URL",
    async (tab) => {
      const router = await mountProfile(`/ledger/alice?tab=${tab}`);
      await expectLedgersTab();
      await waitFor(() => expect(router.state.location.search).toEqual({}));
    },
  );

  it("reads ?tab=ledgers, the name the tab shows, as the Ledgers tab", async () => {
    const router = await mountProfile("/ledger/alice?tab=Ledgers");
    await expectLedgersTab();
    await waitFor(() =>
      expect(router.state.location.search).toEqual({ tab: "overview" }),
    );
  });

  it("keeps the collection's search and sort beside an unknown tab", async () => {
    const router = await mountProfile(
      "/ledger/alice?tab=follower&q=house&sort=name",
    );
    await expectLedgersTab();
    expect(screen.getByRole("searchbox")).toHaveValue("house");
    await waitFor(() =>
      expect(router.state.location.search).toEqual({
        q: "house",
        sort: "name",
      }),
    );
  });

  it.each([
    ["", undefined, "Ledgers"],
    ["?tab=overview", "overview", "Ledgers"],
    ["?tab=Followers", "followers", /Followers/],
  ])(
    "opens /ledger/alice%s on its own tab, as before",
    async (query, tab, name) => {
      const router = await mountProfile(`/ledger/alice${query}`);
      await waitFor(() =>
        expect(
          screen.getByRole("tab", { selected: true }),
        ).toHaveAccessibleName(name),
      );
      expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
      await waitFor(() =>
        expect(router.state.location.search).toEqual(tab ? { tab } : {}),
      );
    },
  );
});

it.each(["2016", "10.50", "1e3", "true", "2026", "qa"])(
  "keeps the literal profile search ?q=%s",
  async (q) => {
    const router = await mountProfile(`/ledger/alice?q=${q}`);
    await expectLedgersTab();
    expect(screen.getByRole("searchbox")).toHaveValue(q);
    expect(router.state.location.search.q).toBe(q);
  },
);
