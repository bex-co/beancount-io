import type { DirectiveJson } from "@rustledger/wasm";
import { directiveAccounts } from "./directive-accounts";
import { shiftIsoDate } from "./utc-date";

type Close = Extract<DirectiveJson, { type: "close" }>;

/**
 * The entry one of Beancount's own plugins draws `entry` from, read off the
 * stream. These plugins run inside the engine, so the entries they add carry
 * no provenance:
 *
 * - a `price` `implicit_prices` adds: the transaction that draws it, whose file
 *   and line stock gives it;
 * - an `open` `auto_accounts` or `currency_accounts` adds: the first other
 *   entry that names its account (stock places it at `<auto_accounts>` or
 *   `<currency_accounts>`, in no file);
 * - a `close` `close_tree` adds: the topmost close of an account above it that
 *   day, which is one the source writes;
 * - a `balance` `check_drained` adds: the close of its account the day
 *   before, whose file and line stock gives it; otherwise one `check_closing`
 *   adds: the last transaction the day before that posts to its account in
 *   its currency.
 */
function pluginEntrySource(
  directives: readonly DirectiveJson[],
  entry: DirectiveJson,
): DirectiveJson | undefined {
  switch (entry.type) {
    case "price":
      return directives.find(
        (other) =>
          other.type === "transaction" &&
          other.date === entry.date &&
          other.postings.some(
            ({ units, price, cost }) =>
              units?.currency === entry.currency &&
              (price ?? cost)?.currency === entry.amount.currency,
          ),
      );
    case "open":
      return directives.find(
        (other) =>
          other.type !== "open" &&
          directiveAccounts(other).includes(entry.account),
      );
    case "close": {
      let parent: Close | undefined;
      for (const other of directives) {
        if (
          other.type === "close" &&
          other.date === entry.date &&
          entry.account.startsWith(`${other.account}:`) &&
          (parent === undefined || other.account.length < parent.account.length)
        ) {
          parent = other;
        }
      }
      return parent;
    }
    case "balance": {
      const before = shiftIsoDate(entry.date, -1);
      return (
        directives.find(
          (other) =>
            other.type === "close" &&
            other.date === before &&
            other.account === entry.account,
        ) ??
        directives.findLast(
          (other) =>
            other.type === "transaction" &&
            other.date === before &&
            other.postings.some(
              (posting) =>
                posting.account === entry.account &&
                posting.units?.currency === entry.amount.currency,
            ),
        )
      );
    }
    default:
      return undefined;
  }
}

/**
 * The entries a plugin drew `entry` from, nearest first: its source, then the
 * source's own while one is itself an entry a plugin added (the close that
 * `check_drained` drains may be one `close_tree` added). Empty when `entry` is
 * none of the kinds {@link pluginEntrySource} reads. The ledger lists such an
 * entry with no text of its own, so its Entry Context shows the first of
 * these that has text, as Fava 1.31 shows a drawn price's transaction
 * (w31-routine/440).
 */
export function pluginEntrySources(
  directives: readonly DirectiveJson[],
  entry: DirectiveJson,
): DirectiveJson[] {
  const sources: DirectiveJson[] = [];
  let source = pluginEntrySource(directives, entry);
  while (
    source !== undefined &&
    source !== entry &&
    !sources.includes(source) &&
    sources.length < 3
  ) {
    sources.push(source);
    source = pluginEntrySource(directives, source);
  }
  return sources;
}
