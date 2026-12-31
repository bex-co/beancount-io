import { useQuery } from "@apollo/client/react";
import { useHydrated } from "@tanstack/react-router";
import { useMemo } from "react";
import { GetLedgerFileDocument } from "@/graphql/definitions";
import { useOptionalRead } from "@/common/hooks/use-read-failure";
import { isReadRefusal } from "@/common/lib/errors/error-message";
import {
  decodeLedgerReadme,
  type InitialLedgerReadme,
} from "@/common/lib/ledger-readme";

export function useLedgerReadme(
  ledgerId: string,
  initialReadme?: InitialLedgerReadme,
  path = "README.md",
) {
  const hydrated = useHydrated();
  const { data, loading, error } = useOptionalRead(
    useQuery(GetLedgerFileDocument, {
      variables: { ledgerId, path },
      fetchPolicy: "cache-first",
      // Initial rendering belongs to the settled loader snapshot. In particular,
      // a fast browser prefetch must not replace the server's fallback mid-hydration.
      skip: !hydrated,
    }),
  );
  const encodedContent = data?.getLedgerFile?.content;
  const content = useMemo(
    () => decodeLedgerReadme(encodedContent),
    [encodedContent],
  );

  if (!hydrated) {
    const snapshot =
      initialReadme?.ledgerId === ledgerId && initialReadme.path === path
        ? initialReadme
        : undefined;
    return {
      content: snapshot?.status === "ready" ? snapshot.content : null,
      loading: !snapshot || snapshot.status === "unavailable",
      missing: snapshot?.status === "missing",
    };
  }

  return {
    content: isReadRefusal(error) ? null : content,
    loading: loading && !data,
    missing: !loading && !error && data?.getLedgerFile === null,
  };
}
