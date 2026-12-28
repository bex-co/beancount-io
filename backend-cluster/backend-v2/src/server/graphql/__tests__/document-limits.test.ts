import "reflect-metadata";
import {
  fakeRedisCounter as mockFakeRedisCounter,
  fakeRedisCounterState,
} from "@/foundation/redis/__tests__/fake-redis-counter";
jest.mock("@/foundation/redis/redis-counter", () => mockFakeRedisCounter);

// A request with this bearer token is signed in as `mockSignedIn`; nothing
// else resolves, so no database is needed.
const mockSignedIn = {
  userId: "usr_limits",
  method: "session",
  scopes: new Set<string>(),
  tokenId: "sess_limits",
};
jest.mock("@/server/api/identity", () => ({
  ...jest.requireActual("@/server/api/identity"),
  resolveIdentity: async (ctx: { headers: Record<string, unknown> }) =>
    ctx.headers.authorization === "Bearer limits-session"
      ? mockSignedIn
      : undefined,
  credentialRejection: async () => undefined,
}));

import {
  GRAPHQL_MAX_TOKENS,
  buildGraphqlSchema,
} from "@/server/graphql/api-gateway";
import { MAX_ALIASES, TOO_MANY_ALIASES } from "@/server/graphql/alias-limit";
import { clearRateLimitShadows } from "@/server/api/rate-limit";
import { UserProfileResolver } from "@/features/gitea/user-profile/api/user-profile-resolver";
import { LedgerLegacyQueryResolver } from "@/features/ledger/api/resolvers/ledger-legacy-resolver.query";
import type { IUserProfileService } from "@/features/gitea/user-profile/service/user-profile-service";
import type { IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import type { IAuthorizationService } from "@/server/api/authorization";
import type { AppLayers } from "@/foundation/composition";
import { serveGraphqlTransport } from "./helpers/graphql-transport";

/**
 * The gateway's document limits (`docs/authentication-rate-limits.md`): a
 * document over 10,000 tokens is refused at parse and an operation with more
 * than 10 aliases at validation, before any resolver runs or any budget is
 * spent. Driven through the transport the gateway mounts, with Redis faked and
 * the two resolvers' services replaced by mocks, so "never ran" is observed.
 */

interface TreeNode {
  account: string;
  balance: Record<string, string>;
  balance_children: Record<string, string>;
  children: TreeNode[];
}

/** A tree of `breadth` children per account, `depth` levels below `account`. */
function tree(account: string, breadth: number, depth: number): TreeNode {
  return {
    account,
    balance: { USD: "1.50" },
    balance_children: { USD: "3" },
    children:
      depth === 0
        ? []
        : Array.from({ length: breadth }, (_, i) =>
            tree(`${account}:A${i}`, breadth, depth - 1),
          ),
  };
}

const getUserFollowers = jest.fn(async () => ({
  users: [{ username: "bob" }],
  total: 1,
}));
const getPublicApiClient = jest.fn(async () => ({
  reports: {
    getLedgerOptions: async () => ({
      data: {
        success: true,
        data: {
          name_assets: "Assets",
          name_liabilities: "Liabilities",
          name_equity: "Equity",
          name_income: "Income",
          name_expenses: "Expenses",
        },
      },
    }),
    getLedgerHierarchy: async (
      _owner: string,
      _name: string,
      query: { account_name: string },
    ) => ({ data: { success: true, data: tree(query.account_name, 2, 4) } }),
  },
}));

const instances = new Map<unknown, object>([
  [
    UserProfileResolver,
    new UserProfileResolver({
      getUserFollowers,
    } as unknown as IUserProfileService),
  ],
  [
    LedgerLegacyQueryResolver,
    new LedgerLegacyQueryResolver(
      { getPublicApiClient } as unknown as IFavaClientFactory,
      {
        authorizeOrThrow: async () => undefined,
      } as unknown as IAuthorizationService,
      { getLegacyMetadata: jest.fn(), getLegacyJournal: jest.fn() },
    ),
  ],
]);

let transport: Awaited<ReturnType<typeof serveGraphqlTransport>>;
beforeAll(async () => {
  const schema = await buildGraphqlSchema({
    container: {
      get: <T extends object>(resolverClass: new () => T) =>
        (instances.get(resolverClass) as T | undefined) ?? new resolverClass(),
    },
  });
  transport = await serveGraphqlTransport(schema, {
    database: { models: { user: { updateLastSeenAt: async () => undefined } } },
  } as unknown as AppLayers);
});
afterAll(() => transport.close());
beforeEach(() => {
  fakeRedisCounterState.reset();
  clearRateLimitShadows();
  getUserFollowers.mockClear();
  getPublicApiClient.mockClear();
});

interface GraphqlBody {
  data?: Record<string, unknown>;
  errors?: { message: string; extensions: Record<string, unknown> }[];
}
interface Answer {
  status: number;
  body: GraphqlBody;
}

async function post(
  query: string,
  {
    signedIn = false,
    variables,
  }: { signedIn?: boolean; variables?: Record<string, unknown> } = {},
): Promise<Answer> {
  const response = await transport.post(
    { query, variables },
    {
      "x-forwarded-for": "198.51.100.9",
      ...(signedIn && { authorization: "Bearer limits-session" }),
    },
  );
  return {
    status: response.status,
    body: (await response.json()) as GraphqlBody,
  };
}

/** Units any budget was charged. */
const charged = () =>
  [...fakeRedisCounterState.counters.values()].reduce((a, b) => a + b, 0);

/** `count` aliases of `field`, one per line. */
const aliases = (count: number, field: string) =>
  Array.from({ length: count }, (_, i) => `a${i}: ${field}`).join("\n");

const FOLLOWERS = 'getUserFollowers(username: "alice") { total }';

function expectRefusedAtParse(response: Answer) {
  expect(response.status).toBe(400);
  expect(response.body.data).toBeUndefined();
  expect(response.body.errors?.[0].extensions.code).toBe(
    "GRAPHQL_PARSE_FAILED",
  );
}

function expectRefusedAsTooManyAliases(response: Answer) {
  expect(response.status).toBe(400);
  expect(response.body.data).toBeUndefined();
  expect(response.body.errors).toHaveLength(1);
  expect(response.body.errors?.[0].extensions).toMatchObject({
    code: "GRAPHQL_VALIDATION_FAILED",
    validationErrorCode: TOO_MANY_ALIASES,
  });
}

describe("a document over 10,000 tokens", () => {
  /**
   * A document that validates and holds exactly `count` tokens: chains of 99
   * nested inline fragments around one `__typename` (496 tokens each), then
   * enough `__typename`s to make up the rest. Deeper nesting would overflow
   * the parser's stack first.
   */
  function documentOf(count: number): string {
    const chain = `${"... on Query { ".repeat(99)}__typename ${"} ".repeat(99)}`;
    const chains = Math.floor((count - 3) / 496);
    return `{ ${chain.repeat(chains)}${"__typename ".repeat(count - 2 - 496 * chains)}}`;
  }

  it("is refused at parse: a 2 MiB body of __typename aliases", async () => {
    // Distinct aliases, so graphql-js's merge check cannot cut validation
    // short.
    let query = "{";
    for (let i = 0; query.length < 1_990_000; i += 1)
      query += ` a${i}:__typename`;
    query += " }";

    expectRefusedAtParse(await post(query));
    expect(charged()).toBe(0);
  });

  it("is refused one token past the cap, and admitted at it", async () => {
    expectRefusedAtParse(await post(documentOf(GRAPHQL_MAX_TOKENS + 1)));

    const at = await post(documentOf(GRAPHQL_MAX_TOKENS));
    expect(at.body).toEqual({ data: { __typename: "Query" } });
  });
});

describe("an operation with more than 10 aliases", () => {
  it("is refused before the resolver runs: 11 anonymous root aliases of getUserFollowers", async () => {
    expectRefusedAsTooManyAliases(
      await post(`{ ${aliases(MAX_ALIASES + 1, FOLLOWERS)} }`),
    );
    expect(getUserFollowers).not.toHaveBeenCalled();
    expect(charged()).toBe(0);
  });

  it("is admitted at exactly 10, each alias resolved and charged", async () => {
    const response = await post(`{ ${aliases(MAX_ALIASES, FOLLOWERS)} }`);

    expect(response.status).toBe(200);
    expect(response.body.errors).toBeUndefined();
    expect(Object.keys(response.body.data ?? {})).toHaveLength(MAX_ALIASES);
    expect(getUserFollowers).toHaveBeenCalledTimes(MAX_ALIASES);
    expect(charged()).toBe(MAX_ALIASES);
  });

  it("is refused before the resolver runs: children aliased inside fragments under accountHierarchy", async () => {
    // Two aliases a level for four levels: 30 once the fragments expand.
    const levels = [0, 1, 2, 3].map(
      (level) =>
        `fragment L${level} on AccountBalance { account a: children { ...L${level + 1} } b: children { ...L${level + 1} } }`,
    );
    const response = await post(
      `{ accountHierarchy(userId: "usr_limits") { data { data { ...L0 } } } } ${levels.join(" ")} fragment L4 on AccountBalance { account }`,
      { signedIn: true },
    );

    expectRefusedAsTooManyAliases(response);
    expect(getPublicApiClient).not.toHaveBeenCalled();
    expect(charged()).toBe(0);
  });

  it("counts aliases at the root and inside fragments together", async () => {
    // Six root aliases plus five in a fragment: none of the parts is over.
    expectRefusedAsTooManyAliases(
      await post(
        `{ ${aliases(6, 'getUserFollowers(username: "alice") { ...Names }')} } fragment Names on UserListResponse { ${aliases(5, "total")} }`,
      ),
    );
    expect(getUserFollowers).not.toHaveBeenCalled();
  });

  it("counts a fragment again wherever it is spread", async () => {
    expectRefusedAsTooManyAliases(
      await post(
        `{ getUserFollowers(username: "alice") { ...Six } x: getUserFollowers(username: "bob") { ...Six } } fragment Six on UserListResponse { ${aliases(5, "total")} }`,
      ),
    );
  });

  describe("a fragment spread twice at each of 30 levels", () => {
    /** 2^30 spreads of the last fragment once expanded. */
    function doubling(last: string): string {
      let fragments = "";
      for (let level = 0; level < 30; level += 1) {
        fragments += ` fragment F${level} on UserListResponse { ...F${level + 1} ...F${level + 1} }`;
      }
      return `{ getUserFollowers(username: "alice") { ...F0 } }${fragments} fragment F30 on UserListResponse { ${last} }`;
    }

    it("is refused, with one alias at the bottom", async () => {
      expectRefusedAsTooManyAliases(await post(doubling("a: total")));
    });

    it("is admitted without walking it 2^30 times, with none", async () => {
      // Each fragment is counted once, wherever it is spread.
      const response = await post(doubling("total"));

      expect(response.status).toBe(200);
      expect(response.body.data).toEqual({ getUserFollowers: { total: 1 } });
    });
  });

  it("leaves a fragment cycle to graphql-js's own refusal, without hanging", async () => {
    const response = await post(
      '{ getUserFollowers(username: "alice") { ...A } } fragment A on UserListResponse { a: total ...B } fragment B on UserListResponse { b: total ...A }',
    );

    expect(response.status).toBe(400);
    expect(response.body.errors?.map((error) => error.extensions)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "GRAPHQL_VALIDATION_FAILED" }),
      ]),
    );
    expect(
      response.body.errors?.some(
        (error) => error.extensions.validationErrorCode === TOO_MANY_ALIASES,
      ),
    ).toBe(false);
    expect(getUserFollowers).not.toHaveBeenCalled();
  });
});

