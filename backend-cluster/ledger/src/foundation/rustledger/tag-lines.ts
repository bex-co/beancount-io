import { stockTokenAt } from "./posting-syntax-errors";
import { stockTokens, type TokenWalk } from "./stock-token-walk";

/**
 * Where stock's parser reads on past a syntax error on a line (w31/244,
 * w31/269, w31/285).
 *
 * Beancount 3.2.3's lexer skips a column-0 line that starts with `#` only when
 * no tag character follows: `#[A-Za-z0-9\-_/.]+` is the longest match, so a
 * tag line (`#TODO …`, `#review …`) is read as tokens. Its parser refuses the
 * tag (`syntax error, unexpected TAG`), as it refuses any other first token
 * no declaration starts with (`//`, `--`, `TODO:`, a word its lexer refuses),
 * and, recovering, drops each token after it until one a declaration can
 * start with: a date and the flag or keyword after it, a statement keyword
 * (`option`, `plugin`, `include`, `pushtag`, …), or the line's end. So
 * `#review 2026-08-30 * "Coffee"` and `// 2026-08-30 * "Coffee"` book the
 * coffee, with its postings, `// include "2024.bean"` loads its file, and
 * `#NOTE bought a 27" monitor` opens a string at the quote that runs to the
 * next `"` in the file, dropping the entry it runs into. A statement refused
 * for what follows its fields (`option "title" "x" include "2024.bean"`) and
 * a dated directive's indented line that starts a declaration (`  include
 * "2024.bean"` under a posting) are read on from the same way, and so is a
 * dated line whose directive stock refuses for a token on it (`2026-08-30
 * 2026-08-31 * "Coffee"`, `… balance Assets:Cash 49.75 USD 2026-08-30 *
 * "Coffee"`, w31/287).
 */

/** A column-0 line that starts with a tag, which stock's lexer reads as tokens. */
const TAG_LINE_START = /^#[A-Za-z0-9_/.-]/u;

/**
 * A column-0 line Beancount skips whole, as a pattern to read at a line's
 * start outside a string: one that starts with `*`, `:`, `!`, `&`, `?` or `%`,
 * or with a `#` no tag character follows (w21/654, w31/099). A tag line is
 * none ({@link TAG_LINE_START}).
 */
export const SKIPPED_LINE = String.raw`(?:[*:!&?%]|#(?![A-Za-z0-9_/.-]))[^\n]*`;
const SKIPPED_LINE_RE = new RegExp(`^${SKIPPED_LINE}`, "u");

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
 * Where stock's parser stops dropping the tokens of a line it erred on, by
 * column from 0: at a `directive` (a date and the flag or keyword after it,
 * its date ending at `dateEnd`), a `statement` keyword (ending at
 * `keywordEnd`), a `string` that does not close on the line (the next `"` in
 * the file closes it, or nothing does and it is an invalid token), or the
 * line's `end` (or a `;` comment).
 */
export type TagLineStop =
  | { kind: "directive"; at: number; dateEnd: number }
  | { kind: "statement"; at: number; keywordEnd: number }
  | { kind: "string" | "end"; at: number };

/**
 * Where stock's parser, recovering from a syntax error, stops dropping the
 * tokens of `line` from column `from`, the token there included: its grammar
 * takes a date or a statement's keyword where a declaration starts, after the
 * error as anywhere. A date stock's parser shifts that no flag or keyword
 * follows is dropped with the token after it, so a later date on the line may
 * still start a directive.
 */
function stopFrom(line: string, from: number): TagLineStop {
  let date: number | undefined;
  for (let at = from; ;) {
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
    if (STATEMENT_STARTS.has(token.name)) {
      return { kind: "statement", at, keywordEnd: token.end };
    }
    date = token.name === "DATE" ? at : undefined;
    at = token.end;
  }
}

/** The stops a declaration starts at: a dated directive or a statement. */
export type DeclarationStop = Extract<
  TagLineStop,
  { kind: "directive" | "statement" }
