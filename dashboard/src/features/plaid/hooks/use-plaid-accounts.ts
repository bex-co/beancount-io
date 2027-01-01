import { useCallback } from "react";
import { makeVar, NetworkStatus, type ApolloCache } from "@apollo/client";
import {
  useApolloClient,
  useQuery,
  useMutation,
  useReactiveVar,
} from "@apollo/client/react";
import { useLedgerWriteRefresh } from "@/common/hooks/use-apollo-cache";
import { useAskedQuery } from "@/common/hooks/use-asked-query";
import { useOptionalRead } from "@/common/hooks/use-read-failure";
import {
  GetPlaidItemDisconnectDocument,
  GetPlaidItemsDocument,
  GetPlaidAccountsDocument,
  GetPlaidAccountsForLedgerDocument,
  GetUnsyncedPlaidTransactionsDocument,
  UpdatePlaidAccountMappingDocument,
  UpdatePlaidAccountCurrencyDocument,
  UnlinkPlaidItemDocument,
  SyncPlaidTransactionsDocument,
  SuggestPlaidTransactionCategoriesDocument,
  SuggestPlaidAccountMappingDocument,
  SubmitPlaidTransactionsToLedgerDocument,
  DeletePlaidTransactionsDocument,
} from "@/graphql/definitions";
import type { PlaidItem } from "../types";
import { useBankListRereads } from "./use-bank-list-rereads";
import {
  isBankConnectionEnded,
  isBankLinkUnreadable,
  isBankLoginRequired,
} from "../utils/bank-refusal-reason";

/**
 * The banks disconnected in this tab, which no page shows from then on.
 * Reading the list again would not do: until that read answers, or when it
 * fails, the page would still show the bank. Nor would evicting the bank from
 * the cache: after a Refresh that failed the page shows a list that the cache
 * no longer holds, and a read that was under way brings the old list back
 * (w31-routine/695). A bank that is connected again gets a new id.
 */
const disconnectedBanks = makeVar<ReadonlySet<string>>(new Set());
export const wasBankDisconnected = (itemId: string) =>
  disconnectedBanks().has(itemId);

/** With `showsSyncs`, for a page that shows how each bank's last sync ended, one
 * that failed is asked about again after a while. */
export function usePlaidItems(ledgerId: string, { showsSyncs = false } = {}) {
  const disconnected = useReactiveVar(disconnectedBanks);
  const query = useQuery(GetPlaidItemsDocument, {
    variables: { ledgerId },
    // The server repeats a failed sync by itself, so the list is read each time
    // a page opens, and the known one is shown meanwhile.
    fetchPolicy: "cache-and-network",
    // A bank action evicts the list and reads it, once.
    nextFetchPolicy: "cache-first",
  });
  const { data, loading, networkStatus, error, refetch } = query;
  const items = (data?.getPlaidItems || []).filter(
    ({ id }) => !disconnected.has(id),
  );
  useBankListRereads(
    query,
    ledgerId,
    showsSyncs && items.some(({ lastSync }) => lastSync?.status === "failed"),
  );

  return {
    items,
    /** Whether this ledger's list was read: until then no banks means unknown. */
    hasList: Boolean(data),
    loading,
    /** After a bank action, or because the reader asked, and not only because
     * the page has opened. */
    rereading: networkStatus === NetworkStatus.refetch,
    error,
    refetch,
  };
}

export function usePlaidAccountsForItem(
  ledgerId: string,
  itemId: string | null,
) {
  const { data, loading, error, refetch } = useQuery(GetPlaidAccountsDocument, {
    variables: { itemId: itemId || "", ledgerId },
    skip: !itemId,
  });

  return {
    accounts: data?.getPlaidAccounts || [],
    /** Whether a read has succeeded: until then no accounts means unknown. */
    hasList: Boolean(data),
    loading,
    error,
    refetch,
  };
}

/**
 * Every Plaid account in the ledger, each carrying its institution name.
 *
 * Use this for ledger-wide pickers: it returns accounts that currently have no
 * transactions to review, which deriving options from fetched rows cannot.
 */
export function usePlaidAccountsForLedger(ledgerId: string) {
  const { data, loading, error, refetch } = useQuery(
    GetPlaidAccountsForLedgerDocument,
    {
      variables: { ledgerId },
      // Read again with the staged rows, which may be those of a bank
      // connected since.
      fetchPolicy: "cache-and-network",
    },
  );

  return {
    accounts: data?.getPlaidAccountsForLedger || [],
    /** Whether a read has succeeded: until then no accounts means unknown. */
    hasList: Boolean(data),
    loading,
    error,
    refetch,
  };
}

