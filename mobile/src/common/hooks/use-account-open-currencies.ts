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
  return useAccountOpenCurrenciesState(ledgerId).openCurrencies;
}

/**
 * The same map, and whether it has arrived, for a form that settles its
 * accounts by it once (w23-routine/519). A failed read counts as settled.
 */
export function useAccountOpenCurrenciesState(ledgerId: string | undefined): {
  openCurrencies: OpenCurrencies;
  settled: boolean;
} {
  const { data, error } = useLedgerAccountCurrenciesQuery({
    variables: { ledgerId: ledgerId ?? "" },
    skip: !ledgerId,
    fetchPolicy: "cache-and-network",
  });
  const openCurrencies = useMemo(
    () => openCurrenciesOf(data?.getLedgerAccountDirectives),
    [data],
  );
  return { openCurrencies, settled: data !== undefined || Boolean(error) };
}
