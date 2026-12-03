import { stockTokenAt } from "./posting-syntax-errors";

/**
 * A column-0 line that starts with a tag (`#TODO …`, `#review …`), which
 * stock's lexer reads as tokens, not as a line it skips (w31/244, w31/269).
 *
 * Beancount 3.2.3's lexer skips a column-0 line that starts with `#` only when
 * no tag character follows: `#[A-Za-z0-9\-_/.]+` is the longest match. Its
 * parser refuses the tag (`syntax error, unexpected TAG`) and, recovering,
 * drops each token after it until one a declaration can start with: a date,
 * a statement keyword (`option`, `plugin`, `include`, `pushtag`, …) or the
 * line's end. So `#review 2026-08-30 * "Coffee"` books the coffee, with its
 * postings, and `#NOTE bought a 27" monitor` opens a string at the quote that
 * runs to the next `"` in the file, dropping the entry it runs into.
 */
const TAG_LINE_START = /^#[A-Za-z0-9_/.-]/u;

/**
 * A column-0 line Beancount skips whole, as a pattern to read at a line's
 * start outside a string: one that starts with `*`, `:`, `!`, `&`, `?` or `%`,
 * or with a `#` no tag character follows (w21/654, w31/099). A tag line is
 * none ({@link TAG_LINE_START}).
 */
export const SKIPPED_LINE = String.raw`(?:[*:!&?%]|#(?![A-Za-z0-9_/.-]))[^\n]*`;

/** The tokens after a date that start a dated directive: a flag, or an entry's keyword. */
const DATED_DIRECTIVE_STARTS: ReadonlySet<string> = new Set([
  "TXN",
  "FLAG",
  "ASTERISK",
  "HASH",
  "CAPITAL",
  "OPEN",
  "CLOSE",
  "BALANCE",
  "PAD",
  "EVENT",
  "QUERY",
  "CUSTOM",
  "PRICE",
  "NOTE",
  "DOCUMENT",
  "COMMODITY",
]);
/** The keywords a statement starts with, which stock's parser takes after its error too. */
const STATEMENT_STARTS: ReadonlySet<string> = new Set([
  "OPTION",
  "PLUGIN",
  "INCLUDE",
  "PUSHTAG",
  "POPTAG",
  "PUSHMETA",
  "POPMETA",
]);
const SPACE = /[ \t\r]*/y;
const INVALID = /[^ \t\r\n]+/y;

/**
 * Where stock's parser stops dropping the tokens of a tag line, by column
 * from 0: at a `directive` (a date and the flag or keyword after it, its date
 * ending at `dateEnd`), a `statement` keyword, a `string` that does not close
 * on the line (the next `"` in the file closes it, or nothing does and it is
 * an invalid token), or the line's `end` (or a `;` comment).
 */
export type TagLineStop =
  | { kind: "directive"; at: number; dateEnd: number }
  | { kind: "statement" | "string" | "end"; at: number };

/**
 * How stock reads `line`, a column-0 line that starts with a tag
 * ({@link TAG_LINE_START}), after its `unexpected TAG`; `undefined` for any
 * other line. A date stock's parser shifts that no flag or keyword follows is
 * dropped with the token after it, so a later date on the line may still
 * start a directive.
 */
export function tagLineStop(line: string): TagLineStop | undefined {
  if (!TAG_LINE_START.test(line)) return undefined;
  let date: number | undefined;
  for (let at = stockTokenAt(line, 0, false)!.end; ;) {
    SPACE.lastIndex = at;
    at += SPACE.exec(line)![0].length;
    if (at >= line.length || line[at] === ";" || line[at] === "\n") {
      return { kind: "end", at };
    }
    const token = stockTokenAt(line, at, false);
    if (token === undefined) {
      if (line[at] === '"') return { kind: "string", at };
      INVALID.lastIndex = at;
      at += INVALID.exec(line)![0].length;
      date = undefined;
      continue;
    }
    if (date !== undefined && DATED_DIRECTIVE_STARTS.has(token.name)) {
      return {
        kind: "directive",
        at: date,
        dateEnd: stockTokenAt(line, date, false)!.end,
      };
    }
    if (STATEMENT_STARTS.has(token.name)) return { kind: "statement", at };
    date = token.name === "DATE" ? at : undefined;
    at = token.end;
  }
}
