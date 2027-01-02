import "reflect-metadata";
import { ApolloServer } from "@apollo/server";
import { createCache } from "cache-manager";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildSchema } from "type-graphql";
import { UserProfileResolver } from "../user-profile-resolver";
import { UserProfileService } from "../../service/user-profile-service";
import {
  OWNER,
  elsewhere,
  fakeGitea,
  ledgers,
  secret,
} from "../../service/__tests__/profile-ledger-fixtures";
import { formatError } from "@/server/graphql/format-error";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { pageExtensionsPlugin } from "@/server/graphql/page-extensions-plugin";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { AppLayers } from "@/foundation/composition";
import type { AppConfig } from "@/config/config";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import type { Identity } from "@/server/api/identity";
import { createCacheHelper } from "@/shared/cache";

/**
 * A profile's ledgers (w3-routine/m70) through the real REST, GraphQL and MCP
 * adapters: the same page, total and page signal for the defaults and every
 * argument, the same refusals, and the owner's private ledgers in their own
 * view only.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const owner: Identity = {
  userId: "usr_owner",
  method: "oauth",
  scopes: new Set(["ledger.read"]),
};
/** The owner through a credential pinned to one of their public ledgers. */
const pinnedOwner: Identity = { ...owner, ledgerScope: "open/a-ledger-0" };
const reader: Identity = { ...owner, userId: "usr_reader" };
const FIELDS =
  "repositories{name fullName description isPrivate createdAt updatedAt} total";

