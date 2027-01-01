import { AuthMailService } from "../auth-mail-service";
import type { AuthMail } from "../../data/auth-mail-model";
import type { ApiKey } from "@/features/apikeys/data/api-key-model";
import {
  admitAccessNotice,
  consumeMailDelivery,
} from "../../operations/auth-mail-limits";
import type { AccessNotice } from "../../operations/access-added-mail";
import { issueSignInRecoveryProof } from "../../operations/sign-in-recovery-proof";
import { ServiceUnavailableError } from "@/shared/errors";
import { logger } from "@/shared/logger";
import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { BadUserInputError } from "@/shared/errors";
import { TTL } from "@/shared/cache";

jest.mock("../../operations/auth-mail-limits", () => ({
  admitAccessNotice: jest.fn(),
  consumeMailDelivery: jest.fn(),
}));
jest.mock("../../operations/sign-in-recovery-proof", () => ({
  issueSignInRecoveryProof: jest.fn(),
}));
jest.mock("@/shared/logger", () => {
  const logs = { warn: jest.fn(), error: jest.fn() };
  return { logger: { child: () => logs } };
});

function apiKeyRow(overrides: Partial<ApiKey>): ApiKey {
  return {
    id: "key-id",
    userId: "user_mail",
    name: "key",
    keyDigest: "synthetic-digest-value",
    keyPrefix: "bcio_SYNTHETC",
    scopes: ["ledger.read"],
    createdAt: new Date("2026-10-17T09:00:00Z"),
    updatedAt: new Date("2026-10-17T09:00:00Z"),
    ...overrides,
  };
}

