import { CombinedGraphQLErrors } from "@apollo/client/errors";

/** The staged rows a refusal names: one as it is, several in quotes. */
const ROWS = String.raw`((?:"[^"]+"(?:, )?)+|\S+)`;

/**
 * Refusals that name staged rows by their Plaid `transactionId`
 * (`plaid-sync-service.ts`), in the server's words for one row and for
 * several, with the catalog keys that say the same of the rows as the table
 * shows them. `left`: the server no longer lists the row, so the table's list
 * is out of date. A row that stays is one the reader has to act on.
 */
const ROW_REFUSALS = [
  {
    says: `${ROWS} already synced to ledger and cannot be deleted$`,
    one: "plaid.transactionReview.refusal.cannotDeleteSynced",
    several: "plaid.transactionReview.refusal.cannotDeleteSyncedRows",
    left: true,
  },
  {
    says: `${ROWS} already synced to ledger$`,
    one: "plaid.transactionReview.refusal.alreadySynced",
    several: "plaid.transactionReview.refusal.alreadySyncedRows",
    left: true,
  },
  {
    says: `${ROWS} (?:is|are) already in the ledger\\b`,
    one: "plaid.transactionReview.refusal.alreadyInLedger",
    several: "plaid.transactionReview.refusal.alreadyInLedgerRows",
    left: false,
  },
  // Deleting the row alone would leave the pending amount in the books.
  {
    says: `${ROWS} (?:is the posted version of a pending charge that is|are the posted versions of pending charges that are) already in the ledger\\b`,
    one: "plaid.transactionReview.refusal.pendingInLedger",
    several: "plaid.transactionReview.refusal.pendingInLedgerRows",
    left: false,
  },
  // Only the reader can tell whether it is the same one (w31-routine/777). A
  // server that takes an answer names these rows in `possibleDuplicates` too.
  {
    asks: true,
    says: `${ROWS} may be the same as ones? that the bank sent under (?:another id|other ids)\\b`,
    one: "plaid.transactionReview.refusal.mayBeInLedger",
    several: "plaid.transactionReview.refusal.mayBeInLedgerRows",
    left: false,
  },
].map(({ says, asks = false, ...keys }) => ({
  ...keys,
  asks,
  pattern: new RegExp(`^Transactions? ${says}`),
}));
/** Rows booked in different ways are refused together, a sentence for each. */
const NEXT_SENTENCE = /\. (?=Transactions? )/;
/** Older servers name none of the rows, and newer ones ten at most. */
const ROWS_GONE = /^Some transactions not found in database(?:: |$)/;
const FILE_NOT_FOUND = /^Target file "(.+)" not found in ledger$/;
const OPTION_FILE =
  /^The ledger's `(\w+)` option.* routes this entry to "(.+)", (?:which|a new file) /;
const ACCOUNT_NOT_MAPPED = /^Account (\S+) not mapped to ledger account$/;

/** How the page names what a refusal is about. The server uses ids, neither of
 * which is on screen. */
export interface RefusalNames {
  /** A staged row by its `transactionId`, if the table holds it. */
  row: (transactionId: string) => string | undefined;
  /** A bank account by its id, if the page knows it. */
  account: (plaidAccountId: string) => string | undefined;
  /** Several rows in one phrase, with `every` one named or some counted. */
  list: (rows: string[], every: boolean) => string;
}

/** A sentence as a catalog key and its values. */
interface Reason {
  key: string;
  values: Record<string, string>;
}

/** A staged row that may be in the ledger, and the entry it looks like. */
export interface PossibleDuplicate {
  transactionId: string;
  /** The ledger gave no answer, so no entry is known, and the date is the row's own
   * (w31-routine/781). */
  notChecked: boolean;
  date: string;
  /** The entry's payee, else its narration. */
  name?: string;
}

interface BankWriteRefusal {
  /** Empty when rows are gone: `rowsGoneReason` says which, once the list is
   * read again. */
  reasons: Reason[];
  /** The server no longer lists some of the rows, so the same request can only
   * fail again until the list is read again. */
  listOutdated: boolean;
  /** The rows that the server imports once the reader has compared each with the
   * entry it looks like (w31-routine/779), or wants it without that, where the ledger
   * could not be checked. No reason is given for them. */
  possibleDuplicates?: PossibleDuplicate[];
}

