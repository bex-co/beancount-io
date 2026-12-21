import "reflect-metadata";
import { AuthService } from "../auth-service";
import type { ApiKey } from "@/features/apikeys/data/api-key-model";
import { logger } from "@/shared/logger";

// A completed password reset mails the account a notice that lists the API
// keys and SSH keys that keep working after it, with links to revoke them
// (w41 [27]). The notice is best effort: nothing about it can delay or fail
// the reset itself.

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

const DAY = 24 * 60 * 60 * 1000;

type Mail = { to: string; subject: string; html: string; text: string };

function apiKeyRow(overrides: Partial<ApiKey>): ApiKey {
  return {
    id: "key-id",
    userId: "user-1",
    name: "key",
    keyDigest: "synthetic-digest-value",
    keyPrefix: "bcio_SYNTHETC",
    scopes: ["ledger.read"],
    createdAt: new Date("2026-10-17T09:00:00Z"),
    updatedAt: new Date("2026-10-17T09:00:00Z"),
    ...overrides,
  };
}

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
  const now = Date.now();
  const apiKey = {
    listByUserId: jest.fn(
      async (): Promise<ApiKey[]> => [
        apiKeyRow({
          name: "nightly import",
          lastUsedAt: new Date("2026-12-20T08:00:00Z"),
        }),
        apiKeyRow({ name: "never touched" }),
        apiKeyRow({ name: "revoked one", revokedAt: new Date(now - DAY) }),
        apiKeyRow({ name: "expired one", expiresAt: new Date(now - DAY) }),
      ],
    ),
  };
  const listPublicKeys = jest.fn(async () => ({
    data: {
      success: true,
      data: [
        {
          id: 7,
          title: "work laptop",
          fingerprint: "SHA256:synthetic-fingerprint",
          key: "ssh-ed25519 SYNTHETIC-PUBLIC-KEY-BODY",
          created_at: "2026-09-01T10:00:00Z",
          last_used_at: null,
        },
      ],
    },
  }));
  const favaClientFactory = {
    getApiContext: jest.fn(async () => ({
      favaApiClient: { keys: { listPublicKeys } },
    })),
  };
  let delivered!: (mail: Mail) => void;
  const sent = new Promise<Mail>((resolve) => {
    delivered = resolve;
  });
  const sendgrid = {
    sendMail: jest.fn(async (mail: Mail) => {
      delivered(mail);
    }),
  };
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
      apiKey,
    } as never,
    db as never,
    sendgrid as never,
    {} as never,
    favaClientFactory as never,
    config as never,
    async () => false,
  );
  return {
    service,
    user,
    apiKey,
    listPublicKeys,
    favaClientFactory,
    sendgrid,
    sent,
    passwordNow: () => password,
  };
}

/** Lets the not-awaited notice run to its end (it starts after 10 ms). */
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
  it("mails the account its active API keys and SSH keys after a reset", async () => {
    const { service, sent, listPublicKeys } = createFixture();

    await service.resetPassword("reset-token", "plinth-orbit-mangle");
    const mail = await sent;

    expect(mail.to).toBe("owner@example.com");
    expect(mail.subject).toBe("Your Beancount.io password was changed");
    for (const body of [mail.html, mail.text]) {
      expect(body).toContain("nightly import");
      expect(body).toContain(
        "created October 17, 2026, last used December 20, 2026",
      );
      expect(body).toContain("never touched");
      expect(body).toContain("work laptop");
      expect(body).toContain("SHA256:synthetic-fingerprint");
      expect(body).toContain("https://books.example.com/settings/api-keys");
      expect(body).toContain("https://books.example.com/settings/ssh-keys");
      expect(body).toContain("https://books.example.com/auth/forgot-password");
      // Only keys that still work are listed.
      expect(body).not.toContain("revoked one");
      expect(body).not.toContain("expired one");
      // Nothing of a key's secret, its prefix or its public body.
      expect(body).not.toContain("bcio_");
      expect(body).not.toContain("synthetic-digest-value");
      expect(body).not.toContain("SYNTHETIC-PUBLIC-KEY-BODY");
    }
    expect(listPublicKeys).toHaveBeenCalledWith({ page: 1, limit: 50 });
  });

  it("sends nothing when the reset fails", async () => {
    const { service, sendgrid, user } = createFixture();
    user.updatePassword.mockRejectedValueOnce(new Error("database down"));

    await expect(
      service.resetPassword("reset-token", "plinth-orbit-mangle"),
    ).rejects.toThrow("database down");
    await expect(
      service.resetPassword("not-a-token", "plinth-orbit-mangle"),
    ).rejects.toThrow();
    await settle();

    expect(sendgrid.sendMail).not.toHaveBeenCalled();
  });

  it("still sends the notice, without the list, when keys cannot be listed", async () => {
    const { service, sent, apiKey, favaClientFactory } = createFixture();
    apiKey.listByUserId.mockRejectedValueOnce(new Error("database down"));
    favaClientFactory.getApiContext.mockRejectedValueOnce(
      new Error("ledger service down"),
    );

    await service.resetPassword("reset-token", "plinth-orbit-mangle");
    const mail = await sent;

    expect(mail.text).toContain("We couldn't list your API keys just now.");
    expect(mail.text).toContain("We couldn't list your SSH keys just now.");
    expect(mail.text).toContain("https://books.example.com/settings/api-keys");
    expect(mail.text).not.toContain("nightly import");
    expect(logs.warn).toHaveBeenCalledWith(
      "Password-changed notice sent without its API keys",
      { userId: "user-1" },
    );
    expect(logs.warn).toHaveBeenCalledWith(
      "Password-changed notice sent without its SSH keys",
      { userId: "user-1" },
    );
  });

  it("lists the API keys when only the SSH keys cannot be listed", async () => {
    const { service, sent, listPublicKeys } = createFixture();
    listPublicKeys.mockResolvedValueOnce({
      data: { success: false, data: [] },
    } as never);

    await service.resetPassword("reset-token", "plinth-orbit-mangle");
    const mail = await sent;

    expect(mail.text).toContain("nightly import");
    expect(mail.text).toContain("We couldn't list your SSH keys just now.");
  });

  it("returns before the notice is sent, and a failed send leaves the reset done", async () => {
    const { service, sendgrid, passwordNow } = createFixture();
    let failSend!: () => void;
    sendgrid.sendMail.mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          failSend = () => reject(new Error("provider down"));
        }),
    );

    await expect(
      service.resetPassword("reset-token", "plinth-orbit-mangle"),
    ).resolves.toBeUndefined();
    expect(passwordNow()).toBe("plinth-orbit-mangle");

    await settle();
    expect(sendgrid.sendMail).toHaveBeenCalledTimes(1);
    failSend();
    await settle();

    expect(passwordNow()).toBe("plinth-orbit-mangle");
    expect(logs.warn).toHaveBeenCalledWith("Password-changed notice not sent", {
      userId: "user-1",
    });
  });

  it("sends nothing from a self-hosted stack that cannot deliver mail", async () => {
    process.env.SELF_HOST = "true";
    const { service, sendgrid, apiKey, passwordNow } = createFixture({
      selfHostWithoutMail: true,
    });

    await service.resetPassword("reset-token", "plinth-orbit-mangle");
    await settle();

    expect(passwordNow()).toBe("plinth-orbit-mangle");
    expect(apiKey.listByUserId).not.toHaveBeenCalled();
    expect(sendgrid.sendMail).not.toHaveBeenCalled();
    expect(logs.warn).not.toHaveBeenCalled();
  });
});
