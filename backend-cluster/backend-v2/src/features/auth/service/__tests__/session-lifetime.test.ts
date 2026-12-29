import { randomUUID } from "crypto";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { createCache } from "cache-manager";
import { AuthService } from "../auth-service";
import { CliAuthService } from "../cli-auth-service";
import {
  CLI_SESSION_TTL_MINS,
  JwtPostgresModel,
} from "@/features/auth/data/jwt-model";
import { MagicLinkTokenRedisModel } from "@/features/auth/data/magic-link-token-model";
import { signJwt } from "@/features/auth/utils/jwt-crypto-utils";
import { resolveSessionIdentity, type Identity } from "@/server/api/identity";
import {
  AUTHORIZATION_ACTIONS,
  AuthorizationService,
  userResource,
} from "@/server/api/authorization";
import { ForbiddenError } from "@/shared/errors";

jest.mock("@/foundation/redis/redis-counter", () => ({
  incrementInWindow: jest.fn(async () => ({ count: 1, resetInMs: 60_000 })),
}));

const DAY_MS = 24 * 60 * 60 * 1000;
const DAY_MINS = 24 * 60;
const YEAR_MINS = 365 * DAY_MINS;
const START = new Date("2026-01-01T00:00:00.700Z").getTime();
const SECRET = "synthetic-session-lifetime-secret";

type Row = { id: string; userId: string; expireAt: Date };

/**
 * Only the stores are synthetic: minting, claims and identity are real. A
 * fixture handed another's `rows` is the same deployment restarted with a new
 * `AUTH_JWT_EXP_MINUTES`.
 */
function fixture(expMins = YEAR_MINS, rows = new Map<string, Row>()) {
  const dialect = new PgDialect();
  const firstParam = (condition: SQL) =>
    String(dialect.sqlToQuery(condition).params[0]);
  const db = {
    insert: () => ({
      values: (row: Row) => ({
        returning: async () => {
          rows.set(row.id, row);
          return [row];
        },
      }),
    }),
    select: () => ({
      from: () => ({
        where: (condition: SQL) => ({
          limit: async () => {
            const row = rows.get(firstParam(condition));
            return row ? [row] : [];
          },
        }),
      }),
    }),
    delete: () => ({
      where: (condition: SQL) => ({
        returning: async () => {
          const id = firstParam(condition);
          return rows.delete(id) ? [{ id }] : [];
        },
      }),
    }),
    transaction: async <T>(run: (tx: unknown) => Promise<T>) => run(db),
  };

  const jwt = new JwtPostgresModel({ secret: SECRET, expMins });
  const authorize = jest.fn();
  const pending = {
    id: "clis_1",
    status: "pending",
    createdAt: new Date(START).toISOString(),
  };
  const user = {
    getByIdForUpdate: async (_db: unknown, id: string) => ({ id }),
  };
  const auth = new AuthService(
    {
      jwt,
      user,
      magicLinkToken: new MagicLinkTokenRedisModel({ cache: createCache() }),
    } as any,
    db as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    async () => false,
  );
  const cliAuth = new CliAuthService(
    {
      jwt,
      user: user as any,
      cliAuthSession: { findByUserCode: async () => pending, authorize } as any,
    },
    db as any,
  );

  const identify = async (token: string): Promise<Identity> => {
    const identity = await resolveSessionIdentity(token, {
      db,
      models: { jwt },
    } as any);
    if (!identity) throw new Error("the token does not resolve");
    return identity;
  };
  const signInBrowser = async () =>
    (await jwt.create(db as any, "user-1")).token;
  /** The token the device ceremony hands the CLI. */
  const signInCli = async (): Promise<string> => {
    await cliAuth.authorizeSession(
      "BCDF-GHJK",
      await identify(await signInBrowser()),
    );
    return authorize.mock.calls.at(-1)[1];
  };
  /** A session token as minted before tokens said whether they are a CLI's. */
  const signInBeforeTheClaim = async (lifetimeMins: number) => {
    const now = Date.now();
    const row = {
      id: randomUUID(),
      userId: "user-1",
      expireAt: new Date(now + lifetimeMins * 60_000),
    };
    rows.set(row.id, row);
    return signJwt(
      {
        jti: row.id,
        sub: row.userId,
        exp: Math.floor(row.expireAt.getTime() / 1000),
        iat: Math.floor(now / 1000),
      },
      SECRET,
    );
  };
  return {
    rows,
    auth,
    cliAuth,
    authorize,
    identify,
    signInBrowser,
    signInCli,
    signInBeforeTheClaim,
  };
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"], now: START });
});
afterEach(() => jest.useRealTimers());

