/**
 * The server's date, as the relative `time` words and BQL `today()` read it
 * (w31-routine/339). Fava resolves them against the date of the machine it runs on,
 * which for Fava is the user's own. Here that machine is the ledger service,
 * whose process runs in UTC (`localTodayStr` in the ledger package), and no
 * read takes the caller's date or zone: that input is the owner-approved
 * contract w21/857 is blocked on. Until then every surface says which date
 * applies, so a caller that knows the user's date can name the period itself.
 */
const SERVER_UTC_DATE =
  "the server's date in UTC, which is the user's tomorrow in an evening west of UTC and their yesterday in a morning east of it";

/**
 * Appended to every `time` description on REST, GraphQL, the MCP
 * `listLedgerEntries` tool and each MCP resource template that takes `time`.
 */
export const RELATIVE_TIME_DESCRIPTION =
  "Relative words (day, week, month, quarter, year, fiscal_year, fiscal_quarter, alone or with +N/-N as in month-1) resolve against " +
  `${SERVER_UTC_DATE}. For the user's own period, pass explicit dates: 2026-12, 2026-12-04, 2026-11-01 - 2026-11-30.`;

/** A `time` argument with no description of its own, on REST and GraphQL. */
export const FAVA_TIME_DESCRIPTION = `Fava time expression. ${RELATIVE_TIME_DESCRIPTION}`;

/**
 * Appended to the BQL descriptions on every surface: the MCP `runBqlQuery`
 * and `runBqlQueryStructured` tools, the REST BQL route and the GraphQL
 * `queryShell` / `queryShellText` queries. The engine answers a comparison of
 * two types as unequal, without an error, so `date = '2026-12-04'`, as SQL
 * writes it, reads as a day without entries (w31-routine/671).
 */
export const BQL_TODAY_DESCRIPTION =
  `today() is ${SERVER_UTC_DATE}; for the user's date, write it as a literal such as 2026-12-04. ` +
  "Dates and numbers take no quotes (date >= 2026-12-01, year = 2026): a quoted value silently matches no date or number.";
