import { BadUserInputError } from "@/shared/errors";
import type { PlaidAccount } from "../data/plaid-account-model/types";
import type { PlaidTransaction } from "../data/plaid-transaction-model/types";

/**
 * Beancount's commodity grammar, matching `legacy-posting-amount.ts` and the
 * ledger's check on a structured write: one uppercase letter, or an uppercase
 * letter then uppercase letters, digits, and `'._-`, ending in an uppercase
 * letter or digit, of any length (w31-routine/378); or a futures contract, a slash
 * then such a code, with digits and `'._-` allowed before its first capital
 * (`/6E`, w21/651, w6/m14).
 */
const BEANCOUNT_COMMODITY_RE =
  /^(?:\/[0-9'._-]*)?[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?$/;

export function assertBankCurrency(currency: string): void {
  if (!BEANCOUNT_COMMODITY_RE.test(currency)) {
    throw new BadUserInputError(
      `currency ${JSON.stringify(currency)} is not a valid Beancount currency`,
      "currency",
      'Pass an uppercase Beancount currency code such as "USD", "EUR", or "VBTLX".',
    );
  }
}

/**
 * The currency Plaid reports for an account, or null when it reports none or
 * one that a posting cannot hold. Plaid sets at most one of the two codes.
 */
export function plaidAccountCurrency(balances: {
  iso_currency_code: string | null;
  unofficial_currency_code: string | null;
}): string | null {
  const code = balances.iso_currency_code ?? balances.unofficial_currency_code;
  return code !== null && BEANCOUNT_COMMODITY_RE.test(code) ? code : null;
}

/**
 * The currency of a staged row's amount: its account's current setting, since
 * the row stores none. The list names it and the import writes it, both from
 * here, so that they cannot differ (w31-routine/681).
 */
export function stagedRowCurrency(
  row: Pick<PlaidTransaction, "plaidAccountId">,
  accounts: ReadonlyMap<string, Pick<PlaidAccount, "currency">>,
): string {
  return accounts.get(row.plaidAccountId)?.currency ?? "USD";
}
