/**
 * Unquotes a double-quoted SELECT alias after `AS` (w23-routine/188).
 *
 * Stock beanquery takes `SELECT payee AS "p"` and names the column `p`;
 * rustledger 0.24.0's alias rule accepts only a bare name and refuses the
 * quoted one with `syntax error … unexpected token 'AS'`, mislocating the
 * fault at the alias keyword. A quoted alias that is a plain identifier is
 * exactly its bare self, so the quotes come off before the engine sees it.
 *
 * Only `AS "<identifier>"` moves: single-quoted aliases, quoted text that
 * is not identifier-shaped (spaces, punctuation), and every double-quoted
 * string outside an alias position stay as written for the engine and the
 * quoted-identifier guard to judge. Strings use the family's no-escape
 * rule (the next matching quote ends the literal). When quotes sit flush
 * against `AS` on the left or a word/`.`/`$` character on the right
 * (`AS"p"`, `AS "p"FROM`, `AS"p"FROM`), a single space preserves the token
 * boundary so stripping the delimiters never fuses adjacent tokens
 * (w31-routine/533). The change shortens spaced aliases by two characters,
 * so offsets in later engine errors shift like the other rewriting stages.
 */
const AS_BEFORE = /(?<![\w$.])as\s*$/i;
const IDENTIFIER = /^[A-Za-z_][\w$]*$/;
const SPACE = /\s/;
const WORD_CHAR = /[\w$.]/;

export function unquoteBqlAliases(query: string): string {
  let out = "";
  // All `AS_BEFORE` reads of `out`: its last three characters before any
  // white space it ends with, kept as `out` is written, with the last two of
  // that white space. Reading `out` itself before each literal cost time
  // that grew with the square of the query's length (w31-routine/381).
  let tail = "";
  let space = "";
  const write = (text: string) => {
    out += text;
    for (let at = 0; at < text.length; at += 1) {
      const ch = text[at] as string;
      if (SPACE.test(ch)) {
        space = (space + ch).slice(-2);
      } else {
        tail = (tail + space + ch).slice(-3);
        space = "";
      }
    }
  };
  let i = 0;
  while (i < query.length) {
    const ch = query[i] as string;
    if (ch !== "'" && ch !== '"') {
      write(ch);
      i += 1;
      continue;
    }
    const close = query.indexOf(ch, i + 1);
    if (close === -1) return query;
    const literal = query.slice(i, close + 1);
    const inner = literal.slice(1, -1);
    if (ch === '"' && IDENTIFIER.test(inner) && AS_BEFORE.test(tail)) {
      const lead = space === "" ? " " : "";
      const next = query[close + 1];
      const trail = next !== undefined && WORD_CHAR.test(next) ? " " : "";
      write(lead + inner + trail);
    } else {
      write(literal);
    }
    i = close + 1;
  }
  return out;
}
