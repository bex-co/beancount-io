import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GraphQLError } from "graphql";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderAfterJournal } from "@/test/render-after-journal";
import { PlaidConnectionsPage } from "../plaid-connections";

/**
 * w31-routine/715, with the real page and hooks on a stand-in server. A
 * disconnected bank took the focus with it: the next Tab started again from the
 * top of the page.
 */

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ authStatus: "signed-in", isAdmin: true }),
}));
vi.mock("@/common/apollo/client", () => ({ getClient: vi.fn() }));
vi.mock("react-plaid-link", () => ({
  usePlaidLink: () => ({ open: vi.fn(), ready: false, error: null }),
}));

/** The disconnects under way, by bank; each waits for its answer. */
let waiting: Map<string, (refused?: "refused") => void>;
let client: ApolloClient;
let cases = 0;
const user = userEvent.setup();

beforeEach(() => {
  waiting = new Map();
  cases += 1;
});
afterEach(() => client.stop());

/** Opens the page with these banks. The server gives no id to a second bank, so
 * they are new ones in each case. */
const openPage = async (...names: string[]) => {
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName, variables }) =>
        new Observable((observer) => {
          const reply = (value: object) => {
            observer.next(value);
            observer.complete();
          };
          if (operationName === "GetPlaidItems")
            reply({
              data: {
                getPlaidItems: names.map((institutionName) => ({
                  __typename: "PlaidItemType",
                  id: `${cases}_${institutionName}`,
                  institutionName,
                  status: "active",
                  errorMessage: null,
                  createdAt: "2026-10-15T00:00:00Z",
                  lastSync: null,
                })),
              },
            });
          else if (operationName === "GetPlaidAccounts")
            reply({ data: { getPlaidAccounts: [] } });
          else if (operationName === "UnlinkPlaidItem")
            waiting.set(String(variables.itemId).split("_")[1], (refused) =>
              reply(
                refused
                  ? { data: null, errors: [new GraphQLError("no")] }
                  : { data: { unlinkPlaidItem: true } },
              ),
            );
        }),
    ),
  });
  await renderAfterJournal(
    {
      path: "/ledger/$ledgerOwner/$ledgerName/plaid-connections",
      component: PlaidConnectionsPage,
    },
    "/ledger/alice/books/plaid-connections",
    (router) => <ApolloProvider client={client}>{router}</ApolloProvider>,
  );
  await screen.findByRole("heading", { name: "Bank Connections" });
};

const bankName = (name: string) => screen.getByText(name);
const bank = (name: string) =>
  bankName(name).closest<HTMLElement>("[data-slot=card]")!;
const disconnectButton = (name: string) =>
  within(bank(name)).getByRole("button", { name: /^Disconnect/ });
/** Disconnects a bank the way a keyboard does. The answer waits. */
const disconnect = async (name: string) => {
  disconnectButton(name).focus();
  await user.keyboard("{Enter}");
  const dialog = within(await screen.findByRole("alertdialog"));
  dialog.getByRole("button", { name: "Disconnect" }).focus();
  await user.keyboard("{Enter}");
  await waitFor(() => expect(waiting.has(name)).toBe(true));
};
const settle = (name: string, refused?: "refused") =>
  act(async () => waiting.get(name)!(refused));
/** The dialog has closed, and has placed the focus. */
const closed = async () => {
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
};

it.each([
  ["the next bank", "Home", "Card"],
  ["the one before when it was the last", "Old", "Card"],
])("goes to %s, and waits on the bank meanwhile", async (_, name, next) => {
  await openPage("Home", "Card", "Old");
  await disconnect(name);
  await closed();
  expect(bank(name)).toHaveFocus();
  expect(bank(name)).toHaveAccessibleName(name);

  await settle(name);
  expect(screen.queryByText(name)).toBeNull();
  expect(bankName(next)).toHaveFocus();
  await user.tab();
  expect(
    within(bank(next)).getByRole("button", { name: "Manage accounts" }),
  ).toHaveFocus();
});

it("goes to the heading when no bank is left", async () => {
  await openPage("Home");
  await disconnect("Home");
  await closed();
  await settle("Home");
  expect(screen.getByText("No Banks Connected")).toBeVisible();
  expect(
    screen.getByRole("heading", { name: "Bank Connections" }),
  ).toHaveFocus();
});

it("goes to the next bank when the answer comes before the dialog has closed", async () => {
  await openPage("Home", "Card");
  await disconnect("Home");
  await settle("Home");
  await closed();
  expect(bankName("Card")).toHaveFocus();
});

it("returns to Disconnect when it was refused", async () => {
  await openPage("Home", "Card");
  await disconnect("Home");
  await closed();
  await settle("Home", "refused");
  expect(disconnectButton("Home")).toHaveFocus();
});

it.each([[undefined], ["refused" as const]])(
  "stays where the reader has moved it (%s)",
  async (refused) => {
    await openPage("Home", "Card", "Old");
    await disconnect("Home");
    await closed();
    disconnectButton("Old").focus();
    await settle("Home", refused);
    expect(disconnectButton("Old")).toHaveFocus();
  },
);

it("stays on a bank whose own disconnect is under way", async () => {
  await openPage("Home", "Card", "Old");
  await disconnect("Home");
  await closed();
  await disconnect("Card");
  await closed();
  await settle("Home");
  expect(bank("Card")).toHaveFocus();
  await settle("Card");
  expect(bankName("Old")).toHaveFocus();
});