>;

/** `stop` where a declaration starts there, or `undefined`. */
export const declarationOf = (
  stop: TagLineStop | undefined,
): DeclarationStop | undefined =>
  stop?.kind === "directive" || stop?.kind === "statement" ? stop : undefined;

/**
 * How stock reads `line`, a column-0 line whose first token its parser
 * refuses, after that error; `undefined` for any other line (w31/269,
 * w31/285). That first token is a tag (`#TODO`), one its lexer refuses
 * (`old`, `x`, `$4.50`), or one no declaration starts with (`//`, `--`, a
 * currency such as `TODO:` or `REM`, a number, an account, a closed string).
 * A blank, indented or `;` line, a line Beancount skips whole, a date, a
 * statement's keyword, a string that goes on past the line and a byte-order
 * mark start none.
 */
export function refusedLineStop(line: string): TagLineStop | undefined {
  const first = line[0];
  if (
    first === undefined ||
    first === " " ||
    first === "\t" ||
    first === "\r" ||
    first === ";" ||
    first === "\uFEFF" ||
    SKIPPED_LINE_RE.test(line)
  ) {
    return undefined;
  }
  const token = stockTokenAt(line, 0, false);
  if (token === undefined) {
    if (first === '"') return undefined;
    INVALID.lastIndex = 0;
    return stopFrom(line, INVALID.exec(line)![0].length);
  }
  if (token.name === "DATE" || STATEMENT_STARTS.has(token.name)) {
    return undefined;
  }
  return stopFrom(line, token.end);
}

/**
 * How stock reads `line`, a column-0 line that starts with a tag
 * ({@link TAG_LINE_START}), after its `unexpected TAG`; `undefined` for any
 * other line.
 */
export function tagLineStop(line: string): TagLineStop | undefined {
  return TAG_LINE_START.test(line) ? refusedLineStop(line) : undefined;
}

const STATEMENT_KEYWORD =
  /^(option|plugin|include|pushtag|poptag|pushmeta|popmeta)(?=[ \t\r;]|$)/u;

/**
 * The declaration stock's parser recovers to on `line`, a statement it
 * refuses for what follows its fields (`option "title" "x" include
 * "sub.bean"`, `plugin "…" 2026-08-30 * "Coffee"`), or `undefined` (w31/285).
 * A statement's fields are strings, a tag, or a key and one value, and none
 * starts a declaration, so the first declaration after the keyword is where
 * the parser, having dropped the statement at the token after its fields,
 * reads on; a `pushmeta` value that is a date is its value.
 */
export function statementTrailerStop(
  line: string,
): DeclarationStop | undefined {
  const keyword = STATEMENT_KEYWORD.exec(line)?.[1];
  if (keyword === undefined) return undefined;
  let at = keyword.length;
  if (keyword === "pushmeta") {
    // Its key, its colon and its value, which may be left out, are its own.
    for (let field = 0; field < 3; field += 1) {
      SPACE.lastIndex = at;
      at += SPACE.exec(line)![0].length;
      const token = stockTokenAt(line, at, false);
      if (token === undefined) return undefined;
      if (STATEMENT_STARTS.has(token.name)) break;
      at = token.end;
    }
  }
  return declarationOf(stopFrom(line, at));
}

const INDENT = /^[ \t]+/u;

/**
 * The declaration an indented `line` starts with (`  include "sub.bean"`,
 * `  2026-08-30 * "Coffee"`), or `undefined` (w31/285). Inside a dated
 * directive stock's parser errs at it (`unexpected INCLUDE, expecting end of
 * file or EOL or TAG or LINK`; `… or KEY` outside a transaction), drops the
 * directive, and reads the declaration that starts there.
 */
