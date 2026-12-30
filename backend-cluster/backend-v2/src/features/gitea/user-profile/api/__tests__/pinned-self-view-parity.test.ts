import "reflect-metadata";
import { createCache } from "cache-manager";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { graphql } from "graphql";
import { buildSchema } from "type-graphql";
import { UserProfileResolver } from "../user-profile-resolver";
import { UserProfileService } from "../../service/user-profile-service";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import {
  startV1TestServer,
  type V1TestServer,
} from "@/server/rest/__tests__/v1-test-server";
import type { AppLayers } from "@/foundation/composition";
import type { AppConfig } from "@/config/config";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";
import type { Identity } from "@/server/api/identity";
import { createCacheHelper } from "@/shared/cache";

/**
 * A credential pinned to one ledger reads its own owner's profile, ledgers and
 * stars as an anonymous reader does (w31-routine/447): no private ledger,
 * private activity or private star, on REST, GraphQL or MCP. Those are
 * account-wide, like the account feed such a credential may not read. So does
 * a grant with no ledger scope, which only identifies its user. An
 * account-wide credential that can read ledgers, or do more, keeps its private
 * self-view.
 */
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const ALICE = { id: 7, login: "alice" };
const date = "2026-12-01T00:00:00.000Z";
const books = {
  id: 1,
  name: "books",
  full_name: "alice/books",
  description: "Household books",
  private: false,
  owner: ALICE,
  stars_count: 1,
  created_at: date,
  updated_at: date,
};
const payroll = {
  ...books,
  id: 2,
  name: "payroll",
  full_name: "alice/payroll",
  description: "Acme Corp payroll 2026",
  private: true,
  updated_at: "2026-12-02T00:00:00.000Z",
};
/** Another owner's public ledger alice starred. */
const examples = {
  ...books,
  id: 3,
  name: "examples",
  full_name: "bob/examples",
  owner: { id: 8, login: "bob" },
};
/** Another owner's private ledger alice collaborates on and starred. */
const audit = {
  ...payroll,
  id: 4,
  name: "audit",
  full_name: "carol/audit",
  description: "Carol's 2026 audit",
  owner: { id: 9, login: "carol" },
};
const commit = (id: number, repo: typeof books) => ({
  id,
  op_type: "commit_repo",
  created: date,
  repo,
});
/** Every private name the fixture holds; none may reach a public view. */
const PRIVATE = ["alice/payroll", "Acme Corp payroll", "carol/audit"];

const session: Identity = {
  userId: "usr_alice",
  method: "session",
  scopes: new Set(),
};
const accountWideKey: Identity = {
  userId: "usr_alice",
  method: "apikey",
  scopes: new Set(["ledger.read"]),
};
const accountWideOAuth: Identity = { ...accountWideKey, method: "oauth" };
const pin = { ledgerScope: "alice/books", ledgerScopeRepoId: books.id };
const pinnedKey: Identity = { ...accountWideKey, ...pin };
const pinnedOAuth: Identity = { ...accountWideOAuth, ...pin };
const signInOnlyOAuth: Identity = {
  ...accountWideOAuth,
  scopes: new Set(["openid"]),
};

