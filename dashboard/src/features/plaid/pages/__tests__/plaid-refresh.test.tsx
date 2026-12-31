import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { GraphQLError } from "graphql";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useApolloCacheClear } from "@/common/hooks/use-apollo-cache";
import type { GetPlaidItemsQuery } from "@/graphql/definitions";
import { PlaidConnectionsPage } from "../plaid-connections";
import { PlaidSettingsPage } from "../plaid-settings";

/**
 * w31-routine/690. Reading the bank list again replaced the whole page with a
 * spinner, and with an error page when that failed: the rows the reader had
 * selected and the accounts they had chosen were gone.
 */

const { toast, plaid } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), {
    error: vi.fn(),
    success: vi.fn(),
    info: vi.fn(),
  }),
  plaid: { finish: undefined as ((token: string) => void) | undefined },
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerData: { permissions: { admin: true, pull: true, push: true } },
  }),
}));
vi.mock("@/common/hooks/use-is-authenticated", () => ({
  useIsAuthenticated: () => true,
}));
vi.mock("@/common/apollo/client", () => ({ getClient: vi.fn() }));
// The bank's own window: once open, `plaid.finish` completes it.
vi.mock("react-plaid-link", () => ({
  usePlaidLink: ({ onSuccess }: { onSuccess: (token: string) => void }) => ({
    open: () => {
      plaid.finish = onSuccess;
    },
    ready: true,
    error: null,
  }),
}));
vi.mock("@/common/components/ledger-comboboxes", () => {
  const Combobox = ({
    value,
    onValueChange,
  }: {
    value: string;
    onValueChange: (value: string) => void;
  }) => (
    <input
      data-testid="account"
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    />
  );
  return {
    AccountCombobox: Combobox,
    OperatingCurrencyCombobox: () => null,
    SourceFileCombobox: () => null,
  };
});

type Bank = GetPlaidItemsQuery["getPlaidItems"][number];
const bank = (institutionName: string): Bank => ({
  __typename: "PlaidItemType",
  id: `pitem_${institutionName}`,
  institutionName,
  status: "active",
  errorMessage: null,
  createdAt: "2026-10-15T00:00:00Z",
  lastSync: null,
});
const row = {
  __typename: "PlaidTransactionType",
  id: "ptxn_cafe",
  plaidAccountId: "pacc_1",
  transactionId: "plaid_cafe",
  date: "2026-12-04",
  amount: "4.50",
  merchantName: "Cafe",
  name: "CAFE",
  isPending: false,
  accountName: "Checking",
  institutionName: "Home Bank",
  ledgerAccount: "Assets:Checking",
};
/** Everything but the bank list is answered at once. */
const answers: Record<string, object> = {
  GetUnsyncedPlaidTransactions: { getUnsyncedPlaidTransactions: [row] },
  GetPlaidAccountsForLedger: { getPlaidAccountsForLedger: [] },
  GetPlaidAccounts: {
    getPlaidAccounts: [
      {
        __typename: "PlaidAccountType",
        id: "pacc_1",
        accountName: "Checking",
        accountType: "depository",
        mask: "0001",
        ledgerAccount: "Assets:Checking",
        currency: "USD",
        enabled: true,
      },
    ],
  },
  CreatePlaidLinkToken: {
    createPlaidLinkToken: { __typename: "PlaidLinkToken", linkToken: "link" },
  },
  ExchangePlaidPublicToken: {
    exchangePlaidPublicToken: {
      __typename: "PlaidItemType",
      id: "pitem_New Bank",
      institutionName: "New Bank",
      status: "active",
    },
  },
  UnlinkPlaidItem: { unlinkPlaidItem: true },
};

type Answer = Bank[] | "a dropped connection" | "a refusal";
const clients: ApolloClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
  vi.clearAllMocks();
  plaid.finish = undefined;
});

const PATHS = { settings: "link", connections: "plaid-connections" };
type Page = keyof typeof PATHS;

/**
 * Opens a page on a server whose reads of the bank list wait: `settle` answers
 * the one under way. `refresh` does what Refresh does on an out-of-date page.
 */
