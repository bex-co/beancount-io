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
 * The word at a token's start: after a space or a tab, since a value never
 * starts a line, and not run on into a key's or an account's colon.
 */
const LOWERCASE_BOOL = String.raw`(?<=[ \t])(?:[tT]rue|[fF]alse)(?![A-Za-z0-9_-]*:)`;
const MAYBE_LOWERCASE_BOOL = new RegExp(LOWERCASE_BOOL, "u");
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
    if (/^[tTfF]/u.test(match[0])) offsets.push(match.index);
  }
  return offsets;
}

/** Whether `text` holds a lowercase or capitalized bool stock's lexer refuses. */
export function holdsLowercaseBool(text: string): boolean {
  return lowercaseBoolOffsets(text).length > 0;
}
