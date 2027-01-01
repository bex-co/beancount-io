import { CountryCode } from "plaid";

/**
 * Plaid configuration constants
 */

/**
 * Supported country codes for Plaid integration
 * US and CA are the primary markets supported
 */
export const PLAID_COUNTRY_CODES: CountryCode[] = [
  CountryCode.Us,
  CountryCode.Ca,
];

/**
 * What a staged row's `isPending` leads to, as each surface's list says it
 * (w31-routine/675).
 */
export const PENDING_ROW_NOTE =
  "An `isPending` row can post later as a new row with another `transactionId`, date and amount, whose `pendingTransactionId` names it.";

/**
 * What a staged row's `currency` is, as each surface whose rows have no schema
 * says it (w31-routine/681).
 */
export const ROW_CURRENCY_NOTE =
  "An import books each row in its `currency`: its bank account's current setting.";

/**
 * The `import-id` a hosted bank import writes on its entry: the shared
 * convention's bank-feed prefix (skills/beancount-import/references/dedup.md)
 * and Plaid's own transaction id, so the ledger itself records what was
 * imported and a CLI import of the same account can exact-match it (w5/941).
 */
export function plaidImportId(transactionId: string): string {
  return `plaid:${transactionId}`;
}

/**
 * Asks a ledger which of these transactions it already holds, one row for each
 * `import-id`. The id is on the entry: `meta()` reads a posting's own metadata
 * and finds none of them (w2/146). `yarn verify:rustledger` in the ledger
 * package runs this query, pinned by `served-bql-claims.test.ts`.
 *
 * The ids go into string literals as given: pass only quote-free ones.
 */
export function importedTransactionsQuery(transactionIds: string[]): string {
  const ids = transactionIds.map((id) => `'${plaidImportId(id)}'`).join(", ");
  return `SELECT DISTINCT entry_meta('import-id') WHERE entry_meta('import-id') IN (${ids})`;
}

/** Lists in a journal what `importedTransactionsQuery` asks about, and all its like. */
export const IMPORTED_ENTRIES = { filter: `import-id:"^${plaidImportId("")}"` };

/**
 * Asks a ledger what it holds on these accounts from one day to another, for
 * `readBookedPosting` (w31-routine/779). `id` is the same for each posting of an
 * entry. `yarn verify:rustledger` runs it too.
 *
 * The accounts go into string literals as given: pass only quote-free ones.
 */
export function bankPostingsQuery(
  accounts: string[],
  from: string,
  to: string,
): string {
  const names = accounts.map((account) => `'${account}'`).join(", ");
  return `SELECT id, date, payee, narration, account, number, currency, entry_meta('import-id'), entry_meta('import-id-2') WHERE account IN (${names}) AND date >= ${from} AND date <= ${to}`;
}

/** Lists in a journal what `bankPostingsQuery` asks for, of one account and those under it. */
export const bankEntries = (account: string, from: string, to: string) => ({
  account,
  time: `${from} - ${to}`,
});
