/**
 * A carriage return that ends no CRLF pair (w31-routine/347).
 *
 * Beancount 3.2.3's lexer (`lexer.l`) reads `\r` as whitespace: its rule
 * `[ \t\r]+` skips it between tokens and at a line's end, a `;` comment and a
 * skipped line run over it, and only `\n` ends a line or counts one. A string
 * keeps it as text. A file whose lines end `\r\r\n` (a CRLF file converted to
 * CRLF again), or one with a `\r` between two tokens, reads as its spaced
 * twin. rustledger 0.24.0 accepts a `\r` only before `\n`: any other is
 * `parse error: unexpected input`, and its recovery drops the directive
 * around it, so a ledger stock reads clean lost every entry.
 *
 * {@link withStrayCarriageReturnsAsSpaces} writes each such `\r` as a space,
 * one character for one, so no line or column moves. A parse, a query,
 * `withLedger` and an entry's block hand the engine that text, and every scan
 * of the source that stands in for stock's parser reads it, as the split into
 * blocks that serves an entry's source does; the text served and written is
 * the file's own.
 * Where stock reads a `\r` as more than a space:
 *
 * - inside a string, which keeps it as text, it stays;
 * - in the whitespace a line starts with, when a token follows. Stock's
 *   indent is `^[ \t]+/[^ \t\r\n]`, so a `\r` there takes the indent away,
 *   where a space would make one: the line reads as if it started at column
 *   0. Its first tokens are written there instead, the whitespace after
 *   them, so `\r2026-01-05 open Assets:Cash` opens the account, and
 *   `\r  Assets:Cash 5 USD` under a transaction is no posting but a line
 *   stock's parser refuses, which ends the transaction above it. A comment
 *   after such whitespace (`  \r; note`) is a column-0 comment. A line whose
 *   first character would make it one Beancount skips at column 0 (`\r*`,
 *   `\r#`), or that starts with a string's quote or a capital alone, keeps
 *   its `\r`, which the engine refuses as stock's parser refuses the line. A
 *   whitespace-only line is a blank line either way;
 * - after a capital standing alone (`5 V\r`), it stays: stock reads a capital
 *   alone as a token only before a space, a tab or a line feed, so `V\r` is
 *   `Invalid token: 'V'` and drops its directive, as `V` before a CRLF is.
 *
 * `verify:rustledger` (`scripts/stray-carriage-returns.ts`) fails once the raw
 * engine reads a stray `\r` as stock does, which is the cue to delete this
 * file.
 */
import type { FileMap } from "@rustledger/wasm";
import { withStrayQuotesMasked } from "./stray-quotes";
import { SKIPPED_LINE } from "./tag-lines";

/** A `\r` that ends no CRLF pair. */
const STRAY_CR = /\r(?!\n)/u;
const SKIPPED_LINE_RE = new RegExp(`^${SKIPPED_LINE}`, "u");
/**
 * A capital no token character comes before, so it stands alone: one stock's
 * lexer refuses before a `\r`.
 */
