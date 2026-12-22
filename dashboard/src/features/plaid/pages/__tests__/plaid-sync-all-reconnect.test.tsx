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
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GraphQLError } from "graphql";
import { ServerError } from "@apollo/client/errors";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GetPlaidItemsQuery } from "@/graphql/definitions";
import { PlaidConnectionsPage } from "../plaid-connections";
import { PlaidSettingsPage } from "../plaid-settings";

type Item = GetPlaidItemsQuery["getPlaidItems"][number];
type Observer = {
  next: (value: unknown) => void;
  error: (error: unknown) => void;
  complete: () => void;
};

const { mockToast } = vi.hoisted(() => ({ mockToast: vi.fn() }));

vi.mock("@/common/hooks/use-ledger", () => ({
  useLedger: () => ({
    ledgerData: { permissions: { admin: true, pull: true, push: true } },
  }),
}));
vi.mock("@/common/hooks/use-is-authenticated", () => ({
  useIsAuthenticated: () => true,
}));
vi.mock("@/common/hooks/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));
vi.mock("@/common/apollo/client", () => ({ getClient: vi.fn() }));
vi.mock("react-plaid-link", () => ({
  usePlaidLink: () => ({ open: vi.fn(), ready: false, error: null }),
}));
vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: () => <input aria-label="Ledger account" />,
  SourceFileCombobox: () => <input aria-label="Target file" />,
}));
vi.mock("../plaid-connections/components/account-mapping-form", () => ({
  AccountMappingForm: () => null,
}));

const ledgerId = "open_ledger/example";
const bank = (id: string, institutionName: string): Item => ({
  __typename: "PlaidItemType",
  id,
  institutionName,
  status: "active",
  errorMessage: null,
  createdAt: "2026-10-15T00:00:00Z",
  lastSync: null,
});
const needsLogin = (item: Item): Item => ({
  ...item,
  status: "requires_reauth",
  errorMessage: "The login details of this item have changed.",
});
const synced = {
  __typename: "PlaidSyncResult",
  success: true,
  transactionsFetched: 0,
  transactionsAdded: 0,
  message: null,
};

// Ways a sync refused for bank login reaches the browser: today's 500
// GraphQL error, a typed client refusal with a reconnect hint, and an HTTP
// 4xx or 5xx from the gateway. The page must not depend on which.
const refusals: Array<{ name: string; refuse: (observer: Observer) => void }> =
  [
    {
      name: "a 500 GraphQL error",
      refuse: (observer) => {
        observer.next({
          errors: [
            new GraphQLError("Transaction sync failed: ITEM_LOGIN_REQUIRED", {
              extensions: { code: "INTERNAL_SERVER_ERROR" },
            }),
          ],
        });
        observer.complete();
      },
    },
    {
      name: "a typed client refusal with a reconnect hint",
      refuse: (observer) => {
        observer.next({
          errors: [
            new GraphQLError("Reconnect this bank to keep syncing.", {
              extensions: {
                code: "FAILED_PRECONDITION",
                http: { status: 400 },
              },
            }),
          ],
        });
        observer.complete();
      },
    },
    ...[400, 500].map((status) => ({
      name: `an HTTP ${status}`,
      refuse: (observer: Observer) =>
        observer.error(
          new ServerError(`Synthetic ${status}`, {
            response: new Response(null, { status }),
            bodyText: "",
          }),
        ),
    })),
  ];

const clients: ApolloClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
  vi.clearAllMocks();
});

/**
 * Mounts the Connected Accounts page on a stand-in server whose bank list
 * changes when a sync is refused, as the backend marks a bank whose login
 * expired. `sync` answers each SyncPlaidTransactions request; it may hold the
 * request open and answer later.
 */
