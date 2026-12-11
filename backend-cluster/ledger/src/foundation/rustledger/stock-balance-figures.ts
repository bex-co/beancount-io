import type { DirectiveJson } from "@rustledger/wasm";
import type { DatedBalanceError } from "./balance-error-dates";
import { failedBalance } from "./balance-residual";
import { LotInventory } from "./lot-inventory";

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

const byDate = (left: { date: string }, right: { date: string }) =>
  left.date < right.date ? -1 : left.date > right.date ? 1 : 0;

/** Python's order of account names, compared component by component. */
function treeOrder(left: string, right: string): number {
  const a = left.split(":");
  const b = right.split(":");
  for (let at = 0; at < Math.min(a.length, b.length); at += 1) {
    if (a[at] !== b[at]) return a[at]! < b[at]! ? -1 : 1;
  }
  return a.length - b.length;
}

/**
 * Each failed balance assertion's figure at the places stock's balance check
 * prints it (w31-routine/455).
 *
 * Stock's `beancount/ops/balance.py` keeps an `Inventory` per account, adds
 * each transaction's postings in `posting_sortkey` order (a day's balances
 * before its transactions), and at an assertion adds up the inventories of
 * the account and its children, the account first and then its children by
 * name (`realization.compute_balance`). It prints that sum's units in the
 * asserted currency, as `Decimal` adds them, and the residual from it. Its
 * `Inventory` removes a position that nets to zero and opens none for a zero
 * amount. rustledger 0.24.0 keeps a cost-less position at zero, at its places,
 * and leaves a zero amount's places out of its sum. So where `-28.050 USD`
 * and `28.050 USD` netted to zero, `balance … -108.4 USD` failed `got 0.000
 * USD (108.400 too much)` where stock says `accumulated 0 USD (108.4 too
 * much)`, and after `250.1 USD` and `0.00 USD` it said `250.1 USD (261.4 too
 * much)` where stock says `250.10 USD (261.40 too much)`.
 *
 * Only the spelling changes: where stock's figure equals the engine's, the
 * engine's message takes stock's places before the residual, the hint, the
 * journal's `diff_amount` and BQL's `discrepancy` read it. A figure that
 * differs stays the engine's, as does a failure with no date to place it (a
 * plugin's balance). `counted` says which transactions stock's check sums.
 */
export function withStockBalanceFigures(
  errors: readonly DatedBalanceError[],
  directives: readonly DirectiveJson[],
  counted: (transaction: Transaction) => boolean,
): DatedBalanceError[] {
  const failures = errors
    .flatMap(({ message, code, date }, index) => {
      const failure =
        date === undefined ? undefined : failedBalance(message, code);
      return failure && date !== undefined ? [{ ...failure, index, date }] : [];
    })
    .sort(byDate);
  if (failures.length === 0) return [...errors];

  // Stock tracks the asserted accounts and their children, one inventory each.
  const asserted = new Set(failures.map(({ account }) => account));
  const tracked = (account: string) => {
    for (let name = account; name !== "";) {
      if (asserted.has(name)) return true;
      name = name.slice(0, Math.max(name.lastIndexOf(":"), 0));
    }
    return false;
  };
  const held = new Map<string, LotInventory>();
  const transactions = directives
    .filter(
      (directive): directive is Transaction =>
        directive.type === "transaction" && counted(directive),
    )
    .sort(byDate);

  const respelled = [...errors];
  let next = 0;
  for (const failure of failures) {
    while (
      next < transactions.length &&
      transactions[next]!.date < failure.date
    ) {
      for (const posting of transactions[next]!.postings) {
        if (!tracked(posting.account)) continue;
        let inventory = held.get(posting.account);
        if (inventory === undefined) {
          inventory = new LotInventory();
          held.set(posting.account, inventory);
        }
        inventory.addPosting(posting);
      }
      next += 1;
    }
    const { account, currency, got, head, index } = failure;
    const subtree = new LotInventory();
    [...held.keys()]
      .filter((name) => name === account || name.startsWith(`${account}:`))
      .sort(treeOrder)
      .forEach((name) => subtree.merge(held.get(name)!));
    const units = subtree.currencyUnits(currency);
    if (!units.value.isEqualTo(got)) continue;
    const stock = units.value.toFixed(units.scale);
    if (stock === got) continue;
    // `head` ends with the engine's figure: `…, got 0.000 USD`.
    const error = errors[index]!;
    const before = head.slice(0, head.length - `${got} ${currency}`.length);
    respelled[index] = {
      ...error,
      message: `${before}${stock} ${currency}${error.message.slice(head.length)}`,
    };
  }
  return respelled;
}
