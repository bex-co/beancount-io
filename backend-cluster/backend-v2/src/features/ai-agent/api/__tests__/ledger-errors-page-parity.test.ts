import "reflect-metadata";

import { ApolloServer } from "@apollo/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { LedgerDataQueryResolver } from "@/features/ledger/api/resolvers/ledger-data-resolver.query";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { AuthorizationService } from "@/server/api/authorization";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { formatError } from "@/server/graphql/format-error";
import { pageExtensionsPlugin } from "@/server/graphql/page-extensions-plugin";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import {
  pinnedReadToken,
  startV1TestServer,
} from "@/server/rest/__tests__/v1-test-server";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { BeancountErrorPublic } from "@/foundation/fava";
import type { McpRequestContext } from "../mcp-context";

/**
 * w31-routine/470 — `checkLedger` returned every bean-check error in one
 * result (1,000 errors made 208 KB) behind a lead line of `checkLedger: ok`,
 * and took no argument to ask for fewer. Every surface now reads the same
 * page of the same file-and-line-ordered list through the real ledger data
 * service: the MCP tool and resource default to 100, REST and GraphQL still
 * return the whole list without `limit`.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity = pinnedReadToken;

/** The realistic case: an import that posts to an account it never opened. */
const unopened = (count: number): BeancountErrorPublic[] =>
  Array.from({ length: count }, (_, i) => ({
    source: { filename: "main.bean", lineno: 93 + i * 4 },
    message: "Account Expenses:Uncategorized was never opened",
    code: "E1001",
    hint: "Open it first: add `2026-01-01 open Expenses:Uncategorized` before its first use.",
    severity: "error",
  }));

