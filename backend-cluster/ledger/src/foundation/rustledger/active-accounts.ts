import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { countUpTo } from "./price-map";

/** The engine's error at an `open` of an account that was opened before. */
const SECOND_OPEN = /^Account (\S+) is already open \(/u;

/** Its error at a posting to, or a pad of, an account closed before that day. */
const AFTER_CLOSE =
  /^(?:Posting to inactive account (\S+) on|Pad (?:target|source) account (\S+) is inactive on) (\d{4}-\d\d-\d\d) \(closed on /u;

/**
 * `errors` without those at an entry on an account that was open again by then.
 *
 * An `open` after a close is an error, but it makes the account active until
 * its next close. The engine keeps an account's first open and first close, so
 * it also reported every later posting and pad, and a write that added one was
 * refused.
 */
export function withoutErrorsOnReopened(
  errors: BeancountError[],
  directives: readonly DirectiveJson[],
): BeancountError[] {
  // Each account's opens and closes, as keys that sort as Beancount's entries
  // do: a day's opens, then its other entries, then its closes.
  const changes = new Map<string, string[]>();
  for (const { message } of errors) {
    const account = SECOND_OPEN.exec(message)?.[1];
    if (account !== undefined) changes.set(account, []);
  }
  if (changes.size === 0) return errors;
  for (const entry of directives) {
    if (entry.type !== "open" && entry.type !== "close") continue;
    const order = entry.type === "open" ? 0 : 2;
    changes.get(entry.account)?.push(`${entry.date} ${order} ${entry.type}`);
  }
  for (const keys of changes.values()) keys.sort();
  return errors.filter(({ message }) => {
    const [, posted, padded, day] = AFTER_CLOSE.exec(message) ?? [];
    const keys = changes.get(posted ?? padded ?? "") ?? [];
    const last = keys[countUpTo(keys, `${day} 1`) - 1];
    return !last?.endsWith("open");
  });
}
