import { useContext, useMemo } from "react";
import { LedgerProviderContext } from "@/common/providers/ledger-provider/context";
import { accountRootOrder } from "@/common/lib/utils/account-utils";

/** Use the ledger layout's existing options. Fields outside it sort alphabetically. */
export function useLedgerAccountRootOrder(ledgerId: string) {
  const ledger = useContext(LedgerProviderContext)?.ledgerData;
  const options =
    ledger?.fullName?.toLowerCase() === ledgerId.toLowerCase()
      ? ledger?.options
      : undefined;
  return useMemo(() => options && accountRootOrder(options), [options]);
}
