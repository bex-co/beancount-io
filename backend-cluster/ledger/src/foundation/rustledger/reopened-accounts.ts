import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { indexBlocks, type BlockIndex } from "./block-index";
import { sourceDateOf } from "./source-date";

/** An `open` or `close` of one account, by its date. */
interface Change {
  date: string;
  open: boolean;
}

/**
 * Each account's opens and closes in the order Beancount's `entry_sortkey`
 * walks them: by date, a day's opens before its closes. Order within a day's
 * opens, or its closes, changes no account's state.
 */
function changesByAccount(
  directives: readonly DirectiveJson[],
): Map<string, Change[]> {
  const changes = new Map<string, Change[]>();
  for (const directive of directives) {
    if (directive.type !== "open" && directive.type !== "close") continue;
    const change = { date: directive.date, open: directive.type === "open" };
    const list = changes.get(directive.account);
    if (list === undefined) changes.set(directive.account, [change]);
    else list.push(change);
  }
  for (const list of changes.values()) {
    list.sort((a, b) =>
      a.date === b.date
        ? Number(b.open) - Number(a.open)
        : a.date < b.date
          ? -1
          : 1,
    );
  }
  return changes;
}

/**
 * Where stock's `validate_active_accounts` finds an account for an entry
 * dated `date` that sorts as a transaction, a pad or a balance does: after
 * the day's opens and before its closes. `null` when the account is active
 * there; the date of the close that ended its last active span when it is
 * not; `undefined` when nothing opened it yet. A close of an account that is
 * not active changes nothing, as stock's `active_set.discard` does. For an
 * `open` dated `date`, `beforeDay` reads the account before that day's opens.
 */
function closeInForce(
  changes: readonly Change[],
  date: string,
  beforeDay = false,
): string | null | undefined {
  let state: string | null | undefined;
  for (const change of changes) {
    if (
      change.date > date ||
      (change.date === date && (beforeDay || !change.open))
    ) {
      break;
    }
    if (change.open) state = null;
    else if (state === null) state = change.date;
  }
  return state;
}

/** Whether an `open` in `changes` finds its account closed, as a reopening. */
function reopens(changes: readonly Change[]): boolean {
  let state: string | null | undefined;
  for (const change of changes) {
    if (change.open) {
      if (typeof state === "string") return true;
      state = null;
    } else if (state === null) {
      state = change.date;
    }
  }
  return false;
}

/**
 * The close in force for an entry dated `date` naming `account`, read the way
 * stock's active-account walk reads it, or `undefined` where that walk finds
 * the account active or not yet opened. With an account closed twice and
 * opened again between, that is the later close, not the first.
 */
export function closeInForceOn(
  directives: readonly DirectiveJson[],
): (account: string, date: string) => string | undefined {
  let changes: Map<string, Change[]> | undefined;
  return (account, date) => {
    changes ??= changesByAccount(directives);
    return closeInForce(changes.get(account) ?? [], date) ?? undefined;
  };
}

const DATE = String.raw`\d{4}-\d{2}-\d{2}`;
/** The engine's error at a transaction that posts to a closed account. */
const POSTING_AFTER_CLOSE = new RegExp(
  String.raw`^Posting to inactive account (\S+) on (${DATE}) \(closed on (${DATE})\)`,
  "u",
);
/** The ledger's error at a pad that names a closed account (`inactivePads`). */
const INACTIVE_REFERENCE = /^Invalid reference to inactive account '([^']+)'$/u;
/** The engine's error at each `open` of an account after its first (E1002). */
const ALREADY_OPEN =
  /^Account (\S+) is already open \(opened on \d{4}-\d{2}-\d{2}\)$/u;

/**
 * The words for an `open` that finds its account closed: stock reports it as
 * a duplicate open and reads the account as active again from it. Matched
 * across files by the write gates, as the engine's "is already open" is
 * (`new-ledger-errors.ts`, backend-v2's `bean-check-errors.ts`).
 */
const openedAgain = (account: string, closed: string) =>
  `Account ${account} is opened again after its close on ${closed}`;

/**
 * Reads an account opened again after its close the way stock does
 * (w31-routine/454). Stock's `validate_active_accounts` keeps the set of
 * active accounts in entry order: an `open` adds the account and a `close`
 * removes it, so a second `open` after a close makes it active again, and
 * `validate_open_close` reports that open once, "Duplicate open directive".
 * The engine keeps the first open and the first close, so for it the account
 * stayed closed for good: every later posting read "Posting to inactive
 * account", a pad "Invalid reference to inactive account", and a write that
 * posted to the account was refused as adding an error stock does not have.
 *
 * For each account an `open` finds closed, this drops those errors on the
 * entries the account is active for again, names the close in force on the
 * ones it is not (the engine names the first close), and words the open's
 * own error as what it is: an open after a close, not of an open account. A
 * ledger that opens no account again returns its errors as they are.
 */
export function withReopenedAccounts(
  errors: readonly BeancountError[],
  directives: readonly DirectiveJson[],
  files: FileMap,
): BeancountError[] {
  const reopened = new Map(
    [...changesByAccount(directives)].filter(([, changes]) => reopens(changes)),
  );
  if (reopened.size === 0) return [...errors];
  let index: BlockIndex | undefined;
  const writtenDate = (error: BeancountError) => {
    if (!error.file || !error.line) return undefined;
    index ??= indexBlocks(files);
    return sourceDateOf(index.at(error.file, error.line)?.text ?? "");
  };
  return errors.flatMap((error): BeancountError[] => {
    const posting = POSTING_AFTER_CLOSE.exec(error.message);
    const reference = posting ? null : INACTIVE_REFERENCE.exec(error.message);
    const used = posting ?? reference;
    if (used !== null) {
      const changes = reopened.get(used[1]!);
      const date = posting?.[2] ?? writtenDate(error);
      if (changes === undefined || date === undefined) return [error];
      const closed = closeInForce(changes, date);
      if (closed === null) return [];
      if (posting === null || closed === undefined || closed === posting[3]) {
        return [error];
      }
      return [
        {
          ...error,
          message: error.message.replace(
            `(closed on ${posting[3]})`,
            `(closed on ${closed})`,
          ),
        },
      ];
    }
    const open = error.code === "E1002" && ALREADY_OPEN.exec(error.message);
    if (!open) return [error];
    const account = open[1]!;
    const changes = reopened.get(account);
    const date = writtenDate(error);
    const closed =
      changes && date !== undefined
        ? closeInForce(changes, date, true)
        : undefined;
    if (typeof closed !== "string") return [error];
    return [
      {
        ...error,
        message: openedAgain(account, closed),
        hint: `Beancount reads ${account} as open again from here, but allows one open per account. Delete this open and the close on ${closed} to keep the account open throughout, or open a new account.`,
      },
    ];
  });
}
