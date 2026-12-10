import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@apollo/client/react";
import {
  ListPublicKeysDocument,
  type ListPublicKeysQuery,
} from "@/graphql/definitions";

const PAGE_SIZE = 50;
type PublicKey = ListPublicKeysQuery["listPublicKeys"][number];

export function usePublicKeys() {
  // The unparameterized cache entry holds the complete list, including the
  // changes the create and delete dialogs write while a refresh is in flight.
  const { client, data } = useQuery(ListPublicKeysDocument, {
    fetchPolicy: "cache-only",
    ssr: false,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error>();
  const mounted = useRef(false);
  const active = useRef<AbortController | null>(null);

  const refetch = useCallback(async () => {
    if (!mounted.current) return;
    active.current?.abort();
    const request = new AbortController();
    active.current = request;
    setLoading(true);

    try {
      const keys = new Map<number, PublicKey>();
      let size = PAGE_SIZE;
      for (let page = 1; size === PAGE_SIZE; page += 1) {
        const result = await client.query({
          query: ListPublicKeysDocument,
          variables: { limit: PAGE_SIZE, page },
          fetchPolicy: "no-cache",
          context: {
            fetchOptions: { signal: request.signal },
            queryDeduplication: false,
          },
        });
        if (request.signal.aborted) return;

        const next = result.data?.listPublicKeys;
        if (!next) throw new Error("Missing SSH key list page");
        size = next.length;
        const previousSize = keys.size;
        for (const item of next) keys.set(item.id, item);
        if (size === PAGE_SIZE && keys.size === previousSize) {
          throw new Error("SSH key list pagination did not advance");
        }
      }

      client.writeQuery({
        query: ListPublicKeysDocument,
        data: { listPublicKeys: [...keys.values()] },
      });
      setError(undefined);
    } catch (cause) {
      if (request.signal.aborted) return;
      setError(cause instanceof Error ? cause : new Error(String(cause)));
      throw cause;
    } finally {
      if (active.current === request) {
        active.current = null;
        setLoading(false);
      }
    }
  }, [client]);

  useEffect(() => {
    mounted.current = true;
    void refetch().catch(() => undefined);
    return () => {
      mounted.current = false;
      active.current?.abort();
      active.current = null;
    };
  }, [refetch]);

  return { data, loading, error, refetch };
}
