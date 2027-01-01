import { readFileSync } from "node:fs";
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { buildSchema, validate, type GraphQLSchema } from "graphql";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderAfterJournal } from "@/test/render-after-journal";
import { PlaidConnectionsPage } from "../plaid-connections";

/**
 * w31-routine/776: an account that the user left out in Plaid's window is deleted
 * with its mapping and its transactions that waited for review, and Reconnect said
 * only that the bank was "successfully reconnected". The API is deployed on its
 * own, so its older schema is asked too. The real page, hooks and router run on it.
 */

interface Said {
  kind: string;
  text: string;
  duration: number;
}
const { said, toast } = vi.hoisted(() => {
  const said: Said[] = [];
  const show =
    (kind: string) =>
    (title: string, { description = "", duration = 0 } = {}) =>
      void said.push({ kind, text: `${title}: ${description}`, duration });
  return {
    said,
    toast: {
      error: show("error"),
      success: show("success"),
      info: show("info"),
      warning: show("warning"),
    },
  };
});
vi.mock("sonner", () => ({ toast }));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ authStatus: "signed-in", isAdmin: true }),
}));
vi.mock("@/common/apollo/client", () => ({ getClient: vi.fn() }));
// Plaid's window, in which the user finishes at once.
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

const printed = readFileSync("api-gateway.graphql", "utf8");
const FIELD =
  /\s+"""The deleted accounts; null when none was"""\n\s+removedAccounts: \[PlaidRemovedAccount!\]\n/;
const TODAY = buildSchema(printed);
/** The API before it named them. */
const OLDER = buildSchema(printed.replace(FIELD, "\n"));

const account = (accountName: string, mask: string | null = null) => ({
  __typename: "PlaidAccountType",
  id: `pacc_${accountName}`,
  accountName,
  accountType: "depository",
  mask,
  ledgerAccount: "Assets:Bank",
  currency: "USD",
  enabled: true,
});
const gone = (
  accountName: string,
  mask: string | null,
  waitingTransactions: number,
) => ({
  __typename: "PlaidRemovedAccount",
  accountName,
  mask,
  waitingTransactions,
});
type Gone = ReturnType<typeof gone>;

/** Each request that reached a reconcile, and how many the API ran. */
let asked: string[];
let ran: number;
let refuses: boolean;
let client: ApolloClient | undefined;

beforeEach(() => {
  asked = [];
  ran = 0;
  refuses = false;
  said.length = 0;
});
afterEach(() => client?.stop());

/** The user leaves `removed` out in Plaid's window, which `action` has opened. */
async function choose(
  action: "Reconnect Bank" | "Manage accounts",
  removed: Gone[],
  { api = TODAY, added = 0 }: { api?: GraphQLSchema; added?: number } = {},
) {
  const bank = {
    __typename: "PlaidItemType",
    id: "pitem_home",
    institutionName: "Home Bank",
    status: action === "Manage accounts" ? "active" : "requires_reauth",
    errorCode: null,
    errorMessage: null,
    createdAt: "2026-10-01T00:00:00Z",
    lastSync: null,
  };
  let accounts = [
    account("Checking", "1234"),
    ...removed.map(({ accountName, mask }) => account(accountName, mask)),
  ];
  const answers: Record<string, () => object> = {
    GetPlaidItems: () => ({ getPlaidItems: [{ ...bank }] }),
    GetPlaidAccounts: () => ({ getPlaidAccounts: accounts }),
    CreatePlaidUpdateModeLinkToken: () => ({
      createPlaidUpdateModeLinkToken: {
        __typename: "PlaidLinkToken",
        linkToken: "link",
      },
    }),
    RefreshPlaidItemStatus: () => {
      bank.status = "active";
      return { refreshPlaidItemStatus: { ...bank } };
    },
  };
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(({ operationName = "", query }) => {
      const reconcile = (): ApolloLink.Result => {
        asked.push(operationName);
        const refuse = (message: string, code: string) => ({
          errors: [{ message, extensions: { code } }],
        });
        const [unknown] = validate(api, query);
        if (unknown)
          return refuse(unknown.message, "GRAPHQL_VALIDATION_FAILED");
        ran += 1;
        if (refuses) return refuse("Plaid is down", "BAD_USER_INPUT");
        accounts = accounts.slice(0, 1);
        return {
          data: {
            reconcilePlaidAccounts: {
              __typename: "PlaidAccountReconcileResult",
              success: true,
              addedCount: added,
              removedCount: removed.length,
              ...(api === TODAY
                ? { removedAccounts: removed.length ? removed : null }
                : {}),
            },
          },
        };
      };
      return new Observable((observer) => {
        observer.next(
          operationName.startsWith("Reconcile")
            ? reconcile()
            : { data: answers[operationName]() },
        );
        observer.complete();
      });
    }),
  });
  const apollo = client;
  await renderAfterJournal(
    {
      path: "/ledger/$ledgerOwner/$ledgerName/plaid-connections",
      component: PlaidConnectionsPage,
    },
    "/ledger/alice/books/plaid-connections",
    (router) => <ApolloProvider client={apollo}>{router}</ApolloProvider>,
  );
  for (const { accountName } of removed)
    await screen.findByText(accountName, { selector: "span" });
  const button = await screen.findByRole("button", { name: action });
  button.focus();
  fireEvent.click(button);
  await waitFor(() => expect(said).not.toHaveLength(0));
  // Long enough for a second message, and for the flow to go back to idle.
  await act(() => new Promise((resolve) => setTimeout(resolve, 150)));
}

