import { readFileSync } from "node:fs";
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { buildSchema, print, validate } from "graphql";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderAfterJournal } from "@/test/render-after-journal";
import { PlaidConnectionsPage } from "../plaid-connections";

/**
 * w31-routine/775: the question before Disconnect did not say that the mappings and
 * the waiting transactions are deleted, nor that the same bank may stop on another
 * ledger. The API is deployed on its own, so its older schema is asked too. The real
 * page, hooks and router run on it.
 */
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ authStatus: "signed-in", isAdmin: true }),
}));
vi.mock("@/common/apollo/client", () => ({ getClient: vi.fn() }));
vi.mock("react-plaid-link", () => ({
  usePlaidLink: () => ({ open: vi.fn(), ready: false, error: null }),
}));

const printed = readFileSync("api-gateway.graphql", "utf8");
const TODAY = buildSchema(printed);
/** The API before it said so. */
const OLDER = buildSchema(
  printed
    .replace(/\n\s+"""\n[^"]*"""\n\s+waitingTransactions: Float\n/, "\n")
    .replace(/\n\s+"""\n[^"]*"""\n\s+alsoConnectedTo: \[String!\]\n/, "\n"),
);

type Impact = {
  waitingTransactions?: number | null;
  alsoConnectedTo?: string[] | null;
};
let api = TODAY;
let impact: Impact | "fails" | "waits";
let asked: string[];
let client: ApolloClient | undefined;
/** A disconnected bank is not shown again in this tab, so each case has its own. */
let cases = 0;
const user = userEvent.setup();

beforeEach(() => {
  cases += 1;
  api = TODAY;
  impact = { waitingTransactions: 0, alsoConnectedTo: [] };
  asked = [];
});
afterEach(() => client?.stop());

async function openQuestion() {
  const answers: Record<string, () => object> = {
    GetPlaidItems: () => ({
      getPlaidItems: [
        {
          __typename: "PlaidItemType",
          id: `pitem_${cases}`,
          institutionName: "Citi",
          status: "active",
          errorMessage: null,
          createdAt: "2026-10-01T00:00:00Z",
          lastSync: null,
        },
      ],
    }),
    GetPlaidAccounts: () => ({ getPlaidAccounts: [] }),
    UnlinkPlaidItem: () => ({ unlinkPlaidItem: true }),
    GetPlaidItemDisconnect: () => ({
      getPlaidItem: {
        __typename: "PlaidItemType",
        id: `pitem_${cases}`,
        waitingTransactions: null,
        alsoConnectedTo: null,
        ...(impact as Impact),
      },
    }),
  };
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName = "", query, variables }) =>
        new Observable((observer) => {
          asked.push(operationName);
          const isImpact = operationName === "GetPlaidItemDisconnect";
          if (isImpact) {
            if (impact === "waits") return;
            expect(variables).toEqual({ itemId: `pitem_${cases}` });
          }
          const [unknown] = validate(api, query);
          const refusal = unknown
            ? { message: print(query), code: "GRAPHQL_VALIDATION_FAILED" }
            : isImpact && impact === "fails"
              ? { message: "down", code: "SERVICE_UNAVAILABLE" }
              : undefined;
          observer.next(
            refusal
              ? {
                  errors: [
                    {
                      message: refusal.message,
                      extensions: { code: refusal.code },
                    },
                  ],
                }
              : { data: answers[operationName]() },
          );
          observer.complete();
        }),
    ),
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
  await user.click(await screen.findByRole("button", { name: "Disconnect" }));
  const dialog = await screen.findByRole("alertdialog");
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  return dialog;
}

const ASKS = "Are you sure you want to disconnect Citi? Syncing stops, and its";
const STAYS = "Entries in your ledger stay.";
const GENERAL = `${ASKS} account mappings and the transactions still waiting for review are deleted. ${STAYS}`;

describe("the question before Disconnect", () => {
  it.each([
    [
      12,
      `${ASKS} account mappings and 12 transactions still waiting for review are deleted. ${STAYS}`,
    ],
    [
      1,
      `${ASKS} account mappings and 1 transaction still waiting for review are deleted. ${STAYS}`,
    ],
    [0, `${ASKS} account mappings are deleted. ${STAYS}`],
    [null, GENERAL],
  ])("says what goes with %s waiting transactions", async (count, text) => {
    impact = { waitingTransactions: count, alsoConnectedTo: [] };

    const dialog = await openQuestion();

    expect(dialog).toHaveAccessibleDescription(text);
  });

  it("names the other ledgers where the bank may stop", async () => {
    impact = {
      waitingTransactions: 0,
      alsoConnectedTo: ["alice/side", "carol/shared"],
    };

    const dialog = await openQuestion();

    expect(dialog).toHaveAccessibleDescription(
      `${ASKS} account mappings are deleted. ${STAYS} Citi is also connected to \u2068alice/side\u2069 and \u2068carol/shared\u2069. It may stop there too and then need a new sign-in. Nothing is deleted there.`,
    );
  });

  it.each([
    ["the API is an older one", () => void (api = OLDER)],
    ["the read fails", () => void (impact = "fails")],
    ["the answer has not come yet", () => void (impact = "waits")],
  ])("still says what is deleted, and disconnects, when %s", async (_, set) => {
    set();

    const dialog = await openQuestion();

    expect(dialog).toHaveAccessibleDescription(GENERAL);
    await user.click(
      within(dialog).getByRole("button", { name: "Disconnect" }),
    );
    await waitFor(() => expect(screen.queryByText("Citi")).toBeNull());
    expect(asked).toContain("UnlinkPlaidItem");
  });

  it("asks only when it is opened", async () => {
    const dialog = await openQuestion();
    expect(
      asked.filter((name) => name === "GetPlaidItemDisconnect"),
    ).toHaveLength(1);

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

    expect(asked).not.toContain("UnlinkPlaidItem");
    expect(
      asked.filter((name) => name === "GetPlaidItemDisconnect"),
    ).toHaveLength(1);
  });
});
