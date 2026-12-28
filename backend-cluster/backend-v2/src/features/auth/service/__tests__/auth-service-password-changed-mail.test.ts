import "reflect-metadata";
import { AuthService } from "../auth-service";
import { logger } from "@/shared/logger";

// A completed password reset queues a notice that lists the API keys and SSH
// keys that keep working after it (w41 [27]). The durable auth-mail queue
// sends and retries it (auth-mail-service.test.ts); nothing about it can delay
// or fail the reset itself.

jest.mock("@/shared/logger", () => {
  const logs = {
    warn: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
  };
  return { logger: { ...logs, child: () => logs } };
});
const logs = logger as unknown as { warn: jest.Mock };

type Owner = { id: string; email: string };

function createFixture(options: { selfHostWithoutMail?: boolean } = {}) {
  let password = "old-password";
  const db = {
    async transaction<T>(run: (tx: { password: string }) => Promise<T>) {
      const tx = { password };
      const result = await run(tx);
      password = tx.password;
      return result;
    },
  };
  const user = {
    getById: jest.fn(async (_db: unknown, id: string) => ({
      id,
      email: "owner@example.com",
      ledger_username: "kestrel",
    })),
    updatePassword: jest.fn(
      async (tx: { password: string }, _id: string, next: string) => {
        tx.password = next;
      },
    ),
  };
  const emailToken = {
    findOne: jest.fn(async (token: string) =>
      token === "reset-token" ? { userId: "user-1" } : null,
    ),
    findOneAndDelete: jest.fn(async () => ({ userId: "user-1" })),
    deleteByUserId: jest.fn(async () => undefined),
  };
  let queued!: (call: { owner: Owner; at: Date }) => void;
  const enqueued = new Promise<{ owner: Owner; at: Date }>((resolve) => {
    queued = resolve;
  });
  const enqueuePasswordChanged = jest.fn(async (owner: Owner, at: Date) => {
    queued({ owner, at });
  });
  const config = options.selfHostWithoutMail
    ? {
        dashboard: { url: "https://books.example.com/" },
        env: "production",
        sendGrid: { apiKey: "" },
      }
    : { dashboard: { url: "https://books.example.com/" } };

  const service = new AuthService(
    {
      user,
      jwt: { deleteByUserId: jest.fn(async () => undefined) },
      oauthGrant: { revokeAllForUser: jest.fn(async () => undefined) },
      emailToken,
      magicLinkToken: { deleteByUserId: jest.fn(async () => undefined) },
    } as never,
    db as never,
    {} as never,
    {} as never,
    {} as never,
    config as never,
    async () => false,
    undefined,
    enqueuePasswordChanged,
  );
  return {
    service,
    user,
    enqueuePasswordChanged,
    enqueued,
    passwordNow: () => password,
  };
}

/** Lets the not-awaited enqueue run to its end (it starts after 10 ms). */
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

const ORIGINAL_SELF_HOST = process.env.SELF_HOST;

beforeEach(() => {
  logs.warn.mockClear();
  delete process.env.SELF_HOST;
});

afterAll(() => {
  if (ORIGINAL_SELF_HOST === undefined) delete process.env.SELF_HOST;
  else process.env.SELF_HOST = ORIGINAL_SELF_HOST;
});

describe("password-changed notice", () => {
  it("queues the notice for the account and the reset instant once the reset commits", async () => {
    const { service, enqueued, enqueuePasswordChanged } = createFixture();
    const before = Date.now();

    await service.resetPassword("reset-token", "plinth-orbit-mangle");
    const after = Date.now();
    const call = await enqueued;

    expect(call.owner).toEqual({ id: "user-1", email: "owner@example.com" });
    expect(call.at.getTime()).toBeGreaterThanOrEqual(before);
    expect(call.at.getTime()).toBeLessThanOrEqual(after);
    expect(enqueuePasswordChanged).toHaveBeenCalledTimes(1);
  });

  it("queues nothing when the reset fails", async () => {
    const { service, enqueuePasswordChanged, user } = createFixture();
    user.updatePassword.mockRejectedValueOnce(new Error("database down"));

    await expect(
      service.resetPassword("reset-token", "plinth-orbit-mangle"),
    ).rejects.toThrow("database down");
    await expect(
      service.resetPassword("not-a-token", "plinth-orbit-mangle"),
    ).rejects.toThrow();
    await settle();

    expect(enqueuePasswordChanged).not.toHaveBeenCalled();
  });

  it("returns before the notice is queued, and a failed enqueue leaves the reset done", async () => {
    const { service, enqueuePasswordChanged, passwordNow } = createFixture();
    let failEnqueue!: () => void;
    enqueuePasswordChanged.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          failEnqueue = () => reject(new Error("database down"));
        }),
    );

    await expect(
      service.resetPassword("reset-token", "plinth-orbit-mangle"),
    ).resolves.toBeUndefined();
    expect(passwordNow()).toBe("plinth-orbit-mangle");

    await settle();
    expect(enqueuePasswordChanged).toHaveBeenCalledTimes(1);
    failEnqueue();
    await settle();

    expect(passwordNow()).toBe("plinth-orbit-mangle");
    expect(logs.warn).toHaveBeenCalledWith(
      "Password-changed notice not queued",
      { userId: "user-1" },
    );
  });

  it("queues nothing from a self-hosted stack that cannot deliver mail", async () => {
    process.env.SELF_HOST = "true";
    const { service, enqueuePasswordChanged, passwordNow } = createFixture({
      selfHostWithoutMail: true,
    });

    await service.resetPassword("reset-token", "plinth-orbit-mangle");
    await settle();

    expect(passwordNow()).toBe("plinth-orbit-mangle");
    expect(enqueuePasswordChanged).not.toHaveBeenCalled();
    expect(logs.warn).not.toHaveBeenCalled();
  });
});
