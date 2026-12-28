import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  retainSearchParams,
} from "@tanstack/react-router";
import { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LedgerLayout } from "@/common/components/ledger-layout";
import { accountsActionSearchSchema } from "@/common/lib/ledger-action-search";
import { ledgerFilterSearchSchema } from "@/common/lib/ledger-search-params";
import { GetLedgerDocument } from "@/graphql/definitions";
import LedgerAccountsPage from "../index";

const viewport = vi.hoisted(() => ({ isMobile: false }));

const accounts = [
  {
    account: "Assets:Cash",
    openedAt: "2024-01-01",
    closedAt: null,
    entryCount: 4,
    referenceCount: 4,
    balance: { USD: "10.00" },
  },
  {
    account: "Assets:Bank:Checking",
    openedAt: "2024-01-02",
    closedAt: null,
    entryCount: 7,
    referenceCount: 7,
    balance: { USD: "250.00" },
  },
  {
    account: "Expenses:Cash-Advance-Fees",
    openedAt: "2024-01-03",
    closedAt: null,
    entryCount: 1,
    referenceCount: 1,
    balance: null,
  },
  {
    account: "Income:Salary",
    openedAt: "2024-01-04",
    closedAt: null,
    entryCount: 2,
    referenceCount: 2,
    balance: null,
  },
];
let accountDirectives = accounts;
let canWrite = true;

// The failed-renewal banner reads billing state the shell under test does
// not provide; it has its own tests.
vi.mock("@/common/components/billing/failed-renewal-banner", () => ({
  FailedRenewalBanner: () => null,
}));
vi.mock("@/common/components/billing/billing-status-banner", () => ({
  BillingStatusBanner: () => null,
}));
vi.mock(
  "@/common/components/ledger-layout/limit-refusal-reader-provider",
  () => ({
    LimitRefusalReaderProvider: ({ children }: { children: React.ReactNode }) =>
      children,
  }),
);
vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ refetchQueries: async () => [] }),
  useQuery: (query: unknown) => ({
    data:
      query === GetLedgerDocument
        ? {
            getLedger: {
              id: "alice/books",
              name: "My books",
              options: { operatingCurrency: ["USD"] },
              favaOptions: { conversionCurrencies: [] },
            },
          }
        : { getLedgerAccountDirectives: accountDirectives },
    loading: false,
    error: undefined,
  }),
}));

vi.mock("@/common/hooks/use-mobile", () => ({
  useIsMobile: () => viewport.isMobile,
}));
vi.mock(
  "@/common/providers/react-native-bridge-provider/react-native-bridge",
  () => ({ isReactNative: () => false }),
);
vi.mock("@/common/components/ledger-layout/ledger-sidebar", () => ({
  LedgerSidebar: () => null,
}));
vi.mock(
  "@/common/components/ledger-layout/ledger-layout-background-queries",
  () => ({ LedgerLayoutBackgroundQueries: () => null }),
);
vi.mock("@/common/components/ledger-layout/layout-header", () => ({
  LayoutHeader: () => null,
}));
vi.mock("@/common/components/ui/sidebar", () => ({
  SidebarProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  LedgerProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useLedger: () => ({
    ledgerName: "My books",
    ledgerData: {
      options: {
        nameAssets: "Assets",
        nameLiabilities: "Liabilities",
        nameEquity: "Equity",
        nameIncome: "Income",
        nameExpenses: "Expenses",
      },
    },
  }),
}));

vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite }),
}));

vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useApolloCacheClear: () => vi.fn(),
  useLedgerWriteRefresh: () => vi.fn(),
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string) => key,
    i18n: { language: "en" },
  }),
}));

vi.mock("../open-account-dialog", () => ({
  OpenAccountDialog: ({ open }: { open: boolean }) => (
    <div data-testid="open-account-dialog" data-open={String(open)} />
  ),
}));
vi.mock("../delete-account-dialog", () => ({
  DeleteAccountDialog: () => null,
}));
vi.mock("../close-account-dialog", () => ({ CloseAccountDialog: () => null }));