export function useUnsyncedTransactions(
  ledgerId: string,
  accountId?: string | null,
) {
  const { data, loading, error, refetch } = useQuery(
    GetUnsyncedPlaidTransactionsDocument,
    {
      variables: { accountId: accountId || undefined, ledgerId },
      fetchPolicy: "cache-and-network",
    },
  );

  return {
    transactions: data?.getUnsyncedPlaidTransactions || [],
    /** Whether a read has succeeded: until then no rows means unknown, not none. */
    hasList: Boolean(data),
    // Reading the list again keeps it on screen, with the dialog above it.
    loading: loading && !data,
    error,
    refetch,
  };
}

/**
 * Reads the bank list again after a bank action, and with `rows` the staged
 * rows. The views that show them read them, so a failed read is their own error
 * and raises their refresh toast. It never rejects: the action is reported by
 * its own result (w31-routine/692).
 */
export function useRefreshBankLists() {
  const client = useApolloClient();
  return useCallback(
    async ({ rows = false } = {}) => {
      const { results } = client.refetchQueries({
        include: rows
          ? [GetPlaidItemsDocument, GetUnsyncedPlaidTransactionsDocument]
          : [GetPlaidItemsDocument],
        // The reader may have left the page: the next one to show the banks
        // reads them. The rows are read each time a page opens.
        updateCache: (cache) => {
          cache.evict({ id: "ROOT_QUERY", fieldName: "getPlaidItems" });
        },
      });
      await Promise.allSettled(results);
    },
    [client],
  );
}

/** Puts what was saved on the account here, and not only by reading the list
 * again: until that read answers, or when it fails, the page would still show
 * the old value and offer a suggestion that was accepted (w31-routine/693). */
function writeSavedAccount(
  cache: ApolloCache,
  _result: unknown,
  {
    variables,
  }: {
    variables?: {
      accountId: string;
      ledgerAccount?: string;
      currency?: string;
    };
  },
) {
  cache.modify({
    id: cache.identify({
      __typename: "PlaidAccountType",
      id: variables?.accountId,
    }),
    fields: {
      ledgerAccount: (old) => variables?.ledgerAccount ?? old,
      currency: (old) => variables?.currency ?? old,
    },
  });
}

/** No refetchQueries here — this and useUpdateAccountCurrency are always
 * committed together via Promise.all in AccountMappingForm's handleSave,
 * which refetches once itself afterward, same discipline as
 * useBatchUpdateAccountMapping below. */
export function useUpdateAccountMapping() {
  const [updateMapping, { loading, error }] = useMutation(
    UpdatePlaidAccountMappingDocument,
    { update: writeSavedAccount },
  );

  return {
    updateMapping: async (
      ledgerId: string,
      accountId: string,
      ledgerAccount: string,
    ) => {
      await updateMapping({
        variables: { accountId, ledgerAccount, ledgerId },
      });
    },
    loading,
    error,
  };
}

/** No refetchQueries — see useUpdateAccountMapping. */
export function useUpdateAccountCurrency() {
  const [updateCurrency, { loading, error }] = useMutation(
    UpdatePlaidAccountCurrencyDocument,
    { update: writeSavedAccount },
  );

  return {
    updateCurrency: async (
      ledgerId: string,
      accountId: string,
      currency: string,
    ) => {
      await updateCurrency({
        variables: { accountId, currency, ledgerId },
      });
    },
    loading,
    error,
  };
}

/** For accepting N mapping suggestions at once — no per-call refetchQueries so
 * accepting-all doesn't schedule N redundant account-list refetches; the
 * caller refetches once after every mutation resolves. */
export function useBatchUpdateAccountMapping() {
  const [updateMapping, { loading, error }] = useMutation(
    UpdatePlaidAccountMappingDocument,
    { update: writeSavedAccount },
  );

  return {
    updateMappings: async (
      ledgerId: string,
      mappings: Array<{ accountId: string; ledgerAccount: string }>,
    ) => {
      await Promise.all(
        mappings.map(({ accountId, ledgerAccount }) =>
          updateMapping({ variables: { accountId, ledgerAccount, ledgerId } }),
        ),
      );
    },
    loading,
    error,
  };
}

/** What a disconnect would delete, and where else the bank may stop. Undefined until
 * the server has said so, or when it does not, as one from before it cannot. */
export function useDisconnectImpact(itemId: string) {
  const { data } = useOptionalRead(
    useQuery(GetPlaidItemDisconnectDocument, {
      variables: { itemId },
      fetchPolicy: "network-only",
    }),
  );
  return data?.getPlaidItem;
}

export function useUnlinkItem() {
  const [unlinkItem, { loading, error }] = useMutation(UnlinkPlaidItemDocument);

  return {
    unlinkItem: async (ledgerId: string, itemId: string) => {
      await unlinkItem({ variables: { itemId, ledgerId } });
      disconnectedBanks(new Set(disconnectedBanks()).add(itemId));
    },
    loading,
    error,
  };
}

