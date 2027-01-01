import { useCallback } from "react";
import { useApolloClient } from "@apollo/client";
import { useAddEntriesMutation } from "@/generated-graphql/graphql";
import { invalidateLedgerData } from "@/common/apollo/invalidate-ledger";
import { useEntryWrite } from "@/common/entry-write";
import { addEntriesSucceeded } from "./add-entries-result";

/**
 * Writes new directives to the ledger and invalidates everything derived from
 * it. The invalidation lives here rather than at the call sites so both entry
 * points — the quick-add flow and the multi-leg screen — inherit it.
 *
 * It is the save's only refresh. It re-reads every watched read once, the
 * screen that opened the add flow included, and bumps `ledgerRevisionVar` for
 * the readers Apollo does not watch. Home and Transactions used to register a
 * refetch of their own for the add flow to run after the save; it went out
 * beside this one, and a save from Home's + sent 11 of Home's reads twice
 * (w23-routine/400).
 */
export const useAddEntriesToRemote = () => {
  const client = useApolloClient();
  const [mutate, { error, data }] = useAddEntriesMutation();
  const entryWrite = useEntryWrite();

  const mutateAndInvalidate = useCallback<typeof mutate>(
    async (options) => {
      // Retry-safe (w3-routine/m61): a resend of the same entries reuses the id.
      const result = await entryWrite.send(() =>
        mutate({
          ...options,
          variables:
            options?.variables && entryWrite.withRequestId(options.variables),
        }),
      );
      // Only on a real write. `addEntries` reports rejection in the payload,
      // not by throwing.
      if (addEntriesSucceeded(result)) {
        void invalidateLedgerData(client, "entries");
      }
      return result;
    },
    [client, entryWrite, mutate],
  );

  return {
    error,
    mutate: mutateAndInvalidate,
    data,
    startAnother: entryWrite.startAnother,
  };
};
