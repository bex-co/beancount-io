import { CombinedGraphQLErrors } from "@apollo/client/errors";

/**
 * Refusals that name a staged row by its Plaid `transactionId`
 * (`plaid-sync-service.ts`), in the server's words, with the catalog key
 * that says the same of the row as the table shows it.
 */
const ROW_REFUSALS = [
  [
    /^Transaction (\S+) already synced to ledger and cannot be deleted$/,
    "plaid.transactionReview.refusal.cannotDeleteSynced",
  ],
  [
    /^Transaction (\S+) already synced to ledger$/,
    "plaid.transactionReview.refusal.alreadySynced",
  ],
  [
    /^Transaction (\S+) is already in the ledger\b/,
    "plaid.transactionReview.refusal.alreadyInLedger",
  ],
  // Deleting the row alone would leave the pending amount in the books.
  [
    /^Transaction (\S+) is the posted version of a pending charge that is already in the ledger\b/,
    "plaid.transactionReview.refusal.pendingInLedger",
  ],
] as const;
const FILE_NOT_FOUND = /^Target file "(.+)" not found in ledger$/;
const OPTION_FILE =
  /^The ledger's `(\w+)` option.* routes this entry to "(.+)", (?:which|a new file) /;
const ACCOUNT_NOT_MAPPED = /^Account (\S+) not mapped to ledger account$/;

/**
 * Why the ledger refused a Bank Sync Submit or Delete, as a catalog key and
 * its values, or null for any other failure (w5/1412). The server names the
 * row by its `transactionId` and the bank account by its id, neither of which
 * is on screen, so `rowName` and `accountName` name them as the table does; a
 * refusal about one the table no longer holds is not recognized. Like every
 * server refusal, the server's own sentence is never shown.
 */
export function readBankWriteRefusal(
  error: unknown,
  rowName: (transactionId: string) => string | undefined,
  accountName: (plaidAccountId: string) => string | undefined,
): { key: string; values: Record<string, string> } | null {
  if (!CombinedGraphQLErrors.is(error)) return null;
  for (const { message, extensions } of error.errors) {
    if (extensions?.code !== "BAD_USER_INPUT") continue;
    for (const [pattern, key] of ROW_REFUSALS) {
      const transactionId = pattern.exec(message)?.[1];
      const row = transactionId && rowName(transactionId);
      if (row) return { key, values: { row } };
    }
    const file = FILE_NOT_FOUND.exec(message)?.[1];
    if (file)
      return {
        key: "plaid.transactionReview.refusal.fileNotFound",
        values: { file },
      };
    const [, option, optionFile] = OPTION_FILE.exec(message) ?? [];
    if (option && optionFile)
      return {
        key: "plaid.transactionReview.refusal.optionFile",
        values: { option, file: optionFile },
      };
    const accountId = ACCOUNT_NOT_MAPPED.exec(message)?.[1];
    const account = accountId && accountName(accountId);
    if (account)
      return {
        key: "plaid.transactionReview.refusal.accountNotMapped",
        values: { account },
      };
  }
  return null;
}
