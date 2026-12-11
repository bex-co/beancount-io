import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  fireEvent,
  render as renderComponent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { renderToString } from "react-dom/server";
import {
  RouterContextProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import type { ReactNode } from "react";
import { userEvent } from "@testing-library/user-event";
import { AccountCombobox } from "../go-to-account";
import { SidebarProvider, useSidebar } from "@/common/components/ui/sidebar";
import { matchesViewport } from "@/test/viewport-media";

vi.mock("@apollo/client/react", () => ({
  useQuery: vi.fn(),
}));

// Import useQuery after mocking to get the mocked version
import { useQuery } from "@apollo/client/react";

const mockUseQuery = useQuery as ReturnType<typeof vi.fn>;

describe("AccountCombobox", () => {
  const user = userEvent.setup();

  beforeEach(() => {
    vi.clearAllMocks();

    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: matchesViewport(query),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));

    // Default mock for useQuery
    mockUseQuery.mockReturnValue({
      data: {
        getLedgerAccounts: [
          "Assets:Bank:Checking",
          "Expenses:Groceries",
          "Income:Salary",
        ],
      },
      loading: false,
      error: undefined,
      refetch: vi.fn(),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("shows each account subtree together when the sidebar search is empty", async () => {
    mockUseQuery.mockReturnValue({
      data: {
        getLedgerAccounts: [
          "Debts:Card",
          "Assets:Bank-Reserve",
          "Assets:Bank:Checking",
        ],
      },
      loading: false,
    });
    await render(
      <SidebarProvider>
        <AccountCombobox>
          <button>Go to Account</button>
        </AccountCombobox>
      </SidebarProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Go to Account" }));
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual([
      "Assets",
      "Assets:Bank",
      "Assets:Bank:Checking",
      "Assets:Bank-Reserve",
      "Debts",
      "Debts:Card",
    ]);
  });

  it("opens account search on the first activation after hydration", async () => {
    const router = await accountSearchRouter();
    const ui = (
      <RouterContextProvider router={router}>
        <SidebarProvider>
          <AccountCombobox>
            <button>Go to Account</button>
          </AccountCombobox>
        </SidebarProvider>
      </RouterContextProvider>
    );
    const container = document.createElement("div");
    container.innerHTML = renderToString(ui);
    const trigger = within(container).getByRole("button", {
      name: "Go to Account",
    });
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    const onRecoverableError = vi.fn();
    document.body.appendChild(container);
    renderComponent(ui, { container, hydrate: true, onRecoverableError });
    expect(trigger).toBeEnabled();
    await user.click(trigger);
    expect(screen.getByRole("combobox")).toHaveFocus();
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it("wraps an RTL sidebar option at the row's reading edge", async () => {
    const root = document.documentElement;
    const direction = root.getAttribute("dir");
    root.dir = "rtl";
    try {
      await render(
        <SidebarProvider>
          <AccountCombobox>
            <button>Go to Account</button>
          </AccountCombobox>
        </SidebarProvider>,
      );

      await user.click(screen.getByRole("button", { name: "Go to Account" }));
      const account = "Assets:Bank:Checking";
      const option = await screen.findByRole("option", {
        name: account,
        exact: true,
      });

      const label = option.querySelector('span[dir="ltr"]');
      expect(label).toBeInTheDocument();
      expect(label?.parentElement).not.toBe(option);
      expect(label?.parentElement).not.toHaveAttribute("dir");
      expect(option.textContent).toBe(account);
      expect(option.querySelectorAll("wbr")).toHaveLength(2);
    } finally {
      if (direction === null) root.removeAttribute("dir");
      else root.dir = direction;
    }
  });

  it("ranks the original spelling ahead of a folded match in sidebar search", async () => {
    const accented = "Assets:Café";
    const plain = "Assets:Cafe";
    const persian = "Expenses:کافی";
    mockUseQuery.mockReturnValue({
      data: { getLedgerAccounts: [plain, accented, persian] },
      loading: false,
      refetch: vi.fn(),
    });
    const { router } = await render(
      <SidebarProvider>
        <AccountCombobox>
          <button>Go to Account</button>
        </AccountCombobox>
      </SidebarProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Go to Account" }));
    const input = screen.getByRole("combobox");
    await user.type(input, "كافي");
    await screen.findByRole("option", { name: persian });
    fireEvent.change(input, { target: { value: "café" } });
    expect(
      screen.getAllByRole("option").map((option) => option.textContent),
    ).toEqual([accented, plain]);
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(decodeURIComponent(router.state.location.pathname)).toBe(
        `${prefix}/account/${accented}`,
      ),
    );
  });

  it("opens the account whose segment begins with the typed text", async () => {
    const gains = "Income:US:ETrade:Gains";
    const insurance = "Expenses:Health:Dental:Insurance";
    mockUseQuery.mockReturnValue({
      data: { getLedgerAccounts: [gains, insurance] },
      loading: false,
    });
    const { router } = await render(
      <SidebarProvider>
        <AccountCombobox>
          <button>Go to Account</button>
        </AccountCombobox>
      </SidebarProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Go to Account" }));
    await user.type(screen.getByRole("combobox"), "ins");
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(decodeURIComponent(router.state.location.pathname)).toBe(
        `${prefix}/account/${insurance}`,
      ),
    );
  });

  it("shows loading instead of empty while the first accounts read is pending", async () => {
    mockUseQuery.mockReturnValue({
      data: undefined,
      loading: true,
      error: undefined,
      refetch: vi.fn(),
    });

    await render(
      <SidebarProvider>
        <AccountCombobox>
          <button>Go to Account</button>
        </AccountCombobox>
      </SidebarProvider>,
    );

    await user.click(
      screen.getByRole("button", {
        name: /go to account/i,
      }),
    );

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(/loading/i);
    });
    expect(screen.queryByText(/no accounts found/i)).not.toBeInTheDocument();
  });

  it("shows a retry action when the accounts read fails", async () => {
    const refetch = vi.fn().mockResolvedValue({});
    mockUseQuery.mockReturnValue({
      data: undefined,
      loading: false,
      error: new Error("network"),
      refetch,
    });

    await render(
      <SidebarProvider>
        <AccountCombobox>
          <button>Go to Account</button>
        </AccountCombobox>
      </SidebarProvider>,
    );

    await user.click(
      screen.getByRole("button", {
        name: /go to account/i,
      }),
    );

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /try again/i }),
      ).toBeInTheDocument();
    });
    expect(screen.queryByText(/no accounts found/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /try again/i }));
    expect(refetch).toHaveBeenCalled();
  });

  /**
   * The retry button lives inside cmdk's Command, whose root cancels every
   * Enter that reaches it. A failed read leaves no item for it to select, so
   * the key was swallowed and the button never activated — Space and the
   * pointer worked, Enter did nothing. This renders the real Command wrapper,
   * so a regression there fails here.
   */
  it("retries when the focused retry button is activated with Enter", async () => {
    const refetch = vi.fn().mockResolvedValue({});
    mockUseQuery.mockReturnValue({
      data: undefined,
      loading: false,
      error: new Error("network"),
      refetch,
    });

    await render(
      <SidebarProvider>
        <AccountCombobox>
          <button>Go to Account</button>
        </AccountCombobox>
      </SidebarProvider>,
    );

    await user.click(screen.getByRole("button", { name: /go to account/i }));

    const retry = await screen.findByRole("button", { name: /try again/i });
    retry.focus();
    expect(retry).toHaveFocus();

    await user.keyboard("{Enter}");

    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("still retries exactly once with Space", async () => {
    const refetch = vi.fn().mockResolvedValue({});
    mockUseQuery.mockReturnValue({
      data: undefined,
      loading: false,
      error: new Error("network"),
      refetch,
    });

    await render(
      <SidebarProvider>
        <AccountCombobox>
          <button>Go to Account</button>
        </AccountCombobox>
      </SidebarProvider>,
    );

    await user.click(screen.getByRole("button", { name: /go to account/i }));

    const retry = await screen.findByRole("button", { name: /try again/i });
    retry.focus();
    await user.keyboard("{ }");

    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("keeps the retry offered when the read fails again", async () => {
    const refetch = vi.fn().mockResolvedValue({});
    mockUseQuery.mockReturnValue({
      data: undefined,
      loading: false,
      error: new Error("network"),
      refetch,
    });

    await render(
      <SidebarProvider>
        <AccountCombobox>
          <button>Go to Account</button>
        </AccountCombobox>
      </SidebarProvider>,
    );

    await user.click(screen.getByRole("button", { name: /go to account/i }));

    const retry = await screen.findByRole("button", { name: /try again/i });
    retry.focus();
    await user.keyboard("{Enter}");

    expect(
      screen.getByRole("button", { name: /try again/i }),
    ).toBeInTheDocument();
  });

  it("shows empty only after a successful load with no accounts", async () => {
    mockUseQuery.mockReturnValue({
      data: { getLedgerAccounts: [] },
      loading: false,
      error: undefined,
      refetch: vi.fn(),
    });

    await render(
      <SidebarProvider>
        <AccountCombobox>
          <button>Go to Account</button>
        </AccountCombobox>
      </SidebarProvider>,
    );

    await user.click(
      screen.getByRole("button", {
        name: /go to account/i,
      }),
    );

    await waitFor(() => {
      expect(screen.getByText(/no accounts found/i)).toBeInTheDocument();
    });
  });

  it("should close mobile sidebar when account is selected on mobile", async () => {
    vi.stubGlobal("innerWidth", 390);
    const { router } = await render(
      <SidebarProvider>
        <DrawerProbe />
        <AccountCombobox>
          <button>Go to Account</button>
        </AccountCombobox>
      </SidebarProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Open drawer" }));
    expect(
      screen.getByRole("status", { name: "Drawer state" }),
    ).toHaveTextContent("open");

    // Click the trigger button to open the popover
    const triggerButton = screen.getByRole("button", {
      name: /go to account/i,
    });
    await user.click(triggerButton);

    // Wait for popover to open and account list to render
    await waitFor(() => {
      expect(screen.getByRole("combobox")).toBeInTheDocument();
    });
    expect(screen.getByRole("combobox")).toHaveAccessibleName(
      /search accounts/i,
    );

    // Type to search for an account
    const searchInput = screen.getByRole("combobox");
    await user.type(searchInput, "Assets");

    // Wait for and click an account option
    await waitFor(() => {
      const accountOption = screen.getByRole("option", {
        name: /Assets:Bank:Checking/i,
      });
      expect(accountOption).toBeInTheDocument();
    });

    const accountOption = screen.getByRole("option", {
      name: /Assets:Bank:Checking/i,
    });
    await user.click(accountOption);

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `${prefix}/account/Assets%3ABank%3AChecking`,
      ),
    );
    expect(
      screen.getByRole("status", { name: "Drawer state" }),
    ).toHaveTextContent("closed");
  });

  it("should handle account selection on desktop", async () => {
    vi.stubGlobal("innerWidth", 1440);

    const { router } = await render(
      <SidebarProvider>
        <AccountCombobox>
          <button>Go to Account</button>
        </AccountCombobox>
      </SidebarProvider>,
    );

    // Click the trigger button to open the popover
    const triggerButton = screen.getByRole("button", {
      name: /go to account/i,
    });
    await user.click(triggerButton);

    // Wait for popover to open
    await waitFor(() => {
      expect(screen.getByRole("combobox")).toBeInTheDocument();
    });

    // Type to search
    const searchInput = screen.getByRole("combobox");
    await user.type(searchInput, "Income");

    // Wait for and click an account
    await waitFor(() => {
      const accountOption = screen.getByRole("option", {
        name: /Income:Salary/i,
      });
      expect(accountOption).toBeInTheDocument();
    });

    const accountOption = screen.getByRole("option", {
      name: /Income:Salary/i,
    });
    await user.click(accountOption);

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `${prefix}/account/Income%3ASalary`,
      ),
    );
  });

  // A name pasted from a statement or spreadsheet often carries a space at
  // either end; it offered no account (w2/108).
  it("finds an account through spaces around the search", async () => {
    const { router } = await render(
      <SidebarProvider>
        <AccountCombobox>
          <button>Go to Account</button>
        </AccountCombobox>
      </SidebarProvider>,
    );
    await user.click(screen.getByRole("button", { name: /go to account/i }));
    await user.type(await screen.findByRole("combobox"), "  checking  ");

    await waitFor(() =>
      expect(
        screen.getAllByRole("option").map((option) => option.textContent),
      ).toEqual(["Assets:Bank:Checking"]),
    );
    expect(screen.queryByText(/no accounts found/i)).not.toBeInTheDocument();
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        `${prefix}/account/Assets%3ABank%3AChecking`,
      ),
    );
  });

  it("keeps keyboard focus in the picker through a retry (w4/274)", async () => {
    const refetch = vi.fn().mockResolvedValue({});
    mockUseQuery.mockReturnValue({
      data: undefined,
      loading: false,
      error: new Error("network"),
      refetch,
    });
    const { rerender } = await render(
      <SidebarProvider>
        <AccountCombobox>
          <button>Go to Account</button>
        </AccountCombobox>
      </SidebarProvider>,
    );
    await user.click(screen.getByRole("button", { name: /go to account/i }));
    const search = await screen.findByRole("combobox");
    const retry = await screen.findByRole("button", { name: /try again/i });
    retry.focus();
    await user.keyboard("{Enter}");
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(search).toHaveFocus();

    // The read succeeds: arrows move the selection with no refocusing.
    mockUseQuery.mockReturnValue({
      data: { getLedgerAccounts: ["Assets:Cash", "Equity:Opening"] },
      loading: false,
      error: undefined,
      refetch,
    });
    rerender(
      <SidebarProvider>
        <AccountCombobox>
          <button>Go to Account</button>
        </AccountCombobox>
      </SidebarProvider>,
    );
    const selected = () =>
      screen
        .getAllByRole("option")
        .find((option) => option.getAttribute("aria-selected") === "true")
        ?.textContent;
    await waitFor(() => expect(selected()).toBe("Assets"));
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(selected()).not.toBe("Assets"));
    expect(search).toHaveFocus();
  });
});

const prefix = "/ledger/testowner/testledger";

function DrawerProbe() {
  const { openMobile, setOpenMobile } = useSidebar();
  return (
    <>
      <output aria-label="Drawer state">
        {openMobile ? "open" : "closed"}
      </output>
      <button onClick={() => setOpenMobile(true)}>Open drawer</button>
    </>
  );
}

async function accountSearchRouter() {
  const root = createRootRoute();
  const ledger = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName",
  });
  const children = ["/journal", "/account/$accountName"].map((path) =>
    createRoute({ getParentRoute: () => ledger, path }),
  );
  const router = createRouter({
    routeTree: root.addChildren([ledger.addChildren(children)]),
    history: createMemoryHistory({ initialEntries: [`${prefix}/journal`] }),
    isServer: false,
  });
  await router.load();
  return router;
}

async function render(ui: ReactNode) {
  const router = await accountSearchRouter();
  return {
    router,
    ...renderComponent(ui, {
      wrapper: ({ children }) => (
        <RouterContextProvider router={router}>
          {children}
        </RouterContextProvider>
      ),
    }),
  };
}
