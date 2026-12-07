import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { indexBlocks } from "./block-index";
import { unbookedTransactions } from "./book-errors";
import { BALANCE } from "./duplicate-balances";
import { selfAndAncestors } from "./pad-recheck";
import { isUnbookedDirective } from "./plugins/provenance";
import { sourceDateOf } from "./source-date";
import { stockLoadOrder, VisualInventory } from "./source-slice";

type Balance = Extract<DirectiveJson, { type: "balance" }>;

const MESSAGE = "Attempt to pad an entry with cost for balance: ";

const key = (...parts: string[]) => parts.join("\u0000");

/**
 * Beancount's pad plugin will not pad a currency the account holds at cost:
 * the padding has no cost, so it would sit beside lots it does not belong to.
 * It still pads, and reports "Attempt to pad an entry with cost for balance:
 * <inventory>" on the balance it fills, once per position in that currency
 * that has a cost (`beancount/ops/pad.py`). The inventory is the padded
 * account's and its children's, in stock's order, just before that balance,
 * earlier padding of the account included. rustledger 0.24.0 pads it
 * silently, so a brokerage account reconciled with a `pad` read clean where
 * `bean-check` refuses it (w31-routine/194).
 *
 * `balances` maps each kept padding to the balance it fills, objects of
 * `directives`, the sorted stream without padding. A transaction that failed
 * booking holds nothing, as stock drops it. A balance found nowhere in the
 * source (a plugin's) is left unreported: stock pads before its plugins run.
 */
export function padAtCostErrors(
  directives: readonly DirectiveJson[],
  balances: ReadonlyMap<DirectiveJson, Balance>,
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  if (balances.size === 0) return [];
  const padding = new Map<Balance, DirectiveJson[]>();
  const inventories = new Map<string, VisualInventory>();
  for (const [transaction, balance] of balances) {
    const filled = padding.get(balance);
    if (filled === undefined) padding.set(balance, [transaction]);
    else filled.push(transaction);
    if (!inventories.has(balance.account)) {
      inventories.set(balance.account, new VisualInventory("stock"));
    }
  }

  // The inventories a posting's account counts in, found once per account.
  const holders = new Map<string, VisualInventory[]>();
  const holdersOf = (account: string): VisualInventory[] => {
    let found = holders.get(account);
    if (found === undefined) {
      found = selfAndAncestors(account).flatMap(
        (above) => inventories.get(above) ?? [],
      );
      holders.set(account, found);
    }
    return found;
  };

  const unbooked = new Set(unbookedTransactions(errors, directives));
  const refused = new Map<string, { inventory: string; lots: number }>();
  for (const directive of directives) {
    if (directive.type === "transaction") {
      if (unbooked.has(directive) || isUnbookedDirective(directive)) continue;
      for (const posting of directive.postings) {
        for (const inventory of holdersOf(posting.account)) {
          inventory.addPosting(posting);
        }
      }
      continue;
    }
    if (directive.type !== "balance") continue;
    const filled = padding.get(directive);
    if (filled === undefined) continue;
    const inventory = inventories.get(directive.account)!;
    const lots = inventory.lotsAtCost(directive.amount.currency);
    if (lots > 0) {
      refused.set(
        key(directive.account, directive.amount.currency, directive.date),
        { inventory: `(${inventory.visualise().join(", ")})`, lots },
      );
    }
    for (const transaction of filled) {
      if (transaction.type === "transaction" && transaction.postings[0]) {
        inventory.addPosting(transaction.postings[0]);
      }
    }
  }
  if (refused.size === 0) return [];

  // The day's first balance by line alone, then load order, fills a pad: a
  // pad sorts after the balances of its own day.
  const located = new Map<string, { file: string; line: number }>();
  const index = indexBlocks(files);
  for (const file of stockLoadOrder(files, entryPoint)) {
    for (const block of index.blocks(file)) {
      if (!block.isDated) continue;
      const header = block.text.split("\n", 1)[0]!.replace(/\r$/u, "");
      const balance = BALANCE.exec(header);
      if (balance === null) continue;
      const at = key(balance[1]!, balance[3]!, sourceDateOf(header)!);
      const line = block.startLine + 1;
      if (refused.has(at) && line < (located.get(at)?.line ?? Infinity)) {
        located.set(at, { file, line });
      }
    }
  }

  return [...refused].flatMap(([at, { inventory, lots }]) => {
    const written = located.get(at);
    if (written === undefined) return [];
    return Array.from({ length: lots }, (): BeancountError => ({
      message: `${MESSAGE}${inventory}`,
      code: "PAD_AT_COST",
      phase: "validate",
      hint: null,
      file: written.file,
      line: written.line,
      column: 1,
      end_line: null,
      end_column: null,
      severity: "error",
    }));
  });
}