function buildRouter(initialEntry: string) {
  const rootRoute = createRootRoute({ component: () => <Outlet /> });
  const ledgerRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/ledger/$ledgerOwner/$ledgerName",
    // Mirrors the real parent route: it owns the shared ledger filters and
    // drops every other key, so list-local params are the child's business.
    validateSearch: (search) => ledgerFilterSearchSchema.parse(search),
    search: {
      middlewares: [retainSearchParams(["account", "filter", "time"])],
    },
    component: LedgerLayout,
  });
  const accountsRoute = createRoute({
    getParentRoute: () => ledgerRoute,
    path: "/accounts",
    validateSearch: (search) => accountsActionSearchSchema.parse(search),
    component: LedgerAccountsPage,
  });
  const accountRoute = createRoute({
    getParentRoute: () => ledgerRoute,
    path: "/account/$accountName",
    component: () => <div data-testid="account-page">account detail</div>,
  });

  return createRouter({
    routeTree: rootRoute.addChildren([
      ledgerRoute.addChildren([accountsRoute, accountRoute]),
    ]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });
}

async function mountAt(initialEntry: string) {
  cleanup();
  const router = buildRouter(initialEntry);
  await router.load();
  render(<RouterProvider router={router} />);
  await waitFor(() => {
    expect(screen.getByTestId("open-account-dialog")).toBeInTheDocument();
  });
  return router;
}

function searchBox() {
  return screen.getByRole("textbox", { name: "page.accounts.searchAccounts" });
}

function searchClear() {
  return within(searchBox().parentElement!).getByRole("button", {
    name: "common.clearInput",
  });
}

/** The type chips share names with the account-prefix buttons in the rows. */
function typeChip(name: string) {
  return within(
    screen.getByRole("group", { name: "page.accounts.type" }),
  ).getByRole("button", { name });
}

function accountNames() {
  return screen
    .queryAllByRole("link")
    .map((link) => link.getAttribute("aria-label"))
    .filter((label): label is string =>
      accountDirectives.some((account) => account.account === label),
    );
}

afterEach(() => {
  cleanup();
});

