// The hosted parser's SKIPPED_LINE rule. A leading hash with a tag character
// starts a tag.
export const BEANCOUNT_SKIPPED_LINE = /^(?:[*:!&?%]|#(?![A-Za-z0-9_/.-])).*$/m;

export const BEANCOUNT_DATE = /\b\d{4}-\d{2}-\d{2}\b/;

export const BEANCOUNT_DIRECTIVE =
  /\b(?:include|plugin|pushtag|poptag|option|commodity|balance|open|close|pad|note|document|price|event|query|custom)\b/;

// Match whole account names, including components that start with a digit.
// An invalid continuation also rules out a match on the preceding prefix.
export const BEANCOUNT_ACCOUNT =
  /\b(?:Assets|Liabilities|Equity|Income|Expenses)(?::[\p{Lu}\p{Nd}][\p{L}\p{Nd}-]*)+(?![\p{L}\p{M}\p{Nd}_:-])/u;

export const BEANCOUNT_TAG = /#[A-Za-z0-9_/.-]+/;
export const BEANCOUNT_LINK = /\^[A-Za-z0-9_/.-]+/;
