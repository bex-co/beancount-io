import { localizeAmount } from "../../../common/number-locale";
import { formatLedgerAmount } from "../../../common/number-utils";

/**
 * Entry Context's balance rows. The server sends each account's balance as a
 * list, one string per currency or lot; read as a single value, `[]` showed
 * nothing and two currencies ran together as "100.00 USD,50.00 EUR" (w21/092).
 * Each amount gets its own line, since a lot string has commas of its own
 * (`10 HOOL {100.00 USD, 2026-01-01}`), and an empty list is a zero balance.
 *
 * Each number is written in the app language, every source digit kept, as
 * Money flow above it writes its amounts: German read "1.250 KWD" under a
 * "+1,250 KWD" (w23-routine/387).
 */
export type EntryBalanceRow = { account: string; amounts: string[] };

// fava's `to_string(Position)`: the units, then `{cost, date, label}` for a
// lot held at cost.
const POSITION = /^(\S+) ([^\s{]+)(?: \{(\S+) ([^\s,}]+)([^}]*)\})?$/;

/**
 * One balance amount in the app language. Only a lot's unit and cost numbers
 * are rewritten: the rest of its cost stays as written, since a date's digit
 * runs are not a number (German would group 2026 as "2.026"). Text that is not
 * a position stays as it came.
 */
const formatAmount = (amount: unknown): string => {
  if (
    typeof amount === "object" &&
    amount !== null &&
    "number" in amount &&
    "currency" in amount
  ) {
    const { number, currency } = amount as {
      number: unknown;
      currency: unknown;
    };
    return formatLedgerAmount({
      number: String(number),
      currency: String(currency),
    });
  }
  const text = String(amount);
  const position = POSITION.exec(text.trim());
  if (!position) return text;
  const [, number, currency, costNumber, costCurrency, rest] = position;
  const units = formatLedgerAmount({ number, currency });
  if (costNumber === undefined) return units;
  const cost = formatLedgerAmount({
    number: costNumber,
    currency: costCurrency,
  });
  return `${units} {${cost}${rest}}`;
};

export function formatEntryBalances(balances: unknown): EntryBalanceRow[] {
  if (!balances || typeof balances !== "object") return [];
  return Object.entries(balances as Record<string, unknown>).map(
    ([account, value]) => {
      if (Array.isArray(value)) {
        const amounts = value.map(formatAmount).filter((text) => text !== "");
        return {
          account,
          amounts: amounts.length > 0 ? amounts : [localizeAmount("0")],
        };
      }
      return { account, amounts: [formatAmount(value)] };
    },
  );
}

/**
 * Whether a balance row stacks its amounts under the account: at large text
 * sizes, or when an amount carries a lot ("4.0000 QAETF {101.2500 USD,
 * 2026-10-21}"), which is wide enough to take the whole row and leave the
 * account no room (w21/863).
 */
export function stacksBalanceRow(
  amounts: readonly string[],
  largeText: boolean,
): boolean {
  return largeText || amounts.some((amount) => amount.includes("{"));
}
