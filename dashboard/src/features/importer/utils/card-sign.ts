/**
 * Whether a card's file lists purchases as positive (Amex, Discover, Apple
 * Card). The rule is `bea import`'s (`is_card_payment` and `reversed_signs`
 * in `cli/src/bea_engine/csv_mapper.py`), so both ask about the same files.
 */

/** Headers of a column that says what kind of row each one is: Apple Card's `Type`, Discover's `Category`. */
const KIND_HEADERS = new Set(["type", "transactiontype", "category"]);
const PAYMENT_WORDS = new Set([
  "payment",
  "payments",
  "pymt",
  "pmt",
  "autopay",
]);
const ACKNOWLEDGED = new Set(["thank", "thanks", "received"]);
/**
 * What a card writes around the word payment when it names no one: `Online
 * payment from CHK 1234`, `Payments and Credits`. `card` alone is not among
 * them, since `Card payment` is a purchase in many exports.
 */
const PAYMENT_FILLER = new Set([
  "auto",
  "automatic",
  "online",
  "internet",
  "mobile",
  "web",
  "phone",
  "electronic",
  "ach",
  "from",
  "chk",
  "checking",
  "savings",
  "account",
  "and",
  "credit",
  "credits",
]);
const PAYMENT_FILLER_PAIRS = new Set(["direct debit", "credit card"]);

export const isKindHeader = (column: string) =>
  KIND_HEADERS.has(column.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""));

/**
 * Whether a cell of a card's export is worded as a payment made to the card.
 * Merchants write the word too (`ATT*BILL PAYMENT`, `LATE PAYMENT FEE`), so
 * it counts only beside thanks or a receipt (`INTERNET PAYMENT - THANK YOU`),
 * or when every other word is one a payment is described with.
 */
export function isCardPayment(text: string): boolean {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  if (!words.some((word) => PAYMENT_WORDS.has(word))) return false;
  if (words.some((word) => ACKNOWLEDGED.has(word))) return true;
  return words.every(
    (word, index) =>
      PAYMENT_WORDS.has(word) ||
      PAYMENT_FILLER.has(word) ||
      PAYMENT_FILLER_PAIRS.has(`${words[index - 1]} ${word}`) ||
      PAYMENT_FILLER_PAIRS.has(`${word} ${words[index + 1]}`),
  );
}

/**
 * Whether the rows of a card's file look signed the other way round. A zero
 * amount says nothing. Payments that all have one sign decide: negative means
 * reversed. With none, or with both signs among them, more than half of the
 * rows being positive does, so a tie is not reversed. A file of refunds alone
 * looks reversed too, which is why the reader is asked.
 */
export function looksReversed(
  rows: readonly {
    amount: number;
    payee: string;
    description: string;
    paymentKind?: boolean;
  }[],
): boolean {
  const moved = rows.filter((row) => row.amount !== 0);
  const payments = moved.filter(
    (row) =>
      row.paymentKind ||
      isCardPayment(row.payee) ||
      isCardPayment(row.description),
  );
  const negative = payments.filter((row) => row.amount < 0).length;
  if (payments.length > 0 && (negative === 0 || negative === payments.length)) {
    return negative > 0;
  }
  return moved.filter((row) => row.amount > 0).length * 2 > moved.length;
}
