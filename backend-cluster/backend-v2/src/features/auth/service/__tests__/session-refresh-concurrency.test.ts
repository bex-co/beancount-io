import "reflect-metadata";
import http from "node:http";
import type { AddressInfo } from "node:net";
import Router from "@koa/router";
import { createCache } from "cache-manager";
import Koa from "koa";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import {
  fakeRedisAdmission as mockFakeRedisAdmission,
  fakeRedisAdmissionState,
  fakeRedisCounter as mockFakeRedisCounter,
  fakeRedisCounterState,
} from "@/foundation/redis/__tests__/fake-redis-counter";
import { CliAuthSessionRedisModel } from "@/features/auth/data/cli-auth-session-model/redis-impl";
import { MagicLinkTokenRedisModel } from "@/features/auth/data/magic-link-token-model";
import { signJwt, verifyJwt } from "@/features/auth/utils/jwt-crypto-utils";
import { setV1CompatRedirectRoutes } from "@/features/v1-compat/api/redirect-handler";
import type { Identity } from "@/server/api/identity";
import { restErrorMiddleware } from "@/server/rest/error-middleware";
import { BadUserInputError, UnauthenticatedError } from "@/shared/errors";
import { AuthService } from "../auth-service";
import { CliAuthService } from "../cli-auth-service";

jest.mock("@/foundation/redis/redis-admission", () => mockFakeRedisAdmission);
jest.mock("@/foundation/redis/redis-counter", () => mockFakeRedisCounter);

// A password reset ends every session. A refresh, a one-time sign-in, a
// one-time link (the legacy editor redirect's included) or a CLI approval that
// races it must not leave a credential behind, and a refreshed token is spent
// once.

function latch() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/** A pause the next call to one model method stops at, once. */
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

type Tx = { inserted: string[]; deleted: Set<string>; release?: () => void };

/**
 * Session rows and the user row with PostgreSQL's READ COMMITTED behaviour:
 * each statement sees what had committed when it ran, a write lands at
 * commit, and `SELECT … FOR UPDATE` and `UPDATE` queue on one row lock.
 */
