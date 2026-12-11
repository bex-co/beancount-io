import "reflect-metadata";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerFinanceQueryResolver } from "@/features/ledger/api/resolvers/ledger-finance-resolver.query";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import {
  startV1TestServer,
  pinnedReadToken,
} from "@/server/rest/__tests__/v1-test-server";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";

jest.mock("@/features/ledger/utils/authorize-ledger", () => ({
  ...jest.requireActual("@/features/ledger/utils/authorize-ledger"),
  authorizeLedger: jest.fn().mockResolvedValue({}),
}));

/**
 * w31-routine/483. The register on MCP, REST and GraphQL read Fava's account
 * journal, and missed two rules of `bea report register`, which it documents
 * itself as. 10 QA bought at 10.00 USD and quoted 15.00 USD later ended at
 * 100.00 USD, where the trial balance reads 150.00, and under `time` an
 * `Equity:Opening-Balances` register listed every account's summarization
 * plug. The register now reads the journal as a register (`register: true`):
 * the ledger leaves the plugs out and answers the as-of valuation, which
 * becomes a `closing` row. This stub answers as the ledger does for the
 * note's two ledgers (its own tests and `verify:rustledger` pin the figures):
 * Fava's journal without `register`, the register's with it.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const envelope = (data: unknown) => ({ data: { success: true, data } });

type JournalQuery = {
  account: string;
  conversion?: string;
  time?: string;
  register?: boolean;
};

const transaction = (
  date: string,
  narration: string,
  postings: Array<[string, string, string]>,
  change: Record<string, string>,
  balance: Record<string, string>,
) => ({
  entry: {
    date,
    entry_hash: `${date}-${narration}`,
    directive_type: "Transaction",
    flag: "*",
    payee: null,
    narration,
    postings: postings.map(([account, number, currency]) => ({
      account,
      units: { number, currency },
      cost: null,
    })),
  },
  change,
  balance,
});

const summary = (account: string) =>
  `Opening balance for '${account}' (Summarization)`;

/** The account journal, newest first, for the note's two ledgers. */
function accountJournal({ account, conversion, register }: JournalQuery) {
  if (account === "Assets:Broker") {
    const valued = conversion !== "units";
    const held: Record<string, string> = valued
      ? { USD: "100.00" }
      : { QA: "10" };
    return {
      items: [
        transaction(
          "2026-11-03",
          "buy",
          [["Assets:Broker", "10", "QA"]],
          held,
          held,
        ),
      ],
      total: 1,
      account,
      with_children: true,
      ...(register && {
        closing:
          conversion === "USD" || conversion === "at_value"
            ? { date: "2026-11-20", balance: { USD: "150.00" } }
            : null,
      }),
    };
  }
  if (account === "Expenses") {
    const flow = { USD: "10.00" };
    return {
      items: [
        transaction(
          "2026-11-04",
          "fee",
          [["Expenses:Fees", "1", "QA"]],
          flow,
          flow,
        ),
      ],
      total: 1,
      account,
      with_children: true,
      // A flow is valued posting by posting: no closing.
      ...(register && { closing: null }),
    };
  }
  // `Equity:Opening-Balances` under `time=2024-03`, w1/279's ledger.
  const items = register
    ? [
        transaction(
          "2024-02-29",
          summary(account),
          [[account, "-1000.00", "USD"]],
          { USD: "-1000.00" },
          { USD: "-1000.00" },
        ),
      ]
    : [
        transaction(
          "2024-02-29",
          summary("Liabilities:Card"),
          [["Equity:Opening-Balances", "12.50", "USD"]],
          { USD: "12.50" },
          { USD: "-1000.00" },
        ),
        transaction(
          "2024-02-29",
          summary(account),
          [
            [account, "-1000.00", "USD"],
            [account, "1000.00", "USD"],
          ],
          {},
          { USD: "-1012.50" },
        ),
        transaction(
          "2024-02-29",
          summary("Equity:Earnings:Previous"),
          [["Equity:Opening-Balances", "4487.50", "USD"]],
          { USD: "4487.50" },
          { USD: "-1012.50" },
        ),
        transaction(
          "2024-02-29",
          summary("Assets:Bank:Checking"),
          [["Equity:Opening-Balances", "-5500.00", "USD"]],
          { USD: "-5500.00" },
          { USD: "-5500.00" },
        ),
      ];
  return {
    items,
    total: items.length,
    account,
    with_children: true,
    ...(register && { closing: null }),
  };
}

let resolver: LedgerFinanceQueryResolver;
let schemaPromise: ReturnType<typeof buildSchema> | undefined;

