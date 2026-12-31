import { useState } from "react";
import { useQuery } from "@apollo/client/react";
import { ApiKeysDocument } from "@/graphql/definitions";
import type { ApiKeyListItem } from "./api-key-utils";

/**
 * The token list, with the `error` of its last read until it was read again.
 *
 * Apollo drops a query's error as soon as a mutation changes what the query
 * shows, so a revoked token made an old list look current (w31-routine/709).
 * A read is `loading` before it answers and such a change is not, so only the
 * end of a read takes the error away.
 */
export function useApiKeys() {
  const { data, previousData, loading, error, refetch, client } = useQuery(
    ApiKeysDocument,
    { fetchPolicy: "cache-and-network", ssr: false },
  );
  const [lastRead, setLastRead] = useState({ loading, error });
  if (loading !== lastRead.loading || (error && error !== lastRead.error)) {
    setLastRead({ loading, error: loading ? lastRead.error : error });
  }
  return {
    data: data ?? previousData,
    loading,
    error: error ?? lastRead.error,
    refetch,
    /** Lists a new token at once, first as the server has it. */
    addApiKey: (apiKey: ApiKeyListItem) =>
      void client.cache.updateQuery({ query: ApiKeysDocument }, (list) =>
        list && !list.apiKeys.some(({ id }) => id === apiKey.id)
          ? { apiKeys: [apiKey, ...list.apiKeys] }
          : undefined,
      ),
  };
}
