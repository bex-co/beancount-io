import { useMemo } from "react";
import { useQuery } from "@apollo/client/react";
import { GetLedgerErrorsDocument } from "@/graphql/definitions";
import { ancestorFolders } from "./use-file-tree-state";

/**
 * Ledger errors per file path, and per folder (`"<folder>/"`) summed over
 * everything inside it. Reads the errors query the sidebar already holds.
 */
export function useErrorCounts(ledgerId: string): ReadonlyMap<string, number> {
  const { data } = useQuery(GetLedgerErrorsDocument, {
    variables: { ledgerId },
    fetchPolicy: "cache-first",
  });
  return useMemo(() => {
    const counts = new Map<string, number>();
    for (const error of data?.getLedgerErrors ?? []) {
      const path = (error.filename ?? "").replace(/^\/+/, "");
      if (!path) continue;
      counts.set(path, (counts.get(path) ?? 0) + 1);
      for (const folder of ancestorFolders(path)) {
        counts.set(`${folder}/`, (counts.get(`${folder}/`) ?? 0) + 1);
      }
    }
    return counts;
  }, [data]);
}
