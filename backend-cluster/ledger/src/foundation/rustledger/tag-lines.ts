import { withStockLines } from "./stock-lines";
import { stockTokenAt } from "./posting-syntax-errors";
import { END_OF_LINE, stockTokens, type TokenWalk } from "./stock-token-walk";

/**
 * Where stock's parser reads on past a syntax error on a line (w31-routine/244,
 * w31-routine/269, w31-routine/285).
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
 * for what follows its fields (`option "title" "x" include "2024.bean"`) is
 * read on from the same way, and so is a dated line whose directive stock
 * refuses for a token on it (`2026-08-30 2026-08-31 * "Coffee"`, `… balance
 * Assets:Cash 49.75 USD 2026-08-30 * "Coffee"`, w31-routine/287), and a dated
 * directive's indented line that starts a declaration (`  include
 * "2024.bean"` under a posting) or has one run onto it (`  Assets:Cash -5.00
 * USD 2026-08-30 * "Coffee"`, w31-routine/289).
 */

/**
 * A column-0 line Beancount skips whole, as a pattern to read at a line's
 * start outside a string: one that starts with `*`, `:`, `!`, `&`, `?` or `%`,
 * or with a `#` no tag character follows (w21/654, w31-routine/099). A tag line is
 * none.
 */
export const SKIPPED_LINE = String.raw`(?:[*:!&?%]|#(?![A-Za-z0-9_/.-]))[^\n]*`;

/** A line Beancount skips whole, or a string or comment matched first. */
export const SKIPPED_LINE_OR_TOKEN_RE = withStockLines(
  new RegExp(String.raw`^${SKIPPED_LINE}|"(?:[^"\\]|\\.)*"|;[^\n]*`, "gmu"),
);
const SKIPPED_LINE_RE = new RegExp(`^${SKIPPED_LINE}`, "u");

/**
 * Whether Beancount skips `line` whole, so a `"` on it opens no string. Only
 * meaningful for a line that starts outside a string.
 */
export function isSkippedLine(line: string): boolean {
  return SKIPPED_LINE_RE.test(line);
}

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
 * refuses, after that error; `undefined` for any other line (w31-routine/269,
 * w31-routine/285). That first token is a tag (`#TODO`), one its lexer refuses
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
 * A statement's keyword at the start of a line, as stock's lexer reads it
 * (w31-routine/294): the keyword, whatever is written against it. Its lexer reads
 * `pushtag1`, `pushtags`, `option-`, `include"q"` and `pushtagpushtag` as the
 * keyword and a token after it, which its grammar then refuses (`syntax error,
 * unexpected NUMBER, expecting TAG`, `Invalid token: 's'`) or, for a field
 * written against it (`pushtag#trip`, `plugin"…"`), reads. Only a key is one
 * token with it (`pushtag:`, `option-x:`), and starts no statement.
 */
export const STATEMENT_KEYWORD_RE =
  /^(option|plugin|include|pushtag|poptag|pushmeta|popmeta)(?![A-Za-z0-9_-]*:)/u;

/**
 * The declaration stock's parser recovers to on `line`, a statement it
 * refuses for what follows its fields (`option "title" "x" include
 * "sub.bean"`, `plugin "…" 2026-08-30 * "Coffee"`) or for a token written
 * against its keyword (`pushtaginclude "sub.bean"`, `pushtagpushtag #trip`,
 * w31-routine/294), or `undefined` (w31-routine/285). A statement's fields are strings, a
 * tag, or a key and one value, and none starts a declaration, so the first
 * declaration after the keyword is where the parser, having dropped the
 * statement at the token it refused, reads on; a `pushmeta` value that is a
 * date is its value.
 */
export function statementTrailerStop(
  line: string,
): DeclarationStop | undefined {
  const keyword = STATEMENT_KEYWORD_RE.exec(line)?.[1];
  if (keyword === undefined) return undefined;
  let at = keyword.length;
  if (keyword === "pushmeta") {
    // Its key, its colon and its value, which may be left out, are its own;
    // stock refuses the first token that is none of them (`pushmeta1
    // 2026-08-30 * "Coffee"`), and reads on from there.
    for (const field of ["KEY", "COLON", undefined]) {
      SPACE.lastIndex = at;
      at += SPACE.exec(line)![0].length;
      const token = stockTokenAt(line, at, false);
      if (
        token === undefined ||
        STATEMENT_STARTS.has(token.name) ||
        (field !== undefined && token.name !== field)
      ) {
        break;
      }
      at = token.end;
    }
  }
  return declarationOf(stopFrom(line, at));
}

