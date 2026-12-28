/**
 * What a return to the app re-reads: every query on screen, then the readers
 * Apollo does not watch. `refetchQueries({ include: "active" })` reaches only
 * observable queries; the Home budget panel reads its actuals with one-off
 * `client.query` calls that re-run when the ledger revision changes, so a
 * spend recorded elsewhere moved Net Worth and Recent Transactions but not the
 * panel beside them (w21/225).
 *
 * Never rejects: an offline return keeps what is on screen. Resolves to whether
 * each query was answered. Free of React Native and `@/` imports so the unit
 * runner can drive it.
 */
export async function refreshOnForeground(
  client: {
    refetchQueries: (options: { include: "active" }) => { results: unknown[] };
  },
  bumpLedgerRevision: () => void,
): Promise<boolean[]> {
  // Offline or failed: the cached data stays, and the readers that follow the
  // revision still get their turn.
  const { results } = client.refetchQueries({ include: "active" });
  const reads = await Promise.allSettled(results);
  bumpLedgerRevision();
  return reads.map(({ status }) => status === "fulfilled");
}
