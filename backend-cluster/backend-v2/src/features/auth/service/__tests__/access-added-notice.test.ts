import { ApiKeyService } from "@/features/apikeys/service/api-key-service";
import { LedgerPublicKeyService } from "@/features/ledger/service/ledger-public-key-service";
import { LedgerCollaboratorsWorkflow } from "@/features/ledger/workflow/ledger-collaborators-workflow";
import { FavaApiError } from "@/foundation/fava";
import {
  fakeRedisAdmission as mockAdmission,
  fakeRedisAdmissionState,
} from "@/foundation/redis/__tests__/fake-redis-counter";
import { AuthorizationService } from "@/server/api/authorization";
import type { Identity } from "@/server/api/identity";
import { logger } from "@/shared/logger";
import type { AuthMail } from "../../data/auth-mail-model";
import { JwtPostgresModel } from "../../data/jwt-model/postgres-impl";
import { accessAddedNotifier } from "../../operations/access-added-mail";
import { AuthMailService } from "../auth-mail-service";

// Adding an SSH key, an API key or a collaborator mails the account's owner
// once, whatever credential added it. The real services, authorization policy,
// notifier and mail queue run here; the stores, the ledger host and the mail
// provider are fakes.

jest.mock("@/foundation/redis/redis-admission", () => mockAdmission);
jest.mock("@/shared/logger", () => {
  const logs = {
    warn: jest.fn(),
    error: jest.fn(),
    info: jest.fn(),
    debug: jest.fn(),
  };
  return { logger: { ...logs, child: () => logs } };
});
const { warn, error } = logger as unknown as Record<string, jest.Mock>;

const NOW = new Date("2026-12-29T03:12:00Z");
const IN_90_DAYS = new Date("2027-03-29T03:12:00Z");

const ACCOUNTS = [
  { id: "usr_alice", ledger_username: "alice", email: "alice@example.com" },
  { id: "usr_carol", ledger_username: "carol", email: "carol@example.com" },
];

const browser: Identity = {
  userId: "usr_alice",
  method: "session",
  scopes: new Set(),
  cli: false,
};
const cli: Identity = { ...browser, cli: true };
const apiKey: Identity = {
  userId: "usr_alice",
  method: "apikey",
  scopes: new Set(["ledger.admin"]),
  tokenId: "akey_caller",
};
const mobileApp: Identity = {
  userId: "usr_alice",
  method: "oauth",
  oauthClientId: "beancount-mobile",
  scopes: new Set(["ledger.admin"]),
};
const connectedApp: Identity = { ...mobileApp, oauthClientId: "some-agent" };

const DELIVERS_MAIL = {
  env: "production",
  sendGrid: { apiKey: "SG.synthetic" },
};

