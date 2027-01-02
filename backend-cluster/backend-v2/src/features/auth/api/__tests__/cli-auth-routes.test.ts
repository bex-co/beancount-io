import "reflect-metadata";
import {
  fakeRedisCounter as mockFakeRedisCounter,
  fakeRedisCounterState,
} from "@/foundation/redis/__tests__/fake-redis-counter";
import {
  fakeRedisDriver as mockFakeRedisDriver,
  fakeRedisDriverState,
} from "@/foundation/redis/__tests__/fake-redis-driver";

jest.mock("@keyv/redis", () => mockFakeRedisDriver);
jest.mock("@/foundation/redis/redis-counter", () => mockFakeRedisCounter);
// One recorder behind every module's child logger, so a test can read every
// record a request wrote, whichever module wrote it.
jest.mock("@/shared/logger", () => {
  const log = {
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    child: jest.fn(),
  };
  log.child.mockReturnValue(log);
  return { logger: log };
});

import Router from "@koa/router";

import { createCache } from "cache-manager";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { IModels } from "@/foundation/models";
import { CliAuthSessionRedisModel } from "@/features/auth/data/cli-auth-session-model/redis-impl";
import { CliAuthService } from "@/features/auth/service/cli-auth-service";
import {
  closeRedisCache,
  createRedisCache,
} from "@/foundation/redis/redis-utils";
import {
  ANONYMOUS_BUDGETS,
  clearRateLimitShadows,
} from "@/server/api/rate-limit";
import {
  sessionIdentity,
  startV1TestServer,
  type V1TestServer,
} from "@/server/rest/__tests__/v1-test-server";
import { ErrorCategory } from "@/shared/errors";
import { logger } from "@/shared/logger";
import { routeOpId } from "@/server/api/rest-op-id";
import { setCliAuthRoutes } from "../cli-auth-routes";

/**
 * The CLI's side of the device flow over real HTTP, in both spellings: the
 * body routes `bea` uses now, and the deprecated path routes every released
 * `bea` (0.3.0 to 0.5.0) still sends. The service, the session store's
 * three-way addressing and the single-use claims are the production ones;
 * only Redis and Postgres are stood in for.
 */

const V1 = "/api-gateway/v1";
const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const ONLY_CLI_AUTH = {
  cliAuth: true,
  ledger: false,
  apiKeys: false,
  social: false,
  accountReads: false,
  configuration: false,
};

let minted = 0;
const jwt = {
  create: async () => ({
    token: `cli-token-${++minted}`,
    expireAt: new Date("2099-01-01T00:00:00.000Z"),
  }),
  isCliSession: () => false,
  exists: async () => true,
} as unknown as IModels["jwt"];
const user = {
  getByIdForUpdate: async (_tx: unknown, id: string) => ({ id }),
} as unknown as IModels["user"];
const postgresDb = {
  transaction: async <T>(run: (tx: unknown) => Promise<T>) => run({}),
} as unknown as NodePgDatabase;
/** The browser session that approves: a resolved one always names its row. */
const approver = { ...sessionIdentity, tokenId: "ses_approver" };

function newService(cache = createCache()): CliAuthService {
  return new CliAuthService(
    {
      cliAuthSession: new CliAuthSessionRedisModel({ cache }),
      jwt,
      user,
    },
    postgresDb,
  );
}

let service: CliAuthService;
const layers = {
  services: {
    get cliAuth() {
      return service;
    },
  },
} as unknown as AppLayers;

interface Spelling {
  readonly name: string;
  poll(code: string): Promise<Response>;
  consume(code: string): Promise<Response>;
}