const tagsAndLinks = (walk: TokenWalk) => {
  while (walk.take("TAG", "LINK"));
  return true;
};
const currency = (walk: TokenWalk) => walk.take("CURRENCY", "CAPITAL");

/** The tokens a posting's flag is: a flag, `*`, `#` or a lone capital. */
const POSTING_FLAGS = ["FLAG", "ASTERISK", "HASH", "CAPITAL"];
/** The tokens a transaction's flag is, after its date: a posting's, or `txn`. */
const TRANSACTION_FLAGS: ReadonlySet<string> = new Set([
  "TXN",
  ...POSTING_FLAGS,
]);
/** The tokens a posting starts with: its flag, or its account. */
const POSTING_STARTS: ReadonlySet<string> = new Set([
  "ACCOUNT",
  ...POSTING_FLAGS,
]);

/** Whether `line`, a column-0 line, starts a transaction: a date, then its flag. */
export function opensTransaction(line: string): boolean {
  const date = stockTokenAt(line, 0, false);
  if (date?.name !== "DATE") return false;
  SPACE.lastIndex = date.end;
  const at = date.end + SPACE.exec(line)![0].length;
  const flag = stockTokenAt(line, at, false);
  return flag !== undefined && TRANSACTION_FLAGS.has(flag.name);
}

/** What stock expects where an indented line's first token goes in a transaction, and in any other dated directive. */
const BODY_LINE_START = "end of file or EOL or TAG or LINK";
const KEY_LINE_START = "end of file or EOL or KEY";
/** What stock expects after a posting's account, units or cost. */
const AFTER_UNITS = "end of file or EOL or ATAT or AT";
const NUMBER_STARTS = ["NUMBER", "PLUS", "MINUS", "LPAREN"];

/** A posting's units or price (`incomplete_amount`): a number expression and a currency, each of which may be left out. */
const incompleteAmount = (walk: TokenWalk) => {
  if (walk.sees(...NUMBER_STARTS) && !walk.expression()) return false;
  currency(walk);
  return true;
};

/**
 * One of a cost's components (`cost_comp`): a date, a string, `*`, or an
 * amount whose number or currency may be left out, with a `#` and a total
 * before its currency.
 */
function costComponent(walk: TokenWalk): boolean {
  if (walk.take("DATE", "STRING", "ASTERISK")) return true;
  const number = walk.sees(...NUMBER_STARTS);
  if (number && !walk.expression()) return false;
  if (walk.take("HASH")) {
    if (walk.sees(...NUMBER_STARTS) && !walk.expression()) return false;
    return currency(walk) || walk.expect("CAPITAL or CURRENCY");
  }
  return currency(walk) || number || walk.expect("HASH or CAPITAL or CURRENCY");
}

/** A posting's cost (`cost_spec`), which may be left out: its components between `{` and `}`, or `{{` and `}}`. */
function costSpec(walk: TokenWalk): boolean {
  const close = walk.take("LCURL")
    ? "RCURL"
    : walk.take("LCURLCURL")
      ? "RCURLCURL"
      : undefined;
  if (close === undefined || walk.take(close)) return true;
  do {
    if (!costComponent(walk)) return false;
  } while (walk.take("COMMA"));
  return walk.take(close) || walk.expect(`${close} or COMMA`);
}

/**
 * A posting (`posting`), after its indent: an optional flag, its account, its
 * units, its cost and, after `@` or `@@`, its price. Its units and price may
 * each be a number or a currency alone, or neither.
 */
function posting(walk: TokenWalk): void {
  walk.take(...POSTING_FLAGS);
  if (!walk.take("ACCOUNT")) {
    walk.expect("ACCOUNT");
    return;
  }
  if (!incompleteAmount(walk) || !costSpec(walk)) return;
  if (walk.take("AT", "ATAT")) {
    if (incompleteAmount(walk)) walk.expect(END_OF_LINE);
    return;
  }
  walk.expect(AFTER_UNITS);
}

/** The token stock's grammar refuses on an indented line, and the tokens it expected there (`null`: too many to list). */
export interface IndentedLineError {
  /** Its column from 0. */
  column: number;
  /** Its grammar name; `undefined` for one stock's lexer refuses. */
  name: string | undefined;
  expecting: string | null;
}

