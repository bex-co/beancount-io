import type { BeancountError } from "@rustledger/wasm";

/**
 * The engine's words for a posting to an account that is not open on the
 * posting's date, each naming the account: never opened, opened later, or
 * closed before.
 */
const INACTIVE_POSTING = [
  /^Account (\S+) was never opened$/u,
  /^Account (\S+) used on \S+ but not opened until \S+$/u,
  /^Posting to inactive account (\S+) on /u,
];

/**
 * One error per account an entry names while the account is not open. Stock's
 * `validate_active_accounts` reads an entry's accounts as a set
 * (`getters.get_entry_accounts`), so a transaction that posts to an unopened
 * or closed account twice is one error. The engine checks each posting, so
 * hosted read the same error once per posting, and a write's preview listed
 * it twice (w31/338). The first error of a code that names an account on an
 * entry's line stays; the engine's "used on … but not opened until …" and its
 * "never opened" for an interpolated posting are one error, as
 * `reportPreOpenUses` words both alike.
 *
 * Read where each entry has a line of its own: the engine's errors over the
 * source, or over the stream a plugin transformed, before its lines are read
 * back as the source's. A copy `amortize_over` makes shares its original's
 * line there, and stock reports the account once for each copy. An error
 * with no line is kept: nothing tells its entry apart.
 */
export function oncePerAccountPerEntry(
  errors: readonly BeancountError[],
): BeancountError[] {
  const seen = new Set<string>();
  return errors.filter((error) => {
    if (!error.file || !error.line) return true;
    const account = INACTIVE_POSTING.map(
      (pattern) => pattern.exec(error.message)?.[1],
    ).find((match) => match !== undefined);
    if (account === undefined) return true;
    const key = `${error.code}\0${error.file}\0${error.line}\0${account}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
