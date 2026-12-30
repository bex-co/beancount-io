import "reflect-metadata";
import { createCache } from "cache-manager";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { graphql } from "graphql";
import { buildSchema } from "type-graphql";
import { formatError } from "@/server/graphql/format-error";
import { UserProfileResolver } from "../user-profile-resolver";
import { UserProfileService } from "../../service/user-profile-service";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import type { AppLayers } from "@/foundation/composition";
import type { AppConfig } from "@/config/config";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import type { Identity } from "@/server/api/identity";
import { createCacheHelper } from "@/shared/cache";

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity: Identity = {
  userId: "usr_ada",
  method: "oauth",
  scopes: new Set(["ledger.read"]),
};
/** Ada through a credential pinned to one ledger (w31-routine/447). */
const pinnedIdentity: Identity = { ...identity, ledgerScope: "ada/public" };
const otherIdentity: Identity = {
  userId: "usr_bob",
  method: "oauth",
  scopes: new Set(),
  ledgerScope: "bob/personal",
};
const date = "2026-09-01T00:00:00.000Z";
const repo = {
  name: "public",
  full_name: "ada/public",
  description: "Public ledger",
  private: false,
  created_at: date,
  updated_at: date,
};
const privateRepo = {
  ...repo,
  name: "private",
  full_name: "ada/private",
  private: true,
  updated_at: "2026-09-02T00:00:00.000Z",
};
/** The owner's 50 most recently updated repositories, newest first. */
const repoSearch = {
  uid: 42,
  exclusive: true,
  sort: "updated",
  order: "desc",
  limit: 50,
};
const fields =
  "profile{username fullName avatarUrl bio location website followersCount followingCount starredReposCount created} isFollowing activities{id type content createdAt repoName repoFullName} repositories{name fullName description isPrivate createdAt updatedAt}";
let resolver: UserProfileResolver;
let schemaPromise: ReturnType<typeof buildSchema>;

async function fixture(
  caller: Identity | undefined,
  failure?: "profile" | "activities" | "missing-user",
  avatarUrl = "https://example.test/avatar",
) {
  const privateReads = jest.fn();
  const activity = {
    id: 1,
    op_type: "commit_repo",
    created: date,
    repo: privateRepo,
  };
  const publicClient = {
    users: {
      userGet: async (username: string) => {
        if (failure === "missing-user") {
          throw new Response(null, { status: 404, statusText: "Not Found" });
        }
        if (failure === "profile") throw new Error("Profile unavailable");
        return {
          data: {
            id: 42,
            login: username.toLowerCase() === "ada" ? "ada" : username,
            full_name: "Ada",
            avatar_url: avatarUrl,
            description: "Books",
            location: "Paris",
            website: "https://example.test",
            followers_count: 3,
            following_count: 4,
            starred_repos_count: 5,
            created: date,
          },
        };
      },
      userListActivityFeeds: async () => ({ data: [] }),
    },
    repos: {
      repoSearch: async (query: object) => {
        expect(query).toEqual(repoSearch);
        return { data: { data: [repo], ok: true } };
      },
    },
  };
  const factory = {
    getAnonymousApiClient: () => publicClient,
    getUserApiClient: async (userId: string) => {
      expect(userId).toBe(caller?.userId ?? identity.userId);
      return {
        user: { userCurrentCheckFollowing: async () => ({ status: 204 }) },
        users: {
          userListActivityFeeds: async (
            _username: string,
            opts: { limit: number },
          ) => {
            privateReads("activities");
            expect(opts.limit).toBe(20);
            if (failure === "activities")
              throw new Error("Activity source unavailable");
            return { data: [activity] };
          },
        },
        repos: {
          repoSearch: async (query: object) => {
            privateReads("repositories");
            expect(query).toEqual(repoSearch);
            return { data: { data: [privateRepo, repo], ok: true } };
          },
        },
      };
    },
  };
  const service = new UserProfileService(
    factory as never,
    {
      user: {
        getById: async (_db: unknown, userId: string) => ({
          ledger_username: userId === "usr_ada" ? "ada" : "bob",
        }),
      },
    } as never,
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
  rest.setIdentity(caller);
  const mcp = assembleMcpRegistry(
    {
      identity: caller ?? identity,
      socialService: service,
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "public-profile-parity", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), mcp.connect(b)]);
  return {
    privateReads,
    rest: (username: string) =>
      fetch(
        `${rest.url}/api-gateway/v1/social/profile?${new URLSearchParams({ username })}`,
      ),
    gql: (username: string) =>
      graphql({
        schema,
        source: `{getUserProfile(username:${JSON.stringify(username)}){${fields}}}`,
        contextValue: { identity: caller, userId: caller?.userId },
      }),
    read: async (username: string) => {
      const r = await client.readResource({
        uri: `beancount://social/profile?${new URLSearchParams({ username })}`,
      });
      const c = r.contents[0];
      if (!("text" in c)) throw new Error("Expected JSON");
      return JSON.parse(c.text);
    },
    close: async () => {
      await client.close();
      await mcp.close();
      await rest.close();
    },
  };
}