function createStore() {
  const userId = "user_refresh_race";
  const secret = "synthetic-refresh-race-signing-secret";
  const sessions = new Set<string>();
  let serial = 0;
  let queue = Promise.resolve();
  const atVerify = checkpoint();
  const atUserRead = checkpoint();
  const atInsert = checkpoint();
  const atLinkMint = checkpoint();
  const resetWaitingForLock = latch();

  async function lockUser(tx: Tx): Promise<void> {
    if (tx.release) return;
    const held = latch();
    const previous = queue;
    queue = held.promise;
    await previous;
    tx.release = held.open;
  }

  const db = {
    async transaction<T>(run: (tx: Tx) => Promise<T>): Promise<T> {
      const tx: Tx = { inserted: [], deleted: new Set() };
      try {
        const result = await run(tx);
        for (const id of tx.deleted) sessions.delete(id);
        for (const id of tx.inserted) sessions.add(id);
        return result;
      } finally {
        tx.release?.();
      }
    },
  };
  const inTx = (executor: unknown): Tx | undefined =>
    executor === db ? undefined : (executor as Tx);

  const account = {
    id: userId,
    email: "refresh-race@example.com",
    ledger_username: "kestrel",
    isBlocked: false,
  };
  const user = {
    getById: async () => {
      await atUserRead.pass();
      return account;
    },
    getByIdForUpdate: async (tx: Tx) => {
      await atUserRead.pass();
      await lockUser(tx);
      return account;
    },
    updatePassword: async (tx: Tx) => {
      resetWaitingForLock.open();
      await lockUser(tx);
    },
  };
  const jwt = {
    isCliSession: () => false,
    // Reads the committed row, then returns: `atVerify` pauses after the read.
    async verify(_executor: unknown, token: string) {
      const claims = await verifyJwt(token, secret);
      if (!claims || !sessions.has(claims.jti)) return null;
      await atVerify.pass();
      return {
        userId: claims.sub,
        tokenId: claims.jti,
        issuedAt: claims.iat,
        expiresAt: claims.exp,
      };
    },
    async create(executor: unknown, id: string) {
      await atInsert.pass();
      const jti = `session-${++serial}`;
      const now = Math.floor(Date.now() / 1000);
      const token = await signJwt(
        { jti, sub: id, iat: now, exp: now + 3600 },
        secret,
      );
      const tx = inTx(executor);
      if (tx) tx.inserted.push(jti);
      else sessions.add(jti);
      return { token, expireAt: new Date((now + 3600) * 1000) };
    },
    async revoke(executor: unknown, token: string): Promise<boolean> {
      const claims = await verifyJwt(token, secret);
      const tx = inTx(executor);
      if (!claims || !tx) return false;
      const visible =
        (sessions.has(claims.jti) && !tx.deleted.has(claims.jti)) ||
        tx.inserted.includes(claims.jti);
      if (visible) tx.deleted.add(claims.jti);
      return visible;
    },
    async exists(tx: Tx, tokenId: string): Promise<boolean> {
      return (
        (sessions.has(tokenId) && !tx.deleted.has(tokenId)) ||
        tx.inserted.includes(tokenId)
      );
    },
    // Deletes the rows committed when the statement runs, not ones that
    // commit after it.
    async deleteByUserId(tx: Tx) {
      for (const id of sessions) tx.deleted.add(id);
      tx.inserted = [];
    },
  };
  const magicLinkToken = new MagicLinkTokenRedisModel({ cache: createCache() });
  const regenerateToken = magicLinkToken.regenerateToken.bind(magicLinkToken);
  magicLinkToken.regenerateToken = async (id, expMins) => {
    await atLinkMint.pass();
    return regenerateToken(id, expMins);
  };
  const service = new AuthService(
    {
      user,
      jwt,
      magicLinkToken,
      emailToken: {
        findOne: async () => ({ userId }),
        findOneAndDelete: async () => ({ userId }),
        deleteByUserId: async () => undefined,
      },
      oauthGrant: { revokeAllForUser: async () => undefined },
    } as never,
    db as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    async () => false,
  );

  const cliAuth = new CliAuthService(
    {
      user,
      jwt,
      cliAuthSession: new CliAuthSessionRedisModel({ cache: createCache() }),
    } as never,
    db as never,
  );

  const identity: Identity = { userId, method: "session", scopes: new Set() };
  return {
    service,
    cliAuth,
    identity,
    /**
     * The layers the legacy editor redirect reads, with every model it could
     * mint through, so a mint that skipped the service fails on the race.
     */
    layers: {
      database: { db, models: { user, jwt, magicLinkToken } },
      services: { auth: service },
    } as unknown as AppLayers,
    atVerify,
    atUserRead,
    atInsert,
    atLinkMint,
    resetWaitingForLock,
    sessions,
    signIn: () => jwt.create(db, userId).then(({ token }) => token),
    /** The identity a request presenting `token` resolves to. */
    async presenting(token: string): Promise<Identity> {
      const claims = await verifyJwt(token, secret);
      return { ...identity, tokenId: claims?.jti };
    },
    reset: () => service.resetPassword("reset-token", "new-password"),
    async live(token: string): Promise<boolean> {
      const claims = await verifyJwt(token, secret);
      return claims !== null && sessions.has(claims.jti);
    },
  };
}

const settled = <T>(promise: Promise<T>) =>
  promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );

/** Let every ready continuation run, so a waiter that could proceed has. */
const drain = () => new Promise<void>((resolve) => setImmediate(resolve));

beforeEach(() => {
  fakeRedisAdmissionState.reset();
  fakeRedisCounterState.reset();
});

