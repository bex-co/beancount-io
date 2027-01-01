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
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useApolloCacheClear } from "@/common/hooks/use-apollo-cache";
import type { GetPlaidItemsQuery } from "@/graphql/definitions";
import { PlaidConnectionsPage } from "../plaid-connections";
import { PlaidSettingsPage } from "../plaid-settings";

/**
 * w31-routine/757. The server repeats a failed sync by itself, but a card went
 * on saying "Failed" until a reload: the list of banks was read once per tab.
 */

const { toast } = vi.hoisted(() => ({
  toast: Object.assign(vi.fn(), {
    error: vi.fn(() => "toast"),
    success: vi.fn(),
    info: vi.fn(),
    dismiss: vi.fn(),
  }),
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ authStatus: "signed-in", isAdmin: true }),
}));
vi.mock("@/common/apollo/client", () => ({ getClient: vi.fn() }));
vi.mock("react-plaid-link", () => ({
  usePlaidLink: () => ({ open: vi.fn(), ready: false, error: null }),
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
const bank = (sync: "failed" | "success", status = "active"): Bank => ({
  __typename: "PlaidItemType",
  id: "pitem_home",
  institutionName: "Home Bank",
  status,
  errorMessage: null,
  createdAt: "2026-10-15T00:00:00Z",
  lastSync: {
    __typename: "PlaidLastSync",
    status: sync,
    timestamp: "2026-12-31T00:00:00Z",
    transactionsAdded: sync === "success" ? 12 : 0,
    errorMessage: null,
  },
});
const FAILED = [bank("failed")];
const REPAIRED = [bank("success")];

/** Everything but the bank list is answered at once. */
const answers: Record<string, object> = {
  GetUnsyncedPlaidTransactions: {
    getUnsyncedPlaidTransactions: [
      {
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
      },
    ],
  },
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
};

const MINUTE = 60_000;
const pass = (minutes: number) =>
  act(() => vi.advanceTimersByTimeAsync(minutes * MINUTE));
const show = (visibility: "visible" | "hidden") =>
  act(async () => {
    vi.spyOn(document, "hidden", "get").mockReturnValue(
      visibility === "hidden",
    );
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(visibility);
    document.dispatchEvent(new Event("visibilitychange"));
  });

const clients: ApolloClient[] = [];
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
});
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.useRealTimers();
});

const PATHS = { settings: "link", connections: "plaid-connections" };
type Page = keyof typeof PATHS;
type Answer = Bank[] | "a dropped connection";

/**
 * Opens a page on a server whose reads of the bank list wait in `reads`, the
 * oldest first. `refresh` is a read of the page's own, as after a bank action.
 */