// A deployment may set AUTH_JWT_EXP_MINUTES to a month or less, down to the
// five minutes the test settings use, and a CLI sign-in is still one there.
describe.each([YEAR_MINS, 30 * DAY_MINS, 7 * DAY_MINS, 5])(
  "a CLI sign-in where sessions last %d minutes",
  (expMins) => {
    const lifeMs = Math.min(CLI_SESSION_TTL_MINS, expMins) * 60_000;

    it("keeps its original deadline through repeated refreshes", async () => {
      const { auth, identify, signInCli } = fixture(expMins);
      let token = await signInCli();
      const deadline = (await identify(token)).expiresAt!;
      expect(deadline).toBe(Math.floor((START + lifeMs) / 1000));

      for (const part of [0.1, 0.5, 0.99]) {
        jest.setSystemTime(START + part * lifeMs);
        const previous = token;
        const refreshed = await auth.refreshToken(
          await identify(previous),
          previous,
        );
        token = refreshed.token;

        expect((await identify(token)).expiresAt).toBe(deadline);
        expect(refreshed.expireAt.getTime()).toBe(deadline * 1000);
        await expect(identify(previous)).rejects.toThrow("does not resolve");
      }
    });

    it("cannot create a one-time sign-in token, before or after a refresh", async () => {
      const { auth, identify, signInCli } = fixture(expMins);
      const token = await signInCli();
      await expect(
        auth.createOneTimeToken(await identify(token)),
      ).rejects.toThrow(ForbiddenError);

      jest.setSystemTime(START + lifeMs / 3);
      const refreshed = await auth.refreshToken(await identify(token), token);
      await expect(
        auth.createOneTimeToken(await identify(refreshed.token)),
      ).rejects.toThrow(ForbiddenError);
    });

    it("cannot approve another CLI sign-in", async () => {
      const { cliAuth, authorize, identify, signInCli } = fixture(expMins);
      const identity = await identify(await signInCli());
      authorize.mockClear();

      await expect(
        cliAuth.authorizeSession("BCDF-GHJK", identity),
      ).rejects.toThrow(ForbiddenError);
      expect(authorize).not.toHaveBeenCalled();
    });
  },
);

it("a CLI sign-in stays refused an SSH key through a refresh, a browser one does not", async () => {
  const { auth, identify, signInBrowser, signInCli } = fixture();
  const mayAddKey = async (token: string) =>
    (
      await new AuthorizationService({ check: async () => true }).authorize({
        principal: await identify(token),
        action: AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_CREATE,
        resource: userResource("user-1"),
      })
    ).allowed;

  const cli = await signInCli();
  expect(await mayAddKey(cli)).toBe(false);
  const refreshed = await auth.refreshToken(await identify(cli), cli);
  expect(await mayAddKey(refreshed.token)).toBe(false);

  expect(await mayAddKey(await signInBrowser())).toBe(true);
});