describe("accounts list filters in the URL", () => {
  beforeEach(() => {
    viewport.isMobile = false;
    accountDirectives = accounts;
    canWrite = true;
  });

  it.each([true, false])(
    "explains an empty ledger and offers Open Account to writers (canWrite=%s)",
    async (writer) => {
      accountDirectives = [];
      canWrite = writer;
      const router = await mountAt("/ledger/alice/books/accounts");

      const message = screen.getByText("page.accounts.noAccountsYet");
      const action = within(message.parentElement!).queryByRole("link", {
        name: "page.accounts.openAccount",
      });
      expect(
        screen.queryByText("page.accounts.noAccountsMatchFilters"),
      ).toBeNull();
      if (!writer) {
        expect(action).toBeNull();
        return;
      }

      await userEvent.click(action!);
      await waitFor(() =>
        expect(router.state.location.search).toEqual({
          action: "open-account",
        }),
      );
      expect(screen.getByTestId("open-account-dialog")).toHaveAttribute(
        "data-open",
        "true",
      );
    },
  );

  it("keeps the empty search message and Clear when accounts exist", async () => {
    const router = await mountAt("/ledger/alice/books/accounts?search=zzz");
    const message = screen.getByText("page.accounts.noMatchFor");
    const state = within(message.parentElement!);
    expect(
      state.queryByRole("link", { name: "page.accounts.openAccount" }),
    ).toBeNull();
    await userEvent.click(
      state.getByRole("button", { name: "common.clearInput" }),
    );
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(accountNames()).toHaveLength(accounts.length);
  });

  it.each([
    ["cafe", "Assets:Café"],
    ["cafe\u0301", "Assets:Café"],
    ["dien-nuoc", "Expenses:Điện-nước"],
    ["oplaty", "Expenses:Opłaty"],
  ])("matches %j to %s on the Accounts page", async (query, account) => {
    accountDirectives = [
      ...accounts,
      { ...accounts[0], account: "Assets:Café" },
      { ...accounts[0], account: "Expenses:Điện-nước" },
      { ...accounts[0], account: "Expenses:Opłaty" },
    ];
    const router = await mountAt(
      `/ledger/alice/books/accounts?search=${encodeURIComponent(query)}`,
    );
    expect(searchBox()).toHaveValue(query);
    expect(router.state.location.search).toMatchObject({ search: query });
    expect(accountNames()).toEqual([account]);
  });

  // A name pasted from a statement or spreadsheet often carries a space at
  // either end; it found nothing (w2/108).
  it("matches an account through spaces around the search, keeping the text", async () => {
    const user = userEvent.setup();
    const router = await mountAt("/ledger/alice/books/accounts");
    await user.type(searchBox(), "  cash  ");
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        search: "  cash  ",
      });
    });
    expect(searchBox()).toHaveValue("  cash  ");
    expect(accountNames()).toEqual([
      "Assets:Cash",
      "Expenses:Cash-Advance-Fees",
    ]);

    // A reload of that URL repeats the match.
    await mountAt("/ledger/alice/books/accounts?search=%20%20cash%20%20");
    expect(accountNames()).toEqual([
      "Assets:Cash",
      "Expenses:Cash-Advance-Fees",
    ]);
  });

  it("treats a whitespace-only search as no search", async () => {
    await mountAt("/ledger/alice/books/accounts?search=%20%20%20");
    expect(accountNames()).toHaveLength(accounts.length);
  });

  it.each([
    { isMobile: false, firstSearch: "Checking", nextSearch: "Cash" },
    { isMobile: true, firstSearch: "Checking", nextSearch: "Cash" },
    {
      isMobile: false,
      firstSearch: "no-matching-account",
      nextSearch: "Checking",
    },
    {
      isMobile: true,
      firstSearch: "no-matching-account",
      nextSearch: "Checking",
    },
  ])(
    "returns keyboard Clear to search and supports the next search (mobile=$isMobile, first=$firstSearch)",
    async ({ isMobile, firstSearch, nextSearch }) => {
      viewport.isMobile = isMobile;
      const user = userEvent.setup();
      const router = await mountAt(
        "/ledger/alice/books/accounts?type=Assets&time=2017-09",
      );
      const input = searchBox();
      const historyLength = router.history.length;
      await user.type(input, firstSearch);
      await waitFor(() => {
        expect(router.state.location.search).toMatchObject({
          search: firstSearch,
        });
      });
      expect(accountNames()).toEqual(
        firstSearch === "Checking" ? ["Assets:Bank:Checking"] : [],
      );
      const clear = searchClear();
      await user.tab();
      expect(clear).toHaveFocus();
      await user.keyboard("{Enter}");

      await waitFor(() => {
        expect(router.state.location.search).toEqual({
          type: "Assets",
          time: "2017-09",
        });
      });
      expect(searchBox()).toBe(input);
      expect(input).toHaveValue("");
      expect(input).toHaveFocus();
      expect(clear).not.toBeInTheDocument();
      expect(typeChip("Assets")).toHaveAttribute("aria-pressed", "true");
      // Sorted by name within the type.
      expect(accountNames()).toEqual(["Assets:Bank:Checking", "Assets:Cash"]);

      // No click or programmatic refocus: these keys must reach the input
      // after its focused Clear button disappears.
      await user.keyboard(nextSearch);
      await waitFor(() => {
        expect(router.state.location.search).toEqual({
          search: nextSearch,
          type: "Assets",
          time: "2017-09",
        });
      });
      expect(input).toHaveValue(nextSearch);
      expect(input).toHaveFocus();
      const matchingAccount =
        nextSearch === "Cash" ? "Assets:Cash" : "Assets:Bank:Checking";
      expect(accountNames()).toEqual([matchingAccount]);
      expect(router.history.length).toBe(historyLength);

      await user.click(screen.getByRole("link", { name: matchingAccount }));
      await screen.findByTestId("account-page");
      await act(async () => router.history.back());
      await waitFor(() => expect(searchBox()).toHaveValue(nextSearch));
      expect(router.state.location.search).toEqual({
        search: nextSearch,
        type: "Assets",
        time: "2017-09",
      });
      expect(accountNames()).toEqual([matchingAccount]);
    },
  );

  it.each([false, true])(
    "returns pointer Clear to search while retaining type and time (mobile=%s)",
    async (isMobile) => {
      viewport.isMobile = isMobile;
      const user = userEvent.setup();
      const router = await mountAt(
        "/ledger/alice/books/accounts?type=Assets&time=2017-09",
      );
      const input = searchBox();
      await user.type(input, "Cash");
      expect(accountNames()).toEqual(["Assets:Cash"]);
      await user.click(searchClear());
      await waitFor(() => {
        expect(router.state.location.search).toEqual({
          type: "Assets",
          time: "2017-09",
        });
      });
      expect(input).toHaveValue("");
      expect(input).toHaveFocus();
      await user.keyboard("Checking");
      await waitFor(() => {
        expect(router.state.location.search).toMatchObject({
          search: "Checking",
        });
      });
      expect(input).toHaveValue("Checking");
      expect(accountNames()).toEqual(["Assets:Bank:Checking"]);
    },
  );

  it.each([false, true])(
    "retains the search input, focus and caret across each typed character (mobile=%s)",
    async (isMobile) => {
      viewport.isMobile = isMobile;
      const user = userEvent.setup();
      const router = await mountAt("/ledger/alice/books/accounts");
      const input = searchBox() as HTMLInputElement;
      await user.click(input);

      let typed = "";
      for (const character of "Checking") {
        await user.keyboard(character);
        typed += character;
        await waitFor(() => {
          expect(router.state.location.search).toMatchObject({ search: typed });
        });
        expect(searchBox()).toBe(input);
        expect(input).toHaveFocus();
        expect(input.selectionStart).toBe(typed.length);
        expect(input.selectionEnd).toBe(typed.length);
      }

      expect(accountNames()).toEqual(["Assets:Bank:Checking"]);
      await user.keyboard("{ArrowLeft}{ArrowLeft}");
      expect(input.selectionStart).toBe(6);
      await user.keyboard("x");
      await waitFor(() => {
        expect(router.state.location.search).toMatchObject({
          search: "Checkixng",
        });
      });
      expect(searchBox()).toBe(input);
      expect(input).toHaveFocus();
      expect(input.selectionStart).toBe(7);
      expect(input.selectionEnd).toBe(7);
    },
  );

  it.each([false, true])(
    "retains the type button's focus after keyboard selection (mobile=%s)",
    async (isMobile) => {
      viewport.isMobile = isMobile;
      const user = userEvent.setup();
      const router = await mountAt("/ledger/alice/books/accounts");
      const button = typeChip("Expenses");
      button.focus();
      await user.keyboard("{Enter}");

      await waitFor(() => {
        expect(router.state.location.search).toMatchObject({
          type: "Expenses",
        });
      });
      expect(typeChip("Expenses")).toBe(button);
      expect(button).toHaveFocus();
      expect(button).toHaveAttribute("aria-pressed", "true");
      expect(accountNames()).toEqual(["Expenses:Cash-Advance-Fees"]);
    },
  );

  it("gates the forced-colors highlight on the chosen type chip (w4/m43)", async () => {
    // Forced colors draws every chip's border, so only the selected chip's
    // system highlight tells the chosen type apart.
    await mountAt("/ledger/alice/books/accounts?type=Assets");

    for (const name of ["Assets", "page.accounts.allTypes"]) {
      expect(typeChip(name)).toHaveClass("aria-pressed:forced-selected");
    }
    expect(typeChip("Assets")).toHaveAttribute("aria-pressed", "true");
    expect(typeChip("page.accounts.allTypes")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("restores search and type after opening an account and pressing Back, then Forward", async () => {
    const user = userEvent.setup();
    const router = await mountAt(
      "/ledger/alice/books/accounts?search=cash&type=Assets",
    );

    expect(searchBox()).toHaveValue("cash");
    expect(typeChip("Assets")).toHaveAttribute("aria-pressed", "true");
    expect(accountNames()).toEqual(["Assets:Cash"]);

    await user.click(screen.getByRole("link", { name: "Assets:Cash" }));
    await waitFor(() => {
      expect(screen.getByTestId("account-page")).toBeInTheDocument();
    });

    await act(async () => {
      router.history.back();
    });

    await waitFor(() => {
      expect(searchBox()).toHaveValue("cash");
    });
    expect(accountNames()).toEqual(["Assets:Cash"]);
    expect(typeChip("Assets")).toHaveAttribute("aria-pressed", "true");

    await act(async () => {
      router.history.forward();
    });
    await waitFor(() => {
      expect(screen.getByTestId("account-page")).toBeInTheDocument();
    });
  });

  it("restores the filtered list from a reloaded URL", async () => {
    const router = await mountAt(
      "/ledger/alice/books/accounts?search=cash&type=Expenses",
    );
    const href = router.state.location.href;

    await mountAt(href);
    expect(searchBox()).toHaveValue("cash");
    expect(accountNames()).toEqual(["Expenses:Cash-Advance-Fees"]);
  });

  it("writes typed searches and type picks without stacking history entries", async () => {
    const user = userEvent.setup();
    const router = await mountAt("/ledger/alice/books/accounts");
    const startLength = router.history.length;

    await user.type(searchBox(), "cash");
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ search: "cash" });
    });
    expect(accountNames()).toEqual([
      "Assets:Cash",
      "Expenses:Cash-Advance-Fees",
    ]);

    await user.click(typeChip("Income"));
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({ type: "Income" });
    });
    expect(router.history.length).toBe(startLength);
  });

  it("clears both filter keys from the URL", async () => {
    const user = userEvent.setup();
    const router = await mountAt(
      "/ledger/alice/books/accounts?search=nothing-matches&type=Assets",
    );

    // Two controls carry this label: the input's inline clear, then the empty
    // state's "Clear" which drops every filter.
    const clearButtons = screen.getAllByRole("button", {
      name: "common.clearInput",
    });
    expect(clearButtons).toHaveLength(2);
    await user.click(clearButtons[1]);

    await waitFor(() => {
      expect(router.state.location.search).toEqual({});
    });
    expect(router.state.location.searchStr).toBe("");
    expect(searchBox()).toHaveValue("");
    expect(typeChip("page.accounts.allTypes")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it.each([
    { isMobile: false, via: "keyboard" },
    { isMobile: true, via: "keyboard" },
    { isMobile: false, via: "pointer" },
  ])(
    "returns the empty state's Clear to search for the next query (mobile=$isMobile, $via, w4/340)",
    async ({ isMobile, via }) => {
      viewport.isMobile = isMobile;
      const user = userEvent.setup();
      const router = await mountAt("/ledger/alice/books/accounts");
      await user.click(typeChip("Assets"));
      const input = searchBox();
      await user.type(input, "no-matching-account");
      await waitFor(() => expect(accountNames()).toEqual([]));

      const reset = screen
        .getAllByRole("button", { name: "common.clearInput" })
        .find((button) => button !== searchClear())!;
      if (via === "keyboard") {
        reset.focus();
        await user.keyboard("{Enter}");
      } else {
        await user.click(reset);
      }

      // The reset drops search and type; focus lands back in the search.
      await waitFor(() => expect(router.state.location.search).toEqual({}));
      expect(reset).not.toBeInTheDocument();
      expect(searchBox()).toBe(input);
      expect(input).toHaveValue("");
      expect(input).toHaveFocus();
      expect(typeChip("page.accounts.allTypes")).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      // Keys typed straight away, without a refocus, search again.
      await user.keyboard("Cash");
      expect(input).toHaveValue("Cash");
      await waitFor(() =>
        expect(router.state.location.search).toEqual({ search: "Cash" }),
      );
      expect(accountNames().length).toBeGreaterThan(0);
      expect(accountNames().every((name) => /cash/i.test(name))).toBe(true);
    },
  );

  it("keeps pasted input consistent with the bounded search URL", async () => {
    const user = userEvent.setup();
    const router = await mountAt("/ledger/alice/books/accounts");
    await user.click(searchBox());
    await user.paste("x".repeat(105));
    await waitFor(() => {
      expect(router.state.location.search).toMatchObject({
        search: "x".repeat(100),
      });
    });
    expect(searchBox()).toHaveValue("x".repeat(100));
    expect(searchBox()).toHaveFocus();
  });

  it("coerces hostile filter values instead of failing to render", async () => {
    const longQuery = "a".repeat(250);
    const router = await mountAt(
      `/ledger/alice/books/accounts?search=${longQuery}&type=Not%3AA%3AType`,
    );

    // Truncated, not rejected: the page still renders with a usable input, and
    // the unknown root name falls back to every type.
    expect(searchBox()).toHaveValue("a".repeat(100));
    expect(typeChip("page.accounts.allTypes")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(router.state.location.search).toMatchObject({ type: "Not:A:Type" });
    expect(accountNames()).toEqual([]);

    // Non-text values (arrays, objects, booleans) drop out entirely.
    await mountAt(
      `/ledger/alice/books/accounts?search=${encodeURIComponent('["x"]')}&type=${encodeURIComponent('{"bad":1}')}`,
    );
    expect(searchBox()).toHaveValue("");
    expect(typeChip("page.accounts.allTypes")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(accountNames()).toHaveLength(accounts.length);
  });
});
