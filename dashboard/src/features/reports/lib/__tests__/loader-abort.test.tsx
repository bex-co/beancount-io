import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import type { RouterContext } from "@/common/types/router-context";
import { reportIntervalLoaderDeps } from "@/common/lib/navigation/report-interval";
import {
  GetLedgerBalanceSheetDocument,
  GetLedgerCashFlowAccountsDocument,
  GetLedgerCashFlowDocument,
  GetLedgerDocument,
  GetLedgerIncomeStatementDocument,
  GetLedgerTrialBalanceDocument,
} from "@/graphql/definitions";
import { balanceSheetLoader } from "@/features/reports/balance-sheet/loader";
import { cashFlowLoader } from "@/features/reports/cash-flow/loader";
import { incomeStatementLoader } from "@/features/reports/income-statement/loader";
import { trialBalanceLoader } from "@/features/reports/trial-balance/loader";
import { whileOnPage } from "../loader-abort";
import { flush, outcomeNow } from "@/test/loader-outcome";

vi.mock("@/common/hooks/use-cookie-storage-state/cookie", () => ({
  getCookie: () => undefined,
  setCookie: vi.fn(),
  removeCookie: vi.fn(),
}));

type QueryOptions = { query: unknown; variables?: Record<string, unknown> };

function held<T>() {
  let release!: (value: T) => void;
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

const MARCH = { month: 3, day: 31 };

function loaderInput(
  query: (options: QueryOptions) => Promise<unknown>,
  search: Record<string, unknown> = {},
) {
  return {
    params: { ledgerOwner: "open_ledger", ledgerName: "example" },
    context: { client: { query } } as unknown as RouterContext,
    deps: reportIntervalLoaderDeps(search),
    abortController: new AbortController(),
    preload: false,
    cause: "enter" as const,
    location: {} as never,
  };
}

describe("whileOnPage", () => {
  it("passes the read's result and failure through", async () => {
    const signal = new AbortController().signal;

    await expect(whileOnPage(signal, () => Promise.resolve(7))).resolves.toBe(
      7,
    );
    await expect(
      whileOnPage(signal, () => Promise.reject(new Error("offline"))),
    ).rejects.toThrow("offline");
  });

  it("starts no read once the reader has left", async () => {
    const controller = new AbortController();
    controller.abort();
    const read = vi.fn(() => Promise.resolve(7));

    await expect(whileOnPage(controller.signal, read)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(read).not.toHaveBeenCalled();
  });

  it("stops waiting the moment the reader leaves", async () => {
    const controller = new AbortController();
    const read = held<number>();

    const waiting = whileOnPage(controller.signal, () => read.promise);
    controller.abort();

    await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
  });

  it("stops listening once the read settles", async () => {
    const controller = new AbortController();
    const remove = vi.spyOn(controller.signal, "removeEventListener");

    await whileOnPage(controller.signal, () => Promise.resolve(7));

    expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
  });
});

/**
 * A fiscal interval makes a statement loader read the ledger's fiscal year
 * first; leaving while that read loads must not send the statement read.
 */
describe.each([
  ["balance sheet", balanceSheetLoader, GetLedgerBalanceSheetDocument],
  ["income statement", incomeStatementLoader, GetLedgerIncomeStatementDocument],
] as const)("%s loader (w3-routine/680)", (_, loader, statement) => {
  it("sends no statement read once the reader leaves while the fiscal year loads", async () => {
    const ledger = held<unknown>();
    const query = vi.fn((options: QueryOptions) =>
      options.query === GetLedgerDocument
        ? ledger.promise
        : Promise.resolve({ data: {} }),
    );
    const input = loaderInput(query, { interval: "fiscal_year" });

    const loading = loader(input);
    input.abortController.abort();
    const stopped = await outcomeNow(loading);
    ledger.release({
      data: { getLedger: { favaOptions: { fiscalYearEnd: MARCH } } },
    });
    await flush();

    expect(
      query.mock.calls.some(([options]) => options.query === statement),
    ).toBe(false);
    expect(query.mock.calls.map(([options]) => options.query)).toEqual([
      GetLedgerDocument,
    ]);
    expect(stopped).toBe("AbortError");
  });
});

describe("trial balance loader (w3-routine/680)", () => {
  it("starts no read for a reader who left before it ran", async () => {
    const query = vi.fn(() => Promise.resolve({ data: {} }));
    const input = loaderInput(query);
    input.abortController.abort();

    await expect(trialBalanceLoader(input)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(query).not.toHaveBeenCalled();
  });

  it("stops waiting for its reads the moment the reader leaves", async () => {
    const report = held<unknown>();
    const query = vi.fn((options: QueryOptions) =>
      options.query === GetLedgerTrialBalanceDocument
        ? report.promise
        : Promise.resolve({ data: {} }),
    );
    const input = loaderInput(query);

    const loading = trialBalanceLoader(input);
    input.abortController.abort();

    expect(await outcomeNow(loading)).toBe("AbortError");
  });
});

/**
 * The real router, as production uses it: leaving Cash Flow for Journal
 * aborts the Cash Flow loader, which sends no further read and settles as a
 * cancelled load. The Journal page renders, never an error page.
 */
describe("leaving a report through the router (w3-routine/680)", () => {
  afterEach(() => {
    cleanup();
  });

  function buildRouter(query: (options: QueryOptions) => Promise<unknown>) {
    const rootRoute = createRootRouteWithContext<RouterContext>()({
      component: () => <Outlet />,
      errorComponent: () => <p>route error</p>,
    });
    const journalRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/ledger/$ledgerOwner/$ledgerName/journal",
      component: () => <h1>Journal</h1>,
    });
    const cashFlowRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/ledger/$ledgerOwner/$ledgerName/cash-flow",
      loaderDeps: ({ search }) =>
        reportIntervalLoaderDeps(search as Record<string, unknown>),
      loader: cashFlowLoader as never,
      component: () => <h1>Cash Flow</h1>,
      errorComponent: () => <p>cash flow error</p>,
    });
    return createRouter({
      routeTree: rootRoute.addChildren([journalRoute, cashFlowRoute]),
      history: createMemoryHistory({
        initialEntries: ["/ledger/open_ledger/example/journal"],
      }),
      context: { client: { query } } as unknown as RouterContext,
      // A held loader stays pending rather than swapping in a pending view.
      defaultPendingMs: Infinity,
    });
  }

  it("sends no GetLedgerCashFlow after the reader moves on to Journal", async () => {
    const membership = held<unknown>();
    const query = vi.fn((options: QueryOptions) =>
      options.query === GetLedgerCashFlowAccountsDocument
        ? membership.promise
        : Promise.resolve({ data: {} }),
    );
    const router = buildRouter(query);
    await router.load();
    render(<RouterProvider router={router} />);
    await screen.findByRole("heading", { name: "Journal" });

    act(() => {
      void router.navigate({ to: "/ledger/open_ledger/example/cash-flow" });
    });
    await waitFor(() =>
      expect(query).toHaveBeenCalledWith(
        expect.objectContaining({ query: GetLedgerCashFlowAccountsDocument }),
      ),
    );
    await act(() =>
      router.navigate({ to: "/ledger/open_ledger/example/journal" }),
    );

    await act(async () => {
      membership.release({
        data: {
          getLedgerAccountDirectives: [
            { account: "Assets:Bank:Checking", meta: null },
          ],
        },
      });
      await flush();
    });

    expect(router.state.location.pathname).toBe(
      "/ledger/open_ledger/example/journal",
    );
    expect(screen.getByRole("heading", { name: "Journal" })).toBeVisible();
    expect(screen.queryByText(/error/)).not.toBeInTheDocument();
    expect(
      query.mock.calls.some(
        ([options]) => options.query === GetLedgerCashFlowDocument,
      ),
    ).toBe(false);
  });

  it("still prefetches the report for a reader who stays", async () => {
    const query = vi.fn((options: QueryOptions) =>
      Promise.resolve(
        options.query === GetLedgerCashFlowAccountsDocument
          ? {
              data: {
                getLedgerAccountDirectives: [
                  { account: "Assets:Bank:Checking", meta: null },
                ],
              },
            }
          : { data: {} },
      ),
    );
    const router = buildRouter(query);
    await router.load();
    render(<RouterProvider router={router} />);
    await screen.findByRole("heading", { name: "Journal" });

    await act(() =>
      router.navigate({ to: "/ledger/open_ledger/example/cash-flow" }),
    );

    await screen.findByRole("heading", { name: "Cash Flow" });
    expect(query).toHaveBeenCalledWith(
      expect.objectContaining({ query: GetLedgerCashFlowDocument }),
    );
  });
});
