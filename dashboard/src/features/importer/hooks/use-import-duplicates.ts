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
import type { OpenImport } from "../lib/import-config-draft";
import {
  findLikelyDuplicates,
  rowsNotChecked,
  rowsStillOpen,
} from "../lib/import-duplicates";

/**
 * The import rows that the ledger already holds. `unfinished` is there as long
 * as the ledger was not read for all the others (w31-routine/782): while the
 * check runs, and after it has failed. So it is while an import of some rows
 * is open, as it may be booked after the check (w31-routine/783).
 */
type ImportDuplicates = ReadonlySet<string> & {
  readonly unfinished?: {
    /** The rows on the days that were not read, and those of an open import
     * that the ledger does not show. They wait for `finish`. */
    readonly rows: ReadonlySet<string>;
    /** Those of them that the user has to decide about. */
    readonly unsure: ReadonlySet<string>;
    /** A read has failed, or the user has waited long enough. */
    readonly missed: boolean;
    /** Waits for the check, or tries a failed one again, for some seconds at
     * most. Answers with what is known then. */
    readonly finish: () => Promise<ImportDuplicates>;
  };
};

/** Without an account there is nothing to read. */
const NO_ACCOUNT: BookedEntries = { entries: [], whole: true, missed: false };
const NO_ROWS: ReadonlySet<string> = new Set();

/**
 * The import rows the ledger already holds, once a source account and
 * currency are chosen: a read of that account's transactions over the file's
 * days. Empty while either is incomplete. A read that is pending or failed
 * marks no row, and says so in `unfinished`: the form asks before it imports
 * such a row, and the user can always import it all the same.
 *
 * `openImport` is an import of some of the rows that got no answer. `repeated`
 * says that the same rows would go out again: the server books them once, so
 * that there is nothing to decide about.
 */
export function useImportDuplicates(
  ledgerId: string,
  rows: ReadonlyArray<{ id: string; date: string; amountDecimal: string }>,
  sourceAccount: string,
  currency: string,
  openImport?: OpenImport,
  repeated = false,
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

  const booked = !reader
    ? NO_ACCOUNT
    : read?.reader === reader
      ? read.booked
      : NOTHING_READ;
  return useMemo(() => {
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
      const open = openImport ? rowsStillOpen(openImport, duplicates) : [];
      if (whole && open.length === 0) return duplicates;
      const unread = whole
        ? NO_ROWS
        : rowsNotChecked(rows, entries, duplicates);
      const asksAboutOpen = !repeated && (missed || openImport?.known);
      return Object.assign(duplicates, {
        unfinished: {
          rows: new Set([...unread, ...open]),
          unsure: new Set([
            ...(missed ? unread : []),
            ...(asksAboutOpen ? open : []),
          ]),
          missed,
          finish: async () =>
            duplicatesIn(
              reader ? await reader.finish(open.length > 0) : NO_ACCOUNT,
            ),
        },
      });
    };
    return duplicatesIn(booked);
  }, [account, booked, openImport, reader, repeated, rows, unit]);
}
