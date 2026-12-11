import { describe, expect, it, vi } from "vitest";
import type { RouterContext } from "@/common/types/router-context";
import type { ChartInterval } from "@/common/types/chart";
import {
  GetLedgerCashFlowAccountsDocument,
  GetLedgerCashFlowDocument,
  GetLedgerDocument,
  GetLedgerJournalDocument,
} from "@/graphql/definitions";
import { cashFlowLoader } from "../loader";
import { flush, outcomeNow } from "@/test/loader-outcome";

const { cookies } = vi.hoisted(() => ({ cookies: new Map<string, string>() }));
vi.mock("@/common/hooks/use-cookie-storage-state/cookie", () => ({
  getCookie: (key: string) => cookies.get(key),
  setCookie: vi.fn(),
  removeCookie: vi.fn(),
}));

type QueryOptions = { query: unknown; variables?: Record<string, unknown> };

function loaderInput(
  query: (options: QueryOptions) => Promise<unknown>,
  interval: ChartInterval = "monthly",
) {
  return {
    params: { ledgerOwner: "open_ledger", ledgerName: "example" },
    context: { client: { query } } as unknown as RouterContext,
    deps: { account: "", filter: "", time: "2025", interval },
    abortController: new AbortController(),
    preload: false,
    cause: "enter" as const,
    location: {} as never,
  };
}

/** Account directives as the membership read returns them. */
const directives = (...accounts: string[]) => ({
  data: {
    getLedgerAccountDirectives: accounts.map((account) => ({
      account,
      meta: null,
    })),
  },
});

/** Answers the ledger, membership and report reads. */
function reads(
  accounts = directives("Assets:Bank:Checking", "Liabilities:Card"),
  ledger: unknown = { data: {} },
) {
  return vi.fn((options: QueryOptions) =>
    Promise.resolve(
      options.query === GetLedgerDocument
        ? ledger
        : options.query === GetLedgerCashFlowAccountsDocument
          ? accounts
          : { data: {} },
    ),
  );
}

