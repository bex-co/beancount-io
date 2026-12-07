import type { GetLedgerQuery } from "@/graphql/definitions";

type Ledger = GetLedgerQuery["getLedger"];

/**
 * The currencies a report's conversion selector offers, in display order.
 * Fava's `conversion-currencies` option replaces the list when it names any
 * currency ("the currency conversion select dropdown in all charts will show
 * the list of currencies specified in this option"); otherwise the ledger's
 * operating currencies, or USD when it declares none. Duplicates and the
 * empty entries a doubled space leaves are dropped. Never empty.
 */
export function offeredConversionCurrencies(ledger: {
  options: Pick<Ledger["options"], "operatingCurrency">;
  favaOptions: Pick<Ledger["favaOptions"], "conversionCurrencies">;
}): string[] {
  const listed = ledger.favaOptions.conversionCurrencies.filter(Boolean);
  if (listed.length > 0) return [...new Set(listed)];
  const operating = ledger.options.operatingCurrency;
  return operating.length > 0 ? [...new Set(operating)] : ["USD"];
}
