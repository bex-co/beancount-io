import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { GraphQLError } from "graphql";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pressBack, renderAfterJournal } from "@/test/render-after-journal";
import { PlaidConnectionsPage } from "../plaid-connections";
import { PlaidSettingsPage } from "../plaid-settings";

/**
 * w31-routine/745: a bank that was connected. The page said so for a tenth of a
 * second and named no bank, and the new one was far below the screen. The real
 * pages, hooks and router run on a stand-in server.
 */

const { toasts, toast, plaid } = vi.hoisted(() => {
  const toasts: { text: string; duration?: number }[] = [];
  const show = (
    title: string,
    options: { description?: string; duration?: number } = {},
  ) =>
    void toasts.push({
      text: `${title}: ${options.description}`,
      duration: options.duration,
    });
  return {
    toasts,
    toast: { error: show, success: show, info: show },
    /** Plaid's window, once a button has opened it. */
    plaid: {} as { finish?: (token: string) => void },
  };
});
vi.mock("sonner", () => ({ toast }));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ authStatus: "signed-in", isAdmin: true }),
}));
vi.mock("@/common/apollo/client", () => ({ getClient: vi.fn() }));
vi.mock("react-plaid-link", () => ({
  usePlaidLink: (config: {
    token: string;
    onSuccess: (token: string) => void;
  }) => ({
    open: () => void (plaid.finish = config.onSuccess),
    ready: Boolean(config.token),
    error: null,
  }),
}));

const bank = (institutionName: string) => ({
  __typename: "PlaidItemType",
  id: `pitem_${institutionName.split(" ")[0]}`,
  institutionName,
  status: "active",
  errorMessage: null,
  createdAt: "2026-10-15T00:00:00Z",
  lastSync: null,
});

/** The names of the banks the server holds. */
let banks: string[];
/** Requests whose answer waits, by operation. */
let waiting: Map<string, (refused?: "refused") => void>;
let held: Set<string>;
let client: ApolloClient;
const reveal = vi.mocked(Element.prototype.scrollIntoView);

const answers: Record<string, () => object> = {
  GetPlaidItems: () => ({ getPlaidItems: banks.map(bank) }),
  GetPlaidAccounts: () => ({ getPlaidAccounts: [] }),
  GetPlaidAccountsForLedger: () => ({ getPlaidAccountsForLedger: [] }),
  GetUnsyncedPlaidTransactions: () => ({ getUnsyncedPlaidTransactions: [] }),
  CreatePlaidLinkToken: () => ({
    createPlaidLinkToken: {
      __typename: "PlaidLinkTokenResponse",
      linkToken: "link-token",
    },
  }),
  ExchangePlaidPublicToken: () => {
    banks.push("New Bank");
    const { id, institutionName, status, __typename } = bank("New Bank");
    return {
      exchangePlaidPublicToken: { __typename, id, institutionName, status },
    };
  },
};

const open = async (page: "plaid-connections" | "link", ...names: string[]) => {
  banks = names;
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName }) =>
        new Observable((observer) => {
          const reply = (refused?: "refused") => {
            observer.next(
              refused
                ? { data: null, errors: [new GraphQLError("no")] }
                : { data: answers[operationName]() },
            );
            observer.complete();
          };
          if (held.has(operationName)) waiting.set(operationName, reply);
          else reply();
        }),
    ),
  });
  return renderAfterJournal(
    {
      path: `/ledger/$ledgerOwner/$ledgerName/${page}`,
      component: page === "link" ? PlaidSettingsPage : PlaidConnectionsPage,
    },
    `/ledger/alice/books/${page}`,
    (router) => <ApolloProvider client={client}>{router}</ApolloProvider>,
  );
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  waiting = new Map();
  held = new Set(["ExchangePlaidPublicToken"]);
  plaid.finish = undefined;
  toasts.length = 0;
  reveal.mockClear();
});
afterEach(() => {
  client.stop();
  vi.restoreAllMocks();
});

const settle = async (operation: string, refused?: "refused") => {
  await waitFor(() => expect(waiting.has(operation)).toBe(true));
  const reply = waiting.get(operation)!;
  waiting.delete(operation);
  await act(async () => reply(refused));
};
const button = (name: string) => screen.getByRole("button", { name });
/** Presses the button and finishes in Plaid's window. The server's answer
 * waits. */