async function openPage(page: Page) {
  const reads: { ledgerId: string; answer: (answer: Answer) => void }[] = [];
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName, variables }) =>
        new Observable((observer) => {
          const reply = (value: object) => {
            observer.next(value);
            observer.complete();
          };
          if (operationName !== "GetPlaidItems") {
            reply({ data: answers[operationName] });
            return;
          }
          reads.push({
            ledgerId: variables.ledgerId as string,
            answer: (answer) => {
              if (answer === "a dropped connection")
                observer.error(new TypeError("Failed to fetch"));
              else if (answer === "a refusal")
                reply({
                  errors: [
                    new GraphQLError("Authorization denied", {
                      extensions: { code: "FORBIDDEN" },
                    }),
                  ],
                });
              else reply({ data: { getPlaidItems: answer } });
            },
          });
        }),
    ),
  });
  clients.push(client);
  let refresh = () => {};
  const root = createRootRoute({
    beforeLoad: () => ({
      userProfile: { id: "owner" },
      authStatus: "signed-in" as const,
    }),
    component: function LedgerHeader() {
      const clear = useApolloCacheClear();
      refresh = () => clear({ refetchActive: true });
      return <Outlet />;
    },
  });
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path: "/ledger/$ledgerOwner/$ledgerName/link",
        component: PlaidSettingsPage,
      }),
      createRoute({
        getParentRoute: () => root,
        path: "/ledger/$ledgerOwner/$ledgerName/plaid-connections",
        component: PlaidConnectionsPage,
      }),
    ]),
    history: createMemoryHistory({
      initialEntries: [`/ledger/owner/home/${PATHS[page]}`],
    }),
  });
  await router.load();
  render(
    <ApolloProvider client={client}>
      <RouterProvider router={router} />
    </ApolloProvider>,
  );
  return {
    refresh: () => act(async () => refresh()),
    openLedger: (name: string) =>
      // Not awaited: it ends only once the page has let the reader leave.
      act(async () => {
        void router.navigate({ to: `/ledger/owner/${name}/${PATHS[page]}` });
      }),
    settle: async (answer: Answer, ledgerId = "owner/home") => {
      await waitFor(() => expect(reads).toHaveLength(1));
      expect(reads[0].ledgerId).toBe(ledgerId);
      await act(async () => reads.shift()?.answer(answer));
    },
  };
}

const failed = () => screen.queryByText("Failed to Load Data");
const button = (name: string | RegExp) => screen.getByRole("button", { name });

/** What the reader is in the middle of, and a check that it is still there. */
const WORK: Record<Page, () => Promise<() => void>> = {
  settings: async () => {
    const box = await screen.findByRole("checkbox", {
      name: /select transaction cafe/i,
    });
    fireEvent.click(box);
    // The row's source, then its target.
    const target = screen.getAllByTestId("account")[1];
    fireEvent.change(target, { target: { value: "Expenses:Food" } });
    return () => {
      expect(box).toBeInTheDocument();
      expect(box).toBeChecked();
      expect(target).toBeInTheDocument();
      expect(target).toHaveValue("Expenses:Food");
    };
  },
  connections: async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByTestId("account"), {
      target: { value: "Assets:Savings" },
    });
    return () =>
      expect(screen.getByTestId("account")).toHaveValue("Assets:Savings");
  },
};

