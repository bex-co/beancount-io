import type { ApolloCache } from "@apollo/client";
import { useMutation } from "@apollo/client/react";
import { useCallback, useState } from "react";
import {
  ExchangePlaidPublicTokenDocument,
  ExchangePlaidPublicTokenWithoutInstitutionDocument,
  GetPlaidItemsDocument,
  type ExchangePlaidPublicTokenMutation,
  type ExchangePlaidPublicTokenMutationVariables,
} from "@/graphql/definitions";
import { predatesRequest } from "../../../utils/bank-refusal-reason";

const readBanksAgain = {
  refetchQueries: [GetPlaidItemsDocument],
  // The reader may have left the page: the next one to show the banks reads
  // them, as in `useRefreshBankLists`.
  update: (cache: ApolloCache) => {
    cache.evict({ id: "ROOT_QUERY", fieldName: "getPlaidItems" });
  },
};

/**
 * Hook for exchanging Plaid public token for access token
 * Automatically refetches Plaid items after successful exchange
 */
export function usePlaidTokenExchange() {
  const [error, setError] = useState<Error | null>(null);

  const fail = useCallback((failure: Error) => {
    console.error("Failed to exchange public token:", failure);
    setError(failure);
  }, []);

  const [exchangePublicTokenMutation, { loading, client }] = useMutation<
    ExchangePlaidPublicTokenMutation,
    ExchangePlaidPublicTokenMutationVariables
  >(ExchangePlaidPublicTokenDocument, {
    ...readBanksAgain,
    onCompleted: () => {
      setError(null);
    },
    onError: (failure) => {
      if (!predatesRequest(failure)) fail(failure);
    },
  });

  const exchangePublicToken = useCallback(
    async (ledgerId: string, publicToken: string, institutionId?: string) => {
      setError(null);
      try {
        const { data } = await exchangePublicTokenMutation({
          variables: { ledgerId, publicToken, institutionId },
        });
        return data?.exchangePlaidPublicToken;
      } catch (failure) {
        if (!predatesRequest(failure)) throw failure;
      }
      try {
        const { data } = await client.mutate({
          mutation: ExchangePlaidPublicTokenWithoutInstitutionDocument,
          variables: { ledgerId, publicToken },
          ...readBanksAgain,
        });
        return data?.exchangePlaidPublicToken;
      } catch (failure) {
        fail(failure as Error);
        throw failure;
      }
    },
    [client, exchangePublicTokenMutation, fail],
  );

  const reset = useCallback(() => setError(null), []);

  return {
    exchangePublicToken,
    loading,
    error,
    reset,
  };
}
