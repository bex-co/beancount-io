import { useEffect } from "react";
import { useReactiveVar } from "@apollo/client";
import { ledgerVar } from "@/common/vars";
import { useAwaitsLedger } from "@/common/opening-ledger";
import { useGetLedgerQuery } from "@/generated-graphql/graphql";
import { selectCanWrite, selectUnknownAccess } from "@/common/ledger-access";
import { useGuest } from "@/common/guest/guest-context";
import { rereadOnServerAnswer } from "@/common/apollo/server-answers";

const nothingToRead = async () => undefined;

export function useLedgerAccess() {
  const guest = useGuest();
  const ledgerId = useReactiveVar(ledgerVar);
  // Until a link's ledger is selected this would be the previous one's access:
  // a form the link opened took entries for it, or said "read-only" because of
  // it (w23-routine/464).
  const awaiting = useAwaitsLedger() && !guest;
  const skip = !!guest || !ledgerId || awaiting;
  const {
    data,
    error,
    loading: reading,
    refetch,
  } = useGetLedgerQuery({
    variables: { ledgerId: ledgerId ?? "" },
    skip,
    fetchPolicy: "cache-and-network",
  });
  const loading = reading || awaiting;
  // A first read that failed in transit hides every write control until it
  // is read again, and a screen's Try again or pull re-reads only its own
  // reads: Accounts, Transactions and Files kept no + after theirs
  // (w23-routine/360, w23-routine/361). So it reads again as soon as the
  // server answers anything. Cached permissions are kept on a failed refetch
  // (w21/151), and a refusal is an answer, so neither waits on this.
  const unread = !skip && !data && Boolean(error?.networkError);
  useEffect(
    () => (unread ? rereadOnServerAnswer("GetLedger", refetch) : undefined),
    [unread, refetch],
  );
  return {
    canWrite: selectCanWrite({ guest: !!guest, ledgerId, data, error }),
    unknownAccess: selectUnknownAccess({
      guest: !!guest,
      ledgerId,
      data,
      error,
      loading,
    }),
    loading,
    error,
    // LedgerWriteGuard's and the file editor's Try again. Apollo's refetch
    // sends even a skipped read, so a guest, or no ledger yet, re-reads
    // nothing.
    refetch: skip ? nothingToRead : refetch,
  };
}
