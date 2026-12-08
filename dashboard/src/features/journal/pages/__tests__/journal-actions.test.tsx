import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import LedgerJournalPage from "../journal-page";

const mockNavigate = vi.fn();
let actionSearch: {
  action?: "new-entry";
  directive?: "transaction" | "balance" | "note" | "account";
  account?: string;
  filter?: string;
  time?: string;
} = {};
let canWrite = true;
let capturedLinkSearch: unknown;

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ ledgerOwner: "alice", ledgerName: "books" }),
  useSearch: () => actionSearch,
  useNavigate: () => mockNavigate,
  ClientOnly: ({ children }: { children: React.ReactNode }) => children,
  Link: ({
    children,
    to,
    search,
    "aria-label": ariaLabel,
  }: {
    children: React.ReactNode;
    to: string;
    search?: unknown;
    "aria-label"?: string;
  }) => {
    // The page has other links (an account's register); the toolbar CTA is
    // the one that carries a search.
    if (search !== undefined) capturedLinkSearch = search;
    return (
      <a href="#" data-to={to} aria-label={ariaLabel}>
        {children}
      </a>
    );
  },
}));

vi.mock("@apollo/client/react", () => ({
  useQuery: () => ({
    data: { getLedgerJournal: { data: [], total: 0 } },
    loading: false,
    error: undefined,
    refetch: vi.fn(),
  }),
}));

vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite }),
}));

vi.mock("@/common/hooks/use-ledger", () => ({
  useLedger: () => ({ ledgerName: "My books" }),
}));

vi.mock("@/common/hooks/use-ledger-search-params", () => ({
  useLedgerSearchParams: () => ({
    searchParams: { account: "Assets:Cash", filter: "coffee", time: "year" },
  }),
}));

vi.mock("@/common/hooks/use-local-storage-state", () => ({
  useLocalStorageState: (_key: string, initial: unknown) => [initial, vi.fn()],
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    i18n: { language: "en" },
    t: (key: string) => key,
  }),
}));

