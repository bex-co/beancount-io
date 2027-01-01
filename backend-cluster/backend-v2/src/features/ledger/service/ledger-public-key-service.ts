import { unwrapFavaResponse } from "@/foundation/fava";
import { assertHostPage, HOST_DEFAULT_LIMIT } from "@/shared/host-page";
import type { NotifyAccessAdded } from "@/features/auth/operations/access-added-mail";
import type { IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import type { Identity } from "@/server/api/identity";
import {
  AUTHORIZATION_ACTIONS,
  type IAuthorizationService,
  userResource,
} from "@/server/api/authorization";
import { BadUserInputError } from "@/shared/errors";
import {
  explainUnconfirmed,
  REPEATABLE_HINT,
} from "@/features/ledger/utils/unconfirmed-write";

export type PublicKeyData = {
  id: number;
  fingerprint: string;
  key: string;
  lastUsedAt: string | undefined;
  title: string;
  createdAt: string;
};

export interface ILedgerPublicKeyService {
  listPublicKeys(
    identity: Identity,
    opts?: { page?: number; limit?: number },
  ): Promise<PublicKeyData[]>;

  getPublicKey(identity: Identity, keyId: number): Promise<PublicKeyData>;

  createPublicKey(
    identity: Identity,
    input: { key: string; title: string; readOnly?: boolean },
  ): Promise<PublicKeyData>;

  deletePublicKey(identity: Identity, keyId: number): Promise<{ id: number }>;
}

// GraphQL types keyId as a Float, so the adapters' schemas cannot be the only
// guard: a fractional id is truncated downstream and deletes another key.
function assertKeyId(keyId: number): void {
  if (!Number.isSafeInteger(keyId) || keyId <= 0) {
    throw new BadUserInputError("keyId must be a positive integer", "keyId");
  }
}

// The Git host stores every account SSH key as writable and ignores a
// read-only flag, so a key asked for as read-only could still push. Refuse
// the request instead of creating a key that does not match it.
function assertWritableKey(readOnly: boolean | undefined): void {
  if (readOnly === true) {
    throw new BadUserInputError(
      "Read-only SSH keys aren't supported; every SSH key can push to the ledgers its owner can write.",
      "readOnly",
      "Omit readOnly or send false. For read-only access, use a ledger.read API key over HTTPS.",
    );
  }
}

export class LedgerPublicKeyService implements ILedgerPublicKeyService {
  constructor(
    private readonly favaClientFactory: IFavaClientFactory,
    private readonly authorization: IAuthorizationService,
    private readonly notifyAccessAdded: NotifyAccessAdded,
  ) {}

  async listPublicKeys(
    identity: Identity,
    opts?: { page?: number; limit?: number },
  ): Promise<PublicKeyData[]> {
    // The default size is sent, not left to the host, so the page signal
    // knows what a full page is (w31-routine/012).
    const page = opts?.page ?? 1;
    const limit = opts?.limit ?? HOST_DEFAULT_LIMIT;
    assertHostPage(page, limit);
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_LIST,
      resource: userResource(identity.userId),
    });
    const { favaApiClient } = await this.favaClientFactory.getApiContext(
      identity.userId,
    );
    const data = await unwrapFavaResponse(
      favaApiClient.keys.listPublicKeys({ page, limit }),
      "list public keys",
    );
    return data.map((key) => ({
      id: key.id,
      fingerprint: key.fingerprint,
      key: key.key,
      lastUsedAt: key.last_used_at || undefined,
      title: key.title,
      createdAt: key.created_at,
    }));
  }

  async getPublicKey(
    identity: Identity,
    keyId: number,
  ): Promise<PublicKeyData> {
    assertKeyId(keyId);
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_READ,
      resource: userResource(identity.userId),
    });
    const { favaApiClient } = await this.favaClientFactory.getApiContext(
      identity.userId,
    );
    const data = await unwrapFavaResponse(
      favaApiClient.keys.getPublicKey(keyId),
      "get public key",
    );
    return {
      id: data.id,
      fingerprint: data.fingerprint,
      key: data.key,
      lastUsedAt: data.last_used_at || undefined,
      title: data.title,
      createdAt: data.created_at,
    };
  }

  async createPublicKey(
    identity: Identity,
    input: { key: string; title: string; readOnly?: boolean },
  ): Promise<PublicKeyData> {
    assertWritableKey(input.readOnly);
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_CREATE,
      resource: userResource(identity.userId),
    });
    const { favaApiClient } = await this.favaClientFactory.getApiContext(
      identity.userId,
    );
    const data = await explainUnconfirmed(REPEATABLE_HINT, () =>
      unwrapFavaResponse(
        favaApiClient.keys.createPublicKey({
          key: input.key,
          title: input.title,
          read_only: input.readOnly,
        }),
        "create public key",
      ),
    );
    this.notifyAccessAdded(identity, identity.userId, {
      kind: "ssh-key",
      title: data.title,
      fingerprint: data.fingerprint,
    });

    return {
      id: data.id,
      fingerprint: data.fingerprint,
      key: data.key,
      lastUsedAt: data.last_used_at || undefined,
      title: data.title,
      createdAt: data.created_at,
    };
  }

  async deletePublicKey(
    identity: Identity,
    keyId: number,
  ): Promise<{ id: number }> {
    assertKeyId(keyId);
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_DELETE,
      resource: userResource(identity.userId),
    });
    const { favaApiClient } = await this.favaClientFactory.getApiContext(
      identity.userId,
    );
    await explainUnconfirmed(REPEATABLE_HINT, () =>
      unwrapFavaResponse(
        favaApiClient.keys.deletePublicKey(keyId),
        "delete public key",
      ),
    );

    return { id: keyId };
  }
}
