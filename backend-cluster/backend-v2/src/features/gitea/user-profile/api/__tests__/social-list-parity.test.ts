import "reflect-metadata";
import { createCache } from "cache-manager";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { graphql } from "graphql";
import { buildSchema } from "type-graphql";
import { UserProfileResolver } from "../user-profile-resolver";
import { UserProfileService } from "../../service/user-profile-service";
import { SOCIAL_READS } from "../social-read-routes";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { AppLayers } from "@/foundation/composition";
import type { AppConfig } from "@/config/config";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import type { Identity } from "@/server/api/identity";
import { createCacheHelper } from "@/shared/cache";
import { HOST_PAGE_MAX } from "@/shared/host-page";

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_reader",
  method: "oauth" as const,
  scopes: new Set(["ledger.read"]),
};
/** The reader through a credential pinned to one ledger (w31-routine/447). */
const pinnedIdentity: Identity = {
  ...identity,
  ledgerScope: "elise.cafe-ledger_2/books",
};
const username = "Elise.cafe-ledger_2";
const users = ["alice", "bob", "carol"].map((login) => ({
  login,
  full_name: `Name ${login}`,
  avatar_url: `https://example.test/${login}`,
  description: "Bookkeeping",
}));
const repos = ["books", "sample", "demo"].map((name) => ({
  name,
  full_name: `alice/${name}`,
  description: "Examples",
  private: false,
  stars_count: 12,
  updated_at: "2026-09-01T10:15:00.000Z",
}));
let resolver: UserProfileResolver;
let schemaPromise: ReturnType<typeof buildSchema>;

// The reader's own starred list, private ledger included (w21/130).
const ownStars = [
  ...repos,
  {
    ...repos[0],
    name: "private-books",
    full_name: "alice/private-books",
    private: true,
  },
];

