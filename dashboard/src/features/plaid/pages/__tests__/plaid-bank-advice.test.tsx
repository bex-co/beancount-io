import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GetPlaidItemsQuery } from "@/graphql/definitions";
import { pressBack, renderAfterJournal } from "@/test/render-after-journal";
import { PlaidConnectionsPage } from "../plaid-connections";
import { PlaidSettingsPage } from "../plaid-settings";

/**
 * w31-routine/774: a user who connected a bank again was told to unlink it, which
 * deletes what still waits for review, and a Reconnect that Plaid no longer supports
 * went on being offered. The real pages, hooks and router run on a stand-in server.
 */

interface Said {
  text: string;
  duration: number;
  action?: { label: string; onClick: () => void };
}
const { said, toast, plaid } = vi.hoisted(() => {
  const said: Said[] = [];
  const show = (
    title: string,
    {
      description = "",
      ...rest
    }: { description?: string } & Omit<Said, "text">,
  ) => void said.push({ text: `${title}: ${description}`, ...rest });
  return {
    said,
    toast: { error: show, success: show, info: show },
    /** Plaid's window, once a button has opened it. */
    plaid: {} as {
      finish?: (token: string, metadata: object) => void;
      exit?: (error: object | null) => void;
      token?: string;
    },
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
    onSuccess: (token: string, metadata: object) => void;
    onExit: (error: object | null) => void;
  }) => ({
    open: () => {
      plaid.token = config.token;
      plaid.finish = config.onSuccess;
      plaid.exit = config.onExit;
    },
    ready: Boolean(config.token),
    error: null,
  }),
}));

type Bank = GetPlaidItemsQuery["getPlaidItems"][number];
const bank = (name: string, fields: Partial<Bank> = {}): Bank => ({
  __typename: "PlaidItemType",
  id: `pitm_${name.split(" ")[0]}`,
  institutionName: name,
  status: "active",
  errorMessage: null,
  createdAt: "2026-10-15T00:00:00Z",
  lastSync: null,
  ...fields,
});
const LOCKED_OUT = { status: "requires_reauth", errorMessage: "Plaid's words" };
const WARNED = { errorMessage: "This bank still syncs, but its access ends." };
const OVER = { status: "disabled", errorMessage: "The server's remedy." };

/** What the server holds, and what the page was given when it opened. */
let banks: Bank[];
let refusal: { message: string; extensions: object } | undefined;
let asked: string[];
let client: ApolloClient;
const reveal = vi.mocked(Element.prototype.scrollIntoView);

const linkToken = (linkToken: string) => ({
  __typename: "PlaidLinkTokenResponse",
  linkToken,
});
const answers: Record<string, () => object> = {
  GetPlaidItems: () => ({ getPlaidItems: banks }),
  GetPlaidAccounts: () => ({ getPlaidAccounts: [] }),
  GetPlaidAccountsForLedger: () => ({ getPlaidAccountsForLedger: [] }),
  GetUnsyncedPlaidTransactions: () => ({ getUnsyncedPlaidTransactions: [] }),
  CreatePlaidLinkToken: () => ({ createPlaidLinkToken: linkToken("new") }),
  CreatePlaidUpdateModeLinkToken: () => ({
    createPlaidUpdateModeLinkToken: linkToken("update"),
  }),
};
/** What connects a bank, or opens Reconnect. */
const REFUSED = /^(Exchange|CreatePlaidUpdateMode)/;

const open = async (page: "plaid-connections" | "link") => {
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName = "" }) =>
        new Observable((observer) => {
          asked.push(operationName);
          observer.next(
            refusal && REFUSED.test(operationName)
              ? { errors: [refusal] }
              : { data: answers[operationName]() },
          );
          observer.complete();
        }),
    ),
  });
  await renderAfterJournal(
    {
      path: `/ledger/$ledgerOwner/$ledgerName/${page}`,
      component: page === "link" ? PlaidSettingsPage : PlaidConnectionsPage,
    },
    `/ledger/alice/books/${page}`,
    (router) => <ApolloProvider client={client}>{router}</ApolloProvider>,
  );
};
const button = (name: string) => screen.getByRole("button", { name });
const card = (name: string) => screen.findByRole("group", { name });

/** A locked button loses the focus in a browser. jsdom leaves it there. */
const loseFocus = () => {
  const field = document.body.appendChild(document.createElement("input"));
  field.focus();
  field.remove();
};
const press = async (name: string) => {
  const pressed = await screen.findByRole("button", { name });
  pressed.focus();
  fireEvent.click(pressed);
  loseFocus();
  await waitFor(() => expect(plaid.finish).toBeDefined());
};
/** The user signs in to the bank in Plaid's window. */
const connect = async (name = "Connect Another Bank") => {
  await press(name);
  await act(async () =>
    plaid.finish!("public-token", {
      institution: { institution_id: "ins_1", name: "Home Bank" },
    }),
  );
  await waitFor(() => expect(said).toHaveLength(1));
};
/** Presses the button on the message. The toaster remembers what had the focus
 * before, and in a browser gives it back also against a focus set meanwhile. */