let resolver: LedgerDataQueryResolver;
let apollo: ApolloServer;
beforeAll(async () => {
  const schema = await buildSchema({
    resolvers: [LedgerDataQueryResolver],
    container: { get: () => resolver },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
  apollo = new ApolloServer({
    schema,
    plugins: [pageExtensionsPlugin],
    formatError,
  });
  await apollo.start();
});
afterAll(() => apollo.stop());

type Page = { limit?: number; offset?: number };
const search = (page: Page) =>
  new URLSearchParams(
    Object.entries(page).map(([key, value]) => [key, String(value)]),
  ).toString();

async function fixture(errors: BeancountErrorPublic[]) {
  const getLedgerErrors = jest.fn(async () => ({
    data: { success: true, data: errors },
  }));
  const getLedgerEntriesCountPerType = jest.fn(async () => ({
    data: { success: true, data: [{ type: "Transaction", count: 1000 }] },
  }));
  const factory = {
    getPublicApiClient: jest.fn().mockResolvedValue({
      reports: { getLedgerErrors, getLedgerEntriesCountPerType },
    }),
  };
  const authorization = new AuthorizationService(
    { check: jest.fn().mockResolvedValue(true) },
    jest.fn(),
  );
  const services = {
    ledgerData: new LedgerDataService(factory as never, authorization),
    ledgerRepo: { getLatestCommit: jest.fn(async () => ({ sha: "abc123" })) },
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
  const client = new Client({ name: "ledger-errors-page", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);

  return {
    getLedgerErrors,
    rest: async (page: Page) => {
      const response = await fetch(
        `${rest.url}/api-gateway/v1/ledgers/alice/main/errors?${search(page)}`,
      );
      return {
        status: response.status,
        body: await response.json(),
        hasMore: response.headers.get("x-has-more"),
        total: response.headers.get("x-total-count"),
        link: response.headers.get("link"),
      };
    },
    gql: async (page: Page) => {
      const response = await apollo.executeOperation(
        {
          query: `query($limit: Int, $offset: Int) {
            getLedgerErrors(ledgerId: "alice/main", limit: $limit, offset: $offset) {
              filename lineno message code hint severity
            }
          }`,
          variables: page,
        },
        { contextValue: { identity } },
      );
      if (response.body.kind !== "single") throw new Error("not single");
      const result = response.body.singleResult;
      return {
        errors: result.errors,
        data: result.data?.getLedgerErrors as
          | { filename: string; lineno: number; message: string }[]
          | undefined,
        page: (result.extensions?.page as Record<string, unknown> | undefined)
          ?.getLedgerErrors,
      };
    },
    resource: async (page: Page) => {
      const query = search(page);
      const { contents } = await client.readResource({
        uri: `beancount://alice/main/errors${query ? `?${query}` : ""}`,
      });
      const content = contents[0] as {
        text: string;
        _meta?: { page?: Record<string, unknown> };
      };
      return { body: JSON.parse(content.text), page: content._meta?.page };
    },
    tool: async (page: Page) => {
      const result = await client.callTool({
        name: "checkLedger",
        arguments: page,
      });
      const [content] = result.content as { type: string; text: string }[];
      return {
        isError: result.isError,
        structured: result.structuredContent as {
          ok: boolean;
          result?: { errorCount: number; errors: BeancountErrorPublic[] };
          error?: { code: string };
          page?: Record<string, unknown>;
        },
        text: content.text,
      };
    },
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

describe("checkLedger pages a ledger's errors (w31-routine/470)", () => {
  const all = unopened(1000);

  it("returns the first 100 of 1,000 errors with the count, a has-more signal and a short lead", async () => {
    const f = await fixture(all);
    try {
      const { isError, structured, text } = await f.tool({});
      expect(isError).toBeFalsy();
      expect(structured.result?.errorCount).toBe(1000);
      expect(structured.result?.errors).toEqual(all.slice(0, 100));
      expect(structured.page).toMatchObject({
        returned: 100,
        limit: 100,
        offset: 0,
        total: 1000,
        hasMore: true,
        nextOffset: 100,
      });
      expect(Buffer.byteLength(text, "utf8")).toBeLessThan(25 * 1024);
      expect(text.split("\n")[0]).toBe(
        "1000 bean-check errors (showing 1–100): Account Expenses:Uncategorized was never opened (main.bean:93)",
      );
    } finally {
      await f.close();
    }
  });

  it("returns the last 100 in file and line order at offset 900", async () => {
    const f = await fixture(all);
    try {
      const { structured, text } = await f.tool({ offset: 900 });
      expect(structured.result?.errorCount).toBe(1000);
      expect(structured.result?.errors).toEqual(all.slice(900));
      expect(structured.page).toMatchObject({ hasMore: false, total: 1000 });
      expect(text.split("\n")[0]).toBe(
        "1000 bean-check errors (showing 901–1000): Account Expenses:Uncategorized was never opened (main.bean:3693)",
      );
    } finally {
      await f.close();
    }
  });

  it("says a clean ledger has no errors", async () => {
    const f = await fixture([]);
    try {
      const { structured, text } = await f.tool({});
      expect(structured.result).toMatchObject({ errorCount: 0, errors: [] });
      expect(structured.page).toMatchObject({ hasMore: false });
      expect(text.split("\n")[0]).toBe("No bean-check errors.");
    } finally {
      await f.close();
    }
  });

  it("names the one error of a ledger with one, with no page range", async () => {
    const f = await fixture(unopened(1));
    try {
      const { text } = await f.tool({});
      expect(text.split("\n")[0]).toBe(
        "1 bean-check error: Account Expenses:Uncategorized was never opened (main.bean:93)",
      );
    } finally {
      await f.close();
    }
  });
});

describe("the errors page on every surface (w31-routine/470)", () => {
  const all = unopened(1000);

  it.each<Page>([
    { limit: 50, offset: 900 },
    { limit: 1, offset: 0 },
    { limit: 1000, offset: 0 },
    { offset: 990 },
  ])("returns the same page for %j", async (page) => {
    const f = await fixture(all);
    try {
      // The MCP reads apply their default of 100; send it to REST and GraphQL.
      const sent = { limit: 100, ...page };
      const start = sent.offset ?? 0;
      const expected = all.slice(start, start + sent.limit);
      const hasMore = start + expected.length < all.length;

      const rest = await f.rest(sent);
      expect(rest.status).toBe(200);
      expect(rest.body).toEqual(expected);
      expect(rest.total).toBe("1000");
      expect(rest.hasMore).toBe(String(hasMore));
      if (hasMore) {
        expect(rest.link).toContain(`offset=${start + expected.length}`);
      } else {
        expect(rest.link).toBeNull();
      }

      const resource = await f.resource(page);
      expect(resource.body).toEqual(expected);
      expect(resource.page).toMatchObject({ total: 1000, hasMore });

      const tool = await f.tool(page);
      expect(tool.structured.result?.errors).toEqual(expected);
      expect(tool.structured.page).toMatchObject({ total: 1000, hasMore });

      const gql = await f.gql(sent);
      expect(gql.errors).toBeUndefined();
      expect(
        gql.data?.map((error) => [error.filename, error.lineno, error.message]),
      ).toEqual(
        expected.map((error) => [
          error.source?.filename,
          error.source?.lineno,
          error.message,
        ]),
      );
      expect(gql.page).toMatchObject({ total: 1000, hasMore });
    } finally {
      await f.close();
    }
  });

  it("keeps REST and GraphQL whole without limit, while MCP reads 100", async () => {
    const f = await fixture(all);
    try {
      const rest = await f.rest({});
      expect(rest.body).toEqual(all);
      expect(rest.hasMore).toBe("false");
      expect(rest.total).toBe("1000");

      const gql = await f.gql({});
      expect(gql.data).toHaveLength(1000);
      expect(gql.page).toMatchObject({ hasMore: false, total: 1000 });

      const resource = await f.resource({});
      expect(resource.body).toEqual(all.slice(0, 100));
      expect(resource.page).toMatchObject({
        limit: 100,
        hasMore: true,
        nextOffset: 100,
      });
    } finally {
      await f.close();
    }
  });

  it.each<Page>([{ limit: 0 }, { limit: 1001 }, { offset: -1 }])(
    "refuses %j as bad input on every surface before reading the ledger",
    async (page) => {
      const f = await fixture(all);
      try {
        // REST refuses a query its schema rejects as 400 VALIDATION_FAILED,
        // as it does for every paged read (staged-paging-parity.test.ts).
        const rest = await f.rest(page);
        expect(rest.status).toBe(400);
        expect(rest.body).toMatchObject({
          error: { code: "VALIDATION_FAILED" },
        });

        // GraphQL's Int arrives unchecked; the service holds it to the bound.
        const gql = await f.gql(page);
        expect(gql.errors?.[0]?.extensions?.code).toBe("BAD_USER_INPUT");

        await expect(f.resource(page)).rejects.toMatchObject({
          data: { code: "BAD_USER_INPUT" },
        });

        const tool = await f.tool(page);
        expect(tool.isError).toBe(true);
        expect(tool.structured.error?.code).toBe("BAD_USER_INPUT");

        expect(f.getLedgerErrors).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
});