async function fixture(
  outage = false,
  upstreamUsers = users,
  asOwner = false,
  caller = identity,
) {
  const fetchPage = jest.fn(
    async (
      kind: string,
      target: string,
      opts: { page: number; limit: number },
    ) => {
      expect(target).toBe(username);
      if (outage) throw new Error("Upstream unavailable");
      const all = kind === "repos" ? repos : upstreamUsers;
      const start = (opts.page - 1) * opts.limit;
      return { data: all.slice(start, start + opts.limit) };
    },
  );
  const service = new UserProfileService(
    {
      getAdminApiClient: () => ({
        users: {
          userListFollowers: (
            target: string,
            opts: { page: number; limit: number },
          ) => fetchPage("followers", target, opts),
          userListFollowing: (
            target: string,
            opts: { page: number; limit: number },
          ) => fetchPage("following", target, opts),
          userListStarred: (
            target: string,
            opts: { page: number; limit: number },
          ) => fetchPage("repos", target, opts),
        },
      }),
      // Only the parity case for one's own list signs the reader in as the
      // profile's user; everywhere else they are someone else.
      getUserApiClient: async (userId: string) => ({
        user: {
          userGetCurrent: async () => ({
            data: {
              login: asOwner && userId === caller.userId ? username : "someone",
            },
          }),
          userCurrentListStarred: async (opts: {
            page: number;
            limit: number;
          }) => {
            const start = (opts.page - 1) * opts.limit;
            return { data: ownStars.slice(start, start + opts.limit) };
          },
        },
      }),
    } as never,
    {} as never,
    {} as never,
    {} as never,
    createCacheHelper(createCache()),
  );
  resolver = new UserProfileResolver(service);
  schemaPromise ??= buildSchema({
    resolvers: [UserProfileResolver],
    container: { get: () => resolver },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
  const schema = await schemaPromise;
  const rest = await startV1TestServer(
    { services: { userProfile: service } } as unknown as AppLayers,
    config,
  );
  if (asOwner) rest.setIdentity(caller);
  const mcp = assembleMcpRegistry(
    {
      identity: caller,
      socialService: service,
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "social-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), mcp.connect(b)]);
  return {
    fetchPage,
    compare: async (
      read: (typeof SOCIAL_READS)[number],
      page?: number,
      limit?: number,
    ) => {
      const query = new URLSearchParams({ username });
      if (page !== undefined) query.set("page", String(page));
      if (limit !== undefined) query.set("limit", String(limit));
      const r = await fetch(
        `${rest.url}/api-gateway/v1/social/${read.path}?${query}`,
      );
      expect(r.status).toBe(200);
      const data = await r.json();
      const selection =
        read.path === "starred-repositories"
          ? "repositories{name fullName description isPrivate updatedAt starsCount}"
          : "users{username fullName avatarUrl bio}";
      const args = `username:${JSON.stringify(username)}${page === undefined ? "" : `,page:${page}`}${limit === undefined ? "" : `,limit:${limit}`}`;
      const g = await graphql({
        schema,
        source: `{${read.method}(${args}){${selection} total}}`,
        contextValue: asOwner
          ? { identity: caller, userId: caller.userId }
          : {},
      });
      expect(g.errors).toBeUndefined();
      expect(g.data?.[read.method]).toEqual(
        read.path === "starred-repositories"
          ? data
          : {
              ...data,
              users: data.users.map((user: Record<string, unknown>) => ({
                ...user,
                avatarUrl: user.avatarUrl ?? null,
              })),
            },
      );
      const result = await client.readResource({
        uri: `beancount://social/${read.path}?${query}`,
      });
      const content = result.contents[0];
      expect("text" in content && JSON.parse(content.text)).toEqual(data);
      return data;
    },
    close: async () => {
      await client.close();
      await mcp.close();
      await rest.close();
    },
  };
}

describe("public social lists across real REST, GraphQL, and MCP adapters", () => {
  it("lists the reader's own private stars on every surface", async () => {
    const f = await fixture(false, users, true);
    try {
      const own = await f.compare(
        SOCIAL_READS.find((r) => r.path === "starred-repositories")!,
      );
      expect(own.repositories.map((r: { name: string }) => r.name)).toEqual(
        ownStars.map((r) => r.name),
      );
      expect(f.fetchPage).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it("lists only the public stars to the reader's credential pinned to one ledger on every surface", async () => {
    const f = await fixture(false, users, true, pinnedIdentity);
    try {
      const own = await f.compare(
        SOCIAL_READS.find((r) => r.path === "starred-repositories")!,
      );
      expect(own.repositories.map((r: { name: string }) => r.name)).toEqual(
        repos.map((r) => r.name),
      );
      // The public discovery read, once per surface.
      expect(f.fetchPage).toHaveBeenCalledTimes(3);
    } finally {
      await f.close();
    }
  });

  it.each(SOCIAL_READS.filter((read) => read.path !== "starred-repositories"))(
    "$name omits non-public upstream avatars while retaining public URLs and pagination",
    async (read) => {
      const avatars = [
        "http://localhost:3000/avatars/example",
        "http://169.254.169.254/avatars/example",
        "https://images.example.com/avatars/example",
        "https://secure.gravatar.com/avatar/example?d=identicon",
      ];
      const f = await fixture(
        false,
        avatars.map((avatar_url, index) => ({
          ...users[0],
          login: `reader${index}`,
          avatar_url,
        })),
      );
      try {
        const first = await f.compare(read, 1, 2);
        expect(first.total).toBe(2);
        expect(
          first.users.map((user: { username: string }) => user.username),
        ).toEqual(["reader0", "reader1"]);
        first.users.forEach((user: Record<string, unknown>) =>
          expect(user).not.toHaveProperty("avatarUrl"),
        );
        const second = await f.compare(read, 2, 2);
        expect(second.total).toBe(2);
        expect(
          second.users.map((user: { avatarUrl: string }) => user.avatarUrl),
        ).toEqual(avatars.slice(2));
        expect(await f.compare(read, 3, 2)).toEqual({ users: [], total: 0 });
      } finally {
        await f.close();
      }
    },
  );

  it.each(SOCIAL_READS)(
    "$name preserves default and explicit pages",
    async (read) => {
      const f = await fixture(false, [...users].reverse());
      try {
        const first = await f.compare(read);
        expect(first).toMatchObject({ total: 3 });
        const stars = read.path === "starred-repositories";
        if (!stars) {
          expect(
            first.users.map((user: { username: string }) => user.username),
          ).toEqual(["alice", "bob", "carol"]);
        }
        expect(f.fetchPage.mock.calls.map(([, , opts]) => opts)).toEqual(
          stars
            ? Array.from({ length: 3 }, () => ({ page: 1, limit: 20 }))
            : [{ page: 1, limit: HOST_PAGE_MAX }],
        );
        const page = await f.compare(read, 2, 1);
        expect(page).toMatchObject({ total: 1 });
        expect(
          read.path === "starred-repositories"
            ? page.repositories[0].name
            : page.users[0].username,
        ).toBe(read.path === "starred-repositories" ? "sample" : "bob");
        expect(await f.compare(read, 9, 1)).toMatchObject({ total: 0 });
        if (!stars) expect(f.fetchPage).toHaveBeenCalledTimes(1);
      } finally {
        await f.close();
      }
    },
  );
  it.each(SOCIAL_READS)(
    "$name preserves the existing empty-page fallback on outage",
    async (read) => {
      const f = await fixture(true);
      try {
        expect(await f.compare(read)).toEqual(
          read.path === "starred-repositories"
            ? { repositories: [], total: 0 }
            : { users: [], total: 0 },
        );
        expect(f.fetchPage).toHaveBeenCalledTimes(3);
      } finally {
        await f.close();
      }
    },
  );
});
