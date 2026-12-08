import { useRef } from "react";
import type { AccountAvailabilityCheck } from "@/common/hooks/use-account-availability";

/**
 * Whether an account whose `open` allows `allowed` refuses `currency`. An
 * account that names no currency takes any (w0/m13); a blank currency is
 * the form's to settle.
 */
export const refusesCurrency = (allowed: readonly string[], currency: string) =>
  allowed.length > 0 &&
  currency.trim() !== "" &&
  !allowed.includes(currency.trim());

/**
 * A posting's currency follows its account, as Fava's form offers only the
 * account's own (w5/1475). Picking an account the ledger opened for exactly
 * one currency gives the posting that currency, unless the reader chose the
 * posting's currency themselves. Picking another account after that returns
 * the posting to the ledger's currency; a currency the posting already had
 * otherwise (the ledger's, or a filled transaction's) stays.
 *
 * Each posting is keyed by its row's id, so removing a row keeps the others'.
 */
export function useAccountCurrency(
  check: AccountAvailabilityCheck,
  primaryCurrency: string,
) {
  const setBy = useRef(new Map<string, "account" | "reader">());
  return {
    /** The currency `key`'s posting takes for `account`, or null to keep its own. */
    forAccount: (key: string, account: string): string | null => {
      const source = setBy.current.get(key);
      if (source === "reader") return null;
      const allowed = check.currencies(account);
      if (allowed.length === 1) {
        setBy.current.set(key, "account");
        return allowed[0];
      }
      if (source !== "account") return null;
      setBy.current.delete(key);
      return primaryCurrency;
    },
    /** The reader typed or picked one; a cleared field is the form's again. */
    chosen: (key: string, currency: string) => {
      if (currency.trim()) setBy.current.set(key, "reader");
      else setBy.current.delete(key);
    },
    reset: () => setBy.current.clear(),
  };
}
