import "reflect-metadata";
import {
  fakeRedisDriver as mockFakeRedisDriver,
  fakeRedisDriverState,
} from "@/foundation/redis/__tests__/fake-redis-driver";

jest.mock("@keyv/redis", () => mockFakeRedisDriver);

import { createCache } from "cache-manager";
import { AuthService } from "../auth-service";
import { MagicLinkTokenRedisModel } from "@/features/auth/data/magic-link-token-model";
import {
  closeRedisCache,
  createRedisCache,
} from "@/foundation/redis/redis-utils";
import type { Identity } from "@/server/api/identity";
import { BadUserInputError, UnauthenticatedError } from "@/shared/errors";
import { PasswordPolicyError } from "@/features/auth/utils/password-policy";
import type { IsPwnedPassword } from "@/features/auth/operations/is-pwned-password";

// A password reset ends every session and OAuth grant the old password issued
// (w0/m4). Before, it changed the password and left year-long sessions and
// refresh tokens working, so a reset could not evict someone who held one.

type Session = { token: string; userId: string };
type Grant = { id: string; userId: string };

/**
 * A session store and a database whose transaction commits only when its
 * callback succeeds, so a failure part-way through leaves the store untouched.
 */
function createStore(cache = createCache()) {
  let committed: Session[] = [];
  let grants: Grant[] = [
    { id: "mobile", userId: "user-1" },
    { id: "connector", userId: "user-1" },
    { id: "theirs", userId: "user-2" },
  ];
  let passwords = new Map<string, string>([["user-1", "old-password"]]);
  let next = 0;

  const db = {
    async transaction<T>(run: (tx: unknown) => Promise<T>): Promise<T> {
      const tx = {
        sessions: [...committed],
        grants: [...grants],
        passwords: new Map(passwords),
      };
      const result = await run(tx);
      committed = tx.sessions;
      grants = tx.grants;
      passwords = tx.passwords;
      return result;
    },
  };
  type Tx = {
    sessions: Session[];
    grants: Grant[];
    passwords: Map<string, string>;
  };
  // The service hands the models only the transaction.
  const live = (tx: unknown) => tx as Tx;

  const jwt = {
    isCliSession: () => false,
    create: jest.fn(async (db: unknown, userId: string) => {
      const session = { token: `jwt-${++next}`, userId };
      // Inside a transaction the session commits with it.
      const tx = db as Partial<Tx> | null;
      if (tx?.sessions) tx.sessions.push(session);
      else committed = [...committed, session];
      return { token: session.token, expireAt: "later" };
    }),
    // A session's row id is its token here.
    exists: jest.fn(async (db: unknown, tokenId: string) =>
      live(db).sessions.some((session) => session.token === tokenId),
    ),
    deleteByUserId: jest.fn(async (db: unknown, userId: string) => {
      const tx = live(db);
      tx.sessions = tx.sessions.filter((s) => s.userId !== userId);
    }),
  };
  /** A browser session that has just signed in. */
  const browser = async (userId: string): Promise<Identity> => ({
    userId,
    method: "session",
    scopes: new Set(),
    tokenId: (await jwt.create(null, userId)).token,
  });
  const oauthGrant = {
    revokeAllForUser: jest.fn(async (db: unknown, userId: string) => {
      const tx = live(db);
      tx.grants = tx.grants.filter((g) => g.userId !== userId);
    }),
  };
  const account = async (_db: unknown, id: string) => ({
    id,
    email: `${id}@example.com`,
    ledger_username: "kestrel",
  });
  const user = {
    getById: jest.fn(account),
    getByIdForUpdate: jest.fn(account),
    updatePassword: jest.fn(
      async (db: unknown, userId: string, password: string) => {
        live(db).passwords.set(userId, password);
      },
    ),
  };
  const emailToken = {
    deleteByUserId: jest.fn(async (_userId: string) => undefined),
    findOne: jest.fn(async (token: string) =>
      token === "reset-token" ? { userId: "user-1" } : null,
    ),
    findOneAndDelete: jest.fn(
      async () => ({ userId: "user-1" }) as { userId: string } | null,
    ),
  };
  // The real model over an in-memory store, so a purged link truly cannot redeem.
  const magicLinkToken = new MagicLinkTokenRedisModel({ cache });
  const isPwnedPassword = jest.fn<ReturnType<IsPwnedPassword>, [string]>(
    async () => false,
  );

  const service = new AuthService(
    { user, jwt, oauthGrant, emailToken, magicLinkToken } as any,
    db as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    isPwnedPassword,
  );
  const verifies = (token: string) =>
    committed.some((session) => session.token === token);
  const passwordOf = (userId: string) => passwords.get(userId);
  const grantsOf = (userId: string) =>
    grants.filter((g) => g.userId === userId).map((g) => g.id);
  return {
    service,
    browser,
    jwt,
    oauthGrant,
    user,
    emailToken,
    magicLinkToken,
    isPwnedPassword,
    verifies,
    passwordOf,
    grantsOf,
  };
}

