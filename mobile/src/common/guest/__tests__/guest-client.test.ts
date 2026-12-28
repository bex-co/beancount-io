import { gql } from "@apollo/client";
import {
  GetLedgerDirContentDocument,
  GetLedgerFileDocument,
  GetLedgerErrorsDocument,
  GetLedgerEntryContextDocument,
  AccountReportDocument,
  BalanceSheetOnDayDocument,
  AccountJournalDocument,
  LedgerAccountCloseDatesDocument,
  LedgerFiscalYearEndDocument,
  QueryShellDocument,
  UpdateLedgerFileDocument,
  DeleteLedgerFileDocument,
  CreateLedgerFileDocument,
  DeleteLedgerEntrySourceSliceDocument,
} from "../../../generated-graphql/graphql";
import { createGuestClient } from "../guest-client";
import { settle, installAppClock } from "../../__tests__/fixtures/app-clock";
import { READ_LIMIT_MS } from "../../apollo/read-limit";

const query = gql`
  query GetLedger($ledgerId: String!) {
    getLedger(ledgerId: $ledgerId) {
      id
      private
    }
  }
`;
const variables = { ledgerId: "open_ledger/example" };
const noBalances = { netWorthData: [], assetsData: [], liabilitiesData: [] };
const originalFetch = globalThis.fetch;
let requests: { url: string; options: RequestInit }[];
let response: unknown;
let client: ReturnType<typeof createGuestClient>;
let failures: string[];

beforeEach(() => {
  requests = [];
  failures = [];
  response = {
    data: { getLedger: { id: variables.ledgerId, private: false } },
  };
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), options: options ?? {} });
    return new Response(JSON.stringify(response), {
      headers: { "content-type": "application/json" },
    });
  };
  client = createGuestClient(
    "https://books.example/prefix/",
    "open_ledger/example",
    (failure) => failures.push(failure),
  );
});
afterEach(() => {
  client.stop();
  globalThis.fetch = originalFetch;
});

async function rejects(operation: () => Promise<unknown>) {
  let failed = false;
  try {
    await operation();
  } catch {
    failed = true;
  }
  expect(failed).toBe(true);
}