describe("refreshToken", () => {
  it("spends a token once when two refreshes of it race", async () => {
    const store = createStore();
    const token = await store.signIn();

    const outcomes = await Promise.all([
      settled(store.service.refreshToken(store.identity, token)),
      settled(store.service.refreshToken(store.identity, token)),
    ]);

    const won = outcomes.flatMap((o) => ("value" in o ? [o.value] : []));
    expect(won).toHaveLength(1);
    expect(outcomes).toContainEqual({
      error: expect.any(UnauthenticatedError),
    });
    expect(await store.live(token)).toBe(false);
    expect(await store.live(won[0].token)).toBe(true);
    expect(store.sessions.size).toBe(1);
  });

  it("refuses a token a reset ended while the refresh was in flight", async () => {
    const store = createStore();
    const token = await store.signIn();
    store.atUserRead.arm();
    const refresh = settled(store.service.refreshToken(store.identity, token));
    await store.atUserRead.reached;

    await store.reset();
    store.atUserRead.resume();

    expect(await refresh).toEqual({ error: expect.any(UnauthenticatedError) });
    expect(store.sessions.size).toBe(0);
  });

  it("makes a reset wait for a refresh, then ends the session it issued", async () => {
    const store = createStore();
    const token = await store.signIn();
    store.atInsert.arm();
    const refresh = store.service.refreshToken(store.identity, token);
    await store.atInsert.reached;
    const reset = store.reset();
    await store.resetWaitingForLock.promise;
    await drain();

    store.atInsert.resume();
    const [refreshed] = await Promise.all([refresh, reset]);

    expect(await store.live(refreshed.token)).toBe(false);
    expect(store.sessions.size).toBe(0);
  });
});

describe("signInWithMagicLinkToken", () => {
  it("refuses a link a reset purged while the sign-in was in flight", async () => {
    const store = createStore();
    const link = await store.service.createOneTimeToken(
      await store.presenting(await store.signIn()),
    );
    store.atUserRead.arm();
    const signIn = settled(
      store.service.signInWithMagicLinkToken({ token: link.id }),
    );
    await store.atUserRead.reached;

    await store.reset();
    store.atUserRead.resume();

    expect(await signIn).toEqual({ error: expect.any(BadUserInputError) });
    expect(store.sessions.size).toBe(0);
  });

  it("makes a reset wait for a sign-in, then ends the session it issued", async () => {
    const store = createStore();
    const link = await store.service.createOneTimeToken(
      await store.presenting(await store.signIn()),
    );
    store.atInsert.arm();
    const signIn = store.service.signInWithMagicLinkToken({ token: link.id });
    await store.atInsert.reached;
    const reset = store.reset();
    await store.resetWaitingForLock.promise;
    await drain();

    store.atInsert.resume();
    const [session] = await Promise.all([signIn, reset]);

    expect(await store.live(session.token)).toBe(false);
    expect(store.sessions.size).toBe(0);
  });
});

describe("createOneTimeToken", () => {
  it("refuses a session a reset ended while the request was in flight", async () => {
    const store = createStore();
    const browser = await store.presenting(await store.signIn());
    store.atUserRead.arm();
    const create = settled(store.service.createOneTimeToken(browser));
    await store.atUserRead.reached;

    await store.reset();
    store.atUserRead.resume();

    expect(await create).toEqual({ error: expect.any(UnauthenticatedError) });
    expect(store.sessions.size).toBe(0);
  });

  it("makes a reset wait for the link, then purges it", async () => {
    const store = createStore();
    const browser = await store.presenting(await store.signIn());
    store.atLinkMint.arm();
    const create = store.service.createOneTimeToken(browser);
    await store.atLinkMint.reached;
    const reset = store.reset();
    await store.resetWaitingForLock.promise;
    await drain();

    store.atLinkMint.resume();
    const [link] = await Promise.all([create, reset]);

    await expect(
      store.service.signInWithMagicLinkToken({ token: link.id }),
    ).rejects.toBeInstanceOf(BadUserInputError);
    expect(store.sessions.size).toBe(0);
  });
});

/** `GET /ledger/editor/` as an old mobile build sends it, served over `layers`. */
async function openEditor(layers: AppLayers, token: string): Promise<Response> {
  const router = new Router();
  router.use(restErrorMiddleware());
  setV1CompatRedirectRoutes(router, layers, {
    dashboard: { url: "https://dashboard.example.test" },
  } as AppConfig);
  const app = new Koa();
  app.use(router.routes());
  const server = http.createServer(app.callback());
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    const { port } = server.address() as AddressInfo;
    return await fetch(`http://127.0.0.1:${port}/ledger/editor/`, {
      headers: { authorization: `Bearer ${token}` },
      redirect: "manual",
    });
  } finally {
    await new Promise((done) => server.close(done));
  }
}