function fixture({
  collaborators = new Map<string, string>(),
  mailConfig = DELIVERS_MAIL as object,
} = {}) {
  const queue = new Map<string, AuthMail>();
  const authMail = {
    enqueue: jest.fn(
      async (
        _db: unknown,
        mail: Pick<AuthMail, "id" | "kind" | "payload" | "expiresAt">,
      ) => {
        queue.set(mail.id, { ...mail, attempts: 0 } as AuthMail);
      },
    ),
    cleanup: async () => undefined,
    claim: async () => [...queue.values()][0] ?? null,
    complete: async (_db: unknown, mail: AuthMail) => {
      queue.delete(mail.id);
    },
    retry: async () => undefined,
  };
  const user = {
    getById: async (_db: unknown, id: string) =>
      ACCOUNTS.find((account) => account.id === id) ?? null,
    getUserByUsername: async (_db: unknown, name: string) =>
      ACCOUNTS.find((account) => account.ledger_username === name) ?? null,
  };
  const sendMail = jest.fn(
    async (_mail: {
      to: string;
      subject: string;
      text: string;
      html: string;
    }) => undefined,
  );
  const createPublicKey = jest.fn(
    async (input: { key: string; title: string }) => ({
      data: {
        success: true,
        data: {
          id: 7,
          title: input.title,
          key: input.key,
          fingerprint: "SHA256:synthetic-fingerprint",
          created_at: NOW.toISOString(),
        },
      },
    }),
  );
  const favaApiClient = {
    keys: { createPublicKey },
    collaborators: {
      listLedgerCollaborators: async () => ({
        data: {
          success: true,
          data: [...collaborators.keys()].map((login) => ({ login })),
        },
      }),
      getLedgerCollaboratorPermission: jest.fn(
        async (_owner: string, _name: string, login: string) => {
          const permission = collaborators.get(login);
          if (!permission) throw new FavaApiError("not found", 404);
          return { data: { success: true, data: { permission } } };
        },
      ),
      addOrUpdateLedgerCollaborator: jest.fn(
        async (
          _owner: string,
          _name: string,
          login: string,
          body: { permission: string | null },
        ) => {
          collaborators.set(login, body.permission ?? "write");
          return { data: { success: true } };
        },
      ),
    },
  };
  const fava = {
    getApiContext: async () => ({ favaApiClient }),
    getPublicApiClient: async () => favaApiClient,
  } as never;
  const mail = new AuthMailService(
    { authMail, user } as never,
    {} as never,
    { sendMail } as never,
    "synthetic-mail-test-secret",
    "https://books.example.com/",
    fava,
  );
  const notify = accessAddedNotifier({
    config: {
      dashboard: { url: "https://books.example.com/" },
      ...mailConfig,
    } as never,
    jwt: new JwtPostgresModel({ secret: "s", expMins: 60 } as never),
    enqueue: mail.enqueueAccessAdded,
  });
  const authorization = new AuthorizationService({ check: async () => true });
  const sshKeys = new LedgerPublicKeyService(fava, authorization, notify);
  const apiKeys = new ApiKeyService({
    db: {} as never,
    models: {
      apiKey: { create: async (_db: unknown, input: object) => input },
    } as never,
    authorization,
    isPremium: async () => true,
    notifyAccessAdded: notify,
  });
  const people = new LedgerCollaboratorsWorkflow(
    fava,
    {} as never,
    authorization,
    { user } as never,
    {} as never,
    notify,
  );
  return {
    authMail,
    createPublicKey,
    favaApiClient,
    addSshKey: (identity: Identity, title = "work laptop") =>
      sshKeys.createPublicKey(identity, {
        key: "ssh-ed25519 SYNTHETIC-PUBLIC-KEY-BODY",
        title,
      }),
    addApiKey: (identity: Identity, name = "nightly import") =>
      apiKeys.mint(identity, {
        name,
        scopes: ["ledger.read", "ledger.write"],
        expiresAt: IN_90_DAYS,
      }),
    setCollaborator: (
      identity: Identity,
      permission: "read" | "write" | "admin" | null = "admin",
      input?: { dryRun?: boolean },
    ) =>
      people.addOrUpdateCollaborator({
        identity,
        ledgerId: "alice/books",
        collaborator: "bob",
        permission,
        input,
      }),
    /** Every mail the queue sends once what was just done has settled. */
    mails: async () => {
      await jest.advanceTimersByTimeAsync(1_000);
      for (let batch = 0; queue.size > 0 && batch < 10; batch++)
        await mail.processBatch();
      return sendMail.mock.calls.map(([message]) => message);
    },
  };
}

const ORIGINAL_SELF_HOST = process.env.SELF_HOST;

beforeEach(() => {
  jest.useFakeTimers({ now: NOW });
  fakeRedisAdmissionState.reset();
  warn.mockClear();
  error.mockClear();
  // Self-hosted, every plan is unlimited and no billing service is asked.
  process.env.SELF_HOST = "true";
});
afterEach(() => {
  jest.useRealTimers();
  if (ORIGINAL_SELF_HOST === undefined) delete process.env.SELF_HOST;
  else process.env.SELF_HOST = ORIGINAL_SELF_HOST;
});

