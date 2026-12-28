// The hosted parser's SKIPPED_LINE rule. A leading hash with a tag character
// starts a tag.
export const BEANCOUNT_SKIPPED_LINE = /^(?:[*:!&?%]|#(?![A-Za-z0-9_/.-])).*$/m;

export const BEANCOUNT_DATE = /\b\d{4}-\d{2}-\d{2}\b/;

export const BEANCOUNT_DIRECTIVE =
  /\b(?:include|plugin|pushtag|poptag|option|commodity|balance|open|close|pad|note|document|price|event|query|custom)\b/;

/**
 * What an account component holds after its first character, as the ledger
 * reads one: ASCII letters, digits and dashes, and anything outside ASCII. So
 * the vowel signs of `हिंदी`, the accents of a decomposed `Cà-phê`, the joiner
 * of `خانه‌ها` and the dot of `Col·legi` never end a name (w23-routine/578).
 */
export const ACCOUNT_CHARACTER = String.raw`[A-Za-z0-9\u0080-\u{10ffff}-]`;

/**
 * What can follow a name. Anything else, as in `Assets:Bank_2`, makes the
 * ledger refuse it, and then no part of it is an account either.
 */
export const ACCOUNT_END = String.raw`(?=[\s;{@"]|$)`;

/**
 * The components after the root. The first starts with a capital, titlecase or
 * caseless letter or a digit; a later one with an ASCII capital or digit or
 * anything outside ASCII. The ledger reads more names than a form may open:
 * `common/lib/beancount/account-token.ts` has the rule for each.
 */
const COMPONENTS =
  String.raw`:[\p{Lu}\p{Lt}\p{Lo}\p{Nd}]${ACCOUNT_CHARACTER}*` +
  `(?::(?![a-z-])${ACCOUNT_CHARACTER}+)*${ACCOUNT_END}`;

/** A whole account under any root, since a ledger can rename its five. */
export const ACCOUNT = String.raw`\p{Lu}[\p{L}\p{Nd}-]*${COMPONENTS}`;

/** A whole account under one of the default roots. */
export const BEANCOUNT_ACCOUNT = new RegExp(
  String.raw`\b(?:Assets|Liabilities|Equity|Income|Expenses)${COMPONENTS}`,
  "u",
);

export const BEANCOUNT_TAG = /#[A-Za-z0-9_/.-]+/;
export const BEANCOUNT_LINK = /\^[A-Za-z0-9_/.-]+/;