let resolver: UserProfileResolver;
let apollo: ApolloServer;
beforeAll(async () => {
  const schema = await buildSchema({
    resolvers: [UserProfileResolver],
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

type Query = Record<string, string | number>;

async function fixture(caller?: Identity, outage = false) {
  const repos = [...ledgers(), secret, elsewhere];
  const anonymous = fakeGitea(repos);
  const own = fakeGitea(repos, OWNER.id);
  if (outage) anonymous.repoSearch.mockRejectedValue(new Error("Gitea down"));
  const service = new UserProfileService(
    {
      getAnonymousApiClient: () => anonymous.client,
      getUserApiClient: async () => own.client,
    } as never,
    {
      user: {
        getById: async (_db: unknown, userId: string) => ({
          ledger_username: userId === owner.userId ? OWNER.login : "reader",
        }),
      },
    } as never,
    {} as never,
    {} as never,
    createCacheHelper(createCache()),
  );
  resolver = new UserProfileResolver(service);
  const rest = await startV1TestServer(
    { services: { userProfile: service } } as unknown as AppLayers,
    config,
  );
  if (caller) rest.setIdentity(caller);
  const mcp = assembleMcpRegistry(
    {
      // MCP always carries a credential; the anonymous case reads as someone else.
      identity: caller ?? reader,
      socialService: service,
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "profile-ledgers", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), mcp.connect(b)]);

  /** One read on every surface: the body (or error code) and the page signal. */
  const read = async (query: Query) => {
    const search = new URLSearchParams(
      Object.entries(query).map(([k, v]) => [k, String(v)]),
    ).toString();

    const response = await fetch(
      `${rest.url}/api-gateway/v1/social/repositories?${search}`,
    );
    const body = await response.json();
    const restResult =
      response.status === 200
        ? {
            body,
            hasMore: response.headers.get("x-has-more"),
            total: response.headers.get("x-total-count"),
            link: response.headers.get("link"),
          }
        : { code: body.error.code, status: response.status };

    const args = Object.entries(query)
      .map(([k, v]) => `${k}: ${JSON.stringify(v)}`)
      .join(", ");
    const gqlResponse = await apollo.executeOperation(
      { query: `query { getUserRepositories(${args}) { ${FIELDS} } }` },
      {
        contextValue: caller ? { identity: caller, userId: caller.userId } : {},
      },
    );
    if (gqlResponse.body.kind !== "single") throw new Error("not single");
    const gql = gqlResponse.body.singleResult;
    const gqlResult = gql.errors
      ? { code: gql.errors[0].extensions?.code }
      : {
          body: gql.data?.getUserRepositories,
          page: (gql.extensions?.page as Record<string, unknown>)
            ?.getUserRepositories,
        };

    let mcpResult: { body?: unknown; page?: unknown; code?: unknown };
    try {
      const resource = await client.readResource({
        uri: `beancount://social/repositories?${search}`,
      });
      const content = resource.contents[0] as {
        text: string;
        _meta?: { page?: unknown };
      };
      mcpResult = { body: JSON.parse(content.text), page: content._meta?.page };
    } catch (error) {
      mcpResult = { code: (error as { data?: { code?: string } }).data?.code };
    }

    return { rest: restResult, gql: gqlResult, mcp: mcpResult };
  };

  /** Reads `query` everywhere, checks the surfaces agree, and returns the page. */
  const page = async (query: Query) => {
    const { rest, gql, mcp } = await read(query);
    if (!("body" in rest)) throw new Error(`REST refused: ${rest.code}`);
    // GraphQL answers an absent description with null; REST and MCP omit it.
    expect(gql.body).toEqual({
      ...rest.body,
      repositories: rest.body.repositories.map(
        (r: { description?: string }) => ({
          ...r,
          description: r.description ?? null,
        }),
      ),
    });
    expect(mcp.body).toEqual(rest.body);
    expect(mcp.page).toEqual(gql.page);
    const signal = gql.page as { hasMore: boolean; total?: number };
    expect(rest.hasMore).toBe(String(signal.hasMore));
    expect(rest.total).toBe(String(signal.total));
    return {
      names: (rest.body.repositories as { name: string }[]).map((r) => r.name),
      total: rest.body.total as number,
      signal: gql.page,
      link: rest.link,
    };
  };

  return {
    read,
    page,
    anonymous,
    own,
    close: async () => {
      await client.close();
      await mcp.close();
      await rest.close();
    },
  };
}

const byUpdate = () =>
  ledgers()
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
    .map((r) => r.name);
const byName = () =>
  ledgers()
    .map((r) => r.name)
    .sort();

describe("a profile's ledgers across real REST, GraphQL and MCP adapters", () => {
  // Gitea reads `_` as any character and `o/ledger` as owner `%o%` with name
  // `%ledger%`, so each would list all 60 (w5/1648, w31-routine/471).
  it.each(["_", "o/ledger"])(
    "returns the same literal empty search and total when no ledger contains %s",
    async (q) => {
      const f = await fixture();
      try {
        const result = await f.page({ username: "open", q, limit: 1 });
        expect(result.names).toEqual([]);
        expect(result.total).toBe(0);
        expect(result.signal).toMatchObject({ hasMore: false });
      } finally {
        await f.close();
      }
    },
  );

  it("serves the newest 20 by default, with the whole count and a next page", async () => {
    const f = await fixture();
    try {
      const first = await f.page({ username: "open" });
      expect(first.names).toEqual(byUpdate().slice(0, 20));
      expect(first.total).toBe(60);
      expect(first.signal).toEqual({
        returned: 20,
        limit: 20,
        page: 1,
        total: 60,
        hasMore: true,
        nextPage: 2,
      });
      expect(first.link).toContain("page=2");
    } finally {
      await f.close();
    }
  });

  it("pages A–Z through every ledger, and says a full last page is the last", async () => {
    const f = await fixture();
    try {
      const pages = [];
      for (const page of [1, 2, 3]) {
        pages.push(await f.page({ username: "open", sort: "name", page }));
      }
      expect(pages.flatMap((p) => p.names)).toEqual(byName());
      expect(pages[2].signal).toEqual({
        returned: 20,
        limit: 20,
        page: 3,
        total: 60,
        hasMore: false,
      });
      expect(pages[2].link).toBeNull();
    } finally {
      await f.close();
    }
  });

  it("forwards order, limit and the query the same way from every surface", async () => {
    const f = await fixture();
    try {
      const reversed = await f.page({
        username: "open",
        sort: "name",
        order: "desc",
        limit: 5,
      });
      expect(reversed.names).toEqual(byName().reverse().slice(0, 5));

      const oldest = byUpdate().at(-1)!;
      const found = await f.page({ username: "Open", q: oldest });
      expect(found).toMatchObject({ names: [oldest], total: 1 });
      expect(await f.page({ username: "open", q: "PAYROLL" })).toMatchObject({
        names: ["d-ledger-3"],
        total: 1,
      });

      const searches = f.anonymous.repoSearch.mock.calls.map(([q]) => q);
      expect(new Set(searches.map((q) => JSON.stringify(q))).size).toBe(3);
      expect(searches.slice(0, 3)).toEqual(
        Array(3).fill({
          uid: OWNER.id,
          exclusive: true,
          includeDesc: true,
          sort: "alpha",
          order: "desc",
          page: 1,
          limit: 5,
        }),
      );
    } finally {
      await f.close();
    }
  });

  it("shows the owner's private ledgers in their own view only", async () => {
    const mine = await fixture(owner);
    const theirs = await fixture(reader);
    try {
      const own = await mine.page({ username: "open", limit: 1 });
      expect(own).toMatchObject({ names: ["secret"], total: 61 });
      const other = await theirs.page({ username: "open", limit: 1 });
      expect(other).toMatchObject({ names: [byUpdate()[0]], total: 60 });
    } finally {
      await mine.close();
      await theirs.close();
    }
  });

  it("gives the owner's credential pinned to one ledger the public view (w31-routine/447)", async () => {
    const pinned = await fixture(pinnedOwner);
    try {
      const page = await pinned.page({ username: "open", limit: 1 });
      expect(page).toMatchObject({ names: [byUpdate()[0]], total: 60 });
      // The search ran on the public client only, on every surface: two host
      // pages each for 60 ledgers.
      expect(pinned.own.repoSearch).not.toHaveBeenCalled();
      expect(pinned.anonymous.repoSearch).toHaveBeenCalledTimes(6);
    } finally {
      await pinned.close();
    }
  });

  it.each<Query>([
    { sort: "alpha" },
    { order: "up" },
    { page: 0 },
    { limit: 51 },
  ])("refuses %j as bad input on every surface", async (bad) => {
    const f = await fixture();
    try {
      const { rest, gql, mcp } = await f.read({ username: "open", ...bad });
      // REST's query schema refuses it first, as for the catalog search.
      expect(rest).toEqual({ code: "VALIDATION_FAILED", status: 400 });
      expect(gql).toEqual({ code: "BAD_USER_INPUT" });
      expect(mcp).toEqual({ code: "BAD_USER_INPUT" });
      expect(f.anonymous.repoSearch).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it("is NOT_FOUND for an unknown username on every surface", async () => {
    const f = await fixture();
    try {
      const { rest, gql, mcp } = await f.read({ username: "ghost" });
      expect(rest).toEqual({ code: "NOT_FOUND", status: 404 });
      expect(gql).toEqual({ code: "NOT_FOUND" });
      expect(mcp).toEqual({ code: "NOT_FOUND" });
    } finally {
      await f.close();
    }
  });

  it("fails rather than answer an empty page when the host search fails", async () => {
    const f = await fixture(undefined, true);
    try {
      const { rest, gql, mcp } = await f.read({ username: "open" });
      expect(rest).toEqual({ code: "SERVICE_UNAVAILABLE", status: 503 });
      expect(gql).toEqual({ code: "SERVICE_UNAVAILABLE" });
      expect(mcp).toEqual({ code: "SERVICE_UNAVAILABLE" });
    } finally {
      await f.close();
    }
  });
});
