import "reflect-metadata";
import {
  fakeRedisCounter as mockFakeRedisCounter,
  fakeRedisCounterState,
} from "@/foundation/redis/__tests__/fake-redis-counter";
jest.mock("@/foundation/redis/redis-counter", () => mockFakeRedisCounter);

import http from "http";
import Koa from "koa";
import bodyParser from "koa-bodyparser";
import Router from "@koa/router";
import { parse, type OperationDefinitionNode } from "graphql";
import {
  buildGraphqlSchema,
  registerGraphqlTransport,
} from "@/server/graphql/api-gateway";
import {
  INTROSPECTION_REEXPANDED,
  chargesIntrospection,
} from "@/server/graphql/introspection-limits";
import {
  ANONYMOUS_BUDGETS,
  clearRateLimitShadows,
} from "@/server/api/rate-limit";
import { trustProxyHops } from "@/server/client-address";
import { ErrorCategory } from "@/shared/errors";
import type { AppLayers } from "@/foundation/composition";

/**
 * graphql-js answers `__schema`, `__type` and `__typename` itself, so the
 * per-field limiter never saw a document made of them, and anyone could send
 * introspection without limit. Driven through the transport the gateway
 * mounts, with only Redis faked.
 */

const PROBE = "{ __schema { queryType { name } } }";
const introspectionBudget = ANONYMOUS_BUDGETS.introspection.max;

let server: http.Server;
let base: string;
beforeAll(async () => {
  const app = new Koa();
  trustProxyHops(app, 1);
  app.use(bodyParser());
  const router = new Router();
  server = http.createServer(app.callback());
  await registerGraphqlTransport(
    server,
    router,
    await buildGraphqlSchema(),
    // No credential is presented, so identity resolution never reads it.
    { database: {} } as unknown as AppLayers,
  );
  app.use(router.routes());
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => new Promise((resolve) => server.close(resolve)));
const counts = fakeRedisCounterState.counters;
beforeEach(() => {
  fakeRedisCounterState.reset();
  clearRateLimitShadows();
});

function post(query: string, ip = "198.51.100.1") {
  return fetch(`${base}/api-gateway/`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": ip },
    body: JSON.stringify({ query }),
  });
}

const introspectionCharges = () =>
  [...counts]
    .filter(([key]) => key.startsWith("ratelimit:anon:introspection:"))
    .reduce((sum, [, count]) => sum + count, 0);

it("charges introspection to a per-IP budget and refuses the excess with 429", async () => {
  for (let index = 0; index < introspectionBudget; index += 1) {
    const response = await post(PROBE);
    expect(response.status).toBe(200);
  }

  const refused = await post(PROBE);
  expect(refused.status).toBe(429);
  expect(refused.headers.get("retry-after")).toBe("60");
  const body = (await refused.json()) as {
    data?: unknown;
    errors: { extensions: Record<string, unknown> }[];
  };
  expect(body.data).toBeUndefined();
  expect(body.errors[0].extensions).toMatchObject({
    code: ErrorCategory.RATE_LIMITED,
    retryAfter: 60,
  });

  expect((await post(PROBE, "198.51.100.2")).status).toBe(200);
});

it("charges ordinary operations to their own buckets, not to introspection", async () => {
  const response = await post("query Health { health __typename }");

  expect(await response.json()).toEqual({
    data: { health: "OK", __typename: "Query" },
  });
  expect(introspectionCharges()).toBe(0);
  expect(
    [...counts.keys()].filter((key) => key.startsWith("ratelimit:ip:")),
  ).toHaveLength(1);
});

it("refuses a re-expanding document at validation, before it is charged or run", async () => {
  const response = await post(
    "{ __schema { types { fields { type { fields { name } } } } } }",
  );

  expect(response.status).toBe(400);
  const body = (await response.json()) as {
    data?: unknown;
    errors: { extensions: Record<string, unknown> }[];
  };
  expect(body.data).toBeUndefined();
  expect(body.errors[0].extensions).toMatchObject({
    code: "GRAPHQL_VALIDATION_FAILED",
    validationErrorCode: INTROSPECTION_REEXPANDED,
  });
  expect(introspectionCharges()).toBe(0);
});

describe("chargesIntrospection", () => {
  const charges = (query: string) => {
    const document = parse(query);
    return chargesIntrospection(
      document.definitions[0] as OperationDefinitionNode,
      document,
    );
  };

  it.each([
    "{ __schema { types { name } } }",
    '{ __type(name: "Query") { name } }',
    "{ __typename }",
    "{ health __schema { queryType { name } } }",
    '{ ...Root } fragment Root on Query { __type(name: "Query") { name } }',
    "{ ... on Query { __schema { queryType { name } } } }",
  ])("charges %s", (query) => {
    expect(charges(query)).toBe(true);
  });

  // The pre-login operations the dashboard and mobile app send, shaped as
  // their clients send them.
  it.each([
    "query DeploymentFeatureFlags { featureFlags }",
    "query DeploymentInfo { deploymentInfo { selfHost signUpOpen oidcProviderName __typename } }",
    "query ServerHealth { health }",
    "query AllTierQuotas { allTierQuotas { tier __typename } }",
    "mutation SignIn($email: String!, $password: String!) { signIn(email: $email, password: $password) { token __typename } }",
    "mutation SignUp($email: String!) { signUp(email: $email) { __typename } }",
    "{ health __typename }",
  ])("does not charge %s", (query) => {
    expect(charges(query)).toBe(false);
  });
});