export function indentedDeclarationStop(
  line: string,
): DeclarationStop | undefined {
  const indent = INDENT.exec(line)?.[0].length;
  if (indent === undefined) return undefined;
  const token = stockTokenAt(line, indent, false);
  if (
    token === undefined ||
    (token.name !== "DATE" && !STATEMENT_STARTS.has(token.name))
  ) {
    return undefined;
  }
  return declarationOf(stopFrom(line, indent));
}

const tagsAndLinks = (walk: TokenWalk) => {
  while (walk.take("TAG", "LINK"));
  return true;
};
const currency = (walk: TokenWalk) => walk.take("CURRENCY", "CAPITAL");
const transactionFields = (walk: TokenWalk) => {
  while (walk.take("STRING", "PIPE"));
  tagsAndLinks(walk);
};

/**
 * Each dated directive's fields after its keyword (a transaction's after its
 * flag), as stock's grammar reads them: the walk stops at the first token it
 * refuses. Stock's `currency` is a currency or a lone capital, an `open`
 * currency list may start empty (`,USD`), and a `custom` value is a string, a
 * date, a bool, an account, or a number expression with an optional currency
 * (`custom_value`), so a date there is a value and a flag after it the error.
 */
const DATED_FIELDS: Readonly<Record<string, (walk: TokenWalk) => unknown>> = {
  TXN: transactionFields,
  FLAG: transactionFields,
  ASTERISK: transactionFields,
  HASH: transactionFields,
  CAPITAL: transactionFields,
  OPEN: (walk) => {
    if (!walk.take("ACCOUNT")) return;
    currency(walk);
    while (walk.take("COMMA")) if (!currency(walk)) return;
    walk.take("STRING");
  },
  CLOSE: (walk) => walk.take("ACCOUNT"),
  COMMODITY: currency,
  PAD: (walk) => walk.take("ACCOUNT") && walk.take("ACCOUNT"),
  BALANCE: (walk) =>
    walk.take("ACCOUNT") &&
    walk.expression() &&
    (!walk.take("TILDE") || walk.expression()) &&
    currency(walk),
  PRICE: (walk) => currency(walk) && walk.expression() && currency(walk),
  EVENT: (walk) => walk.take("STRING") && walk.take("STRING"),
  QUERY: (walk) => walk.take("STRING") && walk.take("STRING"),
  NOTE: (walk) =>
    walk.take("ACCOUNT") && walk.take("STRING") && tagsAndLinks(walk),
  DOCUMENT: (walk) =>
    walk.take("ACCOUNT") && walk.take("STRING") && tagsAndLinks(walk),
  CUSTOM: (walk) => {
    if (!walk.take("STRING")) return;
    for (;;) {
      if (walk.take("STRING", "DATE", "BOOL", "ACCOUNT")) continue;
      if (!walk.sees("NUMBER", "PLUS", "MINUS", "LPAREN")) return;
      if (!walk.expression()) return;
      currency(walk);
    }
  },
};

/** The token stock's grammar refuses on a dated line, and the tokens its parser shifted on the line before it. */
export interface DatedLineError {
  /** Its column from 0. */
  column: number;
  /** Its grammar name; `undefined` for one stock's lexer refuses. */
  name: string | undefined;
  shifted: number;
}

/**
 * The first token stock's grammar refuses on `line`, a column-0 line that
 * starts with a date, before the line's end: the token after the date where
 * it is no flag or entry keyword (`2026-08-30 2026-08-31 * …`, `2026-08-30
 * include "x"`), or the first one after the directive's fields
 * ({@link DATED_FIELDS}). `undefined` for any other line, a line whose
 * directive reads to its end, and one that stops at a string going on past
 * the line, which is read where it closes (w31/287).
 */
