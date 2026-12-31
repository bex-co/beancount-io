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
} from "@testing-library/react";
import { GraphQLError } from "graphql";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GetPlaidItemsQuery } from "@/graphql/definitions";
import { PlaidConnectionsPage } from "../plaid-connections";
import { PlaidSettingsPage } from "../plaid-settings";

/**
 * w31-routine/692. Each bank action reads the lists again when it is done. A
 * failure of that read was reported as the action's own: the reader repeated a
 * sync that had worked.
 */

interface Toast {
  text: string;
  id?: string;
  action?: { label: string; onClick: () => void };
}
/** The toasts in the order they were raised: the last one is on top. */
const { toasts, toast } = vi.hoisted(() => {
  const toasts: Toast[] = [];
  const show = (text: string, options?: Omit<Toast, "text">) =>
    void toasts.push({ ...options, text });
  return { toasts, toast: { error: show, success: show, info: show } };
});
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
// The bank's own window, in which the user finishes at once.
vi.mock("react-plaid-link", () => ({
  usePlaidLink: (config: {
    token: string | null;
    onSuccess: (publicToken: string) => void;
  }) => ({
    open: () => config.onSuccess("public"),
    ready: !!config.token,
    error: null,
  }),
}));
vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: () => null,
  OperatingCurrencyCombobox: () => null,
  SourceFileCombobox: () => null,
}));

type Bank = GetPlaidItemsQuery["getPlaidItems"][number];
const bank = (institutionName: string, status: Bank["status"]): Bank => ({
  __typename: "PlaidItemType",
  id: `pitem_${institutionName}`,
  institutionName,
  status,
  errorMessage: null,
  createdAt: "2026-10-15T00:00:00Z",
  lastSync: null,
});
const RECONCILED = {
  reconcilePlaidAccounts: {
    __typename: "PlaidAccountReconcileResult",
    success: true,
    addedCount: 1,
    removedCount: 0,
  },
};

const OFFLINE =
  "Connection problem. Please check your internet connection and try again.";
type Read = "GetPlaidItems" | "GetUnsyncedPlaidTransactions";

const ACTIONS = [
  {
    action: "Sync",
    path: "link",
    status: "active",
    call: "SyncPlaidTransactions",
    data: {
      syncPlaidTransactions: {
        __typename: "PlaidSyncResult",
        success: true,
        transactionsFetched: 1,
        transactionsAdded: 1,
        message: null,
      },
    },
    done: "Sync Complete: 1 new transactions synced across 1 banks.",
    refused: "Error: Failed to sync transactions. Please try again.",
    /** A refused sync may have marked a bank for Reconnect. */
    rereadWhenRefused: true,
    lists: ["GetPlaidItems", "GetUnsyncedPlaidTransactions"],
  },
  {
    action: "Manage accounts",
    path: "plaid-connections",
    status: "active",
    call: "ReconcilePlaidAccounts",
    data: RECONCILED,
    done: "Accounts updated",
    refused: "Could not update accounts",
    rereadWhenRefused: false,
    lists: ["GetPlaidItems"],
  },
  {
    action: "Reconnect Bank",
    path: "plaid-connections",
    status: "requires_reauth",
    call: "RefreshPlaidItemStatus",
    data: {
      refreshPlaidItemStatus: {
        __typename: "PlaidItemStatusResult",
        id: "pitem_Home Bank",
        status: "active",
        errorCode: null,
        errorMessage: null,
      },
    },
    done: "Bank Reconnected",
    refused: "Status Update Failed",
    rereadWhenRefused: false,
    lists: ["GetPlaidItems"],
  },
] satisfies {
  action: string;
  path: string;
  status: Bank["status"];
  call: string;
  data: object;
  done: string;
  refused: string;
  rereadWhenRefused: boolean;
  /** What the page shows of the banks, read again after the action. */
  lists: Read[];
}[];

const clients: ApolloClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
  toasts.length = 0;
});

