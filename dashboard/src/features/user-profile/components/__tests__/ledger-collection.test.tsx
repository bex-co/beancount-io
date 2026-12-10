import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import userEvent from "@testing-library/user-event";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import type {
  GetUserRepositoriesQueryVariables,
  UserRepository,
} from "@/graphql/definitions";
import { getScrollRestorationKey } from "@/common/lib/navigation/list-scroll-restoration";
import { userProfileSearchSchema } from "../../lib/search";
import { ledgerPage } from "../../__tests__/ledger-pages";
import { toast } from "sonner";
import { LedgerCollection } from "../ledger-collection";

vi.mock("@/common/hooks/use-translations", async () => {
  const { default: en } = await import("../../locales/en");
  return {
    useTranslations: () => ({
      i18n: { language: "en" },
      t: (key: string, params: Record<string, string | number> = {}) =>
        (en[key]?.message || key).replace(/\{(\w+)\}/g, (_, name: string) =>
          String(params[name]),
        ),
    }),
  };
});

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

function makeRepositories(length: number, digits = 2): UserRepository[] {
  return Array.from({ length }, (_, index) => ({
    __typename: "UserRepository",
    name: `ledger-${String(index).padStart(digits, "0")}`,
    fullName: `owner/ledger-${String(index).padStart(digits, "0")}`,
    description: index === 0 ? "Household budget" : null,
    isPrivate: index === 0,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
  }));
}

const repositories = makeRepositories(15);

type Variables = GetUserRepositoriesQueryVariables;

/**
 * The API's `getUserRepositories` over one profile's ledgers (`ledgerPage`),
 * recording each request. `failNext` answers a chosen request with an error
 * instead; `missingRead` answers as a gateway that predates the read.
 */
function serveLedgers(
  ledgers: UserRepository[],
  options: { missingRead?: boolean } = {},
) {
  const requests: Variables[] = [];
  const failures: ((variables: Variables) => boolean)[] = [];
  const link = new ApolloLink(
    (operation) =>
      new Observable((observer) => {
        const variables = operation.variables as Variables;
        requests.push(variables);
        const failing = failures.findIndex((matches) => matches(variables));
        setTimeout(() => {
          if (options.missingRead) {
            observer.next({
              errors: [
                {
                  message:
                    'Cannot query field "getUserRepositories" on type "Query".',
                  extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
                },
              ],
            });
            observer.complete();
            return;
          }
          if (failing !== -1) {
            failures.splice(failing, 1);
            observer.error(new Error("Ledger list unavailable"));
            return;
          }
          observer.next({ data: ledgerPage(ledgers, variables) });
          observer.complete();
        }, 0);
      }),
  );
  const client = new ApolloClient({ link, cache: new InMemoryCache() });
  clients.push(client);
  return {
    client,
    requests,
    /** Fail the next request that `matches`. */
    failNext(matches: (variables: Variables) => boolean) {
      failures.push(matches);
    },
  };
}

const clients: ApolloClient[] = [];
let server: ReturnType<typeof serveLedgers>;

function buildRouter(
  initialEntry: string,
  options: {
    ledgerLoader?: () => Promise<void>;
    repositories?: UserRepository[];
    scrollRestoration?: boolean;
  } = {},
) {
  const profileRepositories = options.repositories ?? repositories;
  const rootRoute = createRootRoute({ component: () => <Outlet /> });
  const profileRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/ledger/$username",
    validateSearch: (search) => userProfileSearchSchema.parse(search),
    component: function ProfileRoute() {
      const { username } = profileRoute.useParams();
      return (
        <LedgerCollection
          username={username}
          profileRepositories={profileRepositories}
        />
      );
    },
  });
  const ledgerRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/ledger/$ledgerOwner/$ledgerName",
    loader: options.ledgerLoader,
    component: () => <div data-testid="ledger-page">ledger</div>,
  });

  return createRouter({
    routeTree: rootRoute.addChildren([profileRoute, ledgerRoute]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
    scrollRestoration: options.scrollRestoration,
    getScrollRestorationKey,
    // A held loader must stay pending rather than swap in a pending component.
    defaultPendingMs: options.ledgerLoader ? Infinity : undefined,
  });
}

function renderServed(router: ReturnType<typeof buildRouter>) {
  render(
    <ApolloProvider client={server.client}>
      <RouterProvider router={router} />
    </ApolloProvider>,
  );
}

