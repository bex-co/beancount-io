// The hosted parser's SKIPPED_LINE rule. A leading hash with a tag character
// starts a tag.
export const BEANCOUNT_SKIPPED_LINE = /^(?:[*:!&?%]|#(?![A-Za-z0-9_/.-])).*$/m;

export const BEANCOUNT_DATE = /\b\d{4}-\d{2}-\d{2}\b/;

export const BEANCOUNT_DIRECTIVE =
  /\b(?:include|plugin|pushtag|poptag|option|commodity|balance|open|close|pad|note|document|price|event|query|custom)\b/;