/** What a server that takes an answer says of the rows that it asks about. */
function readPossibleDuplicates(
  value: unknown,
  names: RefusalNames,
): PossibleDuplicate[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((one: Record<string, unknown> | null) => {
    const { transactionId, date, payee, narration, reason } = one ?? {};
    return typeof transactionId === "string" &&
      typeof date === "string" &&
      names.row(transactionId)
      ? [
          {
            transactionId,
            notChecked: reason === "NOT_CHECKED",
            date,
            name: [payee, narration].find(
              (text): text is string => typeof text === "string" && text !== "",
            ),
          },
        ]
      : [];
  });
}

function rowsReason(
  { one, several, left }: { one: string; several: string; left: boolean },
  rows: string[],
  names: RefusalNames,
): Reason {
  return rows.length === 1
    ? { key: one, values: { row: rows[0] } }
    : { key: several, values: { rows: names.list(rows, !left) } };
}

/** What became of the rows that a fresh list no longer has. */
export const rowsGoneReason = (rows: string[], names: RefusalNames): Reason =>
  rowsReason(
    {
      one: "plaid.transactionReview.refusal.rowGone",
      several: "plaid.transactionReview.refusal.rowsGone",
      left: true,
    },
    rows,
    names,
  );

function readBookedRows(
  message: string,
  possibleDuplicates: PossibleDuplicate[],
  names: RefusalNames,
): BankWriteRefusal | null {
  const reasons: Reason[] = [];
  let listOutdated = false;
  for (const sentence of message.split(NEXT_SENTENCE)) {
    for (const { pattern, asks, ...refusal } of ROW_REFUSALS) {
      const named = pattern.exec(sentence)?.[1];
      if (!named || (asks && possibleDuplicates.length > 0)) continue;
      const ids = named.startsWith('"')
        ? [...named.matchAll(/"([^"]+)"/g)].map(([, id]) => id)
        : [named];
      const rows = ids.flatMap((id) => names.row(id) ?? []);
      if (rows.length === 0) continue;
      reasons.push(rowsReason(refusal, rows, names));
      listOutdated ||= refusal.left;
    }
  }
  if (possibleDuplicates.length > 0)
    return { reasons, listOutdated, possibleDuplicates };
  return reasons.length > 0 ? { reasons, listOutdated } : null;
}

/**
 * Why the ledger refused a Bank Sync Submit or Delete, or null for any other
 * failure (w5/1412). A refusal about a row or an account the page does not
 * hold is not recognized. Like every server refusal, the server's own sentence
 * is never shown.
 */
export function readBankWriteRefusal(
  error: unknown,
  names: RefusalNames,
): BankWriteRefusal | null {
  if (!CombinedGraphQLErrors.is(error)) return null;
  const because = (key: string, values: Record<string, string>) => ({
    reasons: [{ key, values }],
    listOutdated: false,
  });
  for (const { message, extensions } of error.errors) {
    if (extensions?.code !== "BAD_USER_INPUT") continue;
    if (ROWS_GONE.test(message)) return { reasons: [], listOutdated: true };
    const booked = readBookedRows(
      message,
      readPossibleDuplicates(extensions.possibleDuplicates, names),
      names,
    );
    if (booked) return booked;
    const file = FILE_NOT_FOUND.exec(message)?.[1];
    if (file)
      return because("plaid.transactionReview.refusal.fileNotFound", { file });
    const [, option, optionFile] = OPTION_FILE.exec(message) ?? [];
    if (option && optionFile)
      return because("plaid.transactionReview.refusal.optionFile", {
        option,
        file: optionFile,
      });
    const accountId = ACCOUNT_NOT_MAPPED.exec(message)?.[1];
    const account = accountId && names.account(accountId);
    if (account)
      return because("plaid.transactionReview.refusal.accountNotMapped", {
        account,
      });
  }
  return null;
}