async function onlyMail(f: ReturnType<typeof fixture>) {
  const mails = await f.mails();
  expect(mails).toHaveLength(1);
  return mails[0];
}

it.each([
  ["a browser sign-in", browser],
  ["an API key", apiKey],
  ["the mobile app", mobileApp],
  ["a connected app", connectedApp],
])("mails the owner once about an SSH key added with %s", async (how, by) => {
  const f = fixture();
  await f.addSshKey(by);

  const mail = await onlyMail(f);

  expect(mail.to).toBe("alice@example.com");
  expect(mail.subject).toBe(
    "An SSH key was added to your Beancount.io account",
  );
  for (const body of [mail.html, mail.text]) {
    expect(body).toContain("work laptop");
    expect(body).toContain("SHA256:synthetic-fingerprint");
    expect(body).toContain(`December 29, 2026 at 03:12 UTC, with ${how}`);
    expect(body).toContain("https://books.example.com/settings/ssh-keys");
    expect(body).not.toContain("SYNTHETIC-PUBLIC-KEY-BODY");
  }
});

it.each([
  ["a browser sign-in", browser],
  ["a CLI sign-in (bea)", cli],
  ["the mobile app", mobileApp],
])("mails the owner once about an API key created with %s", async (how, by) => {
  const f = fixture();
  const { plaintext, key } = await f.addApiKey(by);

  const mail = await onlyMail(f);

  expect(mail.to).toBe("alice@example.com");
  expect(mail.subject).toBe(
    "An API key was created on your Beancount.io account",
  );
  for (const body of [mail.html, mail.text]) {
    expect(body).toContain("nightly import");
    expect(body).toContain("ledger.read, ledger.write");
    expect(body).toContain("March 29, 2027");
    expect(body).toContain(`December 29, 2026 at 03:12 UTC, with ${how}`);
    expect(body).toContain("https://books.example.com/settings/api-keys");
    expect(body).not.toContain(plaintext);
    expect(body).not.toContain(key.keyPrefix);
    expect(body).not.toContain(key.keyDigest);
  }
});

it.each([
  ["a browser sign-in", browser],
  ["a CLI sign-in (bea)", cli],
  ["an API key", apiKey],
])(
  "mails the owner once about a collaborator added with %s",
  async (how, by) => {
    const f = fixture();
    await f.setCollaborator(by);

    const mail = await onlyMail(f);

    expect(mail.to).toBe("alice@example.com");
    expect(mail.subject).toBe(
      "Someone was given access to your Beancount.io ledger",
    );
    for (const body of [mail.html, mail.text]) {
      expect(body).toContain("alice/books");
      expect(body).toContain("bob");
      expect(body).toContain("admin");
      expect(body).not.toContain("(was ");
      expect(body).toContain(`December 29, 2026 at 03:12 UTC, with ${how}`);
      expect(body).toContain(
        "https://books.example.com/ledger/alice/books/settings",
      );
    }
  },
);

it("mails the ledger's owner, and names who did it, when another admin adds someone", async () => {
  const f = fixture();
  await f.setCollaborator({ ...browser, userId: "usr_carol" });

  const mail = await onlyMail(f);

  expect(mail.to).toBe("alice@example.com");
  expect(mail.text).toContain("03:12 UTC by carol, with a browser sign-in");
});

describe("a change to someone who already has access", () => {
  const withBob = (permission: string) =>
    fixture({ collaborators: new Map([["bob", permission]]) });

  it.each([
    ["read", "write", "write (was read)"],
    ["read", "admin", "admin (was read)"],
    ["write", "admin", "admin (was write)"],
    // The host grants write when none is named, to a member too.
    ["read", null, "write (was read)"],
  ] as const)("mails about %s raised to %s", async (before, after, access) => {
    const f = withBob(before);
    await f.setCollaborator(browser, after);

    const mail = await onlyMail(f);

    expect(mail.text).toContain(`Access: ${access}`);
  });

  it.each([
    ["admin", "write"],
    ["admin", "read"],
    ["write", "read"],
    ["admin", null],
    ["write", "write"],
  ] as const)("sends nothing about %s set to %s", async (before, after) => {
    const f = withBob(before);
    await f.setCollaborator(browser, after);

    expect(await f.mails()).toEqual([]);
    expect(
      f.favaApiClient.collaborators.addOrUpdateLedgerCollaborator,
    ).toHaveBeenCalledTimes(1);
  });

  it("mails when what they had cannot be read", async () => {
    const f = withBob("admin");
    f.favaApiClient.collaborators.getLedgerCollaboratorPermission.mockRejectedValueOnce(
      new Error("ledger service down"),
    );
    await f.setCollaborator(browser, "read");

    expect(await f.mails()).toHaveLength(1);
  });
});