async function openPage(page: Page, banks: Answer = FAILED) {
  const reads: ((answer: Answer) => void)[] = [];
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName }) =>
        new Observable((observer) => {
          const reply = (data: object) => {
            observer.next({ data });
            observer.complete();
          };
          if (operationName !== "GetPlaidItems")
            return reply(answers[operationName]);
          reads.push((answer) =>
            answer === "a dropped connection"
              ? observer.error(new TypeError("Failed to fetch"))
              : reply({ getPlaidItems: answer }),
          );
        }),
    ),
  });
  clients.push(client);
  let refresh = () => {};
  const root = createRootRoute({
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
  const opened = {
    reads,
    refresh: () => act(async () => refresh()),
    /** Answers the newest read. The older ones stay unanswered. */
    settle: async (answer: Answer) => {
      await waitFor(() => expect(reads).not.toHaveLength(0));
      await act(async () => reads.pop()!(answer));
      await pass(0);
    },
    open: (next: Page) =>
      act(() =>
        router.navigate({ to: `/ledger/owner/home/${PATHS[next]}` as string }),
      ),
  };
  await opened.settle(banks);
  return opened;
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const card = () => screen.getByRole("group", { name: "Home Bank" });

/** What the reader is in the middle of, with the focus in it. */
const WORK: Record<Page, () => Promise<() => void>> = {
  settings: async () => {
    const box = await screen.findByRole("checkbox", {
      name: /select transaction cafe/i,
    });
    fireEvent.click(box);
    const target = screen.getAllByTestId("account")[1];
    fireEvent.change(target, { target: { value: "Expenses:Food" } });
    target.focus();
    return () => {
      expect(box).toBeChecked();
      expect(target).toHaveValue("Expenses:Food");
      expect(target).toHaveFocus();
    };
  },
  connections: async () => {
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const field = screen.getByTestId("account");
    fireEvent.change(field, { target: { value: "Assets:Savings" } });
    field.focus();
    return () => {
      expect(field).toHaveValue("Assets:Savings");
      expect(field).toHaveFocus();
    };
  },
};

describe.each<Page>(["settings", "connections"])("the %s page", (page) => {
  const other = page === "settings" ? "connections" : "settings";

  it("reads the banks each time it opens, and shows the known ones meanwhile", async () => {
    const { reads, settle, open } = await openPage(other);
    await open(page);
    expect(reads).toHaveLength(1);
    const expectWork = await WORK[page]();

    await settle([...FAILED, { ...bank("success"), id: "pitem_new" }]);
    expectWork();
    expect(reads).toHaveLength(0);
  });

  it("says so with Try again when that fails", async () => {
    const { settle, open } = await openPage(other);
    await open(page);
    const expectWork = await WORK[page]();
    await settle("a dropped connection");

    expectWork();
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it("reads them when the reader returns to the tab, and keeps the work and the focus", async () => {
    const { reads, settle } = await openPage(page, REPAIRED);
    const expectWork = await WORK[page]();
    await pass(1);
    await show("hidden");
    await pass(60);
    expect(reads).toHaveLength(0);

    await show("visible");
    expect(reads).toHaveLength(1);
    expectWork();
    await settle([bank("failed", "requires_reauth")]);
    expectWork();
    if (page === "connections")
      expect(card()).toHaveTextContent("Reauth Required");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("reads them once when the reader goes to and fro", async () => {
    const { reads } = await openPage(page);
    await pass(1);
    for (let i = 0; i < 20; i++) {
      await show("hidden");
      await show("visible");
    }
    expect(reads).toHaveLength(1);
  });

  it("asks for nothing by itself while no sync has failed", async () => {
    const { reads } = await openPage(page, REPAIRED);
    await pass(180);
    expect(reads).toHaveLength(0);
  });

  it("takes back the toast of a failed read once it has read the same banks", async () => {
    const { refresh, settle } = await openPage(page, REPAIRED);
    await refresh();
    await settle("a dropped connection");
    expect(toast.error).toHaveBeenCalledTimes(1);

    await pass(1);
    await show("visible");
    expect(toast.dismiss).not.toHaveBeenCalled();
    await settle(REPAIRED);
    expect(toast.dismiss).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledTimes(1);
  });
});

describe("a card that says Failed", () => {
  it("is asked about again after a while, and says what the sync has brought", async () => {
    const { reads, settle } = await openPage("connections");
    const expectWork = await WORK.connections();
    expect(card()).toHaveTextContent("Failed");
    await pass(2.5);
    expect(reads).toHaveLength(0);

    await pass(0.6);
    expect(reads).toHaveLength(1);
    // It locks nothing: the reader has not asked for it.
    expect(button("Connect Another Bank")).toBeEnabled();
    await settle(REPAIRED);
    expect(card()).toHaveTextContent("12 transactions");
    expect(card()).not.toHaveTextContent("Failed");
    expectWork();

    await pass(180);
    expect(reads).toHaveLength(0);
  });

  it.each<[string, Answer]>([
    ["still says so", FAILED],
    ["cannot be read", "a dropped connection"],
  ])(
    "is asked about four times, later each time, while it %s",
    async (_case, answer) => {
      const { reads, settle } = await openPage("connections");
      const readAfter: number[] = [];
      for (let minute = 1; minute <= 300; minute++) {
        await pass(1);
        if (reads.length === 0) continue;
        expect(reads).toHaveLength(1);
        readAfter.push(minute);
        await settle(answer);
      }
      expect(readAfter).toEqual([3, 9, 21, 45]);
      expect(card()).toHaveTextContent("Failed");
      expect(toast.error).not.toHaveBeenCalled();
    },
  );

  it("is not asked about in a hidden tab, and again once the reader is back", async () => {
    const { reads, settle } = await openPage("connections");
    await show("hidden");
    await pass(180);
    expect(reads).toHaveLength(0);

    await show("visible");
    expect(reads).toHaveLength(1);
    // The answer finds the tab hidden again.
    await show("hidden");
    await settle(FAILED);
    await pass(180);
    expect(reads).toHaveLength(0);
  });

  it("is asked about a few times more after the reader has returned", async () => {
    const { reads, settle } = await openPage("connections");
    for (let i = 0; i < 4; i++) {
      await pass(25);
      await settle(FAILED);
    }
    await pass(180);
    expect(reads).toHaveLength(0);

    await show("visible");
    await settle(FAILED);
    await pass(3.1);
    expect(reads).toHaveLength(1);
  });

  it("waits on when the reader was away for a moment", async () => {
    const { reads, settle } = await openPage("connections");
    await show("hidden");
    await show("visible");
    expect(reads).toHaveLength(0);
    await pass(3.1);
    expect(reads).toHaveLength(1);

    // Also while the answer is under way: one read follows, not two.
    await show("hidden");
    await show("visible");
    await settle(FAILED);
    await pass(6.1);
    expect(reads).toHaveLength(1);
  });

  it("is not asked about by the page that does not show it", async () => {
    const { reads } = await openPage("settings");
    await pass(180);
    expect(reads).toHaveLength(0);
  });

  it("is not asked about once its page was left", async () => {
    const { reads, settle, open } = await openPage("connections");
    await open("settings");
    await settle(FAILED);
    await pass(180);
    expect(reads).toHaveLength(0);
  });
});

it("does not put back what the page knew before a bank action", async () => {
  const { reads, settle, refresh } = await openPage("connections");
  await pass(3.1);
  const [answerOld] = reads;
  // The action's own read is another request, and answers first.
  await refresh();
  expect(reads).toHaveLength(2);
  await settle(REPAIRED);
  expect(card()).toHaveTextContent("12 transactions");

  await act(async () => answerOld(FAILED));
  await pass(0.1);
  expect(card()).toHaveTextContent("12 transactions");
});

describe("the focus, when the list read on return takes it away", () => {
  it.each([
    ["Reconnect Bank", bank("failed", "requires_reauth"), bank("success")],
    ["Manage accounts", bank("success"), bank("failed", "requires_reauth")],
  ])("goes from %s to the name of the bank", async (action, before, after) => {
    const { settle } = await openPage("connections", [before]);
    button(action).focus();
    await pass(1);
    await show("visible");
    expect(button(action)).toHaveFocus();
    await settle([after]);
    expect(screen.getByText("Home Bank")).toHaveFocus();
  });

  it("stays where it was, when the reader is elsewhere", async () => {
    const { settle } = await openPage("connections", [
      bank("failed", "requires_reauth"),
    ]);
    button("Disconnect").focus();
    await pass(1);
    await show("visible");
    await settle(REPAIRED);
    expect(
      screen.queryByRole("button", { name: "Reconnect Bank" }),
    ).not.toBeInTheDocument();
    expect(button("Disconnect")).toHaveFocus();
  });
});
