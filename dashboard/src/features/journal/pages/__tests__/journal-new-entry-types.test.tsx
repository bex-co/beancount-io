import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  journalQueries: [] as { directiveTypes?: string[] }[],
  refetch: vi.fn(),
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
    options?: { variables?: { query?: { directiveTypes?: string[] } } },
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
vi.mock("@/common/hooks/use-ledger", () => ({
  useLedger: () => ({ ledgerName: "My books" }),
}));
vi.mock("@/common/hooks/use-ledger-search-params", () => ({
  useLedgerSearchParams: () => ({ searchParams: {} }),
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
    ({ onSuccess }: { onSuccess: () => void }) => (
      <button type="button" onClick={onSuccess}>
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
});
