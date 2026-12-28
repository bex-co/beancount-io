import "reflect-metadata";

import { ApolloServer } from "@apollo/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { LedgerDataQueryResolver } from "@/features/ledger/api/resolvers/ledger-data-resolver.query";
import { LedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { AuthorizationService } from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { formatError } from "@/server/graphql/format-error";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import {
  pinnedReadToken,
  startV1TestServer,
} from "@/server/rest/__tests__/v1-test-server";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { AttributesPublic } from "@/foundation/fava";
import type { McpRequestContext } from "../mcp-context";

/**
 * w31-routine/638 — `getLedgerContext` sent a ledger's open accounts twice,
 * once as `accounts` and again inside `attributes`, and capped only payees:
 * 1,512 open accounts made one 124 KB result, past the 100 KB a host hands a
 * model. The tool now lists each name once and stops at 100 KB, keeping the
 * leading open accounts with `accountCount` the whole count. Every other
 * surface still reads the whole list, through the real ledger services.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity = pinnedReadToken;
const CEILING = 100_000;

/** A small business ledger's own accounts, as the probe ledger opens them. */
const BASE = [
  "Assets:Bank:Checking",
  "Assets:Bank:Savings",
  "Assets:Cash",
  "Liabilities:CreditCard",
  "Equity:Opening-Balances",
  "Income:Salary",
  "Income:Interest",
  "Expenses:Food:Groceries",
  "Expenses:Food:Restaurants",
  "Expenses:Rent",
  "Expenses:Utilities",
  "Expenses:Transport",
];
const CLOSED = ["Assets:Bank:OldChecking", "Liabilities:OldCard"];
/** One account per vendor, as the repro's fixture file opens them. */
const vendors = (count: number) =>
  Array.from(
    { length: count },
    (_, i) =>
      `Expenses:Vendors:Qa20261222:Vendor${String(i + 1).padStart(4, "0")}`,
  );
/** A git-stored receipt's link (`ledger-receipt-workflow.ts`). */
const receipts = (count: number) =>
  Array.from({ length: count }, (_, i) => `rcpt_${String(i).padStart(8, "0")}`);
const PAYEES = Array.from({ length: 10 }, (_, i) => `Payee ${i}`);

interface Ledger {
  open: string[];
  links?: string[];
}

let resolver: LedgerDataQueryResolver;
let apollo: ApolloServer;
beforeAll(async () => {
  const schema = await buildSchema({
    resolvers: [LedgerDataQueryResolver],
    container: { get: () => resolver },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
  apollo = new ApolloServer({ schema, formatError });
  await apollo.start();
});
afterAll(() => apollo.stop());

async function fixture({ open, links = receipts(20) }: Ledger) {
  // The ledger service ranks every account by use, closed ones included,
  // so its order differs from the accounts read's.
  const attributes: AttributesPublic = {
    accounts: [...CLOSED, ...open].reverse(),
    tags: ["trip-2026"],
    links,
    years: ["2026"],
    currencies: ["USD"],
    payees: PAYEES,
  };
  const accountsRead = Object.fromEntries(
    [...open, ...CLOSED].map((account) => [
      account,
      {
        close_date: CLOSED.includes(account) ? "2026-06-30" : null,
        meta: {},
        uptodate_status: null,
        balance_string: null,
        last_entry: null,
      },
    ]),
  );
  const ok = (data: unknown) => async () => ({ data: { success: true, data } });
  const reports = {
    getLedgerAttributes: ok(attributes),
    getLedgerAccounts: ok(accountsRead),
    getLedgerCurrencies: ok(attributes.currencies),
    getLedgerPayees: ok(attributes.payees),
    getLedgerYears: ok(attributes.years),
    getLedgerLinks: ok(attributes.links),
    getLedgerSourceFiles: ok(["main.bean", "qa-20261222-accounts.bean"]),
  };
  const factory = {
    getPublicApiClient: jest.fn().mockResolvedValue({ reports }),
  };
  const authorization = new AuthorizationService(
    { check: jest.fn().mockResolvedValue(true) },
    jest.fn(),
  );
  const services = {
    ledgerData: new LedgerDataService(factory as never, authorization),
    ledgerAccount: new LedgerAccountService(factory as never, authorization),
  };
  resolver = new LedgerDataQueryResolver(services.ledgerData);
  const rest = await startV1TestServer(
    { services } as unknown as AppLayers,
    config,
    { apiKeys: false },
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    { identity, services } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "ledger-context-ceiling", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  return {
    attributes,
    tool: async (args: Record<string, unknown> = {}) => {
      const result = await client.callTool({
        name: "getLedgerContext",
        arguments: args,
      });
      const [content] = result.content as { type: string; text: string }[];
      const structured = result.structuredContent as {
        ok: boolean;
        result: {
          attributes: Record<string, string[]>;
          accounts: string[];
          accountCount: number;
          currencies: string[];
          payees: string[];
          payeeCount: number;
          years: string[];
          sourceFiles: string[];
          sourceFileCount: number;
        };
      };
      return { isError: result.isError, structured, text: content.text };
    },
    resource: async (path: string) => {
      const { contents } = await client.readResource({
        uri: `beancount://alice/main/${path}`,
      });
      return JSON.parse((contents[0] as { text: string }).text);
    },
    rest: async (path: string) => {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/${path}`,
      );
      return response.json();
    },
    gql: async () => {
      const response = await apollo.executeOperation(
        {
          query: `{ getLedgerAttributes(ledgerId: "alice/main") {
            accounts tags years links payees currencies
          } }`,
        },
        { contextValue: { identity } },
      );
      if (response.body.kind !== "single") throw new Error("not single");
      return response.body.singleResult.data?.getLedgerAttributes;
    },
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

const bytes = (value: unknown) =>
  Buffer.byteLength(typeof value === "string" ? value : JSON.stringify(value));

/** How many times `name` appears as a whole JSON string in `serialized`. */
const occurrences = (serialized: string, name: string) =>
  serialized.split(JSON.stringify(name)).length - 1;

describe("getLedgerContext lists each name once (w31-routine/638)", () => {
  it("returns 1,512 open accounts whole and under 100 KB, each named once", async () => {
    const open = [...BASE, ...vendors(1500)];
    const f = await fixture({ open });
    try {
      const { isError, structured, text } = await f.tool();
      expect(isError).toBeFalsy();
      const { result } = structured;
      expect(result.accounts).toEqual(open);
      expect(result.accountCount).toBe(1512);
      expect(result.attributes).toEqual({
        tags: ["trip-2026"],
        links: receipts(20),
        closedAccounts: [...CLOSED].reverse(),
      });
      expect(bytes(structured)).toBeLessThan(CEILING);
      expect(bytes(text)).toBeLessThan(CEILING);
      const [lead, last] = text.split("\n");
      expect(lead).toBe("getLedgerContext: ok");
      expect(JSON.parse(last)).toEqual(structured);
      for (const name of [...open, ...CLOSED])
        expect(occurrences(last, name)).toBe(1);
    } finally {
      await f.close();
    }
  });

  it("returns a demo-sized ledger's lists as before, plus accountCount and no cut note", async () => {
    const open = [...BASE, ...vendors(50)];
    const f = await fixture({ open });
    try {
      const { structured, text } = await f.tool({ payeeLimit: 3 });
      expect(structured.result).toEqual({
        attributes: {
          tags: ["trip-2026"],
          links: receipts(20),
          closedAccounts: [...CLOSED].reverse(),
        },
        accounts: open,
        accountCount: 62,
        currencies: ["USD"],
        payees: PAYEES.slice(0, 3),
        payeeCount: 10,
        years: ["2026"],
        sourceFiles: ["main.bean", "qa-20261222-accounts.bean"],
        sourceFileCount: 2,
      });
      expect(text.split("\n")[0]).toBe("getLedgerContext: ok");
    } finally {
      await f.close();
    }
  });
});

describe("getLedgerContext stops at 100 KB (w31-routine/638)", () => {
  it("keeps the leading open accounts of 3,000, counts them all and names the cut", async () => {
    const open = [...BASE, ...vendors(2988)];
    expect(bytes(open)).toBeGreaterThan(CEILING);
    const f = await fixture({ open });
    try {
      const { isError, structured, text } = await f.tool();
      expect(isError).toBeFalsy();
      const { result } = structured;
      const kept = result.accounts.length;
      expect(kept).toBeGreaterThan(2000);
      expect(kept).toBeLessThan(3000);
      expect(result.accounts).toEqual(open.slice(0, kept));
      expect(result.accountCount).toBe(3000);
      expect(bytes(structured)).toBeLessThan(CEILING);
      expect(bytes(text)).toBeLessThan(CEILING);
      const [lead, last] = text.split("\n");
      expect(JSON.parse(last)).toEqual(structured);
      // The lists after the accounts keep only the leading items that still
      // fit, and the lead names each one it shortened.
      const later: [string, string[], string][] = [
        ["closedAccounts", [...CLOSED].reverse(), "closed accounts"],
        ["tags", ["trip-2026"], "tag"],
        ["links", receipts(20), "links"],
      ];
      const also: string[] = [];
      for (const [key, all, noun] of later) {
        const list = result.attributes[key];
        expect(list).toEqual(all.slice(0, list.length));
        const shown = list.length > 0 ? `1–${list.length}` : "none";
        if (list.length < all.length)
          also.push(`${all.length} ${noun} (showing ${shown})`);
      }
      expect(also.length).toBeGreaterThan(0);
      expect(lead).toBe(
        `getLedgerContext: 3000 open accounts (showing 1–${kept}, cut at 100 KB; beancount://alice/main/accounts?status=open lists them all); also cut: ${also.join(", ")}`,
      );

      // The accounts resource, REST and GraphQL read every account.
      expect(await f.resource("accounts?status=open")).toEqual(open);
      expect(await f.rest("accounts?status=open")).toEqual(open);
      expect(await f.rest("accounts")).toEqual([...open, ...CLOSED]);
    } finally {
      await f.close();
    }
  });

  it("keeps every account and the leading links when a year of receipts passes 100 KB", async () => {
    const links = receipts(7000);
    expect(bytes(links)).toBeGreaterThan(CEILING);
    const f = await fixture({ open: BASE, links });
    try {
      const { structured, text } = await f.tool();
      const { result } = structured;
      expect(result.accounts).toEqual(BASE);
      expect(result.attributes.tags).toEqual(["trip-2026"]);
      expect(result.attributes.closedAccounts).toEqual([...CLOSED].reverse());
      const kept = result.attributes.links.length;
      expect(kept).toBeGreaterThan(5000);
      expect(result.attributes.links).toEqual(links.slice(0, kept));
      expect(bytes(text)).toBeLessThan(CEILING);
      expect(text.split("\n")[0]).toBe(
        `getLedgerContext: 7000 links (showing 1–${kept}, cut at 100 KB; beancount://alice/main/links lists them all)`,
      );
      expect(await f.resource("links")).toEqual(links);
    } finally {
      await f.close();
    }
  });

  it("leaves the attributes document whole on its resource, REST and GraphQL", async () => {
    const open = [...BASE, ...vendors(2988)];
    const f = await fixture({ open });
    try {
      await f.tool();
      const whole = f.attributes;
      expect(await f.resource("attributes")).toEqual(whole);
      expect(await f.rest("attributes")).toEqual(whole);
      expect(await f.gql()).toEqual(whole);
    } finally {
      await f.close();
    }
  });
});
