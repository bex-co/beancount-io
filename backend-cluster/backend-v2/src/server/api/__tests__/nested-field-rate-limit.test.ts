import "reflect-metadata";

const counts = new Map<string, number>();
jest.mock("@/foundation/redis/redis-counter", () => ({
  incrementInWindow: async (key: string) => {
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    return { count, resetInMs: 60_000 };
  },
}));

import { graphql, type GraphQLSchema } from "graphql";
import { buildGraphqlSchema } from "@/server/graphql/api-gateway";
import { LedgerQueryResolver } from "@/features/ledger/api/resolvers/ledger-resolver.query";
import { ErrorCategory, RateLimitedError } from "@/shared/errors";
import {
  NESTED_FIELD_TWINS,
  UNCHARGED_FIELD_RESOLVERS,
} from "../nested-field-twins";
import {
  VERB_TABLE,
  classifyOp,
  gqlOpId,
  mcpOpId,
  mcpResourceOpId,
  restOpId,
} from "../op-class";
import { budgetFor, clearRateLimitShadows, consume } from "../rate-limit";
import type { Identity } from "../identity";
import type { IContext } from "@/server/graphql/context";

/**
 * w31-routine/475 — GraphQL charged nothing for a nested field resolver. Each
 * of `Ledger.attributes`, `options`, `favaOptions` and `bcioOptions` runs a
 * ledger-service read, and graphql-js resolves every alias and every listed
 * parent separately, so one anonymous `getLedger` with thirty aliases made
 * thirty reads for one unit of budget. The served schema now charges each
 * resolution as the field's root twin, in the bucket REST and MCP spend.
 *
 * Driven through real GraphQL execution against the schema the gateway
 * serves, with only the workflow faked. The fake counts every call a nested
 * field makes, so "reads" and "charges" are compared, not assumed.
 */

const IP = "203.0.113.7";
const LISTED = 5;
const identity: Identity = {
  userId: "usr_nested",
  method: "apikey",
  scopes: new Set(["ledger.read"]),
  tokenId: "tok_nested",
};

/** Workflow calls made below the root field, by method. */
const reads = new Map<string, number>();
const workflow = new Proxy(
  {},
  {
    get: (_target, method) => {
      if (typeof method !== "string" || method === "then") return undefined;
      return async (params: { ledgerId?: string }) => {
        if (method === "getLedger") return { id: params.ledgerId };
        if (method === "searchLedgers")
          return Array.from({ length: LISTED }, (_, i) => ({
            id: `alice/l${i}`,
          }));
        reads.set(method, (reads.get(method) ?? 0) + 1);
        return method === "isLedgerStarred" ? false : {};
      };
    },
  },
);
const totalReads = () => [...reads.values()].reduce((a, b) => a + b, 0);

let schema: GraphQLSchema;
beforeAll(async () => {
  const resolver = new LedgerQueryResolver(workflow as never);
  // Every field these documents reach lives on the one resolver.
  schema = await buildGraphqlSchema({
    container: { get: <T>() => resolver as T },
    scopeEnforcement: "enforce",
  });
});

beforeEach(() => {
  counts.clear();
  reads.clear();
  clearRateLimitShadows();
});

function run(source: string, caller?: Identity) {
  return graphql({
    schema,
    source,
    contextValue: {
      identity: caller,
      clientIp: IP,
      getCurrentIdentity: () => caller,
    } as unknown as IContext,
  });
}

/** Units a caller spent from an op's bucket (its verb's, shared by every surface). */
function spent(opId: string, caller?: Identity): number {
  const subject = caller ? `usr:${caller.userId}` : `ip:${IP}`;
  return counts.get(`ratelimit:${subject}:verb:${classifyOp(opId).verb}`) ?? 0;
}

/** Every twin, with its parent field and the REST and MCP ops of the same read. */
const TWINS = Object.entries(NESTED_FIELD_TWINS).map(([nested, twin]) => {
  const [parent, field] = nested.split(".");
  const row = VERB_TABLE.find((entry) => entry.gql === twin);
  if (!row?.rest) throw new Error(`${twin} has no REST twin`);
  const [method, path] = row.rest.split(" ");
  return {
    nested,
    parent,
    field,
    op: gqlOpId(twin),
    rest: restOpId(method, path),
    mcp: row.mcpResource ? mcpResourceOpId(row.mcpResource) : mcpOpId(row.mcp!),
  };
});

