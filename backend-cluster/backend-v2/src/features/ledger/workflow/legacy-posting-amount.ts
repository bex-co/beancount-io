import { BadUserInputError, echoValue } from "@/shared/errors";

/**
 * Beancount's commodity grammar, as the ledger checks a structured write's
 * currency: one uppercase letter, or an uppercase letter then letters, digits
 * and `'._-`, ending in a letter or digit (USD, USDC, MUSD, VBTLX, A1B,
 * TSLA23), of any length, as Beancount 3 reads one (w31-routine/378); or a futures
 * contract, a slash then such a code, with digits and `'._-` allowed before
 * its first capital (`/ESZ26`, `/6E`, w21/651, w6/m14).
 */
const COMMODITY = String.raw`(?:\/[0-9'._-]*)?[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?`;
const LEGACY_AMOUNT = new RegExp(`^(-?[\\d,.]+)\\s+(${COMMODITY})$`);

/**
 * Parse a legacy amount string like "11.11 EUR" into a { number, currency }
 * pair. The currency follows Beancount's commodity grammar, not exactly three
 * letters: "11.11 MUSD" or "5.00 VBTLX" was read as a bare number in USD and
 * refused as "not a decimal number", so mobile could add nothing on a ledger
 * in such a currency (w21/190). An amount with no currency is an error, never
 * silently USD.
 */
export function parsePostingAmount(amount: string): {
  number: string;
  currency: string;
} {
  const match = amount.trim().match(LEGACY_AMOUNT);
  if (!match) {
    throw new BadUserInputError(
      `posting amount "${echoValue(amount)}" must be a number followed by a currency, like "11.11 USD"`,
    );
  }
  return { number: match[1].replace(/,/g, ""), currency: match[2] };
}