/** Both spellings of the two operations, against one server. */
function spellings(server: () => V1TestServer): Spelling[] {
  const post = (path: string, body?: unknown) =>
    fetch(`${server().url}${V1}${path}`, {
      method: "POST",
      ...(body === undefined
        ? {}
        : {
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
    });
  return [
    {
      name: "body",
      poll: (code) => post("/cli-sessions/poll", { deviceCode: code }),
      consume: (code) => post("/cli-sessions/consume", { deviceCode: code }),
    },
    {
      // As bea 0.5.0 sends them: the code in the path, consume with no body.
      name: "deprecated path",
      poll: (code) =>
        fetch(`${server().url}${V1}/cli-sessions/${encodeURIComponent(code)}`),
      consume: (code) =>
        post(`/cli-sessions/${encodeURIComponent(code)}/consume`),
    },
  ];
}

async function startSession(server: V1TestServer) {
  const response = await fetch(`${server.url}${V1}/cli-sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client: { name: "bea" } }),
  });
  expect(response.status).toBe(200);
  return (await response.json()) as { deviceCode: string; userCode: string };
}

const statusOf = async (response: Response) => {
  expect(response.status).toBe(200);
  return ((await response.json()) as { status: string }).status;
};

/** A redemption the service refuses: unknown, unapproved or already spent. */
const REFUSED = { status: 400, code: ErrorCategory.BAD_USER_INPUT };

const errorOf = async (response: Response) => ({
  status: response.status,
  code: ((await response.json()) as { error: { code: string } }).error.code,
});

beforeEach(() => {
  fakeRedisCounterState.reset();
  clearRateLimitShadows();
  service = newService();
});

describe("the CLI device flow over REST", () => {
  let server: V1TestServer;
  beforeAll(async () => {
    server = await startV1TestServer(layers, config, ONLY_CLI_AUTH);
  });
  afterAll(() => server.close());

  describe.each(spellings(() => server))("with the $name spelling", (api) => {
    it("polls PENDING, then AUTHORIZED, redeems the token once and then reads CONSUMED", async () => {
      const { deviceCode, userCode } = await startSession(server);
      expect(await statusOf(await api.poll(deviceCode))).toBe("PENDING");

      await service.authorizeSession(userCode, approver);
      expect(await statusOf(await api.poll(deviceCode))).toBe("AUTHORIZED");

      const redeemed = await api.consume(deviceCode);
      expect(redeemed.status).toBe(200);
      expect(await redeemed.json()).toEqual({
        token: "cli-token-" + minted,
        expireAt: "2099-01-01T00:00:00.000Z",
      });
      expect(await statusOf(await api.poll(deviceCode))).toBe("CONSUMED");
      expect(await errorOf(await api.consume(deviceCode))).toEqual(REFUSED);
    });

    it("reads DENIED once the person refuses, and redeems nothing", async () => {
      const { deviceCode, userCode } = await startSession(server);
      await service.denySession(userCode, approver);

      expect(await statusOf(await api.poll(deviceCode))).toBe("DENIED");
      expect(await errorOf(await api.consume(deviceCode))).toEqual(REFUSED);
    });

    it("refuses to redeem a session nobody has approved yet", async () => {
      const { deviceCode } = await startSession(server);

      expect(await errorOf(await api.consume(deviceCode))).toEqual(REFUSED);
      expect(await statusOf(await api.poll(deviceCode))).toBe("PENDING");
    });

    it("reads EXPIRED for a code no session answers to, and redeems nothing", async () => {
      await startSession(server);

      expect(await statusOf(await api.poll("not-a-device-code"))).toBe(
        "EXPIRED",
      );
      expect(await errorOf(await api.consume("not-a-device-code"))).toEqual(
        REFUSED,
      );
    });

    it("answers a poll with a server error, not EXPIRED, while Redis is away", async () => {
      // `bea` gives up on EXPIRED, and polls again after any 5xx.
      fakeRedisDriverState.reset();
      service = newService(await createRedisCache("redis://synthetic"));
      try {
        const { deviceCode } = await startSession(server);

        fakeRedisDriverState.down = true;
        expect(await errorOf(await api.poll(deviceCode))).toEqual({
          status: 500,
          code: ErrorCategory.INTERNAL_SERVER_ERROR,
        });

        fakeRedisDriverState.down = false;
        expect(await statusOf(await api.poll(deviceCode))).toBe("PENDING");
      } finally {
        await closeRedisCache();
      }
    });
  });

  it("lets one session be polled in one spelling and redeemed in the other", async () => {
    // A login is one session whichever URL reaches it: the spellings share
    // the service call, not just its shape.
    const [body, path] = spellings(() => server);
    const { deviceCode, userCode } = await startSession(server);
    await service.authorizeSession(userCode, approver);

    expect(await statusOf(await path.poll(deviceCode))).toBe("AUTHORIZED");
    expect((await body.consume(deviceCode)).status).toBe(200);
    expect(await errorOf(await path.consume(deviceCode))).toEqual(REFUSED);
  });

  it.each(["/cli-sessions/poll", "/cli-sessions/consume"])(
    "refuses %s with the code anywhere but a JSON body",
    async (path) => {
      const { deviceCode } = await startSession(server);
      const at = `${server.url}${V1}${path}`;
      const json = { "content-type": "application/json" };

      for (const response of [
        await fetch(at, { method: "POST", headers: json, body: "{}" }),
        await fetch(`${at}?deviceCode=${deviceCode}`, {
          method: "POST",
          headers: json,
          body: "{}",
        }),
        await fetch(at, {
          method: "POST",
          headers: json,
          body: JSON.stringify({ deviceCode, extra: true }),
        }),
      ]) {
        expect(await errorOf(response)).toEqual({
          status: 400,
          code: ErrorCategory.VALIDATION_FAILED,
        });
      }
      const form = await fetch(at, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: `deviceCode=${deviceCode}`,
      });
      expect(form.status).toBe(415);
    },
  );
});

describe("the CLI device flow's anonymous budgets", () => {
  let server: V1TestServer;
  beforeAll(async () => {
    server = await startV1TestServer(layers, config, ONLY_CLI_AUTH, true);
  });
  afterAll(() => server.close());

  const POLLS = ANONYMOUS_BUDGETS["device-poll"].max;

  it("gives polling one allowance across both spellings, and redeeming its own", async () => {
    const [body, path] = spellings(() => server);
    const { deviceCode, userCode } = await startSession(server);
    for (let index = 0; index < POLLS; index += 1) {
      const api = index % 2 ? path : body;
      expect((await api.poll(deviceCode)).status).toBe(200);
    }
    expect((await body.poll(deviceCode)).status).toBe(429);
    expect((await path.poll(deviceCode)).status).toBe(429);

    // A login that polled up to its allowance still collects its token.
    await service.authorizeSession(userCode, approver);
    expect((await body.consume(deviceCode)).status).toBe(200);
    expect((await path.consume(deviceCode)).status).toBe(400);
  });

  it("does not let redeeming spend the polling allowance", async () => {
    const [body, path] = spellings(() => server);
    const { deviceCode } = await startSession(server);
    // Everything else anonymous spends the default family, one session's
    // creation included; fill what is left of it with redemptions.
    for (let index = 1; index < ANONYMOUS_BUDGETS.default.max; index += 1) {
      const api = index % 2 ? path : body;
      expect((await api.consume(deviceCode)).status).toBe(400);
    }
    expect((await body.consume(deviceCode)).status).toBe(429);
    expect((await path.consume(deviceCode)).status).toBe(429);

    expect(await statusOf(await body.poll(deviceCode))).toBe("PENDING");
    expect(await statusOf(await path.poll(deviceCode))).toBe("PENDING");
  });
});

describe("the CLI device flow's error logs", () => {
  // The deprecated spellings carry the device code in the URL, and every
  // released `bea` still sends them. A refused or failed request is logged:
  // the record names the route, never the path the code rides in.
  let server: V1TestServer;
  beforeAll(async () => {
    server = await startV1TestServer(layers, config, ONLY_CLI_AUTH, true);
  });
  afterAll(() => server.close());

  const log = jest.mocked(logger);
  const LEVELS = ["debug", "info", "warn", "error"] as const;
  beforeEach(() => LEVELS.forEach((level) => log[level].mockClear()));

  /** Every record written since the test began, at any level, by any module. */
  const records = () =>
    LEVELS.flatMap((level) =>
      log[level].mock.calls.map(([message, meta]) => ({
        level,
        message,
        meta,
      })),
    );

  /** No eight characters of the code in a row, anywhere in any record. */
  const expectNoPartOf = (deviceCode: string) => {
    const written = JSON.stringify(records());
    for (let at = 0; at + 8 <= deviceCode.length; at += 1) {
      expect(written).not.toContain(deviceCode.slice(at, at + 8));
    }
  };

  const POLL_OP = `REST GET ${V1}/cli-sessions/{deviceCode}`;
  const CONSUME_OP = `REST POST ${V1}/cli-sessions/{deviceCode}/consume`;

  it("names the route of a 429, not the path", async () => {
    const [, path] = spellings(() => server);
    const { deviceCode } = await startSession(server);
    for (let index = 0; index < ANONYMOUS_BUDGETS["device-poll"].max; index++) {
      expect((await path.poll(deviceCode)).status).toBe(200);
    }
    expect((await path.poll(deviceCode)).status).toBe(429);

    expect(records()).toContainEqual({
      level: "info",
      message: "REST error",
      meta: expect.objectContaining({
        code: ErrorCategory.RATE_LIMITED,
        method: "GET",
        opId: POLL_OP,
      }),
    });
    expectNoPartOf(deviceCode);
  });

  it.each([
    ["poll", "GET", POLL_OP],
    ["consume", "POST", CONSUME_OP],
  ] as const)(
    "names the route of a 500 from %s, not the path",
    async (operation, method, opId) => {
      const [, path] = spellings(() => server);
      const { deviceCode } = await startSession(server);
      const down = new Error("session store unavailable");
      jest.spyOn(service, "getSessionStatus").mockRejectedValue(down);
      jest.spyOn(service, "consumeSession").mockRejectedValue(down);

      expect((await path[operation](deviceCode)).status).toBe(500);

      expect(records()).toContainEqual({
        level: "error",
        message: "REST server error",
        meta: expect.objectContaining({ method, opId }),
      });
      expectNoPartOf(deviceCode);
    },
  );

  it("names the route of an error thrown ahead of routing", () => {
    // `start-server.ts`'s app-wide listener also hears middleware that runs
    // before the router, when nothing has matched the request yet.
    const router = new Router();
    setCliAuthRoutes(router, { layers, config });
    const code = "a-device-code";

    expect(routeOpId(router, "GET", `${V1}/cli-sessions/${code}`)).toBe(
      POLL_OP,
    );
    expect(routeOpId(router, "HEAD", `${V1}/cli-sessions/${code}`)).toBe(
      POLL_OP,
    );
    expect(
      routeOpId(router, "POST", `${V1}/cli-sessions/${code}/consume`),
    ).toBe(CONSUME_OP);
    expect(routeOpId(router, "POST", `${V1}/cli-sessions/poll`)).toBe(
      `REST POST ${V1}/cli-sessions/poll`,
    );
    expect(routeOpId(router, "GET", `${V1}/no-such-route`)).toBeUndefined();
  });
});
