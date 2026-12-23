import "reflect-metadata";
import { config as shippedConfig } from "@/config/config";
import type { ApiKey } from "@/features/apikeys/data/api-key-model";
import { apiKeyDigest } from "@/features/apikeys/service/api-key-service";
import { FavaApiError } from "@/foundation/fava";
import { AUTHORIZATION_ACTIONS } from "@/server/api/authorization";
import {
  configureLedgerPinResolver,
  resolveIdentity,
  resolveLedgerPin,
  type Identity,
} from "@/server/api/identity";
import {
  buildServiceLayer,
  buildWorkflowLayer,
  type ClientFactoryLayer,
  type DatabaseLayer,
} from "..";

/**
 * What a credential pinned to one ledger reaches as that ledger is renamed,
 * deleted and its name taken again. The layers are the shipped ones, so this
 * also holds the wiring between whatever changes a ledger and the lookups
 * credential resolution reuses; only the host and the tables are stand-ins.
 */

// The S3 client refuses to be built without a region, which the environment sets.
const config = {
  ...shippedConfig,
  tempAssetS3: { ...shippedConfig.tempAssetS3, region: "us-east-1" },
};
const PLAINTEXT = "bcio_7wXzK9mNpQrSt2VxYaBcDeF3gH4jK5mN";
const ALICE: Identity = {
  userId: "usr_alice",
  method: "session",
  scopes: new Set(),
};
const BOB: Identity = {
  userId: "usr_bob",
  method: "session",
  scopes: new Set(),
};

