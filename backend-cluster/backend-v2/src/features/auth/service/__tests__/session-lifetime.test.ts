import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { createCache } from "cache-manager";
import { AuthService } from "../auth-service";
import { CliAuthService } from "../cli-auth-service";
import { JwtPostgresModel } from "@/features/auth/data/jwt-model";
import { MagicLinkTokenRedisModel } from "@/features/auth/data/magic-link-token-model";
import { resolveSessionIdentity, type Identity } from "@/server/api/identity";
import { ForbiddenError } from "@/shared/errors";

jest.mock("@/foundation/redis/redis-counter", () => ({
  incrementInWindow: jest.fn(async () => ({ count: 1, resetInMs: 60_000 })),
}));

const DAY_MS = 24 * 60 * 60 * 1000;
const YEAR_MINS = 365 * 24 * 60;
const START = new Date("2026-01-01T00:00:00.700Z").getTime();

type Row = { id: string; userId: string; expireAt: Date };

/** Only the stores are synthetic: minting, claims and identity are real. */
function fixture(expMins = YEAR_MINS) {
  const rows = new Map<string, Row>();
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

  const jwt = new JwtPostgresModel({
    secret: "synthetic-session-lifetime-secret",
    expMins,
  });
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
  return { auth, cliAuth, authorize, identify, signInBrowser, signInCli };
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate"], now: START });
});
afterEach(() => jest.useRealTimers());

describe("a CLI sign-in", () => {
  it("keeps its original deadline through repeated refreshes", async () => {
    const { auth, identify, signInCli } = fixture();
    let token = await signInCli();
    const deadline = (await identify(token)).expiresAt!;
    expect(deadline).toBe(Math.floor((START + 30 * DAY_MS) / 1000));

    for (const day of [1, 20, 29.9]) {
      jest.setSystemTime(START + day * DAY_MS);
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
    const { auth, identify, signInCli } = fixture();
    const token = await signInCli();
    await expect(
      auth.createOneTimeToken(await identify(token)),
    ).rejects.toThrow(ForbiddenError);

    jest.setSystemTime(START + 10 * DAY_MS);
    const refreshed = await auth.refreshToken(await identify(token), token);
    await expect(
      auth.createOneTimeToken(await identify(refreshed.token)),
    ).rejects.toThrow(ForbiddenError);
  });

  it("cannot approve another CLI sign-in", async () => {
    const { cliAuth, authorize, identify, signInCli } = fixture();
    const identity = await identify(await signInCli());
    authorize.mockClear();

    await expect(
      cliAuth.authorizeSession("BCDF-GHJK", identity),
    ).rejects.toThrow(ForbiddenError);
    expect(authorize).not.toHaveBeenCalled();
  });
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

it("a browser session whose claims were stamped a second apart is still a browser session", () => {
  const jwt = new JwtPostgresModel({ secret: "s", expMins: 7 * 24 * 60 });
  const lifetime = 7 * 24 * 60 * 60;

  expect(jwt.isCliSession({ issuedAt: 1, expiresAt: lifetime })).toBe(false);
});
