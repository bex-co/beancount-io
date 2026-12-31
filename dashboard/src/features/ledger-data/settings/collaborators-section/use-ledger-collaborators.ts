import { useEffect, useRef, useState } from "react";
import { useApolloClient } from "@apollo/client/react";
import { isUnauthenticatedError } from "@/common/apollo/links/auth-error-link";
import { onRefusedReadsRepeat } from "@/common/apollo/refused-reads";
import { onCacheClear } from "@/common/hooks/use-apollo-cache";
import {
  ListLedgerCollaboratorsDocument,
  type ListLedgerCollaboratorsQuery,
} from "@/graphql/definitions";

const PAGE_SIZE = 50;
type Collaborators = ListLedgerCollaboratorsQuery["listLedgerCollaborators"];

export function useLedgerCollaborators(ledgerId: string) {
  const client = useApolloClient();
  const [result, setResult] = useState<{
    ledgerId: string;
    collaborators?: Collaborators;
    error?: Error;
  }>();
  const refresh = useRef<{
    ledgerId: string;
    read: () => Promise<void>;
  } | null>(null);

  useEffect(() => {
    if (!ledgerId) return;
    setResult((current) =>
      current?.ledgerId === ledgerId ? current : undefined,
    );
    let inFlight: AbortController | undefined;
    let refused = false;

    async function read() {
      inFlight?.abort();
      refused = false;
      const request = new AbortController();
      inFlight = request;

      try {
        const collaborators: Collaborators = [];
        for (let page = 1; ; page += 1) {
          const { data } = await client.query({
            query: ListLedgerCollaboratorsDocument,
            variables: { ledgerId, page, limit: PAGE_SIZE },
            fetchPolicy: "no-cache",
            errorPolicy: "none",
            context: {
              fetchOptions: { signal: request.signal },
              queryDeduplication: false,
            },
          });
          if (request.signal.aborted) return;
          const batch = data?.listLedgerCollaborators;
          if (!batch) throw new Error("Missing collaborator list");
          // Permission lookups can omit individual members from a page.
          if (batch.length === 0) break;
          collaborators.push(...batch);
        }
        setResult({ ledgerId, collaborators });
      } catch (error) {
        if (request.signal.aborted) return;
        refused = isUnauthenticatedError(error);
        setResult((previous) => ({
          ledgerId,
          collaborators:
            previous?.ledgerId === ledgerId
              ? previous.collaborators
              : undefined,
          error: error as Error,
        }));
        throw error;
      }
    }

    refresh.current = { ledgerId, read };
    const start = () => void read().catch(() => undefined);
    start();
    const stopRefreshing = onCacheClear(start);
    const stopRepeating = onRefusedReadsRepeat(() => {
      if (refused) start();
    });
    return () => {
      stopRefreshing();
      stopRepeating();
      refresh.current = null;
      inFlight?.abort();
    };
  }, [client, ledgerId]);

  const current = result?.ledgerId === ledgerId ? result : undefined;
  return {
    collaborators: current?.collaborators ?? [],
    hasData: current?.collaborators !== undefined,
    loading: Boolean(ledgerId) && !current,
    error: current?.error,
    refetch: async () => {
      if (refresh.current?.ledgerId === ledgerId) await refresh.current.read();
    },
    forgetRemovedCollaborator: (login: string) => {
      setResult((previous) =>
        previous?.ledgerId === ledgerId && previous.collaborators
          ? {
              ...previous,
              collaborators: previous.collaborators.filter(
                (member) => member.login !== login,
              ),
            }
          : previous,
      );
    },
  };
}
