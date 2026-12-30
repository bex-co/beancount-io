import "reflect-metadata";
import {
  fakeRedisCounter as mockFakeRedisCounter,
  fakeRedisCounterState,
} from "@/foundation/redis/__tests__/fake-redis-counter";
jest.mock("@/foundation/redis/redis-counter", () => mockFakeRedisCounter);

import Router, { type RouterContext } from "@koa/router";
import { restRateLimitMiddleware } from "@/server/rest/rate-limit-middleware";
import type { RestMount } from "../composition-root";
import type { Identity } from "../identity";
import { clearRateLimitShadows } from "../rate-limit";
import { matchedOpId } from "../rest-op-id";
import { assembleTestApi } from "./api-surface";

/**
 * Whose budget a signed-in REST request spends, over every operation the
 * process mounts: the caller's, so changing address buys nothing. Plaid's
 * webhook is the one exception, charged to the address it came from.
 */
const PLAID_WEBHOOK = "REST POST /api/plaid/webhook";

const session: Identity = {
  userId: "usr_1",
  method: "session",
  scopes: new Set(),
};
const apiKey: Identity = {
  userId: "usr_1",
  method: "apikey",
  scopes: new Set(["ledger.read", "ledger.write"]),
  tokenId: "tok_1",
};

/** What `router.all()` accepts, for the mounts that take any method. */
const ALL_METHODS = new Router().all("/", () => undefined).stack[0].methods;

/** A request the router has matched to `mount`, on a ledger called `ledger`. */
function requestTo(
  mount: RestMount,
  identity: Identity | undefined,
  ledger: string,
  body: unknown,
): RouterContext {
  const anyMethod = mount.method === "ALL";
  return {
    method: anyMethod ? "POST" : mount.method,
    path: mount.path
      .replace(/\{\/?\*[^}]+\}/g, "/x")
      .replace(/\{[^}]+\}/g, ledger),
    ip: "203.0.113.1",
    query: {},
    state: { identity },
    request: { body },
    matched: [
      {
        methods: anyMethod ? ALL_METHODS : [mount.method],
        path: mount.path.replace(/\{([A-Za-z0-9_]+)\}/g, ":$1"),
      },
    ],
    set: () => undefined,
  } as unknown as RouterContext;
}

/** The budgets one request spends. */
async function budgetsSpent(ctx: RouterContext): Promise<string[]> {
  fakeRedisCounterState.reset();
  clearRateLimitShadows();
  await restRateLimitMiddleware()(ctx, async () => undefined);
  return [...fakeRedisCounterState.counters.keys()];
}

let mounts: readonly RestMount[];
beforeAll(async () => {
  ({ restMounts: mounts } = await assembleTestApi());
}, 60_000);

describe.each([
  ["a session", session, ["usr:usr_1"]],
  ["an API key", apiKey, ["usr:usr_1", "tok:tok_1"]],
])("signed in with %s", (_name, identity, subjects) => {
  // A ledger may be called "webhook-…", which must not move its budget.
  it.each(["books", "webhook-shop"])(
    "every operation but Plaid's webhook charges the caller, on a ledger called %s",
    async (ledger) => {
      for (const mount of mounts) {
        for (const body of [{}, { dry_run: true }]) {
          const ctx = requestTo(mount, identity, ledger, body);
          expect(matchedOpId(ctx)).toBe(mount.opId);
          const spent = await budgetsSpent(ctx);
          expect({
            opId: mount.opId,
            spent: spent.map((key) => key.split(":").slice(1, 3).join(":")),
          }).toEqual({
            opId: mount.opId,
            spent: mount.opId === PLAID_WEBHOOK ? ["anon:webhook"] : subjects,
          });
        }
      }
    },
  );
});

it("charges Plaid's webhook to the same budget signed in or not", async () => {
  const webhook = mounts.find((mount) => mount.opId === PLAID_WEBHOOK)!;
  for (const identity of [undefined, session, apiKey]) {
    expect(await budgetsSpent(requestTo(webhook, identity, "x", {}))).toEqual([
      "ratelimit:anon:webhook:203.0.113.1",
    ]);
  }
});
