import type { Identity } from "@/server/api/identity";
import "reflect-metadata";
import { ApolloServer } from "@apollo/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import { LedgerQueryResolver } from "@/features/ledger/api/resolvers/ledger-resolver.query";
import { LedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";
import { formatError } from "@/server/graphql/format-error";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { pageExtensionsPlugin } from "@/server/graphql/page-extensions-plugin";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import {
  startV1TestServer,
  readOnlyToken,
  pinnedReadToken,
  sessionIdentity,
} from "@/server/rest/__tests__/v1-test-server";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import { ForbiddenError } from "@/shared/errors";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "../mcp-context";

const config = {
  api: { scopeEnforcement: "enforce" },
  gitea: { hostname: "example.com", externalHttpPort: 443, sshPort: 22 },
} as AppConfig;
const ledger = {
  full_name: "alice/main",
  name: "main",
  empty: false,
  private: true,
  created_at: "2026-01-01",
  updated_at: "2026-09-01",
  size: 42,
  description: "café books",
};
const fields =
  "id name fullName sshUrl httpUrl empty private createdAt updatedAt size description";
const envelope = (data: unknown) => ({ data: { success: true, data } });

let currentResolver: LedgerQueryResolver;
let schemaPromise: ReturnType<typeof buildSchema> | undefined;

async function fixture(
  caller: Identity | null = readOnlyToken,
  appConfig: AppConfig = config,
  missingOwner?: { private: boolean },
) {
  const identity = caller ?? undefined;
  const authorizeOrThrow = jest.fn().mockResolvedValue(undefined);
  const repository = missingOwner
    ? { ...ledger, id: 42, ...missingOwner }
    : ledger;
  const ledgers = {
    listLedgers: jest.fn().mockResolvedValue(envelope([ledger])),
    getLedger: jest.fn().mockResolvedValue(envelope(repository)),
    listUserLedgers: jest.fn().mockResolvedValue(envelope([ledger])),
    searchLedgers: jest.fn().mockResolvedValue(envelope({ data: [ledger] })),
  };
  const giteaFactory = {
    getAdminApiClient: () => ({
      repos: { repoGet: async () => ({ data: repository }) },
    }),
    getUserApiClient: async () => ({
      user: { userCurrentCheckStarring: async () => ({ status: 404 }) },
      repos: { repoGet: async () => ({ data: { owner: { id: 1 } } }) },
    }),
  };
  const user = {
    getById: async () => ({ ledger_username: "visitor" }),
    getUserByUsername: async () => null,
  };
  const factory = {
    getPublicApiClient: async () => ({ ledgers }),
    getAdminClient: () => ({
      ledgers: { getLedger: async () => envelope(repository) },
    }),
    getApiContext: async () => ({
      favaApiClient: {
        ledgers,
        collaborators: {
          getLedgerCollaboratorPermission: async () =>
            envelope({ permission: "none" }),
        },
      },
      favaUser: { username: "alice" },
    }),
  };
  const authorization = missingOwner
    ? new AuthorizationService(
        new SourceBackedRelationshipEvaluator(
          {} as never,
          { user } as never,
          giteaFactory as never,
          factory as never,
        ),
        jest.fn(),
      )
    : ({ authorizeOrThrow } as never);
  const workflow = new LedgerWorkflow(
    factory as never,
    giteaFactory as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    appConfig,
    authorization,
  );
  currentResolver = new LedgerQueryResolver(workflow);
  schemaPromise ??= buildSchema({
    resolvers: [LedgerQueryResolver],
    container: { get: () => currentResolver },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
  const schema = await schemaPromise;
  const rest = await startV1TestServer(
    { workflows: { ledger: workflow } } as unknown as AppLayers,
    appConfig,
    { apiKeys: false },
  );
  rest.setIdentity(identity);
  const server = assembleMcpRegistry(
    {
      identity: identity ?? readOnlyToken,
      ledgerWorkflow: workflow,
    } as unknown as McpRequestContext,
    appConfig,
  );
  const client = new Client({ name: "catalog-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), server.connect(b)]);
  return {
    client,
    ledgers,
    authorizeOrThrow,
    rest: (path: string) =>
      fetch(
        `${rest.url}/api-gateway/v1/ledgers${path.startsWith("?") || !path ? path : `/${path}`}`,
      ),
    gql: (field: string) =>
      graphql({
        schema,
        source: `{ ${field} { ${fields} } }`,
        contextValue: {
          identity,
          getCurrentIdentity: () => identity,
        },
      }),
    /** One aliased root field through Apollo, so `extensions.page` is filled. */
    gqlPage: async (field: string) => {
      const apollo = new ApolloServer({
        schema,
        plugins: [pageExtensionsPlugin],
      });
      await apollo.start();
      try {
        const response = await apollo.executeOperation(
          { query: `{ rows: ${field} { fullName } }` },
          {
            contextValue: { identity, getCurrentIdentity: () => identity },
          },
        );
        if (response.body.kind !== "single") throw new Error("not single");
        const { data, errors, extensions } = response.body.singleResult;
        expect(errors).toBeUndefined();
        return {
          rows: (data as { rows: { fullName: string }[] }).rows,
          page: (extensions?.page as Record<string, unknown> | undefined)?.rows,
        };
      } finally {
        await apollo.stop();
      }
    },
    close: async () => {
      await client.close();
      await server.close();
      await rest.close();
    },
  };
}

describe("catalog adapters", () => {
  it.each([
    {
      path: "?page=2&limit=7",
      uri: "beancount://catalog/ledgers?page=2&limit=7",
      gql: "listLedgers(page: 2, limit: 7)",
      field: "listLedgers",
      call: "listLedgers",
      args: [{ page: 2, limit: 7 }],
    },
    {
      path: "alice/main",
      uri: "beancount://alice/main/metadata",
      gql: 'getLedger(ledgerId: "alice/main")',
      field: "getLedger",
      call: "getLedger",
      args: ["alice", "main"],
    },
    {
      path: "owned?page=2&limit=7",
      uri: "beancount://catalog/ledgers/owned?page=2&limit=7",
      gql: "listUserOwnedLedgers(page: 2, limit: 7)",
      field: "listUserOwnedLedgers",
      call: "listUserLedgers",
      args: ["alice", { page: 2, limit: 7 }],
    },
    {
      path: "search?q=caf%C3%A9&topic=false&includeDesc=true&uid=2&priorityOwnerId=3&teamId=4&starredBy=5&private=false&isPrivate=true&template=false&archived=false&mode=source&exclusive=true&sort=updated&order=desc&page=2&limit=7",
      uri: "beancount://catalog/ledgers/search?q=caf%C3%A9&topic=false&includeDesc=true&uid=2&priorityOwnerId=3&teamId=4&starredBy=5&private=false&isPrivate=true&template=false&archived=false&mode=source&exclusive=true&sort=updated&order=desc&page=2&limit=7",
      gql: 'searchLedgers(q: "café", topic: false, includeDesc: true, uid: 2, priorityOwnerId: 3, teamId: 4, starredBy: 5, private: false, isPrivate: true, template: false, archived: false, mode: "source", exclusive: true, sort: "updated", order: "desc", page: 2, limit: 7)',
      field: "searchLedgers",
      call: "searchLedgers",
      args: [
        {
          q: "café",
          topic: false,
          include_desc: true,
          uid: 2,
          priority_owner_id: 3,
          team_id: 4,
          starred_by: 5,
          private: false,
          is_private: true,
          template: false,
          archived: false,
          mode: "source",
          exclusive: true,
          sort: "updated",
          order: "desc",
          page: 2,
          limit: 7,
        },
      ],
    },
  ])("preserves $field results and inputs across surfaces", async (entry) => {
    const f = await fixture();
    try {
      const response = await f.rest(entry.path);
      expect(response.status).toBe(200);
      const rest = await response.json();
      const gql = await f.gql(entry.gql);
      expect(gql.errors).toBeUndefined();
      const mcp = await f.client.readResource({ uri: entry.uri });
      const content = mcp.contents[0];
      if (!("text" in content)) throw new Error("Expected JSON resource text");
      expect(JSON.parse(content.text)).toEqual(rest);
      // GraphQL returns only selected fields; REST/MCP may also carry permissions.
      expect(rest).toMatchObject(gql.data?.[entry.field] as object);
      const call = f.ledgers[entry.call as keyof typeof f.ledgers];
      expect(call).toHaveBeenCalledTimes(3);
      for (const args of call.mock.calls) expect(args).toEqual(entry.args);
    } finally {
      await f.close();
    }
  });

  it("says the same thing about what remains on REST, the MCP resource and the MCP tool", async () => {
    const f = await fixture();
    try {
      // One ledger comes back for a page size of one: a full page, so more may follow.
      const response = await f.rest("?page=2&limit=1");
      expect(response.status).toBe(200);
      expect(response.headers.get("x-has-more")).toBe("true");
      expect(response.headers.get("link")).toBe(
        '</api-gateway/v1/ledgers?page=3&limit=1>; rel="next"',
      );
      const expected = {
        returned: 1,
        limit: 1,
        page: 2,
        hasMore: true,
        nextPage: 3,
      };
      const resource = await f.client.readResource({
        uri: "beancount://catalog/ledgers?page=2&limit=1",
      });
      expect(resource.contents[0]._meta).toEqual({ page: expected });
      // A host that shows only content text sees the signal too, in a second
      // item, while the first stays byte-identical to the REST body (t004).
      expect((resource.contents[0] as { text: string }).text).toBe(
        await response.text(),
      );
      expect(resource.contents[1]).toEqual({
        uri: "beancount://catalog/ledgers?page=2&limit=1",
        mimeType: "application/json",
        text: JSON.stringify({ page: expected }),
      });
      expect(resource.contents).toHaveLength(2);
      const tool = await f.client.callTool({
        name: "listLedgers",
        arguments: { page: 2, limit: 1 },
      });
      expect(tool.structuredContent).toMatchObject({
        ok: true,
        page: expected,
      });
    } finally {
      await f.close();
    }
  });

  // w1/m46: a self-hosted stack whose SSH proxy is off serves no Git over SSH,
  // so no surface may hand out an SSH clone address.
  it("returns the same null sshUrl on every surface when no Git over SSH is served", async () => {
    const f = await fixture(readOnlyToken, {
      ...config,
      gitea: { ...config.gitea, sshUnavailable: true },
    } as AppConfig);
    try {
      const rest = await (await f.rest("alice/main")).json();
      const gql = await f.gql('getLedger(ledgerId: "alice/main")');
      expect(gql.errors).toBeUndefined();
      const resource = await f.client.readResource({
        uri: "beancount://alice/main/metadata",
      });
      const tool = await f.client.callTool({
        name: "listLedgers",
        arguments: {},
      });
      const toolLedgers = (
        tool.structuredContent as { result: Array<{ sshUrl: unknown }> }
      ).result;
      expect(rest.sshUrl).toBeNull();
      expect(rest.httpUrl).toBe("https://example.com/alice/main.git");
      expect(
        (gql.data?.getLedger as { sshUrl: unknown } | undefined)?.sshUrl,
      ).toBeNull();
      const text = (resource.contents[0] as { text: string }).text;
      expect(JSON.parse(text).sshUrl).toBeNull();
      expect(toolLedgers[0].sshUrl).toBeNull();
      expect(tool.isError).toBeFalsy();
    } finally {
      await f.close();
    }
  });

  it("refuses catalog access before contacting the ledger service", async () => {
    const f = await fixture();
    f.authorizeOrThrow.mockRejectedValue(new ForbiddenError("Access revoked"));
    try {
      expect((await f.rest("owned")).status).toBe(403);
      expect((await f.gql("listUserOwnedLedgers")).errors).toHaveLength(1);
      await expect(
        f.client.readResource({ uri: "beancount://catalog/ledgers/owned" }),
      ).rejects.toThrow();
      expect(f.ledgers.listUserLedgers).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});

describe("ledger metadata when the owner account is missing", () => {
  it("keeps anonymous GraphQL reads of an explicitly public ledger", async () => {
    const f = await fixture(null, config, { private: false });
    try {
      const gql = await f.gql('getLedger(ledgerId: "alice/main")');
      expect(gql.errors).toBeUndefined();
      expect(gql.data?.getLedger).toMatchObject({
        fullName: "alice/main",
        private: false,
      });
      expect((await f.rest("alice/main")).status).toBe(401);
    } finally {
      await f.close();
    }
  });

  it.each([
    ["signed-in visitor", sessionIdentity],
    ["scoped reader", readOnlyToken],
  ])("reads an explicitly public ledger for a %s", async (_type, identity) => {
    const f = await fixture(identity, config, { private: false });
    try {
      const response = await f.rest("alice/main");
      expect(response.status).toBe(200);
      const rest = await response.json();
      expect(rest).toMatchObject({ fullName: "alice/main", private: false });
      const gql = await f.gql('getLedger(ledgerId: "alice/main")');
      expect(gql.errors).toBeUndefined();
      expect(rest).toMatchObject(gql.data?.getLedger as object);
      const resource = await f.client.readResource({
        uri: "beancount://alice/main/metadata",
      });
      const content = resource.contents[0];
      if (!("text" in content)) throw new Error("Expected JSON resource text");
      expect(JSON.parse(content.text)).toEqual(rest);
    } finally {
      await f.close();
    }
  });

  it("conceals a private ledger across surfaces for a non-collaborator", async () => {
    const f = await fixture(readOnlyToken, config, { private: true });
    try {
      const rest = await f.rest("alice/main");
      expect(rest.status).toBe(404);
      // Exactly the miss it stands in for.
      expect(await rest.json()).toEqual({
        ok: false,
        error: { code: "NOT_FOUND", message: "Ledger not found" },
      });
      const gql = await f.gql('getLedger(ledgerId: "alice/main")');
      const error = gql.errors?.[0];
      expect(error).toBeDefined();
      expect(formatError(error!.toJSON(), error!).extensions).toEqual({
        code: "NOT_FOUND",
      });
      await expect(
        f.client.readResource({ uri: "beancount://alice/main/metadata" }),
      ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
      expect(f.ledgers.getLedger).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});

// w1/205: the account catalog and the owned-ledgers list took any page and
// limit and echoed it back, while search, the public catalog and REST refused.
describe("list pagination arguments", () => {
  it.each(
    [
      ["catalog/ledgers/owned", "listUserOwnedLedgers", "owned"],
      ["catalog/ledgers", "listLedgers", ""],
    ].flatMap(([uri, field, path]) =>
      [
        ["limit=0", "limit: 0", "limit"],
        ["limit=1000", "limit: 1000", "limit"],
        ["page=-1", "page: -1", "page"],
        ["page=0", "page: 0", "page"],
      ].map(([param, gqlArg, name]) => [uri, field, path, param, gqlArg, name]),
    ),
  )(
    "refuses %s on %s on every surface before listing",
    async (uri, field, path, param, gqlArg, name) => {
      const f = await fixture();
      try {
        const rest = await f.rest(`${path}?${param}`);
        expect(rest.status).toBe(400);
        await expect(
          f.client.readResource({ uri: `beancount://${uri}?${param}` }),
        ).rejects.toMatchObject({ data: { code: "BAD_USER_INPUT" } });
        const gql = await f.gql(`${field}(${gqlArg})`);
        const error = gql.errors?.[0];
        expect(error).toBeDefined();
        expect(formatError(error!.toJSON(), error!).extensions).toMatchObject({
          code: "BAD_USER_INPUT",
          field: name,
        });
        expect(f.ledgers.listLedgers).not.toHaveBeenCalled();
        expect(f.ledgers.listUserLedgers).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
});

// w23-routine/019: search ignored a bad `order`, `limit=0` and negative ids, unlike
// the catalog's other lists.
describe("search arguments", () => {
  it.each([
    ["order=sideways", 'order: "sideways"', "order"],
    ["limit=0", "limit: 0", "limit"],
    ["limit=1000", "limit: 1000", "limit"],
    ["page=0", "page: 0", "page"],
    ["starredBy=-5", "starredBy: -5", "starredBy"],
  ])(
    "refuses %s on every surface before searching",
    async (param, gqlArg, field) => {
      const f = await fixture();
      try {
        const rest = await f.rest(`search?q=example&${param}`);
        expect(rest.status).toBe(400);
        await expect(
          f.client.readResource({
            uri: `beancount://catalog/ledgers/search?q=example&${param}`,
          }),
        ).rejects.toMatchObject({ data: { code: "BAD_USER_INPUT" } });
        const gql = await f.gql(`searchLedgers(q: "example", ${gqlArg})`);
        const error = gql.errors?.[0];
        expect(error).toBeDefined();
        expect(formatError(error!.toJSON(), error!).extensions).toMatchObject({
          code: "BAD_USER_INPUT",
          field,
        });
        expect(f.ledgers.searchLedgers).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it("still passes valid order and bounds through", async () => {
    const f = await fixture();
    try {
      for (const order of ["asc", "desc"]) {
        expect(
          (await f.rest(`search?q=example&order=${order}&limit=100`)).status,
        ).toBe(200);
      }
      expect(f.ledgers.searchLedgers).toHaveBeenCalledTimes(2);
    } finally {
      await f.close();
    }
  });
});

describe("catalogs larger than one ledger-service page", () => {
  const catalog = Array.from({ length: 120 }, (_, i) => {
    const name = `book-${String(i + 1).padStart(3, "0")}`;
    return { ...ledger, full_name: `alice/${name}`, name };
  });
  const fullNames = (from: number, to: number) =>
    catalog.slice(from - 1, to).map((entry) => entry.full_name);
  // The ledger service relays Gitea: at most 50 per page, 30 when `limit` is omitted.
  const paged = ({
    page,
    limit,
  }: { page?: number | null; limit?: number | null } = {}) => {
    const size = Math.min(limit && limit > 0 ? limit : 30, 50);
    const start = ((page && page > 0 ? page : 1) - 1) * size;
    return Promise.resolve(envelope(catalog.slice(start, start + size)));
  };
  const namesOf = (rows: unknown) =>
    (rows as { fullName: string }[]).map((row) => row.fullName);

  async function pagedFixture() {
    const f = await fixture();
    f.ledgers.listLedgers.mockImplementation(paged);
    f.ledgers.listUserLedgers.mockImplementation(
      (_owner: string, query: Parameters<typeof paged>[0]) => paged(query),
    );
    return f;
  }

  async function resourceRows(
    f: Awaited<ReturnType<typeof fixture>>,
    uri: string,
  ) {
    const content = (await f.client.readResource({ uri })).contents[0];
    if (!("text" in content)) throw new Error("Expected JSON resource text");
    return JSON.parse(content.text) as unknown;
  }

  async function toolRows(
    f: Awaited<ReturnType<typeof fixture>>,
    args: Record<string, number>,
  ) {
    const result = await f.client.callTool({
      name: "listLedgers",
      arguments: args,
    });
    expect(result.isError).not.toBe(true);
    return (result.structuredContent as { result: unknown }).result;
  }

  it.each([
    {
      kind: "accessible",
      path: "",
      uri: "beancount://catalog/ledgers",
      field: "listLedgers",
    },
    {
      kind: "owned",
      path: "owned",
      uri: "beancount://catalog/ledgers/owned",
      field: "listUserOwnedLedgers",
    },
  ])(
    "returns the whole $kind catalog when page and limit are omitted",
    async (entry) => {
      const f = await pagedFixture();
      try {
        const response = await f.rest(entry.path);
        expect(response.status).toBe(200);
        const rest = await response.json();
        expect(namesOf(rest)).toEqual(fullNames(1, 120));
        const gql = await f.gql(entry.field);
        expect(gql.errors).toBeUndefined();
        expect(rest).toMatchObject(gql.data?.[entry.field] as object);
        expect(await resourceRows(f, entry.uri)).toEqual(rest);
        if (entry.field === "listLedgers")
          expect(namesOf(await toolRows(f, {}))).toEqual(fullNames(1, 120));
      } finally {
        await f.close();
      }
    },
  );

  // w31-routine/012: a page sent without a size read the host's default page of 30
  // and reported `hasMore: false`, so a catalog of 120 looked like 30.
  it.each([
    {
      kind: "accessible",
      path: "",
      uri: "beancount://catalog/ledgers",
      field: "listLedgers",
    },
    {
      kind: "owned",
      path: "owned",
      uri: "beancount://catalog/ledgers/owned",
      field: "listUserOwnedLedgers",
    },
  ])(
    "says more remains after a full $kind page asked for without a size",
    async (entry) => {
      const f = await pagedFixture();
      try {
        for (const [page, from, to, hasMore] of [
          [1, 1, 30, true],
          [4, 91, 120, true],
          [5, 1, 0, false],
        ] as const) {
          const expected = {
            returned: to - from + 1,
            limit: 30,
            page,
            hasMore,
            ...(hasMore && { nextPage: page + 1 }),
          };
          const response = await f.rest(`${entry.path}?page=${page}`);
          expect(response.status).toBe(200);
          expect(namesOf(await response.json())).toEqual(fullNames(from, to));
          expect(response.headers.get("x-has-more")).toBe(String(hasMore));
          expect(response.headers.get("link")).toBe(
            hasMore
              ? `</api-gateway/v1/ledgers${entry.path ? `/${entry.path}` : ""}?page=${page + 1}&limit=30>; rel="next"`
              : null,
          );
          const resource = await f.client.readResource({
            uri: `${entry.uri}?page=${page}`,
          });
          expect(resource.contents[0]._meta).toEqual({ page: expected });
          const gql = await f.gqlPage(`${entry.field}(page: ${page})`);
          expect(namesOf(gql.rows)).toEqual(fullNames(from, to));
          expect(gql.page).toEqual(expected);
          if (entry.field === "listLedgers") {
            const tool = await f.client.callTool({
              name: "listLedgers",
              arguments: { page },
            });
            expect(tool.structuredContent).toMatchObject({
              ok: true,
              page: expected,
            });
          }
        }
        // The default size is sent, not left to the ledger service.
        const upstream =
          entry.field === "listLedgers"
            ? f.ledgers.listLedgers.mock.calls.map(([query]) => query)
            : f.ledgers.listUserLedgers.mock.calls.map(([, query]) => query);
        expect(upstream.length).toBeGreaterThan(0);
        for (const query of upstream) expect(query.limit).toBe(30);
      } finally {
        await f.close();
      }
    },
  );

  it("returns exactly the documented maximum page size on every surface", async () => {
    const f = await pagedFixture();
    try {
      for (const [page, from, to] of [
        [1, 1, 100],
        [2, 101, 120],
      ]) {
        const response = await f.rest(`?page=${page}&limit=100`);
        expect(response.status).toBe(200);
        expect(namesOf(await response.json())).toEqual(fullNames(from, to));
        const gql = await f.gql(`listLedgers(page: ${page}, limit: 100)`);
        expect(gql.errors).toBeUndefined();
        expect(namesOf(gql.data?.listLedgers)).toEqual(fullNames(from, to));
        expect(
          namesOf(
            await resourceRows(
              f,
              `beancount://catalog/ledgers?page=${page}&limit=100`,
            ),
          ),
        ).toEqual(fullNames(from, to));
        expect(namesOf(await toolRows(f, { page, limit: 100 }))).toEqual(
          fullNames(from, to),
        );
      }
    } finally {
      await f.close();
    }
  });
});

// w31-routine/012: search without a `limit` let the ledger service pick the page size
// (20 for a query naming an owner, 30 otherwise) and reported that first page
// as every match; a `limit` above 50 came back clamped to 50 and read as the
// last page.
describe("searches larger than one default page", () => {
  const catalog = Array.from({ length: 263 }, (_, i) => {
    const name = `co-${String(i + 1).padStart(3, "0")}`;
    return { ...ledger, full_name: `open_ledger/${name}`, name };
  });
  const fullNames = (from: number, to: number) =>
    catalog.slice(from - 1, to).map((entry) => entry.full_name);
  const namesOf = (rows: unknown) =>
    (rows as { fullName: string }[]).map((row) => row.fullName);
  // The ledger service: a word naming an owner is paged there, 20 by default
  // and unclamped; any other search is Gitea's, 30 by default and at most 50.
  const host = ({
    q,
    page,
    limit,
  }: { q?: string; page?: number; limit?: number } = {}) => {
    const size =
      q === "open_ledger" ? (limit ?? 20) : Math.min(limit ?? 30, 50);
    const start = ((page ?? 1) - 1) * size;
    return Promise.resolve(
      envelope({ data: catalog.slice(start, start + size) }),
    );
  };

  async function searchFixture() {
    const f = await fixture();
    f.ledgers.searchLedgers.mockImplementation(host);
    return f;
  }

  it.each([
    { label: "a query naming an owner", q: "open_ledger" },
    { label: "no query", q: undefined },
  ])(
    "reads a page of 30 for $label and says more remains on every surface",
    async ({ q }) => {
      const f = await searchFixture();
      const query = q ? `q=${q}` : "";
      try {
        const expected = {
          returned: 30,
          limit: 30,
          page: 1,
          hasMore: true,
          nextPage: 2,
        };
        const response = await f.rest(`search${query ? `?${query}` : ""}`);
        expect(response.status).toBe(200);
        const rest = await response.json();
        expect(namesOf(rest)).toEqual(fullNames(1, 30));
        expect(response.headers.get("x-has-more")).toBe("true");
        expect(response.headers.get("link")).toBe(
          `</api-gateway/v1/ledgers/search?${query ? `${query}&` : ""}page=2&limit=30>; rel="next"`,
        );
        const uri = `beancount://catalog/ledgers/search${query ? `?${query}` : ""}`;
        const resource = await f.client.readResource({ uri });
        const [content, signal] = resource.contents;
        expect((content as { text: string }).text).toBe(JSON.stringify(rest));
        expect(content._meta).toEqual({ page: expected });
        expect(signal).toEqual({
          uri,
          mimeType: "application/json",
          text: JSON.stringify({ page: expected }),
        });
        const gql = await f.gqlPage(
          q ? `searchLedgers(q: "${q}")` : "searchLedgers",
        );
        expect(namesOf(gql.rows)).toEqual(fullNames(1, 30));
        expect(gql.page).toEqual(expected);
        for (const [args] of f.ledgers.searchLedgers.mock.calls)
          expect(args).toEqual({ ...(q && { q }), limit: 30 });
      } finally {
        await f.close();
      }
    },
  );

  it("reaches every match by following the signal from an unpaged search", async () => {
    const f = await searchFixture();
    try {
      const viaLink: string[] = [];
      let next: string | null = "search?q=open_ledger";
      while (next) {
        const response = await f.rest(next);
        viaLink.push(...namesOf(await response.json()));
        const link = response.headers.get("link");
        next =
          link && link.replace(/^<\/api-gateway\/v1\/ledgers\/(.*)>.*$/, "$1");
      }
      expect(viaLink).toEqual(fullNames(1, 263));

      const viaResource: string[] = [];
      let page: number | undefined = 1;
      while (page) {
        const query: string = page > 1 ? `&page=${page}` : "";
        const { contents } = await f.client.readResource({
          uri: `beancount://catalog/ledgers/search?q=open_ledger${query}`,
        });
        const { text, _meta } = contents[0] as { text: string; _meta: object };
        viaResource.push(...namesOf(JSON.parse(text)));
        page = (_meta as { page: { nextPage?: number } }).page.nextPage;
      }
      expect(viaResource).toEqual(fullNames(1, 263));
    } finally {
      await f.close();
    }
  });

  it("serves a limit above the host's page size in full on every surface", async () => {
    const f = await searchFixture();
    try {
      for (const [page, from, to, hasMore] of [
        [1, 1, 100, true],
        [2, 101, 200, true],
        [3, 201, 263, false],
      ] as const) {
        const response = await f.rest(`search?q=co&page=${page}&limit=100`);
        expect(response.status).toBe(200);
        expect(namesOf(await response.json())).toEqual(fullNames(from, to));
        expect(response.headers.get("x-has-more")).toBe(String(hasMore));
        const [content] = (
          await f.client.readResource({
            uri: `beancount://catalog/ledgers/search?q=co&page=${page}&limit=100`,
          })
        ).contents;
        expect(namesOf(JSON.parse((content as { text: string }).text))).toEqual(
          fullNames(from, to),
        );
        expect(content._meta).toMatchObject({ page: { hasMore } });
        const gql = await f.gqlPage(
          `searchLedgers(q: "co", page: ${page}, limit: 100)`,
        );
        expect(namesOf(gql.rows)).toEqual(fullNames(from, to));
        expect(gql.page).toMatchObject({ hasMore });
      }
    } finally {
      await f.close();
    }
  });
});

describe("pinned catalog disclosure", () => {
  it.each([1, 2])(
    "returns only the pinned ledger on catalog page %s",
    async (page) => {
      const f = await fixture(pinnedReadToken);
      try {
        const response = await f.rest(`?page=${page}&limit=10`);
        expect(response.status).toBe(200);
        const rest = await response.json();
        const gql = await f.gql(`listLedgers(page: ${page}, limit: 10)`);
        expect(gql.errors).toBeUndefined();
        const resource = await f.client.readResource({
          uri: `beancount://catalog/ledgers?page=${page}&limit=10`,
        });
        const content = resource.contents[0];
        if (!("text" in content))
          throw new Error("Expected JSON resource text");
        expect(JSON.parse(content.text)).toEqual(rest);
        expect(rest).toMatchObject(gql.data?.listLedgers as object);
        expect(rest).toHaveLength(page === 1 ? 1 : 0);
        if (page === 1) expect(rest[0].fullName).toBe("alice/main");
        expect(f.ledgers.listLedgers).not.toHaveBeenCalled();
        expect(f.ledgers.getLedger).toHaveBeenCalledTimes(3);
      } finally {
        await f.close();
      }
    },
  );

  it.each(["owned", "search"])(
    "filters other ledgers from the pinned %s catalog",
    async (kind) => {
      const f = await fixture(pinnedReadToken);
      const mixed = [
        ledger,
        { ...ledger, full_name: "alice/other", name: "other" },
      ];
      f.ledgers.listUserLedgers.mockResolvedValue(envelope(mixed));
      f.ledgers.searchLedgers.mockResolvedValue(envelope({ data: mixed }));
      try {
        const response = await f.rest(kind);
        const rest = await response.json();
        const field =
          kind === "owned" ? "listUserOwnedLedgers" : "searchLedgers";
        const gql = await f.gql(field);
        expect(gql.errors).toBeUndefined();
        const resource = await f.client.readResource({
          uri: `beancount://catalog/ledgers/${kind}`,
        });
        const content = resource.contents[0];
        if (!("text" in content))
          throw new Error("Expected JSON resource text");
        expect(JSON.parse(content.text)).toEqual(rest);
        expect(rest).toMatchObject(gql.data?.[field] as object);
        expect(
          rest.map((entry: { fullName: string }) => entry.fullName),
        ).toEqual(["alice/main"]);
      } finally {
        await f.close();
      }
    },
  );

  // w31-routine/448: the owned list and search read the caller's upstream page
  // and then dropped every ledger but the pin. Page 1 came back empty with
  // `hasMore: false` while the pin sat on a later page, and the page that held
  // it told the credential how many of the owner's ledgers sort before it.
  describe("over more than one upstream page", () => {
    const catalog = Array.from({ length: 120 }, (_, i) => {
      const name = `book-${String(i + 1).padStart(3, "0")}`;
      return { ...ledger, full_name: `alice/${name}`, name };
    });
    type Query = { q?: string; page?: number | null; limit?: number | null };
    // The ledger service relays Gitea: at most 50 per page, 30 when `limit` is omitted.
    const pageOf = (rows: typeof catalog, { page, limit }: Query = {}) => {
      const size = Math.min(limit && limit > 0 ? limit : 30, 50);
      const start = ((page && page > 0 ? page : 1) - 1) * size;
      return rows.slice(start, start + size);
    };
    const namesOf = (rows: unknown) =>
      (rows as { fullName: string }[]).map((row) => row.fullName);
    const surfaces = {
      owned: {
        path: "owned",
        uri: "beancount://catalog/ledgers/owned",
        field: "listUserOwnedLedgers",
      },
      search: {
        path: "search",
        uri: "beancount://catalog/ledgers/search",
        field: "searchLedgers",
      },
    };
    type Kind = keyof typeof surfaces;

    async function pinnedFixture(pin: string) {
      const f = await fixture({ ...pinnedReadToken, ledgerScope: pin });
      f.ledgers.listUserLedgers.mockImplementation(
        (_owner: string, query?: Query) =>
          Promise.resolve(envelope(pageOf(catalog, query))),
      );
      // Every ledger whose name holds `q` matches.
      f.ledgers.searchLedgers.mockImplementation((query: Query = {}) =>
        Promise.resolve(
          envelope({
            data: pageOf(
              catalog.filter((entry) =>
                entry.full_name.includes(query.q ?? ""),
              ),
              query,
            ),
          }),
        ),
      );
      return f;
    }

    /** One read on REST, the MCP resource and GraphQL, which must agree. */
    async function read(
      f: Awaited<ReturnType<typeof fixture>>,
      kind: Kind,
      query: string,
      gqlArgs: string,
    ) {
      const { path, uri, field } = surfaces[kind];
      const suffix = query ? `?${query}` : "";
      const response = await f.rest(`${path}${suffix}`);
      expect(response.status).toBe(200);
      const rest = await response.json();
      const [content] = (
        await f.client.readResource({ uri: `${uri}${suffix}` })
      ).contents;
      expect(JSON.parse((content as { text: string }).text)).toEqual(rest);
      const page = (content._meta as { page: { hasMore: boolean } }).page;
      expect(response.headers.get("x-has-more")).toBe(String(page.hasMore));
      const gql = await f.gqlPage(gqlArgs ? `${field}(${gqlArgs})` : field);
      expect(namesOf(gql.rows)).toEqual(namesOf(rest));
      expect(gql.page).toEqual(page);
      return { rows: namesOf(rest), page };
    }

    // An unpaged owned read already reads the whole catalog (w2/m34).
    const firstPages: [Kind, string, string][] = [
      ["owned", "page=1", "page: 1"],
      ["owned", "page=1&limit=10", "page: 1, limit: 10"],
      ["search", "", ""],
      ["search", "q=book", 'q: "book"'],
      ["search", "page=1", "page: 1"],
      ["search", "page=1&limit=10", "page: 1, limit: 10"],
    ];
    it.each(firstPages)(
      "returns the pin with nothing more on the %s read ?%s on every surface",
      async (kind, query, gqlArgs) => {
        const f = await pinnedFixture("alice/book-045");
        try {
          const { rows, page } = await read(f, kind, query, gqlArgs);
          expect(rows).toEqual(["alice/book-045"]);
          expect(page.hasMore).toBe(false);
        } finally {
          await f.close();
        }
      },
    );

    // Each of these pages of the whole catalog holds the 45th ledger.
    const laterPages: [Kind, string, string][] = [
      ["owned", "page=2", "page: 2"],
      ["owned", "page=3&limit=20", "page: 3, limit: 20"],
      ["owned", "page=5&limit=10", "page: 5, limit: 10"],
      ["search", "page=2", "page: 2"],
      ["search", "q=book&page=3&limit=20", 'q: "book", page: 3, limit: 20'],
    ];
    it.each(laterPages)(
      "returns an empty last page for the %s read ?%s on every surface",
      async (kind, query, gqlArgs) => {
        const f = await pinnedFixture("alice/book-045");
        try {
          const { rows, page } = await read(f, kind, query, gqlArgs);
          expect(rows).toEqual([]);
          expect(page.hasMore).toBe(false);
          expect(f.ledgers.listUserLedgers).not.toHaveBeenCalled();
          expect(f.ledgers.searchLedgers).not.toHaveBeenCalled();
        } finally {
          await f.close();
        }
      },
    );

    it.each(["owned", "search"] as const)(
      "answers %s pages of one the same whether the pin sorts 1st or 45th",
      async (kind) => {
        const answers = async (pin: string) => {
          const f = await pinnedFixture(pin);
          try {
            const seen = [];
            for (const k of [1, 2, 44, 45, 46]) {
              const { rows, page } = await read(
                f,
                kind,
                `page=${k}&limit=1`,
                `page: ${k}, limit: 1`,
              );
              seen.push({ rows: rows.map((row) => row === pin), page });
            }
            return seen;
          } finally {
            await f.close();
          }
        };
        const first = await answers("alice/book-001");
        expect(await answers("alice/book-045")).toEqual(first);
        expect(first.map(({ rows }) => rows)).toEqual([[true], [], [], [], []]);
      },
    );

    it("lets the caller's search filter decide whether the pin qualifies", async () => {
      const f = await pinnedFixture("alice/book-045");
      try {
        // `book-0` matches 99 ledgers, the pin 45th among them; `book-1`
        // matches 21 and `nothing` none, neither including the pin.
        for (const [q, pinned] of [
          ["book-0", ["alice/book-045"]],
          ["book-1", []],
          ["nothing", []],
        ] as const) {
          for (const page of [1, 2]) {
            const result = await read(
              f,
              "search",
              `q=${q}&page=${page}&limit=10`,
              `q: "${q}", page: ${page}, limit: 10`,
            );
            expect(result.rows).toEqual(page === 1 ? pinned : []);
            expect(result.page.hasMore).toBe(false);
          }
        }
        // The caller's filter reaches the ledger service on every read.
        for (const [query] of f.ledgers.searchLedgers.mock.calls)
          expect(["book-0", "book-1", "nothing"]).toContain(query.q);
      } finally {
        await f.close();
      }
    });
  });
});
