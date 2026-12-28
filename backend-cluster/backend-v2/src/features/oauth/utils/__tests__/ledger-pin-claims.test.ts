import { MemoryAdapter } from "../../data/memory-adapter";
import { grantLedgerPins, ledgerPinClaims } from "../ledger-pin-claims";

jest.mock("@/shared/logger", () => ({
  logger: {
    child: () => ({
      debug: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
    }),
  },
}));

/** A grant's stored pin: `repoId` is what consent bound, if anything. */
function grantWith(repoId?: number) {
  return {
    boundRepoId: jest.fn(async () => repoId),
    bind: jest.fn(async (_repoId: number) => undefined),
  };
}

describe("ledgerPinClaims (w23-routine/065)", () => {
  describe("a grant consent bound to a repository", () => {
    it("replays the bound repository without looking the name up", async () => {
      const grant = grantWith(42);
      const resolve = jest.fn();
      await expect(
        ledgerPinClaims("usr_1:alice/main", grant, resolve),
      ).resolves.toEqual({ ledger_id: "alice/main", ledger_repo_id: 42 });
      expect(resolve).not.toHaveBeenCalled();
      expect(grant.bind).not.toHaveBeenCalled();
    });

    it("keeps the bound repository when the name now belongs to a recreated ledger", async () => {
      // Repository 42 was deleted and alice/main recreated as 99: the token
      // still names 42, which verification then refuses.
      const grant = grantWith(42);
      const resolve = jest.fn(async () => ({ repoId: 99 }));
      await expect(
        ledgerPinClaims("usr_1:alice/main", grant, resolve),
      ).resolves.toEqual({ ledger_id: "alice/main", ledger_repo_id: 42 });
      expect(grant.bind).not.toHaveBeenCalled();
    });
  });

  describe("a grant approved before consent recorded the repository", () => {
    it("binds it once, to the repository its name is now", async () => {
      const grant = grantWith(undefined);
      const resolve = jest.fn(async () => ({ repoId: 42 }));
      await expect(
        ledgerPinClaims("usr_1:alice/main", grant, resolve),
      ).resolves.toEqual({ ledger_id: "alice/main", ledger_repo_id: 42 });
      expect(resolve).toHaveBeenCalledWith({ name: "alice/main" });
      expect(grant.bind).toHaveBeenCalledTimes(1);
      expect(grant.bind).toHaveBeenCalledWith(42);
    });

    it("binds nothing when the pinned ledger no longer exists", async () => {
      const grant = grantWith(undefined);
      await expect(
        ledgerPinClaims("usr_1:alice/gone", grant, async () => null),
      ).resolves.toEqual({
        ledger_id: "alice/gone",
        ledger_repo_id: undefined,
      });
      expect(grant.bind).not.toHaveBeenCalled();
    });

    it("binds nothing when the name resolves to no repository", async () => {
      const grant = grantWith(undefined);
      await expect(
        ledgerPinClaims("usr_1:alice/gone", grant, async () => ({})),
      ).resolves.toEqual({
        ledger_id: "alice/gone",
        ledger_repo_id: undefined,
      });
      expect(grant.bind).not.toHaveBeenCalled();
    });

    it("still issues the token for the current repository when binding fails", async () => {
      const grant = grantWith(undefined);
      grant.bind.mockRejectedValueOnce(new Error("storage down"));
      await expect(
        ledgerPinClaims("usr_1:alice/main", grant, async () => ({
          repoId: 42,
        })),
      ).resolves.toEqual({ ledger_id: "alice/main", ledger_repo_id: 42 });
    });

    it("lets a failed lookup refuse the token instead of issuing it unpinned", async () => {
      const grant = grantWith(undefined);
      await expect(
        ledgerPinClaims("usr_1:alice/main", grant, async () => {
          throw new Error("lookup down");
        }),
      ).rejects.toThrow(/lookup down/);
      expect(grant.bind).not.toHaveBeenCalled();
    });
  });

  it("lets a failed read of the stored pin refuse the token", async () => {
    const grant = grantWith(undefined);
    grant.boundRepoId.mockRejectedValueOnce(new Error("storage down"));
    const resolve = jest.fn(async () => ({ repoId: 42 }));
    await expect(
      ledgerPinClaims("usr_1:alice/main", grant, resolve),
    ).rejects.toThrow(/storage down/);
    expect(resolve).not.toHaveBeenCalled();
  });

  it("takes the repository the name is now for a token minted under no grant", async () => {
    const resolve = jest.fn(async () => ({ repoId: 42 }));
    await expect(
      ledgerPinClaims("usr_1:alice/main", undefined, resolve),
    ).resolves.toEqual({ ledger_id: "alice/main", ledger_repo_id: 42 });
  });

  it("keeps a colon inside the ledger part of the account id", async () => {
    const resolve = jest.fn(async () => ({ repoId: 1 }));
    await ledgerPinClaims("usr_1:alice/we:ird", grantWith(undefined), resolve);
    expect(resolve).toHaveBeenCalledWith({ name: "alice/we:ird" });
  });

  it("issues no pin claims, and does no lookup, for an unpinned grant", async () => {
    const grant = grantWith(42);
    const resolve = jest.fn();
    await expect(ledgerPinClaims("usr_1", grant, resolve)).resolves.toEqual({
      ledger_id: undefined,
    });
    expect(grant.boundRepoId).not.toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();
  });
});

describe("grantLedgerPins", () => {
  const LIFETIME_SECONDS = 365 * 24 * 60 * 60;
  const grant = { grantId: "grant_1", accountId: "usr_1:alice/main" };

  it("stores the repository beside the grant, with its account, for the given lifetime", async () => {
    const store = new MemoryAdapter("LedgerPinStoreTest");
    const upsert = jest.spyOn(store, "upsert");
    const pins = grantLedgerPins(store, LIFETIME_SECONDS);

    await expect(pins.of(grant).boundRepoId()).resolves.toBeUndefined();
    await pins.of(grant).bind(42);

    expect(upsert).toHaveBeenCalledWith(
      "grant_1",
      { grantId: "grant_1", accountId: "usr_1:alice/main", ledgerRepoId: 42 },
      LIFETIME_SECONDS,
    );
    await expect(pins.of(grant).boundRepoId()).resolves.toBe(42);
    await expect(
      pins.of({ ...grant, grantId: "grant_2" }).boundRepoId(),
    ).resolves.toBeUndefined();
  });

  it.each([0, -1, 1.5, "42", null])(
    "reads a stored repository of %p as none",
    async (stored) => {
      const store = new MemoryAdapter("LedgerPinStoreTest");
      await store.upsert("grant_odd", { ledgerRepoId: stored }, 60);
      await expect(
        grantLedgerPins(store, LIFETIME_SECONDS)
          .of({ ...grant, grantId: "grant_odd" })
          .boundRepoId(),
      ).resolves.toBeUndefined();
    },
  );

  it("forgets a grant's repository", async () => {
    const store = new MemoryAdapter("LedgerPinStoreTest");
    const pins = grantLedgerPins(store, LIFETIME_SECONDS);
    await pins.of(grant).bind(42);
    await pins.forget(grant.grantId);
    await expect(pins.of(grant).boundRepoId()).resolves.toBeUndefined();
  });
});