const LONE_CAPITAL_RE = /(?<![A-Za-z0-9'._\-/:#^]|\P{ASCII})[A-Z]$/u;

const isBlank = (char: string | undefined) =>
  char === " " || char === "\t" || char === "\r";

/** The characters a token can neither hold nor go on past: blanks, a string's quote, a comment's `;`. */
const TOKEN_END = /[ \t\r\n";]/u;
/** A first character that makes a column-0 line one Beancount skips. */
const SKIPPED_LINE_START = /[*:#!&?%]/u;

/**
 * Where the run of tokens that starts the line at `first` ends, when stock's
 * lexer reads it the same at column 0, so it can be written there; or
 * `undefined`. A string's quote, or a character a skipped line starts with,
 * reads otherwise at column 0, and so does a capital alone before anything
 * but a space, a tab or a line feed (`X\r`, `X"`).
 */
function leadingToken(read: string, first: number): number | undefined {
  if (read[first] === '"' || SKIPPED_LINE_START.test(read[first]!)) {
    return undefined;
  }
  let end = first + 1;
  while (end < read.length && !TOKEN_END.test(read[end]!)) end += 1;
  if (
    end === first + 1 &&
    /[A-Z]/u.test(read[first]!) &&
    !(end === read.length || /[ \t\n]/u.test(read[end]!))
  ) {
    return undefined;
  }
  return end;
}

/**
 * `source` with each `\r` Beancount's lexer reads as a space written as one,
 * one character for one (see the module comment). A source with none is
 * returned as it is.
 */
export function withStrayCarriageReturnsAsSpaces(source: string): string {
  if (!STRAY_CR.test(source)) return source;
  // Each stray quote masked, so the strings read are stock's (w31-routine/266).
  const read = withStrayQuotesMasked(source);
  let written = "";
  let last = 0;
  const write = (at: number, char: string) => {
    written += source.slice(last, at) + char;
    last = at + 1;
  };
  /** Each stray `\r` from `from` up to `to` written as a space. */
  const space = (from: number, to: number) => {
    for (let at = read.indexOf("\r", from); at !== -1 && at < to;) {
      if (read[at + 1] !== "\n") write(at, " ");
      at = read.indexOf("\r", at + 1);
    }
  };
  let at = 0;
  let inString = false;
  while (at < read.length) {
    if (!inString) {
      // A line's start, outside a string.
      const lineEnd = read.indexOf("\n", at);
      const end = lineEnd === -1 ? read.length : lineEnd;
      let first = at;
      while (first < end && isBlank(read[first])) first += 1;
      const indentCr = STRAY_CR.test(read.slice(at, first));
      if (first === end) {
        space(at, end);
        at = end + 1;
        continue;
      }
      if (indentCr && read[first] === ";") {
        write(at, ";");
        for (let k = at + 1; k <= first; k += 1) write(k, " ");
        space(first + 1, end);
        at = end + 1;
        continue;
      }
      if (first === at && SKIPPED_LINE_RE.test(read.slice(at, end))) {
        space(at, end);
        at = end + 1;
        continue;
      }
      const lead = indentCr ? leadingToken(read, first) : undefined;
      if (lead !== undefined) {
        // `\r2026-01-05 open …` reads as `2026-01-05 open …` at column 0.
        for (let k = 0; k < lead - first; k += 1) {
          write(at + k, source[first + k]!);
        }
        for (let k = at + lead - first; k < lead; k += 1) write(k, " ");
        at = lead;
      } else {
        at = first;
      }
    }
    // The rest of the line, or of the string open at its start.
    while (at < read.length) {
      const char = read[at]!;
      if (inString) {
        if (char === "\\") at += 1;
        else if (char === '"') inString = false;
      } else if (char === "\n") {
        at += 1;
        break;
      } else if (char === '"') {
        inString = true;
      } else if (char === ";") {
        const lineEnd = read.indexOf("\n", at);
        const end = lineEnd === -1 ? read.length : lineEnd;
        space(at, end);
        at = end;
        continue;
      } else if (
        char === "\r" &&
        read[at + 1] !== "\n" &&
        !LONE_CAPITAL_RE.test(read.slice(Math.max(0, at - 2), at))
      ) {
        write(at, " ");
      }
      at += 1;
    }
  }
  return written + source.slice(last);
}

/** Each file map's spaced twin, which is its own: a parse reads one several times. */
const spacedFiles = new WeakMap<FileMap, FileMap>();

/**
 * `files` with each file's stray `\r` written as a space
 * ({@link withStrayCarriageReturnsAsSpaces}); `files` itself when no file
 * holds one. The same map is returned for the same `files`.
 */
export function filesWithStrayCarriageReturnsAsSpaces(files: FileMap): FileMap {
  const known = spacedFiles.get(files);
  if (known !== undefined) return known;
  let spaced: FileMap = files;
  for (const [path, text] of Object.entries(files)) {
    const read = withStrayCarriageReturnsAsSpaces(text);
    if (read === text) continue;
    if (spaced === files) {
      spaced = Object.assign(Object.create(null), files) as FileMap;
    }
    spaced[path] = read;
  }
  spacedFiles.set(files, spaced);
  spacedFiles.set(spaced, spaced);
  return spaced;
}