it("has a root path to every nested twin's parent", () => {
  // Every query below reaches the parent through `getLedger`. A twin on
  // another type needs its own root here before its charge is proven.
  expect(TWINS.filter((twin) => twin.parent !== "Ledger")).toEqual([]);
  expect(TWINS.length).toBeGreaterThan(0);
});

it("charges every alias of a nested twin as one read of its twin", async () => {
  const aliases = 3;
  const selection = TWINS.flatMap(({ field }) =>
    Array.from(
      { length: aliases },
      (_, i) => `${field}${i}: ${field} { __typename }`,
    ),
  ).join(" ");

  const result = await run(
    `{ getLedger(ledgerId: "open_ledger/example") { id ${selection} } }`,
  );

  expect(result.errors).toBeUndefined();
  for (const { op, nested } of TWINS)
    expect({ nested, spent: spent(op) }).toEqual({ nested, spent: aliases });
  expect(spent(gqlOpId("Query.getLedger"))).toBe(1);
  // Every read the nested fields made was paid for.
  expect(totalReads()).toBe(aliases * TWINS.length);
});

it("charges a nested twin once per listed parent", async () => {
  const selection = TWINS.map(({ field }) => `${field} { __typename }`).join(
    " ",
  );

  const result = await run(
    `{ searchLedgers(q: "example") { id ${selection} } }`,
    identity,
  );

  expect(result.errors).toBeUndefined();
  for (const { op, nested } of TWINS)
    expect({ nested, spent: spent(op, identity) }).toEqual({
      nested,
      spent: LISTED,
    });
  expect(spent(gqlOpId("Query.searchLedgers"), identity)).toBe(1);
  expect(totalReads()).toBe(LISTED * TWINS.length);
});

it.each(TWINS)(
  "spends the bucket REST and MCP spend for $nested, and refuses the first alias past it",
  async ({ op, rest, mcp, field }) => {
    const { max } = budgetFor(op, classifyOp(op));
    // Spend all but one unit on the other two surfaces.
    for (let i = 0; i < max - 1; i += 1)
      await consume({ opId: i % 2 ? mcp : rest, ip: IP });

    const result = await run(
      `{ getLedger(ledgerId: "open_ledger/example") { id first: ${field} { __typename } second: ${field} { __typename } } }`,
    );

    expect(result.errors).toHaveLength(1);
    const [error] = result.errors!;
    expect(error.path).toEqual(["getLedger", "second"]);
    expect(error.originalError).toBeInstanceOf(RateLimitedError);
    const refusal = error.originalError as RateLimitedError;
    expect(refusal.category).toBe(ErrorCategory.RATE_LIMITED);
    expect(refusal.metadata?.retryAfter).toBeGreaterThan(0);
    // The refused alias never reached the ledger service.
    expect(totalReads()).toBe(1);
  },
);

it("charges nothing for a plain field or an uncharged resolver", async () => {
  const free = Object.keys(UNCHARGED_FIELD_RESOLVERS).map((nested) => {
    const [parent, field] = nested.split(".");
    expect(parent).toBe("Ledger");
    return `${field}0: ${field} ${field}1: ${field}`;
  });

  const result = await run(
    `{ getLedger(ledgerId: "alice/main") { id __typename ${free.join(" ")} } }`,
    identity,
  );

  expect(result.errors).toBeUndefined();
  expect([...counts.keys()]).toEqual([
    `ratelimit:usr:${identity.userId}:verb:Query.getLedger`,
    `ratelimit:tok:${identity.tokenId}:verb:Query.getLedger`,
  ]);
  // Free, so never repeated: both aliases of each share one evaluation
  // (w31-routine/476). An uncharged resolver whose aliases each did their own
  // work would sell unlimited work for nothing.
  expect(totalReads()).toBe(free.length);
});
