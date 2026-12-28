import { useCallback } from "react";
import {
  useGetLedgerEntryContextQuery,
  useGetLedgerTransactionContextQuery,
} from "@/generated-graphql/graphql";
import { isUnsupportedDocumentError } from "@/common/graphql-unsupported";

/**
 * `loading` until the network has answered, over a cached copy too. The app's
 * default moves a query to a cache-only policy as soon as its request is out,
 * and Apollo then reports a cached copy as settled while the answer is still on
 * its way. The screen took the old copy's checksum for the one it showed, and
 * the answer for a change made meanwhile (w23-routine/494).
 */
const UNTIL_ANSWERED = { nextFetchPolicy: "cache-and-network" } as const;

/**
 * The entry context transaction detail shows, with the ledger's `generated_from`
 * (w21/508): the source entry's hash when this entry is a copy a plugin or the
 * pad pass generated, null when it is not, and undefined until it loads or on a
 * server older than the field. Such a server rejects the whole document, so the
 * context is then read without it, as `useLedgerErrors` does (w21/591).
 */
export function useTransactionContext(
  variables: { entryHash: string; ledgerId: string },
  skip: boolean,
) {
  const full = useGetLedgerTransactionContextQuery({
    variables,
    skip,
    ...UNTIL_ANSWERED,
  });
  const olderServer = isUnsupportedDocumentError(full.error);
  const basic = useGetLedgerEntryContextQuery({
    variables,
    skip: skip || !olderServer,
    ...UNTIL_ANSWERED,
  });
  const source = olderServer ? basic : full;

  const fullRefetch = full.refetch;
  const basicRefetch = basic.refetch;
  const refetch = useCallback(
    () => (olderServer ? basicRefetch() : fullRefetch()),
    [olderServer, basicRefetch, fullRefetch],
  );

  return {
    data: source.data,
    loading: source.loading,
    error: source.error,
    refetch,
    generatedFrom: olderServer
      ? undefined
      : full.data?.getLedgerEntryContext?.generated_from,
  };
}
