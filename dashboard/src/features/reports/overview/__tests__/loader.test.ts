import { afterEach, describe, expect, it, vi } from "vitest";
import { getCookie } from "@/common/hooks/use-cookie-storage-state/cookie";
import type { RouterContext } from "@/common/types/router-context";
import {
  GetLedgerAccountMetaDocument,
  GetLedgerDocument,
  GetLedgerFileDocument,
  GetLedgerJournalDocument,
  GetLedgerOverviewDocument,
  GetLedgerOverviewValuationDocument,
} from "@/graphql/definitions";
import { overviewLoader } from "../loader";
import { recentTransactionsVariables } from "../lib/recent-transactions";
import { toLocalISODate } from "../lib/overview-utils";
import { flush, outcomeNow } from "@/test/loader-outcome";

vi.mock("@/common/hooks/use-cookie-storage-state/cookie", () => ({
  getCookie: vi.fn(),
}));

const today = "2026-11-18";

type QueryOptions = { query: unknown; variables?: Record<string, unknown> };

function loaderInput(
  query: (options: QueryOptions) => Promise<unknown>,
  month?: string,
) {
  return {
    params: { ledgerOwner: "open_ledger", ledgerName: "example" },
    context: { client: { query } } as unknown as RouterContext,
    deps: {
      account: "Assets:Checking",
      filter: "",
      time: "2025",
      month,
    },
    abortController: new AbortController(),
    preload: false,
    cause: "enter" as const,
    location: {} as never,
  };
}

function pending() {
  return new Promise<never>(() => {});
}

// The reads the page renders from: flows at cost, balances at market, and the
// newest transactions, which say where the ledger's data ends.
const PRIMARY = [
  GetLedgerOverviewDocument,
  GetLedgerOverviewValuationDocument,
  GetLedgerJournalDocument,
];

