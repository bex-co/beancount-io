import type {
  DirectiveJson,
  LedgerOptions,
  QueryResult,
} from "@rustledger/wasm";

/**
 * Wiring test (w31-routine/304, w31-routine/352): the engine reads `other_accounts` and
 * `accounts` of a transaction that names an account twice as stock does,
 * from the parsed ledger's own booked postings, refuses the reads it cannot
 * answer before they run, and keeps the column names of the query as written. The live answers are pinned
 * against stock beanquery by the BQL oracle in `verify:rustledger`. Here the
 * loader is stubbed and records what it runs.
 */
const mockRan: string[] = [];
const mockEngine: {
  answer: (text: string) => QueryResult;
  names: string[];
  directives: DirectiveJson[];
  directiveReads: number;
} = {
  answer: () => ({ columns: [], rows: [], errors: [] }),
  names: [],
  directives: [],
  directiveReads: 0,
};

jest.mock("@/foundation/rustledger/loader", () => ({
  loadRustledger: async () => ({
    Ledger: {
      fromFiles: () => ({
        isValid: () => true,
        getErrors: () => [],
        getOptions: () =>
          ({ title: null, operating_currencies: [] }) as LedgerOptions,
        getDirectives: () => {
          mockEngine.directiveReads += 1;
          return mockEngine.directives;
        },
        expandPads: () => ({
          directives: [] as DirectiveJson[],
          padding_transactions: [],
          errors: [],
        }),
        directiveCount: () => mockEngine.directives.length,
        query: (text: string) => {
          mockRan.push(text);
          return mockEngine.answer(text);
        },
        free: () => undefined,
      }),
    },
    query: () => ({ columns: mockEngine.names, rows: [], errors: [] }),
  }),
}));

import {
  clearQueryLedgerCache,
  queryLedgerFilesResult,
} from "@/foundation/rustledger/engine";

const FILES = {
  "main.beancount": "2026-01-01 open Assets:Broker\n",
};

const transaction = (...accounts: string[]) =>
  ({
    type: "transaction",
    date: "2026-01-05",
    flag: "*",
    tags: [],
    links: [],
    postings: accounts.map((account) => ({ account })),
  }) as unknown as DirectiveJson;

/** A buy written in one brokerage account, and a transfer that is not. */
const BROKER = [
  transaction("Assets:Broker", "Assets:Bank"),
  transaction("Assets:Broker", "Assets:Broker"),
];

const run = (query: string) =>
  queryLedgerFilesResult(FILES, "main.beancount", query);

describe("query other_accounts of a transaction that names an account twice", () => {
  beforeEach(() => {
    mockRan.length = 0;
    mockEngine.directiveReads = 0;
    mockEngine.directives = BROKER;
    clearQueryLedgerCache();
  });

  it("widens a membership test to the postings of the account itself", async () => {
    mockEngine.answer = () => ({
      columns: ["account"],
      rows: [["Assets:Bank"], ["Assets:Broker"], ["Assets:Broker"]],
      errors: [],
    });
    mockEngine.names = ["account"];
    const result = await run(
      "SELECT account WHERE 'Assets:Broker' IN other_accounts",
    );
    expect(mockRan).toEqual([
      "SELECT account WHERE ('Assets:Broker' IN other_accounts OR coalesce((1 / int(account != 'Assets:Broker')) = 0, str(id) ~ '^1$'))",
    ]);
    expect(result.rows).toHaveLength(3);
  });

  it("fills a plain column under the name the query wrote, without the hidden columns", async () => {
    mockEngine.answer = () => ({
      columns: ["account", "other_accounts", "id", "account"],
      rows: [
        ["Assets:Broker", ["Assets:Bank"], 0, "Assets:Broker"],
        ["Assets:Broker", [], 1, "Assets:Broker"],
      ],
      errors: [],
    });
    mockEngine.names = ["account", "other_accounts"];
    const result = await run("SELECT account, other_accounts");
    expect(mockRan).toEqual(["SELECT account, other_accounts, id, account"]);
    expect(result.columns).toEqual(["account", "other_accounts"]);
    expect(result.rows).toEqual([
      ["Assets:Broker", ["Assets:Bank"]],
      ["Assets:Broker", ["Assets:Broker"]],
    ]);
  });

  it("reads length() as stock under the name the query wrote", async () => {
    mockEngine.answer = () => ({
      columns: ["int(length(other_accounts) + 1 * int(...))"],
      rows: [[1], [1]],
      errors: [],
    });
    mockEngine.names = ["length(other_accounts)"];
    const result = await run(
      "SELECT length(other_accounts) WHERE account = 'Assets:Broker'",
    );
    expect(mockRan).toEqual([
      "SELECT int(length(other_accounts) + 1 * int(coalesce((1 / int(account != 'Assets:Broker')) = 0, str(id) ~ '^1$'))) WHERE account = 'Assets:Broker'",
    ]);
    expect(result.columns).toEqual(["length(other_accounts)"]);
  });

  it("refuses a read it cannot answer before the query runs", async () => {
    const result = await run("SELECT joinstr(other_accounts)");
    expect(mockRan).toEqual([]);
    expect(result.errors[0]?.message).toMatch(
      /^other_accounts is not supported in this form on this ledger/,
    );
  });

  it("runs every query as written when each transaction names an account once", async () => {
    mockEngine.directives = BROKER.slice(0, 1);
    mockEngine.answer = () => ({ columns: ["j"], rows: [["x"]], errors: [] });
    for (const query of [
      "SELECT joinstr(other_accounts) AS j",
      "SELECT account WHERE 'Assets:Broker' IN other_accounts",
      "SELECT account, other_accounts",
    ]) {
      await run(query);
    }
    expect(mockRan).toEqual([
      "SELECT joinstr(other_accounts) AS j",
      "SELECT account WHERE 'Assets:Broker' IN other_accounts",
      "SELECT account, other_accounts",
    ]);
    // Read once for the parsed ledger, not once per query: for the accounts
    // a transaction repeats, and for the longest values a joinstr() can
    // write (`string-output.ts`, w31-routine/386).
    expect(mockEngine.directiveReads).toBe(2);
  });

  it("does not read the ledger for a query that does not read the column", async () => {
    mockEngine.answer = () => ({ columns: ["n"], rows: [[2]], errors: [] });
    await run("SELECT count(*) AS n WHERE account = 'Assets:Broker'");
    expect(mockEngine.directiveReads).toBe(0);
  });
});

