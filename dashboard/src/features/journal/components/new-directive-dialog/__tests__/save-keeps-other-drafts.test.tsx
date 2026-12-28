import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation } from "@apollo/client/react";
import {
  journalActionSearchSchema,
  NEW_TRANSACTION_ACTION_SEARCH,
} from "@/common/lib/ledger-action-search";
import { NewDirectiveDialog } from "../index";

/**
 * Saving on one New Entry tab closed the dialog and threw away a half-typed
 * transaction on another, without asking (w5/1301). A save now ends only the
 * draft it saved: New Entry stays open on the other draft, every value kept.
 */
vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ refetchQueries: async () => [] }),
  useMutation: vi.fn(),
  useQuery: (document: { definitions: { name?: { value: string } }[] }) => {
    const name = document.definitions[0]?.name?.value;
    if (name === "GetLedgerAccountDirectives") {
      return {
        data: {
          getLedgerAccountDirectives: [
            { account: "Assets:Cash", openedAt: "2000-01-01", closedAt: null },
            { account: "Assets:Later", openedAt: "2000-01-01", closedAt: null },
            {
              account: "Expenses:Food",
              openedAt: "2000-01-01",
              closedAt: null,
            },
          ],
        },
        loading: false,
      };
    }
    if (name === "GetLedgerErrors") {
      return {
        data: { getLedgerErrors: [] },
        refetch: async () => ({ data: { getLedgerErrors: [] } }),
      };
    }
    return {
      data: {
        getLedger: {
          options: {
            nameAssets: "Assets",
            nameLiabilities: "Liabilities",
            nameEquity: "Equity",
            nameIncome: "Income",
            nameExpenses: "Expenses",
          },
        },
      },
      loading: false,
    };
  },
}));
vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useApolloCacheClear: () => () => {},
  useLedgerWriteRefresh: () => () => {},
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ primaryCurrency: "USD" }),
}));
vi.mock("sonner", () => ({ toast: { warning: vi.fn(), success: vi.fn() } }));

const { field } = vi.hoisted(() => ({
  field:
    (label: string) =>
    ({
      value,
      onValueChange,
    }: {
      value: string;
      onValueChange: (v: string) => void;
    }) => (
      <input
        aria-label={label}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
      />
    ),
}));
vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: field("Posting account"),
  CurrencyCombobox: field("Currency"),
  PayeesCombobox: field("Payee"),
  NarrationsCombobox: field("Narration"),
}));

type Entry = { type: string } & Record<string, unknown>;
let writes: Entry[][];

beforeEach(() => {
  writes = [];
  const mutate = vi.fn(
    async ({ variables }: { variables: { entries: Entry[] } }) => {
      writes.push(variables.entries);
      return { data: { bulkEntries: { success: true } } };
    },
  );
  vi.mocked(useMutation).mockReturnValue([
    mutate,
    { loading: false },
  ] as unknown as ReturnType<typeof useMutation>);
});

const journalPath = "/ledger/owner/ledger/journal";
const pageUrl = journalPath + "?offset=60";
let browserHistory: ReturnType<typeof createBrowserHistory> | undefined;
const originalUrl = window.location.href;
const originalState: unknown = window.history.state;

afterEach(() => {
  cleanup();
  browserHistory?.destroy();
  browserHistory = undefined;
  window.history.replaceState(originalState, "", originalUrl);
});

/** The Journal's own wiring of New Entry to its URL (journal-page.tsx). */
async function renderJournal() {
  window.history.replaceState(null, "", pageUrl);
  browserHistory = createBrowserHistory();
  const onSuccess = vi.fn();
  const rootRoute = createRootRoute({ component: Outlet });
  const route = createRoute({
    getParentRoute: () => rootRoute,
    path: journalPath,
    validateSearch: (search) => journalActionSearchSchema.parse(search),
    component: function Journal() {
      const search = route.useSearch();
      const navigate = route.useNavigate();
      return (
        <>
          <route.Link search={{ ...search, ...NEW_TRANSACTION_ACTION_SEARCH }}>
            New Entry
          </route.Link>
          <NewDirectiveDialog
            open={search.action === "new-entry"}
            ledgerId="owner/ledger"
            activeTab={search.directive ?? "transaction"}
            onActiveTabChange={(directive, options) =>
              void navigate({
                search: (previous) => ({
                  ...previous,
                  directive,
                  ...(options?.saved && { offset: undefined }),
                }),
                replace: true,
                ignoreBlocker: true,
              })
            }
            onOpenChange={(open, options) => {
              if (!open) {
                void navigate({
                  search: (previous) => ({
                    ...previous,
                    action: undefined,
                    directive: undefined,
                    ...(options?.saved && { offset: undefined }),
                  }),
                  replace: true,
                  ignoreBlocker: true,
                });
              }
            }}
            onSuccess={onSuccess}
          />
        </>
      );
    },
  });
  const router = createRouter({
    history: browserHistory,
    routeTree: rootRoute.addChildren([route]),
  });
  await router.load();
  render(<RouterProvider router={router} />);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("link", { name: "New Entry" }));
  await screen.findByRole("dialog", { name: "New Entry" });
  return { user, onSuccess };
}