// The last two are deployments that set AUTH_JWT_EXP_MINUTES: a browser session
// no longer than a CLI sign-in must not be mistaken for one.
describe.each([365, 30, 7])("a browser session of %d days", (days) => {
  it("renews in full and may create tokens and approve CLI sign-ins", async () => {
    const { auth, identify, signInBrowser, signInCli } = fixture(
      days * 24 * 60,
    );
    const token = await signInBrowser();
    jest.setSystemTime(START + 5 * DAY_MS);

    const refreshed = await auth.refreshToken(await identify(token), token);
    expect(refreshed.expireAt.getTime()).toBe(START + (5 + days) * DAY_MS);

    const link = await auth.createOneTimeToken(await identify(refreshed.token));
    const signedIn = await auth.signInWithMagicLinkToken({ token: link.id });
    expect(signedIn.expireAt.getTime()).toBe(START + (5 + days) * DAY_MS);

    await expect(signInCli()).resolves.toEqual(expect.any(String));
  });
});

// Raising the configured life must not turn the browser sessions already out
// into CLI ones, nor lowering it turn CLI sign-ins into browser ones.
describe("after AUTH_JWT_EXP_MINUTES changes", () => {
  it("a browser session minted for 7 days is still one where sessions last a year", async () => {
    const before = fixture(7 * DAY_MINS);
    const token = await before.signInBrowser();
    const after = fixture(YEAR_MINS, before.rows);
    jest.setSystemTime(START + DAY_MS);

    await expect(
      after.auth.createOneTimeToken(await after.identify(token)),
    ).resolves.toEqual(expect.objectContaining({ id: expect.any(String) }));
    const refreshed = await after.auth.refreshToken(
      await after.identify(token),
      token,
    );
    expect(refreshed.expireAt.getTime()).toBe(START + 366 * DAY_MS);
  });

  it("a CLI sign-in minted where sessions last a year is still one where they last 7 days", async () => {
    const before = fixture(YEAR_MINS);
    const token = await before.signInCli();
    const after = fixture(7 * DAY_MINS, before.rows);

    await expect(
      after.auth.createOneTimeToken(await after.identify(token)),
    ).rejects.toThrow(ForbiddenError);
    // Its replacement is a CLI sign-in too, living no longer than 7 days.
    jest.setSystemTime(START + DAY_MS);
    const refreshed = await after.auth.refreshToken(
      await after.identify(token),
      token,
    );
    expect(refreshed.expireAt.getTime()).toBe(START + 8 * DAY_MS);
    await expect(
      after.auth.createOneTimeToken(await after.identify(refreshed.token)),
    ).rejects.toThrow(ForbiddenError);
  });
});

// Until they have all expired, tokens minted before the `cli` claim are told
// apart by their life, and a CLI one's replacement carries the claim.
describe("a session token minted before the claim", () => {
  it("is a CLI sign-in when it lives a month where browsers get a year", async () => {
    const { auth, identify, signInBeforeTheClaim } = fixture();
    const token = await signInBeforeTheClaim(CLI_SESSION_TTL_MINS);
    await expect(
      auth.createOneTimeToken(await identify(token)),
    ).rejects.toThrow(ForbiddenError);

    jest.setSystemTime(START + DAY_MS);
    const refreshed = await auth.refreshToken(await identify(token), token);
    const replacement = await identify(refreshed.token);
    expect(replacement.cli).toBe(true);
    expect(replacement.expiresAt).toBe(
      Math.floor((START + 30 * DAY_MS) / 1000),
    );
  });

  it("is a browser session when it lives what browsers get", async () => {
    const { auth, identify, signInBeforeTheClaim } = fixture();
    const token = await signInBeforeTheClaim(YEAR_MINS);

    await expect(
      auth.createOneTimeToken(await identify(token)),
    ).resolves.toEqual(expect.objectContaining({ id: expect.any(String) }));
    const refreshed = await auth.refreshToken(await identify(token), token);
    expect((await identify(refreshed.token)).cli).toBe(false);
  });

  it("is a browser session when its claims were stamped a second apart", () => {
    const jwt = new JwtPostgresModel({ secret: "s", expMins: 7 * DAY_MINS });
    const lifetime = 7 * 24 * 60 * 60;

    expect(jwt.isCliSession({ issuedAt: 1, expiresAt: lifetime })).toBe(false);
  });
});
