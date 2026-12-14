/**
 * Where Beancount's lexer starts a string (w31-routine/266).
 *
 * Stock's lexer (beancount 3.2.3, `lexer.l`) reads a `"` as a string's start
 * only where a token starts, and only when the string closes: its rule is
 * `\"([^\\\"]|\\.)*\"`, so a string runs over line breaks but not over a `\`
 * before one. Where no rule matches, its default rule reads an invalid token
 * up to the next whitespace, any `"` in it included. After `"Dell 27"`,
 * `Monitor"` is one `Invalid token: 'Monitor"'`; so is `$5"`, `s` and then
 * `Books"` after `"Joe"`, and `"first` where `"first line \` ends its line.
 * Stock drops the directive that holds one and reads the next line as usual.
 *
 * rustledger 0.24.0 opens a string at any `"`, and so does every hand-written
 * scanner here that matches `"(?:[^"\\]|\\.)*"` from any quote or toggles on
 * each one. That string ran to the next `"` in the file, so from there on text
 * inside strings was read as code and code as string: each later directive
 * was `parse error: unexpected input` and lost, and a scanner read a `true` or
 * a `2026-02-30` inside a later narration as a token.
 *
 * {@link strayQuoteTokens} finds each invalid token that holds a `"`, as
 * stock's lexer reads the file. `parseableFiles` hands the engine none of the
 * directive or line that holds one, `splitIntoBlocks` and `stockSyntaxErrors`
 * read the file with those quotes masked ({@link withStrayQuotesMasked}), and
 * `stockSyntaxErrors` reports stock's lexer errors on the lines blanked
 * ({@link stockLexerErrors}). A line Beancount skips (`isSkippedLine`) is read
 * as the comment the engine is handed.
 *
 * A column-0 tag line (`#NOTE bought a 27" monitor`, see `tag-lines.ts`) is
 * no line stock skips: its lexer reads tokens there, so a quote stock's parser
 * reaches before any directive on it opens a string that runs to the next `"`
 * in the file, and the entry that quote opened is dropped (w31-routine/269). So does a
 * quote on a line of text (`Returned the 27" monitor`, `27" monitor`), or on
 * an indented line no dated directive holds: its parser refuses the line's
 * first token, or its INDENT, and drops the tokens after it, that string's
 * included (w31-routine/299). The engine was handed the opening quote with the closing
 * one blank, so its string ran on and lost every later entry.
 * {@link strayQuoteTokens} names such a string too (`runaway`):
 * `parseableFiles` hands the engine none of it or of the entry it runs into,
 * and the masked text reads it as blanks.
 *
 * backend-v2 restates this file (`src/features/ledger/utils/stray-quotes.ts`);
 * packages share no code. `verify:rustledger` fails once the raw engine reads
 * `Monitor"` as stock does, which is the cue to delete it.
 */
import { stockReadsCommas } from "./posting-syntax-errors";
import { refusedLineStop, statementTrailerStop } from "./tag-lines";

/** A token stock's lexer cannot read, from `start` up to `end`. */
export interface TokenSpan {
  start: number;
  end: number;
}

/**
 * A token stock's lexer cannot read that holds a `"`, or, with `runaway`, a
 * string stock's parser drops that goes on past its line, which a tag line, a
 * line of text or an indented line no entry holds opens ({@link strayQuoteTokens}).
 */
export interface StraySpan extends TokenSpan {
  runaway?: true;
}

/**
 * A rule of stock's lexer that may match at a token's start, in `lexer.l`'s
 * order, with how many characters of its match are trailing context: flex
 * counts them when it takes the longest match, then gives them back.
 */
interface Rule {
  pattern: RegExp;
  context: number;
}

