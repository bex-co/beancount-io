import "reflect-metadata";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { McpError } from "@modelcontextprotocol/sdk/types.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerFinanceQueryResolver } from "@/features/ledger/api/resolvers/ledger-finance-resolver.query";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { FavaApiError } from "@/foundation/fava/api-client";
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
import { resourceQuery } from "./resource-query";

jest.mock("@/features/ledger/utils/authorize-ledger", () => ({
  ...jest.requireActual("@/features/ledger/utils/authorize-ledger"),
  authorizeLedger: jest.fn().mockResolvedValue({}),
}));

/**
 * w1/204. On a cost-basis account the register's `units` answered the cost
 * total — the service omitted `conversion`, and the ledger's account journal
 * defaults to `at_cost` — and an unknown code, or a lowercase `usd`, answered
 * the units view as if honoured. The ledger now refuses what its statements
 * refuse; this stub answers the account journal the way it does, so what is
 * pinned here is that every surface asks for `units` and passes the refusal
 * through alike. Holdings checks the currency in this service.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const ACCOUNT = "Assets:US:ETrade:ITOT";
/**
 * w31-routine/378: currencies Beancount 3 reads and this ledger names, past Beancount
 * 2's 24-character cap or after a futures slash, which holdings and the
 * register refused as a `conversion` the statements accepted.
 */
const LONG_25 = "A".repeat(25);
const LONG_28 = "QA20261205RLONGCURRENCYTOKEN";
const LONG_40 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCD";
const FUTURES = "/QAESZ26";
const NAMED = [LONG_25, LONG_28, LONG_40, FUTURES];
const VIEWS: Record<string, Record<string, string>> = {
  units: { ITOT: "104" },
  at_cost: { USD: "6828.88" },
  USD: { USD: "7792.72" },
  ...Object.fromEntries(
    NAMED.map((currency) => [currency, { [currency]: "1" }]),
  ),
};
const envelope = (data: unknown) => ({ data: { success: true, data } });

let resolver: LedgerFinanceQueryResolver;
let schemaPromise: ReturnType<typeof buildSchema> | undefined;