/** Syncs every active item in parallel with no per-call refetchQueries — the
 * caller refetches the ledger-wide unsynced-transactions/items queries once
 * after every mutation settles, same discipline as useBatchUpdateAccountMapping.
 * A refused sync rejects only once every bank's sync has finished, so that
 * refetch sees each bank as the server left it (one whose login expired is
 * marked for Reconnect). Of several refusals it rejects with one a retry cannot
 * clear when there is one: an unreadable link before an ended connection or an
 * expired login, which the refetched bank list shows anyway. */
export function useSyncAllTransactions() {
  const [syncTransactions, { loading, error }] = useMutation(
    SyncPlaidTransactionsDocument,
  );

  return {
    syncAllTransactions: async (ledgerId: string, items: PlaidItem[]) => {
      const activeItems = items.filter((item) => item.status === "active");
      const outcomes = await Promise.allSettled(
        activeItems.map((item) =>
          syncTransactions({ variables: { itemId: item.id, ledgerId } }),
        ),
      );
      const refusals: unknown[] = [];
      const results = outcomes.flatMap((outcome) => {
        if (outcome.status === "fulfilled") return [outcome.value];
        refusals.push(outcome.reason);
        return [];
      });
      if (refusals.length > 0) {
        throw (
          refusals.find(isBankLinkUnreadable) ??
          refusals.find(isBankConnectionEnded) ??
          refusals.find(isBankLoginRequired) ??
          refusals[0]
        );
      }
      const transactionsAdded = results.reduce(
        (sum, result) =>
          sum + (result.data?.syncPlaidTransactions?.transactionsAdded || 0),
        0,
      );
      return {
        transactionsAdded,
        institutionsSynced: activeItems.length,
        skippedCount: items.length - activeItems.length,
      };
    },
    loading,
    error,
  };
}

export function useSuggestPlaidCategories() {
  const [suggestCategories, loading] = useAskedQuery(
    SuggestPlaidTransactionCategoriesDocument,
  );

  return {
    suggestCategories: async (ledgerId: string, accountId?: string | null) => {
      const result = await suggestCategories({
        ledgerId,
        accountId: accountId || undefined,
      });
      return result.data?.suggestPlaidTransactionCategories || [];
    },
    loading,
  };
}

export function useSuggestPlaidAccountMapping() {
  const [suggestAccountMapping] = useAskedQuery(
    SuggestPlaidAccountMappingDocument,
  );

  return {
    suggestAccountMapping: async (ledgerId: string, itemId: string) => {
      // The server charges for it also when the reader leaves meanwhile.
      const result = await suggestAccountMapping(
        { ledgerId, itemId },
        { keep: true },
      );
      return result.data?.suggestPlaidAccountMapping || [];
    },
  };
}

export function useSubmitPlaidTransactions() {
  const [submitTransactions, { loading, error }] = useMutation(
    SubmitPlaidTransactionsToLedgerDocument,
    {
      refetchQueries: [GetUnsyncedPlaidTransactionsDocument],
    },
  );
  const refreshAfterWrite = useLedgerWriteRefresh();

  return {
    submitTransactions: async (
      ledgerId: string,
      transactions: Array<{
        transactionId: string;
        targetAccount: string;
        sourceAccount?: string;
        /** Only in answer to a refusal that names the row in
         * `possibleDuplicates`: an API that predates the field refuses the
         * request whole, and never asks (w31-routine/779). */
        allowDuplicate?: true;
      }>,
      /** Existing ledger file to write to; omit to let the backend use main.bean. */
      filename?: string,
    ) => {
      const result = await submitTransactions({
        variables: { ledgerId, transactions, filename },
      });
      // The rows are in the ledger: every page refetches what it shows, and
      // Out of date takes this commit as the reader's own (w5/1230).
      refreshAfterWrite();
      return result.data?.submitPlaidTransactionsToLedger;
    },
    /** Reads the ledger's pages again, for a submit that may have landed
     * although it failed. */
    refreshLedger: refreshAfterWrite,
    loading,
    error,
  };
}

export function useDeletePlaidTransactions() {
  const [deleteTransactions, { loading, error }] = useMutation(
    DeletePlaidTransactionsDocument,
    {
      refetchQueries: [GetUnsyncedPlaidTransactionsDocument],
    },
  );

  return {
    deleteTransactions: async (ledgerId: string, transactionIds: string[]) => {
      const result = await deleteTransactions({
        variables: { ledgerId, transactionIds },
      });
      return result.data?.deletePlaidTransactions;
    },
    loading,
    error,
  };
}
