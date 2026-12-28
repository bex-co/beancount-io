import "reflect-metadata";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { graphql } from "graphql";
import { buildSchema } from "type-graphql";
import { LedgerJournalQueryResolver } from "@/features/ledger/api/resolvers/ledger-journal-resolver.query";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { AuthorizationService } from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import {
  pinnedReadToken,
  startV1TestServer,
} from "@/server/rest/__tests__/v1-test-server";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";

/**
 * w31-routine/639 — `getEntryContext` lists every position of each account
 * the entry posts to, one per lot, before and after it. A buy in an account
 * of 1,400 lots made one 119 KB result whose `sha256sum` and `slice`, the
 * inputs of the edit the tool is read for, came after the 100 KB a host hands
 * a model. The tool now stops at 100 KB by cutting the balance lists only,
 * with `balances_counts` every position. REST, GraphQL and the
 * `entry-context` resource still read the whole context, through the real
 * journal service.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity = pinnedReadToken;
const CEILING = 100_000;
const COIN = "Assets:Qa20261222:Coin";
const CASH = "Assets:Qa20261222:Cash";
const HASH = "a1".repeat(16);

/** One lot per daily buy: the cost rises 1 USD a day from 2023-01-01. */
const lots = (count: number, commodity = "QACOIN") =>
  Array.from({ length: count }, (_, i) => {
    const day = new Date(Date.UTC(2023, 0, 1 + i)).toISOString().slice(0, 10);
    return `0.001 ${commodity} {${20000 + i}.00 USD, ${day}}`;
  });

function buy(n: number, narration = `qa-20261222 lot probe ${n}`) {
  const date = new Date(Date.UTC(2023, 0, n)).toISOString().slice(0, 10);
  const cost = `${19999 + n}.00 USD`;
  const slice = `${date} * "${narration}"\n  ${COIN}   0.001 QACOIN {${cost}}\n  ${CASH}\n`;
  return {
    entry: {
      date,
      meta: { filename: "qa-20261222-lots.bean", lineno: 4 * n + 2 },
      entry_hash: HASH,
      directive_type: "Transaction",
      flag: "*",
      payee: null,
      narration,
      postings: [
        { account: COIN, amount: `0.001 QACOIN {${cost}}` },
        { account: CASH, amount: `-${cost}` },
      ],
      tags: [],
      links: [],
    },
    sha256sum: "c1374704".padEnd(64, "0"),
    slice,
    managed_source: null,
    generated_from: null,
    document_file: null,
  };
}

/** The n-th buy's context, as the ledger service returns it. */
function nthBuy(n: number) {
  return {
    ...buy(n),
    balances_before: { [COIN]: lots(n - 1), [CASH]: [`-${n - 1}.00 USD`] },
    balances_after: { [COIN]: lots(n), [CASH]: [`-${n}.00 USD`] },
  };
}

type Context = ReturnType<typeof nthBuy> & {
  balances_counts?: Record<string, { before: number; after: number }>;
};

let resolver: LedgerJournalQueryResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [LedgerJournalQueryResolver],
    container: { get: () => resolver },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});

