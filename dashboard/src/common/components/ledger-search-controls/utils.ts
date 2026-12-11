import {
  foldLedgerAccountFilter,
  scoreAccountCompletion,
} from "@/common/lib/beancount/account-search";
import { lowercaseSearchText } from "@/common/lib/lowercase-search-text";

/**
 * Helper function to calculate indent level for hierarchical items
 * e.g., "income" = 0, "income:work" = 1, "income:work:salary" = 2
 */
export const getIndentLevel = (item: string): number => {
  return (item.match(/:/g) || []).length;
};

const REGEX_METACHARACTERS = /[.*+?^${}()|[\]\\]/g;

/** Keep whole names and patterns, and complete a fragment with the best match. */
export function resolveAccountFilterDraft(
  draft: string,
  suggestions: readonly { value: string }[],
): string {
  if (draft.search(REGEX_METACHARACTERS) >= 0) return draft;

  const account = draft.replace(/([^:]):+$/u, "$1");
  const componentKey = (value: string) =>
    `:${lowercaseSearchText(foldLedgerAccountFilter(value))}:`;
  const run = componentKey(account);
  // Suggestions fold Latin accents too. The ledger requires their actual
  // spelling, so a suggestion alone does not make the draft a whole match.
  if (
    !account ||
    suggestions.some(({ value }) => componentKey(value).includes(run))
  ) {
    return account;
  }
  const score = scoreAccountCompletion(account);
  let best = account;
  let bestScore = 0;
  for (const { value } of suggestions) {
    const rank = score(value);
    if (rank > bestScore) {
      best = value;
      bestScore = rank;
    }
  }
  return best;
}

/** Escape punctuation before a payee name reaches the ledger as a regex. */
export const escapeFilterRegex = (value: string): string =>
  value.replace(REGEX_METACHARACTERS, "\\$&");

/**
 * Build a `payee:"…"` suggestion that matches the payee literally.
 *
 * The filter lexer's STRING token is `"[^"]*"|'[^']*'` and it strips the
 * delimiters without interpreting escapes, so the emitted backslashes must be
 * single (never `JSON.stringify`-doubled) and the delimiter must be one the
 * value does not contain. A value holding both quote characters cannot use
 * either delimiter verbatim, so the double quote is emitted as the regex hex
 * escape `\x22` instead.
 */
export const serializePayeeFilter = (payee: string): string => {
  const pattern = escapeFilterRegex(payee);
  if (!pattern.includes('"')) return `payee:"${pattern}"`;
  if (!pattern.includes("'")) return `payee:'${pattern}'`;
  return `payee:"${pattern.replace(/"/g, "\\x22")}"`;
};