describe("the legacy editor redirect (GET /ledger/editor/)", () => {
  it("refuses a session a reset ended between the verify and the mint", async () => {
    const store = createStore();
    const token = await store.signIn();
    store.atVerify.arm();
    const response = openEditor(store.layers, token);
    await store.atVerify.reached;

    await store.reset();
    store.atVerify.resume();

    const { status, headers } = await response;
    expect(status).toBe(401);
    expect(headers.get("location")).toBeNull();
    expect(store.sessions.size).toBe(0);
  });

  it("makes a reset wait for the link, then purges it", async () => {
    const store = createStore();
    const token = await store.signIn();
    store.atLinkMint.arm();
    const response = openEditor(store.layers, token);
    await store.atLinkMint.reached;
    const reset = store.reset();
    await store.resetWaitingForLock.promise;
    await drain();

    store.atLinkMint.resume();
    const [{ status, headers }] = await Promise.all([response, reset]);

    // Still the redirect old mobile builds follow, but to a link already gone.
    expect(status).toBe(302);
    const callback = new URL(headers.get("location") ?? "");
    expect(callback.pathname).toBe("/auth/callback");
    const link = callback.searchParams.get("oneTimeToken");
    expect(link).toEqual(expect.any(String));
    await expect(
      store.service.signInWithMagicLinkToken({ token: link ?? "" }),
    ).rejects.toBeInstanceOf(BadUserInputError);
    expect(store.sessions.size).toBe(0);
  });
});

describe("CLI approval (authorizeSession)", () => {
  async function pendingLogin(store: ReturnType<typeof createStore>) {
    return store.cliAuth.createSession({ name: "bea" });
  }

  it("refuses a session a reset ended while the approval was in flight", async () => {
    const store = createStore();
    const browser = await store.presenting(await store.signIn());
    const login = await pendingLogin(store);
    store.atUserRead.arm();
    const approve = settled(
      store.cliAuth.authorizeSession(login.userCode, browser),
    );
    await store.atUserRead.reached;

    await store.reset();
    store.atUserRead.resume();

    expect(await approve).toEqual({ error: expect.any(UnauthenticatedError) });
    expect(await store.cliAuth.getSessionStatus(login.deviceCode)).toBe(
      "pending",
    );
    expect(store.sessions.size).toBe(0);
  });

  it("makes a reset wait for the approval, then ends the CLI's token", async () => {
    const store = createStore();
    const browser = await store.presenting(await store.signIn());
    const login = await pendingLogin(store);
    store.atInsert.arm();
    const approve = store.cliAuth.authorizeSession(login.userCode, browser);
    await store.atInsert.reached;
    const reset = store.reset();
    await store.resetWaitingForLock.promise;
    await drain();

    store.atInsert.resume();
    await Promise.all([approve, reset]);

    const { token } = await store.cliAuth.consumeSession(login.deviceCode);
    expect(await store.live(token)).toBe(false);
    expect(store.sessions.size).toBe(0);
  });

  it("mints one CLI token when two approvals of one login race", async () => {
    const store = createStore();
    const browser = await store.presenting(await store.signIn());
    const login = await pendingLogin(store);

    const outcomes = await Promise.all([
      settled(store.cliAuth.authorizeSession(login.userCode, browser)),
      settled(store.cliAuth.authorizeSession(login.userCode, browser)),
    ]);

    expect(outcomes).toContainEqual({ value: undefined });
    expect(outcomes).toContainEqual({ error: expect.any(BadUserInputError) });
    const { token } = await store.cliAuth.consumeSession(login.deviceCode);
    expect(await store.live(token)).toBe(true);
    // The approving browser session and the CLI's.
    expect(store.sessions.size).toBe(2);
  });
});