function fixture(
  secret = "synthetic-mail-test-secret",
  dashboardUrl = "https://example.com",
) {
  const rows = new Map<string, AuthMail>();
  let lease = 0;
  const db = {};
  const owns = (mail: AuthMail) =>
    rows.get(mail.id)?.leaseToken === mail.leaseToken &&
    mail.leaseUntil!.getTime() > Date.now();
  const authMail = {
    enqueue: jest.fn(
      async (
        _db: unknown,
        input: Pick<AuthMail, "id" | "kind" | "payload" | "expiresAt">,
      ) => {
        rows.set(input.id, {
          ...input,
          attempts: 0,
          availableAt: new Date(),
          leaseToken: null,
          leaseUntil: null,
          createdAt: new Date(),
        });
      },
    ),
    claim: jest.fn(async () => {
      const mail = [...rows.values()].find(
        (row) =>
          row.availableAt.getTime() <= Date.now() &&
          (!row.leaseUntil || row.leaseUntil.getTime() <= Date.now()) &&
          row.attempts < 5,
      );
      if (!mail) return null;
      mail.attempts++;
      mail.leaseToken = `lease-${++lease}`;
      mail.leaseUntil = new Date(Date.now() + 60_000);
      return { ...mail };
    }),
    savePayload: jest.fn(
      async (_db: unknown, mail: AuthMail, payload: string) => {
        if (!owns(mail)) return false;
        rows.get(mail.id)!.payload = payload;
        return true;
      },
    ),
    complete: jest.fn(async (_db: unknown, mail: AuthMail) => {
      if (owns(mail)) rows.delete(mail.id);
    }),
    retry: jest.fn(async (_db: unknown, mail: AuthMail) => {
      if (!owns(mail)) return;
      if (mail.attempts >= 5) rows.delete(mail.id);
      else
        Object.assign(rows.get(mail.id)!, {
          leaseToken: null,
          leaseUntil: null,
          availableAt: new Date(Date.now() + 5000),
        });
    }),
    cleanup: jest.fn(async () => {
      for (const [id, row] of rows)
        if (row.expiresAt.getTime() <= Date.now()) rows.delete(id);
    }),
  };
  const user = {
    getByMail: jest.fn(async () => ({
      id: "user_mail",
      email: "person@example.com",
    })),
    getById: jest.fn(
      async (_db: unknown, id: string): Promise<object | null> => ({
        id,
        email: "person@example.com",
        ledger_username: "person",
      }),
    ),
  };
  const emailToken = {
    issueToken: jest.fn(
      async (userId: string, token: string, expires: Date) => ({
        userId,
        token,
        expireAt: expires.toISOString(),
      }),
    ),
    regenerateToken: jest.fn(),
  };
  const sendgrid = {
    sendMail: jest.fn(
      async (_mail: {
        to: string;
        subject?: string;
        text?: string;
        html?: string;
      }) => undefined,
    ),
  };
  // The notice judges each key at the change it reports (2026-12-21T14:03Z
  // below), so these end before it, not a day before the clock: the clock
  // passed that instant on 2026-12-22 and the expired key read as live.
  const apiKey = {
    listByUserId: jest.fn(
      async (): Promise<ApiKey[]> => [
        apiKeyRow({
          name: "nightly import",
          lastUsedAt: new Date("2026-12-20T08:00:00Z"),
        }),
        apiKeyRow({ name: "never touched" }),
        apiKeyRow({
          name: "revoked one",
          revokedAt: new Date("2026-12-20T14:03:00Z"),
        }),
        apiKeyRow({
          name: "expired one",
          expiresAt: new Date("2026-12-20T14:03:00Z"),
        }),
      ],
    ),
  };
  const listPublicKeys = jest.fn(
    async (_query?: unknown, _params?: { signal?: AbortSignal }) => ({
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
    }),
  );
  // The account's ledgers and who shares each; by default nobody does.
  const shared: Record<string, [login: string, permission: string][]> = {
    "person/books": [],
  };
  const paged = <T>(
    all: T[],
    { page, limit }: { page: number; limit: number },
  ) => envelope(all.slice((page - 1) * limit, page * limit));
  const envelope = (data: unknown) => ({ data: { success: true, data } });
  const listLedgerCollaborators = jest.fn(
    async (
      owner: string,
      name: string,
      query: { page: number; limit: number },
      _params?: { signal?: AbortSignal },
    ) =>
      paged(
        shared[`${owner}/${name}`].map(([login]) => ({ login })),
        query,
      ),
  );
  const getLedgerCollaboratorPermission = jest.fn(
    async (owner: string, name: string, username: string) =>
      envelope({
        permission: shared[`${owner}/${name}`].find(
          ([login]) => login === username,
        )?.[1],
      }),
  );
  const favaClientFactory = {
    getApiContext: jest.fn(async () => ({
      favaUser: { username: "person" },
      favaApiClient: {
        keys: { listPublicKeys },
        ledgers: {
          listUserLedgers: async (
            _username: string,
            query: { page: number; limit: number },
          ) =>
            paged(
              Object.keys(shared).map((full_name, id) => ({ id, full_name })),
              query,
            ),
        },
        collaborators: {
          listLedgerCollaborators,
          getLedgerCollaboratorPermission,
        },
      },
    })),
  };
  const service = () =>
    new AuthMailService(
      { authMail, user, emailToken, apiKey } as never,
      db as never,
      sendgrid as never,
      secret,
      dashboardUrl,
      favaClientFactory as never,
    );
  return {
    rows,
    authMail,
    user,
    emailToken,
    sendgrid,
    apiKey,
    listPublicKeys,
    shared,
    listLedgerCollaborators,
    getLedgerCollaboratorPermission,
    favaClientFactory,
    service,
    readPayload: (id: string) => {
      const mail = rows.get(id)!;
      const [, iv, tag, data] = mail.payload.split(".");
      const key = Buffer.from(
        hkdfSync("sha256", secret, "", "beancount/auth-mail/v1", 32),
      );
      const decipher = createDecipheriv(
        "aes-256-gcm",
        key,
        Buffer.from(iv, "base64"),
      );
      decipher.setAAD(Buffer.from(`${mail.id}:${mail.kind}:v1`));
      decipher.setAuthTag(Buffer.from(tag, "base64"));
      return JSON.parse(
        Buffer.concat([
          decipher.update(Buffer.from(data, "base64")),
          decipher.final(),
        ]).toString("utf8"),
      ) as {
        prepared: { token: string; code?: string; resetExpiresAt: number };
      };
    },
    retryNow: () => {
      for (const row of rows.values()) row.availableAt = new Date(0);
    },
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(consumeMailDelivery).mockResolvedValue(true);
  jest.mocked(admitAccessNotice).mockResolvedValue("send");
  jest.mocked(issueSignInRecoveryProof).mockResolvedValue({
    code: "123456",
    challengeId: "rcv_private-challenge",
  });
});

afterEach(() => jest.restoreAllMocks());

