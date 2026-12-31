import "reflect-metadata";
import * as crypto from "node:crypto";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import Router from "@koa/router";
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from "@testcontainers/postgresql";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import Koa from "koa";
import bodyParser from "koa-bodyparser";
import { Pool } from "pg";
import { closePool } from "@/drizzle/__tests__/close-pool";
import type { AppConfig } from "@/config/config";
import { getJwks } from "@/config/jwks";
import {
  fakeRedisAdmission as mockFakeRedisAdmission,
  fakeRedisCounter as mockFakeRedisCounter,
} from "@/foundation/redis/__tests__/fake-redis-counter";
import { JwtPostgresModel } from "@/features/auth/data/jwt-model";
import { UserPostgresModel } from "@/features/auth/data/user-model/postgres-impl";
import { AuthService } from "@/features/auth/service/auth-service";
import {
  MOBILE_CLIENT_ID,
  MOBILE_REDIRECT_URIS,
} from "@/features/oauth/utils/oauth-config";
import { OauthGrantPostgresModel } from "@/features/oauth/data/oauth-grant-model";
import { resolveSessionIdentity } from "@/server/api/identity";
import { setOidcRoutes } from "../oidc-route";

jest.mock("@/foundation/redis/redis-admission", () => mockFakeRedisAdmission);
jest.mock("@/foundation/redis/redis-counter", () => mockFakeRedisCounter);
jest.mock("@/shared/logger", () => ({
  logger: {
    child: () => ({
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    }),
    warn: jest.fn(),
  },
}));

// A password reset ends every session and revokes every OAuth grant. Consent
// approves a grant from the browser's session, so a grant it saves must not
// outlive a reset that ran beside it. The provider stores its grants in
// PostgreSQL here, as in production, and the reset revokes them there.

const MIGRATIONS = join(process.cwd(), "src/drizzle/migrations");
const SCOPE = "openid offline_access ledger.read";
const SECRET = "synthetic-consent-race-signing-secret";

let container: StartedPostgreSqlContainer;
let pool: Pool;
let server: http.Server;
let issuer: string;

const user = new UserPostgresModel();
const jwt = new JwtPostgresModel({ secret: SECRET, expMins: 60 });

function latch() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/** A pause the next pass stops at, once. */
function checkpoint() {
  const reached = latch();
  const resume = latch();
  let armed = false;
  return {
    arm: () => {
      armed = true;
    },
    async pass(): Promise<void> {
      if (!armed) return;
      armed = false;
      reached.open();
      await resume.promise;
    },
    reached: reached.promise,
    resume: resume.open,
  };
}

/** Where consent has proved its session and not yet saved a grant. */
let signedIn = checkpoint();
/** Where consent holds the account's row lock. */
let underLock = checkpoint();

