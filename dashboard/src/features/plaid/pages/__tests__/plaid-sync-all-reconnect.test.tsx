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
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GraphQLError } from "graphql";
import { ServerError } from "@apollo/client/errors";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GetPlaidItemsQuery } from "@/graphql/definitions";
import en from "@/i18n/locales/en";
import { PlaidConnectionsPage } from "../plaid-connections";
import { PlaidSettingsPage } from "../plaid-settings";

type Item = GetPlaidItemsQuery["getPlaidItems"][number];
type Observer = {
  next: (value: unknown) => void;
  error: (error: unknown) => void;
  complete: () => void;
};

const { mockToast } = vi.hoisted(() => ({ mockToast: vi.fn() }));

vi.mock("@/common/providers/ledger-provider", () => ({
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

const RECONNECT =
  "A bank needs you to sign in again. Reconnect it in Manage Banks.";
const TRY_AGAIN = "Failed to sync transactions. Please try again.";
const UNREADABLE = en["plaid.bankLinkUnreadable"];

/** The server's refusal of a bank whose login expired, as formatted for
 * GraphQL (backend-v2 `BankLoginRequiredError`, w2/m3/012). */
const refuseLoginRequired = (observer: Observer) => {
  observer.next({
    errors: [
      new GraphQLError(
        "The bank needs you to sign in again before it can sync.",
        {
          extensions: {
            code: "BAD_USER_INPUT",
            reasonCode: "BANK_LOGIN_REQUIRED",
            hint: "Reconnect the bank in the web app: on the ledger's bank connections page, choose Reconnect Bank and sign in to the bank, which only a browser can do. Then sync again.",
          },
        },
      ),
    ],
  });
  observer.complete();
};
/** The server's refusal of a bank whose stored token it can no longer decrypt
 * (backend-v2 `BankLinkUnreadableError`). It leaves the bank's status alone. */
const refuseUnreadable = (observer: Observer) => {
  observer.next({
    errors: [
      new GraphQLError(
        "This server can no longer read its saved connection to this bank.",
        {
          extensions: {
            code: "BAD_USER_INPUT",
            reasonCode: "BANK_LINK_UNREADABLE",
          },
        },
      ),
    ],
  });
  observer.complete();
};
/** The server's refusal of a bank that no sign-in can mend (backend-v2
 * `BankConnectionEndedError`, w31-routine/772). It marks the bank disabled. */
const ended = (item: Item): Item => ({
  ...item,
  status: "disabled",
  errorMessage: "Disconnect the bank and connect it again.",
});
const refuseEnded = (observer: Observer) => {
  observer.next({
    errors: [
      new GraphQLError("This bank is no longer connected.", {
        extensions: {
          code: "BAD_USER_INPUT",
          reasonCode: "BANK_CONNECTION_ENDED",
        },
      }),
    ],
  });
  observer.complete();
};
const refuseServerFailure = (observer: Observer) => {
  observer.next({
    errors: [
      new GraphQLError("Transaction sync failed", {
        extensions: { code: "INTERNAL_SERVER_ERROR" },
      }),
    ],
  });
  observer.complete();
};

// Ways a refused sync reaches the browser: the server's login refusal, which
// only a reconnect clears, a server failure, and an HTTP 4xx or 5xx from the
// gateway. Manage Banks shows the bank as the server left it after any of them.
const refusals: Array<{
  name: string;
  refuse: (observer: Observer) => void;
  toast: string;
}> = [
  {
    name: "the login refusal",
    refuse: refuseLoginRequired,
    toast: RECONNECT,
  },
  {
    name: "a 500 GraphQL error",
    refuse: refuseServerFailure,
    toast: TRY_AGAIN,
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
    toast: TRY_AGAIN,
  })),
];

/** The one toast the page raised, after it was raised. */
async function shownToast() {
  await waitFor(() => expect(mockToast).toHaveBeenCalledTimes(1));
  return mockToast.mock.calls[0][0] as {
    title: string;
    description: string;
    variant?: string;
    duration?: number;
    action?: { label: string; onClick: () => void };
  };
}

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
    async ({ refuse, toast }) => {
      const user = userEvent.setup();
      const { itemReads, router } = await mountSettings(
        [bank("pitem_a", "Synthetic Bank")],
        (_itemId, observer, server) => {
          server.items = server.items.map(needsLogin);
          refuse(observer);
        },
      );

      await user.click(screen.getByRole("button", { name: "Sync" }));
      expect(await shownToast()).toEqual(
        expect.objectContaining({ variant: "destructive", description: toast }),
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
      // One read on load, one after the refusal, and one when the connections
      // page opens (w31-routine/757), which shows the refreshed list meanwhile.
      expect(itemReads).toHaveLength(3);
    },
  );

  it("tells the user to reconnect a bank whose login expired, and the toast opens Manage Banks", async () => {
    const user = userEvent.setup();
    const { router } = await mountSettings(
      [bank("pitem_a", "Synthetic Bank")],
      (_itemId, observer, server) => {
        server.items = server.items.map(needsLogin);
        refuseLoginRequired(observer);
      },
    );

    await user.click(screen.getByRole("button", { name: "Sync" }));
    const { action } = await shownToast();
    expect(action?.label).toBe("Manage Banks");

    await act(async () => action!.onClick());
    expect(
      await screen.findByRole("button", { name: "Reconnect Bank" }),
    ).toBeEnabled();
    expect(router.state.location.pathname).toBe(
      `/ledger/${ledgerId}/plaid-connections`,
    );
  });

  it("offers no Manage Banks action when a retry may help", async () => {
    const user = userEvent.setup();
    await mountSettings([bank("pitem_a", "Synthetic Bank")], (_id, observer) =>
      refuseServerFailure(observer),
    );

    await user.click(screen.getByRole("button", { name: "Sync" }));
    const shown = await shownToast();
    expect(shown.description).toBe(TRY_AGAIN);
    expect(shown.action).toBeUndefined();
  });

  it("tells the user to reconnect when one bank's login expired and another bank failed otherwise", async () => {
    const user = userEvent.setup();
    await mountSettings(
      [bank("pitem_a", "Failing Bank"), bank("pitem_b", "Expired Bank")],
      (itemId, observer, server) => {
        if (itemId === "pitem_a") {
          refuseServerFailure(observer);
          return;
        }
        server.items = server.items.map((item) =>
          item.id === itemId ? needsLogin(item) : item,
        );
        refuseLoginRequired(observer);
      },
    );

    await user.click(screen.getByRole("button", { name: "Sync" }));
    expect((await shownToast()).description).toBe(RECONNECT);
  });

  it("sends the user of a bank that no sign-in can mend to Manage Banks, which offers none", async () => {
    const user = userEvent.setup();
    await mountSettings(
      [bank("pitem_a", "Expired Bank"), bank("pitem_b", "Ended Bank")],
      (itemId, observer, server) => {
        const isExpired = itemId === "pitem_a";
        server.items = server.items.map((item) =>
          item.id === itemId ? (isExpired ? needsLogin : ended)(item) : item,
        );
        (isExpired ? refuseLoginRequired : refuseEnded)(observer);
      },
    );

    await user.click(screen.getByRole("button", { name: "Sync" }));
    const { action, title, description } = await shownToast();
    // "1 bank cannot be synced" in the app: here the base form is taken.
    expect(title).toBe("1 banks cannot be synced");
    expect(description).toBe("This bank is no longer connected.");

    await act(async () => action!.onClick());
    const card = within(
      await screen.findByRole("group", { name: "Ended Bank" }),
    );
    expect(card.getByText("Disabled")).toBeInTheDocument();
    expect(
      card.getByText("Disconnect the bank and connect it again."),
    ).toBeInTheDocument();
    expect(card.queryByRole("button", { name: "Reconnect Bank" })).toBeNull();
    expect(card.getByRole("button", { name: "Disconnect" })).toBeEnabled();
  });

  it("says of a bank that only Plaid can mend that it cannot be synced and why, and asks for nothing (w31-routine/773)", async () => {
    const WHY =
      "Plaid, which connects this bank, cannot read what the bank sends, so no new transactions come in.";
    const KEEP = `${WHY} There is nothing for you to do.`;
    const user = userEvent.setup();
    const { itemReads } = await mountSettings(
      [bank("pitem_a", "Example Bank")],
      (_itemId, observer, server) => {
        server.items = server.items.map((item) => ({
          ...item,
          status: "disabled",
          errorMessage: KEEP,
        }));
        observer.next({
          errors: [
            new GraphQLError(WHY, {
              extensions: {
                code: "BAD_USER_INPUT",
                reasonCode: "BANK_CONNECTION_ENDED",
              },
            }),
          ],
        });
        observer.complete();
      },
    );

    await user.click(screen.getByRole("button", { name: "Sync" }));
    expect(await shownToast()).toMatchObject({
      title: "1 banks cannot be synced",
      description: WHY,
      action: { label: "Manage Banks" },
    });
    await waitFor(() => expect(itemReads).toHaveLength(2));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Sync" })).toBeEnabled(),
    );

    // The next Sync leaves the bank out, and says the same of it.
    mockToast.mockClear();
    await user.click(screen.getByRole("button", { name: "Sync" }));
    await waitFor(() => expect(mockToast).toHaveBeenCalledTimes(2));
    expect(mockToast.mock.calls.map(([{ title }]) => title)).toEqual([
      "Sync Complete",
      "1 banks cannot be synced",
    ]);

    await openManageBanks();
    const card = within(screen.getByRole("group", { name: "Example Bank" }));
    expect(card.getByText("Disabled")).toBeInTheDocument();
    expect(card.getByText(KEEP)).toBeInTheDocument();
    expect(card.queryByRole("button", { name: "Reconnect Bank" })).toBeNull();
    expect(card.getByRole("button", { name: "Disconnect" })).toBeEnabled();
  });

  it("says what an unreadable bank link means, and the toast opens Manage Banks, where Disconnect is", async () => {
    const user = userEvent.setup();
    const { router } = await mountSettings(
      [bank("pitem_a", "Synthetic Bank")],
      (_itemId, observer) => refuseUnreadable(observer),
    );

    await user.click(screen.getByRole("button", { name: "Sync" }));
    const { action, ...shown } = await shownToast();
    expect(shown).toEqual({
      title: "Error",
      description: UNREADABLE,
      variant: "destructive",
      duration: 30_000,
    });
    expect(action?.label).toBe("Manage Banks");

    await act(async () => action!.onClick());
    expect(
      await screen.findByRole("button", { name: "Disconnect" }),
    ).toBeEnabled();
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(
      `/ledger/${ledgerId}/plaid-connections`,
    );
  });

  it.each([
    ["failed otherwise", refuseServerFailure],
    ["has an expired login", refuseLoginRequired],
  ])(
    "says a bank link is unreadable when another bank, answered first, %s",
    async (_case, refuseFirst) => {
      const user = userEvent.setup();
      await mountSettings(
        [bank("pitem_a", "Other Bank"), bank("pitem_b", "Unreadable Bank")],
        (itemId, observer) =>
          itemId === "pitem_a"
            ? refuseFirst(observer)
            : refuseUnreadable(observer),
      );

      await user.click(screen.getByRole("button", { name: "Sync" }));
      expect((await shownToast()).description).toBe(UNREADABLE);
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
          refuseLoginRequired(observer);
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
