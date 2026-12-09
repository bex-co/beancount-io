import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { AccountCombobox } from "../go-to-account";
import { SidebarProvider } from "@/common/components/ui/sidebar";
import { matchesViewport } from "@/test/viewport-media";

// Mock dependencies
const mockNavigate = vi.fn();

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mockNavigate,
  useParams: () => ({
    ledgerOwner: "testowner",
    ledgerName: "testledger",
  }),
}));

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

  it("offers a break after each colon without changing the sidebar option's name", async () => {
    render(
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

    expect(option.textContent).toBe(account);
    expect(option.querySelectorAll("wbr")).toHaveLength(2);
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
    render(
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
    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({ accountName: accented }),
      }),
    );
  });

  it("shows loading instead of empty while the first accounts read is pending", async () => {
    mockUseQuery.mockReturnValue({
      data: undefined,
      loading: true,
      error: undefined,
      refetch: vi.fn(),
    });

    render(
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

    render(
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

    render(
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

    render(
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

    render(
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

    render(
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
    render(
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

    // Verify navigation was called
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({
        to: "/ledger/$ledgerOwner/$ledgerName/account/$accountName",
        params: {
          ledgerOwner: "testowner",
          ledgerName: "testledger",
          accountName: "Assets:Bank:Checking",
        },
      });
    });

    // Note: We can't directly verify setOpenMobile was called because it's internal to SidebarProvider
    // The behavior is tested through integration - the sidebar should close on mobile when an account is selected
  });

  it("should handle account selection on desktop", async () => {
    vi.stubGlobal("innerWidth", 1440);

    render(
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

    // Verify navigation was called
    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith({
        to: "/ledger/$ledgerOwner/$ledgerName/account/$accountName",
        params: {
          ledgerOwner: "testowner",
          ledgerName: "testledger",
          accountName: "Income:Salary",
        },
      });
    });
  });

  // A name pasted from a statement or spreadsheet often carries a space at
  // either end; it offered no account (w2/108).
  it("finds an account through spaces around the search", async () => {
    render(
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
    expect(mockNavigate).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          accountName: "Assets:Bank:Checking",
        }),
      }),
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
    const { rerender } = render(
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