/** Gitea as each client sees it: private rows reach only alice's own client. */
function fakeGitea() {
  const privateReads = jest.fn();
  const search =
    (repos: (typeof books)[]) =>
    async (query: { uid?: number; page?: number; limit?: number }) => {
      const found = repos.filter((r) => r.owner.id === query.uid);
      return {
        data: { data: found, ok: true },
        headers: new Headers({ "X-Total-Count": String(found.length) }),
      };
    };
  const anonymous = {
    users: {
      userGet: async (login: string) => {
        if (login.toLowerCase() !== ALICE.login) {
          throw new Response(null, { status: 404 });
        }
        return { data: { ...ALICE, full_name: "Alice", created: date } };
      },
      userListActivityFeeds: async () => ({ data: [commit(1, books)] }),
    },
    repos: { repoSearch: search([books]) },
  };
  // Gitea lists another user's public stars only, even to the admin.
  const admin = {
    users: { userListStarred: async () => ({ data: [examples] }) },
  };
  const own = {
    user: {
      userCurrentCheckFollowing: async () => {
        throw new Response(null, { status: 404 });
      },
      userGetCurrent: async () => ({ data: { login: ALICE.login } }),
      userCurrentListStarred: async () => {
        privateReads("stars");
        return { data: [examples, audit] };
      },
    },
    users: {
      userListActivityFeeds: async () => {
        privateReads("activities");
        return { data: [commit(2, payroll), commit(1, books)] };
      },
    },
    repos: {
      repoSearch: async (query: { uid?: number }) => {
        privateReads("repositories");
        return search([payroll, books])(query);
      },
    },
  };
  return {
    privateReads,
    factory: {
      getAnonymousApiClient: () => anonymous,
      getAdminApiClient: () => admin,
      getUserApiClient: async () => own,
    },
  };
}

const PATHS = {
  profile: "profile",
  repositories: "repositories",
  starred: "starred-repositories",
} as const;
type Read = keyof typeof PATHS;
type Reads = Record<Read, Record<string, unknown>>;
const READS = Object.keys(PATHS) as Read[];

const REPOSITORY = "name fullName description isPrivate createdAt updatedAt";
const GQL = `{
  profile: getUserProfile(username: "alice") {
    profile { username fullName followersCount created }
    isFollowing
    activities { id type content createdAt repoName repoFullName }
    repositories { ${REPOSITORY} }
  }
  repositories: getUserRepositories(username: "alice") {
    repositories { ${REPOSITORY} }
    total
  }
  starred: getUserStarredRepos(username: "alice") {
    repositories { name fullName description isPrivate updatedAt starsCount }
    total
  }
}`;

let resolver: UserProfileResolver;
let schema: Awaited<ReturnType<typeof buildSchema>>;
let rest: V1TestServer;
let privateReads: jest.Mock;
let service: UserProfileService;

beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [UserProfileResolver],
    container: { get: () => resolver },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
});

beforeEach(async () => {
  const gitea = fakeGitea();
  privateReads = gitea.privateReads;
  service = new UserProfileService(
    gitea.factory as never,
    {
      user: {
        getById: async (_db: unknown, userId: string) =>
          userId === session.userId ? { ledger_username: ALICE.login } : null,
      },
    } as never,
    {} as never,
    {} as never,
    createCacheHelper(createCache()),
  );
  resolver = new UserProfileResolver(service);
  rest = await startV1TestServer(
    { services: { userProfile: service } } as unknown as AppLayers,
    config,
  );
});

afterEach(() => rest.close());

async function readRest(caller: Identity | undefined): Promise<Reads> {
  rest.setIdentity(caller);
  const reads = {} as Reads;
  for (const read of READS) {
    const response = await fetch(
      `${rest.url}/api-gateway/v1/social/${PATHS[read]}?username=alice`,
    );
    expect(response.status).toBe(200);
    reads[read] = await response.json();
  }
  return reads;
}

async function readGraphql(caller: Identity | undefined): Promise<Reads> {
  const result = await graphql({
    schema,
    source: GQL,
    contextValue: { identity: caller, userId: caller?.userId },
  });
  expect(result.errors).toBeUndefined();
  return result.data as Reads;
}

