import { useState } from "react";
import { useHasProtectedDraft } from "@/common/lib/auth/draft-session";
import { LedgerProviderContext } from "./context";
import type { LedgerProviderContextType } from "./context";
import { offeredConversionCurrencies } from "./conversion-currencies";

type LedgerData = LedgerProviderContextType["ledgerData"];

type LedgerProviderProps = {
  ledgerName: string;
  ledgerOwner: string;
  ledgerData: LedgerData;
  children: React.ReactNode;
};

/**
 * Once the session has ended, a public ledger answers as for a stranger and
 * names no permissions, where a private one refuses the read. A page with a
 * draft then keeps the permissions that its user was last told of: without
 * them the draft would lose its Save, or be gone (w31-routine/718). They end
 * with the draft, or when an answer names others. The server refuses to write
 * for a stranger, and the page then asks its user to sign in again; somebody
 * else gets a page of their own (`leavePage` in `signed-in-user.ts`).
 */
function useLedgerOfDraft(answer: LedgerData): LedgerData {
  const [told, setTold] = useState(answer);
  const kept = useHasProtectedDraft(
    !answer.permissions && !!told.permissions && told.id === answer.id,
  );
  const ledger = kept ? { ...answer, permissions: told.permissions } : answer;
  // Also when they end, so that the next draft does not bring them back.
  if (ledger.permissions !== told.permissions || ledger.id !== told.id) {
    setTold(ledger);
  }
  return ledger;
}

export function LedgerProvider({
  ledgerName,
  ledgerOwner,
  ledgerData: answer,
  children,
}: LedgerProviderProps) {
  const ledgerData = useLedgerOfDraft(answer);
  const primaryCurrency = ledgerData.options.operatingCurrency[0] ?? "USD";
  const conversionCurrencies = offeredConversionCurrencies(ledgerData);
  const ledgerDisplayName = ledgerData.name;
  const ledgerDescription = ledgerData.description ?? null;
  return (
    <LedgerProviderContext.Provider
      value={{
        ledgerName,
        ledgerOwner,
        ledgerData,
        primaryCurrency,
        conversionCurrencies,
        ledgerDisplayName,
        ledgerDescription,
      }}
    >
      {children}
    </LedgerProviderContext.Provider>
  );
}
