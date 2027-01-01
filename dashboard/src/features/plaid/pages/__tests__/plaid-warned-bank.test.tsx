import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GraphQLError } from "graphql";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GetPlaidItemsQuery } from "@/graphql/definitions";
import { renderAfterJournal } from "@/test/render-after-journal";
import { PlaidConnectionsPage } from "../plaid-connections";

/**
 * w31-routine/755. Plaid warns seven days before access to a bank ends. Until
 * then the server keeps the bank `active` and syncs it, and gives the warning
 * as its message: the only one that an active bank has.
 */

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ authStatus: "signed-in", isAdmin: true }),
}));
vi.mock("@/common/apollo/client", () => ({ getClient: vi.fn() }));
// The bank's own window, in which the user signs in at once.
vi.mock("react-plaid-link", () => ({
  usePlaidLink: (config: {
    token: string | null;
    onSuccess: (publicToken: string) => void;
  }) => ({
    open: () => config.onSuccess("public"),
    ready: Boolean(config.token),
    error: null,
  }),
}));

type Bank = GetPlaidItemsQuery["getPlaidItems"][number];

const SERVERS_WORDS =
  "This bank still syncs, but its access ends on 2027-01-07 (UTC).";
const WARNING =
  "This bank still syncs, but its access ends soon. Reconnect it now to keep new transactions coming in.";

/** What the server says of a bank that no sign-in can mend (w31-routine/772). */
const REMEDY =
  "This bank is no longer connected. Disconnect the bank and connect it again.";
const ENDED = new GraphQLError("This bank is no longer connected.", {
  extensions: { code: "BAD_USER_INPUT", reasonCode: "BANK_CONNECTION_ENDED" },
});

let client: ApolloClient | undefined;
afterEach(() => {
  client?.stop();
  vi.clearAllMocks();
});

/** Manage Banks with one bank. The server drops the warning with the last call
 * of Reconnect, or refuses the first one: the connection has `ended`. */
async function open(
  status: Bank["status"],
  errorMessage: Bank["errorMessage"],
  { ended = false } = {},
) {
  const bank: Bank = {
    __typename: "PlaidItemType",
    id: "pitem_home",
    institutionName: "Home Bank",
    status,
    errorMessage,
    createdAt: "2026-10-01T00:00:00Z",
    lastSync: null,
  };
  const asked: string[] = [];
  const answers: Record<string, () => object> = {
    GetPlaidItems: () => ({ getPlaidItems: [{ ...bank }] }),
    GetPlaidAccounts: () => ({ getPlaidAccounts: [] }),
    CreatePlaidUpdateModeLinkToken: () => ({
      createPlaidUpdateModeLinkToken: {
        __typename: "PlaidLinkToken",
        linkToken: "link",
      },
    }),
    RefreshPlaidItemStatus: () => ({
      refreshPlaidItemStatus: {
        __typename: bank.__typename,
        id: bank.id,
        status: bank.status,
        errorCode: "PENDING_DISCONNECT",
        errorMessage: bank.errorMessage,
      },
    }),
    ReconcilePlaidAccounts: () => {
      bank.errorMessage = null;
      return {
        reconcilePlaidAccounts: {
          __typename: "PlaidAccountReconcileResult",
          success: true,
          addedCount: 0,
          removedCount: 0,
        },
      };
    },
  };
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName }) =>
        new Observable((observer) => {
          asked.push(operationName!);
          setTimeout(() => {
            if (ended && operationName === "CreatePlaidUpdateModeLinkToken") {
              Object.assign(bank, { status: "disabled", errorMessage: REMEDY });
              observer.next({ errors: [ENDED] });
            } else observer.next({ data: answers[operationName!]() });
            observer.complete();
          }, 0);
        }),
    ),
  });
  const page = "/ledger/$ledgerOwner/$ledgerName/plaid-connections";
  const apollo = client;
  await renderAfterJournal(
    { path: page, component: PlaidConnectionsPage },
    "/ledger/alice/books/plaid-connections",
    (router) => <ApolloProvider client={apollo}>{router}</ApolloProvider>,
  );
  const card = await screen.findByRole("group", { name: "Home Bank" });
  const reconnect = () =>
    within(card).queryByRole("button", { name: "Reconnect Bank" });
  return { asked, card, reconnect };
}

describe("the card of a bank", () => {
  it("says that a warned bank still works and offers to reconnect it", async () => {
    const { card, reconnect } = await open("active", SERVERS_WORDS);

    expect(card).toHaveTextContent(WARNING);
    expect(card).not.toHaveTextContent("2027-01-07");
    expect(within(card).getByText("Active")).toBeInTheDocument();
    expect(reconnect()).toBeEnabled();
    expect(
      within(card).getByRole("button", { name: "Manage accounts" }),
    ).toBeEnabled();
  });

  it("asks no more once the bank was reconnected, and the focus is on its name", async () => {
    const { asked, card, reconnect } = await open("active", SERVERS_WORDS);

    await userEvent.click(reconnect()!);

    await waitFor(() => expect(card).not.toHaveTextContent(WARNING));
    expect(asked).toContain("ReconcilePlaidAccounts");
    expect(reconnect()).not.toBeInTheDocument();
    expect(within(card).getByText("Home Bank")).toHaveFocus();
  });

  it("asks nothing of a bank without a warning", async () => {
    const { card, reconnect } = await open("active", null);

    expect(reconnect()).not.toBeInTheDocument();
    expect(card).not.toHaveTextContent(WARNING);
  });

  it("keeps Plaid's words for a bank whose sign-in has failed", async () => {
    const { card, reconnect } = await open("requires_reauth", "Plaid's words");

    expect(card).toHaveTextContent("Plaid's words");
    expect(card).not.toHaveTextContent(WARNING);
    expect(within(card).getByText("Reauth Required")).toBeInTheDocument();
    expect(reconnect()).toBeEnabled();
  });

  it("offers no sign-in for a bank that none can mend, and says what can", async () => {
    const { card, reconnect } = await open("disabled", REMEDY);

    expect(within(card).getByText("Disabled")).toBeInTheDocument();
    expect(card).toHaveTextContent(REMEDY);
    expect(reconnect()).not.toBeInTheDocument();
    expect(
      within(card).getByRole("button", { name: "Disconnect" }),
    ).toBeEnabled();
    const manage = within(card).getByRole("button", {
      name: "Manage accounts",
    });
    expect(manage).toBeDisabled();
    await userEvent.hover(manage.parentElement!);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText("Reconnect this bank first")).toBeNull();
  });

  it("says so as soon as Reconnect finds it out", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { card, reconnect } = await open("requires_reauth", "Plaid's words", {
      ended: true,
    });

    await userEvent.click(reconnect()!);

    await waitFor(() => expect(card).toHaveTextContent(REMEDY));
    expect(toast.error).toHaveBeenCalledExactlyOnceWith("Reconnection Failed", {
      description: ENDED.message,
      duration: 6000,
    });
    expect(reconnect()).not.toBeInTheDocument();
    expect(within(card).getByText("Home Bank")).toHaveFocus();
  });
});