function setup(ledgerScopeRepoId: number | undefined) {
  /** The host's repositories: ID to `owner/name`. */
  const repos = new Map([[1, "alice/books"]]);
  /** Each repository's collaborators: ID to login to permission. */
  const members = new Map([[1, new Map([["bob", "read"]])]]);
  let nextId = 2;
  const ok = (data?: unknown) => ({ data: { success: true, data } });
  const view = (id: number) => ({
    id,
    name: repos.get(id)!.split("/")[1],
    full_name: repos.get(id),
    description: null,
    private: true,
    empty: false,
    size: 0,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  });
  const find = (owner: string, name: string) => {
    for (const [id, fullName] of repos)
      if (fullName === `${owner}/${name}`) return id;
    throw new FavaApiError("missing", 404);
  };
  const api = {
    collaborators: {
      getLedgerCollaboratorPermission: async (
        owner: string,
        name: string,
        login: string,
      ) => ok({ permission: members.get(find(owner, name))?.get(login) }),
      deleteLedgerCollaborator: async (
        owner: string,
        name: string,
        login: string,
      ) => {
        members.get(find(owner, name))?.delete(login);
        return ok();
      },
    },
    ledgers: {
      getLedger: async (owner: string, name: string) =>
        ok(view(find(owner, name))),
      listUserLedgers: async (_owner: string, query?: { page?: number }) =>
        ok((query?.page ?? 1) > 1 ? [] : [...repos.keys()].map(view)),
      updateLedger: async (
        owner: string,
        name: string,
        input: { name?: string },
      ) => {
        const id = find(owner, name);
        repos.set(id, `${owner}/${input.name}`);
        return ok(view(id));
      },
      deleteLedger: async (owner: string, name: string) => {
        repos.delete(find(owner, name));
        return ok();
      },
    },
    admin: {
      getLedgerByRepoId: async (id: number) => {
        if (!repos.has(id)) throw new FavaApiError("missing", 404);
        return ok(view(id));
      },
      deleteUser: async () => repos.clear(),
      renameUser: async (from: string, to: { new_username: string }) => {
        for (const [id, fullName] of repos)
          repos.set(id, fullName.replace(`${from}/`, `${to.new_username}/`));
      },
    },
  };

  // Held by a collaborator, so deleting the owner's account does not delete it.
  const key: ApiKey = {
    id: "akey_1",
    userId: "usr_bob",
    name: "CI",
    keyDigest: apiKeyDigest(PLAINTEXT),
    keyPrefix: PLAINTEXT.slice(0, 13),
    scopes: ["ledger.read"],
    ledgerScope: "alice/books",
    ledgerScopeRepoId,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-01"),
  };
  const none = async () => [];
  const nothing = async () => undefined;
  const database = {
    db: { transaction: (run: (tx: unknown) => unknown) => run({}) },
    models: {
      user: {
        getById: async (_db: unknown, id: string) => ({
          id,
          email: `${id}@example.com`,
          ledger_username: id.replace("usr_", ""),
        }),
        getUserByUsername: async (_db: unknown, login: string) =>
          ["alice", "bob"].includes(login)
            ? { id: `usr_${login}`, ledger_username: login }
            : null,
        updateUsername: nothing,
        getByIdForUpdate: nothing,
        deleteByUserId: nothing,
      },
      jwt: { verify: async () => null, deleteByUserId: nothing },
      apiKey: {
        findByDigest: async () => ({ ...key }),
        touchLastUsedAt: nothing,
        bindLedgerScopeRepoId: nothing,
        deleteByUserId: nothing,
        revokePinnedToLedger: async (
          _db: unknown,
          repoId: number,
          ledgerId: string,
          revokedAt: Date,
        ) => {
          if ((key.ledgerScopeRepoId ?? repoId) !== repoId) return;
          if (key.ledgerScope === ledgerId) key.revokedAt = revokedAt;
        },
        revokeUserPinnedToLedger: jest.fn(
          async (
            _db: unknown,
            userId: string,
            repoId: number,
            ledgerId: string,
            revokedAt: Date,
          ) => {
            if (key.userId !== userId) return;
            if ((key.ledgerScopeRepoId ?? repoId) !== repoId) return;
            if (
              key.ledgerScopeRepoId !== undefined ||
              key.ledgerScope === ledgerId
            )
              key.revokedAt = revokedAt;
          },
        ),
      },
      oauthGrant: {
        revokeAllForUser: nothing,
        revokePinnedToLedger: nothing,
        revokeUserPinnedToLedger: jest.fn(nothing),
      },
      plaidItem: {
        getByUserId: none,
        getByLedgerRepoId: none,
        deleteByUserId: nothing,
        deleteByLedgerRepoId: nothing,
      },
      paidCustomer: { findByUserId: none, deleteByUserId: nothing },
      oidcIdentity: { deleteByUserId: nothing },
      storeSubscription: { findByUserId: none, releaseByUserId: nothing },
      billingIdentity: { deleteByUserId: nothing },
      emailToken: { deleteByUserId: nothing },
      magicLinkToken: { deleteByUserId: nothing },
    },
  } as unknown as DatabaseLayer;
  const clients = {
    favaClientFactory: {
      getAdminClient: () => api,
      getPublicApiClient: async () => api,
      getApiContext: async (userId: string) => ({
        favaApiClient: api,
        favaUser: { username: userId.replace("usr_", "") },
      }),
    },
    giteaClientFactory: {},
    plaidClient: {},
    sendgrid: {},
    cacheHelper: {},
  } as unknown as ClientFactoryLayer;
  const services = buildServiceLayer({ database, clients, config });
  jest
    .spyOn(services.authorization, "authorizeOrThrow")
    .mockResolvedValue({} as never);
  const workflows = buildWorkflowLayer({ database, clients, services, config });

  return {
    key,
    database,
    members,
    services,
    workflows,
    recreate: (fullName = "alice/books") => repos.set(nextId++, fullName),
    /** The ledger the key reaches now, or undefined when it is refused. */
    reaches: async () =>
      (
        await resolveIdentity(
          { headers: { authorization: `Bearer ${PLAINTEXT}` } },
          database,
          config,
        )
      )?.ledgerScope,
    /** The same for the pin alone, as an OAuth token carries it. */
    pinReaches: async () =>
      (await resolveLedgerPin({ name: "alice/books", repoId: 1 }))?.name,
  };
}

