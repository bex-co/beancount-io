import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { GraphQLError } from "graphql";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  useApolloCacheClear,
  useLedgerWriteRefresh,
} from "@/common/hooks/use-apollo-cache";
import { AccountMappingForm } from "../account-mapping-form";

/**
 * w31-routine/717, with the real client and cache hooks. Manage Banks asks the
 * AI for ledger accounts when it opens, and each request counts against the
 * month's allowance: coming back to the page must not send another.
 */

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

/** The bank's accounts, none of which has a ledger account. */
let accounts: string[];
/** The questions to the AI; each waits for its answer. */
let asked: ((answer: "answered" | "failed") => Promise<void>)[];
let client: ApolloClient;
let cache: {
  refresh: ReturnType<typeof useApolloCacheClear>;
  afterWrite: ReturnType<typeof useLedgerWriteRefresh>;
};

beforeEach(() => {
  accounts = ["Savings"];
  asked = [];
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName }) =>
        new Observable((observer) => {
          const reply = (value: object) => {
            observer.next(value);
            observer.complete();
          };
          if (operationName === "GetPlaidAccounts") {
            const getPlaidAccounts = accounts.map((accountName) => ({
              __typename: "PlaidAccountType",
              id: `pacc_${accountName}`,
              accountName,
              accountType: "depository",
              mask: null,
              ledgerAccount: null,
              currency: "USD",
              enabled: true,
            }));
            queueMicrotask(() => reply({ data: { getPlaidAccounts } }));
            return;
          }
          const suggestPlaidAccountMapping = accounts.map((name) => ({
            __typename: "PlaidAccountMappingSuggestionType",
            accountId: `pacc_${name}`,
            suggestedAccount: `Assets:${name}${asked.length + 1}`,
            confidence: 0.9,
            reasoning: null,
          }));
          asked.push((answer) =>
            act(async () =>
              reply(
                answer === "answered"
                  ? { data: { suggestPlaidAccountMapping } }
                  : { errors: [new GraphQLError("The server's own words")] },
              ),
            ),
          );
        }),
    ),
  });
});
afterEach(() => {
  cleanup();
  client.stop();
});

function CacheHooks() {
  const refresh = useApolloCacheClear();
  const afterWrite = useLedgerWriteRefresh();
  cache = { refresh, afterWrite };
  return null;
}

/** Opens the page of a bank, which `leave` leaves and `comeBack` opens again. */
async function open(itemId: string) {
  const page = (shown: boolean) => (
    <ApolloProvider client={client}>
      <CacheHooks />
      {shown && <AccountMappingForm itemId={itemId} ledgerId="alice/books" />}
    </ApolloProvider>
  );
  const view = render(page(true));
  const show = (shown: boolean) => act(async () => view.rerender(page(shown)));
  await screen.findByText("Savings");
  return { leave: () => show(false), comeBack: () => show(true) };
}
const ASKING = "Getting AI suggestions...";
const suggestions = () =>
  screen
    .queryAllByText(/^AI suggests/)
    .map(({ textContent }) => /Assets:\w+/.exec(textContent)?.[0]);

it("keeps the answer through a ledger write, a Refresh and a return", async () => {
  const { leave, comeBack } = await open("pitem_kept");
  await asked[0]("answered");
  expect(suggestions()).toEqual(["Assets:Savings1"]);

  await act(async () => cache.refresh({ refetchActive: true }));
  await leave();
  await comeBack();
  await leave();
  await act(async () => cache.afterWrite());
  await comeBack();

  expect(await screen.findByText(/^AI suggests/)).toBeVisible();
  expect(suggestions()).toEqual(["Assets:Savings1"]);
  expect(asked).toHaveLength(1);
});

it("shows the answer that arrives after the reader left and came back", async () => {
  const { leave, comeBack } = await open("pitem_left");
  expect(screen.getByText(ASKING)).toBeVisible();
  await leave();
  await comeBack();
  expect(screen.getByText(ASKING)).toBeVisible();

  await asked[0]("answered");
  expect(suggestions()).toEqual(["Assets:Savings1"]);
  expect(screen.queryByText(ASKING)).toBeNull();
  expect(asked).toHaveLength(1);
});

it("keeps the answer that arrives while the reader is away", async () => {
  const { leave, comeBack } = await open("pitem_away");
  await leave();
  await asked[0]("answered");
  await comeBack();
  expect(suggestions()).toEqual(["Assets:Savings1"]);
  expect(asked).toHaveLength(1);
});

it("asks again on the next visit about an account added since", async () => {
  const { leave, comeBack } = await open("pitem_added");
  await asked[0]("answered");
  accounts = ["Savings", "Travel"];
  await leave();
  await act(async () => cache.afterWrite());
  await comeBack();
  await screen.findByText("Travel");
  await asked[1]("answered");
  expect(suggestions()).toEqual(["Assets:Savings2", "Assets:Travel2"]);

  await leave();
  await comeBack();
  expect(suggestions()).toEqual(["Assets:Savings2", "Assets:Travel2"]);
  expect(asked).toHaveLength(2);
});

it("asks again on the next visit after a request that failed", async () => {
  const { leave, comeBack } = await open("pitem_failed");
  await asked[0]("failed");
  expect(screen.getByText("Not mapped")).toBeVisible();
  await act(async () => cache.refresh({ refetchActive: true }));
  expect(asked).toHaveLength(1);

  await leave();
  await comeBack();
  await asked[1]("answered");
  expect(suggestions()).toEqual(["Assets:Savings2"]);
});
