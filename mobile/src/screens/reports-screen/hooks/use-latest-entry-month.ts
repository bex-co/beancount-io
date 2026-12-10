import { useQueryShellQuery } from "@/generated-graphql/graphql";
import {
  latestEntryMonth,
  latestEntryThroughBql,
} from "../selectors/latest-entry-month";

/**
 * The month of the ledger's latest entry dated on or before `today`, which
 * Reports' ranges end on (w23-routine/320). Null while it loads, when it fails
 * or finds nothing, and when skipped; Reports then keeps the statement's own
 * anchor. A write evicts it with every other `queryShell` read; `refetch` asks
 * again for a pull to refresh.
 */
export function useLatestEntryMonth(
  ledgerId: string | null | undefined,
  today: string,
  skip = false,
): { month: string | null; refetch: () => Promise<unknown> } {
  const { data, refetch } = useQueryShellQuery({
    variables: {
      ledgerId: ledgerId ?? "",
      query: latestEntryThroughBql(today),
    },
    skip: skip || !ledgerId,
  });
  return { month: latestEntryMonth(data?.queryShell?.table), refetch };
}
