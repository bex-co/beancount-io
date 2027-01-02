import { LedgerDataService } from "../ledger-data-service";
import { authorizeLedger } from "@/features/ledger/utils/authorize-ledger";
import type { Identity } from "@/server/api/identity";
import { BadUserInputError } from "@/shared/errors";

// This suite exercises LedgerDataService's own behavior (Fava calls, response
// mapping) — authorizeLedger's own contract has its own dedicated suite
// (authorize-ledger.test.ts). Mocking it here keeps the two from re-testing
// the same thing and from needing a full owner/collaborator Fava simulation
// in every one of these cases.
jest.mock("@/features/ledger/utils/authorize-ledger", () => ({
  ...jest.requireActual("@/features/ledger/utils/authorize-ledger"),
  authorizeLedger: jest.fn(),
}));

const mockReports = {
  getLedgerAttributes: jest.fn(),
  getLedgerCommodities: jest.fn(),
  getLedgerEvents: jest.fn(),
  getLedgerDocuments: jest.fn(),
  getLedgerPayeeTransactions: jest.fn(),
  getLedgerNarrationTransactions: jest.fn(),
  getLedgerPayeeAccounts: jest.fn(),
  getLedgerErrors: jest.fn(),
  getLedgerManagedPrices: jest.fn(),
  getLedgerCurrencies: jest.fn(),
  getLedgerTags: jest.fn(),
  getLedgerYears: jest.fn(),
  getLedgerLinks: jest.fn(),
  getLedgerNarrations: jest.fn(),
  getLedgerPayees: jest.fn(),
  getLedgerAccountLastEntries: jest.fn(),
  getLedgerEntriesCountPerType: jest.fn(),
  getLedgerPostingsPerAccount: jest.fn(),
  getLedgerAccountReport: jest.fn(),
  getLedgerIntervalTotals: jest.fn(),
  getLedgerOptions: jest.fn(),
};

const mockFavaApiClient = { reports: mockReports };

const mockFavaClientFactory = {
  getPublicApiClient: jest.fn().mockResolvedValue(mockFavaApiClient),
};

const LEDGER_ID = "testowner/testledger";
const USER_ID = "user-123";
const IDENTITY: Identity = {
  userId: USER_ID,
  method: "oauth",
  scopes: new Set(),
};

const ok = <T>(data: T) => ({ data: { success: true, data } });

