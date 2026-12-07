import { useContext } from "react";
import {
  END_OF_YEAR,
  type FiscalYearEnd,
} from "@/common/lib/fava-options/fiscal-year";
import { LedgerProviderContext } from "@/common/providers/ledger-provider/context";

/**
 * The open ledger's `fiscal-year-end` option, or the calendar year outside a
 * ledger. The interval selector, the URL interval and the chart labels all
 * read this one value, so the fiscal groupings appear exactly where the hosted
 * reports accept them (w31-routine/223).
 */
export function useFiscalYearEnd(): FiscalYearEnd {
  return (
    useContext(LedgerProviderContext)?.ledgerData.favaOptions?.fiscalYearEnd ??
    END_OF_YEAR
  );
}
