import { compareCurrencyCodes } from "@/common/lib/beancount/currency-amount";

/** A lot's cost: `82.26 USD`, then the rest as written (`, 2015-04-27`). */
export interface EntryBalanceCost {
  number: string;
  currency: string;
  rest: string;
}

/** One currency or lot of an account's balance; `text` when it does not parse. */
export type EntryBalanceAmount =
  | { number: string; currency: string; cost: EntryBalanceCost | null }
  | { text: string };

/** An account's balance in Entry Context: no amounts is a zero balance. */
export interface EntryBalanceRow {
  account: string;
  amounts: EntryBalanceAmount[];
}

// fava's `to_string(Position)`: units, plus `{cost}` when the lot is at cost.
const POSITION = /^(\S+) ([^\s{]+)(?: \{(\S+) ([^\s,}]+)(.*)\})?$/s;

function readAmount(value: unknown): EntryBalanceAmount | null {
  if (typeof value === "object" && value !== null) {
    if ("number" in value && "currency" in value) {
      return {
        number: String(value.number),
        currency: String(value.currency),
        cost: null,
      };
    }
  }
  const text = String(value ?? "").trim();
  if (text === "") return null;
  const match = POSITION.exec(text);
  if (!match) return { text };
  const [, number, currency, costNumber, costCurrency, rest] = match;
  return {
    number,
    currency,
    cost: costNumber
      ? { number: costNumber, currency: costCurrency, rest }
      : null,
  };
}

/**
 * Entry Context's balance rows. The ledger service sends each account's
 * balance as a list, one string per currency or lot (`["3573.52 USD"]`, `[]`
 * for an account it has not touched yet). Read as one value, `[]` showed a
 * blank cell and nine lots ran together as "8.753 RGAGX {82.26 USD,
 * 2015-04-27},12.908 RGAGX {…}" (w5/1237, the dashboard half of w21/092). A
 * single string or a `{number, currency}` object is one amount.
 */
export function readEntryBalances(balances: unknown): EntryBalanceRow[] {
  if (!balances || typeof balances !== "object") return [];
  return Object.entries(balances).map(([account, value]) => {
    const values: unknown[] = Array.isArray(value) ? value : [value];
    return {
      account,
      amounts: values
        .map(readAmount)
        .filter((amount): amount is EntryBalanceAmount => amount !== null)
        // Keep lots of the same currency in the order the ledger sent them.
        .sort((left, right) => {
          if ("text" in left) return "text" in right ? 0 : 1;
          if ("text" in right) return -1;
          return compareCurrencyCodes(left.currency, right.currency);
        }),
    };
  });
}