async function mountAt(
  initialEntry = "/ledger/owner",
  profileRepositories?: UserRepository[],
  scrollRestoration = false,
  serverOptions: { missingRead?: boolean } = {},
) {
  cleanup();
  server = serveLedgers(profileRepositories ?? repositories, serverOptions);
  const router = buildRouter(initialEntry, {
    repositories: profileRepositories,
    scrollRestoration,
  });
  await router.load();
  renderServed(router);
  await waitFor(() => {
    expect(screen.getByRole("searchbox")).toBeInTheDocument();
  });
  await waitFor(() => {
    expect(screen.queryByRole("status")).toBeInTheDocument();
  });
  return router;
}

afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
});

function mockWindowScroll() {
  let top = 0;
  const original = Object.getOwnPropertyDescriptor(window, "scrollY");
  Object.defineProperty(window, "scrollY", {
    configurable: true,
    get: () => top,
  });
  const scrollTo = vi
    .spyOn(window, "scrollTo")
    .mockImplementation((position?: number | ScrollToOptions, y?: number) => {
      top = (typeof position === "number" ? y : position?.top) ?? top;
    });
  return {
    async moveTo(value: number) {
      top = value;
      document.dispatchEvent(new Event("scroll"));
      // TanStack throttles recording user scroll events for 100 ms.
      await new Promise((resolve) => setTimeout(resolve, 125));
    },
    restore() {
      scrollTo.mockRestore();
      if (original) Object.defineProperty(window, "scrollY", original);
    },
  };
}

describe("LedgerCollection scroll restoration", () => {
  it("keeps the viewport through Show more and restores it on Back without another scroll", async () => {
    const scroll = mockWindowScroll();
    try {
      const router = await mountAt("/ledger/owner", makeRepositories(40), true);
      const user = userEvent.setup();
      await scroll.moveTo(1400);
      const button = screen.getByRole("button", { name: "Show more ledgers" });
      await user.click(button);
      await screen.findByText("Showing 24 of 40 ledgers");
      expect(window.scrollY).toBe(1400);
      expect(button).toHaveFocus();

      await user.click(screen.getAllByRole("link")[11]);
      await screen.findByTestId("ledger-page");
      await waitFor(() => expect(window.scrollY).toBe(0));
      await act(async () => router.history.back());
      await screen.findByText("Showing 24 of 40 ledgers");
      await waitFor(() => expect(window.scrollY).toBe(1400));
      await act(async () => router.history.forward());
      await screen.findByTestId("ledger-page");
      await waitFor(() => expect(window.scrollY).toBe(0));
    } finally {
      scroll.restore();
    }
  });

  it("keeps the viewport when a typed query reaches the URL", async () => {
    const scroll = mockWindowScroll();
    try {
      const router = await mountAt("/ledger/owner", repositories, true);
      const user = userEvent.setup();
      const input = screen.getByRole("searchbox");
      await scroll.moveTo(480);
      await user.type(input, "ledger");
      await waitFor(() =>
        expect(router.state.location.search.q).toBe("ledger"),
      );
      expect(window.scrollY).toBe(480);
      expect(input).toHaveFocus();
    } finally {
      scroll.restore();
    }
  });
});