describe("overviewLoader", () => {
  afterEach(() => {
    vi.mocked(getCookie).mockReset();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it.each([
    ["2017-09-01T03:00:00Z", "America/Los_Angeles", "2017-08-31"],
    ["2017-08-31T20:00:00Z", "Asia/Tokyo", "2017-09-01"],
  ])(
    "loads the stored reader's day at %s in %s",
    async (instant, zone, day) => {
      vi.stubEnv("SSR", true);
      vi.useFakeTimers({ now: new Date(instant), toFake: ["Date"] });
      vi.mocked(getCookie).mockReturnValue(zone);
      const query = vi.fn((_options: QueryOptions) =>
        Promise.resolve({ data: {} }),
      );
      const input = loaderInput(query);
      input.deps.account = "";
      input.deps.time = "";

      await expect(overviewLoader(input)).resolves.toMatchObject({
        today: day,
      });
      expect(getCookie).toHaveBeenCalledWith("tz");
      expect(query).toHaveBeenCalledWith({
        query: GetLedgerJournalDocument,
        variables: recentTransactionsVariables({
          ledgerId: "open_ledger/example",
          account: "",
          time: "",
          filter: "",
          today: day,
        }),
      });
    },
  );

  it.each([undefined, "Invalid/Time_Zone"])(
    "uses the server's own day when the stored timezone is %s",
    async (zone) => {
      vi.stubEnv("SSR", true);
      vi.mocked(getCookie).mockReturnValue(zone);
      const now = new Date("2017-09-01T03:00:00Z");
      vi.useFakeTimers({ now, toFake: ["Date"] });
      const query = vi.fn(() => Promise.resolve({ data: {} }));

      await expect(overviewLoader(loaderInput(query))).resolves.toMatchObject({
        today: toLocalISODate(now),
      });
    },
  );

  it("resolves once the primary reads are cached even while README and metadata are still loading", async () => {
    vi.stubEnv("SSR", false);
    vi.useFakeTimers({ now: new Date(2026, 10, 18, 12), toFake: ["Date"] });
    const query = vi.fn((options: QueryOptions) =>
      PRIMARY.includes(options.query as never)
        ? Promise.resolve({ data: {} })
        : pending(),
    );

    // The day it read through, so the page hydrates with the same one
    // (w5/1217).
    await expect(overviewLoader(loaderInput(query))).resolves.toEqual({
      readme: undefined,
      today,
    });

    const requested = query.mock.calls.map(([options]) => options);
    expect(requested).toEqual(
      expect.arrayContaining([
        {
          query: GetLedgerFileDocument,
          variables: { ledgerId: "open_ledger/example", path: "README.md" },
        },
        {
          query: GetLedgerAccountMetaDocument,
          variables: { ledgerId: "open_ledger/example" },
        },
        {
          query: GetLedgerOverviewDocument,
          variables: {
            ledgerId: "open_ledger/example",
            account: "Assets:Checking",
            filter: "",
            time: "2025",
            interval: "monthly",
            conversion: "at_cost",
          },
        },
        {
          // No conversion variable: the document values balances at market.
          query: GetLedgerOverviewValuationDocument,
          variables: {
            ledgerId: "open_ledger/example",
            account: "Assets:Checking",
            filter: "",
            time: "2025",
            interval: "monthly",
          },
        },
        {
          // The same variables Recent activity reads, so it is a cache hit.
          query: GetLedgerJournalDocument,
          variables: recentTransactionsVariables({
            ledgerId: "open_ledger/example",
            account: "Assets:Checking",
            filter: "",
            time: "2025",
            today,
          }),
        },
        {
          // The ledger's own newest transactions, with no filter: they say
          // where its data ends (w5/1255).
          query: GetLedgerJournalDocument,
          variables: recentTransactionsVariables({
            ledgerId: "open_ledger/example",
            account: "",
            filter: "",
            time: "",
            today,
          }),
        },
      ]),
    );
    expect(requested).toHaveLength(6);
  });

  it("waits for the market read, so no balance renders at cost first", async () => {
    vi.stubEnv("SSR", false);
    const query = vi.fn((options: QueryOptions) =>
      options.query === GetLedgerOverviewDocument
        ? Promise.resolve({ data: {} })
        : pending(),
    );

    const settled = vi.fn();
    void overviewLoader(loaderInput(query)).then(settled);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(settled).not.toHaveBeenCalled();
  });

  it("starts the optional panels before awaiting the overview", async () => {
    vi.stubEnv("SSR", false);
    const order: unknown[] = [];
    const query = vi.fn((options: QueryOptions) => {
      order.push(options.query);
      return PRIMARY.includes(options.query as never)
        ? Promise.resolve({ data: {} })
        : pending();
    });

    await overviewLoader(loaderInput(query));

    expect(order.indexOf(GetLedgerOverviewDocument)).toBe(2);
    expect(order.indexOf(GetLedgerOverviewValuationDocument)).toBe(3);
    expect(order.indexOf(GetLedgerJournalDocument)).toBe(4);
  });

  it("leaves an overview failure to the page's own error state", async () => {
    vi.stubEnv("SSR", false);
    const query = vi.fn((options: QueryOptions) =>
      PRIMARY.includes(options.query as never)
        ? Promise.reject(new Error("ledger failed to load"))
        : pending(),
    );

    await expect(overviewLoader(loaderInput(query))).resolves.toEqual({
      readme: undefined,
      today: expect.any(String),
    });
  });

  it("leaves a market-read failure to the balance modules", async () => {
    vi.stubEnv("SSR", false);
    const query = vi.fn((options: QueryOptions) => {
      if (options.query === GetLedgerOverviewValuationDocument) {
        return Promise.reject(new Error("prices failed to load"));
      }
      return PRIMARY.includes(options.query as never)
        ? Promise.resolve({ data: {} })
        : pending();
    });

    await expect(overviewLoader(loaderInput(query))).resolves.toEqual({
      readme: undefined,
      today: expect.any(String),
    });
  });

  it("does not start README during SSR unless resolved ledger visibility is public, and leaves metadata optional", async () => {
    vi.stubEnv("SSR", true);
    const query = vi.fn((_options: QueryOptions) =>
      Promise.resolve({ data: {} }),
    );

    await overviewLoader(loaderInput(query));

    // A server render still carries every primary read, and under a filter
    // the ledger's own newest transactions.
    expect(query).toHaveBeenCalledTimes(5);
    expect(query.mock.calls.map(([options]) => options.query)).toEqual([
      GetLedgerDocument,
      ...PRIMARY,
      GetLedgerJournalDocument,
    ]);
  });

  it("uses destination loader deps rather than a global URL snapshot", async () => {
    vi.stubEnv("SSR", false);
    vi.useFakeTimers({ now: new Date(2026, 10, 18, 12), toFake: ["Date"] });
    const query = vi.fn(() => Promise.resolve({ data: {} }));
    const input = loaderInput(query);
    input.deps = {
      account: "",
      filter: "payee:Rent",
      time: "2025-10",
      month: undefined,
    };

    await overviewLoader(input);

    for (const document of [
      GetLedgerOverviewDocument,
      GetLedgerOverviewValuationDocument,
    ]) {
      const call = query.mock.calls.find(
        ([options]) => options.query === document,
      );
      const variables = call?.[0].variables as Record<string, unknown>;
      expect(variables).toMatchObject({
        filter: "payee:Rent",
        time: "2025-10",
      });
    }
    expect(query).toHaveBeenCalledWith({
      query: GetLedgerJournalDocument,
      variables: recentTransactionsVariables({
        ledgerId: "open_ledger/example",
        account: "",
        filter: "payee:Rent",
        time: "2025-10",
        today,
      }),
    });
  });
});

describe("overviewLoader, the opening month's balances", () => {
  const interval = (date: string, amount: string) => ({
    date,
    balance: { USD: amount },
    accountBalances: {},
  });
  const flows = {
    data: {
      getLedgerOverview: {
        incomeIntervalData: [
          interval("2025-08-31", "-9000"),
          interval("2025-09-30", "-9400"),
          interval("2025-10-31", "-4600"),
        ],
        expensesIntervalData: [
          interval("2025-08-31", "7800"),
          interval("2025-09-30", "7500"),
          interval("2025-10-31", "2400"),
        ],
      },
    },
  };
  // The newest entry: the data stops on 11 October.
  const newest = {
    data: { getLedgerJournal: { data: [{ date: "2025-10-11" }] } },
  };
  const publicLedger = {
    data: {
      getLedger: {
        private: false,
        permissions: { admin: false, pull: true, push: false },
      },
    },
  };
  const monthRead = {
    query: GetLedgerOverviewValuationDocument,
    variables: {
      ledgerId: "open_ledger/example",
      account: "",
      filter: "",
      time: "2025-09",
      interval: "monthly",
    },
  };

  function serve(monthBalances: () => Promise<unknown>) {
    return vi.fn((options: QueryOptions) => {
      if (options.query === GetLedgerOverviewDocument)
        return Promise.resolve(flows);
      if (options.query === GetLedgerJournalDocument)
        return Promise.resolve(newest);
      if (options.query === GetLedgerDocument)
        return Promise.resolve(publicLedger);
      if (options.query === GetLedgerOverviewValuationDocument)
        return options.variables?.time === "2025-09"
          ? monthBalances()
          : Promise.resolve({ data: {} });
      return pending();
    });
  }

  function unfiltered(
    query: (options: QueryOptions) => Promise<unknown>,
    month?: string,
  ) {
    const input = loaderInput(query, month);
    input.deps = { account: "", filter: "", time: "", month };
    return input;
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("reads the balances at the close of a month before the data's last, as the page will", async () => {
    vi.stubEnv("SSR", true);
    // A year after the ledger stopped part-way through October, a public
    // reader opens on September: Financial position shows its close, and
    // a server render must already hold those rows.
    vi.useFakeTimers({ now: new Date(2026, 10, 16, 12), toFake: ["Date"] });
    const query = serve(() => Promise.resolve({ data: {} }));

    await overviewLoader(unfiltered(query));

    expect(query.mock.calls.map(([options]) => options)).toContainEqual(
      monthRead,
    );
  });

  it.each([
    ["2025-08", "2025-08"],
    ["2024-01", "2025-09"],
  ])(
    "prefetches the selected balances for month=%s on the server",
    async (month, expected) => {
      vi.stubEnv("SSR", true);
      vi.useFakeTimers({ now: new Date(2026, 10, 16, 12), toFake: ["Date"] });
      const query = serve(() => Promise.resolve({ data: {} }));

      await overviewLoader(unfiltered(query, month));

      const valuations = query.mock.calls
        .map(([options]) => options)
        .filter(
          (options) => options.query === GetLedgerOverviewValuationDocument,
        );
      expect(valuations.map((options) => options.variables?.time)).toEqual([
        "",
        expected,
      ]);
    },
  );

  it("waits for that read, so the rows never render as placeholders", async () => {
    vi.stubEnv("SSR", false);
    vi.useFakeTimers({ now: new Date(2026, 10, 16, 12), toFake: ["Date"] });
    const query = serve(pending);

    const settled = vi.fn();
    void overviewLoader(unfiltered(query)).then(settled);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(query.mock.calls.map(([options]) => options)).toContainEqual(
      monthRead,
    );
    expect(settled).not.toHaveBeenCalled();
  });

  it("starts no month read once the reader leaves while the flows load (w3-routine/680)", async () => {
    vi.stubEnv("SSR", false);
    vi.useFakeTimers({ now: new Date(2026, 10, 16, 12), toFake: ["Date"] });
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const served = serve(() => Promise.resolve({ data: {} }));
    const query = vi.fn((options: QueryOptions) =>
      options.query === GetLedgerOverviewDocument
        ? held.then(() => served(options))
        : served(options),
    );
    const input = unfiltered(query);

    const loading = overviewLoader(input);
    input.abortController.abort();
    const stopped = await outcomeNow(loading);
    release();
    await flush();

    // The flows still arrive, but neither the ledger nor the month is read.
    expect(served).toHaveBeenCalledWith(
      expect.objectContaining({ query: GetLedgerOverviewDocument }),
    );
    expect(query.mock.calls.map(([options]) => options.query)).toEqual([
      GetLedgerFileDocument,
      GetLedgerAccountMetaDocument,
      ...PRIMARY,
    ]);
    expect(stopped).toBe("AbortError");
  });

  it("starts no read for a reader who left before the loader ran (w3-routine/680)", async () => {
    vi.stubEnv("SSR", true);
    const query = serve(() => Promise.resolve({ data: {} }));
    const input = unfiltered(query);
    input.abortController.abort();

    await expect(overviewLoader(input)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(query).not.toHaveBeenCalled();
  });

  it("prefetches the current month's balances through today", async () => {
    vi.stubEnv("SSR", false);
    // The running month can hold scheduled entries after this day.
    vi.useFakeTimers({ now: new Date(2025, 9, 20, 12), toFake: ["Date"] });
    const query = serve(() => Promise.resolve({ data: {} }));

    await overviewLoader(unfiltered(query));

    expect(
      query.mock.calls
        .filter(
          ([options]) => options.query === GetLedgerOverviewValuationDocument,
        )
        .map(([options]) => options.variables?.time),
    ).toEqual(["", "2025-10-01 - 2025-10-20"]);
  });
});

describe("overviewLoader under a filter that ends before the ledger does (w5/1255)", () => {
  // open_ledger/example runs to 2017-09-08; `?time=2016-Q3`'s last entry is
  // 2016-09-29, a day before its month ends.
  const interval = (date: string) => ({
    date,
    balance: { USD: "4000" },
    accountBalances: {},
  });
  const quarter = ["2016-07-31", "2016-08-31", "2016-09-30"];
  const flows = {
    data: {
      getLedgerOverview: {
        incomeIntervalData: quarter.map(interval),
        expensesIntervalData: quarter.map(interval),
      },
    },
  };
  const newest = (date: string) => ({
    data: { getLedgerJournal: { data: [{ date }] } },
  });
  const owner = {
    data: {
      getLedger: {
        private: false,
        permissions: { admin: true, pull: true, push: true },
      },
    },
  };

  function serve(ledgerJournal: () => Promise<unknown>) {
    return vi.fn((options: QueryOptions) => {
      const variables = options.variables as {
        query?: { time?: string };
      };
      if (options.query === GetLedgerOverviewDocument)
        return Promise.resolve(flows);
      if (options.query === GetLedgerJournalDocument)
        return variables.query?.time
          ? Promise.resolve(newest("2016-09-29"))
          : ledgerJournal();
      if (options.query === GetLedgerDocument) return Promise.resolve(owner);
      if (options.query === GetLedgerOverviewValuationDocument)
        return Promise.resolve({ data: {} });
      return pending();
    });
  }

  function quarterView(query: (options: QueryOptions) => Promise<unknown>) {
    const input = loaderInput(query);
    input.deps = { account: "", filter: "", time: "2016-Q3", month: undefined };
    return input;
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("reads September's close, the month the page opens on, not August's", async () => {
    vi.stubEnv("SSR", true);
    vi.useFakeTimers({ now: new Date(2026, 11, 7, 12), toFake: ["Date"] });
    const query = serve(() => Promise.resolve(newest("2017-09-08")));

    await overviewLoader(quarterView(query));

    const valuations = query.mock.calls
      .map(([options]) => options)
      .filter((options) => options.query === GetLedgerOverviewValuationDocument)
      .map((options) => options.variables?.time);
    expect(valuations).toEqual(["2016-Q3", "2016-09"]);
  });

  it("waits for the ledger's own newest transactions before it settles", async () => {
    vi.stubEnv("SSR", false);
    vi.useFakeTimers({ now: new Date(2026, 11, 7, 12), toFake: ["Date"] });
    const query = serve(pending);

    const settled = vi.fn();
    void overviewLoader(quarterView(query)).then(settled);
    await flush();

    expect(settled).not.toHaveBeenCalled();
  });
});