describe("public profile enrichment across adapters", () => {
  it("omits a non-public avatar from anonymous profiles while retaining nullable GraphQL fields", async () => {
    const f = await fixture(
      undefined,
      undefined,
      "http://localhost:3000/avatars/example",
    );
    try {
      const response = await f.rest("other");
      expect(response.status).toBe(200);
      const restProfile = await response.json();
      expect(restProfile.profile).not.toHaveProperty("avatarUrl");
      expect(restProfile).not.toHaveProperty("isFollowing");
      const gql = await f.gql("other");
      expect(gql.errors).toBeUndefined();
      expect(gql.data?.getUserProfile).toEqual({
        ...restProfile,
        profile: { ...restProfile.profile, avatarUrl: null },
        isFollowing: null,
      });
      // MCP keeps its transport credential requirement and caller follow status.
      expect(await f.read("other")).toEqual({
        ...restProfile,
        isFollowing: true,
      });
      expect(f.privateReads).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });

  it.each([
    ["http://localhost:3000/avatars/example", undefined],
    ["http://gitea.internal/avatars/example", undefined],
    [
      "https://images.example.com/avatars/example",
      "https://images.example.com/avatars/example",
    ],
    [
      "https://secure.gravatar.com/avatar/example?d=identicon",
      "https://secure.gravatar.com/avatar/example?d=identicon",
    ],
  ])(
    "normalizes upstream avatar %s through real REST, GraphQL, and MCP",
    async (avatar, expected) => {
      const f = await fixture(identity, undefined, avatar);
      try {
        const response = await f.rest("other");
        expect(response.status).toBe(200);
        const restProfile = await response.json();
        expect(restProfile.profile.avatarUrl).toBe(expected);
        if (expected === undefined)
          expect(restProfile.profile).not.toHaveProperty("avatarUrl");
        expect(restProfile.profile).toMatchObject({
          username: "other",
          fullName: "Ada",
          followersCount: 3,
        });
        const gql = await f.gql("other");
        expect(gql.errors).toBeUndefined();
        expect(gql.data?.getUserProfile).toEqual({
          ...restProfile,
          profile: { ...restProfile.profile, avatarUrl: expected ?? null },
        });
        expect(await f.read("other")).toEqual(restProfile);
        expect(f.privateReads).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );

  it.each(["ada", "Other.cafe-2"])(
    "preserves authenticated visibility for %s",
    async (username) => {
      const f = await fixture(identity);
      try {
        const r = await f.rest(username);
        expect(r.status).toBe(200);
        const profile = await r.json();
        expect(profile.profile).toMatchObject({
          username,
          followersCount: 3,
          starredReposCount: 5,
          created: date,
        });
        expect(profile.isFollowing).toBe(true);
        const g = await f.gql(username);
        expect(g.errors).toBeUndefined();
        expect(g.data?.getUserProfile).toEqual(profile);
        expect(await f.read(username)).toEqual(profile);
        expect(profile.repositories).toHaveLength(username === "ada" ? 2 : 1);
        expect(profile.activities).toHaveLength(username === "ada" ? 1 : 0);
        if (username !== "ada") expect(f.privateReads).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
  it.each(["ADA", "Ada"])(
    "preserves authenticated self-view private repositories and activities for mixed-case %s across REST, GraphQL, and MCP",
    async (mixedCase) => {
      const f = await fixture(identity);
      try {
        const lowerRes = await f.rest("ada");
        expect(lowerRes.status).toBe(200);
        const lowerProfile = await lowerRes.json();

        const upperRes = await f.rest(mixedCase);
        expect(upperRes.status).toBe(200);
        const upperProfile = await upperRes.json();
        expect(upperProfile).toEqual(lowerProfile);
        expect(upperProfile.profile.username).toBe("ada");
        // Newest first, in the same order on every adapter.
        expect(upperProfile.repositories).toEqual([
          expect.objectContaining({ name: "private", isPrivate: true }),
          expect.objectContaining({ name: "public", isPrivate: false }),
        ]);
        expect(upperProfile.activities).toHaveLength(1);

        const g = await f.gql(mixedCase);
        expect(g.errors).toBeUndefined();
        expect(g.data?.getUserProfile).toEqual(lowerProfile);
        expect(await f.read(mixedCase)).toEqual(lowerProfile);
      } finally {
        await f.close();
      }
    },
  );
  it("keeps a credential pinned to one ledger on the public view of its own profile across REST, GraphQL, and MCP", async () => {
    const f = await fixture(pinnedIdentity);
    try {
      const r = await f.rest("ada");
      expect(r.status).toBe(200);
      const profile = await r.json();
      expect(profile.repositories).toEqual([
        expect.objectContaining({ name: "public", isPrivate: false }),
      ]);
      expect(profile.activities).toEqual([]);
      // Follow status is public social-graph data and stays.
      expect(profile.isFollowing).toBe(true);

      const g = await f.gql("ada");
      expect(g.errors).toBeUndefined();
      expect(g.data?.getUserProfile).toEqual(profile);
      expect(await f.read("ada")).toEqual(profile);
      expect(f.privateReads).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
  it("keeps another authenticated caller on the public view when querying mixed-case ADA across REST, GraphQL, and MCP", async () => {
    const f = await fixture(otherIdentity);
    try {
      const r = await f.rest("ADA");
      expect(r.status).toBe(200);
      const profile = await r.json();
      expect(profile.profile.username).toBe("ada");
      expect(profile.repositories).toHaveLength(1);
      expect(profile.repositories[0].isPrivate).toBe(false);
      expect(profile.activities).toEqual([]);

      const g = await f.gql("ADA");
      expect(g.errors).toBeUndefined();
      expect(g.data?.getUserProfile).toEqual(profile);
      expect(await f.read("ADA")).toEqual(profile);
      expect(f.privateReads).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
  // A username is one URL segment on the git host: a value that could add
  // segments, a query or a fragment is refused as bad input on every surface.
  it.each(["../repos/ada/books", "ada?x=1", "ada#x", "a/b", ".."])(
    "refuses the username %j as bad input on every surface",
    async (bad) => {
      const f = await fixture(identity);
      try {
        expect((await f.rest(bad)).status).toBe(400);
        const g = await f.gql(bad);
        expect(g.errors?.[0].originalError).toMatchObject({
          category: "BAD_USER_INPUT",
        });
        await expect(f.read(bad)).rejects.toMatchObject({
          data: { code: "BAD_USER_INPUT" },
        });
        expect(f.privateReads).not.toHaveBeenCalled();
      } finally {
        await f.close();
      }
    },
  );
  it("keeps anonymous views public and maps absent follow status to GraphQL null", async () => {
    const f = await fixture(undefined);
    try {
      const r = await f.rest("ada");
      expect(r.status).toBe(200);
      const profile = await r.json();
      expect(profile.isFollowing).toBeUndefined();
      expect(profile.activities).toEqual([]);
      expect(profile.repositories).toHaveLength(1);
      const g = await f.gql("ada");
      expect(g.errors).toBeUndefined();
      expect(g.data?.getUserProfile).toEqual({ ...profile, isFollowing: null });
      expect(f.privateReads).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
  it("preserves partial enrichment on an activity-source failure", async () => {
    const f = await fixture(identity, "activities");
    try {
      const profile = await (await f.rest("ada")).json();
      expect(profile.activities).toEqual([]);
      expect(profile.repositories).toHaveLength(2);
      expect((await f.gql("ada")).data?.getUserProfile).toEqual(profile);
      expect(await f.read("ada")).toEqual(profile);
    } finally {
      await f.close();
    }
  });
  it("fails every adapter when the profile itself cannot be read", async () => {
    const f = await fixture(identity, "profile");
    try {
      expect((await f.rest("ada")).status).toBe(500);
      expect((await f.gql("ada")).errors).toBeDefined();
      await expect(f.read("ada")).rejects.toThrow();
      expect(f.privateReads).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
  it("maps a missing username to NOT_FOUND across REST, GraphQL, and MCP", async () => {
    const f = await fixture(undefined, "missing-user");
    const username = "qa-no-such-user";
    try {
      const response = await f.rest(username);
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({
        ok: false,
        error: { code: "NOT_FOUND" },
      });
      await expect(f.read(username)).rejects.toThrow();
      const result = await f.gql(username);
      expect(result.data).toBeNull();
      const [graphqlError] = result.errors ?? [];
      expect(graphqlError).toBeDefined();
      expect(
        formatError(graphqlError.toJSON(), graphqlError).extensions?.code,
      ).toBe("NOT_FOUND");
      expect(f.privateReads).not.toHaveBeenCalled();
    } finally {
      await f.close();
    }
  });
});