describe("LedgerCollection discovery", () => {
  it("asks the server to search the whole collection, without outer whitespace", async () => {
    const user = userEvent.setup();
    await mountAt();
    expect(
      screen.queryByRole("heading", { name: "ledger-00" }),
    ).not.toBeInTheDocument();
    const input = screen.getByRole("searchbox", { name: "Search ledgers…" });
    await user.type(input, "  HOUSEHOLD  ");
    await waitFor(() => {
      expect(screen.getAllByRole("link")).toHaveLength(1);
    });
    expect(
      screen.getByRole("heading", { name: "ledger-00" }),
    ).toBeInTheDocument();
    expect(server.requests.at(-1)).toMatchObject({ q: "HOUSEHOLD", page: 1 });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Showing 1 of 1 ledgers",
    );
    // The heading still counts every ledger, not the matches.
    expect(
      screen.getByRole("heading", { name: /Ledgers/, level: 2 }),
    ).toHaveTextContent("Ledgers 15");
    await user.clear(input);
    await user.type(input, "LEDGER-14");
    await waitFor(() => {
      expect(screen.getAllByRole("link")).toHaveLength(1);
      expect(
        screen.getByRole("heading", { name: "ledger-14" }),
      ).toBeInTheDocument();
    });
  });

  it("sorts by recency by default and supports alphabetical browsing without mutating the data", async () => {
    const user = userEvent.setup();
    await mountAt();
    expect(screen.getAllByRole("link")[0]).toHaveAttribute(
      "href",
      "/ledger/owner/ledger-14",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Sort ledgers" }),
      "name",
    );
    await waitFor(() => {
      expect(screen.getAllByRole("link")[0]).toHaveAttribute(
        "href",
        "/ledger/owner/ledger-00",
      );
    });
    expect(server.requests.map((request) => request.sort)).toEqual([
      "updated",
      "name",
    ]);
    expect(repositories[0].name).toBe("ledger-00");
  });

  it("reveals all remaining ledgers and resets the visible page after a search is cleared", async () => {
    const user = userEvent.setup();
    await mountAt();
    expect(screen.getAllByRole("link")).toHaveLength(12);
    await user.click(screen.getByRole("button", { name: "Show more ledgers" }));
    await waitFor(() => {
      expect(screen.getAllByRole("link")).toHaveLength(15);
    });
    expect(
      screen.queryByRole("button", { name: "Show more ledgers" }),
    ).not.toBeInTheDocument();
    await user.type(screen.getByRole("searchbox"), "ledger-14");
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    await waitFor(() => {
      expect(screen.getAllByRole("link")).toHaveLength(12);
    });
    expect(screen.getByRole("searchbox")).toHaveFocus();
  });

  it("offers a recovery action for an unmatched query", async () => {
    const user = userEvent.setup();
    await mountAt();
    await user.type(screen.getByRole("searchbox"), "nonexistent");
    expect(
      await screen.findByText(/No ledgers match your search/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Showing 0 of 0 ledgers",
    );
    await user.click(
      screen.getAllByRole("button", { name: "Clear search" })[1],
    );
    await waitFor(() => {
      expect(screen.getAllByRole("link")).toHaveLength(12);
    });
    expect(screen.getByRole("searchbox")).toHaveFocus();
  });
});

describe("LedgerCollection keyboard focus through Show more ledgers", () => {
  it("keeps focus on the button while more remain, then moves it to the first ledger the last press reveals", async () => {
    const user = userEvent.setup();
    await mountAt("/ledger/owner", makeRepositories(30));
    const button = screen.getByRole("button", { name: "Show more ledgers" });
    button.focus();

    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(screen.getAllByRole("link")).toHaveLength(24);
    });
    expect(button).toHaveFocus();

    await user.keyboard("{Enter}");
    await waitFor(() => {
      expect(screen.getAllByRole("link")).toHaveLength(30);
    });
    expect(
      screen.queryByRole("button", { name: "Show more ledgers" }),
    ).not.toBeInTheDocument();
    expect(document.activeElement).not.toBe(document.body);
    // Ledger 25 of 30 by recency: the first one the press revealed.
    expect(screen.getAllByRole("link")[24]).toHaveFocus();
    expect(screen.getAllByRole("link")[24]).toHaveAttribute(
      "href",
      "/ledger/owner/ledger-05",
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Showing 30 of 30 ledgers",
    );
  });
});

