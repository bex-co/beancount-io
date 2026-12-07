import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { errorKey, selfAndAncestors } from "./pad-recheck";

/**
 * The engine's verdicts that read an account's running balance: a failed
 * balance (E2001), one past its explicit tolerance (E2002), and an unused pad
 * (E2003), which comes from the same count as the pad's amount.
 */
const BALANCE_VERDICTS = new Set(["E2001", "E2002", "E2003"]);

const postsUnder = (
  transactions: Iterable<DirectiveJson>,
  accounts: ReadonlySet<string>,
): boolean => {
  if (accounts.size === 0) return false;
  for (const transaction of transactions) {
    if (transaction.type !== "transaction") continue;
    for (const posting of transaction.postings) {
      if (
        selfAndAncestors(posting.account).some((name) => accounts.has(name))
      ) {
        return true;
      }
    }
  }
  return false;
};

/**
 * Whether the engine counted a transaction that failed to book where
 * Beancount does not (w31-routine/195). Beancount books before its pad plugin and its
 * balance checks run, and leaves out the transactions it refused. The engine
 * sizes a pad from the padded account's subtree with every refused
 * transaction counted, so `refused` matters under any padded account. Its
 * balance checks leave out what it failed to book itself, but count the sales
 * it booked and the ledger refuses for AVERAGE booking (`booked`), so those
 * matter under any account with a balance.
 */
export function countsRefused(
  directives: readonly DirectiveJson[],
  refused: ReadonlySet<DirectiveJson>,
  booked: ReadonlySet<DirectiveJson>,
): boolean {
  if (refused.size === 0) return false;
  const padded = new Set<string>();
  const asserted = new Set<string>();
  for (const directive of directives) {
    if (directive.type === "pad") padded.add(directive.account);
    else if (directive.type === "balance") asserted.add(directive.account);
  }
  return postsUnder(refused, padded) || postsUnder(booked, asserted);
}

/**
 * `errors` with the engine's balance verdicts taken from `rechecked`, a run
 * whose padding is kept: without the refused transactions (w31-routine/195), or with
 * every account open from the first day (w31-routine/343). A verdict both runs reach
 * keeps its place; the others follow.
 */
export function withBalanceVerdictsOf(
  errors: readonly BeancountError[],
  rechecked: readonly BeancountError[],
): BeancountError[] {
  const verdicts = rechecked.filter((error) =>
    BALANCE_VERDICTS.has(error.code ?? ""),
  );
  const recurring = new Set(verdicts.map(errorKey));
  const kept = new Set<string>();
  return [
    ...errors.filter((error) => {
      if (!BALANCE_VERDICTS.has(error.code ?? "")) return true;
      const key = errorKey(error);
      if (!recurring.has(key) || kept.has(key)) return false;
      kept.add(key);
      return true;
    }),
    ...verdicts.filter((error) => !kept.has(errorKey(error))),
  ];
}
