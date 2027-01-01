import { useCallback, useState } from "react";
import { useMutation } from "@apollo/client/react";
import {
  GetPlaidAccountsDocument,
  ReconcilePlaidAccountsDocument,
  ReconcilePlaidAccountsWithoutRemovedAccountsDocument,
  type ReconcilePlaidAccountsMutation,
  type ReconcilePlaidAccountsMutationVariables,
  type ReconcilePlaidAccountsWithoutRemovedAccountsMutation,
} from "@/graphql/definitions";
import { useTranslations } from "@/common/hooks/use-translations";
import { predatesRequest } from "../../../utils/bank-refusal-reason";

type Reconciled =
  ReconcilePlaidAccountsWithoutRemovedAccountsMutation["reconcilePlaidAccounts"] &
    Partial<ReconcilePlaidAccountsMutation["reconcilePlaidAccounts"]>;

const readAccountsAgain = { refetchQueries: [GetPlaidAccountsDocument] };

/**
 * Makes our accounts of a bank those that the user has just chosen in Plaid's
 * window. An account that they left out is deleted, with its mapping and its
 * transactions that wait for review: they have ended our access to it, and Plaid
 * recommends to remove its data. So never call this from anything but Plaid's
 * `onSuccess`, and tell the user what went (w31-routine/776).
 */
export function useReconcileAccounts({
  itemId,
  ledgerId,
}: {
  itemId: string;
  ledgerId: string;
}) {
  const { t, i18n } = useTranslations();
  const [error, setError] = useState<Error | null>(null);
  const [mutate, { client }] = useMutation<
    ReconcilePlaidAccountsMutation,
    ReconcilePlaidAccountsMutationVariables
  >(ReconcilePlaidAccountsDocument, readAccountsAgain);

  const reconcileAccounts = useCallback(async (): Promise<
    Reconciled | undefined
  > => {
    const variables = { itemId, ledgerId };
    setError(null);
    try {
      try {
        const { data } = await mutate({ variables });
        return data?.reconcilePlaidAccounts;
      } catch (failure) {
        if (!predatesRequest(failure)) throw failure;
      }
      const { data } = await client.mutate({
        mutation: ReconcilePlaidAccountsWithoutRemovedAccountsDocument,
        variables,
        ...readAccountsAgain,
      });
      return data?.reconcilePlaidAccounts;
    } catch (failure) {
      setError(failure as Error);
      throw failure;
    }
  }, [client, itemId, ledgerId, mutate]);

  /** Which accounts went, and what with them. Undefined when none did, or when the
   * API is an older one that does not say. */
  const describeRemoved = ({
    removedAccounts,
    addedCount: added,
    removedCount: removed,
  }: Reconciled) => {
    if (!removedAccounts?.length) return undefined;
    // Each a bidi isolate: in Persian the count after the last one would join it.
    const accounts = new Intl.ListFormat(i18n.language).format(
      removedAccounts.map(
        ({ accountName, mask }) =>
          `\u2068${mask ? `${accountName} (${mask})` : accountName}\u2069`,
      ),
    );
    const count = removedAccounts.reduce(
      (sum, { waitingTransactions }) => sum + waitingTransactions,
      0,
    );
    const text = count
      ? t("plaid.accountMapping.accountsRemovedWaiting", { accounts, count })
      : t("plaid.accountMapping.accountsRemoved", { accounts });
    return added
      ? `${t("plaid.accountMapping.manageAccountsUpdated", { added, removed })} ${text}`
      : text;
  };

  const reset = useCallback(() => setError(null), []);

  return { reconcileAccounts, describeRemoved, error, reset };
}