const connect = async (name: string) => {
  const pressed = await screen.findByRole("button", { name });
  pressed.focus();
  fireEvent.click(pressed);
  // A locked button loses the focus in a browser. jsdom leaves it there, and
  // lets go only of what is removed.
  const field = document.body.appendChild(document.createElement("input"));
  field.focus();
  field.remove();
  expect(document.body).toHaveFocus();
  await waitFor(() => expect(plaid.finish).toBeDefined());
  await act(async () => void plaid.finish!("public-token"));
};
const expectSaidOnce = () => {
  expect(toasts.map(({ text }) => text)).toEqual([
    "Bank Connected: New Bank has been connected.",
  ]);
  expect(toasts[0].duration).toBeGreaterThanOrEqual(4000);
};

describe("Manage Banks", () => {
  it.each([
    ["another bank", ["Home Bank", "Card Bank"], "Connect Another Bank"],
    ["the first bank", [], "Connect Bank"],
  ])(
    "names %s, and leads to it once the list holds it",
    async (_, names, name) => {
      await open("plaid-connections", ...names);
      await connect(name);
      held.add("GetPlaidItems");
      await settle("ExchangePlaidPublicToken");
      expectSaidOnce();
      // Longer than the flow takes to be over.
      await act(() => new Promise((resolve) => setTimeout(resolve, 150)));
      expect(button(name)).toBeDisabled();
      expect(reveal).not.toHaveBeenCalled();

      await settle("GetPlaidItems");
      expect(screen.getByText("New Bank")).toHaveFocus();
      expect(reveal).toHaveBeenCalledOnce();
      expect(reveal.mock.contexts[0]).toBe(
        screen.getByRole("group", { name: "New Bank" }),
      );
      expect(button("Connect Another Bank")).toBeEnabled();
      expectSaidOnce();
    },
  );

  it("leads to it also when the list is read at once", async () => {
    await open("plaid-connections", "Home Bank");
    await connect("Connect Another Bank");
    await settle("ExchangePlaidPublicToken");
    await waitFor(() => expect(button("Connect Another Bank")).toBeEnabled());
    expect(screen.getByText("New Bank")).toHaveFocus();
    expect(reveal).toHaveBeenCalledOnce();
  });

  it("leaves the focus, and the page, where the reader has gone on", async () => {
    await open("plaid-connections", "Home Bank");
    await connect("Connect Another Bank");
    button("Disconnect").focus();
    await settle("ExchangePlaidPublicToken");
    await waitFor(() => expect(button("Connect Another Bank")).toBeEnabled());
    expect(screen.getByText("New Bank")).toBeInTheDocument();
    expect(button("Connect Another Bank")).not.toHaveFocus();
    expect(
      screen.getAllByRole("button", { name: "Disconnect" })[0],
    ).toHaveFocus();
    expect(reveal).not.toHaveBeenCalled();
    expectSaidOnce();
  });

  it("names it once the page was left, and holds it on the way back", async () => {
    await open("plaid-connections", "Home Bank");
    await connect("Connect Another Bank");
    pressBack();
    await screen.findByRole("heading", { name: "Journal" });
    await settle("ExchangePlaidPublicToken");
    expectSaidOnce();

    act(() => window.history.forward());
    expect(await screen.findByText("New Bank")).toBeInTheDocument();
    expectSaidOnce();
  });

  it("returns to the button when the list could not be read, and leads to the bank when it is", async () => {
    await open("plaid-connections", "Home Bank");
    await connect("Connect Another Bank");
    held.add("GetPlaidItems");
    await settle("ExchangePlaidPublicToken");
    await settle("GetPlaidItems", "refused");
    await waitFor(() => expect(button("Connect Another Bank")).toHaveFocus());
    expect(reveal).not.toHaveBeenCalled();

    void client.refetchQueries({ include: "active" });
    await settle("GetPlaidItems");
    expect(screen.getByText("New Bank")).toHaveFocus();
  });
});

describe("Get Started", () => {
  const manageBanks = () => screen.findByRole("link", { name: "Manage Banks" });

  it("names the first bank, and leads to the link to it", async () => {
    await open("link");
    await connect("Get Started");
    await settle("ExchangePlaidPublicToken");
    expect(await manageBanks()).toHaveFocus();
    expectSaidOnce();
  });

  it("leaves the focus where the reader has gone on", async () => {
    await open("link");
    await connect("Get Started");
    const elsewhere = document.body.appendChild(
      document.createElement("input"),
    );
    elsewhere.focus();
    await settle("ExchangePlaidPublicToken");
    await manageBanks();
    expect(elsewhere).toHaveFocus();
    elsewhere.remove();
  });

  it("does not take the focus on a later visit", async () => {
    await open("link", "Home Bank");
    await manageBanks();
    expect(document.body).toHaveFocus();
  });
});
