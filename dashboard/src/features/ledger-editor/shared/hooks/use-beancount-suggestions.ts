import { useMemo, useRef } from "react";
import { useApolloClient } from "@apollo/client/react";
import { todayIsoDate } from "@/common/components/ui/date-picker-utils";
import { useFinePointer } from "@/common/hooks/use-media-query";
import { useTranslations } from "@/common/hooks/use-translations";
import type { BeancountSuggestions } from "@/common/lib/editor/monaco-beancount-completion";
import {
  GetLedgerAccountsDocument,
  GetLedgerCurrenciesDocument,
  GetLedgerDocument,
  GetLedgerLinksDocument,
  GetLedgerNarrationsDocument,
  GetLedgerPayeesDocument,
  GetLedgerTagsDocument,
} from "@/graphql/definitions";

/**
 * The names a ledger's editors complete: its accounts, payees, narrations,
 * currencies, tags and links. Each is read when a suggestion first needs it and then
 * comes from the cache, which a write clears, so a save adds no reads.
 * The currency column comes from the ledger the layout keeps read.
 */
export function useBeancountSuggestions(
  ledgerId: string,
): BeancountSuggestions {
  const client = useApolloClient();
  const { t } = useTranslations();
  const newTransactionLabel = t("ledgerEditor.newTransaction");
  // Five finger-sized rows leave the text above a phone's keyboard in view.
  const limit = useFinePointer() ? undefined : 5;
  // Each ledger's column as last read: a write clears the ledger from the
  // cache until the layout has read it again.
  const lastColumns = useRef(new Map<string, number>());
  return useMemo(() => {
    const variables = { ledgerId };
    return {
      newTransactionLabel,
      limit,
      today: todayIsoDate,
      currencyColumn: () => {
        const column = client.readQuery({ query: GetLedgerDocument, variables })
          ?.getLedger.favaOptions.currencyColumn;
        if (column === undefined) return lastColumns.current.get(ledgerId);
        lastColumns.current.set(ledgerId, column);
        return column;
      },
      load: async (names) => {
        switch (names) {
          case "account":
            return (
              (
                await client.query({
                  query: GetLedgerAccountsDocument,
                  variables,
                })
              ).data?.getLedgerAccounts ?? []
            );
          case "payee":
            return (
              (
                await client.query({
                  query: GetLedgerPayeesDocument,
                  variables,
                })
              ).data?.getLedgerPayees ?? []
            );
          case "narration":
            return (
              (
                await client.query({
                  query: GetLedgerNarrationsDocument,
                  variables,
                })
              ).data?.getLedgerNarrations ?? []
            );
          case "currency":
            return (
              (
                await client.query({
                  query: GetLedgerCurrenciesDocument,
                  variables,
                })
              ).data?.getLedgerCurrencies ?? []
            );
          case "tag":
            return (
              (await client.query({ query: GetLedgerTagsDocument, variables }))
                .data?.getLedgerTags ?? []
            );
          case "link":
            return (
              (await client.query({ query: GetLedgerLinksDocument, variables }))
                .data?.getLedgerLinks ?? []
            );
        }
      },
    };
  }, [client, ledgerId, newTransactionLabel, limit]);
}
