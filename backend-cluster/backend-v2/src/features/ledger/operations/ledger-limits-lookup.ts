import { LEDGER_OWNER_NOT_FOUND_HINT } from "@/shared/errors/lookup-hints";
import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models/types";
import {
  getUserTierLimits,
  type TierDeps,
} from "@/features/stripe/operations/get-user-tier";
import type { CacheHelper } from "@/shared/cache";
import { NotFoundError } from "@/shared/errors";

/** Everything the lookup needs, so callers outside `AdminService` can supply it. */
export interface LedgerLimitsLookupDeps extends TierDeps {
  models: Pick<IModels, "user" | "paidCustomer">;
  db: DbExecutor;
  cacheHelper: CacheHelper;
}

/** The limits a ledger owner's plan puts on each of their ledgers; -1 is unlimited. */
export interface LedgerLimits {
  maxDirectives: number;
  /** KB, 1 MB = 1024 KB, over every file in the ledger's `main` tree. */
  maxRepoSizeKb: number;
}

/**
 * A ledger owner's per-ledger limits, from one tier resolution: the ledger
 * service checks a write's directive count and its size against the same
 * answer, so a write costs one lookup however many limits it is held to
 * (`getUserTier` reads Stripe live for a Stripe customer).
 *
 * Shared by `AdminService.getLedgerLimits`, the git proxy, merges and the
 * ledger size read, so none of them can answer from a second implementation:
 * reading `TIER_LIMITS` directly would skip store plans (ADR 001), and the
 * two-implementations trap is the w1/m15 lesson.
 *
 * Throws `NotFoundError` when no user owns `ledgerUsername`. Enforcement points
 * fail open on that, deliberately — see `evaluateDirectiveLimit`.
 */
export async function lookupLedgerLimits(
  deps: LedgerLimitsLookupDeps,
  ledgerUsername: string,
): Promise<LedgerLimits> {
  return (await lookupLedgerOwner(deps, ledgerUsername)).limits;
}

/** A ledger's owner, by account id, and the limits their plan sets. */
export interface LedgerOwner {
  ownerId: string;
  limits: LedgerLimits;
}

/**
 * {@link lookupLedgerLimits}, with the owner's account id beside them, for a
 * limit that is counted per owner (the git proxies' daily push budget).
 */
export async function lookupLedgerOwner(
  deps: LedgerLimitsLookupDeps,
  ledgerUsername: string,
): Promise<LedgerOwner> {
  const user = await deps.models.user.getUserByUsername(
    deps.db,
    ledgerUsername,
  );
  if (!user) {
    throw new NotFoundError(
      "User",
      ledgerUsername,
      LEDGER_OWNER_NOT_FOUND_HINT,
    );
  }

  const tierLimits = await getUserTierLimits({
    stripe: deps.stripe,
    stores: deps.stores,
    userId: user.id,
  });

  return {
    ownerId: user.id,
    limits: {
      maxDirectives: tierLimits.maxDirectives,
      maxRepoSizeKb: tierLimits.maxRepoSizeKb,
    },
  };
}