/** MCP always carries a credential, and never a browser session. */
async function readMcp(caller: Identity): Promise<Reads> {
  const mcp = assembleMcpRegistry(
    {
      identity: caller,
      socialService: service,
    } as unknown as McpRequestContext,
    config,
  );
  const client = new Client({ name: "pinned-self-view", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([client.connect(a), mcp.connect(b)]);
  try {
    const reads = {} as Reads;
    for (const read of READS) {
      const resource = await client.readResource({
        uri: `beancount://social/${PATHS[read]}?username=alice`,
      });
      const content = resource.contents[0];
      if (!("text" in content)) throw new Error("Expected JSON");
      reads[read] = JSON.parse(content.text);
    }
    return reads;
  } finally {
    await client.close();
    await mcp.close();
  }
}

const fullNames = (rows: unknown) =>
  (rows as { fullName?: string; repoFullName?: string }[]).map(
    (row) => row.fullName ?? row.repoFullName,
  );

/** What each read shows of the ledgers, activity and stars. */
const visible = (reads: Reads) => ({
  profileRepositories: fullNames(reads.profile.repositories),
  activities: fullNames(reads.profile.activities),
  repositories: fullNames(reads.repositories.repositories),
  total: reads.repositories.total,
  stars: fullNames(reads.starred.repositories),
});

const PUBLIC_VIEW = {
  profileRepositories: ["alice/books"],
  activities: ["alice/books"],
  repositories: ["alice/books"],
  total: 1,
  stars: ["bob/examples"],
};
const OWN_VIEW = {
  profileRepositories: ["alice/payroll", "alice/books"],
  activities: ["alice/payroll", "alice/books"],
  repositories: ["alice/payroll", "alice/books"],
  total: 2,
  stars: ["bob/examples", "carol/audit"],
};

/** A signed-in read adds follow status, which is public; nothing else differs. */
const asSignedIn = (anonymous: Reads, isFollowing: boolean): Reads => ({
  ...anonymous,
  profile: { ...anonymous.profile, isFollowing },
});

describe("a credential reading its owner's social profile", () => {
  it("compares against an anonymous read that is the public view", async () => {
    expect(visible(await readRest(undefined))).toEqual(PUBLIC_VIEW);
    expect(visible(await readGraphql(undefined))).toEqual(PUBLIC_VIEW);
    expect(privateReads).not.toHaveBeenCalled();
  });

  it.each([
    ["a pinned API key", pinnedKey],
    ["a pinned OAuth grant", pinnedOAuth],
    ["an OAuth grant with only openid", signInOnlyOAuth],
  ])(
    "gets exactly the anonymous view with %s on REST, GraphQL and MCP",
    async (_label, caller) => {
      const anonymousRest = await readRest(undefined);
      const anonymousGraphql = await readGraphql(undefined);

      const reads = {
        rest: await readRest(caller),
        graphql: await readGraphql(caller),
        mcp: await readMcp(caller),
      };

      expect(reads.rest).toEqual(asSignedIn(anonymousRest, false));
      expect(reads.graphql).toEqual(asSignedIn(anonymousGraphql, false));
      // MCP serializes as REST does.
      expect(reads.mcp).toEqual(asSignedIn(anonymousRest, false));
      for (const surface of Object.values(reads)) {
        expect(visible(surface)).toEqual(PUBLIC_VIEW);
        const text = JSON.stringify(surface);
        for (const name of PRIVATE) expect(text).not.toContain(name);
      }
      // Not even read: the owner's own client never serves such a caller.
      expect(privateReads).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["unpinned API key", accountWideKey],
    ["account-wide OAuth grant", accountWideOAuth],
    [
      "API key with only ledger.write",
      { ...accountWideKey, scopes: new Set(["ledger.write"]) },
    ],
    [
      "API key with only ledger.admin",
      { ...accountWideKey, scopes: new Set(["ledger.admin"]) },
    ],
  ])(
    "keeps the private self-view for an %s on REST, GraphQL and MCP",
    async (_label, caller) => {
      expect(visible(await readRest(caller))).toEqual(OWN_VIEW);
      expect(visible(await readGraphql(caller))).toEqual(OWN_VIEW);
      expect(visible(await readMcp(caller))).toEqual(OWN_VIEW);
    },
  );

  it("keeps the private self-view for a browser session on REST and GraphQL", async () => {
    expect(visible(await readRest(session))).toEqual(OWN_VIEW);
    expect(visible(await readGraphql(session))).toEqual(OWN_VIEW);
  });
});