/** Opens the action's page on a stand-in server, which the test changes. */
async function openPage({
  action,
  path,
  status,
  call,
  data,
}: (typeof ACTIONS)[number]) {
  const server = {
    items: [bank("Home Bank", status)],
    /** Reads that lose the connection. */
    failing: [] as Read[],
    refuses: false,
    /** The answer to the action's own call waits for this. */
    answering: Promise.resolve(),
    /** Every request since the page was opened. */
    requests: [] as string[],
  };
  const answers: Record<string, () => object> = {
    GetPlaidItems: () => ({ getPlaidItems: server.items }),
    GetUnsyncedPlaidTransactions: () => ({ getUnsyncedPlaidTransactions: [] }),
    GetPlaidAccountsForLedger: () => ({ getPlaidAccountsForLedger: [] }),
    GetPlaidAccounts: () => ({ getPlaidAccounts: [] }),
    CreatePlaidUpdateModeLinkToken: () => ({
      createPlaidUpdateModeLinkToken: {
        __typename: "PlaidLinkToken",
        linkToken: "link",
      },
    }),
    // After a reconnect too.
    ReconcilePlaidAccounts: () => RECONCILED,
    [call]: () => data,
  };
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName }) =>
        new Observable((observer) => {
          server.requests.push(operationName);
          const answer = () => {
            if (server.failing.some((read) => read === operationName)) {
              observer.error(new TypeError("Failed to fetch"));
              return;
            }
            observer.next(
              operationName === call && server.refuses
                ? {
                    errors: [
                      new GraphQLError("The server's own words", {
                        extensions: { code: "INTERNAL_SERVER_ERROR" },
                      }),
                    ],
                  }
                : { data: answers[operationName]() },
            );
            observer.complete();
          };
          setTimeout(() => {
            if (operationName === call) void server.answering.then(answer);
            else answer();
          });
        }),
    ),
  });
  clients.push(client);
  const root = createRootRoute({
    beforeLoad: () => ({
      userProfile: { id: "owner" },
      authStatus: "signed-in" as const,
    }),
    component: Outlet,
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
      createRoute({
        getParentRoute: () => root,
        path: "/elsewhere",
        component: () => <p>Another page</p>,
      }),
    ]),
    history: createMemoryHistory({
      initialEntries: [`/ledger/owner/home/${path}`],
    }),
  });
  await router.load();
  render(
    <ApolloProvider client={client}>
      <RouterProvider router={router} />
    </ApolloProvider>,
  );
  const button = await screen.findByRole("button", { name: action });
  /** Every request was answered, and what follows an answer has happened. */
  const settle = async () => {
    let seen: number;
    do {
      seen = server.requests.length;
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    } while (server.requests.length > seen);
  };
  await settle();
  server.requests.length = 0;
  return {
    server,
    settle,
    press: () => fireEvent.click(button),
    open: (to: string) => act(() => router.navigate({ to })),
  };
}

const texts = () => toasts.map(({ text }) => text);
/** The requests that read what the page shows. */
const readsOf = (requests: string[]) =>
  requests.filter(
    (name) =>
      name === "GetPlaidItems" || name === "GetUnsyncedPlaidTransactions",
  );

describe.each(ACTIONS)("$action", (row) => {
  const { lists, done, refused, rereadWhenRefused } = row;
  /** Each list alone, and both. */
  const failures =
    lists.length > 1 ? [...lists.map((l) => [l]), lists] : [lists];

  it.each(failures.map((failing) => [failing]))(
    "says that it worked when reading %j fails after it",
    async (failing) => {
      const { server, press, settle } = await openPage(row);
      server.failing = failing;
      press();
      await settle();

      expect(texts()).toEqual([done, ...failing.map(() => OFFLINE)]);
      expect(readsOf(server.requests)).toEqual(lists);
      // One toast on screen, over the first.
      const refresh = toasts.slice(1);
      expect(new Set(refresh.map(({ id }) => id))).toEqual(
        new Set([expect.stringMatching(/^ledger-refresh-failed/)]),
      );

      server.failing = [];
      server.requests.length = 0;
      const { action } = refresh[refresh.length - 1];
      expect(action?.label).toBe("Try Again");
      act(() => action?.onClick());
      await settle();
      expect(readsOf(server.requests)).toEqual(failing);
      expect(toasts).toHaveLength(1 + failing.length);
    },
  );

  it.each([[], ...failures].map((failing) => [failing]))(
    "says once that it was refused, on top, when reading %j fails after it",
    async (failing) => {
      const { server, press, settle } = await openPage(row);
      server.refuses = true;
      server.failing = failing;
      press();
      await settle();

      expect(readsOf(server.requests)).toEqual(rereadWhenRefused ? lists : []);
      expect(texts()).toEqual([
        ...(rereadWhenRefused ? failing.map(() => OFFLINE) : []),
        refused,
      ]);
    },
  );
});

describe("a Sync refused after its page was left", () => {
  it("still shows the bank as the server marked it", async () => {
    const { server, press, settle, open } = await openPage(ACTIONS[0]);
    let answer = () => {};
    server.answering = new Promise((resolve) => (answer = resolve));
    server.refuses = true;
    server.items = [bank("Home Bank", "requires_reauth")];
    press();
    await settle();

    await open("/elsewhere");
    expect(screen.getByText("Another page")).toBeInTheDocument();
    expect(toasts).toHaveLength(0);
    answer();
    await settle();
    expect(texts()).toEqual([ACTIONS[0].refused]);

    await open("/ledger/owner/home/plaid-connections");
    expect(
      await screen.findByRole("button", { name: "Reconnect Bank" }),
    ).toBeEnabled();
  });
});