/** A tab's panel, shown or hidden (a hidden one has no accessible name). */
const panel = (name: string) => {
  const found = document.querySelector<HTMLElement>(
    `[role="tabpanel"][aria-labelledby$="-trigger-${name.toLowerCase()}"]`,
  );
  if (!found) throw new Error(`No ${name} panel`);
  return found;
};
const tab = (name: string) => screen.getByRole("tab", { name });
const confirmDiscard = () =>
  screen.queryByRole("dialog", { name: "Discard what you typed?" });

async function showTab(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(tab(name));
  await waitFor(() =>
    expect(tab(name)).toHaveAttribute("aria-selected", "true"),
  );
}

/** The half-typed transaction of the report: one amount left blank. */
function typeTransaction() {
  const form = within(panel("Transaction"));
  fireEvent.change(form.getByLabelText("Payee"), {
    target: { value: "qa-20261201-r11 draft" },
  });
  fireEvent.change(form.getByLabelText("Narration"), {
    target: { value: "half-typed" },
  });
  const [first, second] = form.getAllByLabelText("Posting account");
  fireEvent.change(first!, { target: { value: "Assets:Cash" } });
  fireEvent.change(second!, { target: { value: "Assets:Later" } });
  fireEvent.change(form.getAllByRole("spinbutton", { hidden: true })[1]!, {
    target: { value: "40.00" },
  });
}

/** Every value the transaction form shows, in order. */
function transactionValues() {
  return Array.from(
    panel("Transaction").querySelectorAll<HTMLInputElement>("input, textarea"),
  ).map((input) => input.value);
}

function expectTransactionKept(before: string[]) {
  const form = within(panel("Transaction"));
  expect(form.getByLabelText("Payee")).toHaveValue("qa-20261201-r11 draft");
  expect(form.getByLabelText("Narration")).toHaveValue("half-typed");
  const [first, second] = form.getAllByLabelText("Posting account");
  expect(first).toHaveValue("Assets:Cash");
  expect(second).toHaveValue("Assets:Later");
  expect(form.getAllByRole("spinbutton", { hidden: true })[1]).toHaveValue(
    "40.00",
  );
  expect(transactionValues()).toEqual(before);
}

const search = () => new URLSearchParams(window.location.search);