describe("LedgerCollection pages through the server", () => {
  const many = makeRepositories(130, 3);
  const names = () =>
    screen
      .getAllByRole("link")
      .map((link) => link.getAttribute("href")?.split("/").at(-1));

  it("counts every ledger and asks for a page only when Show more passes what is loaded", async () => {
    const user = userEvent.setup();
    await mountAt("/ledger/owner", many);
    expect(
      screen.getByRole("heading", { name: /Ledgers/, level: 2 }),
    ).toHaveTextContent("Ledgers 130");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Showing 12 of 130 ledgers",
    );
    expect(screen.queryByText(/loaded/)).not.toBeInTheDocument();
    expect(server.requests).toEqual([
      { username: "owner", sort: "updated", page: 1, limit: 48 },
    ]);

    const more = () =>
      user.click(screen.getByRole("button", { name: "Show more ledgers" }));
    for (let press = 0; press < 3; press++) await more();
    expect(screen.getAllByRole("link")).toHaveLength(48);
    expect(server.requests).toHaveLength(1);

    await more();
    await waitFor(() => {
      expect(screen.getAllByRole("link")).toHaveLength(60);
    });
    expect(server.requests.at(-1)).toEqual({
      username: "owner",
      sort: "updated",
      page: 2,
      limit: 48,
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      "Showing 60 of 130 ledgers",
    );
  });

  it("restores a long revealed count A–Z by reading every page it needs", async () => {
    await mountAt("/ledger/owner?sort=name&show=600", many);
    await waitFor(() => {
      expect(screen.getAllByRole("link")).toHaveLength(130);
    });
    expect(names()[0]).toBe("ledger-000");
    expect(names().at(-1)).toBe("ledger-129");
    expect(server.requests.map((request) => request.page)).toEqual([1, 2, 3]);
    expect(
      screen.queryByRole("button", { name: "Show more ledgers" }),
    ).not.toBeInTheDocument();
  });

  it("finds a ledger the first page does not hold", async () => {
    await mountAt("/ledger/owner?q=ledger-000", many);
    await waitFor(() => {
      expect(names()).toEqual(["ledger-000"]);
    });
    expect(server.requests).toContainEqual({
      username: "owner",
      q: "ledger-000",
      sort: "updated",
      page: 1,
      limit: 48,
    });
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: /Ledgers/, level: 2 }),
      ).toHaveTextContent("Ledgers 130");
    });
  });

  it("keeps the list and offers Try Again when a later page fails", async () => {
    const user = userEvent.setup();
    await mountAt("/ledger/owner?show=48", many);
    server.failNext((variables) => variables.page === 2);
    await user.click(screen.getByRole("button", { name: "Show more ledgers" }));

    expect(
      await screen.findByText("Could not load more results."),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("link")).toHaveLength(48);
    await user.click(screen.getByRole("button", { name: "common.tryAgain" }));
    await waitFor(() => {
      expect(screen.getAllByRole("link")).toHaveLength(60);
    });
    expect(
      screen.queryByText("Could not load more results."),
    ).not.toBeInTheDocument();
  });

  it("offers Try Again in place when the first read fails", async () => {
    cleanup();
    server = serveLedgers(repositories);
    server.failNext(() => true);
    const router = buildRouter("/ledger/owner");
    await router.load();
    renderServed(router);

    const user = userEvent.setup();
    expect(
      await screen.findByText("Could not load this list."),
    ).toBeInTheDocument();
    expect(screen.queryByText("No ledgers")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "common.tryAgain" }));
    await waitFor(() => {
      expect(screen.getAllByRole("link")).toHaveLength(12);
    });
  });

  it("keeps the list and reports it when a background re-read fails", async () => {
    const user = userEvent.setup();
    const router = await mountAt();
    await user.click(screen.getAllByRole("link")[0]);
    await screen.findByTestId("ledger-page");
    server.failNext((variables) => variables.page === 1);
    await act(async () => router.history.back());

    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(screen.getAllByRole("link")).toHaveLength(12);
    expect(screen.queryByText("Could not load this list.")).toBeNull();
  });

  it("falls back to the profile's own ledgers on an API without the read", async () => {
    const user = userEvent.setup();
    await mountAt("/ledger/owner", repositories, false, { missingRead: true });
    expect(screen.getAllByRole("link")).toHaveLength(12);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Showing 12 of 15 ledgers",
    );
    await user.type(screen.getByRole("searchbox"), "household");
    await waitFor(() => {
      expect(names()).toEqual(["ledger-00"]);
    });
  });
});

