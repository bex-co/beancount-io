import {
  BEANCOUNT_ACCOUNT,
  BEANCOUNT_DATE,
  BEANCOUNT_DIRECTIVE,
  BEANCOUNT_LINK,
  BEANCOUNT_SKIPPED_LINE,
  BEANCOUNT_TAG,
} from "./beancount-token-patterns";

/**
 * Beancount language definition for Refractor (Prism)
 *
 * This mirrors the Monaco tokenization in monaco-beancount-language-vscode.ts
 * but uses Prism's pattern structure instead of Monaco's Monarch language.
 *
 * Prism tries the rules in this order, and a rule without `greedy` cannot match
 * text an earlier rule already took. Whole account names therefore come before
 * dates, keywords, roots, currencies and numbers, or those split a name such as
 * `Assets:US:CD-2016-01-02` and only its root is coloured as an account.
 *
 * Reference:
 * - Prism language patterns: https://prismjs.com/extending.html
 * - Monaco language: /src/common/lib/editor/monaco-beancount-language-vscode.ts
 */

export const beancountGrammar = {
  comment: [
    { pattern: BEANCOUNT_SKIPPED_LINE, greedy: true },
    { pattern: /;.*/, greedy: true },
  ],

  // Full account names (hierarchical with colons)
  variable: {
    pattern: BEANCOUNT_ACCOUNT,
    alias: "account",
  },

  // Marks can contain strings that also look like dates or directives.
  tag: BEANCOUNT_TAG,
  link: BEANCOUNT_LINK,

  // Date (YYYY-MM-DD)
  constant: [
    {
      pattern: BEANCOUNT_DATE,
      alias: "date",
    },
  ],

  // Keywords (directives)
  keyword: BEANCOUNT_DIRECTIVE,

  // Account root types
  "constant-language": {
    pattern: /\b(?:Assets|Liabilities|Equity|Income|Expenses)\b/,
    alias: "account-root",
  },

  // String (double-quoted with escapes)
  string: {
    pattern: /"(?:[^"\\]|\\.)*"/,
    greedy: true,
    inside: {
      escape: /\\./,
    },
  },

  // Currency codes (commodities) - uppercase letters, numbers, apostrophes, periods, dashes
  symbol: {
    pattern: /\b[A-Z][A-Z0-9_'.-]*\b/,
    alias: "currency",
  },

  // Numbers (with optional commas and decimals)
  number: /[+-]?[0-9]+(?:,[0-9]{3})*(?:\.[0-9]*)?/,

  // Operators
  operator: /[+\-*/=]/,

  // Punctuation
  punctuation: /[{}[\]()]/,
};
