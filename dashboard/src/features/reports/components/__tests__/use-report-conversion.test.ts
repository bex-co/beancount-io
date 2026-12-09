import { act, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LedgerProvider, useLedger } from "@/common/providers/ledger-provider";
import type { LedgerProviderContextType } from "@/common/providers/ledger-provider";
import { accountJournalSearchSchema } from "../../account/search";
import { viewSearchSchema as balanceSheetSearch } from "../../balance-sheet/search";
import { viewSearchSchema as cashFlowSearch } from "../../cash-flow/search";
import { incomeStatementSearchSchema } from "../../income-statement/search";
import { viewSearchSchema as trialBalanceSearch } from "../../trial-balance/search";
import {
  reportConversionCookieKey,
  resolveReportConversion,
  storedReportConversion,
} from "../../lib/report-conversion";
import { useReportConversion as useRouteReportConversion } from "../use-report-conversion";

const { cookies, setCookieCalls } = vi.hoisted(() => ({
  cookies: new Map<string, string>(),
  setCookieCalls: [] as Array<{ key: string; options: unknown }>,
}));
const router = vi.hoisted(() => ({
  search: {} as Record<string, unknown>,
  navigate: vi.fn(),
}));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useSearch: () => router.search,
  useNavigate: () => router.navigate,
}));

vi.mock("@/common/hooks/use-cookie-storage-state/cookie", () => ({
  getCookie: (key: string) => cookies.get(key),
  setCookie: (key: string, value: string, options: unknown) => {
    cookies.set(key, value);
    setCookieCalls.push({ key, options });
  },
  removeCookie: (key: string) => cookies.delete(key),
}));

const LEDGER_A = "alice/books";
const LEDGER_B = "alice/business";

function useReportConversion(ledgerId: string, currencies: readonly string[]) {
  return useRouteReportConversion(
    "/ledger/$ledgerOwner/$ledgerName/balance-sheet",
    ledgerId,
    currencies,
  );
}

afterEach(() => {
  cookies.clear();
  setCookieCalls.length = 0;
  router.search = {};
  router.navigate.mockClear();
});

