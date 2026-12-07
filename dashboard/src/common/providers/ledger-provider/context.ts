import { createContext } from "react";
import type { GetLedgerQuery } from "@/graphql/definitions";

export type LedgerProviderContextType = {
  ledgerName: string;
  ledgerOwner: string;
  ledgerData: GetLedgerQuery["getLedger"];
  primaryCurrency: string;
  /**
   * The currencies report conversion selectors offer, in display order:
   * `conversion-currencies` when set, else the operating currencies; never
   * empty.
   */
  conversionCurrencies: string[];
  ledgerDisplayName: string;
  ledgerDescription: string | null;
};

export const LedgerProviderContext = createContext<
  LedgerProviderContextType | undefined
>(undefined);