describe("sends nothing", () => {
  it("about an SSH key a CLI sign-in is refused", async () => {
    const f = fixture();
    await expect(f.addSshKey(cli)).rejects.toThrow();
    expect(await f.mails()).toEqual([]);
  });

  it("about an API key another API key is refused", async () => {
    const f = fixture();
    await expect(f.addApiKey(apiKey)).rejects.toThrow();
    expect(await f.mails()).toEqual([]);
  });

  it("about an SSH key or a collaborator the ledger host refused", async () => {
    const f = fixture();
    f.createPublicKey.mockRejectedValueOnce(new Error("already exists"));
    await expect(f.addSshKey(browser)).rejects.toThrow();
    f.favaApiClient.collaborators.addOrUpdateLedgerCollaborator.mockRejectedValueOnce(
      new Error("user does not exist"),
    );
    await expect(f.setCollaborator(browser)).rejects.toThrow();
    expect(await f.mails()).toEqual([]);
  });

  it("about a preview", async () => {
    const f = fixture();
    await f.setCollaborator(browser, "admin", { dryRun: true });
    expect(await f.mails()).toEqual([]);
  });

  it("from a self-hosted server without mail", async () => {
    const f = fixture({ mailConfig: {} });
    await f.addSshKey(browser);
    await f.addApiKey(browser);
    await f.setCollaborator(browser);
    expect(await f.mails()).toEqual([]);
    expect(f.authMail.enqueue).not.toHaveBeenCalled();
  });
});

describe("a mail queue that does not work", () => {
  it.each([
    ["refuses the mail", () => Promise.reject(new Error("bob work laptop"))],
    ["never answers", () => new Promise<never>(() => undefined)],
  ])(
    "neither fails nor delays the three actions when it %s",
    async (_how, enqueue) => {
      const f = fixture();
      f.authMail.enqueue.mockImplementation(enqueue);

      // No timer runs, so nothing here waited for the queue.
      await expect(f.addSshKey(browser)).resolves.toMatchObject({ id: 7 });
      await expect(f.addApiKey(browser)).resolves.toMatchObject({
        plaintext: expect.stringMatching(/^bcio_/),
      });
      await expect(f.setCollaborator(browser)).resolves.toMatchObject({
        success: true,
      });

      await jest.advanceTimersByTimeAsync(1_000);
      expect(f.authMail.enqueue).toHaveBeenCalledTimes(3);
    },
  );

  it("is logged by account and kind, without what the mail held", async () => {
    const f = fixture();
    f.authMail.enqueue.mockRejectedValueOnce(new Error("bob work laptop"));
    await f.addSshKey(browser);
    await jest.advanceTimersByTimeAsync(1_000);

    expect(warn.mock.calls).toEqual([
      ["Access notice not queued", { userId: "usr_alice", kind: "ssh-key" }],
    ]);
    expect(error).not.toHaveBeenCalled();
  });
});

it("stops after twenty mails in an hour, and the last one says so", async () => {
  const f = fixture();
  for (let n = 1; n <= 25; n++) await f.addSshKey(apiKey, `key ${n}`);

  const mails = await f.mails();

  expect(mails).toHaveLength(21);
  const warned = mails.map(({ text }) =>
    text.includes("the last of these mails"),
  );
  expect(warned).toEqual([...Array(20).fill(false), true]);
});
