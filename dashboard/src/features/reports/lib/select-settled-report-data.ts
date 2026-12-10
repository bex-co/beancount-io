import { NetworkStatus } from "@apollo/client";

/** Apollo keeps the current scope's data during a same-variable refetch. */
export function isPendingReportRead({
  loading,
  networkStatus,
  data,
}: {
  loading: boolean;
  networkStatus?: NetworkStatus;
  data?: unknown;
}): boolean {
  return loading && (networkStatus !== NetworkStatus.refetch || data == null);
}

/**
 * Financial report reads must not present retained Apollo `previousData` under
 * a newly selected conversion, interval, filter, or ledger. A pending change
 * of scope withholds settled results until its own data arrives.
 */
export function selectSettledReportData<T>(
  loading: boolean,
  data: T | null | undefined,
): { pending: true } | { pending: false; data: T | undefined } {
  if (loading) {
    return { pending: true };
  }
  return { pending: false, data: data ?? undefined };
}
