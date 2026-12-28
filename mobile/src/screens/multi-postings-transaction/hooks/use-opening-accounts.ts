import { useMemo } from "react";
import { isOpenOn, type CloseDates } from "@/common/account-close-dates";
import { refusesCurrency } from "@/common/account-currencies";
import { getAccountRoot } from "@/common/account-root";
import { useAccountOpenCurrenciesState } from "@/common/hooks/use-account-open-currencies";
import { useLedgerRootNames } from "@/common/hooks/use-ledger-root-names";
import {
  defaultPostingAccounts,
  type OpeningAccounts,
} from "@/screens/multi-postings-transaction/postings-utils";

/**
 * The one rule New Transaction fills its first two rows by, however they came
 * to be empty: a blank form, a receipt read without a usable account, or an
 * account just opened from the picker (w23-routine/519). Null until the reads
 * it decides by have landed, and for a ledger with no accounts.
 */
export function useOpeningAccounts({
  ledgerId,
  accounts,
  loaded,
  closeDates,
  date,
  currency,
}: {
  ledgerId: string | undefined;
  /** Every account of the ledger, by its recent-use ranking. */
  accounts: readonly string[];
  /** Whether `accounts` and `closeDates` have arrived. */
  loaded: boolean;
  closeDates: CloseDates;
  date: string;
  /** The entry's currency, which every row is written in. */
  currency: string;
}): ((given?: OpeningAccounts) => OpeningAccounts) | null {
  const roots = useLedgerRootNames();
  const ready = loaded && accounts.length > 0;
  // Only another asset standing in for a missing expense is checked against
  // its `open` currencies: a euro account beside a dollar one is refused at
  // Done. A ledger with an open expense sends no read for them.
  const checksCurrency = useMemo(
    () =>
      ready &&
      !accounts.some(
        (account) =>
          getAccountRoot(account, roots) === "expenses" &&
          isOpenOn(account, date, closeDates),
      ),
    [ready, accounts, roots, date, closeDates],
  );
  const { openCurrencies, settled } = useAccountOpenCurrenciesState(
    checksCurrency ? ledgerId : undefined,
  );
  return useMemo(() => {
    if (!ready || (checksCurrency && !settled)) return null;
    return (given) =>
      defaultPostingAccounts(
        accounts,
        {
          rootOf: (account) => getAccountRoot(account, roots),
          isOpen: (account) => isOpenOn(account, date, closeDates),
          takesCurrency: (account) =>
            !refusesCurrency(openCurrencies.get(account) ?? [], currency),
        },
        given,
      );
  }, [
    ready,
    checksCurrency,
    settled,
    accounts,
    roots,
    date,
    closeDates,
    openCurrencies,
    currency,
  ]);
}