describe("a credential pinned to one ledger", () => {
  afterEach(() => configureLedgerPinResolver(undefined));

  it.each([
    ["bound to its repository", 1],
    ["not yet bound", undefined],
  ])(
    "is refused once the ledger is deleted, and does not reach a new one of that name (key %s)",
    async (_binding, repoId) => {
      const f = setup(repoId);
      await expect(f.reaches()).resolves.toBe("alice/books");
      await expect(f.pinReaches()).resolves.toBe("alice/books");

      await f.workflows.ledger.deleteLedger({
        identity: ALICE,
        ledgerId: "alice/books",
      });
      f.recreate();

      expect(f.key.revokedAt).toBeInstanceOf(Date);
      await expect(f.reaches()).resolves.toBeUndefined();
      await expect(f.pinReaches()).resolves.toBeUndefined();
    },
  );

  it("follows a renamed ledger on the next request", async () => {
    const f = setup(1);
    await expect(f.reaches()).resolves.toBe("alice/books");

    await f.workflows.ledger.updateLedger({
      identity: ALICE,
      ledgerId: "alice/books",
      input: { name: "household" },
    });

    await expect(f.reaches()).resolves.toBe("alice/household");
  });

  it("follows its owner's new username on the next request", async () => {
    const f = setup(1);
    await expect(f.reaches()).resolves.toBe("alice/books");
    jest
      .spyOn(
        f.services.account as unknown as { loadUserProfile(): unknown },
        "loadUserProfile",
      )
      .mockReturnValue(null);

    await f.services.account.updateUsername(ALICE, "alicia");

    await expect(f.reaches()).resolves.toBe("alicia/books");
  });

  it.each([
    ["bound to its repository", 1],
    ["not yet bound", undefined],
  ])(
    "is refused once the owner's account is deleted (key %s)",
    async (_binding, repoId) => {
      const f = setup(repoId);
      await expect(f.reaches()).resolves.toBe("alice/books");
      await expect(f.pinReaches()).resolves.toBe("alice/books");

      await f.services.account.deleteAccount(ALICE);
      f.recreate();

      expect(f.key.revokedAt).toBeInstanceOf(Date);
      await expect(f.reaches()).resolves.toBeUndefined();
      await expect(f.pinReaches()).resolves.toBeUndefined();
    },
  );

  it("asks the PDP whether its holder can read the ledger only once its name has changed", async () => {
    const f = setup(1);
    const authorize = jest.spyOn(f.services.authorization, "authorize");
    await expect(f.reaches()).resolves.toBe("alice/books");
    expect(authorize).not.toHaveBeenCalled();

    await f.workflows.ledger.updateLedger({
      identity: ALICE,
      ledgerId: "alice/books",
      input: { name: "household" },
    });
    authorize.mockClear();

    await expect(f.reaches()).resolves.toBe("alice/household");
    expect(authorize).toHaveBeenCalledTimes(1);
    expect(authorize).toHaveBeenCalledWith(
      expect.objectContaining({
        action: AUTHORIZATION_ACTIONS.LEDGER_METADATA_READ,
        resource: "ledger:alice/household",
        principal: expect.objectContaining({
          userId: "usr_bob",
          method: "apikey",
          ledgerScope: "alice/household",
        }),
      }),
    );
  });

  // A collaborator removed before removal revoked anything, or a reader of a
  // ledger made private, kept a key that followed every rename.
  it("is refused after a rename once its holder cannot read the ledger, and introspects as inactive", async () => {
    const f = setup(1);
    const introspect = () =>
      f.services.tokenIntrospection.introspect(BOB, { token: PLAINTEXT });
    await expect(introspect()).resolves.toMatchObject({
      active: true,
      bio_ledger_scope: "alice/books",
    });

    f.members.get(1)!.delete("bob");
    // Under the name it was minted for, each request's own check decides.
    await expect(f.reaches()).resolves.toBe("alice/books");
    await f.workflows.ledger.updateLedger({
      identity: ALICE,
      ledgerId: "alice/books",
      input: { name: "household" },
    });

    await expect(f.reaches()).resolves.toBeUndefined();
    await expect(introspect()).resolves.toEqual({ active: false });
    // Refused, not revoked: the refusal lasts while the holder cannot read
    // the ledger. Removal through the API revokes the key itself.
    expect(f.key.revokedAt).toBeUndefined();
  });

  it.each([
    [
      "removed by the owner",
      (f: ReturnType<typeof setup>) =>
        f.workflows.ledgerCollaborators.deleteCollaborator({
          identity: ALICE,
          ledgerId: "alice/books",
          collaborator: "bob",
        }),
    ],
    [
      "leaving",
      (f: ReturnType<typeof setup>) =>
        f.workflows.ledgerCollaborators.leaveLedger({
          identity: BOB,
          ledgerId: "alice/books",
        }),
    ],
  ])(
    "is revoked when its holder is %s, and adding them back restores nothing",
    async (_how, end) => {
      const f = setup(1);
      await expect(f.reaches()).resolves.toBe("alice/books");

      await end(f);

      expect(f.members.get(1)!.has("bob")).toBe(false);
      expect(f.key.revokedAt).toBeInstanceOf(Date);
      expect(
        f.database.models.oauthGrant.revokeUserPinnedToLedger,
      ).toHaveBeenCalledWith(expect.anything(), "usr_bob", 1, "alice/books");
      f.members.get(1)!.set("bob", "read");
      await expect(f.reaches()).resolves.toBeUndefined();
    },
  );
});