/** Resolves once some backend is queued on a lock, or after two seconds. */
async function someoneWaitsForALock(): Promise<void> {
  for (let i = 0; i < 40; i++) {
    const { rows } = await pool.query(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock'",
    );
    if (rows[0].n > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

beforeAll(async () => {
  container = await new PostgreSqlContainer("postgres:17-alpine").start();
  pool = new Pool({ connectionString: container.getConnectionUri() });
  const db = drizzle(pool);
  await migrate(db, { migrationsFolder: MIGRATIONS });

  // The issuer must be known before the provider is built.
  server = http.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const app = new Koa();
  // Only our own interaction handlers read a parsed body; the provider reads
  // the raw stream of its own endpoints.
  const parse = bodyParser();
  app.use(async (ctx, next) => {
    const providerOwned =
      ctx.path.startsWith("/api-gateway/oauth/") &&
      !ctx.path.startsWith("/api-gateway/oauth/interaction/");
    if (providerOwned) return next();
    return parse(ctx as unknown as Parameters<typeof parse>[0], next);
  });
  // Stands in for the identity middleware: the bearer is the session cookie.
  app.use(async (ctx, next) => {
    const token = ctx.headers.authorization?.replace(/^Bearer /, "");
    if (token) {
      ctx.state.identity = await resolveSessionIdentity(token, {
        db,
        models: { jwt },
      });
    }
    if (ctx.method === "POST" && ctx.path.endsWith("/login")) {
      await signedIn.pass();
    }
    await next();
  });

  const router = new Router();
  setOidcRoutes(
    router,
    {
      database: {
        db,
        models: {
          user: {
            getById: user.getById.bind(user),
            async getByIdForUpdate(tx: never, id: string) {
              const row = await user.getByIdForUpdate(tx, id);
              await underLock.pass();
              return row;
            },
          },
          jwt,
        } as never,
      },
      clients: {} as never,
    },
    {
      // Not "test": the provider keeps its grants in PostgreSQL.
      env: "development",
      jwt: { secret: SECRET, expMins: 60 },
      oauth: {
        issuer,
        interactionUrl: issuer,
        jwks: getJwks("test" as AppConfig["env"]),
        discourseClientSecret: "synthetic-discourse-secret",
      },
    } as unknown as AppConfig,
  );
  app.use(router.routes());
  server.on("request", app.callback());
}, 120_000);

afterAll(async () => {
  await new Promise<void>((resolve) => server?.close(() => resolve()));
  await closePool(pool);
  await container?.stop();
}, 60_000);

beforeEach(() => {
  signedIn = checkpoint();
  underLock = checkpoint();
});

let serial = 0;

/** A signed-in account, and a reset of its password from another browser. */
async function account() {
  const db = drizzle(pool);
  const name = `consenter${++serial}`;
  const { id } = await user.create(db, {
    email: `${name}@example.com`,
    password: null,
    locale: "en",
    firstName: "Consent",
    lastName: "Example",
    ip: "unknown",
    ledger_username: name,
    ledger_password: "synthetic",
  });
  const { token } = await jwt.create(db, id);
  const auth = new AuthService(
    {
      user,
      jwt,
      oauthGrant: new OauthGrantPostgresModel(),
      emailToken: {
        findOne: async () => ({ userId: id }),
        findOneAndDelete: async () => ({ userId: id }),
        deleteByUserId: async () => undefined,
      },
      magicLinkToken: { deleteByUserId: async () => undefined },
    } as never,
    db,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    async () => false,
  );
  return {
    token,
    reset: () => auth.resetPassword("reset-token", "new-password"),
    grantCount: async () => {
      const { rows } = await pool.query(
        "SELECT count(*)::int AS n FROM oauth_adapter_storage WHERE model = 'Grant' AND split_part(payload->>'accountId', ':', 1) = $1",
        [id],
      );
      return rows[0].n as number;
    },
  };
}

/** The provider's cookies for one browser. */
class CookieJar {
  private jar = new Map<string, string>();

  absorb(res: Response): void {
    for (const raw of res.headers.getSetCookie()) {
      const [pair] = raw.split(";");
      const idx = pair.indexOf("=");
      const value = pair.slice(idx + 1).trim();
      if (value) this.jar.set(pair.slice(0, idx).trim(), value);
      else this.jar.delete(pair.slice(0, idx).trim());
    }
  }

  header(): string {
    return [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ");
  }
}

/** The native app asks to connect, and the browser reaches its consent page. */
async function authorize() {
  const jar = new CookieJar();
  const verifier = crypto.randomBytes(32).toString("base64url");
  const url = new URL(`${issuer}/api-gateway/oauth/auth`);
  for (const [key, value] of Object.entries({
    client_id: MOBILE_CLIENT_ID,
    response_type: "code",
    scope: SCOPE,
    redirect_uri: MOBILE_REDIRECT_URIS[0],
    code_challenge: crypto
      .createHash("sha256")
      .update(verifier)
      .digest("base64url"),
    code_challenge_method: "S256",
    state: "synthetic-state",
    prompt: "consent",
    resource: `${issuer}/v1`,
  })) {
    url.searchParams.set(key, value);
  }
  const res = await fetch(url, { redirect: "manual" });
  jar.absorb(res);
  const uid = new URL(res.headers.get("location")!).searchParams.get("uid")!;
  return { jar, uid, verifier };
}

type Authorization = Awaited<ReturnType<typeof authorize>>;

/** The signed-in person approves on the consent page. */
async function approve(flow: Authorization, token: string) {
  const res = await fetch(
    `${issuer}/api-gateway/oauth/interaction/${flow.uid}/login`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        cookie: flow.jar.header(),
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ scope: SCOPE }),
      redirect: "manual",
    },
  );
  flow.jar.absorb(res);
  return res;
}

/**
 * What the app holds once the browser follows the approval: the tokens its
 * code exchanges for and whether they refresh, or undefined when the provider
 * issues no code or the code buys nothing.
 */
async function connection(flow: Authorization, approval: Response) {
  const resumeAt = approval.headers.get("location");
  if (approval.status !== 303 || !resumeAt) return undefined;
  const resumed = await fetch(new URL(resumeAt, issuer), {
    headers: { cookie: flow.jar.header() },
    redirect: "manual",
  });
  const callback = resumed.headers.get("location");
  const code = callback ? new URL(callback).searchParams.get("code") : null;
  if (!code) return undefined;
  const exchange = await fetch(`${issuer}/api-gateway/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      code_verifier: flow.verifier,
      redirect_uri: MOBILE_REDIRECT_URIS[0],
      client_id: MOBILE_CLIENT_ID,
      resource: `${issuer}/v1`,
    }),
  });
  const tokens = (await exchange.json()) as Record<string, unknown>;
  if (typeof tokens.refresh_token !== "string") return undefined;
  const refresh = await fetch(`${issuer}/api-gateway/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: tokens.refresh_token,
      client_id: MOBILE_CLIENT_ID,
      resource: `${issuer}/v1`,
    }),
  });
  return { refreshes: refresh.ok };
}

it("connects the app when no reset is in flight", async () => {
  const a = await account();
  const flow = await authorize();

  const approval = await approve(flow, a.token);

  expect(approval.status).toBe(303);
  expect(await connection(flow, approval)).toEqual({ refreshes: true });
  expect(await a.grantCount()).toBe(1);
});

it("refuses a consent whose session a reset ended before it saved a grant", async () => {
  const a = await account();
  const flow = await authorize();
  signedIn.arm();
  const approval = approve(flow, a.token);
  // The consent has proved its session; the reset then ends it.
  await signedIn.reached;
  await a.reset();
  signedIn.resume();
  const res = await approval;

  expect(await connection(flow, res)).toBeUndefined();
  expect(await a.grantCount()).toBe(0);
  expect(res.status).toBe(401);
});

it("revokes the grant of a consent the reset waited for", async () => {
  const a = await account();
  const flow = await authorize();
  underLock.arm();
  const approval = approve(flow, a.token);
  await Promise.race([underLock.reached, approval]);

  const reset = a.reset();
  await someoneWaitsForALock();
  underLock.resume();
  const [res] = await Promise.all([approval, reset]);

  expect(res.status).toBe(303);
  expect(await connection(flow, res)).toBeUndefined();
  expect(await a.grantCount()).toBe(0);
});