/**
 * The first token stock's grammar refuses on `line`, an indented line of a
 * dated directive's body, before the line's end (w31-routine/289). A transaction's
 * line is a posting, a key and its value, or tags and links; any other
 * directive's is a key and its value. `undefined` for a line that reads to
 * its end, one that ends wanting more (`{1 USD`), and one that stops at a
 * string going on past the line.
 */
function indentedLineError(
  line: string,
  transaction: boolean,
): IndentedLineError | undefined {
  const walk = stockTokens(line, false);
  const first = walk.tokens[0]?.name;
  if (first === "KEY") {
    if (walk.take("KEY") && walk.take("COLON") && walk.value()) {
      walk.expect(END_OF_LINE);
    }
  } else if (transaction && (first === "TAG" || first === "LINK")) {
    tagsAndLinks(walk);
    walk.expect(BODY_LINE_START);
  } else if (transaction && first !== undefined && POSTING_STARTS.has(first)) {
    posting(walk);
  } else {
    walk.expect(transaction ? BODY_LINE_START : KEY_LINE_START);
  }
  const at = walk.unexpected?.at ?? walk.at;
  const refused = walk.tokens[at];
  if (refused !== undefined) {
    return {
      column: refused.start,
      name: refused.name,
      expecting: walk.unexpected?.expecting ?? END_OF_LINE,
    };
  }
  return walk.stop?.end === false
    ? { column: walk.stop.at, name: undefined, expecting: null }
    : undefined;
}

/**
 * A statement's keyword, or a date with what may be a flag or a keyword after
 * it, somewhere on a line: the cheap test before an indented line is read for
 * a declaration, which passes a metadata date (`date: 2026-01-02`) and a
 * cost's (`{5 USD, 2026-01-01}`) by.
 */
const DECLARATION_START =
  /option|plugin|include|pushtag|poptag|pushmeta|popmeta|\d{4,}[-/]\d+[-/]\d+[ \t]*[*!&#?%A-Za-z]/u;

/**
 * How stock reads `line`, an indented line no dated directive's block holds,
 * after its `unexpected INDENT`: from its first token it drops each up to one
 * a declaration starts with, as on any line it errs on (`  pushtag #p`,
 * `  2026-03-06 note …`, `  Assets:Cash 5 USD 2026-03-08 * "x"`);
 * `undefined` where none may start. rustledger 0.24 read such a declaration
 * past its own error; 0.25 drops it (w31-routine/295, w6/m14).
 */
export function strayIndentStop(line: string): TagLineStop | undefined {
  if (!/^[ \t]/u.test(line) || !DECLARATION_START.test(line)) return undefined;
  return stopFrom(line, line.length - line.trimStart().length);
}

/** Whether a declaration may start somewhere on `line` ({@link DECLARATION_START}): the cheap test before it is read for one. */
export const mayHoldDeclaration = (line: string): boolean =>
  DECLARATION_START.test(line);

/**
 * The declaration stock's parser recovers to on `line`, an indented line of
 * a dated directive's body (a `transaction`'s or another's), and the token it
 * refused there, or `undefined` (w31-routine/285, w31-routine/289). From the first token its
 * grammar refuses on the line ({@link indentedLineError}) it drops each up to
 * one a declaration starts with, as on any line it errs on, and drops the
 * directive. So an indented declaration (`  include "sub.bean"`,
 * `  2026-08-30 * "Coffee"`) is read, and so is one run onto a posting or a
 * metadata line, a lost line break (`  Assets:Cash -5.00 USD 2026-08-30 *
 * "Coffee"`, `  ref: "x" pushtag #trip`); a metadata value that is a date
 * (`  due: 2026-08-31 * "y"`) is its value, so that line reads nothing.
 */
export function indentedLineRecovery(
  line: string,
  transaction: boolean,
): { refused: IndentedLineError; stop: DeclarationStop } | undefined {
  // Only a statement's keyword or a date and a flag or keyword start one: the
  // cheap test before the line's tokens are read.
  if (!DECLARATION_START.test(line)) return undefined;
  const refused = indentedLineError(line, transaction);
  if (refused === undefined) return undefined;
  const stop = declarationOf(stopFrom(line, refused.column));
  return stop === undefined ? undefined : { refused, stop };
}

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
interface DatedLineError {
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
 * the line, which is read where it closes (w31-routine/287).
 */
function datedLineError(line: string): DatedLineError | undefined {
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
 * `undefined` (w31-routine/287). From the token it refuses, it drops each up to one a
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