vi.mock("@/common/components/authenticated", () => ({
  Authenticated: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock("@/common/components/page-header", () => ({ PageHeader: () => null }));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));

vi.mock("@/features/journal/components/journal-filters", () => ({
  JournalFilters: () => null,
}));
vi.mock("@/features/journal/components/journal-table", () => ({
  JournalTable: () => null,
}));
vi.mock("@/features/journal/components/journal-pagination", () => ({
  JournalPagination: () => null,
}));
vi.mock("@/features/journal/components/export-journal-button", () => ({
  ExportJournalButton: () => null,
}));
vi.mock("@/features/journal/components/entry-context-dialog", () => ({
  EntryContextDialog: () => null,
}));
vi.mock("@/features/journal/components/journal-states", () => ({
  JournalLoadingState: () => <div>Loading</div>,
  JournalErrorState: () => <div>Error</div>,
  JournalEmptyState: () => <div>Empty</div>,
}));

vi.mock("@/features/journal/components/new-directive-dialog", () => ({
  NewDirectiveDialog: ({
    open,
    activeTab,
    onOpenChange,
    onActiveTabChange,
  }: {
    open: boolean;
    activeTab: string;
    onOpenChange: (open: boolean, options?: { saved: boolean }) => void;
    onActiveTabChange: (directive: "note") => void;
  }) => (
    <div
      data-testid="new-directive-dialog"
      data-open={String(open)}
      data-tab={activeTab}
    >
      {open && (
        <>
          <button onClick={() => onOpenChange(false)}>Close entry form</button>
          <button onClick={() => onOpenChange(false, { saved: true })}>
            Save entry form
          </button>
          <button onClick={() => onActiveTabChange("note")}>Choose note</button>
        </>
      )}
    </div>
  ),
}));

describe("journal action URLs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    actionSearch = {};
    canWrite = true;
    capturedLinkSearch = undefined;
  });

  it.each(["transaction", "balance", "note", "account"] as const)(
    "opens the %s form from a direct action URL",
    (directive) => {
      actionSearch = { action: "new-entry", directive };
      render(<LedgerJournalPage />);

      expect(screen.getByTestId("new-directive-dialog")).toHaveAttribute(
        "data-open",
        "true",
      );
      expect(screen.getByTestId("new-directive-dialog")).toHaveAttribute(
        "data-tab",
        directive,
      );
    },
  );

  it("writes tab changes to the URL while preserving filters", () => {
    actionSearch = { action: "new-entry", directive: "balance" };
    render(<LedgerJournalPage />);
    fireEvent.click(screen.getByRole("button", { name: "Choose note" }));

    const navigation = mockNavigate.mock.calls.at(-1)?.[0];
    // Addressed explicitly: a save that keeps New Entry open switches tabs
    // after an awaited write (w5/1301).
    expect(navigation).toMatchObject({
      to: "/ledger/$ledgerOwner/$ledgerName/journal",
      replace: true,
      ignoreBlocker: true,
    });
    expect(
      navigation.search({
        account: "Assets:Cash",
        filter: "coffee",
        time: "year",
        action: "new-entry",
        directive: "balance",
      }),
    ).toEqual({
      account: "Assets:Cash",
      filter: "coffee",
      time: "year",
      action: "new-entry",
      directive: "note",
    });
  });

  it("closes by clearing action state without losing filters", () => {
    actionSearch = { action: "new-entry", directive: "transaction" };
    render(<LedgerJournalPage />);
    fireEvent.click(screen.getByRole("button", { name: "Close entry form" }));

    const navigation = mockNavigate.mock.calls.at(-1)?.[0];
    expect(navigation).toMatchObject({ replace: true, ignoreBlocker: true });
    expect(
      navigation.search({
        account: "Assets:Cash",
        filter: "coffee",
        time: "year",
        action: "new-entry",
        directive: "transaction",
      }),
    ).toEqual({
      account: "Assets:Cash",
      filter: "coffee",
      time: "year",
      action: undefined,
      directive: undefined,
    });
  });

  it("closes a saved draft and clears the offset in one replacement", () => {
    actionSearch = { action: "new-entry", directive: "transaction" };
    render(<LedgerJournalPage />);
    fireEvent.click(screen.getByRole("button", { name: "Save entry form" }));

    expect(mockNavigate).toHaveBeenCalledTimes(1);
    const [navigation] = mockNavigate.mock.calls[0]!;
    expect(navigation).toMatchObject({
      to: "/ledger/$ledgerOwner/$ledgerName/journal",
      params: { ledgerOwner: "alice", ledgerName: "books" },
      replace: true,
      ignoreBlocker: true,
    });
    expect(
      navigation.search({
        offset: 60,
        account: "Assets:Cash",
        action: "new-entry",
        directive: "transaction",
      }),
    ).toEqual({
      offset: undefined,
      account: "Assets:Cash",
      action: undefined,
      directive: undefined,
    });
  });

  it("uses the canonical action URL for the toolbar CTA", () => {
    render(<LedgerJournalPage />);

    expect(
      screen.getByRole("link", { name: "journal.newEntry" }),
    ).toHaveAttribute("data-to", "/ledger/$ledgerOwner/$ledgerName/journal");
    expect(typeof capturedLinkSearch).toBe("function");
    expect(
      (
        capturedLinkSearch as (
          value: Record<string, string>,
        ) => Record<string, string>
      )({
        account: "Assets:Cash",
      }),
    ).toEqual({
      account: "Assets:Cash",
      action: "new-entry",
      directive: "transaction",
    });
  });

  it("links a Journal filtered to one account to that account's register", () => {
    render(<LedgerJournalPage />);

    // The register keeps the balance after every entry, for reconciling.
    expect(
      screen.getByRole("link", { name: /journal\.openRegister/ }),
    ).toHaveAttribute(
      "data-to",
      "/ledger/$ledgerOwner/$ledgerName/account/$accountName",
    );
  });

  it("names the filters in force over the list, where the header folds them away", () => {
    render(<LedgerJournalPage />);

    // Shown below the header's inline width (a container query hides it
    // wider); each value in full, with Clear all beside them.
    expect(screen.getByTitle("year")).toHaveTextContent("year");
    expect(screen.getByTitle("Assets:Cash")).toHaveTextContent("Assets:Cash");
    expect(screen.getByTitle("coffee")).toHaveTextContent("coffee");
  });

  it("does not open or offer the mutation to a read-only user", () => {
    actionSearch = { action: "new-entry", directive: "transaction" };
    canWrite = false;
    render(<LedgerJournalPage />);

    expect(screen.getByTestId("new-directive-dialog")).toHaveAttribute(
      "data-open",
      "false",
    );
    expect(
      screen.queryByRole("link", { name: "journal.newEntry" }),
    ).not.toBeInTheDocument();
  });
});
