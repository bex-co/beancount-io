import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  journalActionSearchSchema,
  type JournalDirectiveAction,
} from "@/common/lib/ledger-action-search";
import { ledgerFilterSearchSchema } from "@/common/lib/ledger-search-params";
import { LedgerSearchParamsProvider } from "@/common/providers/ledger-search-params-provider";
import { requestIdLedger } from "@/test/request-id-ledger";
import { stubLocalStorage } from "@/test/stub-local-storage";
import LedgerJournalPage from "../journal-page";

/**
 * New Entry asks whether an earlier save of an entry is in the ledger, and
 * sends the user to the Journal in another tab (w31-routine/784). That tab
 * starts with the stored entry types, which leave out notes and opens unless
 * the user chose them: the entry seemed not to be there. The real page and
 * dialog run here on a stand-in server.
 */
vi.mock("@/common/hooks/use-write-outcome", () => ({
  useWriteOutcome: () => ({ snapshot: () => null, report: async () => false }),
}));
vi.mock("@/common/hooks/use-is-authenticated", () => ({
  useIsAuthenticated: () => true,
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerName: "Books",
    primaryCurrency: "USD",
    ledgerData: { options: {}, favaOptions: {}, permissions: { pull: true } },
  }),
}));
vi.mock("@/common/components/ledger-comboboxes", () => {
  const Field = ({
    value,
    onValueChange,
  }: {
    value: string;
    onValueChange: (value: string) => void;
  }) => (
    <input
      aria-label="Entry account"
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    />
  );
  return {
    AccountCombobox: Field,
    CurrencyCombobox: () => null,
    PayeesCombobox: () => null,
    NarrationsCombobox: () => null,
  };
});

let client: ApolloClient;
afterEach(() => {
  cleanup();
  client.stop();
  vi.unstubAllGlobals();
});

const TYPES = "journal.alice/books.directiveTypes";
const SUBTYPES = "journal.alice/books.transactionSubtypes";

async function openNewEntry(
  directive: JournalDirectiveAction,
  stored: Record<string, string>,
) {
  const server = requestIdLedger();
  const storage = stubLocalStorage(stored);
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName, variables: { requestId, ...request } }) =>
        new Observable((observer) => {
          const send = (data: Record<string, unknown>) => {
            observer.next({ data });
            observer.complete();
          };
          if (operationName === "BulkEntries")
            server
              .write({ requestId, request })
              .then(() => send({}))
              .catch((error: unknown) => observer.error(error));
          else if (operationName === "GetLedgerJournal")
            send({
              getLedgerJournal: {
                __typename: "JournalResponse",
                total: 0,
                is_empty: true,
                data: [],
              },
            });
          else if (operationName === "GetLedgerAccountDirectives")
            send({
              getLedgerAccountDirectives: ["Assets:Cash", "Assets:Bank"].map(
                (account) => ({
                  __typename: "LedgerAccountItem",
                  account,
                  openedAt: "2000-01-01",
                  closedAt: null,
                  balance: null,
                  entryCount: 0,
                  referenceCount: null,
                  entryHash: account,
                  closeEntryHash: null,
                  currencies: [],
                }),
              ),
            });
          else observer.error(new Error(`Unexpected ${operationName}`));
        }),
    ),
  });
  const root = createRootRoute({ component: Outlet });
  const ledger = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName",
    validateSearch: (search) => ledgerFilterSearchSchema.parse(search),
    component: () => (
      <LedgerSearchParamsProvider>
        <Outlet />
      </LedgerSearchParamsProvider>
    ),
  });
  const journal = createRoute({
    getParentRoute: () => ledger,
    path: "/journal",
    validateSearch: (search) => journalActionSearchSchema.parse(search),
    component: LedgerJournalPage,
  });
  const router = createRouter({
    routeTree: root.addChildren([ledger.addChildren([journal])]),
    history: createMemoryHistory({
      initialEntries: [
        `/ledger/alice/books/journal?action=new-entry&directive=${directive}`,
      ],
    }),
  });
  await router.load();
  render(
    <ApolloProvider client={client}>
      <RouterProvider router={router} />
    </ApolloProvider>,
  );
  await screen.findByRole("dialog", { name: "New Entry" });
  return { server, storage };
}
const type = (element: HTMLElement, value: string) =>
  fireEvent.change(element, { target: { value } });
/** Those of the kind of entry on show. */
const accounts = () =>
  within(screen.getByRole("tabpanel")).getAllByLabelText("Entry account");
const save = async (name: string) => {
  const button = screen.getByRole("button", { name });
  await vi.waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  await vi.waitFor(() => expect(button).toBeEnabled());
};
const asked = () =>
  screen.findByText(
    "An earlier save of this entry may already be in your ledger",
  );

describe("The Journal lists the kind of entry that New Entry asks about", () => {
  it("a note, which it leaves out at first", async () => {
    const { server, storage } = await openNewEntry("note", {});
    server.outcomes.push("answer lost");
    type(accounts()[0]!, "Assets:Cash");
    const content = screen.getByRole("textbox", { name: "Note content" });
    type(content, "Payed");
    await save("Create Note Entry");
    type(content, "Paid");
    await save("Create Note Entry");

    await asked();
    expect(server.entries).toHaveLength(1);
    expect(JSON.parse(storage.get(TYPES)!)).toEqual([
      "Transaction",
      "Balance",
      "Note",
    ]);
  });

  it("a transaction of any status", async () => {
    const { server, storage } = await openNewEntry("transaction", {
      [TYPES]: '["Note"]',
      [SUBTYPES]: '["pending"]',
    });
    server.outcomes.push("answer lost");
    const [first, second] = accounts();
    type(first!, "Assets:Cash");
    type(second!, "Assets:Bank");
    const amount = screen.getAllByRole("spinbutton")[0]!;
    type(amount, "120.00");
    await save("Create Transaction Entry");
    type(amount, "12.00");
    await save("Create Transaction Entry");

    await asked();
    expect(server.entries).toHaveLength(1);
    expect(JSON.parse(storage.get(TYPES)!)).toEqual(["Note", "Transaction"]);
    expect(JSON.parse(storage.get(SUBTYPES)!)).toEqual([]);
  });
});
