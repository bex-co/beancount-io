import { useMemo } from "react";
import { useApolloClient } from "@apollo/client/react";
import { todayIsoDate } from "@/common/components/ui/date-picker-utils";
import { useFinePointer } from "@/common/hooks/use-media-query";
import { useTranslations } from "@/common/hooks/use-translations";
import type { BeancountSuggestions } from "@/common/lib/editor/monaco-beancount-completion";
import {
  GetLedgerAccountsDocument,
  GetLedgerCurrenciesDocument,
  GetLedgerNarrationsDocument,
  GetLedgerPayeesDocument,
} from "@/graphql/definitions";

/**
 * The names a ledger's editors complete: its accounts, payees, narrations
 * and currencies. Each is read when a suggestion first needs it and then
 * comes from the cache, which a write clears, so a save adds no reads.
 */
export function useBeancountSuggestions(
  ledgerId: string,
): BeancountSuggestions {
  const client = useApolloClient();
  const { t } = useTranslations();
  const newTransactionLabel = t("ledgerEditor.newTransaction");
  // Five finger-sized rows leave the text above a phone's keyboard in view.
  const limit = useFinePointer() ? undefined : 5;
  return useMemo(() => {
    const variables = { ledgerId };
    return {
      newTransactionLabel,
      limit,
      today: todayIsoDate,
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
        }
      },
    };
  }, [client, ledgerId, newTransactionLabel, limit]);
}