describe.each<Page>(["settings", "connections"])("the %s page", (page) => {
  it("keeps the reader's work while and after the banks are read again", async () => {
    const { settle, refresh } = await openPage(page);
    await settle([bank("Home Bank")]);
    const expectWork = await WORK[page]();

    await refresh();
    expectWork();
    await settle([bank("Home Bank"), bank("New Bank")]);

    expectWork();
    if (page === "connections")
      expect(screen.getByText("New Bank")).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("keeps it when that fails, and says so with Try again", async () => {
    const { settle, refresh } = await openPage(page);
    await settle([bank("Home Bank")]);
    const expectWork = await WORK[page]();

    await refresh();
    await settle("a dropped connection");
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(failed()).not.toBeInTheDocument();
    expectWork();

    const { action } = toast.error.mock.calls[0][1];
    expect(action.label).toBe("Try Again");
    act(() => action.onClick());
    await settle([bank("Home Bank")]);
    expectWork();
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it("shows the error page, whose Retry stays in place, until a first read succeeds", async () => {
    const { settle } = await openPage(page);
    await settle("a dropped connection");
    const error = await screen.findByText("Failed to Load Data");

    fireEvent.click(button("Retry"));
    await waitFor(() => expect(button("Retry")).toBeDisabled());
    await settle("a dropped connection");
    await waitFor(() => expect(button("Retry")).toBeEnabled());
    expect(failed()).toBe(error);

    fireEvent.click(button("Retry"));
    await settle([bank("Home Bank")]);
    await WORK[page]();
    expect(failed()).not.toBeInTheDocument();
    // The page itself said it; no toast repeats it.
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("says who may manage banks when a later read is refused", async () => {
    const { settle, refresh } = await openPage(page);
    await settle([bank("Home Bank")]);
    await WORK[page]();

    await refresh();
    await settle("a refusal");

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Only the ledger’s owner or an administrator can connect and manage banks.",
    );
    expect(screen.queryByTestId("account")).not.toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("never shows the banks of the ledger that was open before", async () => {
    const { settle, openLedger } = await openPage(page);
    await settle([bank("Home Bank")]);
    await WORK[page]();
    const expectNoBanks = () => {
      expect(screen.queryByText("Home Bank")).not.toBeInTheDocument();
      expect(screen.queryByTestId("account")).not.toBeInTheDocument();
    };

    await openLedger("work");
    // Changed on purpose: both pages ask before they drop the reader's work,
    // a changed mapping (w31-routine/697) or a chosen account (w31-routine/700).
    await act(async () => fireEvent.click(button("Discard")));
    expectNoBanks();
    await settle("a dropped connection", "owner/work");
    expect(await screen.findByText("Failed to Load Data")).toBeInTheDocument();
    expectNoBanks();
    expect(toast.error).not.toHaveBeenCalled();

    fireEvent.click(button("Retry"));
    await settle([], "owner/work");
    expect(
      await screen.findByRole("button", {
        name: page === "settings" ? "Get Started" : "Connect Bank",
      }),
    ).toBeEnabled();
    expectNoBanks();
  });

  it("offers no second connection until the list holds the first", async () => {
    const connect = page === "settings" ? "Get Started" : "Connect Bank";
    const { settle } = await openPage(page);
    await settle([]);
    fireEvent.click(await screen.findByRole("button", { name: connect }));
    await waitFor(() => expect(plaid.finish).toBeDefined());
    await act(async () => plaid.finish!("public"));

    // The button has said that the bank is connected and is back at its name.
    await waitFor(() => expect(button(connect)).toBeDisabled());
    await settle([bank("New Bank")]);
    await WORK[page]();
  });
});

describe("a bank disconnected on the connections page", () => {
  it("leaves the list without another read of it", async () => {
    const { settle } = await openPage("connections");
    await settle([bank("Home Bank"), bank("Old Bank")]);
    expect(await screen.findByText("Old Bank")).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole("button", { name: "Disconnect" })[1]);
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Disconnect",
      }),
    );

    await waitFor(() =>
      expect(screen.queryByText("Old Bank")).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Home Bank")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });
});

/** w31-routine/695. A list read before the bank was disconnected still names it. */
describe("a disconnected bank", () => {
  // Of its own in each case: the server never gives an id to a second bank.
  let old: Bank;
  let cases = 0;
  beforeEach(() => {
    old = bank(`Closed Bank ${++cases}`);
  });
  const expectNoOldBank = () =>
    expect(screen.queryByText(old.institutionName)).not.toBeInTheDocument();
  const disconnectOldBank = async () => {
    const buttons = screen.getAllByRole("button", { name: "Disconnect" });
    fireEvent.click(buttons[buttons.length - 1]);
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Disconnect",
      }),
    );
    await waitFor(expectNoOldBank);
  };
  const open = async (...banks: Bank[]) => {
    const page = await openPage("connections");
    await page.settle([...banks, old]);
    expect(await screen.findByText(old.institutionName)).toBeInTheDocument();
    return page;
  };
  type Opened = Awaited<ReturnType<typeof openPage>>;

  it.each<[string, (page: Opened) => Promise<void>, "is read" | "is kept"]>([
    [
      "after a Refresh that failed",
      async ({ refresh, settle }) => {
        await refresh();
        await settle("a dropped connection");
        await disconnectOldBank();
      },
      "is read",
    ],
    [
      "before a Refresh fails that was under way",
      async ({ refresh, settle }) => {
        await refresh();
        await disconnectOldBank();
        await settle("a dropped connection");
      },
      "is read",
    ],
    [
      "before a Refresh answers with the list from before",
      async ({ refresh, settle }) => {
        await refresh();
        await disconnectOldBank();
        await settle([old]);
      },
      "is kept",
    ],
    [
      "before a Refresh that fails",
      async ({ refresh, settle }) => {
        await disconnectOldBank();
        await refresh();
        await settle("a dropped connection");
      },
      "is read",
    ],
    ["without a Refresh", () => disconnectOldBank(), "is kept"],
  ])("%s, is on neither bank page", async (_when, steps, list) => {
    const page = await open();
    await steps(page);
    expect(await screen.findByText("No Banks Connected")).toBeInTheDocument();
    expectNoOldBank();

    fireEvent.click(screen.getByRole("link", { name: "Connected Accounts" }));
    if (list === "is read") await page.settle([]);
    expect(
      await screen.findByRole("button", { name: "Get Started" }),
    ).toBeEnabled();
  });

  it("leaves Try again to read the list that a Refresh could not", async () => {
    const { settle, refresh } = await open(bank("Home Bank"));
    await refresh();
    await settle("a dropped connection");
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    await disconnectOldBank();
    expect(screen.getByText("Home Bank")).toBeInTheDocument();

    act(() => toast.error.mock.calls[0][1].action.onClick());
    await settle([bank("Home Bank"), bank("New Bank")]);
    expect(await screen.findByText("New Bank")).toBeInTheDocument();
    expectNoOldBank();
  });
});