describe("guest read isolation", () => {
  for (const [name, document, extra, data] of [
    [
      "directory",
      GetLedgerDirContentDocument,
      { dirPath: "" },
      { getLedgerDirContent: [] },
    ],
    [
      "file",
      GetLedgerFileDocument,
      { path: "main.bean" },
      {
        getLedgerFile: {
          content: "",
          encoding: "utf-8",
          name: "main.bean",
          path: "main.bean",
          sha: "sha",
          size: 0,
          type: "file",
        },
      },
    ],
    ["errors", GetLedgerErrorsDocument, {}, { getLedgerErrors: [] }],
    [
      "entry",
      GetLedgerEntryContextDocument,
      { entryHash: "entry" },
      {
        getLedgerEntryContext: {
          slice: "",
          sha256sum: "sha",
          entry: {},
          balances_before: {},
          balances_after: {},
        },
      },
    ],
    [
      "account report",
      AccountReportDocument,
      { accountName: "Assets:Cash", conversion: "units" },
      { getLedgerAccountReport: { linechartData: [], accountBalanceData: [] } },
    ],
    [
      "account journal",
      AccountJournalDocument,
      { query: { account: "Assets:Cash" } },
      {
        getLedgerAccountJournal: {
          account: "Assets:Cash",
          total: 0,
          with_children: true,
          items: [],
        },
      },
    ],
    // w21/635: Accounts and Home hide emptied closed accounts, and Spending stops
    // at today, from these two public reads; the gate refused both for guests.
    [
      "account close dates",
      LedgerAccountCloseDatesDocument,
      {},
      { getLedgerAccountDirectives: [] },
    ],
    [
      "query shell",
      QueryShellDocument,
      { query: "SELECT 1" },
      { queryShell: { table: { rows: [], types: [] } } },
    ],
    // w23-routine/480: Home reads its balances through the phone's date while
    // that is not the server's.
    [
      "day's balances",
      BalanceSheetOnDayDocument,
      {
        day: "2026-12-23",
        conversion: "at_value",
        costConversion: "at_cost",
        unitsConversion: "units",
        byCostConversion: "units_by_cost",
      },
      {
        market: noBalances,
        cost: noBalances,
        units: noBalances,
        byCost: noBalances,
      },
    ],
    // w23-routine/314: a fiscal-year budget on Home counts its periods from
    // the ledger's fiscal year end.
    [
      "fiscal year end",
      LedgerFiscalYearEndDocument,
      {},
      {
        getLedger: {
          id: "x",
          favaOptions: { fiscalYearEnd: { month: 6, day: 30 } },
        },
      },
    ],
  ] as const) {
    it(`loads the shared ${name} screen's actual operation anonymously`, async () => {
      response = { data };
      const result = await client.query({
        query: document,
        variables: { ...variables, ...extra },
      });
      expect(result.data).toEqual(data);
      expect(requests.length).toBe(1);
      expect(requests[0].options.credentials).toBe("omit");
      expect(failures).toEqual([]);
    });
  }

  it("blocks the shared file and transaction screens' actual mutations", async () => {
    for (const mutation of [
      UpdateLedgerFileDocument,
      DeleteLedgerFileDocument,
      CreateLedgerFileDocument,
      DeleteLedgerEntrySourceSliceDocument,
    ]) {
      await rejects(() => client.mutate({ mutation, variables }));
    }
    expect(requests.length).toBe(0);
  });

  it("uses only the selected deployment with no credentials or shared cache", async () => {
    await client.query({ query, variables });
    expect(requests[0].url).toBe("https://books.example/prefix/api-gateway/");
    expect(requests[0].options.credentials).toBe("omit");
    expect(new Headers(requests[0].options.headers).has("authorization")).toBe(
      false,
    );
    const other = createGuestClient(
      "https://different.example/",
      "open_ledger/example",
    );
    expect(other.readQuery({ query, variables })).toBe(null);
    other.stop();
  });

  it("blocks account queries, writes, arbitrary ledgers and other example contexts before fetching", async () => {
    await rejects(() =>
      client.query({
        query: gql`
          query ListLedgers {
            listLedgers {
              id
            }
          }
        `,
      }),
    );
    await rejects(() =>
      client.mutate({
        mutation: gql`
          mutation GetLedger($ledgerId: String!) {
            deleteLedger(ledgerId: $ledgerId)
          }
        `,
        variables,
      }),
    );
    await rejects(() =>
      client.query({ query, variables: { ledgerId: "someone/private" } }),
    );
    await rejects(() =>
      client.query({ query, variables: { ledgerId: "open_ledger/nvidia" } }),
    );
    expect(requests.length).toBe(0);
  });

  for (const code of ["FORBIDDEN", "UNAUTHENTICATED", "NOT_FOUND"]) {
    it(`reports ${code} refreshes even when a previous public result was cached`, async () => {
      await client.query({ query, variables });
      response = {
        errors: [{ message: "Example unavailable", extensions: { code } }],
      };
      await rejects(() =>
        client.query({ query, variables, fetchPolicy: "network-only" }),
      );
      expect(failures).toEqual(["unavailable"]);
    });
  }

  // w21/427: a vanished entry is that screen's "removed", not the end of the
  // example. (A missing file is not an error at all: the ledger answers null,
  // so a file read is not exempt, w21/495.)
  for (const [name, document, extra] of [
    ["entry", GetLedgerEntryContextDocument, { entryHash: "gone" }],
  ] as const) {
    it(`leaves a missing ${name} to its own screen`, async () => {
      await client.query({ query, variables });
      response = {
        errors: [{ message: "Not found", extensions: { code: "NOT_FOUND" } }],
      };
      await rejects(() =>
        client.query({
          query: document,
          variables: { ...variables, ...extra },
        }),
      );
      expect(failures).toEqual([]);
    });

    it(`still reports lost access found by the ${name} read`, async () => {
      response = {
        errors: [{ message: "Private", extensions: { code: "FORBIDDEN" } }],
      };
      await rejects(() =>
        client.query({
          query: document,
          variables: { ...variables, ...extra },
        }),
      );
      expect(failures).toEqual(["unavailable"]);
    });
  }

  it("does not exempt a file read: the server never answers it NOT_FOUND", async () => {
    await client.query({ query, variables });
    response = {
      errors: [{ message: "Not found", extensions: { code: "NOT_FOUND" } }],
    };
    await rejects(() =>
      client.query({
        query: GetLedgerFileDocument,
        variables: { ...variables, path: "gone.bean" },
      }),
    );
    expect(failures).toEqual(["unavailable"]);
  });

  it("distinguishes connection failures and never falls back to the managed server", async () => {
    globalThis.fetch = async (url) => {
      requests.push({ url: String(url), options: {} });
      throw new Error("offline");
    };
    await rejects(() => client.query({ query, variables }));
    expect(failures).toEqual(["connection"]);
    expect(requests.map(({ url }) => url)).toEqual([
      "https://books.example/prefix/api-gateway/",
    ]);
  });

  // w21/292: one failed refresh or scroll blanked the whole example though its
  // rows were still on screen.
  it("keeps the example when a connection fails after something loaded", async () => {
    await client.query({ query, variables });
    globalThis.fetch = async () => {
      throw new Error("offline");
    };
    await rejects(() =>
      client.query({ query, variables, fetchPolicy: "network-only" }),
    );
    // A second failing read (a scroll, a pull to refresh) is no different.
    await rejects(() =>
      client.query({ query, variables, fetchPolicy: "network-only" }),
    );
    expect(failures).toEqual([]);
    // The rows are still in the cache for the screens to show.
    const cached = client.readQuery({ query, variables });
    expect(cached?.getLedger.id).toBe(variables.ledgerId);
  });

  it("still blanks it when the first load never arrives", async () => {
    globalThis.fetch = async () => {
      throw new Error("offline");
    };
    await rejects(() => client.query({ query, variables }));
    expect(failures).toEqual(["connection"]);
  });

  it("still reports lost access after a load, and an error result is not a load", async () => {
    response = {
      errors: [
        { message: "Example unavailable", extensions: { code: "NOT_FOUND" } },
      ],
    };
    await rejects(() => client.query({ query, variables }));
    globalThis.fetch = async () => {
      throw new Error("offline");
    };
    await rejects(() =>
      client.query({ query, variables, fetchPolicy: "network-only" }),
    );
    expect(failures).toEqual(["unavailable", "connection"]);
  });

  // w23-routine/559: the fetch's own 15 seconds end with the headers.
  describe("an answer that stops in the middle", () => {
    const { pass } = installAppClock();

    it("ends the read, and keeps the example that is on screen", async () => {
      await client.query({ query, variables });
      globalThis.fetch = async () =>
        ({
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          text: () => new Promise<string>(() => {}),
        }) as Response;
      let ended = false;
      client
        .query({ query, variables, fetchPolicy: "network-only" })
        .catch(() => (ended = true));
      await settle();
      await pass(READ_LIMIT_MS / 1_000);
      expect(ended).toBe(false);
      await pass(5);
      expect(ended).toBe(true);
      expect(failures).toEqual([]);
    });
  });

  // w23-routine/561: over an HTTP/2 connection that went dead every retry
  // failed, because iOS never saw a request wait long enough on it.
  describe("a server that does not answer within 15 seconds", () => {
    const { pass } = installAppClock();
    const originalSetTimeout = globalThis.setTimeout;
    let giveUp: (() => void)[];
    let signals: AbortSignal[];

    beforeEach(() => {
      giveUp = [];
      signals = [];
      globalThis.setTimeout = ((run: () => void, ms?: number) =>
        ms === 15_000
          ? giveUp.push(run)
          : originalSetTimeout(run, ms)) as unknown as typeof setTimeout;
      globalThis.fetch = (_url, options) =>
        new Promise((_resolve, reject) => {
          const signal = options!.signal!;
          signals.push(signal);
          signal.addEventListener("abort", () => reject(new Error("aborted")));
        });
    });
    afterEach(() => {
      globalThis.setTimeout = originalSetTimeout;
    });

    const read = () => {
      const seen = { failed: false };
      client
        .query({ query, variables, fetchPolicy: "network-only" })
        .catch(() => (seen.failed = true));
      return seen;
    };
    const aborted = () => signals.map((signal) => signal.aborted);

    it("fails the read, leaves it running, and reads again on a retry", async () => {
      const first = read();
      await settle();
      expect(first.failed).toBe(false);
      giveUp[0]();
      await settle();
      expect(first.failed).toBe(true);
      expect(failures).toEqual(["connection"]);
      expect(aborted()).toEqual([false]);

      // The retry is a request of its own, not joined to the first.
      const second = read();
      await settle();
      expect(aborted()).toEqual([true, false]);
      giveUp[1]();
      await settle();
      expect(second.failed).toBe(true);

      await pass(65);
      expect(aborted()).toEqual([true, true]);
    });

    it("leaves it running when the page is left", async () => {
      read();
      await settle();
      giveUp[0]();
      await settle();
      client.stop();
      await settle();
      expect(aborted()).toEqual([false]);
      await pass(65);
    });
  });

  it("cannot populate a replacement client with a late old response", async () => {
    let release!: (response: Response) => void;
    globalThis.fetch = () =>
      new Promise((resolve) => {
        release = resolve;
      });
    const pending = client.query({ query, variables });
    const replacement = createGuestClient(
      "https://next.example/",
      "open_ledger/example",
    );
    release(
      new Response(JSON.stringify(response), {
        headers: { "content-type": "application/json" },
      }),
    );
    await pending;
    expect(replacement.readQuery({ query, variables })).toBe(null);
    replacement.stop();
  });
});
