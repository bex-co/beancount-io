/**
 * What `account` does on each read, as REST (the query parameter), GraphQL
 * (the argument) and MCP (the resource template) say it (w31-routine/673).
 *
 * The ledger service keeps or drops whole entries (`applyAccountFilter`,
 * Fava's rule), and a report then sums every posting of the ones it kept. One
 * shared "Restrict to one account and its children" read as that account's own
 * balance: `balance-sheet?account=Assets:US:ETrade` gave a net worth of
 * 3,947.42 USD for an account worth 27,947.42.
 */
const KEEPS_ENTRIES =
  "Keeps the entries that touch this account or one under it";

/** The statements, the overview, the trial balance and the interval totals. */
export const ACCOUNT_TOTALS_DESCRIPTION =
  `${KEEPS_ENTRIES}. Totals count every posting of those entries, the other accounts' too, so they are not this account's balance. ` +
  "For one account's own figures read its register, its holdings (lots only), its account report, or the interval totals with `accountName`.";

/** The account report, whose figures are always `accountName`'s. */
export const ACCOUNT_REPORT_FILTER_DESCRIPTION = `${KEEPS_ENTRIES}. The report stays on \`accountName\` and counts its postings in those entries.`;

/** `accountName` on the interval totals, which reads much like `account`. */
export const INTERVAL_ACCOUNT_NAME_DESCRIPTION =
  "The account whose totals are returned: only the postings to it and to the accounts under it count. " +
  "Write its full name in the ledger's letter case: any other name totals 0. Omitted or empty, all accounts are added together.";

/** `accountName` on the account report, which matches the same way. */
export const REPORT_ACCOUNT_NAME_DESCRIPTION =
  "The account to report on, by its full name in the ledger's letter case";

/**
 * What the statements, the overview and the interval totals answer on REST
 * and MCP for an account that is not in the ledger (w31-routine/812).
 */
export const SUMMARY_UNKNOWN_ACCOUNT_DESCRIPTION =
  "An account that the ledger does not have totals 0, as one without postings does; a summary's `warnings` then says so and names the closest accounts.";

/** The same on the account report, on every surface. */
export const REPORT_UNKNOWN_ACCOUNT_DESCRIPTION =
  "An account that the ledger does not have answers with empty balances, as one without postings does; `warnings`, otherwise empty, then says so and names the closest accounts.";

/** The entry counts per directive type. */
export const ENTRIES_COUNT_ACCOUNT_DESCRIPTION =
  "Counts only the entries that touch this account or one under it.";

/** The posting counts per account. */
export const POSTINGS_COUNT_ACCOUNT_DESCRIPTION = `${KEEPS_ENTRIES} and counts every posting of those entries, the other accounts' too.`;

/** `account` on the last entries: see {@link LAST_ENTRIES_FILTER_DESCRIPTION}. */
export const LAST_ENTRIES_ACCOUNT_DESCRIPTION = `${KEEPS_ENTRIES}, for the balance alone: every asset and liability account stays listed.`;

/** What a filter moves on the last entries, in the read's own description. */
export const LAST_ENTRIES_FILTER_DESCRIPTION =
  "`account`, `filter` and `time` change `balance` alone: it counts the account's own postings in the entries they keep, up to the end of `time`'s period. " +
  "Every asset and liability account stays listed with the date and entry hash of its last entry in the whole ledger, so under a filter the balance is not the balance on that date. " +
  "For one account's balance read its register.";

/** The capital gains, by the account of the lot alone (w31-routine/674). */
export const GAINS_ACCOUNT_DESCRIPTION =
  "Selects the account that held what was sold (this account or one under it), not the one that took the gain, the cash or a fee. " +
  "If this account held none of the lots sold but took part in their sales, `warnings` names the accounts that held them.";

/** Events, which `applyAccountFilter` never keeps. */
export const EVENTS_ACCOUNT_DESCRIPTION =
  "An event names no account, so any value leaves an empty list.";

/** The reads that do show the matching accounts alone. */
export const ACCOUNT_ONLY_DESCRIPTION =
  "Restrict to one account and its children";
