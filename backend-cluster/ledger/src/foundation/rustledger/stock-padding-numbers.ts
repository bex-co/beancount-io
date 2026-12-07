import BigNumber from "bignumber.js";
import type { DirectiveJson } from "@rustledger/wasm";
import { writtenScale } from "./decimal-context";
import { LotInventory } from "./lot-inventory";

type Balance = Extract<DirectiveJson, { type: "balance" }>;
type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

/** How a day orders a balance before its transactions (`posting_sortkey`). */
const sortRank = (directive: DirectiveJson) =>
  directive.type === "balance" ? -1 : 0;

/**
 * Each padding amount at the decimal places stock's pad plugin gives it
 * (w31-routine/357).
 *
 * Stock sums the padded account and its children in an `Inventory`, in
 * `posting_sortkey` order (a day's balances before its transactions), and
 * pads the balance's amount minus that sum's units in its currency. Its
 * `Inventory` removes a position that nets to zero, so the next amount
 * starts at its own places. rustledger 0.24.0 keeps a cost-less position at
 * zero, at the places it had, so after `-28.050 USD` and its `28.050 USD`
 * padding, a `-21.75 USD` lunch and `balance … 50.00 USD` padded
 * `71.750 USD` "for difference 71.750 USD" where stock pads `71.75 USD`, and
 * the balances after it read `50.000 USD`. Stock's difference also keeps the
 * balance amount's places, which the engine's does not: `balance … 0.000 USD`
 * over `-15.13 USD` pads `15.130 USD` in stock and `15.13 USD` in the engine.
 *
 * Only the spelling changes: where stock's figure equals the engine's number,
 * both legs and the narration take stock's places. A figure that differs
 * (a padding the engine computes otherwise) stays the engine's. As in stock,
 * each balance's padding then counts on its own account from that balance
 * on, and the padding of another account does not.
 *
 * `directives` is the stream without padding, `balances` maps each padding
 * to the balance it fills, and `counted` says which transactions stock pads
 * over (it pads without the ones booking refused). Mutates the padding.
 */
export function withStockPaddingNumbers(
  directives: readonly DirectiveJson[],
  balances: ReadonlyMap<DirectiveJson, Balance>,
  counted: (directive: Transaction) => boolean,
): void {
  const drawn = new Map<Balance, Transaction[]>();
  const padded = new Map<string, LotInventory>();
  balances.forEach((balance, padding) => {
    if (padding.type !== "transaction") return;
    const account = padding.postings[0]?.account;
    if (account === undefined) return;
    drawn.set(balance, [...(drawn.get(balance) ?? []), padding]);
    padded.set(account, new LotInventory());
  });
  if (drawn.size === 0) return;

  // The inventories a posting to `account` counts in: its own account's and
  // every padded parent's.
  const inventoriesOf = (account: string): LotInventory[] => {
    const found: LotInventory[] = [];
    for (let name = account; ;) {
      const inventory = padded.get(name);
      if (inventory !== undefined) found.push(inventory);
      const parent = name.lastIndexOf(":");
      if (parent === -1) return found;
      name = name.slice(0, parent);
    }
  };

  const ordered = directives
    .map((directive, index) => ({ directive, index }))
    .filter(
      ({ directive }) =>
        directive.type === "transaction" ||
        (directive.type === "balance" && drawn.has(directive)),
    )
    .sort(
      (left, right) =>
        left.directive.date.localeCompare(right.directive.date) ||
        sortRank(left.directive) - sortRank(right.directive) ||
        left.index - right.index,
    );
  for (const { directive } of ordered) {
    if (directive.type === "transaction") {
      if (!counted(directive)) continue;
      directive.postings.forEach((posting) =>
        inventoriesOf(posting.account).forEach((inventory) =>
          inventory.addPosting(posting),
        ),
      );
      continue;
    }
    if (directive.type !== "balance") continue;
    for (const padding of drawn.get(directive) ?? []) {
      const filled = padding.postings[0];
      const inventory = filled && padded.get(filled.account);
      if (!filled?.units?.number || !inventory) continue;
      respell(
        padding,
        directive,
        inventory.currencyUnits(filled.units.currency),
      );
      // Stock's "fixup the running balance" for later balances.
      inventory.addPosting(filled);
    }
  }
}

/**
 * Write stock's figure into `padding` where it equals the engine's: the
 * balance's amount minus the units held, at the wider places of the two.
 */
function respell(
  padding: Transaction,
  balance: Balance,
  held: { value: BigNumber; scale: number },
): void {
  const [filled, source] = padding.postings;
  if (!filled?.units) return;
  const engine = filled.units.number;
  const value = new BigNumber(balance.amount.number).minus(held.value);
  if (!value.isEqualTo(engine)) return;
  const stock = value.toFixed(
    Math.max(writtenScale(balance.amount.number), held.scale),
  );
  if (stock === engine) return;
  filled.units = { ...filled.units, number: stock };
  if (source?.units && value.negated().isEqualTo(source.units.number)) {
    source.units = {
      ...source.units,
      number: value.negated().toFixed(writtenScale(stock)),
    };
  }
  const { currency } = filled.units;
  const engineTail = `for difference ${engine} ${currency})`;
  const narration = padding.narration ?? "";
  if (narration.endsWith(engineTail)) {
    padding.narration = `${narration.slice(0, -engineTail.length)}for difference ${stock} ${currency})`;
  }
}
