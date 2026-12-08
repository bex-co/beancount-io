import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ListLedgersQuery } from "@/graphql/definitions";
import { useAllLedgers } from "../use-all-ledgers";

type Ledgers = ListLedgersQuery["listLedgers"];

function ledger(number: number): Ledgers[number] {
  const name = `ledger-${number}`;
  return {
    __typename: "Ledger",
    id: `ada/${name}`,
    name,
    fullName: `ada/${name}`,
    httpUrl: `https://example.test/ada/${name}`,
    sshUrl: `git@example.test:ada/${name}`,
    private: false,
    empty: false,
    size: 10,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    description: null,
    permissions: {
      __typename: "Permission",
      admin: true,
      push: true,
      pull: true,
    },
  };
}

const clients: ApolloClient[] = [];
afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.stop());
});

function renderCatalog(
  readPage: (page: number, limit: number) => Ledgers,
  skip = false,
) {
  const read = vi.fn(readPage);
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ variables }) =>
        new Observable((observer) => {
          try {
            observer.next({
              data: { listLedgers: read(variables.page, variables.limit) },
            });
            observer.complete();
          } catch (error) {
            observer.error(error);
          }
        }),
    ),
  });
  clients.push(client);
  const result = renderHook(() => useAllLedgers({ skip }), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <ApolloProvider client={client}>{children}</ApolloProvider>
    ),
  });
  return { ...result, read };
}

function lastName(data: ListLedgersQuery | undefined) {
  return data?.listLedgers.at(-1)?.name;
}

describe("useAllLedgers", () => {
  it("stops on an empty page after an exact multiple of the page size", async () => {
    const ledgers = Array.from({ length: 60 }, (_, index) => ledger(index + 1));
    const { result, read } = renderCatalog((page, limit) =>
      ledgers.slice((page - 1) * limit, page * limit),
    );
    await waitFor(() =>
      expect(lastName(result.current.data)).toBe("ledger-60"),
    );
    expect(read.mock.calls).toEqual([
      [1, 30],
      [2, 30],
      [3, 30],
    ]);
    expect(result.current.loading).toBe(false);
  });

  it("keeps the first page on a later failure and rereads the rest on retry", async () => {
    const firstPage = Array.from({ length: 30 }, (_, index) =>
      ledger(index + 1),
    );
    let fail = true;
    const { result, read } = renderCatalog((page) => {
      if (page === 1) return firstPage;
      if (fail) throw new Error("Gateway timed out");
      return [firstPage[29]!, ledger(31)];
    });
    await waitFor(() => expect(result.current.pageError).toBeDefined());
    expect(lastName(result.current.data)).toBe("ledger-30");
    expect(result.current.loading).toBe(false);

    fail = false;
    await act(async () => {
      await result.current.refetch();
    });
    await waitFor(() =>
      expect(lastName(result.current.data)).toBe("ledger-31"),
    );
    expect(result.current.data?.listLedgers).toHaveLength(31);
    expect(result.current.pageError).toBeUndefined();
    expect(read.mock.calls).toEqual([
      [1, 30],
      [2, 30],
      [1, 30],
      [2, 30],
    ]);
  });

  it("makes no catalog request while the picker is closed", () => {
    const { result, read } = renderCatalog(() => [], true);
    expect(read).not.toHaveBeenCalled();
    expect(result.current.data).toBeUndefined();
    expect(result.current.loading).toBe(false);
  });
});