const SAVINGS = gone("Savings", "5678", 12);
const CARD = gone("Card", null, 0);
const DELETED =
  "No longer shared, so deleted here with the account mapping: \u2068Savings (5678)\u2069 and \u2068Card\u2069. 12 transactions still waiting for review were deleted too.";
const STAYS =
  "Entries in your ledger stay. To share an account again, choose Manage accounts on the bank's card.";

describe.each([
  ["Reconnect Bank", "Bank Reconnected"],
  ["Manage accounts", "Accounts updated"],
] as const)("%s", (action, title) => {
  it("says which accounts went, with how much work, until it is closed", async () => {
    await choose(action, [SAVINGS, CARD]);

    expect(said).toEqual([
      {
        kind: "warning",
        text: `${title}: ${DELETED} ${STAYS}`,
        duration: Infinity,
      },
    ]);
    expect(asked).toEqual(["ReconcilePlaidAccounts"]);
    expect(screen.queryByText("Savings", { selector: "span" })).toBeNull();
    expect(screen.getByText("Checking", { selector: "span" })).toBeVisible();
  });

  it("speaks of no transactions when none waited", async () => {
    await choose(action, [CARD]);

    expect(said.map(({ text }) => text)).toEqual([
      `${title}: No longer shared, so deleted here with the account mapping: \u2068Card\u2069. ${STAYS}`,
    ]);
  });

  it("counts a single transaction, and the accounts that came in", async () => {
    await choose(action, [gone("Savings", "5678", 1)], { added: 2 });

    expect(said.map(({ text }) => text)).toEqual([
      `${title}: 2 added, 1 removed. No longer shared, so deleted here with the account mapping: \u2068Savings (5678)\u2069. 1 transaction still waiting for review was deleted too. ${STAYS}`,
    ]);
  });
});

it("Reconnect says what it always did when no account went", async () => {
  await choose("Reconnect Bank", [], { added: 1 });

  expect(said).toEqual([
    {
      kind: "success",
      text: "Bank Reconnected: Your bank account has been successfully reconnected.",
      duration: 4000,
    },
  ]);
});

const ASKED_ONCE = ["ReconcilePlaidAccounts"];
/** An older API refuses the first request as a whole, before it deletes anything. */
const ASKED_AGAIN = [
  ...ASKED_ONCE,
  "ReconcilePlaidAccountsWithoutRemovedAccounts",
];

it.each([
  ["Reconnect Bank", "Bank Reconnected: Accounts updated: 0 added, 2 removed."],
  ["Manage accounts", "Accounts updated: 0 added, 2 removed."],
] as const)(
  "%s says how many accounts went when the API is an older one",
  async (action, text) => {
    await choose(action, [SAVINGS, CARD], { api: OLDER });

    expect(said.map((one) => one.text)).toEqual([text]);
    expect(asked).toEqual(ASKED_AGAIN);
    expect(ran).toBe(1);
    expect(screen.queryByText("Savings", { selector: "span" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Manage accounts" }),
    ).toBeEnabled();
  },
);

describe.each([
  ["today's API", TODAY, ASKED_ONCE],
  ["an older API", OLDER, ASKED_AGAIN],
])("a failure of %s", (_, api, requests) => {
  it.each([
    [
      "Reconnect Bank",
      [/^Bank Reconnected: .*success/, /^Could not update accounts: /],
    ],
    ["Manage accounts", [/^Could not update accounts: /]],
  ] as const)("is said by %s, and not tried again", async (action, texts) => {
    refuses = true;
    await choose(action, [], { api });

    expect(said.map((one) => one.text)).toEqual(
      texts.map((text) => expect.stringMatching(text)),
    );
    expect(asked).toEqual(requests);
    expect(ran).toBe(1);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Manage accounts" }),
      ).toBeEnabled(),
    );
  });
});
