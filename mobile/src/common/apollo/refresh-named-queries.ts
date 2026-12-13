/**
 * Watched queries refetched by name rather than all at once. A pull-to-refresh
 * on a tab must also reach two (w21/839): the bell in every tab header counts
 * the ledger's errors, and Accounts hides closed, emptied accounts by the
 * close dates it read; neither is the tab's own list, so a pull left both as
 * they were until the app was backgrounded.
 *
 * Free of React Native and `@/` imports so the unit runner can load it.
 */
export const LEDGER_ERROR_QUERIES = [
  "getLedgerErrors",
  "getLedgerErrorsBasic",
] as const;
export const ACCOUNT_CLOSE_DATE_QUERIES = ["LedgerAccountCloseDates"] as const;

/**
 * The watched documents that show the plan (w7/011): the only ones selecting
 * what a purchase moves, the tier, who bills it, its quotas and the store
 * switches. A granted purchase refetches these, not every mounted tab's
 * ledger queries. A refusal reads its plan fresh (`PlanOffer`), and so does
 * Delete Account (`AccountDeletionBilling`).
 */
export const PLAN_QUERIES = [
  "PlanScreen",
  "PlanSheet",
  "SubscriptionStatus",
  "PlanStoreBillingChange",
  "PlanStoreBilling",
  "PlanStoreStatus",
] as const;

/** Refetch the watched queries with these operation names. Never rejects: a pull offline keeps what is shown. */
export async function refetchNamedQueries(
  client: {
    refetchQueries: (options: { include: string[] }) => Promise<unknown>;
  },
  names: readonly string[],
): Promise<void> {
  try {
    await client.refetchQueries({ include: [...names] });
  } catch {
    // The tab's own refetch reports its failure.
  }
}
