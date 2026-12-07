import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { GetLedgerJournalDocument } from "@/graphql/definitions";
import { recentTransactionsVariables } from "../../lib/recent-transactions";
import {
  type RecentTransactionsScope,
  useRecentTransactions,
} from "../use-recent-transactions";

const scope = { ledgerId: "alice/books", account: "", filter: "", time: "" };
const answer = (payee: string) => ({
  getLedgerJournal: {
    __typename: "JournalResponse" as const,
    total: 1,
    is_empty: false,
    data: [{ directive_type: "Transaction", date: "2026-10-02", payee }],
  },
});

/** A real cache holding the loader's read; every network read waits. */
function setup(loadedToday: string) {
  const pending: Array<{ today: string; resolve: () => void }> = [];
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          const filter = String(operation.variables.query?.filter ?? "");
          pending.push({
            today: /\|(\d{4}-\d{2}-\d{2})\$/.exec(filter)?.[1] ?? "",
            resolve: () => {
              observer.next({ data: answer("Browser day") });
              observer.complete();
            },
          });
        }),
    ),
  });
  client.writeQuery({
    query: GetLedgerJournalDocument,
    variables: recentTransactionsVariables({ ...scope, today: loadedToday }),
    data: answer("Loader day"),
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <ApolloProvider client={client}>{children}</ApolloProvider>
  );
  return { client, pending, wrapper };
}

const payee = (result: { current: ReturnType<typeof useRecentTransactions> }) =>
  result.current.data?.getLedgerJournal.data[0]?.payee;

describe("useRecentTransactions", () => {
  it.each(["cache-first", "cache-and-network"] as const)(
    "keeps the loader's answer while another day's read is in flight (%s)",
    async (fetchPolicy) => {
      const { client, pending, wrapper } = setup("2026-11-27");
      const { result, rerender } = renderHook(
        (today: string) =>
          useRecentTransactions({
            ...scope,
            today,
            loadedToday: "2026-11-27",
            fetchPolicy,
          }),
        { wrapper, initialProps: "2026-11-27" },
      );
      expect(payee(result)).toBe("Loader day");

      rerender("2026-11-26");
      expect(result.current.loading).toBe(true);
      expect(payee(result)).toBe("Loader day");
      expect(pending.map((read) => read.today)).toContain("2026-11-26");

      await act(async () =>
        pending.find((read) => read.today === "2026-11-26")!.resolve(),
      );
      expect(result.current.loading).toBe(false);
      expect(payee(result)).toBe("Browser day");
      client.stop();
    },
  );

  it("stands nothing in for another ledger, account, filter or time", () => {
    const { client, wrapper } = setup("2026-11-27");
    const { result } = renderHook(
      (options: Partial<RecentTransactionsScope>) =>
        useRecentTransactions({
          ...scope,
          today: "2026-11-26",
          loadedToday: "2026-11-27",
          fetchPolicy: "cache-first",
          ...options,
        }),
      { wrapper, initialProps: { time: "2025" } },
    );
    expect(result.current.loading).toBe(true);
    expect(result.current.data).toBeUndefined();
    client.stop();
  });
});