it("enqueues opaque IDs and encrypted recipient data identically before any account lookup", async () => {
  const f = fixture();
  const service = f.service();
  const known = await service.enqueue(" PERSON@example.com ", "reset");
  const unknown = await service.enqueue("unknown@example.com", "reset");
  expect(known).toMatch(/^aem_/);
  expect(unknown).toMatch(/^aem_/);
  expect(known).not.toBe(unknown);
  expect(f.user.getByMail).not.toHaveBeenCalled();
  expect(f.sendgrid.sendMail).not.toHaveBeenCalled();
  for (const row of f.rows.values()) {
    expect(row.payload).toMatch(/^v1\./);
    expect(row.payload).not.toContain("example.com");
    expect(row.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(300_000);
  }
});

it("rejects missing secrets and persistence outages uniformly without account lookup", async () => {
  const missing = fixture("");
  await expect(
    missing.service().enqueue("person@example.com", "reset"),
  ).rejects.toBeInstanceOf(ServiceUnavailableError);
  expect(missing.authMail.enqueue).not.toHaveBeenCalled();
  const down = fixture();
  down.authMail.enqueue.mockRejectedValue(new Error("database detail"));
  for (const email of ["person@example.com", "unknown@example.com"]) {
    await expect(down.service().enqueue(email, "reset")).rejects.toBeInstanceOf(
      ServiceUnavailableError,
    );
  }
  expect(down.user.getByMail).not.toHaveBeenCalled();
});

it("suppresses delivery before lookup/token creation and preserves existing valid tokens", async () => {
  const f = fixture();
  jest.mocked(consumeMailDelivery).mockResolvedValue(false);
  await f.service().enqueue("person@example.com", "reset");
  await f.service().processBatch();
  expect(f.rows.size).toBe(0);
  expect(f.user.getByMail).not.toHaveBeenCalled();
  expect(f.emailToken.issueToken).not.toHaveBeenCalled();
  expect(f.emailToken.regenerateToken).not.toHaveBeenCalled();
  expect(issueSignInRecoveryProof).not.toHaveBeenCalled();
  expect(f.sendgrid.sendMail).not.toHaveBeenCalled();
});

it("retries stable prepared mail after a process restart without rotating its token or spending delivery quota again", async () => {
  const f = fixture();
  const id = await f.service().enqueue("person@example.com", "reset");
  f.sendgrid.sendMail.mockRejectedValueOnce(
    new Error("recipient=person@example.com provider payload secret"),
  );
  await f.service().processBatch();
  expect(f.rows.has(id)).toBe(true);
  const first = f.sendgrid.sendMail.mock.calls[0][0];
  const token = f.emailToken.issueToken.mock.calls[0][1];
  expect(f.rows.get(id)!.payload).not.toContain(token);
  expect(f.rows.get(id)!.payload).not.toContain("person@example.com");
  expect(f.rows.get(id)!.payload).not.toContain("123456");
  expect(f.readPayload(id).prepared.code).toBe("123456");
  expect(first.text).toContain("code is 123456");
  expect(first.text).toContain(
    "https://example.com/auth/login/?recovery=rcv_private-challenge",
  );
  expect(first.text).not.toContain(`recovery=${id}`);
  f.retryNow();

  await f.service().processBatch();

  expect(f.sendgrid.sendMail.mock.calls[1][0]).toEqual(first);
  expect(f.emailToken.issueToken.mock.calls[1][1]).toBe(token);
  expect(f.emailToken.issueToken.mock.calls[1][2]).toEqual(
    f.emailToken.issueToken.mock.calls[0][2],
  );
  expect(consumeMailDelivery).toHaveBeenCalledTimes(1);
  expect(f.user.getByMail).toHaveBeenCalledTimes(1);
  expect(f.rows.size).toBe(0);
  expect(issueSignInRecoveryProof).toHaveBeenNthCalledWith(
    2,
    "person@example.com",
    "user_mail",
    id,
    "synthetic-mail-test-secret",
  );
  const logs = logger.child({ module: "test" });
  expect(JSON.stringify(jest.mocked(logs.warn).mock.calls)).not.toContain(
    "person@example.com",
  );
});

it("gives a late-claimed reset five minutes from preparation and preserves that absolute expiry after restart", async () => {
  const f = fixture();
  let now = Date.now();
  jest.spyOn(Date, "now").mockImplementation(() => now);
  const id = await f.service().enqueue("person@example.com", "reset");
  const deliveryDeadline = f.rows.get(id)!.expiresAt.getTime();
  now = deliveryDeadline - 5000;
  f.sendgrid.sendMail.mockRejectedValueOnce(new Error("provider unavailable"));

  await f.service().processBatch();

  const expiry = now + TTL.MIN_5;
  expect(f.emailToken.issueToken.mock.calls[0][2].getTime()).toBe(expiry);
  expect(f.readPayload(id).prepared.resetExpiresAt).toBe(expiry);
  expect(f.rows.get(id)!.expiresAt.getTime()).toBe(deliveryDeadline);
  const first = f.sendgrid.sendMail.mock.calls[0][0];
  now += 1000;
  f.retryNow();
  await f.service().processBatch();

  expect(f.emailToken.issueToken.mock.calls[1][2].getTime()).toBe(expiry);
  expect(f.sendgrid.sendMail.mock.calls[1][0]).toEqual(first);
  expect(consumeMailDelivery).toHaveBeenCalledTimes(1);
});

it("retries a reset link without resurrecting an already consumed sign-in proof", async () => {
  const f = fixture();
  const id = await f.service().enqueue("person@example.com", "reset");
  f.sendgrid.sendMail.mockRejectedValueOnce(new Error("acknowledgement lost"));
  await f.service().processBatch();
  const first = f.sendgrid.sendMail.mock.calls[0][0];
  const resetLink = first.text!.match(
    /https:\/\/example\.com\/auth\/reset-password\/\?token=[a-z0-9]+/,
  )![0];
  expect(first.text).toContain("code is 123456");
  jest.mocked(issueSignInRecoveryProof).mockResolvedValue(null);
  f.retryNow();

  await f.service().processBatch();

  const retry = f.sendgrid.sendMail.mock.calls[1][0];
  expect(retry.text).toContain(resetLink);
  expect(retry.text).not.toContain("/auth/login/");
  expect(retry.text).not.toContain("123456");
  expect(retry.html).not.toContain("/auth/login/");
  expect(f.emailToken.issueToken.mock.calls[1]).toEqual(
    f.emailToken.issueToken.mock.calls[0],
  );
  expect(f.rows.has(id)).toBe(false);
  expect(consumeMailDelivery).toHaveBeenCalledTimes(1);
});

it("defers reset delivery on proof storage errors without rotating the prepared token or expiry", async () => {
  const f = fixture();
  let now = Date.now();
  jest.spyOn(Date, "now").mockImplementation(() => now);
  const id = await f.service().enqueue("person@example.com", "reset");
  f.retryNow();
  jest
    .mocked(issueSignInRecoveryProof)
    .mockRejectedValueOnce(new ServiceUnavailableError("Authentication", 5));

  await f.service().processBatch();

  expect(f.sendgrid.sendMail).not.toHaveBeenCalled();
  expect(f.emailToken.issueToken).not.toHaveBeenCalled();
  expect(f.authMail.retry).toHaveBeenCalledTimes(1);
  const prepared = f.readPayload(id).prepared;
  expect(prepared.resetExpiresAt).toBe(now + TTL.MIN_5);
  now += TTL.SEC_30;
  f.retryNow();
  await f.service().processBatch();

  expect(f.emailToken.issueToken).toHaveBeenCalledWith(
    "user_mail",
    prepared.token,
    new Date(prepared.resetExpiresAt),
  );
  expect(f.sendgrid.sendMail).toHaveBeenCalledTimes(1);
  expect(f.sendgrid.sendMail.mock.calls[0][0].text).toContain("code is 123456");
  expect(consumeMailDelivery).toHaveBeenCalledTimes(1);
  expect(f.user.getByMail).toHaveBeenCalledTimes(1);
});

it("survives the crash-after-provider boundary by resending persisted content after lease recovery", async () => {
  const f = fixture();
  const id = await f.service().enqueue("person@example.com", "reset");
  f.authMail.complete.mockRejectedValueOnce(new Error("ack lost"));
  await f.service().processBatch();
  f.retryNow();
  await f.service().processBatch();
  expect(f.rows.has(id)).toBe(false);
  expect(f.sendgrid.sendMail.mock.calls[1][0]).toEqual(
    f.sendgrid.sendMail.mock.calls[0][0],
  );
});

it("does not send consumed recovery proofs and includes only the opaque challenge ID in recovery links", async () => {
  const f = fixture();
  const id = await f
    .service()
    .enqueue("person@example.com", "sign-in-recovery");
  await f.service().processBatch();
  const message = f.sendgrid.sendMail.mock.calls[0][0];
  expect(message.text).toContain("123456");
  expect(message.text).toContain(
    "https://example.com/auth/login/?recovery=rcv_private-challenge",
  );
  expect(message.text).not.toContain(`recovery=${id}`);
  expect(message.text).toContain("correct password is still required");
  expect(message.text).not.toContain("recovery=123456");
  jest.mocked(issueSignInRecoveryProof).mockResolvedValue(null);
  await f.service().enqueue("person@example.com", "sign-in-recovery");
  await f.service().processBatch();
  expect(f.sendgrid.sendMail).toHaveBeenCalledTimes(1);
});

it("rejects swapped kind or job ID authentication data before recipient lookup", async () => {
  const f = fixture();
  const id = await f.service().enqueue("person@example.com", "reset");
  f.rows.get(id)!.kind = "sign-in-recovery";
  await f.service().processBatch();
  expect(f.user.getByMail).not.toHaveBeenCalled();
  expect(f.sendgrid.sendMail).not.toHaveBeenCalled();
  expect(f.authMail.retry).toHaveBeenCalledTimes(1);
});

it("does not send from a lost lease and bounds each run to five claims", async () => {
  const f = fixture();
  for (let i = 0; i < 7; i++)
    await f.service().enqueue(`person${i}@example.com`, "reset");
  f.authMail.savePayload.mockResolvedValue(false);
  await f.service().processBatch();
  expect(f.authMail.claim).toHaveBeenCalledTimes(5);
  expect(f.sendgrid.sendMail).not.toHaveBeenCalled();
});

it("drops unknown recipients in the worker after the same durable enqueue path", async () => {
  const f = fixture();
  f.user.getByMail.mockResolvedValue(null as never);
  await f.service().enqueue("unknown@example.com", "reset");
  await f.service().processBatch();
  expect(f.rows.size).toBe(0);
  expect(f.emailToken.issueToken).not.toHaveBeenCalled();
  expect(f.sendgrid.sendMail).not.toHaveBeenCalled();
});

it("rechecks lease ownership after token storage before sending", async () => {
  const f = fixture();
  await f.service().enqueue("person@example.com", "reset");
  f.authMail.savePayload
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false);
  await f.service().processBatch();
  expect(f.emailToken.issueToken).toHaveBeenCalledTimes(1);
  expect(f.sendgrid.sendMail).not.toHaveBeenCalled();
});

