import "reflect-metadata";

const charges = new Map<string, number>();
jest.mock("@/foundation/redis/redis-counter", () => ({
  incrementInWindow: async (key: string) => {
    const count = (charges.get(key) ?? 0) + 1;
    charges.set(key, count);
    return { count, resetInMs: 60_000 };
  },
}));

import { graphql, type GraphQLSchema } from "graphql";
import { buildGraphqlSchema } from "@/server/graphql/api-gateway";
import { LedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";
import { AUTHORIZATION_ACTIONS } from "@/server/api/authorization";
import { clearRateLimitShadows } from "@/server/api/rate-limit";
import { ForbiddenError } from "@/shared/errors";
import type { Identity } from "@/server/api/identity";
import type { IContext } from "@/server/graphql/context";
import { LedgerMutationResolver } from "../ledger-resolver.mutation";
import { LedgerQueryResolver } from "../ledger-resolver.query";

/**
 * w31-routine/476 — `Ledger.isStarred` is the one field resolver the rate
 * limiter leaves free (w31-routine/475), and each resolution ran a PDP check
 * and a Gitea star lookup. graphql-js resolves every alias separately, so one
 * `getLedger` with a hundred aliases of `isStarred` made a hundred of each for
 * one unit of budget. It now resolves once per ledger per operation.
 *
 * Driven through the served schema and the real workflow, with only the PDP,
 * Gitea and Fava faked. The fakes count what reaches them, so the test
 * compares backend calls, not resolver calls.
 */

const LISTED = 5;
const ALIASES = 40;
const identity: Identity = {
  userId: "usr_star",
  method: "apikey",
  scopes: new Set(["ledger.write"]),
  tokenId: "tok_star",
};

/** Star-status PDP checks and Gitea star lookups, by ledger. */
const checks = new Map<string, number>();
const lookups = new Map<string, number>();
const stars = new Set<string>();
let refuseStarStatus = false;
const bump = (counter: Map<string, number>, key: string) =>
  counter.set(key, (counter.get(key) ?? 0) + 1);

const record = (name: string) => ({
  id: 40 + Number(name.slice(1)),
  name,
  full_name: `alice/${name}`,
  empty: false,
  private: false,
  size: 1,
  created_at: "2026-01-01",
  updated_at: "2026-09-01",
  description: "",
  permissions: { admin: false, pull: true, push: true },
});
const listed = Array.from({ length: LISTED }, (_, i) => `alice/l${i}`);

const authorization = {
  authorize: async () => ({ allowed: true }),
  authorizeOrThrow: async (input: { action: string; resource: string }) => {
    if (input.action === AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_STATUS_READ) {
      bump(checks, input.resource.replace(/^ledger:/, ""));
      if (refuseStarStatus) throw new ForbiddenError("No star status here");
    }
    return { allowed: true };
  },
};
const gitea = {
  getUserApiClient: async () => ({
    user: {
      userCurrentPutStar: async (owner: string, name: string) => {
        stars.add(`${owner}/${name}`);
      },
      // Gitea answers 204 when starred and 404 when not.
      userCurrentCheckStarring: async (owner: string, name: string) => {
        bump(lookups, `${owner}/${name}`);
        if (!stars.has(`${owner}/${name}`)) throw { status: 404 };
        return { status: 204 };
      },
    },
  }),
};
const fava = {
  getPublicApiClient: async () => ({
    ledgers: {
      getLedger: async (_owner: string, name: string) => ({
        data: { success: true, data: record(name) },
      }),
    },
  }),
  getApiContext: async () => ({
    favaApiClient: {
      ledgers: {
        searchLedgers: async () => ({
          data: {
            success: true,
            data: { data: listed.map((id) => record(id.split("/")[1])) },
          },
        }),
      },
    },
  }),
};

const workflow = new LedgerWorkflow(
  fava as never,
  gitea as never,
  {} as never,
  {} as never,
  {} as never,
  {} as never,
  {} as never,
  { gitea: { hostname: "example.com", sshPort: 22 } } as never,
  authorization as never,
);

let schema: GraphQLSchema;
beforeAll(async () => {
  const query = new LedgerQueryResolver(workflow);
  const mutation = new LedgerMutationResolver(workflow);
  schema = await buildGraphqlSchema({
    container: {
      get: <T>(ctor: unknown) =>
        (ctor === LedgerMutationResolver ? mutation : query) as T,
    },
    scopeEnforcement: "enforce",
  });
});

beforeEach(() => {
  charges.clear();
  checks.clear();
  lookups.clear();
  stars.clear();
  refuseStarStatus = false;
  clearRateLimitShadows();
  jest.restoreAllMocks();
});

/** One request: a fresh context, as the gateway builds for each. */
async function run(source: string) {
  const result = await graphql({
    schema,
    source,
    contextValue: {
      identity,
      userId: identity.userId,
      clientIp: "203.0.113.8",
      getCurrentIdentity: () => identity,
      getCurrentUserId: () => identity.userId,
    } as unknown as IContext,
  });
  return {
    errors: result.errors,
    data: result.data as Record<string, Record<string, unknown>>,
  };
}

const aliasesOf = (count: number) =>
  Array.from({ length: count }, (_, i) => `s${i}: isStarred`).join(" ");
const once = (ids: string[]) => new Map(ids.map((id) => [id, 1]));
/** The rate-limit keys a document spent, by bucket. */
const chargedOps = () =>
  [...charges.keys()].map((key) => key.replace(/^ratelimit:\w+:\w+:/, ""));

it("checks a ledger's star once however many aliases ask", async () => {
  stars.add("alice/l0");

  const { errors, data } = await run(
    `{ getLedger(ledgerId: "alice/l0") { id ${aliasesOf(ALIASES)} } }`,
  );

  expect(errors).toBeUndefined();
  const { id, ...answers } = data.getLedger;
  expect(id).toBe("alice/l0");
  expect(Object.values(answers)).toEqual(Array(ALIASES).fill(true));
  expect(checks).toEqual(once(["alice/l0"]));
  expect(lookups).toEqual(once(["alice/l0"]));
  // Still free: the root field is the only charge.
  expect(chargedOps()).toEqual([
    "verb:Query.getLedger",
    "verb:Query.getLedger",
  ]);
});

it.each([1, 3])(
  "costs a list page one check and one lookup per row, with %i isStarred per row",
  async (perRow) => {
    stars.add(listed[1]);

    const { errors, data } = await run(
      `{ searchLedgers(q: "books") { id ${aliasesOf(perRow)} } }`,
    );

    expect(errors).toBeUndefined();
    expect(data.searchLedgers).toEqual(
      listed.map((ledgerId) => ({
        id: ledgerId,
        ...Object.fromEntries(
          Array.from({ length: perRow }, (_, i) => [
            `s${i}`,
            ledgerId === listed[1],
          ]),
        ),
      })),
    );
    expect(checks).toEqual(once(listed));
    expect(lookups).toEqual(once(listed));
    expect(chargedOps()).toEqual([
      "verb:Query.searchLedgers",
      "verb:Query.searchLedgers",
    ]);
  },
);

it("shares one answer per ledger across a query's root fields", async () => {
  const { errors } = await run(
    `{ a: getLedger(ledgerId: "alice/l0") { isStarred }
       b: getLedger(ledgerId: "alice/l0") { isStarred }
       list: searchLedgers(q: "books") { isStarred } }`,
  );

  expect(errors).toBeUndefined();
  expect(checks).toEqual(once(listed));
  expect(lookups).toEqual(once(listed));
});

it("reads the star afresh in each root field of a mutation", async () => {
  // Real updates need the ledger service; the answer is the ledger row.
  jest
    .spyOn(workflow, "updateLedger")
    .mockImplementation(({ ledgerId }) =>
      workflow.getLedger({ ledgerId, identity }),
    );

  const { errors, data } = await run(
    `mutation {
       before: updateLedger(ledgerId: "alice/l0", description: "d") { ${aliasesOf(3)} }
       star: starLedger(ledgerId: "alice/l0") { isStarred }
       after: updateLedger(ledgerId: "alice/l0", description: "d") { ${aliasesOf(3)} }
     }`,
  );

  expect(errors).toBeUndefined();
  expect(data.before).toEqual({ s0: false, s1: false, s2: false });
  expect(data.after).toEqual({ s0: true, s1: true, s2: true });
  // One per root field that asked, not one per alias.
  expect(checks).toEqual(new Map([["alice/l0", 2]]));
  expect(lookups).toEqual(new Map([["alice/l0", 2]]));
});

it("refuses every alias from the one refused check", async () => {
  refuseStarStatus = true;

  const { errors, data } = await run(
    `{ getLedger(ledgerId: "alice/l0") { id ${aliasesOf(3)} } }`,
  );

  expect(data.getLedger).toEqual({
    id: "alice/l0",
    s0: null,
    s1: null,
    s2: null,
  });
  expect(errors?.map((error) => error.path)).toEqual([
    ["getLedger", "s0"],
    ["getLedger", "s1"],
    ["getLedger", "s2"],
  ]);
  for (const error of errors ?? [])
    expect(error.originalError).toBeInstanceOf(ForbiddenError);
  expect(checks).toEqual(once(["alice/l0"]));
  expect(lookups).toEqual(new Map());
});
