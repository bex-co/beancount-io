import "reflect-metadata";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerFinanceQueryResolver } from "@/features/ledger/api/resolvers/ledger-finance-resolver.query";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { formatError } from "@/server/graphql/format-error";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import {
  startV1TestServer,
  pinnedReadToken,
} from "@/server/rest/__tests__/v1-test-server";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";
import { leg, transaction } from "./capital-gains-surfaces";

jest.mock("@/features/ledger/utils/authorize-ledger", () => ({
  ...jest.requireActual("@/features/ledger/utils/authorize-ledger"),
  authorizeLedger: jest.fn().mockResolvedValue({}),
}));

/**
 * w31-routine/280. The register, holdings and capital gains read an `account` value
 * that is no account name as `bea report` does, with Python's
 * `re.compile(value, re.IGNORECASE).search`: `izmir` selects
 * `Assets:Banka:İzmir`, `\A` and `\Z` are the ends of the name, and `(?i)` is
 * no refusal. JavaScript's reading answered an empty register and no rows on
 * every surface. The ledger stub is the note's Turkish ledger.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const envelope = (data: unknown) => ({ data: { success: true, data } });

const BANK = "Assets:Banka:İzmir";
const STOCKS = "Assets:Yatırım:Hisse";
const lot = { number: "100", currency: "TRY", date: "2026-02-01", label: null };

const TRANSACTIONS = [
  transaction("sell", "2026-03-01", "Sell", [
    {
      ...leg(STOCKS, "-4", "THYAO"),
      cost: lot,
      price: { number: "150", currency: "TRY" },
    },
    leg(BANK, "600", "TRY"),
    leg("Income:Gains", "-200", "TRY"),
  ]),
  transaction("buy", "2026-02-01", "Buy", [
    { ...leg(STOCKS, "10", "THYAO"), cost: lot },
    leg(BANK, "-1000", "TRY"),
  ]),
  transaction("coffee", "2026-01-11", "Kahve", [
    leg("Expenses:Café", "80", "TRY"),
    leg(BANK, "-80", "TRY"),
  ]),
];

const LOT_COLUMNS = [
  "account",
  "currency",
  "cost_currency",
  "cost_number",
  "cost_date",
  "cost_label",
  "units",
  "book_value",
].map((name) => ({ name, dtype: "str" }));

const HOLDINGS_ROWS = [
  [BANK, "TRY", null, null, null, null, { TRY: "9520" }, { TRY: "9520" }],
  [
    STOCKS,
    "THYAO",
    "TRY",
    "100",
    "2026-02-01",
    null,
    { THYAO: "6" },
    { TRY: "600" },
  ],
];

let resolver: LedgerFinanceQueryResolver;
let schemaPromise: ReturnType<typeof buildSchema> | undefined;

/**
 * `opens`: the accounts the ledger opens, which the register's root may be.
 * `stocks`: the name of the account that holds the stocks.
 */