it("carries the encoded continuation and fragment inside next without adding recipient or code to the URL", async () => {
  const f = fixture();
  const next =
    "/ledger/owner/books/query?q=SELECT%20account%0AFROM%20accounts#results";
  await f.service().enqueue("person@example.com", "sign-in-recovery", next);
  await f.service().processBatch();
  const message = f.sendgrid.sendMail.mock.calls[0][0];
  const link = message.text!.match(/https:\/\/\S+/)![0];
  const parsed = new URL(link);
  expect(parsed.searchParams.get("recovery")).toBe("rcv_private-challenge");
  expect(parsed.searchParams.get("next")).toBe(next);
  expect(parsed.hash).toBe("");
  expect([...parsed.searchParams.keys()]).toEqual(["recovery", "next"]);
  expect(link).not.toContain("person@example.com");
  expect(link).not.toContain("123456");
  expect(message.html).toContain("&amp;next=");
});

it("resends the same reset link with its way back, which is neither stored nor logged in the clear", async () => {
  const f = fixture();
  const next = "/oauth/consent?uid=synthetic-uid&scope=ledger.read";
  const id = await f.service().enqueue("person@example.com", "reset", next);
  const stored = [f.rows.get(id)!.payload];
  f.sendgrid.sendMail.mockRejectedValueOnce(
    new Error(`provider refused ${encodeURIComponent(next)}`),
  );
  await f.service().processBatch();
  stored.push(f.rows.get(id)!.payload);
  f.retryNow();
  await f.service().processBatch();

  const [first, second] = f.sendgrid.sendMail.mock.calls.map(([mail]) => mail);
  const token = f.emailToken.issueToken.mock.calls[0][1];
  const link = `https://example.com/auth/reset-password/?token=${token}&next=${encodeURIComponent(next)}`;
  expect(first.text).toContain(`${link}\n`);
  expect(first.html).toContain(`href="${link.replace("&", "&amp;")}"`);
  expect(second).toEqual(first);
  const logs = jest.mocked(logger.child({ module: "test" }));
  const written = JSON.stringify([
    stored,
    logs.warn.mock.calls,
    logs.error.mock.calls,
  ]);
  for (const secret of ["synthetic-uid", "oauth", token])
    expect(written).not.toContain(secret);
});