describe("resetPassword", () => {
  it("ends every session issued before the reset", async () => {
    const { service, jwt, verifies, passwordOf } = createStore();
    const { token: browser } = await jwt.create(null, "user-1");
    const { token: cli } = await jwt.create(null, "user-1");

    await service.resetPassword("reset-token", "new-password");

    expect(verifies(browser)).toBe(false);
    expect(verifies(cli)).toBe(false);
    expect(passwordOf("user-1")).toBe("new-password");
  });

  it("revokes every OAuth grant the user holds", async () => {
    const { service, grantsOf } = createStore();

    await service.resetPassword("reset-token", "new-password");

    expect(grantsOf("user-1")).toEqual([]);
  });

  it("leaves other users' sessions and grants alone", async () => {
    const { service, jwt, verifies, grantsOf } = createStore();
    const { token: someoneElse } = await jwt.create(null, "user-2");

    await service.resetPassword("reset-token", "new-password");

    expect(verifies(someoneElse)).toBe(true);
    expect(grantsOf("user-2")).toEqual(["theirs"]);
  });

  it("lets a session made after the reset verify", async () => {
    const { service, jwt, verifies } = createStore();

    await service.resetPassword("reset-token", "new-password");
    const { token: fresh } = await jwt.create(null, "user-1");

    expect(verifies(fresh)).toBe(true);
  });

  it("revokes nothing when the password update fails", async () => {
    const { service, jwt, user, emailToken, verifies, passwordOf, grantsOf } =
      createStore();
    const { token: browser } = await jwt.create(null, "user-1");
    user.updatePassword.mockRejectedValueOnce(new Error("database down"));

    await expect(
      service.resetPassword("reset-token", "new-password"),
    ).rejects.toThrow("database down");

    expect(verifies(browser)).toBe(true);
    expect(passwordOf("user-1")).toBe("old-password");
    expect(grantsOf("user-1")).toEqual(["mobile", "connector"]);
    // The token is still consumed first, so it cannot be replayed.
    expect(emailToken.findOneAndDelete).toHaveBeenCalledWith("reset-token");
  });

  it("keeps the old password and sessions when grant revocation fails", async () => {
    const { service, jwt, oauthGrant, verifies, passwordOf, grantsOf } =
      createStore();
    const { token: browser } = await jwt.create(null, "user-1");
    oauthGrant.revokeAllForUser.mockRejectedValueOnce(new Error("timeout"));

    await expect(
      service.resetPassword("reset-token", "new-password"),
    ).rejects.toThrow("timeout");

    // All or nothing: a reset never reports success with a grant left behind.
    expect(verifies(browser)).toBe(true);
    expect(passwordOf("user-1")).toBe("old-password");
    expect(grantsOf("user-1")).toEqual(["mobile", "connector"]);
  });

  it("refuses a one-time sign-in link minted before the reset", async () => {
    const { service, browser } = createStore();
    const { id: pending } = await service.createOneTimeToken(
      await browser("user-1"),
    );

    await service.resetPassword("reset-token", "new-password");

    await expect(
      service.signInWithMagicLinkToken({ token: pending }),
    ).rejects.toBeInstanceOf(BadUserInputError);
  });

  it("lets a link minted after the reset, or another user's link, sign in", async () => {
    const { service, browser, verifies } = createStore();
    const { id: theirs } = await service.createOneTimeToken(
      await browser("user-2"),
    );

    await service.resetPassword("reset-token", "new-password");
    const { id: fresh } = await service.createOneTimeToken(
      await browser("user-1"),
    );

    const mine = await service.signInWithMagicLinkToken({ token: fresh });
    const other = await service.signInWithMagicLinkToken({ token: theirs });
    expect(verifies(mine.token)).toBe(true);
    expect(verifies(other.token)).toBe(true);
  });

  it("refuses a one-time sign-in link to a session the reset ended", async () => {
    const { service, browser } = createStore();
    const signedIn = await browser("user-1");

    await service.resetPassword("reset-token", "new-password");

    await expect(service.createOneTimeToken(signedIn)).rejects.toBeInstanceOf(
      UnauthenticatedError,
    );
  });

  it("keeps the password when pending sign-in links could not be purged", async () => {
    const { service, magicLinkToken, passwordOf } = createStore();
    jest
      .spyOn(magicLinkToken, "deleteByUserId")
      .mockRejectedValueOnce(new Error("synthetic unavailable storage"));

    await expect(
      service.resetPassword("reset-token", "new-password"),
    ).rejects.toThrow();

    expect(passwordOf("user-1")).toBe("old-password");
  });

  it("changes nothing when Redis cannot be read", async () => {
    fakeRedisDriverState.reset();
    const { service, jwt, verifies, passwordOf, grantsOf } = createStore(
      await createRedisCache("redis://synthetic"),
    );
    const { token: browser } = await jwt.create(null, "user-1");

    fakeRedisDriverState.down = true;
    try {
      await expect(
        service.resetPassword("reset-token", "new-password"),
      ).rejects.toThrow("offline");
    } finally {
      await closeRedisCache();
    }

    expect(verifies(browser)).toBe(true);
    expect(passwordOf("user-1")).toBe("old-password");
    expect(grantsOf("user-1")).toEqual(["mobile", "connector"]);
  });

  it("revokes nothing for an unknown reset token", async () => {
    const { service, jwt, verifies, grantsOf } = createStore();
    const { token: browser } = await jwt.create(null, "user-1");

    await expect(
      service.resetPassword("not-a-token", "new-password"),
    ).rejects.toBeInstanceOf(BadUserInputError);

    expect(verifies(browser)).toBe(true);
    expect(grantsOf("user-1")).toEqual(["mobile", "connector"]);
  });
});