describe("a New Entry save keeps the other tabs' drafts (w5/1301)", () => {
  it("saves an account and stays on the half-typed transaction, every value kept", async () => {
    const { user, onSuccess } = await renderJournal();
    typeTransaction();
    const typed = transactionValues();

    await showTab(user, "Account");
    const accountForm = within(panel("Account"));
    const name = accountForm.getByRole("textbox", { name: "Account" });
    fireEvent.change(name, { target: { value: "Assets:Qa-Probe" } });
    const create = accountForm.getByRole("button", {
      name: "Create Account Entry",
    });
    await waitFor(() => expect(create).toBeEnabled());
    await user.click(create);

    // Saved once, and the dialog went back to the transaction.
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(writes).toHaveLength(1);
    expect(writes[0]!.map((entry) => entry.type)).toEqual(["OPEN"]);
    await waitFor(() =>
      expect(tab("Transaction")).toHaveAttribute("aria-selected", "true"),
    );
    expect(screen.getByRole("dialog", { name: "New Entry" })).toBeVisible();
    expect(confirmDiscard()).toBeNull();
    expectTransactionKept(typed);
    // Focus is in the transaction's form, the saved form is blank, and the
    // Journal went back to its first page with New Entry still open.
    await waitFor(() =>
      expect(panel("Transaction")).toContainElement(
        document.activeElement as HTMLElement,
      ),
    );
    expect(name).toHaveValue("");
    expect(search().get("offset")).toBeNull();
    expect(search().get("action")).toBe("new-entry");
    expect(search().get("directive")).toBe("transaction");

    // The transaction is still guarded: Escape asks.
    await user.keyboard("{Escape}");
    expect(
      await screen.findByRole("dialog", { name: "Discard what you typed?" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(confirmDiscard()).toBeNull());
    expectTransactionKept(typed);

    // And so is browser Back.
    act(() => window.history.back());
    expect(
      await screen.findByRole("dialog", { name: "Discard what you typed?" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("saves a note and keeps both a half-typed transaction and a balance", async () => {
    const { user, onSuccess } = await renderJournal();
    typeTransaction();
    const typed = transactionValues();
    await showTab(user, "Balance");
    fireEvent.change(
      within(panel("Balance")).getByLabelText("Posting account"),
      { target: { value: "Assets:Cash" } },
    );

    await showTab(user, "Note");
    const noteForm = within(panel("Note"));
    fireEvent.change(noteForm.getByLabelText("Posting account"), {
      target: { value: "Assets:Cash" },
    });
    const content = noteForm.getByRole("textbox", { name: "Note content" });
    fireEvent.change(content, { target: { value: "qa-20261201-r11 note" } });
    const create = noteForm.getByRole("button", { name: "Create Note Entry" });
    await waitFor(() => expect(create).toBeEnabled());
    await user.click(create);

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(writes).toHaveLength(1);
    // The first other draft in tab order is shown; neither is lost.
    await waitFor(() =>
      expect(tab("Transaction")).toHaveAttribute("aria-selected", "true"),
    );
    expect(
      within(panel("Balance")).getByLabelText("Posting account"),
    ).toHaveValue("Assets:Cash");
    expectTransactionKept(typed);
    expect(content).toHaveValue("");
    expect(confirmDiscard()).toBeNull();
  });

  it("saves a transaction and stays on a half-typed note", async () => {
    const { user, onSuccess } = await renderJournal();
    await showTab(user, "Note");
    const noteForm = within(panel("Note"));
    fireEvent.change(noteForm.getByRole("textbox", { name: "Note content" }), {
      target: { value: "remember this" },
    });

    await showTab(user, "Transaction");
    const form = within(panel("Transaction"));
    const [first, second] = form.getAllByLabelText("Posting account");
    const [amount, other] = form.getAllByRole("spinbutton");
    fireEvent.change(first!, { target: { value: "Expenses:Food" } });
    fireEvent.change(amount!, { target: { value: "1.23" } });
    fireEvent.change(second!, { target: { value: "Assets:Cash" } });
    fireEvent.change(other!, { target: { value: "-1.23" } });
    const create = form.getByRole("button", {
      name: "Create Transaction Entry",
    });
    await waitFor(() => expect(create).toBeEnabled());
    await user.click(create);

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(writes).toHaveLength(1);
    await waitFor(() =>
      expect(tab("Note")).toHaveAttribute("aria-selected", "true"),
    );
    expect(
      within(panel("Note")).getByRole("textbox", { name: "Note content" }),
    ).toHaveValue("remember this");
    // The saved transaction is blank (its rows remount on the reset).
    expect(
      within(panel("Transaction")).getAllByLabelText("Posting account")[0],
    ).toHaveValue("");
    expect(confirmDiscard()).toBeNull();
  });

  it("closes after a save when no other tab holds a draft", async () => {
    const { user, onSuccess } = await renderJournal();
    await showTab(user, "Note");
    const noteForm = within(panel("Note"));
    fireEvent.change(noteForm.getByLabelText("Posting account"), {
      target: { value: "Assets:Cash" },
    });
    fireEvent.change(noteForm.getByRole("textbox", { name: "Note content" }), {
      target: { value: "only draft" },
    });
    const create = noteForm.getByRole("button", { name: "Create Note Entry" });
    await waitFor(() => expect(create).toBeEnabled());
    await user.click(create);

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(confirmDiscard()).toBeNull();
    expect(window.location.pathname + window.location.search).toBe(journalPath);
  });
});

/**
 * A save the server still holds as in progress is refused until its id runs
 * out, so closing New Entry and opening it again must give the entry a new one
 * (w23-routine/553).
 */
it("gives an entry a new id once New Entry was closed and opened again", async () => {
  const ids: string[] = [];
  vi.mocked(useMutation).mockReturnValue([
    async ({ variables }: { variables: { requestId: string } }) => {
      ids.push(variables.requestId);
      throw new Error("offline");
    },
    { loading: false },
  ] as unknown as ReturnType<typeof useMutation>);
  const { user } = await renderJournal();
  const saveNote = async () => {
    await showTab(user, "Note");
    const noteForm = within(panel("Note"));
    fireEvent.change(noteForm.getByLabelText("Posting account"), {
      target: { value: "Assets:Cash" },
    });
    fireEvent.change(noteForm.getByRole("textbox", { name: "Note content" }), {
      target: { value: "same note" },
    });
    const create = noteForm.getByRole("button", { name: "Create Note Entry" });
    await waitFor(() => expect(create).toBeEnabled());
    await user.click(create);
    await waitFor(() => expect(create).toBeEnabled());
  };

  await saveNote();
  await saveNote();
  await user.keyboard("{Escape}");
  await user.click(await screen.findByRole("button", { name: "Discard" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await user.click(screen.getByRole("link", { name: "New Entry" }));
  await screen.findByRole("dialog", { name: "New Entry" });
  await saveNote();

  const [first, resent, reopened] = ids;
  expect(resent).toBe(first);
  expect(reopened).toEqual(expect.any(String));
  expect(reopened).not.toBe(first);
});