async function fixture(opens: readonly string[] = [], stocks = STOCKS) {
  const named = <T>(value: T): T =>
    JSON.parse(JSON.stringify(value).replaceAll(STOCKS, stocks)) as T;
  const getAccountJournal = jest.fn(
    async (_o: string, _n: string, query: { account: string }) =>
      envelope({
        items: [
          {
            entry: TRANSACTIONS[2],
            change: { TRY: "-80" },
            balance: { TRY: "-80" },
          },
        ],
        total: 1,
        account: query.account,
        with_children: true,
      }),
  );
  const getJournal = jest.fn(
    async (_o: string, _n: string, query: { directive_types?: string[] }) => {
      const items: unknown[] = [
        ...(query.directive_types?.includes("Transaction")
          ? named(TRANSACTIONS)
          : []),
        ...(query.directive_types?.includes("Open")
          ? opens.map((account) => ({ directive_type: "Open", account }))
          : []),
      ];
      return envelope({ items, total: items.length, is_empty: !items.length });
    },
  );
  const queryShellPost = jest.fn(
    async (_o: string, _n: string, { query }: { query: string }) =>
      envelope({
        result:
          query.includes("FROM prices") || query.includes("currency(price)")
            ? { types: [], rows: [] }
            : { types: LOT_COLUMNS, rows: named(HOLDINGS_ROWS) },
      }),
  );
  const reports = {
    getLedgerOptions: async () =>
      envelope({
        operating_currency: ["TRY"],
        name_assets: "Assets",
        name_liabilities: "Liabilities",
        name_equity: "Equity",
        name_income: "Income",
        name_expenses: "Expenses",
      }),
    getLedgerPostingsPerAccount: async () =>
      envelope(
        [BANK, stocks, "Expenses:Café", "Income:Gains"].map((account) => ({
          account,
        })),
      ),
  };
  const factory = {
    getPublicApiClient: jest.fn().mockResolvedValue({
      reports,
      journal: { getJournal, getAccountJournal },
      shell: { queryShellPost },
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
  const client = new Client({ name: "account-pattern-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  type Outcome = { ok: unknown } | { code: unknown };

  const viaRest = async (
    path: string,
    pick: (body: never) => unknown,
  ): Promise<Outcome> => {
    const response = await fetch(
      `${rest.url}/api-gateway/v1/ledgers/alice/main/${path}`,
    );
    const body = await response.json();
    return response.status === 200
      ? { ok: pick(body as never) }
      : { code: body.error?.code };
  };

  const viaMcp = async (
    path: string,
    pick: (body: never) => unknown,
  ): Promise<Outcome> => {
    try {
      const resource = await client.readResource({
        uri: `beancount://alice/main/${path}`,
      });
      const content = resource.contents[0]!;
      if (!("text" in content)) throw new Error("Expected JSON");
      return { ok: pick(JSON.parse(content.text) as never) };
    } catch (error) {
      return { code: (error as { data?: { code?: string } }).data?.code };
    }
  };

  const viaGraphql = async (
    field: string,
    args: string,
    selection: string,
    variables: Record<string, string>,
    pick: (data: never) => unknown,
  ): Promise<Outcome> => {
    const gql = await graphql({
      schema,
      source: `query(${args}) { ${field} { ${selection} } }`,
      variableValues: variables,
      contextValue: { identity: pinnedReadToken },
    });
    const [error] = gql.errors ?? [];
    if (error) {
      return { code: formatError(error.toJSON(), error).extensions?.code };
    }
    return {
      ok: pick((gql.data as Record<string, never>)[field.split("(")[0]!]),
    };
  };

  /** The register's resolved account and its rows' entries. */
  const register = async (account: string) => {
    type Register = { account: string | null; rows: unknown[] };
    const pick = ({ account: root, rows }: Register) => ({
      account: root,
      rows: rows.length,
    });
    return {
      rest: await viaRest(`register?${new URLSearchParams({ account })}`, pick),
      mcp: await viaMcp(`register/${encodeURIComponent(account)}`, pick),
      gql: await viaGraphql(
        `getLedgerRegister(ledgerId: "alice/main", account: $a)`,
        "$a: String!",
        "account rows { entry }",
        { a: account },
        pick,
      ),
    };
  };

  /** The accounts behind the holdings, grouped by account. */
  const holdings = async (account: string) => {
    type Holdings = { groups: { account?: string; commodity: string }[] };
    const pick = ({ groups }: Holdings) =>
      groups.map((group) => `${group.account} ${group.commodity}`);
    const query = new URLSearchParams({ account });
    return {
      rest: await viaRest(`holdings?${query}`, pick),
      mcp: await viaMcp(`holdings?${query}`, pick),
      gql: await viaGraphql(
        `getLedgerHoldings(ledgerId: "alice/main", account: $a)`,
        "$a: String",
        "groups { account commodity }",
        { a: account },
        pick,
      ),
    };
  };

  /** Each capital-gains row's account and gain. */
  const gains = async (account: string) => {
    type Gains = { rows: { account: string; gain: unknown }[] };
    const pick = ({ rows }: Gains) =>
      rows.map((row) => ({ account: row.account, gain: row.gain }));
    const query = new URLSearchParams({ account });
    return {
      rest: await viaRest(`capital-gains?${query}`, pick),
      mcp: await viaMcp(`capital-gains?${query}`, pick),
      gql: await viaGraphql(
        `getLedgerCapitalGains(ledgerId: "alice/main", account: $a)`,
        "$a: String",
        "rows { account gain { number currency } }",
        { a: account },
        pick,
      ),
    };
  };

  return {
    register,
    holdings,
    gains,
    getAccountJournal,
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

const alike = (outcome: unknown) => ({
  rest: outcome,
  mcp: outcome,
  gql: outcome,
});

describe("an account pattern on the register, holdings and capital gains", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeAll(async () => {
    f = await fixture();
  });
  afterAll(async () => {
    await f.close();
  });

  it.each(["izmir", "IZMIR", "\\AAssets:Banka", "İzmir\\Z", "(?i)banka"])(
    "%j selects the register of Assets:Banka:İzmir on REST, MCP and GraphQL",
    async (account) => {
      f.getAccountJournal.mockClear();
      expect(await f.register(account)).toEqual(
        alike({ ok: { account: BANK, rows: 1 } }),
      );
      expect(f.getAccountJournal).toHaveBeenCalledTimes(3);
      for (const [, , query] of f.getAccountJournal.mock.calls) {
        expect(query.account).toBe(BANK);
      }
    },
  );

  it.each(["\\bbank\\b", "\\AAssets:Bank:", "Banka\\Z"])(
    "%j selects no register, as in bea report",
    async (account) => {
      expect(await f.register(account)).toEqual(
        alike({ ok: { account: null, rows: 0 } }),
      );
    },
  );

  it.each(["yatirim", "\\AAssets:Yat", "Hisse\\Z", "(?i)HISSE"])(
    "%j selects the THYAO holding on REST, MCP and GraphQL",
    async (account) => {
      expect(await f.holdings(account)).toEqual(
        alike({ ok: [`${STOCKS} THYAO`] }),
      );
    },
  );

  it.each(["yatirim", "\\AAssets:Yat", "Hisse\\Z", "(?i)HISSE"])(
    "%j selects the THYAO sale's gain on REST, MCP and GraphQL",
    async (account) => {
      expect(await f.gains(account)).toEqual(
        alike({
          ok: [{ account: STOCKS, gain: { number: "200", currency: "TRY" } }],
        }),
      );
    },
  );

  it.each(["*Food*", "Fo)(od", "\\1", "["])(
    "%j, which Python's re refuses, is BAD_USER_INPUT on every read and surface",
    async (account) => {
      const refused = alike({ code: "BAD_USER_INPUT" });
      expect(await f.register(account)).toEqual(refused);
      expect(await f.holdings(account)).toEqual(refused);
      expect(await f.gains(account)).toEqual(refused);
    },
  );
});

/**
 * w31-routine/316, the CLI's w5/1034. With `Assets:Banka` opened, the parent nobody
 * posts to directly is the register's root for any spelling that names it,
 * as `bea report register` answers on the same ledger; without the open
 * (above), `Banka\Z` selects nothing and `\AAssets:Banka` the child.
 */
describe("an opened parent with no postings of its own on the register", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeAll(async () => {
    f = await fixture(["Assets:Banka", BANK, STOCKS, "Expenses:Café"]);
  });
  afterAll(async () => {
    await f.close();
  });

  it.each([
    "Assets:Banka",
    "^Assets:Banka$",
    "Banka\\Z",
    "banka",
    "\\AAssets:Banka",
  ])("%j selects Assets:Banka on REST, MCP and GraphQL", async (account) => {
    f.getAccountJournal.mockClear();
    expect(await f.register(account)).toEqual(
      alike({ ok: { account: "Assets:Banka", rows: 1 } }),
    );
    expect(f.getAccountJournal).toHaveBeenCalledTimes(3);
    for (const [, , query] of f.getAccountJournal.mock.calls) {
      expect(query.account).toBe("Assets:Banka");
    }
  });

  it.each(["izmir", "İzmir\\Z"])(
    "%j still selects the child Assets:Banka:İzmir",
    async (account) => {
      expect(await f.register(account)).toEqual(
        alike({ ok: { account: BANK, rows: 1 } }),
      );
    },
  );
});

/**
 * Each read has a fixed time to match the ledger's accounts. A read without
 * that limit answers this pattern within seconds, so the test still ends.
 */
describe("an account pattern too slow for the ledger's names", () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeAll(async () => {
    f = await fixture([], `Assets:${"A".repeat(2000)}`);
  });
  afterAll(async () => {
    await f.close();
  });

  it.each(["register", "holdings", "gains"] as const)(
    "is BAD_USER_INPUT on the %s on REST, MCP and GraphQL",
    async (read) => {
      expect(await f[read](".*.*!")).toEqual(alike({ code: "BAD_USER_INPUT" }));
    },
    60_000,
  );
});
