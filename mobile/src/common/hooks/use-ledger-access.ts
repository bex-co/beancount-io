import { useReactiveVar } from "@apollo/client";
import { ledgerVar } from "@/common/vars";
import { useGetLedgerQuery } from "@/generated-graphql/graphql";
import { selectCanWrite } from "@/common/ledger-access";
import { useGuest } from "@/common/guest/guest-context";

const nothingToRead = async () => undefined;

export function useLedgerAccess() {
  const guest = useGuest();
  const ledgerId = useReactiveVar(ledgerVar);
  const skip = !!guest || !ledgerId;
  const { data, error, loading, refetch } = useGetLedgerQuery({
    variables: { ledgerId: ledgerId ?? "" },
    skip,
    fetchPolicy: "cache-and-network",
  });
  return {
    canWrite: selectCanWrite({ guest: !!guest, ledgerId, data, error }),
    loading,
    error,
    // A screen's Try again and pull re-read this too: a failed first read
    // hides every write control until it is read again (w23-routine/360).
    // Apollo's refetch sends even a skipped read, so a guest, or no ledger
    // yet, re-reads nothing.
    refetch: skip ? nothingToRead : refetch,
  };
}