describe("query accounts of a transaction that names an account twice", () => {
  beforeEach(() => {
    mockRan.length = 0;
    mockEngine.directiveReads = 0;
    mockEngine.directives = BROKER;
    clearQueryLedgerCache();
  });

  it("lists each account of a plain column once, running the query as written", async () => {
    mockEngine.answer = () => ({
      columns: ["account", "accounts"],
      rows: [
        ["Assets:Broker", ["Assets:Broker", "Assets:Bank"]],
        ["Assets:Broker", ["Assets:Broker", "Assets:Broker"]],
      ],
      errors: [],
    });
    const result = await run("SELECT account, accounts");
    expect(mockRan).toEqual(["SELECT account, accounts"]);
    expect(result.rows).toEqual([
      ["Assets:Broker", ["Assets:Bank", "Assets:Broker"]],
      ["Assets:Broker", ["Assets:Broker"]],
    ]);
  });

  it("reads length() as stock under the name the query wrote", async () => {
    mockEngine.answer = () => ({
      columns: ["int(length(accounts) - 1 * int(...))"],
      rows: [[2], [1]],
      errors: [],
    });
    mockEngine.names = ["length(accounts)"];
    const result = await run("SELECT length(accounts)");
    expect(mockRan).toEqual([
      "SELECT int(length(accounts) - 1 * int(str(id) ~ '^1$'))",
    ]);
    expect(result.columns).toEqual(["length(accounts)"]);
  });

  it("keeps alike DISTINCT rows once and applies the LIMIT after", async () => {
    mockEngine.answer = () => ({
      columns: ["accounts"],
      rows: [
        [["Assets:Broker", "Assets:Broker"]],
        [["Assets:Broker"]],
        [["Assets:Bank", "Assets:Broker"]],
      ],
      errors: [],
    });
    mockEngine.names = ["accounts"];
    const result = await run("SELECT DISTINCT accounts LIMIT 1");
    expect(mockRan).toEqual(["SELECT DISTINCT accounts "]);
    expect(result.rows).toEqual([[["Assets:Broker"]]]);
  });

  it("refuses a read it cannot answer before the query runs", async () => {
    const result = await run("SELECT joinstr(accounts)");
    expect(mockRan).toEqual([]);
    expect(result.errors[0]?.message).toMatch(
      /^accounts is not supported in this form on this ledger/,
    );
  });

  it("answers accounts and other_accounts under FROM filters starting with accounts (w31-routine/590)", async () => {
    mockEngine.answer = () => ({
      columns: ["account", "accounts", "length(accounts)"],
      rows: [["Assets:Broker", ["Assets:Broker", "Assets:Broker"], 1]],
      errors: [],
    });
    mockEngine.names = ["account", "accounts", "length(accounts)"];
    const acctResult = await run(
      "SELECT account, accounts, length(accounts) FROM accounts AND flag = '*'",
    );
    expect(mockRan).toEqual([
      "SELECT account, accounts, int(length(accounts) - 1 * int(str(id) ~ '^1$')) FROM accounts AND flag = '*'",
    ]);
    expect(acctResult.errors).toEqual([]);
    expect(acctResult.rows).toEqual([["Assets:Broker", ["Assets:Broker"], 1]]);

    mockRan.length = 0;
    mockEngine.answer = () => ({
      columns: ["account", "other_accounts", "id", "account"],
      rows: [["Assets:Broker", [], 1, "Assets:Broker"]],
      errors: [],
    });
    mockEngine.names = ["account", "other_accounts"];
    const otherResult = await run(
      "SELECT account, other_accounts FROM accounts AND flag = '*'",
    );
    expect(mockRan).toEqual([
      "SELECT account, other_accounts, id, account FROM accounts AND flag = '*'",
    ]);
    expect(otherResult.errors).toEqual([]);
    expect(otherResult.rows).toEqual([["Assets:Broker", ["Assets:Broker"]]]);
  });

  it("runs every query as written when each transaction names an account once", async () => {
    mockEngine.directives = BROKER.slice(0, 1);
    const rows = [[["Assets:Broker", "Assets:Bank"]]];
    mockEngine.answer = () => ({ columns: ["accounts"], rows, errors: [] });
    for (const query of [
      "SELECT joinstr(accounts) AS j",
      "SELECT length(accounts)",
      "SELECT DISTINCT accounts LIMIT 1",
    ]) {
      await run(query);
    }
    expect(mockRan).toEqual([
      "SELECT joinstr(accounts) AS j",
      "SELECT length(accounts)",
      "SELECT DISTINCT accounts LIMIT 1",
    ]);
    const result = await run("SELECT accounts");
    expect(result.rows).toEqual(rows);
  });
});
