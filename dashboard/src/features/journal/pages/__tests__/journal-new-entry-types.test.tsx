import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { DirectiveType } from "@/common/types/journal";
import LedgerJournalPage from "../journal-page";

/**
 * New Entry writes four kinds of entry, and the Journal lists two by default.
 * A note or an Open saved there joins the Journal's Entry types, so the reader
 * returns to the entry they made instead of "Entry created successfully"
 * over an unchanged list (w5/1248). The page, New Entry and the Entry types
 * picker are real; each form only reports a successful write.
 */
const state = vi.hoisted(() => ({
  directive: "note" as "transaction" | "balance" | "note" | "account",
  journalQueries: [] as {
    directiveTypes?: string[];
    transactionSubtypes?: string[];
  }[],
  refetch: vi.fn(),
  savedAccount: "Assets:Cash",
  searchParams: {} as { time?: string; account?: string; filter?: string },
  setSearchParams: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  useParams: () => ({ ledgerOwner: "alice", ledgerName: "books" }),
  useSearch: () => ({ action: "new-entry", directive: state.directive }),
  useNavigate: () => vi.fn(),
  useRouter: () => ({}),
  ClientOnly: ({ children }: { children: React.ReactNode }) => children,
  Link: ({ children }: { children: React.ReactNode }) => (
    <a href="#">{children}</a>
  ),
}));

vi.mock("@apollo/client/react", () => ({
  useQuery: (
    _document: unknown,
    options?: { variables?: { query?: (typeof state.journalQueries)[number] } },
  ) => {
    const query = options?.variables?.query;
    // The journal itself; otherwise New Entry's check of the ledger's errors.
    if (query) state.journalQueries.push(query);
    return {
      data: query
        ? { getLedgerJournal: { data: [], total: 0 } }
        : { getLedgerErrors: [] },
      loading: false,
      error: undefined,
      refetch: query
        ? state.refetch
        : () => Promise.resolve({ data: { getLedgerErrors: [] } }),
    };
  },
}));

vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useLedgerWriteRefresh: () => () => {},
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), warning: vi.fn(), dismiss: vi.fn() },
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerName: "My books" }),
}));
vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({
    searchParams: state.searchParams,
    setSearchParams: state.setSearchParams,
  }),
}));
vi.mock("@/common/components/authenticated", () => ({
  Authenticated: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/common/components/page-header", () => ({ PageHeader: () => null }));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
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

const { form } = vi.hoisted(() => ({
  form:
    (name: string) =>
    ({
      onSuccess,
    }: {
      onSuccess: (entry: unknown, account?: string) => void;
    }) => (
      <button
        type="button"
        onClick={() => {
          if (name === "Create Transaction") {
            onSuccess({
              date: "2026-12-10",
              flag: "*",
              postings: [
                { account: "Expenses:Food:Groceries" },
                { account: "Assets:Cash" },
              ],
            });
          } else {
            onSuccess("2026-12-10", state.savedAccount);
          }
        }}
      >
        {name}
      </button>
    ),
}));
vi.mock(
  "@/features/journal/components/new-directive-dialog/transaction-form",
  () => ({ TransactionForm: form("Create Transaction") }),
);
vi.mock(
  "@/features/journal/components/new-directive-dialog/balance-form",
  () => ({ BalanceForm: form("Create Balance Entry") }),
);
vi.mock("@/features/journal/components/new-directive-dialog/note-form", () => ({
  NoteForm: form("Create Note Entry"),
}));
vi.mock(
  "@/features/journal/components/new-directive-dialog/open-account-form",
  () => ({ OpenAccountForm: form("Create Account Entry") }),
);

/** A working Storage: the shared test setup stubs every method out. */
function memoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => void store.set(key, String(value)),
    removeItem: (key) => void store.delete(key),
    clear: () => store.clear(),
    key: (index) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size;
    },
  };
}

const STORED_TYPES = "journal.alice/books.directiveTypes";
const listedTypes = () => state.journalQueries.at(-1)?.directiveTypes;
/** The Entry types control's summary, behind the open dialog. */
const entryTypesSummary = (summary: string) =>
  screen.getByTitle(summary, { selector: "button span" });
const accountEntryForms = [
  ["note", "Create Note Entry"],
  ["balance", "Create Balance Entry"],
  ["account", "Create Account Entry"],
] as const;

async function save(
  directive: typeof state.directive,
  button: string,
  rerender: (ui: React.ReactElement) => void,
) {
  state.directive = directive;
  rerender(<LedgerJournalPage />);
  await userEvent.click(screen.getByRole("button", { name: button }));
}

