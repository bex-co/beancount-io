/**
 * What to do next after a lookup misses, for the resources the MCP category
 * fallback does not fit. That fallback (`mcp-errors.ts`) points a NOT_FOUND at
 * ledgers, files and entry hashes; for a bank connection, a pull request, a
 * commit, a branch or a user it would send an agent to the wrong list.
 *
 * Passed as the third `NotFoundError` argument, so REST and GraphQL carry the
 * same sentence as MCP. Each one names where the id comes from and does not
 * reveal whether the resource exists for someone else. A hint that names
 * where to look names it on every surface that raises it, each in its own
 * spelling, or names no surface's (w31-routine/405, w31-routine/407, w31-routine/408, w31-routine/409).
 */
// A connection's and an account's own `id` is what the bank tools take; the
// `itemId` and `accountId` fields beside it are Plaid's ids (w1/224). Each
// surface lists both with its own reads, and every row carries those three
// fields; it named only MCP's `listBankConnections` (w31-routine/409). The
// authorization concealment of an unknown or foreign connection says the same.
export const BANK_NOT_FOUND_HINT =
  "Pass the row `id` of a bank connection or account, pitm_… for a connection and pacc_… for an account, not its `itemId` or `accountId`, which are Plaid's own ids. List them with MCP `listBankConnections`, GraphQL `getPlaidItems` and `getPlaidAccountsForLedger`, or REST `GET /api-gateway/v1/ledgers/{owner}/{name}/banks` and `GET /api-gateway/v1/ledgers/{owner}/{name}/bank-accounts`.";

// No surface lists pull requests, so the number comes from the create that
// opened one (ADR 019 D7). It named the MCP read by number, which REST and
// GraphQL sent too and which cannot find a number anyway (w31-routine/408).
export const PULL_REQUEST_NOT_FOUND_HINT =
  "Pass the number of an existing pull request in this ledger. Numbers are per ledger, and creating a pull request returns its `prNumber`.";

// Revert's unknown commit raises it too. Where each surface lists commits, as
// in `REVERT_ORDINARY_COMMIT_HINT` (w31-routine/407, w31-routine/408).
export const COMMIT_NOT_FOUND_HINT =
  "Pass a commit SHA from the branch's commits: MCP `beancount://{owner}/{name}/commits`, GraphQL `listCommits`, or REST `GET /api-gateway/v1/ledgers/{owner}/{name}/commits`.";

// No surface lists branches; the recovery is the same everywhere (w31-routine/408).
export const BRANCH_NOT_FOUND_HINT =
  "Check the branch name: pass a branch that exists on this ledger, or leave it out for the default, `main`.";

export const USER_NOT_FOUND_HINT =
  "Check the username spelling; it is the owner part of an `owner/name` ledger id.";

export const ARCHIVE_NOT_FOUND_HINT =
  "Name an existing branch, tag or commit with its format, such as `main.zip` or `v1.tar.gz`.";

export const CALLER_ACCOUNT_NOT_FOUND_HINT =
  "The credential's own account no longer exists: sign in again, or use a key from an account that does.";

// Linking a bank is the dashboard's alone, so it names no surface's calls.
export const LEDGER_DELETED_WHILE_LINKING_HINT =
  "The ledger was deleted while the bank was being linked, so the bank was not linked. Link it to another ledger.";

// Only the admin route the ledger service asks for an owner's ledger limits
// raises it, and that caller lets the write through when the lookup fails, so
// it does not say the write is refused. It named `listLedgers`, which REST
// has no operation called (w31-routine/409).
export const LEDGER_OWNER_NOT_FOUND_HINT =
  "The ledger's owner account no longer exists. List the ledgers you can still reach with MCP and GraphQL `listLedgers`, or REST `GET /api-gateway/v1/ledgers`.";

/**
 * A retry after a timed-out import meets this: the first call landed, the
 * second is refused. The journal on each surface shows the imported entries;
 * it named MCP's `listLedgerEntries` and `checkLedger`, and `checkLedger` has
 * no single twin elsewhere (w31-routine/409).
 */
export const ALREADY_IMPORTED_HINT =
  "If this follows an import that timed out, it already landed: find it in the ledger's journal, with MCP `listLedgerEntries`, GraphQL `getLedgerJournal`, or REST `GET /api-gateway/v1/ledgers/{owner}/{name}/journal`, and do not import it again.";

/**
 * The posted version of a pending charge that was imported (w31-routine/675).
 * Plaid sends it as a new transaction, so importing it books the charge twice,
 * and discarding it alone leaves the pending amount in the books. The
 * corrected `import-id` lets a later import of the posted row find the entry.
 */
export const PENDING_ALREADY_IMPORTED_HINT =
  "Nothing was imported. Correct the pending entry first: give it the staged row's date and amount, the flag `*`, and `import-id: \"plaid:<the staged row's transactionId>\"`, with MCP `updateEntrySource`, GraphQL `updateLedgerEntrySourceSlice`, or REST `PUT /api-gateway/v1/ledgers/{owner}/{name}/entry-source`. Then discard the staged row with MCP `discardStagedBankTransactions`, GraphQL `deletePlaidTransactions`, or REST `DELETE /api-gateway/v1/ledgers/{owner}/{name}/bank-transactions`.";

/**
 * A staged row that may be in the ledger already: one that looks like an entry
 * (w31-routine/779), or one that Plaid may send again since it gave the account
 * another id (w31-routine/777). Nothing tells it from a second charge of the same
 * amount, so the user has to.
 */
export const MAY_BE_IMPORTED_HINT =
  "Nothing was imported. A bank that was connected anew sends its transactions again under new ids, and only the user can tell such a row from a second charge of the same amount. `possibleDuplicates` has each row with the entry that it may repeat: show the user both. One answer can cover many rows. Discard those that are the same with MCP `discardStagedBankTransactions`, GraphQL `deletePlaidTransactions`, or REST `DELETE /api-gateway/v1/ledgers/{owner}/{name}/bank-transactions`. Import the others with `allowDuplicate: true` on each, with MCP `importStagedBankTransactions`, GraphQL `submitPlaidTransactionsToLedger`, or REST `POST /api-gateway/v1/ledgers/{owner}/{name}/bank-transactions/submit`.";

/**
 * A staged row of which the ledger did not say whether it holds it (w31-routine/781).
 * Most often it says so a moment later; if it never does, the user decides.
 */
export const LEDGER_NOT_CHECKED_HINT =
  "Nothing was imported. The ledger did not say whether it has the rows that `possibleDuplicates` lists with `reason` `NOT_CHECKED`. Send the same import again. If that answers the same, tell the user that the ledger could not be checked, and that a row it has already would be counted twice. Once the user wants them imported all the same, send `allowDuplicate: true` on each, with MCP `importStagedBankTransactions`, GraphQL `submitPlaidTransactionsToLedger`, or REST `POST /api-gateway/v1/ledgers/{owner}/{name}/bank-transactions/submit`.";
