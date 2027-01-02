/**
 * Keep an amount in left-to-right order inside a translated sentence. In a
 * right-to-left line the first Persian letter sets the direction, and the
 * `-`, `+` and `$` around a number are neutral, so "مانده: -$1,234.50"
 * rendered as `1,234.50$- :مانده` (w21/095). A left-to-right isolate
 * (U+2066 … U+2069) is the plain-text form of the dashboard's `<bdi dir=ltr>`
 * (w3-routine/479); in a left-to-right sentence it changes nothing visible.
 *
 * Free of `@/` value imports so the jest-lite runner can require it.
 */
export function isolateLtr(text: string): string {
  return `\u2066${text}\u2069`;
}

/** Hebrew and Arabic script, whose letters set a right-to-left direction. */
const RTL_LETTERS = /[֐-ࣿיִ-﷿ﹰ-ﻼ]/;

/**
 * A currency symbol written in a right-to-left script, kept to itself. Glued to
 * a number, KWD's "د.ك" turned the whole figure right-to-left, so
 * "-د.ك1,234.500" drew as `1,234.500ك.د-`, its minus at the far end
 * (w21/698). In a right-to-left isolate (U+2067 … U+2069) the symbol keeps its
 * own order and the figure reads `-ك.د1,234.500`, as "-$1,234.50" does. Any
 * other symbol is returned as it is.
 */
export function isolateRtlSymbol(symbol: string): string {
  return RTL_LETTERS.test(symbol) ? `\u2067${symbol}\u2069` : symbol;
}

/**
 * An account path with segments in a right-to-left script, kept root first.
 * Two such segments around a ":" formed one right-to-left run and swapped, so
 * "Qa20261020Bank:بانک:ملی" drew the child ملی before its parent (w21/743).
 * Each segment goes in a first-strong isolate (U+2068 … U+2069), keeping its
 * own order, and the path in a left-to-right one: an account name reads root
 * first in every app direction, as Open Account writes it (w0/049). A path in
 * a left-to-right script is returned as it is.
 */
export function isolateAccountPath(path: string): string {
  if (!RTL_LETTERS.test(path)) return path;
  return isolateLtr(
    path
      .split(":")
      .map((segment) => `\u2068${segment}\u2069`)
      .join(":"),
  );
}

/**
 * A file path with segments in a right-to-left script, kept root first, as
 * `isolateAccountPath` keeps an account name: "qa20261020/بانک/ملی" drew the
 * child folder before its parent, and a dated file name moved into the folder
 * path and read backwards (w21/824). Each segment goes in a first-strong
 * isolate and the path in a left-to-right one. A path in a left-to-right
 * script is returned as it is.
 */
export function isolatePath(path: string): string {
  if (!RTL_LETTERS.test(path)) return path;
  return isolateLtr(
    path
      .split("/")
      .map((segment) => `\u2068${segment}\u2069`)
      .join("/"),
  );
}

/**
 * Parts of one line joined by `separator`, each kept as its own run. In a
 * right-to-left line the digits of a localized date are weak characters and
 * attach to whatever precedes them, so "Tian Pan · ۸ سپتامبر ۲۰۱۷" drew its day
 * beside the author's name and the rest of the date after it, and a short SHA
 * appended to that line came apart in the same way (w22/010). Each part goes
 * in a first-strong isolate (U+2068 … U+2069), so its own text sets its
 * direction and the parts read in order. A line with no Hebrew or Arabic-script
 * letters is returned as it is, so the other twelve languages draw exactly
 * what they drew before; a single part has nothing to be kept apart from.
 */
export function isolateParts(parts: string[], separator: string): string {
  const line = parts.join(separator);
  if (parts.length < 2 || !RTL_LETTERS.test(line)) return line;
  return parts.map((part) => `\u2068${part}\u2069`).join(separator);
}

/** A string (to its closing quote), a comment, or a word of ledger source. */
const SOURCE_TOKEN = /"(?:[^"\\]|\\.)*"?|;.*|[^\s"]+/gu;
const ACCOUNT_TOKEN = /^[^\s":]+(?::[^\s":]+)+$/u;
/** A token's marks before its text, and a string's closing quote. */
const TOKEN_TEXT = /^([^\p{L}\p{N}]*)(.*?)("?)$/su;

/**
 * A token around its text. A comment's ";", a tag's "#" and a string's quotes
 * are not part of the text: they stay where source puts them.
 */
function splitToken(token: string): [string, string, string] {
  const [, marks = "", text = "", quote = ""] = TOKEN_TEXT.exec(token) ?? [];
  return [marks, text, quote];
}

/**
 * A line of ledger source with its right-to-left words kept in place. Drawn
 * raw, "Assets:Bank:بانک:ملی      100.00 USD" let the spaces and amount join
 * the Arabic-script run, so the amount landed inside the path and the path
 * read child first (w21/780). The text of each string, comment and word
 * holding such letters goes in an isolate, an account root first
 * (`isolateAccountPath`), and a left-to-right mark starts the line, as source
 * is written. A line without them is returned as it is.
 */
export function isolateSourceLine(line: string): string {
  if (!RTL_LETTERS.test(line)) return line;
  const isolated = line.replace(SOURCE_TOKEN, (token) => {
    if (!RTL_LETTERS.test(token)) return token;
    if (ACCOUNT_TOKEN.test(token)) return isolateAccountPath(token);
    // A diff header's `a/documents/بانک/…` path (w21/824).
    if (token.includes("/") && !token.startsWith('"')) {
      return isolatePath(token);
    }
    const [marks, text, quote] = splitToken(token);
    return `${marks}\u2068${text}\u2069${quote}`;
  });
  return `\u200e${isolated}`;
}

/** The rest of a string that opened on an earlier line. */
const STRING_REST = /^(?:[^"\\]|\\.)*"?/u;

/** A part of a source line, as offsets into it, and the way it reads. */
export type SourcePart = { from: number; to: number; rtl: boolean };

/**
 * The parts `isolateSourceLine` isolates, for an editor, whose text can't take
 * the isolate characters (w23-routine/577): the text of each string and comment
 * with right-to-left letters in it, and each such segment of an account or a
 * path. Its first letter sets a part's direction, as in a first-strong isolate.
 * A word is cut at its colons before it is a whole account, so the segments of
 * `Assets:בנק:חיסכון:` keep their places while the next one is typed.
 *
 * `startsInString`: the line goes on with a string from the line above.
 */
export function rtlSourceParts(
  line: string,
  startsInString = false,
): SourcePart[] {
  if (!RTL_LETTERS.test(line)) return [];
  const parts: SourcePart[] = [];
  const add = (token: string, at: number) => {
    if (!RTL_LETTERS.test(token)) return;
    const [marks, text] = splitToken(token);
    const from = at + marks.length;
    const letter = /\p{L}/u.exec(text)?.[0] ?? "";
    if (text) {
      parts.push({
        from,
        to: from + text.length,
        rtl: RTL_LETTERS.test(letter),
      });
    }
  };
  const rest = startsInString ? (STRING_REST.exec(line)?.[0] ?? "") : "";
  add(rest, 0);
  for (const match of line.slice(rest.length).matchAll(SOURCE_TOKEN)) {
    const [token] = match;
    let at = rest.length + (match.index ?? 0);
    const isText = token.startsWith('"') || token.startsWith(";");
    for (const piece of isText ? [token] : token.split(/[:/]/)) {
      add(piece, at);
      at += piece.length + 1;
    }
  }
  return parts;
}