const pressOnMessage = async () => {
  const before = document.activeElement as HTMLElement;
  const pressed = document.body.appendChild(document.createElement("button"));
  pressed.onblur = ({ relatedTarget }) =>
    relatedTarget ? queueMicrotask(() => before.focus()) : before.focus();
  pressed.focus();
  await act(async () => said[0].action!.onClick());
  pressed.remove();
};
const connectedAlready = (reasonCode: string) => ({
  message: "Institution conflict: the server's words",
  extensions: {
    code: "CONFLICT",
    resource: "Institution",
    reasonCode,
    hint: "the server's hint",
    bankId: "pitm_Home",
    institutionName: "Home Bank",
  },
});

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  refusal = undefined;
  asked = [];
  said.length = 0;
  plaid.finish = plaid.exit = plaid.token = undefined;
  reveal.mockClear();
});
afterEach(() => {
  client.stop();
  vi.restoreAllMocks();
});

const RECONNECT =
  "Connection Already Exists: Home Bank is already connected, but needs a new sign-in. Reconnect it and select the same accounts: one that you leave out is deleted here, with its mapping and its transactions waiting for review.";
const ALREADY_THERE =
  "Connection Already Exists: Home Bank is already connected to this ledger. To add or remove accounts, choose Manage accounts on its card.";
const ENDED =
  "Connection Already Exists: Home Bank is already connected, but no new transactions come in, and a new sign-in does not change that. Its card says what you can do.";

describe("a bank that is connected already", () => {
  it.each([
    ["needs a new sign-in", LOCKED_OUT],
    ["is warned", WARNED],
  ])("is reconnected from the message when it %s", async (_, state) => {
    banks = [bank("Card Bank"), bank("Home Bank")];
    await open("plaid-connections");
    await card("Home Bank");
    // The page does not know it yet, and the server does.
    banks = [bank("Card Bank"), bank("Home Bank", state)];
    refusal = connectedAlready("BANK_LOGIN_REQUIRED");

    await connect();

    expect(said[0].text).toBe(RECONNECT);
    expect(said[0].duration).toBeGreaterThanOrEqual(10_000);
    expect(said[0].action?.label).toBe("Reconnect Bank");
    const home = within(await card("Home Bank"));
    expect(
      await home.findByRole("button", { name: "Reconnect Bank" }),
    ).toBeEnabled();
    await waitFor(() => expect(button("Connect Another Bank")).toHaveFocus());
    expect(reveal).not.toHaveBeenCalled();

    refusal = undefined;
    plaid.finish = undefined;
    await pressOnMessage();

    expect(reveal.mock.contexts).toEqual([await card("Home Bank")]);
    await waitFor(() => expect(plaid.token).toBe("update"));
    expect(
      asked.filter((name) => name === "CreatePlaidUpdateModeLinkToken"),
    ).toHaveLength(1);
    loseFocus();
    act(() => plaid.exit!(null));
    await waitFor(() =>
      expect(
        home.getByRole("button", { name: "Reconnect Bank" }),
      ).toHaveFocus(),
    );
    expect(said).toHaveLength(1);
  });

  it.each([
    ["works", {}, "BANK_ALREADY_CONNECTED", ALREADY_THERE],
    ["is past any sign-in", OVER, "BANK_CONNECTION_ENDED", ENDED],
  ])("is shown from the message when it %s", async (_, state, why, text) => {
    banks = [bank("Card Bank"), bank("Home Bank", state)];
    refusal = connectedAlready(why);
    await open("plaid-connections");

    await connect();

    expect(said[0].text).toBe(text);
    expect(said[0].action?.label).toBe("Show bank");
    await pressOnMessage();
    const home = await card("Home Bank");
    expect(within(home).getByText("Home Bank")).toHaveFocus();
    expect(reveal.mock.contexts).toEqual([home]);
    expect(asked).not.toContain("CreatePlaidUpdateModeLinkToken");
  });

  it("is led to also once the page was left", async () => {
    banks = [bank("Home Bank", LOCKED_OUT)];
    refusal = connectedAlready("BANK_LOGIN_REQUIRED");
    await open("plaid-connections");
    await connect();
    pressBack();
    await screen.findByRole("heading", { name: "Journal" });

    await pressOnMessage();

    expect(
      within(await card("Home Bank")).getByRole("button", {
        name: "Reconnect Bank",
      }),
    ).toBeEnabled();
  });

  it("is led to from Get Started, when it was connected elsewhere meanwhile", async () => {
    banks = [];
    await open("link");
    await screen.findByRole("button", { name: "Get Started" });
    banks = [bank("Home Bank", LOCKED_OUT)];
    refusal = connectedAlready("BANK_LOGIN_REQUIRED");

    await connect("Get Started");

    expect(said[0].text).toBe(RECONNECT);
    expect(said[0].action?.label).toBe("Show bank");
    const manage = await screen.findByRole("link", { name: "Manage Banks" });
    expect(manage).toHaveFocus();
    await pressOnMessage();
    await waitFor(() =>
      expect(window.location.pathname).toBe(
        "/ledger/alice/books/plaid-connections",
      ),
    );
  });

  // It names the bank only, and says to unlink it. Each is deployed on its own.
  it("gets no such advice from an API that predates this", async () => {
    banks = [bank("Home Bank", LOCKED_OUT)];
    refusal = {
      message:
        "Institution conflict: You already have an active connection to Home Bank. Please unlink the existing connection before creating a new one.",
      extensions: { code: "CONFLICT", resource: "Institution" },
    };
    await open("plaid-connections");

    await connect();

    expect(said[0].text).toBe(ALREADY_THERE);
    expect(said[0].action).toBeUndefined();
  });
});

