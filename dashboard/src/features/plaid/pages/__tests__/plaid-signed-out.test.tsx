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
import { GraphQLError } from "graphql";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authErrorLink } from "@/common/apollo/links/auth-error-link";
import { registerProtectedDraft } from "@/common/lib/auth/draft-session";
import { pressBack, renderAfterJournal } from "@/test/render-after-journal";
import { PlaidConnectionsPage } from "../plaid-connections";
import { PlaidSettingsPage } from "../plaid-settings";

/**
 * w31-routine/736: every button of Manage Banks and Bank Sync that asks the
 * server, with the real pages, hooks and router on a stand-in server. An ended
 * session was also called a failed action, the request to sign in was out of
 * view, and the locked button lost the focus.
 */

const { toasts, toast, hardNavigate, plaid } = vi.hoisted(() => {
  const toasts: string[] = [];
  const show = (
    title: string,
    { description }: { description?: string } = {},
  ) => void toasts.push(description ? `${title}: ${description}` : title);
  return {
    toasts,
    toast: { error: show, success: show, info: show },
    hardNavigate: vi.fn(),
    /** Plaid's window, once a button has opened it. */
    plaid: {} as {
      window?: {
        onSuccess: (token: string) => Promise<void>;
        onExit: (error: null) => void;
      };
    },
  };
});
vi.mock("sonner", () => ({ toast }));
vi.mock("@/common/lib/navigation/hard-navigate", () => ({ hardNavigate }));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ authStatus: "signed-in", isAdmin: true }),
}));
vi.mock("@/common/apollo/client", () => ({ getClient: vi.fn() }));
vi.mock("react-plaid-link", () => ({
  usePlaidLink: (config: { token: string } & typeof plaid.window) => ({
    open: () => void (plaid.window = config),
    ready: Boolean(config.token),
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
      aria-label="account"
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

const bank = (institutionName: string, status = "active") => ({
  __typename: "PlaidItemType",
  id: `pitem_${institutionName}`,
  institutionName,
  status,
  errorMessage: null,
  createdAt: "2026-10-15T00:00:00Z",
  lastSync: null,
});
const account = (accountName: string, ledgerAccount: string | null) => ({
  __typename: "PlaidAccountType",
  id: `pacc_${accountName}`,
  accountName,
  accountType: "depository",
  mask: null,
  ledgerAccount,
  currency: "USD",
  enabled: true,
});
const linkToken = {
  __typename: "PlaidLinkTokenResponse",
  linkToken: "link-token",
  expiration: "2026-12-31T00:00:00Z",
};

type Answer = "done" | "refused" | "signed out";
let accounts: Record<string, ReturnType<typeof account>[]>;
let unread: Set<string>;
/** The requests under way that a button has sent, by operation. */
let waiting: Map<string, ((answer: Answer) => void)[]>;
let client: ApolloClient;
const reveal = vi.mocked(Element.prototype.scrollIntoView);

const open = async (page: "plaid-connections" | "link") => {
  const reads: Record<string, (v: Record<string, unknown>) => object> = {
    GetPlaidItems: () => ({
      getPlaidItems: [
        bank("Home Bank"),
        bank("Card Bank", "requires_reauth"),
        bank("Empty Bank"),
      ],
    }),
    GetPlaidAccounts: ({ itemId }) => ({
      getPlaidAccounts: accounts[itemId as string],
    }),
    GetPlaidAccountsForLedger: () => ({ getPlaidAccountsForLedger: [] }),
    GetUnsyncedPlaidTransactions: () => ({
      getUnsyncedPlaidTransactions: ["Cafe", "Grocer"].map((name) => ({
        __typename: "PlaidTransactionType",
        id: `ptxn_${name}`,
        plaidAccountId: "pacc_Checking",
        transactionId: `plaid_${name}`,
        date: "2026-12-04",
        amount: "4.50",
        merchantName: name,
        name,
        isPending: false,
        accountName: "Checking",
        institutionName: "Home Bank",
        ledgerAccount: "Assets:Checking",
      })),
    }),
    GetCurrentUser: () => ({ userProfile: null }),
  };
  /** What a request that waits for `answer` gets when it is done. */
  const done: Record<string, object> = {
    CreatePlaidLinkToken: { createPlaidLinkToken: linkToken },
    CreatePlaidUpdateModeLinkToken: {
      createPlaidUpdateModeLinkToken: linkToken,
    },
    RefreshPlaidItemStatus: { refreshPlaidItemStatus: bank("Card Bank") },
    ReconcilePlaidAccounts: {
      reconcilePlaidAccounts: {
        __typename: "ReconcileAccountsResult",
        success: true,
        addedCount: 1,
        removedCount: 0,
      },
    },
    SuggestPlaidTransactionCategories: {
      suggestPlaidTransactionCategories: [],
    },
  };
  const server = new ApolloLink(
    ({ operationName, variables }) =>
      new Observable((observer) => {
        const reply = (answer: Answer, data?: object) => {
          observer.next(
            answer === "done"
              ? { data }
              : {
                  data: null,
                  errors: [
                    new GraphQLError("The server's own words", {
                      extensions: {
                        code:
                          answer === "refused"
                            ? "INTERNAL_SERVER_ERROR"
                            : "UNAUTHENTICATED",
                      },
                    }),
                  ],
                },
          );
          observer.complete();
        };
        const isUnread = unread.has(String(variables.itemId ?? operationName));
        if (reads[operationName] && !isUnread)
          reply("done", reads[operationName](variables));
        else
          waiting.set(operationName, [
            ...(waiting.get(operationName) ?? []),
            (answer) =>
              reply(
                answer,
                done[operationName] ?? reads[operationName]?.(variables),
              ),
          ]);
      }),
  );
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([authErrorLink, server]),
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

beforeEach(() => {
  // The token hooks log every refusal.
  vi.spyOn(console, "error").mockImplementation(() => {});
  accounts = {
    "pitem_Home Bank": [account("Checking", "Assets:Checking")],
    "pitem_Card Bank": [account("Card", "Liabilities:Card")],
    "pitem_Empty Bank": [],
  };
  unread = new Set();
  waiting = new Map();
  plaid.window = undefined;
  reveal.mockClear();
});
afterEach(() => {
  client.stop();
  toasts.length = 0;
  hardNavigate.mockClear();
  vi.restoreAllMocks();
});

/** A locked button loses the focus in a browser. jsdom leaves it there, and
 * lets go only of what is removed. */
const dropFocus = () => {
  const field = document.body.appendChild(document.createElement("input"));
  field.focus();
  field.remove();
  expect(document.body).toHaveFocus();
};
const press = async (button: HTMLElement) => {
  button.focus();
  await act(async () => fireEvent.click(button));
  const dialog = screen.queryByRole("alertdialog");
  if (dialog)
    await act(async () =>
      fireEvent.click(
        within(dialog).getByRole("button", { name: /^(Disconnect|Delete)$/ }),
      ),
    );
  else if (button.matches(":disabled")) dropFocus();
};
const settle = async (operation: string, answer: Answer) => {
  await waitFor(() => expect(waiting.has(operation)).toBe(true));
  const replies = waiting.get(operation)!;
  waiting.delete(operation);
  await act(async () => replies.forEach((reply) => reply(answer)));
};
const notices = () =>
  screen
    .getAllByRole("alert")
    .filter((alert) => within(alert).queryByRole("link", { name: "Sign In" }));
/** One notice was brought into view for this press, and nothing else was. */
const expectRevealedIn = (place: Element) => {
  expect(reveal).toHaveBeenCalledOnce();
  const shown = reveal.mock.contexts[0] as Element;
  expect(place).toContainElement(shown as HTMLElement);
  expect(notices().filter((notice) => shown.contains(notice))).toHaveLength(1);
};

describe("Manage Banks", () => {
  const card = (name: string) =>
    screen.getByText(name).closest<HTMLElement>("[data-slot=card]")!;
  const inBank = (name: string, button: string) => () =>
    within(card(name)).getByRole("button", { name: button });
  const connect = () =>
    screen.getByRole("button", { name: "Connect Another Bank" });
  /** Changes a mapping of the first bank, and does not save it. */
  const draft = () => {
    fireEvent.click(
      within(card("Home Bank")).getByRole("button", { name: "Edit" }),
    );
    fireEvent.change(screen.getByLabelText("account"), {
      target: { value: "Assets:Joint" },
    });
  };

  /** Each button: where its notice goes, its request, and what follows Plaid. */
  const ACTIONS = [
    {
      name: "Connect Another Bank",
      button: connect,
      place: () => connect().parentElement!.parentElement!,
      request: "CreatePlaidLinkToken",
      after: "ExchangePlaidPublicToken",
      failed: /^Connection Failed: /,
    },
    {
      name: "Reconnect Bank",
      button: inBank("Card Bank", "Reconnect Bank"),
      place: () => card("Card Bank"),
      request: "CreatePlaidUpdateModeLinkToken",
      after: "RefreshPlaidItemStatus",
      failed: /^(Reconnection|Status Update) Failed: /,
    },
    {
      name: "Manage accounts",
      button: inBank("Home Bank", "Manage accounts"),
      place: () => card("Home Bank"),
      request: "CreatePlaidUpdateModeLinkToken",
      after: "ReconcilePlaidAccounts",
      failed: /^Could not update accounts: /,
    },
    {
      name: "Add accounts",
      button: inBank("Empty Bank", "Add accounts"),
      place: () => card("Empty Bank"),
      request: "CreatePlaidUpdateModeLinkToken",
      after: "ReconcilePlaidAccounts",
      failed: /^Could not update accounts: /,
    },
    {
      name: "Disconnect",
      button: inBank("Card Bank", "Disconnect"),
      place: () => card("Card Bank"),
      request: "UnlinkPlaidItem",
      failed: /^Error: Failed to disconnect bank account\.$/,
    },
  ];
  const FLOWS = ACTIONS.flatMap(({ after, ...action }) =>
    after ? [{ ...action, after }] : [],
  );
  const finishPlaid = async () => {
    await waitFor(() => expect(plaid.window).toBeDefined());
    await act(async () => void plaid.window!.onSuccess("public-token"));
  };

  beforeEach(async () => {
    await open("plaid-connections");
    await screen.findByText("Card");
  });

  it.each(ACTIONS)(
    "$name only asks to sign in, beside it, when the session has ended",
    async ({ button, place, request }) => {
      draft();
      await press(button());
      await settle(request, "signed out");
      expect(toasts).toEqual([]);
      expectRevealedIn(place());
      await waitFor(() => expect(button()).toHaveFocus());
      expect(hardNavigate).not.toHaveBeenCalled();
      // The draft is still there to be saved after that.
      expect(screen.getByLabelText("account")).toHaveValue("Assets:Joint");
    },
  );

  it.each(ACTIONS)(
    "$name keeps the message of another failure, and its focus",
    async ({ button, request, failed }) => {
      draft();
      await press(button());
      await settle(request, "refused");
      expect(toasts).toEqual([expect.stringMatching(failed)]);
      expect(reveal).not.toHaveBeenCalled();
      await waitFor(() => expect(button()).toHaveFocus());
    },
  );

  it.each(FLOWS)(
    "$name only asks to sign in when the session has ended in Plaid's window",
    async ({ button, place, request, after }) => {
      draft();
      await press(button());
      await settle(request, "done");
      await finishPlaid();
      await settle(after, "signed out");
      expect(toasts).toEqual([]);
      expectRevealedIn(place());
      await waitFor(() => expect(button()).toHaveFocus());
    },
  );

  it.each(FLOWS)(
    "$name has the focus again when Plaid's window was closed",
    async ({ button, request }) => {
      await press(button());
      await settle(request, "done");
      await waitFor(() => expect(plaid.window).toBeDefined());
      await act(async () => plaid.window!.onExit(null));
      expect(button()).toHaveFocus();
      expect(toasts).toEqual([]);
    },
  );

  it("leaves the focus, and the page, where the reader has gone on", async () => {
    draft();
    await press(inBank("Card Bank", "Reconnect Bank")());
    screen.getByLabelText("account").focus();
    await settle("CreatePlaidUpdateModeLinkToken", "signed out");
    await waitFor(() =>
      expect(inBank("Card Bank", "Reconnect Bank")()).toBeEnabled(),
    );
    expect(screen.getByLabelText("account")).toHaveFocus();
    expect(reveal).not.toHaveBeenCalled();
    expect(within(card("Card Bank")).getByRole("alert")).toBeVisible();
  });

  it.each([ACTIONS[0], ACTIONS[2], ACTIONS[4]])(
    "$name says what was not done once the page was left",
    async ({ button, request, after, failed }) => {
      await press(button());
      if (after) {
        await settle(request, "done");
        await finishPlaid();
      }
      await waitFor(() => expect(waiting.has(after ?? request)).toBe(true));
      pressBack();
      await screen.findByRole("heading", { name: "Journal" });
      // Its notice is about what was typed there.
      const release = registerProtectedDraft();
      await settle(after ?? request, "signed out");
      expect(toasts).toEqual([expect.stringMatching(failed)]);
      release();
    },
  );

  it("leads from a Reconnect that worked to the bank's name", async () => {
    await press(inBank("Card Bank", "Reconnect Bank")());
    await settle("CreatePlaidUpdateModeLinkToken", "done");
    await finishPlaid();
    await settle("RefreshPlaidItemStatus", "done");
    await settle("ReconcilePlaidAccounts", "done");
    expect(screen.getByText("Card Bank")).toHaveFocus();
  });

  it("asks to sign in when a Reconnect that worked could not update the accounts", async () => {
    draft();
    await press(inBank("Card Bank", "Reconnect Bank")());
    await settle("CreatePlaidUpdateModeLinkToken", "done");
    await finishPlaid();
    await settle("RefreshPlaidItemStatus", "done");
    await settle("ReconcilePlaidAccounts", "signed out");
    expect(toasts).toEqual([expect.stringMatching(/^Bank Reconnected/)]);
    expectRevealedIn(card("Card Bank"));
  });

  it("leads from Add accounts to the list it has filled", async () => {
    await press(inBank("Empty Bank", "Add accounts")());
    await settle("CreatePlaidUpdateModeLinkToken", "done");
    await finishPlaid();
    accounts["pitem_Empty Bank"] = [account("Savings", null)];
    await settle("ReconcilePlaidAccounts", "done");
    await screen.findByText("Savings");
    expect(
      within(card("Empty Bank")).getByRole("heading", { name: "Accounts" }),
    ).toHaveFocus();
  });
});

it("Manage Banks asks to sign in beside Try Again on a list it never read", async () => {
  unread.add("pitem_Empty Bank");
  await open("plaid-connections");
  await settle("GetPlaidAccounts", "refused");
  const empty = () =>
    within(
      screen.getByText("Empty Bank").closest<HTMLElement>("[data-slot=card]")!,
    );
  const release = registerProtectedDraft();
  await press(await empty().findByRole("button", { name: "Try Again" }));
  await settle("GetPlaidAccounts", "signed out");
  expect(
    await empty().findByRole("link", { name: "Sign In" }),
  ).toBeInTheDocument();
  release();
});

describe("Bank Sync", () => {
  const button = (name: string) => screen.getByRole("button", { name });
  const target = () => screen.getAllByLabelText("account")[1];
  const openWithDraft = async () => {
    await open("link");
    await screen.findByText("Cafe");
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Select transaction Cafe" }),
    );
    fireEvent.change(target(), { target: { value: "Expenses:Food" } });
  };
  const ACTIONS = [
    { name: "Sync", request: "SyncPlaidTransactions" },
    { name: "AI Fill", request: "SuggestPlaidTransactionCategories" },
    { name: "Submit", request: "SubmitPlaidTransactionsToLedger" },
    { name: "Delete", request: "DeletePlaidTransactions" },
  ];

  it.each(ACTIONS)(
    "$name brings the request to sign in into view, and says nothing else",
    async ({ name, request }) => {
      await openWithDraft();
      await press(button(name));
      await settle(request, "signed out");
      await waitFor(() => expect(reveal).toHaveBeenCalled());
      expectRevealedIn(document.body);
      expect(toasts).toEqual([]);
      await waitFor(() => expect(button(name)).toHaveFocus());
    },
  );

  it.each(ACTIONS.slice(0, 2))(
    "$name has the focus again after another failure",
    async ({ name, request }) => {
      await openWithDraft();
      await press(button(name));
      await settle(request, "refused");
      await waitFor(() => expect(button(name)).toHaveFocus());
      expect(toasts).toHaveLength(1);
      expect(reveal).not.toHaveBeenCalled();
    },
  );

  it("does not take the page away from a reader who went on during AI Fill", async () => {
    await openWithDraft();
    await press(button("AI Fill"));
    target().focus();
    await settle("SuggestPlaidTransactionCategories", "signed out");
    await waitFor(() => expect(button("AI Fill")).toBeEnabled());
    expect(target()).toHaveFocus();
    expect(notices()).toHaveLength(1);
    expect(reveal).not.toHaveBeenCalled();
  });

  it("brings it into view after Try Again on the bank accounts", async () => {
    unread.add("GetPlaidAccountsForLedger");
    await openWithDraft();
    await settle("GetPlaidAccountsForLedger", "refused");
    await press(await screen.findByRole("button", { name: "Try Again" }));
    expect(reveal).not.toHaveBeenCalled();
    await settle("GetPlaidAccountsForLedger", "signed out");
    expectRevealedIn(document.body);
  });
});

/** At 320 px these ran a few letters per line, or past the edge. jsdom has no
 * layout: the rows were measured in a browser. */
it("lets what does not fit go to the next line", async () => {
  accounts["pitem_Home Bank"].push(account("Joint", "Assets:US:Joint"));
  await open("plaid-connections");
  const wraps = (element: Element) =>
    expect(element.closest(".justify-between")).toHaveClass("flex-wrap");
  const joint = await screen.findByText("Assets:US:Joint");
  wraps(joint);
  // After a colon, so that a long name does not break within a word.
  expect(joint.querySelectorAll("wbr")).toHaveLength(2);
  wraps(screen.getByText("Card Bank"));
  wraps(screen.getAllByText(/^Linked on/)[0]);
  for (const name of ["Reconnect Bank", "Manage accounts", "Disconnect"])
    expect(screen.getAllByRole("button", { name })[0]).toHaveClass(
      "max-w-full",
      "whitespace-normal",
    );
});