describe("cashFlowLoader", () => {
  const cashFlowCall = (query: ReturnType<typeof vi.fn>) =>
    (query.mock.calls as [QueryOptions][]).find(
      ([options]) => options.query === GetLedgerCashFlowDocument,
    )![0];

  it("requests the cash flow query with the destination loader deps", async () => {
    const query = reads();

    await cashFlowLoader(loaderInput(query));

    // The ledger read (root names) and cash membership first, then the
    // report and, at cost, its priced transactions.
    expect(query.mock.calls.map(([options]) => options.query)).toEqual([
      GetLedgerDocument,
      GetLedgerCashFlowAccountsDocument,
      GetLedgerCashFlowDocument,
      GetLedgerJournalDocument,
    ]);
    expect(query.mock.calls[0]![0].variables).toEqual({
      ledgerId: "open_ledger/example",
    });
    expect(query.mock.calls[1]![0].variables).toEqual({
      ledgerId: "open_ledger/example",
    });
    expect(cashFlowCall(query)).toEqual({
      query: GetLedgerCashFlowDocument,
      variables: {
        ledgerId: "open_ledger/example",
        account: "",
        filter: "",
        activityFilter: 'any(account:"^Assets:Bank:Checking$")',
        time: "2025",
        interval: "monthly",
        conversion: "at_cost",
        incomeRoot: "Income",
        expensesRoot: "Expenses",
        assetsRoot: "Assets",
        liabilitiesRoot: "Liabilities",
        equityRoot: "Equity",
      },
    });
    // The page's read of the same scope's priced transactions (w5/1521).
    expect(query.mock.calls[3]![0].variables).toEqual({
      ledgerId: "open_ledger/example",
      query: {
        directiveTypes: ["Transaction"],
        time: "2025",
        account: undefined,
        filter: 'any(account:"^Assets:Bank:Checking$") any(price:".")',
        limit: 1000,
      },
    });
  });

  it("prefetches the interval the URL selected (w4/m57)", async () => {
    const query = reads();

    await cashFlowLoader(loaderInput(query, "weekly"));

    expect(cashFlowCall(query).variables).toMatchObject({ interval: "weekly" });
  });

  it("prefetches every priced journal page for the same scope", async () => {
    const answer = reads();
    const query = vi.fn((options: QueryOptions) => {
      if (options.query !== GetLedgerJournalDocument) return answer(options);
      const { offset = 0 } = options.variables?.query as { offset?: number };
      return Promise.resolve({
        data: {
          getLedgerJournal: {
            total: 1097,
            data: Array.from({ length: offset ? 97 : 1000 }, (_, index) => ({
              entry_hash: `p-${offset + index}`,
            })),
          },
        },
      });
    });

    await cashFlowLoader(loaderInput(query));

    const pages = query.mock.calls
      .map(([options]) => options)
      .filter(({ query }) => query === GetLedgerJournalDocument);
    expect(pages).toHaveLength(2);
    expect(pages[1]?.variables).toEqual({
      ...pages[0]?.variables,
      query: { ...(pages[0]?.variables?.query as object), offset: 1000 },
    });
  });

  it("starts no further priced page after the reader leaves", async () => {
    const answer = reads();
    const journal = {
      data: {
        getLedgerJournal: {
          total: 2100,
          data: Array.from({ length: 1000 }, (_, index) => ({ index })),
        },
      },
    };
    let completeSecond!: () => void;
    const second = new Promise<typeof journal>((resolve) => {
      completeSecond = () => resolve(journal);
    });
    const offsets: number[] = [];
    const query = vi.fn((options: QueryOptions) => {
      if (options.query !== GetLedgerJournalDocument) return answer(options);
      const { offset = 0 } = options.variables?.query as { offset?: number };
      offsets.push(offset);
      return offset === 1000 ? second : Promise.resolve(journal);
    });
    const input = loaderInput(query);
    const loading = cashFlowLoader(input);
    await flush();
    expect(offsets).toEqual([0, 1000]);

    input.abortController.abort();
    expect(await outcomeNow(loading)).toBe("AbortError");
    completeSecond();
    await flush();
    expect(offsets).toEqual([0, 1000]);
  });

  it("reads the ledger's renamed roots (w4/1022)", async () => {
    const query = reads(directives("Actifs:Bank:Checking", "Actifs:Fund"), {
      data: {
        getLedger: {
          options: {
            nameAssets: "Actifs",
            nameLiabilities: "Dettes",
            nameEquity: "Capital",
            nameIncome: "Revenus",
            nameExpenses: "Charges",
          },
        },
      },
    });

    await cashFlowLoader(loaderInput(query));

    expect(cashFlowCall(query).variables).toMatchObject({
      incomeRoot: "Revenus",
      expensesRoot: "Charges",
      assetsRoot: "Actifs",
      liabilitiesRoot: "Dettes",
      equityRoot: "Capital",
      // The renamed asset root's cash account, by the same heuristics.
      activityFilter: 'any(account:"^Actifs:Bank:Checking$")',
    });
  });

  it("narrows the reader's filter to cash transactions, keeping it for closing balances (w4/m56)", async () => {
    const query = reads(
      directives("Assets:US:BofA:Checking", "Assets:US:ETrade:Cash"),
    );
    const input = loaderInput(query);
    input.deps.filter = "#trip, #home";

    await cashFlowLoader(input);

    expect(cashFlowCall(query).variables).toMatchObject({
      filter: "#trip, #home",
      activityFilter:
        '(#trip, #home) any(account:"^Assets:US:BofA:Checking$", account:"^Assets:US:ETrade:Cash$")',
    });
  });

  it("makes no activity read when cash membership could not be read (w4/m56)", async () => {
    const query = vi.fn((options: QueryOptions) =>
      options.query === GetLedgerCashFlowAccountsDocument
        ? Promise.reject(new Error("network"))
        : Promise.resolve({ data: {} }),
    );

    await expect(cashFlowLoader(loaderInput(query))).resolves.toBeUndefined();
    // Never an unfiltered read standing in for the eligible one.
    expect(
      query.mock.calls.some(
        ([options]) => options.query === GetLedgerCashFlowDocument,
      ),
    ).toBe(false);
  });

  it("sends no activity read once the reader leaves while membership loads (w3-routine/680)", async () => {
    let membership!: (value: unknown) => void;
    const query = vi.fn((options: QueryOptions) =>
      options.query === GetLedgerCashFlowAccountsDocument
        ? new Promise((resolve) => {
            membership = resolve;
          })
        : Promise.resolve({ data: {} }),
    );
    const input = loaderInput(query);

    const loading = cashFlowLoader(input);
    // The reader moves on to Journal before cash membership arrives.
    input.abortController.abort();
    const stopped = await outcomeNow(loading);
    membership(directives("Assets:Bank:Checking"));
    await flush();

    expect(query.mock.calls.map(([options]) => options.query)).toEqual([
      GetLedgerDocument,
      GetLedgerCashFlowAccountsDocument,
    ]);
    // It stopped waiting at once: the router takes an aborted loader's
    // AbortError as a cancelled load, not a route error.
    expect(stopped).toBe("AbortError");
  });

  it("prefetches the ledger's stored report conversion", async () => {
    cookies.set("beancount.reportConversion.open_ledger%2Fexample", "units");
    const query = reads();

    try {
      await cashFlowLoader(loaderInput(query));
    } finally {
      cookies.clear();
    }

    expect(cashFlowCall(query)).toMatchObject({
      variables: { conversion: "units" },
    });
    // Another conversion values every amount itself: no priced read.
    expect(query.mock.calls.map(([options]) => options.query)).not.toContain(
      GetLedgerJournalDocument,
    );
  });

  it("leaves a query failure to the page's own error state", async () => {
    // A rejection here would reach the route ErrorBoundary, which is keyed by
    // pathname only — it would keep showing the stale error after the user
    // corrects the offending filter search param. The page's useQuery re-reports
    // it instead, and that does recover on a search-param change.
    const query = vi.fn(() =>
      Promise.reject(new Error("invalid filter expression")),
    );

    await expect(cashFlowLoader(loaderInput(query))).resolves.toBeUndefined();
  });
});