it.each(["//evil.example", "/%2509/evil.example", "/" + "x".repeat(2048)])(
  "rejects an unsafe continuation before persisting a job: %s",
  async (next) => {
    const f = fixture();
    await expect(
      f.service().enqueue("person@example.com", "sign-in-recovery", next),
    ).rejects.toBeInstanceOf(BadUserInputError);
    expect(f.authMail.enqueue).not.toHaveBeenCalled();
    expect(f.user.getByMail).not.toHaveBeenCalled();
  },
);

it("revalidates an authenticated persisted continuation before constructing an email", async () => {
  const f = fixture();
  const id = await f
    .service()
    .enqueue("person@example.com", "sign-in-recovery");
  // Model a pre-existing authenticated payload from before validation changed;
  // the worker must validate data again even though GCM authentication passes.
  const key = Buffer.from(
    hkdfSync(
      "sha256",
      "synthetic-mail-test-secret",
      "",
      "beancount/auth-mail/v1",
      32,
    ),
  );
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(`${id}:sign-in-recovery:v1`));
  const encrypted = Buffer.concat([
    cipher.update(
      JSON.stringify({
        email: "person@example.com",
        returnTo: "//evil.example",
      }),
    ),
    cipher.final(),
  ]);
  f.rows.get(id)!.payload = [
    "v1",
    iv.toString("base64"),
    cipher.getAuthTag().toString("base64"),
    encrypted.toString("base64"),
  ].join(".");

  await f.service().processBatch();

  expect(f.sendgrid.sendMail).not.toHaveBeenCalled();
  expect(f.user.getByMail).not.toHaveBeenCalled();
  expect(f.authMail.retry).toHaveBeenCalledTimes(1);
});