export function datedLineError(line: string): DatedLineError | undefined {
  if (!/^\d/u.test(line)) return undefined;
  const walk = stockTokens(line, false);
  if (!walk.take("DATE")) return undefined;
  const entry = walk.tokens[walk.at]?.name;
  if (entry !== undefined && Object.hasOwn(DATED_FIELDS, entry)) {
    walk.take(entry);
    DATED_FIELDS[entry]!(walk);
  }
  const refused = walk.tokens[walk.at];
  if (refused !== undefined) {
    return { column: refused.start, name: refused.name, shifted: walk.at };
  }
  return walk.stop?.end === false
    ? { column: walk.stop.at, name: undefined, shifted: walk.at }
    : undefined;
}

const FIRST_DATE = /^\d{4,}[-/]\d+[-/]\d+/u;
const LATER_DECLARATION =
  /option|plugin|include|pushtag|poptag|pushmeta|popmeta|\d{4,}[-/]\d+[-/]\d/u;

/**
 * The declaration stock's parser recovers to on `line`, a column-0 line that
 * starts with a date whose directive it refuses ({@link datedLineError}), or
 * `undefined` (w31/287). From the token it refuses, it drops each up to one a
 * declaration starts with, as on any line it errs on, so `2026-08-30
 * 2026-08-31 * "Coffee"`, `2026-08-30 // 2026-08-31 * …`, `… balance
 * Assets:Cash 49.75 USD 2026-08-31 * "Coffee"` and `2026-08-30 * "a" include
 * "sub.bean"` read the coffee or the include, and `2026-08-30 custom "budget"
 * 2026-08-31 * "Coffee"`, whose date is a value, reads nothing.
 */
export function datedLineStop(line: string): DeclarationStop | undefined {
  // Only a statement's keyword or a date after the line's date starts
  // one: the cheap test before the line's tokens are read.
  const first = FIRST_DATE.exec(line)?.[0].length;
  if (first === undefined || !LATER_DECLARATION.test(line.slice(first))) {
    return undefined;
  }
  const refused = datedLineError(line);
  return refused === undefined
    ? undefined
    : declarationOf(stopFrom(line, refused.column));
}

/**
 * Where stock's parser stops dropping tokens on `line`, a column-0 line it
 * errs on: one whose first token it refuses ({@link refusedLineStop}), a
 * statement with a declaration after its fields ({@link statementTrailerStop}),
 * or a dated line whose directive it refuses before a declaration later on
 * the line ({@link datedLineStop}); `undefined` for any other line.
 */
export function columnZeroStop(line: string): TagLineStop | undefined {
  return (
    refusedLineStop(line) ?? statementTrailerStop(line) ?? datedLineStop(line)
  );
}

/** The declaration after the fields of the one `line` starts with, which stock's parser reads in its place. */
const trailingDeclarationStop = (line: string): DeclarationStop | undefined =>
  statementTrailerStop(line) ?? datedLineStop(line);

/** A declaration stock's parser reads on a line past an error. */
export interface DeclarationLink {
  /** The column it starts at. */
  at: number;
  /** The line written from its start ({@link declarationsFrom}). */
  line: string;
  /** Whether it is a dated directive, not a statement. */
  dated: boolean;
}

/**
 * Each declaration stock's parser reads in turn on `line` from `stop`: the
 * one there, then, while one is refused for another after its fields (`#TODO
 * include "a" include "b"`, `// 2026-08-30 balance … 2026-08-31 * "b"`), that
 * one. Each is `line` written from its start: its date or keyword first, the
 * columns before it moved to after that, so the line keeps its length.
 */
export function declarationsFrom(
  line: string,
  stop: DeclarationStop,
): DeclarationLink[] {
  const links: DeclarationLink[] = [];
  let read = line;
  for (
    let next: DeclarationStop | undefined = stop;
    next !== undefined;
    next = trailingDeclarationStop(read)
  ) {
    const end = next.kind === "directive" ? next.dateEnd : next.keywordEnd;
    read = read.slice(next.at, end) + " ".repeat(next.at) + read.slice(end);
    links.push({ at: next.at, line: read, dated: next.kind === "directive" });
  }
  return links;
}
