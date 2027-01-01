import { useEffect, useMemo, useState } from "react";
import { useApolloClient } from "@apollo/client/react";
import { isLedgerAccountName } from "@/common/lib/beancount/account-token";
import { isCurrencyToken } from "@/common/lib/beancount/currency-token";
import { isJournalTransaction } from "@/common/types/journal";
import {
  bookedEntriesReader,
  NOTHING_READ,
  type BookedEntries,
} from "../lib/booked-entries";
import { findLikelyDuplicates, rowsNotChecked } from "../lib/import-duplicates";

/**
 * The import rows that the ledger already holds. `unfinished` is there as long
 * as the ledger was not read for all the others (w31-routine/782): while the
 * check runs, and after it has failed.
 */
type ImportDuplicates = ReadonlySet<string> & {
  readonly unfinished?: {
    /** The rows on the days that were not read. None of them is marked. */
    readonly rows: ReadonlySet<string>;
    /** A read has failed, or the user has waited long enough. */
    readonly missed: boolean;
    /** Waits for the check, or tries a failed one again, for some seconds at
     * most. Answers with what is known then. */
    readonly finish: () => Promise<ImportDuplicates>;
  };
};

/**
 * The import rows the ledger already holds, once a source account and
 * currency are chosen: a read of that account's transactions over the file's
 * days. Empty while either is incomplete. A read that is pending or failed
 * marks no row, and says so in `unfinished`: the form asks before it imports
 * such a row, and the user can always import it all the same.
 */
export function useImportDuplicates(
  ledgerId: string,
  rows: ReadonlyArray<{ id: string; date: string; amountDecimal: string }>,
  sourceAccount: string,
  currency: string,
): ImportDuplicates {
  const client = useApolloClient();
  const account = sourceAccount.trim();
  const unit = currency.trim();
  const days = rows
    .map((row) => row.date)
    .filter((date) => /^\d{4}-\d{2}-\d{2}$/.test(date))
    .sort();
  const first = days[0];
  const last = days.at(-1);
  const ready =
    Boolean(first && last) &&
    isLedgerAccountName(account) &&
    isCurrencyToken(unit);
  const time = first === last ? first : `${first} - ${last}`;

  const reader = useMemo(
    () =>
      ready ? bookedEntriesReader(client, { ledgerId, account, time }) : null,
    [client, ready, ledgerId, account, time],
  );
  const [read, setRead] = useState<{
    reader: typeof reader;
    booked: BookedEntries;
  }>();
  useEffect(
    () => reader?.start((booked) => setRead({ reader, booked })),
    [reader],
  );

  const booked = read && read.reader === reader ? read.booked : NOTHING_READ;
  return useMemo(() => {
    if (!reader) return new Set<string>();
    const duplicatesIn = ({
      entries,
      whole,
      missed,
    }: BookedEntries): ImportDuplicates => {
      const duplicates = findLikelyDuplicates(
        rows,
        entries.filter(isJournalTransaction),
        account,
        unit,
      );
      if (whole) return duplicates;
      return Object.assign(duplicates, {
        unfinished: {
          rows: rowsNotChecked(rows, entries, duplicates),
          missed,
          finish: async () => duplicatesIn(await reader.finish()),
        },
      });
    };
    return duplicatesIn(booked);
  }, [account, booked, reader, rows, unit]);
}