describe("LedgerDataService", () => {
  let service: LedgerDataService;

  beforeEach(() => {
    jest.clearAllMocks();
    (authorizeLedger as jest.Mock).mockResolvedValue({
      ledgerRepoId: 1,
      ownerUserId: USER_ID,
    });
    service = new LedgerDataService(mockFavaClientFactory as any, {} as any);
  });

  it("getAttributes — calls getLedgerAttributes and returns data", async () => {
    const attrs = {
      accounts: [],
      currencies: [],
      links: [],
      narrations: [],
      tags: [],
      years: [],
    };
    mockReports.getLedgerAttributes.mockResolvedValue(ok(attrs));

    const result = await service.getAttributes({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
    });

    expect(result).toEqual(attrs);
    expect(mockReports.getLedgerAttributes).toHaveBeenCalledWith(
      "testowner",
      "testledger",
    );
  });

  it("getCommodities — returns array from fava response", async () => {
    const commodities = [{ base: "BTC", quote: "USD", prices: [] }];
    mockReports.getLedgerCommodities.mockResolvedValue(ok(commodities));

    const result = await service.getCommodities({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
    });

    expect(result).toEqual(commodities);
  });

  it("getCommodities — passes the time window to the ledger service", async () => {
    mockReports.getLedgerCommodities.mockResolvedValue(ok([]));

    await service.getCommodities({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
      time: "2016",
    });

    expect(mockReports.getLedgerCommodities).toHaveBeenCalledWith(
      "testowner",
      "testledger",
      { time: "2016" },
    );
  });

  it("getEvents — passes filter params", async () => {
    mockReports.getLedgerEvents.mockResolvedValue(ok([]));

    await service.getEvents({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
      filter: "year:2024",
    });

    expect(mockReports.getLedgerEvents).toHaveBeenCalledWith(
      "testowner",
      "testledger",
      expect.objectContaining({ filter: "year:2024" }),
    );
  });

  it("getDocuments — passes filter params", async () => {
    mockReports.getLedgerDocuments.mockResolvedValue(ok([]));

    await service.getDocuments({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
      account: "Assets:Cash",
    });

    expect(mockReports.getLedgerDocuments).toHaveBeenCalledWith(
      "testowner",
      "testledger",
      expect.objectContaining({ account: "Assets:Cash" }),
    );
  });

  it.each([
    ["getEvents", "getLedgerEvents"],
    ["getDocuments", "getLedgerDocuments"],
  ] as const)("%s — omits null GraphQL filters", async (method, report) => {
    mockReports[report].mockResolvedValue(ok([]));

    // GraphQL passes null at runtime for a nullable argument explicitly set to null.
    const params = {
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
      account: null,
      filter: null,
      time: null,
    } as unknown as Parameters<LedgerDataService[typeof method]>[0];
    await service[method](params);

    expect(mockReports[report]).toHaveBeenCalledWith(
      "testowner",
      "testledger",
      {},
    );
  });

  it("getPayeeTransactions — passes payee param", async () => {
    mockReports.getLedgerPayeeTransactions.mockResolvedValue(ok(null));

    await service.getPayeeTransactions({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
      payee: "Starbucks",
    });

    expect(mockReports.getLedgerPayeeTransactions).toHaveBeenCalledWith(
      "testowner",
      "testledger",
      { payee: "Starbucks" },
    );
  });

  it("getNarrationTransactions — passes narration param", async () => {
    mockReports.getLedgerNarrationTransactions.mockResolvedValue(ok(null));

    await service.getNarrationTransactions({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
      narration: "lunch",
    });

    expect(mockReports.getLedgerNarrationTransactions).toHaveBeenCalledWith(
      "testowner",
      "testledger",
      { narration: "lunch" },
    );
  });

  it("getPayeeAccounts — returns string array", async () => {
    mockReports.getLedgerPayeeAccounts.mockResolvedValue(
      ok(["Assets:Cash", "Expenses:Food"]),
    );

    const result = await service.getPayeeAccounts({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
      payee: "Walmart",
    });

    expect(result).toEqual(["Assets:Cash", "Expenses:Food"]);
  });

  it("getErrors — returns array of errors", async () => {
    const errors = [{ message: "syntax error", source: null, entry: null }];
    mockReports.getLedgerErrors.mockResolvedValue(ok(errors));

    const result = await service.getErrors({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
    });

    expect(result).toEqual(errors);
  });

  // w21/188: the engine's warnings are not what bean-check fails on.
  it("getErrors — leaves the engine's warnings out unless asked", async () => {
    const warning = {
      message: "Transaction has only one posting",
      severity: "warning",
    };
    const error = { message: "does not balance", severity: "error" };
    mockReports.getLedgerErrors.mockResolvedValue(ok([warning, error]));

    expect(
      await service.getErrors({ ledgerId: LEDGER_ID, identity: IDENTITY }),
    ).toEqual([error]);
    expect(
      await service.getErrors({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        includeWarnings: true,
      }),
    ).toEqual([warning, error]);
  });

  // w31-routine/470: one page of the errors, counted whole, warnings left out.
  describe("getErrorPage", () => {
    const errors = Array.from({ length: 5 }, (_, i) => ({
      message: `error ${i}`,
      severity: "error",
    }));
    const page = (limit?: number | null, offset?: number | null) =>
      service.getErrorPage({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        limit,
        offset,
      });

    beforeEach(() => {
      mockReports.getLedgerErrors.mockResolvedValue(
        ok([...errors, { message: "one posting", severity: "warning" }]),
      );
    });

    it("returns every error without a limit, and counts them", async () => {
      expect(await page()).toEqual({ errors, total: 5 });
      expect(await page(null, null)).toEqual({ errors, total: 5 });
    });

    it("slices by offset and limit in the ledger's order", async () => {
      expect(await page(2, 1)).toEqual({
        errors: errors.slice(1, 3),
        total: 5,
      });
      expect(await page(undefined, 3)).toEqual({
        errors: errors.slice(3),
        total: 5,
      });
      expect(await page(10, 5)).toEqual({ errors: [], total: 5 });
    });

    it.each([
      [0, undefined, "limit"],
      [1001, undefined, "limit"],
      [1.5, undefined, "limit"],
      [undefined, -1, "offset"],
      [undefined, 0.5, "offset"],
    ])(
      "refuses limit %p offset %p before reading the ledger",
      async (limit, offset, field) => {
        const refusal = await page(limit, offset).catch((error) => error);
        expect(refusal).toBeInstanceOf(BadUserInputError);
        expect(refusal.metadata).toMatchObject({ field });
        expect(mockReports.getLedgerErrors).not.toHaveBeenCalled();
      },
    );
  });

  it("getManagedPrices — authorizes a report read, then returns the ledger's status records", async () => {
    const status = [
      {
        url: "https://beancount.io/prices/BTC-USD",
        alias: "BTC-USD",
        freshness: "unavailable",
        error: "fetch failed (status): 404",
      },
    ];
    mockReports.getLedgerManagedPrices.mockResolvedValue(ok(status));

    const result = await service.getManagedPrices({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
    });

    expect(result).toEqual(status);
    expect(mockReports.getLedgerManagedPrices).toHaveBeenCalledWith(
      "testowner",
      "testledger",
    );
    expect(authorizeLedger).toHaveBeenCalledWith(
      IDENTITY,
      LEDGER_ID,
      "ledger.reports.read",
      expect.anything(),
    );
  });

  it("getManagedPrices — a denied read never reaches the ledger service", async () => {
    (authorizeLedger as jest.Mock).mockRejectedValue(new Error("denied"));

    await expect(
      service.getManagedPrices({ ledgerId: LEDGER_ID, identity: IDENTITY }),
    ).rejects.toThrow("denied");
    expect(mockReports.getLedgerManagedPrices).not.toHaveBeenCalled();
  });

  it("getCurrencies — returns string array", async () => {
    mockReports.getLedgerCurrencies.mockResolvedValue(ok(["USD", "EUR"]));

    const result = await service.getCurrencies({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
    });

    expect(result).toEqual(["USD", "EUR"]);
  });

  it("getTags — returns string array", async () => {
    mockReports.getLedgerTags.mockResolvedValue(ok(["trip", "home"]));

    const result = await service.getTags({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
    });

    expect(result).toEqual(["trip", "home"]);
  });

  it("getYears — returns string array", async () => {
    mockReports.getLedgerYears.mockResolvedValue(ok(["2022", "2023", "2024"]));

    const result = await service.getYears({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
    });

    expect(result).toEqual(["2022", "2023", "2024"]);
  });

  it("getLinks — returns string array", async () => {
    mockReports.getLedgerLinks.mockResolvedValue(ok(["lnk1", "lnk2"]));

    const result = await service.getLinks({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
    });

    expect(result).toEqual(["lnk1", "lnk2"]);
  });

  it("getNarrations — returns string array", async () => {
    mockReports.getLedgerNarrations.mockResolvedValue(
      ok(["lunch", "groceries"]),
    );

    const result = await service.getNarrations({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
    });

    expect(result).toEqual(["lunch", "groceries"]);
  });

  it("getPayees — returns string array", async () => {
    mockReports.getLedgerPayees.mockResolvedValue(ok(["Amazon", "Starbucks"]));

    const result = await service.getPayees({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
    });

    expect(result).toEqual(["Amazon", "Starbucks"]);
  });

  it("getAccountLastEntries — filters out nullish params before forwarding", async () => {
    mockReports.getLedgerAccountLastEntries.mockResolvedValue(ok([]));

    await service.getAccountLastEntries({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
    });

    const call = mockReports.getLedgerAccountLastEntries.mock.calls[0];
    const params = call[2];
    expect(params).not.toHaveProperty("account");
  });

  it("getEntriesCountPerType — returns array", async () => {
    const counts = [{ type: "Transaction", count: 42 }];
    mockReports.getLedgerEntriesCountPerType.mockResolvedValue(ok(counts));

    const result = await service.getEntriesCountPerType({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
    });

    expect(result).toEqual(counts);
  });

  it("getPostingsPerAccount — forwards filters and returns array", async () => {
    const counts = [
      { account: "Assets:Crypto:Binance:BTC", count: 1 },
      { account: "Liabilities:Crypto:Binance:Margin", count: 2 },
    ];
    mockReports.getLedgerPostingsPerAccount.mockResolvedValue(ok(counts));

    const result = await service.getPostingsPerAccount({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
      account: "Liabilities:Crypto:Binance:Margin",
      time: "2025",
      filter: "#crypto",
    });

    expect(result).toEqual(counts);
    expect(mockReports.getLedgerPostingsPerAccount).toHaveBeenCalledWith(
      "testowner",
      "testledger",
      {
        account: "Liabilities:Crypto:Binance:Margin",
        time: "2025",
        filter: "#crypto",
      },
    );
  });

  it("getAccountReport — passes accountName as account_name", async () => {
    const rows = [{ date: "2026-08-31", balance: { USD: "5" } }];
    const report = {
      linechart_data: rows,
      interval_totals_data: rows,
      account_balance_data: rows,
    };
    mockReports.getLedgerAccountReport.mockResolvedValue(ok(report));

    expect(
      await service.getAccountReport({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        accountName: "Assets:Cash",
      }),
    ).toEqual({ ...report, warnings: [] });

    expect(mockReports.getLedgerAccountReport).toHaveBeenCalledWith(
      "testowner",
      "testledger",
      expect.objectContaining({ account_name: "Assets:Cash" }),
    );
  });

  // w31-routine/040: empty or whitespace-only accountName must fail fast before
  // authorizing or hitting the ledger service.
  it.each(["", "  ", "\t", "\n"])(
    "getAccountReport — refuses empty or whitespace-only accountName=%j as BadUserInputError before calling the ledger",
    async (blankAccountName) => {
      mockReports.getLedgerAccountReport.mockResolvedValue(
        ok({
          linechart_data: [],
          interval_totals_data: [],
          account_balance_data: [],
        }),
      );

      const failure = await service
        .getAccountReport({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          accountName: blankAccountName,
        })
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(BadUserInputError);
      expect(failure).toMatchObject({
        category: "BAD_USER_INPUT",
        metadata: { field: "accountName" },
      });
      expect(authorizeLedger).not.toHaveBeenCalled();
      expect(mockFavaClientFactory.getPublicApiClient).not.toHaveBeenCalled();
      expect(mockReports.getLedgerAccountReport).not.toHaveBeenCalled();
    },
  );

  it("getIntervalTotals — passes accountName as account_name", async () => {
    mockReports.getLedgerIntervalTotals.mockResolvedValue(ok([]));

    await service.getIntervalTotals({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
      accountName: "Expenses:Food",
    });

    expect(mockReports.getLedgerIntervalTotals).toHaveBeenCalledWith(
      "testowner",
      "testledger",
      expect.objectContaining({ account_name: "Expenses:Food" }),
    );
  });

  it("getIntervalTotals — continues accepting empty accountName for all accounts", async () => {
    mockReports.getLedgerIntervalTotals.mockResolvedValue(ok([]));

    await service.getIntervalTotals({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
      accountName: "",
    });

    expect(mockReports.getLedgerIntervalTotals).toHaveBeenCalledWith(
      "testowner",
      "testledger",
      expect.objectContaining({ account_name: "" }),
    );
  });

  it("getIntervalTotalsForSummary — continues accepting empty accountName for all accounts", async () => {
    mockReports.getLedgerIntervalTotals.mockResolvedValue(ok([]));
    mockReports.getLedgerOptions.mockResolvedValue(
      ok({ operating_currency: ["USD"] }),
    );

    const result = await service.getIntervalTotalsForSummary({
      ledgerId: LEDGER_ID,
      identity: IDENTITY,
      accountName: "",
    });

    expect(result).toEqual({
      data: [],
      operatingCurrencies: ["USD"],
      warnings: [],
    });
    expect(mockReports.getLedgerIntervalTotals).toHaveBeenCalledWith(
      "testowner",
      "testledger",
      expect.objectContaining({ account_name: "" }),
    );
    expect(mockReports.getLedgerOptions).toHaveBeenCalledWith(
      "testowner",
      "testledger",
    );
  });

  // w31-routine/045: whitespace-only accountName (non-empty) must fail fast before
  // authorizing or hitting the ledger service on both interval-totals paths.
  it.each(["  ", "\t", "\n"])(
    "getIntervalTotals & getIntervalTotalsForSummary — refuse whitespace-only accountName=%j as BadUserInputError before calling the ledger",
    async (blankAccountName) => {
      mockReports.getLedgerIntervalTotals.mockResolvedValue(ok([]));
      mockReports.getLedgerOptions.mockResolvedValue(
        ok({ operating_currency: ["USD"] }),
      );

      for (const call of [
        () =>
          service.getIntervalTotals({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            accountName: blankAccountName,
          }),
        () =>
          service.getIntervalTotalsForSummary({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            accountName: blankAccountName,
          }),
      ]) {
        const failure = await call().catch((error: unknown) => error);
        expect(failure).toBeInstanceOf(BadUserInputError);
        expect(failure).toMatchObject({
          category: "BAD_USER_INPUT",
          metadata: { field: "accountName" },
        });
      }

      expect(authorizeLedger).not.toHaveBeenCalled();
      expect(mockFavaClientFactory.getPublicApiClient).not.toHaveBeenCalled();
      expect(mockReports.getLedgerIntervalTotals).not.toHaveBeenCalled();
      expect(mockReports.getLedgerOptions).not.toHaveBeenCalled();
    },
  );

  it("passes the identity's userId to getPublicApiClient for all methods", async () => {
    mockReports.getLedgerCurrencies.mockResolvedValue(ok([]));

    await service.getCurrencies({
      ledgerId: LEDGER_ID,
      identity: { ...IDENTITY, userId: "specific-user" },
    });

    expect(mockFavaClientFactory.getPublicApiClient).toHaveBeenCalledWith(
      LEDGER_ID,
      "specific-user",
    );
  });
});
