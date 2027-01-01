import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GetPlaidItemsQuery } from "@/graphql/definitions";
import { renderAfterJournal } from "@/test/render-after-journal";
import { PlaidConnectionsPage } from "../plaid-connections";

/**
 * w31-routine/753. The server syncs a bank that was reconnected by the time it
 * answers `ReconcilePlaidAccounts`, the last call of Reconnect. The card shows
 * what that brought only if it reads the bank after that answer.
 */

const { toasts, toast } = vi.hoisted(() => {
  const toasts: string[] = [];
  const show = (title: string) => void toasts.push(title);
  return { toasts, toast: { error: show, success: show, info: show } };
});
vi.mock("sonner", () => ({ toast }));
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
const sync = (
  status: string,
  transactionsAdded: number,
  timestamp = new Date().toISOString(),
): Bank["lastSync"] => ({
  __typename: "PlaidLastSync",
  status,
  timestamp,
  transactionsAdded,
  errorMessage: status === "failed" ? "fixture" : null,
});
const LONG_AGO = "2026-10-15T00:00:00Z";

let client: ApolloClient | undefined;
afterEach(() => {
  client?.stop();
  toasts.length = 0;
});

/** Reconnects a bank whose card says `said`. Its sync, which ends with the last
 * call, leaves `last`. */
async function reconnect(
  last: Bank["lastSync"],
  before = sync("failed", 0, LONG_AGO),
  said = "Failed",
) {
  const bank: Bank = {
    __typename: "PlaidItemType",
    id: "pitem_home",
    institutionName: "Home Bank",
    status: "requires_reauth",
    errorMessage: null,
    createdAt: "2026-10-01T00:00:00Z",
    lastSync: before,
  };
  const answers: Record<string, () => object> = {
    GetPlaidItems: () => ({ getPlaidItems: [{ ...bank }] }),
    GetPlaidAccounts: () => ({ getPlaidAccounts: [] }),
    CreatePlaidUpdateModeLinkToken: () => ({
      createPlaidUpdateModeLinkToken: {
        __typename: "PlaidLinkToken",
        linkToken: "link",
      },
    }),
    RefreshPlaidItemStatus: () => {
      bank.status = "active";
      const { __typename, id, status } = bank;
      return {
        refreshPlaidItemStatus: {
          __typename,
          id,
          status,
          errorCode: null,
          errorMessage: null,
        },
      };
    },
    ReconcilePlaidAccounts: () => {
      bank.lastSync = last;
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
          const syncs = operationName === "ReconcilePlaidAccounts";
          setTimeout(
            () => {
              observer.next({ data: answers[operationName]() });
              observer.complete();
            },
            syncs ? 50 : 0,
          );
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
  const button = await screen.findByRole("button", { name: "Reconnect Bank" });
  const card = screen.getByRole("group", { name: "Home Bank" });
  expect(card).toHaveTextContent(said);
  fireEvent.click(button);
  await waitFor(() => expect(button).not.toBeInTheDocument());
  return card;
}

describe("the card of a bank that was reconnected", () => {
  it("shows how many transactions came in", async () => {
    const card = await reconnect(sync("success", 12));
    await waitFor(() => expect(card).toHaveTextContent("12 transactions"));
    expect(card).not.toHaveTextContent("Failed");
    expect(toasts).toEqual(["Bank Reconnected"]);
  });

  it("says nothing wrong when none did", async () => {
    const card = await reconnect(sync("success", 0));
    await waitFor(() => expect(card).toHaveTextContent("0 transactions"));
    expect(card).not.toHaveTextContent("Failed");
    expect(toasts).toEqual(["Bank Reconnected"]);
  });

  it("shows that the sync failed", async () => {
    const card = await reconnect(
      sync("failed", 0),
      sync("success", 3, LONG_AGO),
      "3 transactions",
    );
    await waitFor(() => expect(card).toHaveTextContent("Failed"));
    expect(card).not.toHaveTextContent("3 transactions");
    expect(toasts).toEqual(["Bank Reconnected"]);
  });
});