// New passwords are held to the Kratos-style policy (password-policy.ts); a
// refusal leaves the link usable so the user can pick another.
describe("resetPassword password policy", () => {
  const refusedFor = (passwordPolicy: string) => ({
    metadata: { field: "password", passwordPolicy },
  });

  it("refuses a breached password and keeps the token for a retry", async () => {
    const { service, emailToken, user, isPwnedPassword, passwordOf } =
      createStore();
    isPwnedPassword.mockResolvedValueOnce(true);

    const refusal = service.resetPassword("reset-token", "password1");
    await expect(refusal).rejects.toBeInstanceOf(PasswordPolicyError);
    await expect(refusal).rejects.toMatchObject(refusedFor("BREACHED"));
    expect(emailToken.findOneAndDelete).not.toHaveBeenCalled();
    expect(user.updatePassword).not.toHaveBeenCalled();

    await service.resetPassword("reset-token", "plinth-orbit-mangle");
    expect(passwordOf("user-1")).toBe("plinth-orbit-mangle");
  });

  it.each([
    ["User-1@Example", "TOO_SIMILAR"], // the email
    ["kestrel2024", "TOO_SIMILAR"], // the username
    ["short1!", "MIN_LENGTH"],
    ["x".repeat(73), "MAX_LENGTH"],
  ])("refuses %j as %s without a breach lookup", async (password, rule) => {
    const { service, isPwnedPassword } = createStore();

    await expect(
      service.resetPassword("reset-token", password),
    ).rejects.toMatchObject(refusedFor(rule));
    expect(isPwnedPassword).not.toHaveBeenCalled();
  });
});

it("does not change a password when another request already spent its token", async () => {
  const { service, emailToken, user, jwt } = createStore();
  emailToken.findOneAndDelete.mockResolvedValueOnce(null);
  await expect(
    service.resetPassword("reset-token", "acceptable-new-secret"),
  ).rejects.toBeInstanceOf(BadUserInputError);
  expect(user.updatePassword).not.toHaveBeenCalled();
  expect(jwt.deleteByUserId).not.toHaveBeenCalled();
});

it("revokes sibling reset links before committing the new password", async () => {
  const { service, emailToken, passwordOf } = createStore();
  await service.resetPassword("reset-token", "acceptable-new-secret");
  expect(emailToken.deleteByUserId).toHaveBeenCalledWith("user-1");
  expect(passwordOf("user-1")).toBe("acceptable-new-secret");
});

it("rolls back the password change if sibling reset links could not be revoked", async () => {
  const { service, emailToken, passwordOf } = createStore();
  emailToken.deleteByUserId.mockRejectedValueOnce(
    new Error("synthetic unavailable storage"),
  );
  await expect(
    service.resetPassword("reset-token", "acceptable-new-secret"),
  ).rejects.toThrow();
  expect(passwordOf("user-1")).toBe("old-password");
});