describe("LedgerCollection state in the profile URL", () => {
  it("restores search, sorting, and the revealed count after opening a ledger and pressing Back", async () => {
    const user = userEvent.setup();
    const router = await mountAt("/ledger/owner?q=ledger-1&sort=name&show=24");

    expect(screen.getByRole("searchbox")).toHaveValue("ledger-1");
    expect(screen.getByRole("combobox", { name: "Sort ledgers" })).toHaveValue(
      "name",
    );
    // ledger-10…ledger-14 match, alphabetically ordered by the restored sort.
    expect(screen.getAllByRole("link")).toHaveLength(5);
    expect(screen.getAllByRole("link")[0]).toHaveAttribute(
      "href",
      "/ledger/owner/ledger-10",
    );

    await user.click(screen.getAllByRole("link")[0]);
    await waitFor(() => {
      expect(screen.getByTestId("ledger-page")).toBeInTheDocument();
    });

    await act(async () => {
      router.history.back();
    });

    await waitFor(() => {
      expect(screen.getByRole("searchbox")).toHaveValue("ledger-1");
    });
    expect(screen.getByRole("combobox", { name: "Sort ledgers" })).toHaveValue(
      "name",
    );
    expect(screen.getAllByRole("link")).toHaveLength(5);
  });

  it("restores a revealed page after a drill-down, and keeps tab intact", async () => {
    const user = userEvent.setup();
    const router = await mountAt("/ledger/owner?tab=overview");

    await user.click(screen.getByRole("button", { name: "Show more ledgers" }));
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        tab: "overview",
        show: 24,
      });
    });
    expect(screen.getAllByRole("link")).toHaveLength(15);

    await user.click(screen.getAllByRole("link")[0]);
    await waitFor(() => {
      expect(screen.getByTestId("ledger-page")).toBeInTheDocument();
    });

    await act(async () => {
      router.history.back();
    });

    await waitFor(() => {
      expect(screen.getAllByRole("link")).toHaveLength(15);
    });
    expect(router.state.location.search).toMatchObject({ tab: "overview" });
  });

  it("debounces typing into a single replaced history entry", async () => {
    const user = userEvent.setup();
    const router = await mountAt("/ledger/owner?tab=overview");
    const startLength = router.history.length;

    await user.type(screen.getByRole("searchbox"), "household");

    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        tab: "overview",
        q: "household",
      });
    });
    expect(router.history.length).toBe(startLength);

    await user.click(screen.getByRole("button", { name: "Clear search" }));
    await waitFor(() => {
      expect(router.state.location.search).not.toHaveProperty("q");
    });
    expect(router.state.location.search).toMatchObject({ tab: "overview" });
    expect(router.history.length).toBe(startLength);
  });

  it("coerces hostile collection params instead of failing to render", async () => {
    const router = await mountAt(
      `/ledger/owner?q=${encodeURIComponent('["x"]')}&sort=sideways&show=999999`,
    );

    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.getByRole("combobox", { name: "Sort ledgers" })).toHaveValue(
      "updated",
    );
    // Clamped against the live result count, never the absurd request.
    expect(screen.getAllByRole("link")).toHaveLength(15);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Showing 15 of 15 ledgers",
    );
    expect(router.state.location.search).toMatchObject({ sort: "sideways" });

    // A shrunken result set cannot keep claiming a large slice.
    await mountAt("/ledger/owner?q=ledger-14&show=600");
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Showing 1 of 1 ledgers",
    );
  });
});

describe("LedgerCollection navigation during a pending search write", () => {
  /**
   * The real race needs the ledger route to be *in flight* while the profile
   * component is still mounted: that is when the router resolves a relative
   * profile write against the pending destination's params.
   */
  function buildRaceRouter() {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    return {
      router: buildRouter("/ledger/owner", { ledgerLoader: () => held }),
      release,
    };
  }

  it("never rewrites the destination while a ledger read is in flight", async () => {
    const user = userEvent.setup();
    const { router, release } = buildRaceRouter();
    server = serveLedgers(repositories);
    await router.load();
    renderServed(router);
    await waitFor(() => {
      expect(screen.getByRole("searchbox")).toBeInTheDocument();
    });

    // Type, then leave without touching a card, so the departure flush does
    // not run and a debounced write really is still outstanding. The held
    // loader keeps the profile mounted while the ledger route is pending.
    await user.type(screen.getByRole("searchbox"), "ledger-00");
    act(() => {
      void router.navigate({
        to: "/ledger/$ledgerOwner/$ledgerName",
        params: { ledgerOwner: "owner", ledgerName: "ledger-00" },
      });
    });
    await waitFor(() => expect(router.state.isLoading).toBe(true));

    // Let the outstanding debounce fire against that pending destination.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    // The old failure interpolated the ledger route's params into the
    // profile's $username and landed on /ledger/undefined.
    const pending = router.state.pendingMatches?.at(-1)?.pathname ?? "";
    expect(pending + router.state.location.pathname).not.toContain("undefined");

    await act(async () => {
      release();
      await Promise.resolve();
    });
  });
});

