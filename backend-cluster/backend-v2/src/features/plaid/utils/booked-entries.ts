import BigNumber from "bignumber.js";
import { FavaApiError, type FavaApiClient } from "@/foundation/fava";
import { getTransactionEntries } from "@/features/ledger/utils/account-entries";
import { logger } from "@/shared/logger";
import { type BookedPosting } from "./lookalike-entries";
import {
  bankEntries,
  bankPostingsQuery,
  IMPORTED_ENTRIES,
  importedTransactionsQuery,
} from "./plaid-constants";

const bookedLogger = logger.child({ module: "plaid-booked-entries" });

/** The ledger that an import asks what it holds. */
export interface AskedLedger {
  client: FavaApiClient;
  owner: string;
  repo: string;
}

/**
 * What a ledger holds, by a BQL query, or else by its journal (w31-routine/781). The
 * journal has the same entries, also of a ledger that BQL cannot read at all
 * (`amortize_over` spreading a purchase into an `AVERAGE` account), and it is the
 * second try where the first failed for a moment. A query that ran into its deadline
 * gets none, which would keep the caller waiting for as long again.
 */
async function readBooked<T>(
  { client, owner, repo }: AskedLedger,
  query: string,
  readRow: (row: unknown[]) => T[],
  fromJournal: () => Promise<T[]>,
): Promise<T[]> {
  try {
    const response = await client.shell.queryShellPost(owner, repo, { query });
    const result = response.data?.data?.result;
    if (!result || !("rows" in result))
      throw new Error("The query returned no table");
    return (result.rows as unknown[][]).flatMap(readRow);
  } catch (error) {
    if (error instanceof FavaApiError && error.timedOut) throw error;
    return fromJournal();
  }
}

/**
 * Which of these transactions' `import-id` values the ledger holds, or null when it
 * gave no answer, which is logged.
 */
export async function importIdsInLedger(
  ledger: AskedLedger,
  transactionIds: string[],
): Promise<ReadonlySet<string> | null> {
  // Only ids that are safe inside a BQL string literal are looked up.
  const known = transactionIds.filter((id) => /^[A-Za-z0-9_-]+$/.test(id));
  if (known.length === 0) return new Set();
  const { client, owner, repo } = ledger;
  try {
    return new Set(
      await readBooked(
        ledger,
        importedTransactionsQuery(known),
        ([id]) => [String(id)],
        async () =>
          (
            await getTransactionEntries(client, owner, repo, IMPORTED_ENTRIES)
          ).map(({ meta }) => String(meta?.["import-id"])),
      ),
    );
  } catch (error) {
    bookedLogger.warn("Could not check the ledger for existing import-ids", {
      ledgerOwner: owner,
      ledgerName: repo,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/** What the ledger holds on these accounts from one day to another, both included. */
export async function bankPostingsInLedger(
  ledger: AskedLedger,
  accounts: string[],
  from: string,
  to: string,
): Promise<BookedPosting[]> {
  const { client, owner, repo } = ledger;
  return readBooked(
    ledger,
    bankPostingsQuery(accounts, from, to),
    readBookedPosting,
    async () => {
      // The journal's filter takes one account, and lists its sub-accounts too.
      const listed = await Promise.all(
        accounts.map(async (account) => {
          const entries = await getTransactionEntries(
            client,
            owner,
            repo,
            bankEntries(account, from, to),
          );
          return entries.flatMap((entry) =>
            entry.postings.flatMap(({ account: posted, units }) =>
              posted === account
                ? readBookedPosting([
                    entry.entry_hash,
                    entry.date,
                    entry.payee,
                    entry.narration,
                    posted,
                    units.number,
                    units.currency,
                    entry.meta?.["import-id"],
                    entry.meta?.["import-id-2"],
                  ])
                : [],
            ),
          );
        }),
      );
      return listed.flat();
    },
  );
}

/** One line of `bankPostingsQuery`'s answer, or nothing for any other. */
function readBookedPosting(row: unknown[]): BookedPosting[] {
  if (row.length !== 9) return [];
  const [id, date, payee, narration, account, number, currency, ...ids] = row;
  if (!new BigNumber(String(number)).isFinite()) return [];
  const text = (value: unknown) => (value == null ? null : String(value));
  return [
    {
      entryId: String(id),
      date: String(date),
      payee: text(payee),
      narration: text(narration),
      account: String(account),
      number: String(number),
      currency: String(currency),
      importIds: ids.flatMap((value) => text(value) ?? []),
    },
  ];
}