describe("what first-party clients send still passes", () => {
  // first-party-documents.test.ts checks every client document against the
  // same limits; this one also shows the response is unchanged.
  it("the 4-level account hierarchy query older app builds send", async () => {
    // mobile/src/common/graphql/queries/accountHierarchy.graphql, as released
    // before the app moved to the trial balance.
    const fields = "account balance balance_children";
    let selection = fields;
    for (let level = 0; level < 4; level += 1) {
      selection = `${fields} children { ${selection} }`;
    }
    const response = await post(
      `query AccountHierarchy($userId: String!, $ledgerId: String) { accountHierarchy(userId: $userId, ledgerId: $ledgerId) { data { type label data { ${selection} } } success } }`,
      {
        signedIn: true,
        variables: { userId: "usr_limits", ledgerId: "usr_limits/books" },
      },
    );

    // Balances arrive as numbers, and children as deep as the query asks.
    const numbers = (balance: Record<string, string>) =>
      Object.fromEntries(
        Object.entries(balance).map(([currency, value]) => [
          currency,
          Number(value),
        ]),
      );
    const served = (node: TreeNode, levels: number): object => ({
      account: node.account,
      balance: numbers(node.balance),
      balance_children: numbers(node.balance_children),
      ...(levels > 0 && {
        children: node.children.map((child) => served(child, levels - 1)),
      }),
    });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      data: {
        accountHierarchy: {
          data: ["Assets", "Liabilities", "Equity", "Income", "Expenses"].map(
            (label) => ({
              type: "hierarchy",
              label,
              data: served(tree(label, 2, 4), 4),
            }),
          ),
          success: true,
        },
      },
    });
    // The root field's checks still run, once: one unit from each budget.
    expect(getPublicApiClient).toHaveBeenCalledTimes(1);
    expect(new Set(fakeRedisCounterState.counters.values())).toEqual(
      new Set([1]),
    );
  });
});