describe("New Entry lists the kind of entry it saved", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", memoryStorage());
    state.directive = "note";
    state.journalQueries = [];
    state.refetch.mockClear();
    state.savedAccount = "Assets:Cash";
    state.searchParams = {};
    state.setSearchParams.mockClear();
    vi.mocked(toast.success).mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("adds a saved note, then a saved Open, to the default Entry types", async () => {
    const { rerender } = render(<LedgerJournalPage />);
    expect(listedTypes()).toEqual([
      DirectiveType.TRANSACTION,
      DirectiveType.BALANCE,
    ]);

    await save("note", "Create Note Entry", rerender);
    await waitFor(() =>
      expect(listedTypes()).toEqual([
        DirectiveType.TRANSACTION,
        DirectiveType.BALANCE,
        DirectiveType.NOTE,
      ]),
    );
    expect(entryTypesSummary("Transaction, Balance +1")).toBeInTheDocument();

    await save("account", "Create Account Entry", rerender);
    await waitFor(() =>
      expect(listedTypes()).toEqual([
        DirectiveType.TRANSACTION,
        DirectiveType.BALANCE,
        DirectiveType.NOTE,
        DirectiveType.OPEN,
      ]),
    );
    // Named in the picker's own order, where Open comes first.
    expect(entryTypesSummary("Open, Transaction +2")).toBeInTheDocument();
    // The same saved choice the picker writes, so a reload keeps it.
    expect(JSON.parse(localStorage.getItem(STORED_TYPES)!)).toEqual([
      DirectiveType.TRANSACTION,
      DirectiveType.BALANCE,
      DirectiveType.NOTE,
      DirectiveType.OPEN,
    ]);
  });

  // An empty choice lists every kind.
  it.each([
    ["one that lists notes", [DirectiveType.NOTE], [DirectiveType.NOTE]],
    ["an empty one", [], undefined],
  ])(
    "refreshes the list under %s, leaving the choice as it was",
    async (_name, stored, listed) => {
      localStorage.setItem(STORED_TYPES, JSON.stringify(stored));
      const { rerender } = render(<LedgerJournalPage />);

      await save("note", "Create Note Entry", rerender);

      expect(state.refetch).toHaveBeenCalledTimes(1);
      expect(listedTypes()).toEqual(listed);
      expect(JSON.parse(localStorage.getItem(STORED_TYPES)!)).toEqual(stored);
    },
  );

  it.each(accountEntryForms)(
    "offers to clear the account filter that hides a saved %s",
    async (directive, button) => {
      state.directive = directive;
      state.searchParams = { account: "Expenses", time: "2026-12-10" };
      render(<LedgerJournalPage />);
      await userEvent.click(screen.getByRole("button", { name: button }));

      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledExactlyOnceWith(
          "Entry created successfully",
          expect.objectContaining({
            description: expect.stringContaining(
              "Account (\u2068Expenses\u2069)",
            ),
            action: expect.objectContaining({ label: "Clear these filters" }),
          }),
        ),
      );
      const action = vi.mocked(toast.success).mock.calls[0][1]?.action as {
        onClick: () => void;
      };
      action.onClick();
      expect(state.setSearchParams).toHaveBeenCalledExactlyOnceWith({
        account: "",
      });
    },
  );

  it.each(accountEntryForms)(
    "shows ordinary success when the account filter includes the saved %s",
    async (directive, button) => {
      state.directive = directive;
      state.savedAccount = "Expenses:Food:Coffee";
      state.searchParams = { account: "Expenses" };
      render(<LedgerJournalPage />);
      await userEvent.click(screen.getByRole("button", { name: button }));

      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledExactlyOnceWith(
          "Entry created successfully",
        ),
      );
    },
  );

  it.each([
    [{ time: "2024" }, "2024", { time: "" }],
    [{ account: "Assets:Checking" }, "Assets:Checking", { account: "" }],
    [
      { time: "2024", account: "Assets:Checking", filter: "#travel" },
      "2024",
      { time: "", account: "" },
    ],
  ])(
    "offers to clear only the filters that hide the saved entry under %j",
    async (filters, label, cleared) => {
      state.directive = "transaction";
      state.searchParams = filters;
      render(<LedgerJournalPage />);
      await userEvent.click(
        screen.getByRole("button", { name: "Create Transaction" }),
      );

      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith(
          "Entry created successfully",
          expect.objectContaining({
            description: expect.stringContaining(label),
            action: expect.objectContaining({ label: "Clear these filters" }),
          }),
        ),
      );
      const options = vi.mocked(toast.success).mock.calls[0][1];
      const action = options?.action as { onClick: () => void };
      action.onClick();
      expect(state.setSearchParams).toHaveBeenCalledExactlyOnceWith(cleared);
    },
  );

  it.each([
    {},
    { time: "2026-12-10", account: "food" },
    { account: "^Expenses:Food" },
    { filter: "#travel" },
  ])(
    "shows the ordinary success when filters include the entry or cannot be judged under %j",
    async (filters) => {
      state.directive = "transaction";
      state.searchParams = filters;
      render(<LedgerJournalPage />);
      await userEvent.click(
        screen.getByRole("button", { name: "Create Transaction" }),
      );

      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledExactlyOnceWith(
          "Entry created successfully",
        ),
      );
      expect(state.refetch).toHaveBeenCalledTimes(1);
    },
  );

  it("adds the saved transaction status to a non-empty selection", async () => {
    state.directive = "transaction";
    const key = "journal.alice/books.transactionSubtypes";
    localStorage.setItem(key, JSON.stringify(["pending"]));
    render(<LedgerJournalPage />);
    await userEvent.click(
      screen.getByRole("button", { name: "Create Transaction" }),
    );

    await waitFor(() =>
      expect(state.journalQueries.at(-1)?.transactionSubtypes).toEqual([
        "pending",
        "cleared",
      ]),
    );
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual([
      "pending",
      "cleared",
    ]);
    expect(state.refetch).not.toHaveBeenCalled();
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "Entry created successfully",
    );
  });
});
