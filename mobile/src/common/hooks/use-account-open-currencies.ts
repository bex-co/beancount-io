import { useMemo } from "react";
import { useLedgerAccountCurrenciesQuery } from "@/generated-graphql/graphql";
import { openCurrenciesOf, type OpenCurrencies } from "../account-currencies";

/**
 * The currencies each account's `open` allows, for Add Budget's currency
 * (w23-routine/319). Its own document, not a field on `LedgerAccountCloseDates`:
 * a server from before 2026-12-09 has no `currencies` and refuses the whole
 * document it is in (mobile/AGENTS.md). That refusal, like any failed read,
 * leaves the map empty, which is the form's behavior from before the field.
 */
export function useAccountOpenCurrencies(
  ledgerId: string | undefined,
): OpenCurrencies {
  const { data } = useLedgerAccountCurrenciesQuery({
    variables: { ledgerId: ledgerId ?? "" },
    skip: !ledgerId,
    fetchPolicy: "cache-and-network",
  });
  return useMemo(
    () => openCurrenciesOf(data?.getLedgerAccountDirectives),
    [data],
  );
}