async function fixture(context: unknown) {
  const journal = {
    getContext: jest.fn(async () => ({
      data: { success: true, data: context },
    })),
  };
  const factory = {
    getPublicApiClient: jest.fn().mockResolvedValue({ journal }),
  };
  const authorization = new AuthorizationService(
    { check: jest.fn().mockResolvedValue(true) },
    jest.fn(),
  );
  const ledgerJournal = new LedgerJournalService(
    factory as never,
    authorization,
  );
  resolver = new LedgerJournalQueryResolver(ledgerJournal);
  const services = { ledgerJournal };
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
  const client = new Client({ name: "entry-context-ceiling", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  return {
    tool: async () => {
      const result = await client.callTool({
        name: "getEntryContext",
        arguments: { entryHash: HASH },
      });
      const [content] = result.content as { type: string; text: string }[];
      const structured = result.structuredContent as {
        ok: boolean;
        result: Context;
      };
      return { isError: result.isError, structured, text: content.text };
    },
    resource: async () => {
      const { contents } = await client.readResource({
        uri: `beancount://alice/main/entry-context/${HASH}`,
      });
      return JSON.parse((contents[0] as { text: string }).text);
    },
    rest: async () => {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/entry-context?entryHash=${HASH}`,
      );
      const body = await response.json();
      return body.data ?? body;
    },
    gql: async () => {
      const response = await graphql({
        schema,
        source: `{ getLedgerEntryContext(ledgerId: "alice/main", entryHash: "${HASH}") {
          entry balances_before balances_after sha256sum slice managed_source generated_from document_file
        } }`,
        contextValue: { identity, getCurrentIdentity: () => identity },
      });
      expect(response.errors).toBeUndefined();
      return (response.data as { getLedgerEntryContext: unknown })
        .getLedgerEntryContext;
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

/** Expects `kept` to be the leading items of `whole`, and returns how many. */
function leading(kept: string[], whole: string[]) {
  expect(kept).toEqual(whole.slice(0, kept.length));
  return kept.length;
}

describe("getEntryContext stops at 100 KB (w31-routine/639)", () => {
  it("cuts the balances of 1,400 lots, keeps the edit's inputs whole and counts every lot", async () => {
    const whole = nthBuy(1400);
    expect(bytes(whole)).toBeGreaterThan(115_000);
    const f = await fixture(whole);
    try {
      const { isError, structured, text } = await f.tool();
      expect(isError).toBeFalsy();
      expect(bytes(structured)).toBeLessThan(CEILING);
      expect(bytes(text)).toBeLessThan(CEILING);
      const [lead, last] = text.split("\n");
      expect(JSON.parse(last)).toEqual(structured);

      const { result } = structured;
      const rest = await f.rest();
      expect(result.sha256sum).toBe(rest.sha256sum);
      expect(result.slice).toBe(rest.slice);
      expect(result.entry).toEqual(rest.entry);
      expect(result.managed_source).toBeNull();
      expect(result.generated_from).toBeNull();
      expect(result.document_file).toBeNull();
      expect(result.balances_counts).toEqual({
        [COIN]: { before: 1399, after: 1400 },
        [CASH]: { before: 1, after: 1 },
      });
      // The short lists stay whole; the two long ones share the rest.
      expect(result.balances_before[CASH]).toEqual(whole.balances_before[CASH]);
      expect(result.balances_after[CASH]).toEqual(whole.balances_after[CASH]);
      const before = leading(
        result.balances_before[COIN],
        whole.balances_before[COIN],
      );
      const after = leading(
        result.balances_after[COIN],
        whole.balances_after[COIN],
      );
      expect(before).toBeGreaterThan(1000);
      expect(before).toBeLessThan(1399);
      expect(Math.abs(before - after)).toBeLessThanOrEqual(1);
      // What is left after the cut is too small for one more lot per list.
      expect(bytes(structured) + 1_000 + 2 * 43).toBeGreaterThan(CEILING);
      expect(lead).toBe(
        `getEntryContext: balances cut at 100 KB, slice and sha256sum whole: ${COIN} holds 1399 positions before, 1400 after; the entry-context resource lists them all`,
      );
    } finally {
      await f.close();
    }
  });

  it("returns the oldest buy in the same account as before, with no cut note", async () => {
    const whole = nthBuy(1);
    const f = await fixture(whole);
    try {
      const { structured, text } = await f.tool();
      expect(structured.result).toEqual(await f.rest());
      expect(structured.result).toEqual(whole);
      expect(structured.result).not.toHaveProperty("balances_counts");
      expect(text.split("\n")[0]).toBe("getEntryContext: ok");
    } finally {
      await f.close();
    }
  });

  it("returns an entry whose own text is over 100 KB whole, with empty balances and their counts", async () => {
    const whole = {
      ...nthBuy(30),
      ...buy(30, `qa-20261222 ${"x".repeat(60_000)}`),
    };
    expect(
      bytes({ ...whole, balances_before: {}, balances_after: {} }),
    ).toBeGreaterThan(CEILING);
    const f = await fixture(whole);
    try {
      const { isError, structured, text } = await f.tool();
      expect(isError).toBeFalsy();
      const { result } = structured;
      expect(result.entry).toEqual(whole.entry);
      expect(result.slice).toBe(whole.slice);
      expect(result.sha256sum).toBe(whole.sha256sum);
      expect(result.balances_before).toEqual({ [COIN]: [], [CASH]: [] });
      expect(result.balances_after).toEqual({ [COIN]: [], [CASH]: [] });
      expect(result.balances_counts).toEqual({
        [COIN]: { before: 29, after: 30 },
        [CASH]: { before: 1, after: 1 },
      });
      expect(text.split("\n")[0]).toBe(
        `getEntryContext: balances cut at 100 KB, slice and sha256sum whole: ${COIN} holds 29 positions before, 30 after (and 1 more account); the entry-context resource lists them all`,
      );
    } finally {
      await f.close();
    }
  });

  it("shares the room between two large accounts and names both in the lead", async () => {
    const whole = {
      ...nthBuy(900),
      balances_before: { [COIN]: lots(899), [CASH]: lots(1200, "QAGOLD") },
      balances_after: { [COIN]: lots(900), [CASH]: lots(1200, "QAGOLD") },
    };
    const f = await fixture(whole);
    try {
      const { structured, text } = await f.tool();
      expect(bytes(text)).toBeLessThan(CEILING);
      const { result } = structured;
      const kept = [
        leading(result.balances_before[COIN], whole.balances_before[COIN]),
        leading(result.balances_after[COIN], whole.balances_after[COIN]),
        leading(result.balances_before[CASH], whole.balances_before[CASH]),
        leading(result.balances_after[CASH], whole.balances_after[CASH]),
      ];
      // Each of the four lists takes about a quarter of the room.
      for (const count of kept) expect(count).toBeGreaterThan(500);
      expect(Math.max(...kept) - Math.min(...kept)).toBeLessThanOrEqual(2);
      expect(result.balances_counts).toEqual({
        [COIN]: { before: 899, after: 900 },
        [CASH]: { before: 1200, after: 1200 },
      });
      expect(text.split("\n")[0]).toBe(
        `getEntryContext: balances cut at 100 KB, slice and sha256sum whole: ${COIN} holds 899 positions before, 900 after (and 1 more account); the entry-context resource lists them all`,
      );
    } finally {
      await f.close();
    }
  });

  it("leaves the context whole on REST, GraphQL and the entry-context resource", async () => {
    const whole = nthBuy(1400);
    const f = await fixture(whole);
    try {
      await f.tool();
      expect(await f.rest()).toEqual(whole);
      expect(await f.resource()).toEqual(whole);
      expect(await f.gql()).toEqual(whole);
    } finally {
      await f.close();
    }
  });
});