describe("LedgerCollection search preserved across a fast departure", () => {
  it("restores the typed query on Back even when departure beat the debounce", async () => {
    const user = userEvent.setup();
    const router = await mountAt();

    // Type and open a card well inside the 250ms window (the newest ledger,
    // which the unsearched first page already shows).
    await user.type(screen.getByRole("searchbox"), "ledger-14");
    expect(router.state.location.search).not.toMatchObject({ q: "ledger-14" });

    await user.click(screen.getByRole("link", { name: /ledger-14/ }));
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/ledger/owner/ledger-14");
    });

    await act(async () => {
      router.history.back();
    });

    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/ledger/owner");
    });
    // The search the reader could still see when they left is the one they
    // come back to, along with its filtered result.
    expect(router.state.location.search).toMatchObject({ q: "ledger-14" });
    await waitFor(() => {
      expect(screen.getByRole("searchbox")).toHaveValue("ledger-14");
    });
  });
});

describe("LedgerCollection write ownership across departures", () => {
  it("never writes to another profile after the reader moves on", async () => {
    const user = userEvent.setup();
    const router = await mountAt();

    await user.type(screen.getByRole("searchbox"), "ledger-00");
    // Leave for a different profile entirely, without touching a card.
    act(() => {
      void router.navigate({
        to: "/ledger/$username",
        params: { username: "someone-else" },
      });
    });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/ledger/someone-else");
    });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    // The other profile's URL must not inherit this profile's draft.
    expect(router.state.location.pathname).toBe("/ledger/someone-else");
    expect(router.state.location.search).not.toMatchObject({ q: "ledger-00" });
  });

  it("keeps an uncommitted query when leaving outside the results grid", async () => {
    const user = userEvent.setup();
    const router = await mountAt();

    await user.type(screen.getByRole("searchbox"), "ledger-00");
    // A departure the old grid-bound flush did not cover: a header or tab
    // link, reached by tabbing out of the field rather than clicking a card.
    await user.tab();
    act(() => {
      void router.navigate({
        to: "/ledger/$ledgerOwner/$ledgerName",
        params: { ledgerOwner: "owner", ledgerName: "ledger-01" },
      });
    });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/ledger/owner/ledger-01");
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    // The destination is still intact — the stale-write guard has not been
    // traded away for the flush.
    expect(router.state.location.pathname).toBe("/ledger/owner/ledger-01");
    expect(router.state.location.pathname).not.toContain("undefined");

    await act(async () => {
      router.history.back();
    });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/ledger/owner");
    });
    // ...and the query the reader typed is what they come back to.
    expect(router.state.location.search).toMatchObject({ q: "ledger-00" });
    await waitFor(() => {
      expect(screen.getByRole("searchbox")).toHaveValue("ledger-00");
    });
  });

  it("lets a clear win over the flush the same gesture triggers", async () => {
    const user = userEvent.setup();
    const router = await mountAt();

    // Clicking Clear blurs the field first, so the flush writes the very text
    // the click is about to remove. The clear must still be what survives.
    await user.type(screen.getByRole("searchbox"), "ledger-14");
    await user.click(screen.getByRole("button", { name: "Clear search" }));

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });

    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(router.state.location.search).not.toMatchObject({ q: "ledger-14" });
    await waitFor(() => {
      expect(screen.getAllByRole("link")).toHaveLength(12);
    });
  });

  it("commits a cleared search when the reader opens a card", async () => {
    const user = userEvent.setup();
    const router = await mountAt("/ledger/owner?q=ledger-00");
    expect(screen.getByRole("searchbox")).toHaveValue("ledger-00");

    // Clear, then leave immediately — the cleared state must reach the URL.
    await user.clear(screen.getByRole("searchbox"));
    await user.click(screen.getAllByRole("link")[0]!);
    await waitFor(() => {
      expect(router.state.location.pathname).toMatch(/\/ledger\/owner\/.+/);
    });

    await act(async () => {
      router.history.back();
    });
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/ledger/owner");
    });
    expect(router.state.location.search).not.toMatchObject({ q: "ledger-00" });
  });

  it("keeps sort and show while committing a fast-typed query", async () => {
    const user = userEvent.setup();
    const router = await mountAt("/ledger/owner?sort=name&show=24");

    await user.type(screen.getByRole("searchbox"), "ledger-0");
    await user.click(screen.getByRole("link", { name: /ledger-00/ }));
    await waitFor(() => {
      expect(router.state.location.pathname).toMatch(/\/ledger\/owner\/.+/);
    });

    await act(async () => {
      router.history.back();
    });
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ q: "ledger-0" });
    });
    // The other validated list state rides along untouched.
    expect(router.state.location.search).toMatchObject({ sort: "name" });
  });
});
