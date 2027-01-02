import { UnconfirmedWriteError } from "@/shared/errors";

/**
 * What to do about a write whose answer was lost, by what a repeat of it does
 * (w31-routine/791). REST, GraphQL and MCP all show these, so a read is named
 * on each. The ledger service may go on for two minutes, its turn and the
 * commit, after nobody hears it any more.
 */
export const NO_ANSWER =
  "No answer came back, so this write may have been made, or may still be made.";
const JOURNAL_READS =
  "MCP `listLedgerEntries`, GraphQL `getLedgerJournal`, or REST `GET /api-gateway/v1/ledgers/{owner}/{name}/journal`";
const WITH_AN_ID =
  "An entry write that carries a `requestId` (1-200 characters, a new one for each write) can be sent again at once, and is made only once.";

/** The server knows this write by its `requestId`. */
export const REPEAT_UNDER_ID_HINT = `${NO_ANSWER} Send the same call again with the same \`requestId\` and nothing else changed: it returns the first result if that was made, and makes the write once if it was not. Under a new \`requestId\` it could be made twice.`;

/** A repeat adds the entries again. */
const ADDED_TWICE_HINT = `${NO_ANSWER} Sent again, it would add the same entries a second time. Wait two minutes, then look for them in the ledger's journal (${JOURNAL_READS}), and send it again only if they are not there. ${WITH_AN_ID}`;

/** An entry's hash passes to its twin once the first copy is gone. */
export const TWIN_HINT = `${NO_ANSWER} Wait two minutes, then read the entries again (${JOURNAL_READS}) before sending it again: where the ledger holds an identical entry, the same call would apply to that one too.`;

/** What a write is told that no `requestId` protects, by its operation. */
export const UNPROTECTED_HINTS = {
  bulkEntries: ADDED_TWICE_HINT,
  appendText: ADDED_TWICE_HINT,
  insertReceipt: ADDED_TWICE_HINT,
  deleteEntry: `${TWIN_HINT} ${WITH_AN_ID}`,
  deleteEntries: `${TWIN_HINT} ${WITH_AN_ID}`,
  updateEntry: `${TWIN_HINT} ${WITH_AN_ID}`,
} as const;

/** For a `requestId` that the server could not record. */
export const unrecordedIdHint = (operation: keyof typeof UNPROTECTED_HINTS) =>
  `The \`requestId\` could not be recorded this time, so it does not protect a repeat. ${UNPROTECTED_HINTS[operation]}`;

/**
 * A repeat finds what the first one left and is refused, or leaves the same:
 * a rename, a revert, a ledger's or a collaborator's settings.
 */
export const REPEATABLE_HINT = `${NO_ANSWER} The same call can be sent again as it is: if the first one was made, this one is refused, or changes nothing more.`;

/**
 * For `renameAccount`, whose bank mappings move only after an answer: a repeat
 * moves those that are left (w31-routine/793). A rename to an account under the
 * old one finds its own result to rename, and would go one level deeper.
 */
export const accountRenameHint = (from: string, to: string) =>
  to.startsWith(`${from}:`)
    ? `${NO_ANSWER} Sent again, it would rename ${to} too, since that is under ${from}. Wait two minutes, then read the ledger's account list, and send it again only if the accounts still have their old names. If the rename was made, bank mappings may still name ${from}: read them, and map those accounts to ${to}.`
    : `${NO_ANSWER} The same call can be sent again as it is: if the first one was made, this one moves the bank mappings that still name ${from}, and is refused (NOT_FOUND) when there are none.`;

/** A file write that names the version it replaces, or a file that must not exist. */
export const GUARDED_FILES_HINT = `${NO_ANSWER} The same call can be sent again as it is: if the first one was made, this one is refused (CONFLICT, or NOT_FOUND for a deleted file) and changes nothing. Read the files then to see what they hold.`;

/** The staged rows are the import's own key. */
export const BANK_IMPORT_HINT = `${NO_ANSWER} Send the same import again: if the first one was made, it is refused, naming the rows that the ledger has, and nothing is added twice.`;

/** Run a write whose lost answer is told `hint`. Every other failure passes. */
export async function explainUnconfirmed<T>(
  hint: string,
  write: () => Promise<T>,
): Promise<T> {
  try {
    return await write();
  } catch (error) {
    throw error instanceof UnconfirmedWriteError ? error.withHint(hint) : error;
  }
}
