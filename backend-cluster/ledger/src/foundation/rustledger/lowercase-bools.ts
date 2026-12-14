/**
 * A bool spelled `true`, `True`, `false` or `False` (w31-routine/248).
 *
 * Beancount's lexer has two bool words, `TRUE` and `FALSE`. Any other
 * spelling is no key, keyword, currency or account to it, so it is `Invalid
 * token: 'true'`, the token running to the next whitespace (`true,` is one),
 * and its parser drops the directive or statement that holds it.
 * rustledger 0.24.0 reads the four as bools wherever a value goes, and a word
 * that starts with one as the bool and something after it (`trueX`,
 * `true"x"`): a transaction an agent tagged `reviewed: true` counted in every
 * hosted balance and in none of `bea check`'s or Fava's, `pushmeta reviewed:
 * True` pushed onto the entries below it, and `closing: true` added
 * check_closing's balance.
 *
 * `stockSyntaxErrors` reports stock's error at each, `parseableFiles` hands
 * the engine no dated directive that holds one
 * (`withoutLowercaseBoolDirectives`), and `stockRefusesStatement` refuses a
 * stack statement that does, so it pushes or pops nothing. `TRUE`, `FALSE`,
 * a word stock reads as a key or an account (`true:`, `True:Cash`), and the
 * text of strings, comments and lines Beancount skips are left alone.
 * `verify:rustledger` fails once the raw engine refuses these spellings
 * itself, which is the cue to delete this file.
 */
import { SKIPPED_LINE } from "./tag-lines";
import { withStockLines } from "./stock-lines";

/**
 * A bool word stock's lexer refuses as an invalid token:
 *  - `true` or `false` unless a metadata key goes on from it (`true:`,
 *    `true_1:`, `true-1:`);
 *  - `True` or `False` unless a stock account goes on from it (`True:Cash`,
 *    `Trueé:Cash`, `False日本:Sub`, `True-1:Cash`), matching `STOCK_ACCOUNT`'s
 *    root and next-part characters (`posting-syntax-errors.ts`,
 *    w31-routine/593).
 */
const LOWERCASE_BOOL_WORD = String.raw`(?:(?:true|false)(?![A-Za-z0-9_-]*:)|(?:True|False)(?!(?:[A-Za-z0-9-]|[^\x00-\x7f])*:(?:[A-Z0-9]|[^\x00-\x7f])))`;
/**
 * A metadata key's colon on an indented metadata line (`  reviewed:true`) or a
 * `pushmeta` statement (`pushmeta reviewed:true`), so a value written straight
 * against `:` is read as stock's lexer reads it (w31-routine/593).
 */
const METADATA_KEY_PREFIX = String.raw`(?:^[ \t]+|(?:^|(?<=[ \t]))pushmeta[ \t]+)[a-z][A-Za-z0-9_-]+:`;
/**
 * The word at a token's start: after whitespace or an opening/separating
 * delimiter (`(`, `{`, `,`, `"`), or immediately after a metadata key's colon,
 * and not run on into a key or a stock account.
 */
const LOWERCASE_BOOL = String.raw`(?:(?<=[ \t({,"])|(${METADATA_KEY_PREFIX}))${LOWERCASE_BOOL_WORD}`;
const MAYBE_LOWERCASE_BOOL = withStockLines(new RegExp(LOWERCASE_BOOL, "mu"));
/**
 * A line Beancount skips, a string (one that never closes runs to the end, so
 * nothing after its quote is read), a `;` comment, or the word.
 */
const LOWERCASE_BOOL_OR_TOKEN_RE = withStockLines(
  new RegExp(
    String.raw`^${SKIPPED_LINE}|"(?:[^"\\]|\\.)*(?:"|$)|;[^\n]*|${LOWERCASE_BOOL}`,
    "gmu",
  ),
);

/** The offset in `source` of each token stock's lexer refuses as a lowercase or capitalized bool, in order. */
export function lowercaseBoolOffsets(source: string): number[] {
  if (!MAYBE_LOWERCASE_BOOL.test(source)) return [];
  const offsets: number[] = [];
  for (const match of source.matchAll(LOWERCASE_BOOL_OR_TOKEN_RE)) {
    const prefix = match[1];
    if (prefix !== undefined) {
      offsets.push(match.index + prefix.length);
    } else if (/^[tTfF]/u.test(match[0])) {
      offsets.push(match.index);
    }
  }
  return offsets;
}

/** Whether `text` holds a lowercase or capitalized bool stock's lexer refuses. */
export function holdsLowercaseBool(text: string): boolean {
  return lowercaseBoolOffsets(text).length > 0;
}
