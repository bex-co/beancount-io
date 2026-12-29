import { LedgerPublicKeyService } from "../ledger-public-key-service";
import {
  AUTHORIZATION_ACTIONS,
  userResource,
} from "@/server/api/authorization";
import { BadUserInputError, ErrorCategory } from "@/shared/errors";

const identity = {
  userId: "usr_alice",
  method: "session",
  scopes: new Set<string>(),
} as const;

const key = {
  id: 7,
  fingerprint: "SHA256:test",
  key: "ssh-ed25519 AAAA",
  last_used_at: null,
  title: "automation",
  created_at: "2026-08-31T00:00:00Z",
};

describe("LedgerPublicKeyService authorization", () => {
  const listPublicKeys = jest.fn();
  const getPublicKey = jest.fn();
  const createPublicKey = jest.fn();
  const deletePublicKey = jest.fn();
  const getApiContext = jest.fn();
  const authorizeOrThrow = jest.fn();
  let service: LedgerPublicKeyService;

  beforeEach(() => {
    jest.clearAllMocks();
    authorizeOrThrow.mockResolvedValue({ allowed: true });
    listPublicKeys.mockResolvedValue({
      data: { success: true, data: [key] },
    });
    getPublicKey.mockResolvedValue({ data: { success: true, data: key } });
    createPublicKey.mockResolvedValue({ data: { success: true, data: key } });
    deletePublicKey.mockResolvedValue({
      data: { success: true, data: null },
    });
    getApiContext.mockResolvedValue({
      favaApiClient: {
        keys: {
          listPublicKeys,
          getPublicKey,
          createPublicKey,
          deletePublicKey,
        },
      },
    });
    service = new LedgerPublicKeyService(
      { getApiContext } as never,
      { authorizeOrThrow } as never,
      jest.fn(),
    );
  });

  it.each([
    [
      AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_LIST,
      () => service.listPublicKeys(identity, { page: 2, limit: 5 }),
    ],
    [
      AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_READ,
      () => service.getPublicKey(identity, 7),
    ],
    [
      AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_CREATE,
      () =>
        service.createPublicKey(identity, {
          key: key.key,
          title: key.title,
          readOnly: false,
        }),
    ],
    [
      AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_DELETE,
      () => service.deletePublicKey(identity, 7),
    ],
  ] as const)("authorizes %s before Fava key work", async (action, invoke) => {
    await invoke();
    expect(authorizeOrThrow).toHaveBeenCalledWith({
      principal: identity,
      action,
      resource: userResource(identity.userId),
    });
    expect(authorizeOrThrow.mock.invocationCallOrder[0]).toBeLessThan(
      getApiContext.mock.invocationCallOrder[0],
    );
  });

  it("performs no Fava work when authorization is denied", async () => {
    authorizeOrThrow.mockRejectedValueOnce(new Error("denied"));
    await expect(service.deletePublicKey(identity, 7)).rejects.toThrow(
      "denied",
    );
    expect(getApiContext).not.toHaveBeenCalled();
    expect(deletePublicKey).not.toHaveBeenCalled();
  });

  it.each([1.5, 0, -1, Number.NaN])(
    "refuses key id %s as bad input before any Fava work",
    async (keyId) => {
      await expect(service.deletePublicKey(identity, keyId)).rejects.toThrow(
        BadUserInputError,
      );
      await expect(service.getPublicKey(identity, keyId)).rejects.toThrow(
        BadUserInputError,
      );
      expect(getApiContext).not.toHaveBeenCalled();
      expect(deletePublicKey).not.toHaveBeenCalled();
    },
  );

  it("preserves key mapping and API inputs after authorization", async () => {
    await expect(service.listPublicKeys(identity)).resolves.toEqual([
      {
        id: 7,
        fingerprint: "SHA256:test",
        key: "ssh-ed25519 AAAA",
        lastUsedAt: undefined,
        title: "automation",
        createdAt: "2026-08-31T00:00:00Z",
      },
    ]);
    await service.createPublicKey(identity, {
      key: key.key,
      title: key.title,
      readOnly: false,
    });
    await service.createPublicKey(identity, { key: key.key, title: key.title });
    expect(createPublicKey.mock.calls).toEqual([
      [{ key: key.key, title: key.title, read_only: false }],
      [{ key: key.key, title: key.title, read_only: undefined }],
    ]);
  });

  // The Git host stores every account SSH key as writable, so a read-only
  // request cannot be honoured and is refused instead of creating a key that
  // can push.
  it("refuses a read-only key as bad input before authorization or Fava work", async () => {
    const refused = service.createPublicKey(identity, {
      key: key.key,
      title: key.title,
      readOnly: true,
    });
    await expect(refused).rejects.toBeInstanceOf(BadUserInputError);
    await expect(refused).rejects.toMatchObject({
      category: ErrorCategory.BAD_USER_INPUT,
      metadata: {
        field: "readOnly",
        hint: expect.stringContaining("ledger.read API key"),
      },
    });
    expect(authorizeOrThrow).not.toHaveBeenCalled();
    expect(getApiContext).not.toHaveBeenCalled();
    expect(createPublicKey).not.toHaveBeenCalled();
  });

  // w31-routine/012: the page signal reads an omitted limit as a page of 30, so the
  // host must be asked for exactly that rather than its own default.
  it("sends the default page and size when the caller sends none", async () => {
    await service.listPublicKeys(identity);
    await service.listPublicKeys(identity, { page: 3 });
    await service.listPublicKeys(identity, { page: 2, limit: 5 });
    expect(listPublicKeys.mock.calls).toEqual([
      [{ page: 1, limit: 30 }],
      [{ page: 3, limit: 30 }],
      [{ page: 2, limit: 5 }],
    ]);
  });
});