describe("a Reconnect that Plaid no longer supports", () => {
  const ADVICE =
    /no longer supports a new sign-in for this connection.*may still accept a new connection: import the transactions that you want to keep, then disconnect.*Disconnecting deletes its account mappings and the transactions still waiting for review\./;
  const IN_WINDOW = {
    error_type: "INSTITUTION_ERROR",
    error_code: "INSTITUTION_NO_LONGER_SUPPORTED",
    error_message: "this institution is no longer supported",
    display_message: "This financial institution is no longer supported.",
  };
  const BY_SERVER = {
    message: "Plaid no longer supports a new sign-in.",
    extensions: {
      code: "BAD_USER_INPUT",
      reasonCode: "BANK_CONNECTION_ENDED",
      errorCode: "INSTITUTION_NO_LONGER_SUPPORTED",
    },
  };
  const reconnectIn = async (home: HTMLElement) => {
    const reconnect = within(home).getByRole("button", {
      name: "Reconnect Bank",
    });
    reconnect.focus();
    fireEvent.click(reconnect);
    loseFocus();
  };

  it.each([
    ["in Plaid's window", "needs the sign-in", LOCKED_OUT, "Disabled"],
    ["in Plaid's window", "is warned", WARNED, "Active"],
    ["before it opens", "needs the sign-in", LOCKED_OUT, "Disabled"],
  ])(
    "%s says what is left to do with a bank that %s",
    async (where, _, state, badge) => {
      const inWindow = where === "in Plaid's window";
      banks = [bank("Home Bank", state), bank("Card Bank", LOCKED_OUT)];
      if (!inWindow) refusal = BY_SERVER;
      await open("plaid-connections");
      const home = await card("Home Bank");
      expect(home).not.toHaveTextContent(ADVICE);

      await reconnectIn(home);
      if (inWindow) {
        await waitFor(() => expect(plaid.exit).toBeDefined());
        act(() => plaid.exit!(IN_WINDOW));
      }

      await waitFor(() => expect(home).toHaveTextContent(ADVICE));
      expect(home).not.toHaveTextContent(state.errorMessage);
      expect(within(home).getByText(badge)).toBeInTheDocument();
      expect(
        within(home).queryByRole("button", { name: "Reconnect Bank" }),
      ).toBeNull();
      expect(
        within(home).getByRole("button", { name: "Disconnect" }),
      ).toBeEnabled();
      expect(within(home).getByText("Home Bank")).toHaveFocus();
      expect(said.map(({ text }) => text)).toEqual([
        `Reconnection Failed: ${inWindow ? IN_WINDOW.error_message : BY_SERVER.message}`,
      ]);
      // Another bank is not concerned.
      expect(
        within(await card("Card Bank")).getByRole("button", {
          name: "Reconnect Bank",
        }),
      ).toBeEnabled();
    },
  );

  it.each([
    ["closes the window", null, []],
    [
      "meets another error there",
      { ...IN_WINDOW, error_code: "INSTITUTION_DOWN", error_message: "down" },
      ["Reconnection Cancelled: down"],
    ],
  ])("is not what it says when the user %s", async (_, error, expected) => {
    banks = [bank("Home Bank", LOCKED_OUT)];
    await open("plaid-connections");
    const home = await card("Home Bank");

    await reconnectIn(home);
    await waitFor(() => expect(plaid.exit).toBeDefined());
    act(() => plaid.exit!(error));

    await waitFor(() => expect(button("Reconnect Bank")).toHaveFocus());
    expect(home).not.toHaveTextContent(ADVICE);
    expect(said.map(({ text }) => text)).toEqual(expected);
  });
});
