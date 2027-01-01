import { type FavaApiClient, FavaApiError } from "@/foundation/fava";

/**
 * Whether the host, asked as its administrator, has no ledger with this ID.
 * Only its 404 says so.
 * @throws when the lookup fails, which says neither
 */
export async function isLedgerGone(
  favaAdminClient: FavaApiClient,
  ledgerRepoId: number,
): Promise<boolean> {
  try {
    await favaAdminClient.admin.getLedgerByRepoId(ledgerRepoId);
    return false;
  } catch (error) {
    if (error instanceof FavaApiError && error.status === 404) return true;
    throw error;
  }
}