describe("password-changed notice", () => {
  // A completed password reset queues a notice listing the API keys and SSH
  // keys that keep working after it, with links to revoke them (w41 [27]).
  const owner = { id: "user_mail", email: "person@example.com" };
  const changedAt = new Date("2026-12-21T14:03:00Z");

  it("lists the account's live keys and links to revoke them, without spending delivery allowance or issuing a sign-in proof", async () => {
    const f = fixture(undefined, "https://books.example.com/");
    await f.service().enqueuePasswordChanged(owner, changedAt);
    const [row] = [...f.rows.values()];
    expect(row.kind).toBe("password-changed");
    expect(row.payload).not.toContain("example.com");

    await f.service().processBatch();

    expect(f.sendgrid.sendMail).toHaveBeenCalledTimes(1);
    const mail = f.sendgrid.sendMail.mock.calls[0][0];
    expect(mail.to).toBe("person@example.com");
    expect(mail.subject).toBe("Your Beancount.io password was changed");
    for (const body of [mail.html!, mail.text!]) {
      expect(body).toContain("December 21, 2026 at 14:03 UTC");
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
    expect(f.apiKey.listByUserId).toHaveBeenCalledWith({}, "user_mail");
    expect(f.favaClientFactory.getApiContext).toHaveBeenCalledWith("user_mail");
    expect(f.listPublicKeys).toHaveBeenCalledWith(
      { page: 1, limit: 50 },
      { signal: expect.any(AbortSignal) },
    );
    expect(consumeMailDelivery).not.toHaveBeenCalled();
    expect(issueSignInRecoveryProof).not.toHaveBeenCalled();
    expect(f.user.getByMail).not.toHaveBeenCalled();
    expect(f.rows.size).toBe(0);
  });

  it("retries a notice the mail provider refused and completes it once sent", async () => {
    const f = fixture();
    await f.service().enqueuePasswordChanged(owner, changedAt);
    f.sendgrid.sendMail.mockRejectedValueOnce(
      new Error("recipient=person@example.com provider unavailable"),
    );

    await f.service().processBatch();

    expect(f.sendgrid.sendMail).toHaveBeenCalledTimes(1);
    expect(f.authMail.retry).toHaveBeenCalledTimes(1);
    expect(f.rows.size).toBe(1);
    f.retryNow();

    await f.service().processBatch();

    expect(f.sendgrid.sendMail).toHaveBeenCalledTimes(2);
    expect(f.sendgrid.sendMail.mock.calls[1][0]).toEqual(
      f.sendgrid.sendMail.mock.calls[0][0],
    );
    expect(f.rows.size).toBe(0);
    expect(consumeMailDelivery).not.toHaveBeenCalled();
    const logs = logger.child({ module: "test" });
    expect(jest.mocked(logs.warn)).toHaveBeenCalledWith(
      "Authentication mail delivery deferred",
    );
    expect(JSON.stringify(jest.mocked(logs.warn).mock.calls)).not.toContain(
      "person@example.com",
    );
  });

  it("still sends the notice, without the lists, when keys cannot be listed", async () => {
    const f = fixture();
    f.apiKey.listByUserId.mockRejectedValueOnce(new Error("database down"));
    f.favaClientFactory.getApiContext.mockRejectedValueOnce(
      new Error("ledger service down"),
    );
    await f.service().enqueuePasswordChanged(owner, changedAt);

    await f.service().processBatch();

    const mail = f.sendgrid.sendMail.mock.calls[0][0];
    expect(mail.text).toContain("We couldn't list your API keys just now.");
    expect(mail.text).toContain("We couldn't list your SSH keys just now.");
    expect(mail.text).toContain("https://example.com/settings/api-keys");
    expect(mail.text).not.toContain("nightly import");
    expect(f.rows.size).toBe(0);
    const logs = logger.child({ module: "test" });
    expect(jest.mocked(logs.warn)).toHaveBeenCalledWith(
      "Password-changed notice sent without its API keys",
      { userId: "user_mail" },
    );
    expect(jest.mocked(logs.warn)).toHaveBeenCalledWith(
      "Password-changed notice sent without its SSH keys",
      { userId: "user_mail" },
    );
  });

  it("lists the API keys when only the SSH keys cannot be listed", async () => {
    const f = fixture();
    f.listPublicKeys.mockResolvedValueOnce({
      data: { success: false, data: [] },
    } as never);
    await f.service().enqueuePasswordChanged(owner, changedAt);

    await f.service().processBatch();

    const mail = f.sendgrid.sendMail.mock.calls[0][0];
    expect(mail.text).toContain("nightly import");
    expect(mail.text).toContain("We couldn't list your SSH keys just now.");
  });

  it.each([
    ["SSH keys", "API keys"],
    ["API keys", "SSH keys"],
  ])(
    "sends the notice without the %s when their listing never answers, and the reset link queued behind it goes out after the same three seconds",
    async (hung, listed) => {
      jest.useFakeTimers({ now: Date.now() });
      try {
        const f = fixture();
        const never = () => new Promise<never>(() => undefined);
        if (hung === "SSH keys") f.listPublicKeys.mockImplementationOnce(never);
        else f.apiKey.listByUserId.mockImplementationOnce(never);
        await f.service().enqueuePasswordChanged(owner, changedAt);
        await f.service().enqueue("person@example.com", "reset");

        const batch = f.service().processBatch();
        await jest.advanceTimersByTimeAsync(2_999);
        expect(f.sendgrid.sendMail).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1);
        await batch;

        const [notice, reset] = f.sendgrid.sendMail.mock.calls.map(
          ([mail]) => mail,
        );
        expect(notice.subject).toBe("Your Beancount.io password was changed");
        expect(notice.text).toContain(
          `We couldn't list your ${hung} just now.`,
        );
        expect(notice.text).not.toContain(
          `We couldn't list your ${listed} just now.`,
        );
        expect(reset.text).toContain(
          "https://example.com/auth/reset-password/?token=",
        );
        expect(f.rows.size).toBe(0);
        const logs = logger.child({ module: "test" });
        expect(jest.mocked(logs.warn)).toHaveBeenCalledWith(
          `Password-changed notice sent without its ${hung}`,
          { userId: "user_mail" },
        );
        // The deadline reaches the ledger request: it is ended, not abandoned.
        expect(f.listPublicKeys.mock.calls[0][1]?.signal?.aborted).toBe(true);
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it("lists who shares the account's ledgers, with a link to remove each", async () => {
    const f = fixture(undefined, "https://books.example.com/");
    f.shared["person/books"] = [
      ["bob", "admin"],
      ["carol", "read"],
    ];
    f.shared["person/private"] = [];
    f.shared["person/travel"] = [["bob", "write"]];
    await f.service().enqueuePasswordChanged(owner, changedAt);

    await f.service().processBatch();

    const mail = f.sendgrid.sendMail.mock.calls[0][0];
    expect(mail.text).toContain(`Collaborators
- person/books: bob (admin), carol (read)
  https://books.example.com/ledger/person/books/settings
- person/travel: bob (write)
  https://books.example.com/ledger/person/travel/settings
`);
    expect(mail.html).toContain(
      'href="https://books.example.com/ledger/person/books/settings"',
    );
    expect(mail.html).toContain("bob (admin), carol (read)");
    expect(mail.text).not.toContain("person/private");
    expect(f.rows.size).toBe(0);
  });

  it("names a collaborator whose permission cannot be read", async () => {
    const f = fixture();
    f.shared["person/books"] = [
      ["bob", "admin"],
      ["carol", "read"],
    ];
    f.getLedgerCollaboratorPermission.mockRejectedValueOnce(
      new Error("ledger service down"),
    );
    await f.service().enqueuePasswordChanged(owner, changedAt);

    await f.service().processBatch();

    expect(f.sendgrid.sendMail.mock.calls[0][0].text).toContain(
      "- person/books: bob, carol (read)\n",
    );
  });

  it("lists fifty collaborators across every ledger and page, and says how many more there are", async () => {
    const f = fixture();
    f.shared["person/books"] = Array.from({ length: 53 }, (_, n) => [
      `member-${n}`,
      "read",
    ]);
    f.shared["person/travel"] = [["bob", "admin"]];
    await f.service().enqueuePasswordChanged(owner, changedAt);

    await f.service().processBatch();

    const { text } = f.sendgrid.sendMail.mock.calls[0][0];
    expect(text).toContain("member-49 (read)");
    expect(text).not.toContain("member-50");
    expect(text).toContain("4 more not shown.");
    expect(f.getLedgerCollaboratorPermission).toHaveBeenCalledTimes(50);
  });

  it("does not mention sharing to an account that shares nothing", async () => {
    const f = fixture();
    await f.service().enqueuePasswordChanged(owner, changedAt);

    await f.service().processBatch();

    const mail = f.sendgrid.sendMail.mock.calls[0][0];
    expect(mail.text).not.toMatch(/collaborator|share/i);
    expect(mail.text).toContain("API keys and SSH keys keep working");
  });

  it("leaves the collaborators out, not the mail, when one ledger's cannot be read", async () => {
    const f = fixture();
    f.shared["person/books"] = [["bob", "admin"]];
    f.shared["person/travel"] = [["carol", "read"]];
    f.listLedgerCollaborators.mockRejectedValueOnce(
      new Error("ledger service down"),
    );
    await f.service().enqueuePasswordChanged(owner, changedAt);

    await f.service().processBatch();

    const { text } = f.sendgrid.sendMail.mock.calls[0][0];
    expect(text).not.toContain("Collaborators");
    expect(text).not.toContain("carol");
    expect(text).toContain("nightly import");
    expect(text).toContain("People you share a ledger with keep their access");
    expect(
      jest.mocked(logger.child({ module: "test" }).warn),
    ).toHaveBeenCalledWith(
      "Password-changed notice sent without collaborators",
      { userId: "user_mail" },
    );
  });

  it("leaves the collaborators out after three seconds when their listing never answers", async () => {
    jest.useFakeTimers({ now: Date.now() });
    try {
      const f = fixture();
      f.shared["person/books"] = [["bob", "admin"]];
      f.listLedgerCollaborators.mockImplementationOnce(
        () => new Promise<never>(() => undefined),
      );
      await f.service().enqueuePasswordChanged(owner, changedAt);

      const batch = f.service().processBatch();
      await jest.advanceTimersByTimeAsync(2_999);
      expect(f.sendgrid.sendMail).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(1);
      await batch;

      const { text } = f.sendgrid.sendMail.mock.calls[0][0];
      expect(text).not.toContain("Collaborators");
      expect(text).toContain("nightly import");
      expect(text).toContain("work laptop");
      expect(f.listLedgerCollaborators.mock.calls[0][3]?.signal?.aborted).toBe(
        true,
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it("does not send a notice whose lease was lost while listing keys", async () => {
    const f = fixture();
    await f.service().enqueuePasswordChanged(owner, changedAt);
    f.authMail.savePayload.mockResolvedValueOnce(false);

    await f.service().processBatch();

    expect(f.apiKey.listByUserId).toHaveBeenCalledTimes(1);
    expect(f.sendgrid.sendMail).not.toHaveBeenCalled();
  });

  it("refuses to queue the notice when the queue cannot persist it", async () => {
    const f = fixture();
    f.authMail.enqueue.mockRejectedValue(new Error("database detail"));
    await expect(
      f.service().enqueuePasswordChanged(owner, changedAt),
    ).rejects.toBeInstanceOf(ServiceUnavailableError);
  });
});

describe("access-added notice", () => {
  const notice: AccessNotice = {
    userId: "user_mail",
    addedByUserId: "user_mail",
    access: {
      kind: "ssh-key",
      title: "work laptop",
      fingerprint: "SHA256:synthetic-fingerprint",
    },
    addedAt: Date.parse("2026-12-29T03:12:00Z"),
    addedWith: "an API key",
  };

  it("waits an hour in the queue, encrypted, and goes to the address the account has when it is sent", async () => {
    const f = fixture();
    await f.service().enqueueAccessAdded(notice);
    const [row] = [...f.rows.values()];
    expect(row.kind).toBe("access-added");
    expect(row.payload).not.toContain("laptop");
    expect(row.expiresAt.getTime() - Date.now()).toBeGreaterThan(59 * 60_000);
    f.user.getById.mockResolvedValueOnce({
      id: "user_mail",
      email: "moved@example.com",
    });

    await f.service().processBatch();

    expect(f.sendgrid.sendMail).toHaveBeenCalledTimes(1);
    expect(f.sendgrid.sendMail.mock.calls[0][0]).toMatchObject({
      to: "moved@example.com",
      subject: "An SSH key was added to your Beancount.io account",
      text: expect.stringContaining("https://example.com/settings/ssh-keys"),
    });
    expect(f.rows.size).toBe(0);
    // It is not a mail someone asked for by address.
    expect(consumeMailDelivery).not.toHaveBeenCalled();
    expect(issueSignInRecoveryProof).not.toHaveBeenCalled();
  });

  it("is retried when the mail provider refuses it", async () => {
    const f = fixture();
    await f.service().enqueueAccessAdded(notice);
    f.sendgrid.sendMail.mockRejectedValueOnce(new Error("unavailable"));

    await f.service().processBatch();
    expect(f.rows.size).toBe(1);
    f.retryNow();
    await f.service().processBatch();

    expect(f.sendgrid.sendMail).toHaveBeenCalledTimes(2);
    expect(f.rows.size).toBe(0);
  });

  it("is dropped with its account", async () => {
    const f = fixture();
    await f.service().enqueueAccessAdded(notice);
    f.user.getById.mockResolvedValueOnce(null);

    await f.service().processBatch();

    expect(f.sendgrid.sendMail).not.toHaveBeenCalled();
    expect(f.rows.size).toBe(0);
  });

  it("is charged to the account it is mailed to", async () => {
    const f = fixture();
    jest.mocked(admitAccessNotice).mockResolvedValueOnce("drop");
    await f.service().enqueueAccessAdded({ ...notice, addedByUserId: "other" });

    expect(admitAccessNotice).toHaveBeenCalledWith("user_mail");
    expect(f.rows.size).toBe(0);
  });
});
