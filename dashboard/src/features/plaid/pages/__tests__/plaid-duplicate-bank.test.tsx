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
 * w31-routine/771: a bank that is connected already was noticed only after Plaid
 * had opened a second connection to it, which nobody could end. The API is now
 * told which bank Plaid's window named. It is deployed on its own, so its older
 * schema is asked too. The real page, hooks and router run on it.
 */

const { toasts, toast, plaid } = vi.hoisted(() => {
  const toasts: string[] = [];
  const show = (title: string, { description = "" } = {}) =>
    void toasts.push(`${title}: ${description}`);
  type OnSuccess = (token: string, metadata: object) => void;
  return {
    toasts,
    toast: { error: show, success: show, info: show },
    /** Plaid's window, once a button has opened it. */
    plaid: {} as { finish?: OnSuccess },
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
  }) => ({
    open: () => void (plaid.finish = config.onSuccess),
    ready: Boolean(config.token),
    error: null,
  }),
}));

const printed = readFileSync("api-gateway.graphql", "utf8");
const ARGUMENT = /\s+"""\n[^"]*"""\n\s+institutionId: String\n/;
const TODAY = buildSchema(printed);
/** The API before it knew the argument. */
const OLDER = buildSchema(printed.replace(ARGUMENT, "\n"));

const bank = (institutionName: string) => ({
  __typename: "PlaidItemType",
  id: `pitem_${institutionName}`,
  institutionName,
  status: "active",
  errorMessage: null,
  createdAt: "2026-10-15T00:00:00Z",
  lastSync: null,
});

let banks: string[];
/** What the API was asked to exchange, and what it then did. */
let asked: { name?: string; variables: Record<string, unknown> }[];
let exchanged: number;
/** What the API refuses an exchange with that it understands. */
let refusal: string | undefined;
let client: ApolloClient;

const connectBank = async (api: GraphQLSchema) => {
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(({ operationName, query, variables }) => {
      const exchange = (): ApolloLink.Result => {
        asked.push({ name: operationName, variables });
        const [unknown] = validate(api, query);
        const refuse = (message: string, code: string) => ({
          errors: [{ message, extensions: { code } }],
        });
        if (unknown)
          return refuse(unknown.message, "GRAPHQL_VALIDATION_FAILED");
        exchanged += 1;
        if (refusal) return refuse(refusal, "CONFLICT");
        banks.push("New Bank");
        return { data: { exchangePlaidPublicToken: bank("New Bank") } };
      };
      const answers: Record<string, () => ApolloLink.Result> = {
        GetPlaidItems: () => ({ data: { getPlaidItems: banks.map(bank) } }),
        GetPlaidAccounts: () => ({ data: { getPlaidAccounts: [] } }),
        CreatePlaidLinkToken: () => ({
          data: {
            createPlaidLinkToken: {
              __typename: "PlaidLinkToken",
              linkToken: "link-token",
            },
          },
        }),
        ExchangePlaidPublicToken: exchange,
        ExchangePlaidPublicTokenWithoutInstitution: exchange,
      };
      return new Observable((observer) => {
        observer.next(answers[operationName ?? ""]());
        observer.complete();
      });
    }),
  });
  await renderAfterJournal(
    {
      path: "/ledger/$ledgerOwner/$ledgerName/plaid-connections",
      component: PlaidConnectionsPage,
    },
    "/ledger/alice/books/plaid-connections",
    (router) => <ApolloProvider client={client}>{router}</ApolloProvider>,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Connect Another Bank" }),
  );
  await waitFor(() => expect(plaid.finish).toBeDefined());
  await act(async () =>
    plaid.finish!("public-token", {
      institution: { institution_id: "ins_1", name: "New Bank" },
      accounts: [],
      link_session_id: "session",
    }),
  );
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  banks = ["Home Bank"];
  asked = [];
  exchanged = 0;
  refusal = undefined;
  plaid.finish = undefined;
  toasts.length = 0;
});
afterEach(() => {
  client.stop();
  vi.restoreAllMocks();
});

const NAMED = {
  name: "ExchangePlaidPublicToken",
  variables: {
    ledgerId: "alice/books",
    publicToken: "public-token",
    institutionId: "ins_1",
  },
};
const UNNAMED = {
  name: "ExchangePlaidPublicTokenWithoutInstitution",
  variables: { ledgerId: "alice/books", publicToken: "public-token" },
};
const DUPLICATE =
  "Institution conflict: You already have an active connection to New Bank. Please unlink the existing connection before creating a new one.";

describe.each([
  ["today's API", TODAY, [NAMED]],
  // It refuses the first request before it uses the token, which works once.
  ["an API that predates the argument", OLDER, [NAMED, UNNAMED]],
])("with %s", (_, api, requests) => {
  it("names the bank that the user chose, and connects it once", async () => {
    await connectBank(api);

    expect(await screen.findByText("New Bank")).toBeInTheDocument();
    expect(asked).toEqual(requests);
    expect(exchanged).toBe(1);
    expect(toasts).toEqual(["Bank Connected: New Bank has been connected."]);
  });

  it("says once that the bank is connected already", async () => {
    refusal = DUPLICATE;

    await connectBank(api);

    await waitFor(() => expect(toasts).toHaveLength(1));
    expect(toasts[0]).toMatch(/^Connection Already Exists: .*New Bank/);
    expect(asked).toEqual(requests);
    expect(exchanged).toBe(1);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Connect Another Bank" }),
      ).toBeEnabled(),
    );
    expect(toasts).toHaveLength(1);
  });
});
