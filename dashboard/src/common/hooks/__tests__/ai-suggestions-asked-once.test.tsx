import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider, useQuery } from "@apollo/client/react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { GraphQLError } from "graphql";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { repeatRefusedReads } from "@/common/apollo/refused-reads";
import {
  useApolloCacheClear,
  useLedgerWriteRefresh,
} from "@/common/hooks/use-apollo-cache";
import { useAICategorization } from "@/features/importer/hooks/use-ai-categorization";
import { AI_CATEGORIZATION_BATCH_SIZE } from "@/features/importer/utils/categorize-in-batches";
import type { ParsedRow } from "@/features/importer/types";
import {
  useSuggestPlaidAccountMapping,
  useSuggestPlaidCategories,
} from "@/features/plaid/hooks/use-plaid-accounts";
import { GetLedgerErrorsDocument } from "@/graphql/definitions";

/**
 * w31-routine/717, with the real client and cache hooks: each request for AI
 * suggestions counts against the month's allowance, and the page sent it again
 * after every ledger write and Refresh.
 */

const ledgerId = "alice/books";
const row: ParsedRow = {
  id: "row-1",
  date: "2026-12-04",
  payee: "Cafe",
  description: "Lunch",
  amount: -4.5,
  amountInput: "-4.50",
  amountDecimal: "-4.50",
  isValid: true,
  errors: [],
};

// Each hook as the page uses it, with the accounts that an answer suggests.
function useBankSyncFill() {
  const { suggestCategories, loading } = useSuggestPlaidCategories();
  const ask = async () =>
    (await suggestCategories(ledgerId)).map((s) => s.targetAccount);
  return { ask, loading };
}
function useImportFill() {
  const { categorizeTransactions, loading } = useAICategorization(ledgerId);
  const ask = async () =>
    [...(await categorizeTransactions([row])).values()].map(
      (s) => s.targetAccount,
    );
  return { ask, loading };
}
function useManageBanks() {
  const { suggestAccountMapping } = useSuggestPlaidAccountMapping();
  const ask = async () =>
    (await suggestAccountMapping(ledgerId, "pitem_1")).map(
      (s) => s.suggestedAccount,
    );
  return { ask };
}

let client: ApolloClient;
/** How often the page's own read, and the AI, were asked. */
let sent: { reads: number; suggestions: number };
let signedIn: boolean;

beforeEach(() => {
  sent = { reads: 0, suggestions: 0 };
  signedIn = true;
  const answer = (operationName = "") => {
    if (operationName === "GetLedgerErrors") {
      sent.reads += 1;
      return { getLedgerErrors: [] };
    }
    sent.suggestions += 1;
    // Each answer is another one, as a model's is.
    const account = `Expenses:Answer${sent.suggestions}`;
    const suggestion = { confidence: 0.9, reasoning: null, rowIndex: 0 };
    return {
      suggestPlaidTransactionCategories: [
        { ...suggestion, transactionId: "plaid_1", targetAccount: account },
      ],
      suggestTransactionCategories: [
        { ...suggestion, source: "ai", targetAccount: account },
      ],
      suggestPlaidAccountMapping: [
        { ...suggestion, accountId: "pacc_1", suggestedAccount: account },
      ],
    };
  };
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName }) =>
        new Observable((observer) => {
          const data = answer(operationName);
          const code = "UNAUTHENTICATED";
          const result = signedIn
            ? { data }
            : { errors: [new GraphQLError(code, { extensions: { code } })] };
          // As the network does, not before the request was returned.
          queueMicrotask(() => {
            observer.next(result);
            observer.complete();
          });
        }),
    ),
  });
});
afterEach(() => client.stop());

const wrapper = ({ children }: { children: ReactNode }) => (
  <ApolloProvider client={client}>{children}</ApolloProvider>
);

describe.each([
  ["AI Fill on Bank Sync", useBankSyncFill],
  ["AI Fill on Import", useImportFill],
  ["Manage Banks", useManageBanks],
])("%s", (_, useAsk) => {
  const open = async () => {
    const { result } = renderHook(
      () => ({
        ...useAsk(),
        page: useQuery(GetLedgerErrorsDocument, { variables: { ledgerId } }),
        refresh: useApolloCacheClear(),
        afterWrite: useLedgerWriteRefresh(),
      }),
      { wrapper },
    );
    await waitFor(() => expect(sent.reads).toBe(1));
    return result;
  };
  /** Runs `trigger`, after which the page reads its own data again. */
  const readAgain = async (trigger: () => void) => {
    const { reads } = sent;
    await act(async () => trigger());
    await waitFor(() => expect(sent.reads).toBe(reads + 1));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  };

  it("asks once, until the user asks again", async () => {
    const hook = await open();
    let answer: string[] = [];
    const ask = () => act(async () => void (answer = await hook.current.ask()));

    await ask();
    expect(answer).toEqual(["Expenses:Answer1"]);

    await readAgain(() => hook.current.afterWrite());
    await readAgain(() => hook.current.refresh({ refetchActive: true }));
    // What a save does whose answer was lost.
    await readAgain(() => void client.refetchQueries({ include: "active" }));
    expect(sent.suggestions).toBe(1);

    await ask();
    expect(answer).toEqual(["Expenses:Answer2"]);
    await readAgain(() => hook.current.refresh({ refetchActive: true }));
    expect(sent.suggestions).toBe(2);
  });

  it("is not asked again after signing in again", async () => {
    const hook = await open();
    signedIn = false;
    await act(() => hook.current.page.refetch().catch(() => undefined));
    await act(() => hook.current.ask().catch(() => undefined));
    expect(sent.suggestions).toBe(1);

    signedIn = true;
    await readAgain(() => repeatRefusedReads(client));
    await readAgain(() => hook.current.refresh({ refetchActive: true }));
    expect(sent.suggestions).toBe(1);
  });
});

// Manage Banks keeps that itself, for a question asked on an earlier visit.
it.each([
  ["AI Fill on Bank Sync", useBankSyncFill],
  ["AI Fill on Import", useImportFill],
])("%s says that it is under way", async (_, useFill) => {
  const { result } = renderHook(useFill, { wrapper });
  let answered: Promise<unknown> = Promise.resolve();
  act(() => void (answered = result.current.ask()));
  expect(result.current.loading).toBe(true);
  await act(async () => void (await answered));
  expect(result.current.loading).toBe(false);
});

it("does not ask about the rest of an import once the reader has left", async () => {
  const { result, unmount } = renderHook(() => useAICategorization(ledgerId), {
    wrapper,
  });
  const rows = Array<ParsedRow>(AI_CATEGORIZATION_BATCH_SIZE + 1).fill(row);
  let outcome: unknown;
  act(() => {
    result.current
      .categorizeTransactions(rows)
      .catch((error: Error) => (outcome = error.name));
  });
  unmount();
  await waitFor(() => expect(outcome).toBe("AbortError"));
  expect(sent.suggestions).toBe(1);
});