describe("useReportConversion", () => {
  it("starts at cost when the ledger has no stored choice", () => {
    const { result } = renderHook(() => useReportConversion(LEDGER_A, ["USD"]));
    expect(result.current[0]).toBe("at_cost");
  });

  it("opens a shared conversion without replacing the reader's preference", () => {
    cookies.set(reportConversionCookieKey(LEDGER_A), "units");
    router.search = { conversion: "at_value" };
    const { result } = renderHook(() => useReportConversion(LEDGER_A, ["USD"]));
    expect(result.current[0]).toBe("at_value");
    expect(setCookieCalls).toEqual([]);
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it("replaces an unavailable URL conversion while preserving other search params", () => {
    cookies.set(reportConversionCookieKey(LEDGER_A), "units");
    router.search = { conversion: "BOGUS", time: "2016", view: "assets" };
    const { result } = renderHook(() => useReportConversion(LEDGER_A, ["USD"]));
    expect(result.current[0]).toBe("units");
    expect(router.navigate).toHaveBeenCalledWith(
      expect.objectContaining({ replace: true, resetScroll: false }),
    );
    expect(router.navigate.mock.calls[0][0].search(router.search)).toEqual({
      conversion: "units",
      time: "2016",
      view: "assets",
    });
  });

  it("opens the next report page for the same ledger with the choice made on the last one", () => {
    const balanceSheet = renderHook(() =>
      useReportConversion(LEDGER_A, ["USD"]),
    );
    act(() => balanceSheet.result.current[1]("units"));
    expect(balanceSheet.result.current[0]).toBe("units");
    balanceSheet.unmount();

    const incomeStatement = renderHook(() =>
      useReportConversion(LEDGER_A, ["USD"]),
    );
    expect(incomeStatement.result.current[0]).toBe("units");
    expect(setCookieCalls).toEqual([
      {
        key: reportConversionCookieKey(LEDGER_A),
        options: expect.objectContaining({ expires: 365, path: "/" }),
      },
    ]);
  });

  it("keeps each ledger's choice separate", () => {
    const { result } = renderHook(() => useReportConversion(LEDGER_A, ["USD"]));
    act(() => result.current[1]("at_value"));

    const other = renderHook(() => useReportConversion(LEDGER_B, ["USD"]));
    expect(other.result.current[0]).toBe("at_cost");
  });

  it("follows the ledger when a mounted page switches ledgers", () => {
    cookies.set(reportConversionCookieKey(LEDGER_B), "units");
    const { result, rerender } = renderHook(
      ({ ledgerId }) => useReportConversion(ledgerId, ["USD"]),
      { initialProps: { ledgerId: LEDGER_A } },
    );
    act(() => result.current[1]("at_value"));

    rerender({ ledgerId: LEDGER_B });
    expect(result.current[0]).toBe("units");

    rerender({ ledgerId: LEDGER_A });
    expect(result.current[0]).toBe("at_value");
  });

  it("accepts the ledger's primary currency but not a currency it does not offer", () => {
    cookies.set(reportConversionCookieKey(LEDGER_A), "EUR");
    expect(
      renderHook(() => useReportConversion(LEDGER_A, ["EUR"])).result
        .current[0],
    ).toBe("EUR");
    expect(
      renderHook(() => useReportConversion(LEDGER_A, ["USD"])).result
        .current[0],
    ).toBe("at_cost");
  });

  it("accepts a stored choice in any of the ledger's operating currencies, not just the first", () => {
    cookies.set(reportConversionCookieKey(LEDGER_A), "EUR");
    expect(
      renderHook(() => useReportConversion(LEDGER_A, ["USD", "EUR"])).result
        .current[0],
    ).toBe("EUR");
  });
});

describe("conversion in report route search", () => {
  it.each([
    ["Balance Sheet", balanceSheetSearch],
    ["Income Statement", incomeStatementSearchSchema],
    ["Trial Balance", trialBalanceSearch],
    ["Cash Flow", cashFlowSearch],
    ["Account", accountJournalSearchSchema],
  ])("keeps a valid conversion shape on %s", (_label, schema) => {
    expect(schema.parse({ conversion: "at_value" }).conversion).toBe(
      "at_value",
    );
    expect(schema.parse({ conversion: "EUR" }).conversion).toBe("EUR");
    expect(
      schema.parse({ conversion: ["units", "at_cost"] }).conversion,
    ).toBeUndefined();
    expect(schema.parse({ conversion: "<bogus>" }).conversion).toBeUndefined();
  });
});

describe("resolveReportConversion with `conversion-currencies`", () => {
  it("uses the shared link over the saved conversion and falls back for an unavailable currency", () => {
    expect(resolveReportConversion("units", ["USD", "EUR"], "at_value")).toBe(
      "at_value",
    );
    expect(resolveReportConversion("at_cost", ["USD", "EUR"], "EUR")).toBe(
      "EUR",
    );
    expect(resolveReportConversion("units", ["USD", "EUR"], "BOGUS")).toBe(
      "units",
    );
  });

  it("keeps a stored currency the option lists though the ledger does not operate in it", () => {
    expect(resolveReportConversion("BTC", ["USD", "EUR", "BTC"])).toBe("BTC");
    expect(resolveReportConversion("CHF", ["USD", "EUR", "BTC"])).toBe(
      "at_cost",
    );
  });

  it("reopens a USD ledger's reports in the EUR it lists, as the selector offers it", () => {
    cookies.set(reportConversionCookieKey(LEDGER_A), "EUR");
    const ledgerData = {
      name: "books",
      description: null,
      options: { operatingCurrency: ["USD"] },
      favaOptions: { conversionCurrencies: ["USD", "EUR", "BTC"] },
    } as unknown as LedgerProviderContextType["ledgerData"];
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(
        LedgerProvider,
        { ledgerName: "books", ledgerOwner: "alice", ledgerData },
        children,
      );
    const { result } = renderHook(
      () => useReportConversion(LEDGER_A, useLedger().conversionCurrencies),
      { wrapper },
    );
    expect(result.current[0]).toBe("EUR");
  });
});

describe("storedReportConversion", () => {
  it("returns the stored choice for the loader's prefetch", () => {
    cookies.set(reportConversionCookieKey(LEDGER_A), "at_value");
    expect(storedReportConversion(LEDGER_A)).toBe("at_value");
    expect(storedReportConversion(LEDGER_B)).toBe("at_cost");
  });

  it("ignores a malformed cookie instead of sending it to the API", () => {
    cookies.set(reportConversionCookieKey(LEDGER_A), "at_cost) { x }");
    expect(storedReportConversion(LEDGER_A)).toBe("at_cost");
  });
});