const NON_ASCII = String.raw`[^\x00-\x7f]`;
const ACCOUNT_TYPE = String.raw`(?:[A-Z]|${NON_ASCII})(?:[A-Za-z0-9-]|${NON_ASCII})*`;
const ACCOUNT_NAME = String.raw`(?:[A-Z0-9]|${NON_ASCII})(?:[A-Za-z0-9-]|${NON_ASCII})*`;
/** The rule for numbers, whose text {@link stockLexerErrors} checks. */
const NUMBER_RULE: Rule = {
  // Flex takes `1,000` whole where `[0-9]+` would stop at `1`.
  pattern: /(?:[0-9][0-9,]*[0-9]|[0-9])(?:\.[0-9]*)?/y,
  context: 0,
};
const RULES: readonly Rule[] = [
  { pattern: /TRUE|FALSE|NULL/y, context: 0 },
  { pattern: /[A-Z][A-Z0-9'._-]*[A-Z0-9]/y, context: 0 },
  { pattern: /\/[A-Z0-9'._-]*[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?/y, context: 0 },
  { pattern: /@@|\{\{|\}\}|[|@{},~+\-/()#*:!&?%]/y, context: 0 },
  // A capital alone, before whitespace.
  { pattern: /[A-Z][ \t\n]/y, context: 1 },
  {
    pattern:
      /txn|balance|open|close|commodity|pad|event|query|custom|price|note|document|pushtag|poptag|pushmeta|popmeta|option|plugin|include/y,
    context: 0,
  },
  { pattern: /[0-9]{4,}[-/][0-9]+[-/][0-9]+/y, context: 0 },
  {
    pattern: new RegExp(`${ACCOUNT_TYPE}(?::${ACCOUNT_NAME})+`, "y"),
    context: 0,
  },
  NUMBER_RULE,
  { pattern: /[#^][A-Za-z0-9_/.-]+/y, context: 0 },
  // A key, before its colon.
  { pattern: /[a-z][A-Za-z0-9_-]+:/y, context: 1 },
];

/** A string as stock's lexer reads one: `\` escapes any character but a line break. */
const STRING = /"(?:[^\\"]|\\[^\n])*"/y;
/** What stock's lexer reads as an invalid token: everything up to whitespace. */
const INVALID = /[^ \t\n\r]+/y;
/** A run of characters that holds no string's start and no comment. */
const PLAIN_RUN = /[^ \t\r\n";]+/y;
/** A line Beancount skips, as `isSkippedLine` in `parseable-files.ts` reads it. */
const SKIPPED_LINE_START = /[*#:!&?%]/u;
/** A character a tag goes on with: `#` and one is a tag, not a line Beancount skips. */
const TAG_CHARACTER = /[A-Za-z0-9_/.-]/u;

/**
 * Where the token stock's lexer reads at `at` ends, and whether it is a
 * number, or `undefined` where no rule but the default one matches there.
 */
function tokenAt(
  source: string,
  at: number,
): { end: number; number: boolean } | undefined {
  let best: Rule | undefined;
  let bestLength = 0;
  for (const rule of RULES) {
    rule.pattern.lastIndex = at;
    if (!rule.pattern.test(source)) continue;
    const length = rule.pattern.lastIndex - at;
    if (length > bestLength) {
      best = rule;
      bestLength = length;
    }
  }
  return best === undefined
    ? undefined
    : { end: at + bestLength - best.context, number: best === NUMBER_RULE };
}

/** Where the string that starts at `at` closes, or `undefined` when it cannot. */
function stringEnd(source: string, at: number): number | undefined {
  STRING.lastIndex = at;
  return STRING.test(source) ? STRING.lastIndex : undefined;
}

/** What {@link readTokens} hands on: an invalid token, a number with a comma in it, or a runaway string. */
type Found = "invalid" | "number" | "runaway";

/** A date as stock's lexer reads one, at a line's start (a file's after its byte-order mark): a dated directive's line. */
const DATE_START = /\uFEFF?[0-9]{4,}[-/][0-9]+[-/][0-9]+/y;

/**
 * Where, in `line`, a line stock's parser errs on from its first token, a
 * string opens that its parser drops with the line's other tokens, or
 * `undefined` (w31-routine/269, w31-routine/299): the first quote that opens a string the line
 * does not close, before any declaration its parser recovers to there
 * (`stop`, `refusedLineStop`), or the line's first character, a quote whose
 * string the line does not close.
 */
function droppedStringAt(
  line: string,
  stop = refusedLineStop(line),
): number | undefined {
  if (stop !== undefined) return stop.kind === "string" ? stop.at : undefined;
  return line[0] === '"' ? 0 : undefined;
}

/**
 * Reads `source` from `from` (a line's start, outside any string) up to `to`
 * as stock's lexer does, handing `found` each invalid token, each number
 * with a comma in it (`1,000`, `1,00`), and each string stock's parser drops
 * that goes on past its line (`runaway`). Such a string opens on a line whose
 * first token its parser refuses, before any declaration it recovers to there:
 * a column-0 tag line (`#NOTE bought a 27" monitor`, w31-routine/269), line of text
 * (`Returned the 27" monitor`, `27" monitor`, `"Returned`), or indented line
 * that goes on no dated directive (after a blank line, a comment, a statement
 * or such a line; w31-routine/299). Where `every` is unset, a run of characters that
 * runs into no `"` or `;` is skipped unread: it holds no string, no comment
 * and no quote. As a function, it says for an offset whether the tokens there
 * are read, and is asked in order.
 */
export function readTokens(
  source: string,
  from: number,
  to: number,
  every: boolean | ((at: number) => boolean),
  found: (token: TokenSpan, kind: Found) => void,
): void {
  let at = from;
  /** Where a string stock's parser drops would run on past its line, or -1. */
  let runawayAt = -1;
  /** Whether an indented line here goes on a dated directive, as its body. */
  let dated = false;
  /** Whether the line `at` is on has a token read yet. */
  let begun = false;
  const lineFrom = (start: number) => {
    const end = source.indexOf("\n", start);
    return source.slice(start, end === -1 ? source.length : end);
  };
  while (at < to) {
    const char = source[at]!;
    if (char === "\n") {
      // A blank or whitespace-only line ends the directive above it.
      if (!begun) dated = false;
      begun = false;
      at += 1;
      continue;
    }
    if (char === " " || char === "\t" || char === "\r") {
      at += 1;
      continue;
    }
    const lineStart = at === 0 || source[at - 1] === "\n";
    const skips =
      char === ";" ||
      (lineStart &&
        SKIPPED_LINE_START.test(char) &&
        !(char === "#" && TAG_CHARACTER.test(source[at + 1] ?? "")));
    if (!begun) {
      begun = true;
      if (lineStart) {
        DATE_START.lastIndex = at;
        if (DATE_START.test(source)) {
          dated = true;
        } else if (skips) {
          dated = false;
        } else {
          const line = lineFrom(at);
          const stop = refusedLineStop(line);
          dated = (stop ?? statementTrailerStop(line))?.kind === "directive";
          const quote = droppedStringAt(line, stop);
          if (quote !== undefined) runawayAt = at + quote;
        }
      } else if (!dated && !skips) {
        const line = lineFrom(at);
        const quote = line.includes('"') ? droppedStringAt(line) : undefined;
        if (quote !== undefined) runawayAt = at + quote;
      }
    }
    if (skips) {
      const lineEnd = source.indexOf("\n", at);
      at = lineEnd === -1 ? source.length : lineEnd;
      continue;
    }
    if (char !== '"' && !(every === true || (every !== false && every(at)))) {
      PLAIN_RUN.lastIndex = at;
      PLAIN_RUN.test(source);
      const next = source[PLAIN_RUN.lastIndex];
      if (next !== '"' && next !== ";") {
        at = PLAIN_RUN.lastIndex;
        continue;
      }
    }
    if (char === '"') {
      const end = stringEnd(source, at);
      if (end !== undefined) {
        if (at === runawayAt && source.slice(at, end).includes("\n")) {
          found({ start: at, end }, "runaway");
        }
        at = end;
        continue;
      }
    } else {
      const token = tokenAt(source, at);
      if (token !== undefined) {
        if (token.number && source.slice(at, token.end).includes(",")) {
          found({ start: at, end: token.end }, "number");
        }
        at = token.end;
        continue;
      }
    }
    INVALID.lastIndex = at;
    INVALID.test(source);
    found({ start: at, end: INVALID.lastIndex }, "invalid");
    at = INVALID.lastIndex;
  }
}

/** A `\` before a line break or a `"`: a string that may not close as the engine reads it. */
const ESCAPED_BREAK_OR_QUOTE = /\\["\r\n]/u;

/**
 * Whether `source` may hold a stray quote, so that only then is it read token
 * by token: a `\` before a line break or a `"`, a line with an odd number of
 * `"` (a string goes on past it, or a quote is stray), or a quote that opens
 * a pair, its line's quotes paired in order, after anything but a blank or
 * the line's start. Where none is, each line's strings are those pairs, and
 * the first stray quote on a line would open one after the token it is in
 * (`Monitor"`, `Up"`). A ledger with none costs one pass over its quotes.
 */
function mayHoldStrayQuote(source: string): boolean {
  if (ESCAPED_BREAK_OR_QUOTE.test(source)) return true;
  let opens = true;
  let lineEnd = source.indexOf("\n");
  for (
    let at = source.indexOf('"');
    at !== -1;
    at = source.indexOf('"', at + 1)
  ) {
    if (lineEnd !== -1 && at > lineEnd) {
      if (!opens) return true;
      lineEnd = source.indexOf("\n", at);
    }
    if (opens && at > 0 && !/[ \t\n]/u.test(source[at - 1]!)) return true;
    opens = !opens;
  }
  return !opens;
}

const NONE: readonly StraySpan[] = Object.freeze([]);
/** The last few sources read, since every block scan of a load asks again. */
const recent = new Map<string, readonly StraySpan[]>();
const RECENT_LIMIT = 8;

/**
 * Each invalid token in `source` that holds a `"`, in order, as stock's lexer
 * reads the file: one a quote is reached inside (`Monitor"`, `$5"`), or one
 * that starts with a quote whose string cannot close (`"first line \`, a
 * last `"` with none after it). Among them, each string stock's parser drops
 * that goes on past its line (`runaway`, w31-routine/269, w31-routine/299), from its quote to
 * the one closing it.
 */
export function strayQuoteTokens(source: string): readonly StraySpan[] {
  if (!source.includes('"') || !mayHoldStrayQuote(source)) return NONE;
  const known = recent.get(source);
  if (known !== undefined) return known;
  const strays: StraySpan[] = [];
  readTokens(source, 0, source.length, false, (token, kind) => {
    if (kind === "runaway") strays.push({ ...token, runaway: true });
    else if (
      kind === "invalid" &&
      source.slice(token.start, token.end).includes('"')
    ) {
      strays.push(token);
    }
  });
  const result = strays.length === 0 ? NONE : Object.freeze(strays);
  if (recent.size >= RECENT_LIMIT) {
    recent.delete(recent.keys().next().value!);
  }
  recent.set(source, result);
  return result;
}

/**
 * Where the `"` sits whose string runs from before `offset` to after it, or
 * `undefined` (w31-routine/282). Before `offset`, it is a quote no later one closes
 * (a half-typed `note Assets:Cash "called the bank`): stock reads it as an
 * invalid token and the lines below as usual. Text written after it that
 * holds a `"` closes it, and stock reads everything in between as the
 * string's text, so nothing written there is booked. The text before
 * `offset` reads the same either way, so the quote is one
 * {@link strayQuoteTokens} finds there, and the first such that `source`
 * closes is the one.
 */
export function quoteOpenAcross(
  source: string,
  offset: number,
): number | undefined {
  for (const { start, runaway } of strayQuoteTokens(source.slice(0, offset))) {
    if (
      !runaway &&
      source[start] === '"' &&
      stringEnd(source, start) !== undefined
    ) {
      return start;
    }
  }
  return undefined;
}

/**
 * `source` with each `"` inside a stray token ({@link strayQuoteTokens})
 * written as `'`, and each runaway string written as blanks,
 * its quotes included and its line breaks kept: what stock reads there is a
 * string's text. Each is one character for one, so no line or column moves
 * and a scanner that opens a string at any quote reads the strings stock
 * reads, and reads no code where stock reads none.
 */
export function withStrayQuotesMasked(source: string): string {
  const strays = strayQuoteTokens(source);
  if (strays.length === 0) return source;
  let masked = "";
  let last = 0;
  for (const { start, end, runaway } of strays) {
    masked += source.slice(last, start);
    const text = source.slice(start, end);
    masked += runaway
      ? text.replace(/[^\r\n]/gu, " ")
      : text.replaceAll('"', "'");
    last = end;
  }
  return masked + source.slice(last);
}

/**
 * Whether a quoted string is still open at the end of `line`, given whether
 * one was open at its start. Beancount strings escape `"` and `\\` with a
 * backslash; outside a string, `;` starts a comment that runs to line end.
 */
export function endsInsideString(line: string, startsInside: boolean): boolean {
  let inside = startsInside;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inside) {
      if (ch === "\\") i += 1;
      else if (ch === '"') inside = false;
    } else if (ch === '"') {
      inside = true;
    } else if (ch === ";") {
      break;
    }
  }
  return inside;
}

/**
 * Stock's lexer errors from `from` (a line's start, outside any string) up to
 * `to`, in order: `Invalid token` at each token it cannot read, and
 * `ValueError: Invalid number format` at each number whose commas it refuses
 * (`1,00`).
 */
export function stockLexerErrors(
  source: string,
  from: number,
  to: number,
): Array<TokenSpan & { message: string }> {
  const errors: Array<TokenSpan & { message: string }> = [];
  readTokens(source, from, to, true, (token, kind) => {
    if (kind === "runaway") return;
    const text = source.slice(token.start, token.end);
    if (kind === "number" && stockReadsCommas(text)) return;
    errors.push({
      ...token,
      message:
        kind === "number"
          ? `ValueError: Invalid number format: '${text}'`
          : `Invalid token: '${text}'`,
    });
  });
  return errors;
}