async function fixture(opts?: {
  conversionCurrencies?: string[];
  declaredJournalItems?: Record<string, unknown>[];
  priceCurrencies?: unknown[][];
}) {
  const getAccountJournal = jest.fn(
    async (_o: string, _n: string, query: { conversion?: string }) => {
      const conversion = query.conversion ?? "at_cost";
      const balance = VIEWS[conversion];
      if (!balance) {
        throw new FavaApiError("Bad Request", 400, {
          message: `Unsupported conversion "${conversion}": pass "units", "at_cost", "at_value", "units_by_cost", or a currency in this ledger (ITOT, USD).`,
        } as never);
      }
      return envelope({
        items: [
          {
            entry: {
              date: "2026-03-01",
              entry_hash: "h1",
              directive_type: "Transaction",
              flag: "*",
              payee: "Broker",
              narration: "Buy",
              postings: [
                {
                  account: ACCOUNT,
                  units: { number: "104", currency: "ITOT" },
                  cost: null,
                },
              ],
            },
            change: balance,
            balance,
          },
        ],
        total: 1,
        account: ACCOUNT,
        with_children: true,
      });
    },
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
    getLedgerFavaOptions: async () =>
      envelope({
        conversion_currencies: opts?.conversionCurrencies ?? [],
      }),
    getLedgerPostingsPerAccount: async (
      _o: string,
      _n: string,
      query?: { time?: string },
    ) => envelope(query?.time === "1999" ? [] : [{ account: ACCOUNT }]),
    getLedgerCurrencies: async () => envelope(["ITOT", "USD", ...NAMED]),
    getLedgerCommodities: async () =>
      envelope([{ base: "ITOT", quote: "USD", prices: [] }]),
  };
  const queryShellPost = jest.fn(
    async (_o: string, _n: string, { query }: { query: string }) =>
      query.includes("currency(price)")
        ? envelope({
            result: {
              types: [{ name: "price_currency", dtype: "str" }],
              rows: opts?.priceCurrencies ?? [],
            },
          })
        : envelope({ result: { types: [], rows: [] } }),
  );
  const factory = {
    getPublicApiClient: jest.fn().mockResolvedValue({
      reports,
      journal: {
        getJournal: async (
          _o: string,
          _n: string,
          query?: { time?: string; directive_types?: string[] },
        ) => {
          if (query?.time === "1999") {
            return envelope({ items: [], total: 0 });
          }
          const types = query?.directive_types;
          const items = (opts?.declaredJournalItems ?? []).filter(
            (item) =>
              !types || types.includes(String(item.directive_type ?? "")),
          );
          return envelope({ items, total: items.length });
        },
        getAccountJournal,
      },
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
  const client = new Client({ name: "report-conversion-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  /** Each surface's final register balance (or empty result), or its refusal code. */
  const register = async (
    conversion: string,
    opts?: { account?: string; time?: string },
  ) => {
    const account = opts?.account ?? ACCOUNT;
    const params: Record<string, string> = { account, conversion };
    if (opts?.time) params.time = opts.time;
    const query = resourceQuery(params);
    const response = await fetch(
      `${rest.url}/api-gateway/v1/ledgers/alice/main/register?${query}`,
    );
    const restBody = await response.json();
    const restOut =
      response.status === 200
        ? restBody.account === null
          ? { account: null, rows: restBody.rows }
          : restBody.rows.at(-1).balance
        : restBody.error.code;
    const mcpQuery = resourceQuery({
      conversion,
      ...(opts?.time ? { time: opts.time } : {}),
    });
    const mcpOut = await client
      .readResource({
        uri: `beancount://alice/main/register/${account}?${mcpQuery}`,
      })
      .then((result) => {
        const content = result.contents[0];
        if (!("text" in content)) throw new Error("Expected JSON");
        const parsed = JSON.parse(content.text);
        return parsed.account === null
          ? { account: null, rows: parsed.rows }
          : parsed.rows.at(-1).balance;
      })
      .catch((error: { data?: { code: string } }) => error.data?.code);
    const gql = await graphql({
      schema,
      source: `query($a: String!, $c: String, $t: String) { getLedgerRegister(ledgerId: "alice/main", account: $a, conversion: $c, time: $t) { account rows { balance } } }`,
      variableValues: { a: account, c: conversion, t: opts?.time },
      contextValue: { identity: pinnedReadToken },
    });
    const gqlError = gql.errors?.[0];
    const gqlOut = gqlError
      ? formatError(gqlError.toJSON(), gqlError).extensions?.code
      : (() => {
          const reg = (
            gql.data as {
              getLedgerRegister: {
                account: string | null;
                rows: { balance: unknown }[];
              };
            }
          ).getLedgerRegister;
          return reg.account === null
            ? { account: null, rows: reg.rows }
            : reg.rows.at(-1)?.balance;
        })();
    return { rest: restOut, mcp: mcpOut, gql: gqlOut };
  };

  /** Each surface's holdings outcome: "ok" or its refusal code. */
  const holdings = async (conversion: string) => {
    const query = resourceQuery({ conversion });
    const response = await fetch(
      `${rest.url}/api-gateway/v1/ledgers/alice/main/holdings?${query}`,
    );
    const restOut =
      response.status === 200 ? "ok" : (await response.json()).error.code;
    const mcpOut = await client
      .readResource({
        uri: `beancount://alice/main/holdings?${query}`,
      })
      .then(() => "ok")
      .catch((error: { data?: { code: string } }) => error.data?.code);
    const gql = await graphql({
      schema,
      source: `query($c: String) { getLedgerHoldings(ledgerId: "alice/main", conversion: $c) { valuation } }`,
      variableValues: { c: conversion },
      contextValue: { identity: pinnedReadToken },
    });
    const gqlError = gql.errors?.[0];
    const gqlOut = gqlError
      ? formatError(gqlError.toJSON(), gqlError).extensions?.code
      : "ok";
    return { rest: restOut, mcp: mcpOut, gql: gqlOut };
  };

  /** Each surface's refusal of a holdings or register read: its status or code, message, and whole body. */
  const refusal = async (read: "holdings" | "register", conversion: string) => {
    const query = resourceQuery({ conversion });
    const response = await fetch(
      read === "holdings"
        ? `${rest.url}/api-gateway/v1/ledgers/alice/main/holdings?${query}`
        : `${rest.url}/api-gateway/v1/ledgers/alice/main/register?${resourceQuery({ account: ACCOUNT, conversion })}`,
    );
    const restBody = await response.json();
    const mcpError = await client
      .readResource({
        uri:
          read === "holdings"
            ? `beancount://alice/main/holdings?${query}`
            : `beancount://alice/main/register/${ACCOUNT}?${query}`,
      })
      .then(
        () => undefined,
        (error: McpError) => error,
      );
    const gql = await graphql({
      schema,
      source:
        read === "holdings"
          ? `query($c: String) { getLedgerHoldings(ledgerId: "alice/main", conversion: $c) { valuation } }`
          : `query($a: String!, $c: String) { getLedgerRegister(ledgerId: "alice/main", account: $a, conversion: $c) { account } }`,
      variableValues: { a: ACCOUNT, c: conversion },
      contextValue: { identity: pinnedReadToken },
    });
    const gqlError = gql.errors?.[0];
    const formatted = gqlError && formatError(gqlError.toJSON(), gqlError);
    return {
      rest: [response.status, restBody.error?.message, restBody],
      mcp: [
        (mcpError?.data as { code?: string } | undefined)?.code,
        mcpError?.message,
        mcpError,
      ],
      gql: [formatted?.extensions?.code, formatted?.message, formatted],
    } as Record<string, [unknown, string | undefined, unknown]>;
  };

  return {
    getAccountJournal,
    queryShellPost,
    register,
    holdings,
    refusal,
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

describe("the register's conversion on a cost-basis account", () => {
  it.each([
    ["units", VIEWS.units],
    ["at_cost", VIEWS.at_cost],
    ["USD", VIEWS.USD],
  ])("%s answers the same view on REST, MCP and GraphQL", async (c, view) => {
    const f = await fixture();
    try {
      expect(await f.register(c)).toEqual({ rest: view, mcp: view, gql: view });
    } finally {
      await f.close();
    }
  });

  it.each(NAMED)(
    "converts to %p, a currency the ledger names, on REST, MCP and GraphQL",
    async (c) => {
      const f = await fixture();
      try {
        const view = { [c]: "1" };
        expect(await f.register(c)).toEqual({
          rest: view,
          mcp: view,
          gql: view,
        });
        for (const [, , sent] of f.getAccountJournal.mock.calls)
          expect(sent).toMatchObject({ conversion: c });
      } finally {
        await f.close();
      }
    },
  );

  it("asks the ledger for units, not for no conversion", async () => {
    const f = await fixture();
    try {
      await f.register("units");
      for (const [, , sent] of f.getAccountJournal.mock.calls)
        expect(sent).toMatchObject({ conversion: "units" });
    } finally {
      await f.close();
    }
  });

  it.each(["bogus", "usd", "EUR", "ZZZ", `${LONG_28}X`, "/ZZZ"])(
    "refuses %p alike on every surface",
    async (c) => {
      const f = await fixture();
      try {
        expect(await f.register(c)).toEqual({
          rest: "BAD_USER_INPUT",
          mcp: "BAD_USER_INPUT",
          gql: "BAD_USER_INPUT",
        });
      } finally {
        await f.close();
      }
    },
  );

  // w31-routine/039: empty account match or empty time window still validates conversion.
  it.each([
    ["BOGUS", { account: "Assets:NoSuchAcct" }],
    ["USD,EUR", { account: "Assets:NoSuchAcct" }],
    ["BOGUS", { time: "1999" }],
    ["USD,EUR", { time: "1999" }],
  ] as const)(
    "refuses %p on every surface even when root is empty (%o)",
    async (c, opts) => {
      const f = await fixture();
      try {
        expect(await f.register(c, opts)).toEqual({
          rest: "BAD_USER_INPUT",
          mcp: "BAD_USER_INPUT",
          gql: "BAD_USER_INPUT",
        });
        expect(f.getAccountJournal).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it.each(["units", "at_cost", "at_value", "units_by_cost", "USD"])(
    "still returns empty on every surface for valid %p when root is empty",
    async (c) => {
      const f = await fixture();
      try {
        const empty = { account: null, rows: [] };
        expect(await f.register(c, { account: "Assets:NoSuchAcct" })).toEqual({
          rest: empty,
          mcp: empty,
          gql: empty,
        });
        expect(await f.register(c, { time: "1999" })).toEqual({
          rest: empty,
          mcp: empty,
          gql: empty,
        });
        expect(f.getAccountJournal).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
});

describe("holdings' conversion", () => {
  it.each(["bogus", "usd", "EUR", "ZZZ", `${LONG_28}X`, "/ZZZ"])(
    "refuses %p, which the ledger never names, on every surface",
    async (c) => {
      const f = await fixture();
      try {
        expect(await f.holdings(c)).toEqual({
          rest: "BAD_USER_INPUT",
          mcp: "BAD_USER_INPUT",
          gql: "BAD_USER_INPUT",
        });
        const queries = f.queryShellPost.mock.calls.map(
          ([, , body]) => (body as { query: string }).query,
        );
        expect(queries).not.toContainEqual(expect.stringContaining("GROUP BY"));
        expect(queries).not.toContainEqual(
          expect.stringContaining("FROM prices"),
        );
      } finally {
        await f.close();
      }
    },
  );

  it.each(["USD", "units", ...NAMED])(
    "accepts %p on every surface",
    async (c) => {
      const f = await fixture();
      try {
        expect(await f.holdings(c)).toEqual({
          rest: "ok",
          mcp: "ok",
          gql: "ok",
        });
      } finally {
        await f.close();
      }
    },
  );
});

/**
 * w31-routine/488: currencies declared only via fava-option conversion-currencies,
 * commodity, open, balance, posting @ prices, or custom amount values must be
 * accepted on holdings and empty-root register across REST, MCP, and GraphQL,
 * while unlisted currencies remain refused with BAD_USER_INPUT.
 */
describe("declared-only conversion currencies on holdings and empty-root register (w31-routine/488)", () => {
  const declaredFixture = () =>
    fixture({
      conversionCurrencies: ["USD", "EUR"],
      declaredJournalItems: [
        { directive_type: "Commodity", currency: "CHF" },
        {
          directive_type: "Open",
          account: "Assets:QA20261213:Gbp",
          currencies: ["GBP"],
        },
        {
          directive_type: "Balance",
          account: "Assets:QA20261213:Sek",
          amount: { number: "0", currency: "SEK" },
        },
        {
          directive_type: "Custom",
          type: "budget",
          values: [
            "Assets:Food",
            "monthly",
            { number: "500", currency: "CAD" },
          ],
        },
      ],
      priceCurrencies: [[null], ["AUD"]],
    });

  it.each([
    ["EUR", 'fava-option "conversion-currencies"'],
    ["CHF", "commodity directive"],
    ["GBP", "open directive"],
    ["SEK", "balance directive"],
    ["AUD", "posting @ price"],
    ["CAD", "custom amount value"],
  ])(
    "accepts %s (%s) on holdings and empty-root register across REST, MCP and GraphQL",
    async (c) => {
      const f = await declaredFixture();
      try {
        expect(await f.holdings(c)).toEqual({
          rest: "ok",
          mcp: "ok",
          gql: "ok",
        });
        const empty = { account: null, rows: [] };
        expect(
          await f.register(c, { account: "Assets:QA20261213:NoSuch" }),
        ).toEqual({
          rest: empty,
          mcp: empty,
          gql: empty,
        });
        expect(await f.register(c, { time: "1999" })).toEqual({
          rest: empty,
          mcp: empty,
          gql: empty,
        });
        expect(f.getAccountJournal).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it.each(["BOGUS", "JPY", "usd"])(
    "still refuses unlisted %p on holdings and empty-root register across REST, MCP and GraphQL",
    async (c) => {
      const f = await declaredFixture();
      try {
        expect(await f.holdings(c)).toEqual({
          rest: "BAD_USER_INPUT",
          mcp: "BAD_USER_INPUT",
          gql: "BAD_USER_INPUT",
        });
        expect(
          await f.register(c, { account: "Assets:QA20261213:NoSuch" }),
        ).toEqual({
          rest: "BAD_USER_INPUT",
          mcp: "BAD_USER_INPUT",
          gql: "BAD_USER_INPUT",
        });
        expect(await f.register(c, { time: "1999" })).toEqual({
          rest: "BAD_USER_INPUT",
          mcp: "BAD_USER_INPUT",
          gql: "BAD_USER_INPUT",
        });
        expect(f.getAccountJournal).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
});

/**
 * w31-routine/308. A conversion that holds the `"` its refusal wraps it in (a pasted
 * CSV row) ended the quoted span early, so the rest of it came back whole
 * on every surface: a 1,971-character "Unsupported conversion".
 */
describe("a conversion refusal of a value that holds a quote", () => {
  const WORDS = Array.from({ length: 400 }, (_, i) => `w${i}`).join(" ");
  const QUOTED = `x" ${WORDS}`;
  const CSV = `"2026-01-01","Coffee Shop","4.50" ${WORDS}`;

  it.each([
    ["holdings", "a quote", QUOTED],
    ["holdings", "a CSV row", CSV],
    ["register", "a quote", QUOTED],
    // A comma takes the register's one-currency refusal.
    ["register", "a CSV row", CSV],
  ] as const)(
    "%s bounds a conversion holding %s on every surface",
    async (read, _holding, value) => {
      const f = await fixture();
      try {
        const surfaces = await f.refusal(read, value);
        expect(surfaces.rest[0]).toBe(400);
        expect(surfaces.mcp[0]).toBe("BAD_USER_INPUT");
        expect(surfaces.gql[0]).toBe("BAD_USER_INPUT");
        for (const [, message, whole] of Object.values(surfaces)) {
          expect(message).toContain(
            `Unsupported conversion "${value.slice(0, 120)}…"`,
          );
          expect(message!.length).toBeLessThan(400);
          expect(JSON.stringify(whole)).not.toContain("w399");
        }
        expect(f.getAccountJournal).not.toHaveBeenCalled();
        expect(f.queryShellPost).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
});
