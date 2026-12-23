import { type DbExecutor } from "@/drizzle/drizzle";

/** One API key as everything above the model sees it — never the plaintext. */
export interface ApiKey {
  id: string;
  userId: string;
  name: string;
  keyDigest: string;
  keyPrefix: string;
  scopes: string[];
  ledgerScope?: string;
  ledgerScopeRepoId?: number;
  lastUsedAt?: Date;
  expiresAt?: Date;
  revokedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateApiKeyInput {
  id: string;
  userId: string;
  name: string;
  keyDigest: string;
  keyPrefix: string;
  scopes: string[];
  ledgerScope?: string;
  ledgerScopeRepoId?: number;
  expiresAt?: Date;
}

export interface IApiKeyModel {
  create(db: DbExecutor, input: CreateApiKeyInput): Promise<ApiKey>;
  /** Lookup for the authentication path. Returns revoked/expired rows too — the caller decides. */
  findByDigest(db: DbExecutor, keyDigest: string): Promise<ApiKey | null>;
  findById(db: DbExecutor, id: string): Promise<ApiKey | null>;
  /** A user's keys, newest first, revoked ones included so a list is a full account. */
  listByUserId(db: DbExecutor, userId: string): Promise<ApiKey[]>;
  countLiveByUserId(db: DbExecutor, userId: string, now: Date): Promise<number>;
  revoke(
    db: DbExecutor,
    id: string,
    ownerUserId: string,
    revokedAt: Date,
  ): Promise<ApiKey | null>;
  /**
   * Revokes every live key pinned to one ledger, whoever holds it: keys bound
   * to its repository, and keys not yet bound that name it as `ledgerId`.
   */
  revokePinnedToLedger(
    db: DbExecutor,
    repoId: number,
    ledgerId: string,
    revokedAt: Date,
  ): Promise<void>;
  /**
   * Revokes the live keys one user holds pinned to one ledger, as
   * `revokePinnedToLedger` picks them; every other user's keys stay.
   */
  revokeUserPinnedToLedger(
    db: DbExecutor,
    userId: string,
    repoId: number,
    ledgerId: string,
    revokedAt: Date,
  ): Promise<void>;
  touchLastUsedAt(db: DbExecutor, id: string, at: Date): Promise<void>;
  /** Binds a legacy (name-only) pin to its repository, once; never rebinds. */
  bindLedgerScopeRepoId(
    db: DbExecutor,
    id: string,
    repoId: number,
  ): Promise<void>;
  deleteByUserId(db: DbExecutor, userId: string): Promise<void>;
}