async function mountSettings(
  initial: Item[],
  sync: (itemId: string, observer: Observer, server: { items: Item[] }) => void,
) {
  const server = { items: initial };
  const itemReads: Item[][] = [];
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          switch (operation.operationName) {
            case "GetPlaidItems":
              itemReads.push(server.items);
              observer.next({ data: { getPlaidItems: server.items } });
              observer.complete();
              return;
            case "GetUnsyncedPlaidTransactions":
              observer.next({ data: { getUnsyncedPlaidTransactions: [] } });
              observer.complete();
              return;
            case "GetPlaidAccountsForLedger":
              observer.next({ data: { getPlaidAccountsForLedger: [] } });
              observer.complete();
              return;
            case "SyncPlaidTransactions":
              sync(operation.variables.itemId as string, observer, server);
              return;
          }
        }),
    ),
  });
  clients.push(client);
  const root = createRootRoute({
    component: Outlet,
    beforeLoad: () => ({
      userProfile: { id: "owner" },
      authStatus: "signed-in" as const,
    }),
  });
  const settings = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName/link",
    component: PlaidSettingsPage,
  });
  const connections = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName/plaid-connections",
    component: PlaidConnectionsPage,
  });
  const router = createRouter({
    routeTree: root.addChildren([settings, connections]),
    history: createMemoryHistory({
      initialEntries: [`/ledger/${ledgerId}/link`],
    }),
  });
  await router.load();
  render(
    <ApolloProvider client={client}>
      <RouterProvider router={router} />
    </ApolloProvider>,
  );
  await screen.findByRole("button", { name: "Sync" });
  return { itemReads, router };
}

async function openManageBanks() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("link", { name: "Manage Banks" }));
  await screen.findByRole("button", { name: "Connect Another Bank" });
}

describe("Sync on Connected Accounts", () => {
  it.each(refusals)(
    "shows Reconnect for a bank whose sync was refused with $name, without a reload",
    async ({ refuse }) => {
      const user = userEvent.setup();
      const { itemReads, router } = await mountSettings(
        [bank("pitem_a", "Synthetic Bank")],
        (_itemId, observer, server) => {
          server.items = server.items.map(needsLogin);
          refuse(observer);
        },
      );

      await user.click(screen.getByRole("button", { name: "Sync" }));
      await waitFor(() =>
        expect(mockToast).toHaveBeenCalledWith(
          expect.objectContaining({ variant: "destructive" }),
        ),
      );
      expect(await screen.findByRole("button", { name: "Sync" })).toBeEnabled();

      await openManageBanks();
      expect(screen.getByText("Reauth Required")).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Reconnect Bank" }),
      ).toBeEnabled();
      expect(screen.queryByText("Active")).not.toBeInTheDocument();
      expect(router.state.location.pathname).toBe(
        `/ledger/${ledgerId}/plaid-connections`,
      );
      // One read on load and one after the refusal; the connections page
      // takes the refreshed list from the cache.
      expect(itemReads).toHaveLength(2);
    },
  );

  it("reads the bank list once every bank's sync has finished", async () => {
    const user = userEvent.setup();
    let answerSlowBank: (() => void) | undefined;
    const { itemReads } = await mountSettings(
      [bank("pitem_a", "Fast Bank"), bank("pitem_b", "Slow Bank")],
      (itemId, observer, server) => {
        const markAndRefuse = () => {
          server.items = server.items.map((item) =>
            item.id === itemId ? needsLogin(item) : item,
          );
          refusals[0].refuse(observer);
        };
        if (itemId === "pitem_a") {
          markAndRefuse();
        } else {
          answerSlowBank = markAndRefuse;
        }
      },
    );

    await user.click(screen.getByRole("button", { name: "Sync" }));
    await waitFor(() => expect(answerSlowBank).toBeDefined());
    // One bank refused; the other is still syncing.
    await act(async () => {});
    expect(itemReads).toHaveLength(1);
    expect(mockToast).not.toHaveBeenCalled();

    await act(async () => answerSlowBank!());
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ variant: "destructive" }),
      ),
    );
    expect(itemReads).toHaveLength(2);

    await openManageBanks();
    expect(screen.getByText("Fast Bank")).toBeInTheDocument();
    expect(screen.getByText("Slow Bank")).toBeInTheDocument();
    expect(screen.getAllByText("Reauth Required")).toHaveLength(2);
    expect(
      screen.getAllByRole("button", { name: "Reconnect Bank" }),
    ).toHaveLength(2);
  });

  it("refreshes the bank list after a sync that succeeds, as before", async () => {
    const user = userEvent.setup();
    const { itemReads } = await mountSettings(
      [bank("pitem_a", "Synthetic Bank")],
      (_itemId, observer) => {
        observer.next({ data: { syncPlaidTransactions: synced } });
        observer.complete();
      },
    );

    await user.click(screen.getByRole("button", { name: "Sync" }));
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Sync Complete" }),
      ),
    );
    expect(itemReads).toHaveLength(2);
    await openManageBanks();
    expect(screen.getByText("Active")).toBeInTheDocument();
  });
});
