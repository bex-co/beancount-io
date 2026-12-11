import { config } from "@/config";
import { logger } from "@/shared/logger";

const log = logger.child({ module: "backend-v2-limits" });

/**
 * A ledger owner's per-ledger plan limits; -1 is unlimited, null unknown.
 * Every check treats null as "skip" (fail open).
 */
export interface LedgerLimits {
  maxDirectives: number | null;
  /** KB, 1 MB = 1024 KB, over every blob in the ledger's `main` tree. */
  maxRepoSizeKb: number | null;
}

const UNKNOWN: LedgerLimits = { maxDirectives: null, maxRepoSizeKb: null };

const numberOrNull = (value: unknown) =>
  typeof value === "number" ? value : null;

/**
 * Both of the ledger owner's limits from backend-v2's admin endpoint, in one
 * request, so a write checked against the directive and the size limit costs
 * one tier lookup there (backend-v2 reads Stripe live for a Stripe customer).
 * Never rejects: every failure is an unknown limit.
 */
export async function getLedgerLimits(
  ledgerUsername: string,
): Promise<LedgerLimits> {
  const { hostName, httpPort, adminToken } = config.backendV2;
  if (!adminToken) {
    log.warn(
      "BACKEND_V2_ADMIN_TOKEN not configured; skipping ledger limit checks",
    );
    return UNKNOWN;
  }
  try {
    const res = await fetch(
      `http://${hostName}:${httpPort}/api/admin/ledger-limits/${encodeURIComponent(ledgerUsername)}`,
      { headers: { "x-admin-token": adminToken } },
    );
    if (!res.ok) return UNKNOWN;
    const body = (await res.json()) as {
      maxDirectives?: unknown;
      maxRepoSizeKb?: unknown;
    };
    return {
      maxDirectives: numberOrNull(body.maxDirectives),
      // An older backend-v2 sends no size limit: unknown, so no size check.
      maxRepoSizeKb: numberOrNull(body.maxRepoSizeKb),
    };
  } catch (err) {
    log.warn("ledger-limits lookup failed; skipping checks", { err });
    return UNKNOWN;
  }
}