async function fixture() {
  const getAccountJournal = jest.fn(
    async (_owner: string, _name: string, query: JournalQuery) =>
      envelope(accountJournal(query)),
  );
  const reports = {
    getLedgerOptions: async () =>
      envelope({
        operating_currency: ["USD"],
        name_assets: "Assets",
        name_liabilities: "Liabilities",
        name_equity: "Equity",
        name_income: "Income",
        name_expenses: "Expenses",
      }),
    getLedgerPostingsPerAccount: async () =>
      envelope(
        [
          "Assets:Broker",
          "Assets:Cash",
          "Expenses:Fees",
          "Equity:Opening-Balances",
        ].map((account) => ({ account })),
      ),
  };
  const factory = {
    getPublicApiClient: jest.fn().mockResolvedValue({
      reports,
      journal: {
        getJournal: async () => envelope({ items: [], total: 0 }),
        getAccountJournal,
      },
    }),
  };
  const services = {
    ledgerFinance: new LedgerFinanceService(factory as never, {} as never),
  };
  resolver = new LedgerFinanceQueryResolver(services.ledgerFinance);
  schemaPromise ??= buildSchema({
    resolvers: [LedgerFinanceQueryResolver],
    container: { get: () => resolver },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
  const schema = await schemaPromise;
  const rest = await startV1TestServer(
    { services } as unknown as AppLayers,
    config,
    { apiKeys: false },
  );
  rest.setIdentity(pinnedReadToken);
  const server = assembleMcpRegistry(
    { identity: pinnedReadToken, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "register-closing-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  type Row = {
    date: string;
    entry: string;
    narration: string | null;
    postings: Array<{ account: string; amount: { number: string } }>;
    change: Record<string, string>;
    balance: Record<string, string>;
  };
  const pick = (rows: Row[]) =>
    rows.map(({ date, entry, narration, postings, change, balance }) => ({
      date,
      entry,
      narration,
      postings: postings.map(
        (posting) => `${posting.account} ${posting.amount.number}`,
      ),
      change,
      balance,
    }));

  /** Each surface's rows for one register read. */
  const register = async (
    account: string,
    args: { conversion?: string; time?: string } = {},
  ) => {
    const query = new URLSearchParams({ account, ...args });
    const response = await fetch(
      `${rest.url}/api-gateway/v1/ledgers/alice/main/register?${query}`,
    );
    expect(response.status).toBe(200);
    const restRows = pick((await response.json()).rows);
    const search = new URLSearchParams(args).toString();
    const resource = await client.readResource({
      uri: `beancount://alice/main/register/${account}${search ? `?${search}` : ""}`,
    });
    const content = resource.contents[0]!;
    if (!("text" in content)) throw new Error("Expected JSON");
    const mcpRows = pick(JSON.parse(content.text).rows);
    const gql = await graphql({
      schema,
      source: `query($a: String!, $c: String, $t: String) { getLedgerRegister(ledgerId: "alice/main", account: $a, conversion: $c, time: $t) { rows { date entry narration postings { account amount { number } } change balance } } }`,
      variableValues: { a: account, c: args.conversion, t: args.time },
      contextValue: { identity: pinnedReadToken },
    });
    expect(gql.errors).toBeUndefined();
    const gqlRows = pick(
      (gql.data as { getLedgerRegister: { rows: Row[] } }).getLedgerRegister
        .rows,
    );
    return { rest: restRows, mcp: mcpRows, gql: gqlRows };
  };

  return {
    register,
    getAccountJournal,
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

const BUY = {
  date: "2026-11-03",
  entry: "transaction",
  narration: "buy",
  postings: ["Assets:Broker 10"],
};

describe("the register ends where the trial balance does (w31-routine/483)", () => {
  it.each(["USD", "at_value"])(
    "closes at the as-of valuation under %s on REST, MCP and GraphQL",
    async (conversion) => {
      const f = await fixture();
      try {
        const expected = [
          { ...BUY, change: { USD: "100.00" }, balance: { USD: "100.00" } },
          {
            date: "2026-11-20",
            entry: "closing",
            narration: null,
            postings: [],
            change: {},
            balance: { USD: "150.00" },
          },
        ];
        const { rest, mcp, gql } = await f.register("Assets:Broker", {
          conversion,
        });
        expect(rest).toEqual(expected);
        expect(mcp).toEqual(expected);
        expect(gql).toEqual(expected);
        expect(f.getAccountJournal).toHaveBeenCalledWith(
          "alice",
          "main",
          expect.objectContaining({ conversion, register: true }),
        );
      } finally {
        await f.close();
      }
    },
  );

  it.each([
    ["units", { QA: "10" }],
    ["at_cost", { USD: "100.00" }],
  ])("has no closing row under %s on any surface", async (conversion, held) => {
    const f = await fixture();
    try {
      const expected = [{ ...BUY, change: held, balance: held }];
      const { rest, mcp, gql } = await f.register("Assets:Broker", {
        conversion,
      });
      expect(rest).toEqual(expected);
      expect(mcp).toEqual(expected);
      expect(gql).toEqual(expected);
    } finally {
      await f.close();
    }
  });

  it("has no closing row for a flow on any surface", async () => {
    const f = await fixture();
    try {
      const { rest, mcp, gql } = await f.register("Expenses", {
        conversion: "USD",
      });
      for (const rows of [rest, mcp, gql]) {
        expect(rows.map((row) => row.entry)).toEqual(["transaction"]);
      }
    } finally {
      await f.close();
    }
  });
});

describe("a time window's equity register lists its own openings (w31-routine/483)", () => {
  it("lists one Equity:Opening-Balances row on REST, MCP and GraphQL, as bea does", async () => {
    const f = await fixture();
    try {
      const expected = [
        {
          date: "2024-02-29",
          entry: "transaction",
          narration: summary("Equity:Opening-Balances"),
          postings: ["Equity:Opening-Balances -1000.00"],
          change: { USD: "-1000.00" },
          balance: { USD: "-1000.00" },
        },
      ];
      const { rest, mcp, gql } = await f.register("Equity:Opening-Balances", {
        time: "2024-03",
      });
      expect(rest).toEqual(expected);
      expect(mcp).toEqual(expected);
      expect(gql).toEqual(expected);
      expect(f.getAccountJournal).toHaveBeenCalledWith(
        "alice",
        "main",
        expect.objectContaining({ time: "2024-03", register: true }),
      );
    } finally {
      await f.close();
    }
  });
});
