/**
 * A comment or a key under a posting, indented no deeper than it (w31-routine/348).
 *
 * Beancount 3.2.3 gives each key written after a posting to that posting,
 * whatever its indent (`posting_or_kv_list` in `grammar.y`, then
 * `transaction` in `grammar.py`), and skips an indented comment line there
 * (`INDENT eol`). rustledger 0.24.0 counts indents, a tab as one column: a
 * comment line no deeper than the posting above it, or a key's line less
 * deep, ends that posting's metadata, and each key from there up to the next
 * posting became the transaction's, overwriting its own. So `receipt: "r-1"`
 * written under `  ; receipt below` left `Expenses:Food` for the
 * transaction, as did a key indented two tabs under a posting indented four
 * spaces, and BQL's `meta('receipt')` on postings, the journal, an entry's
 * context, `link_documents` and `check_closing` read it on the wrong owner.
 * Before the first posting, both give a key to the transaction. (A tags line
 * after a posting ends its metadata in the engine at any indent; stock
 * refuses that line, and its error is reported, so it is left as written.)
 *
 * {@link withPostingCommentsIndented} writes each such comment one column
 * deeper than the posting above it, and each such key's line as deep as the
 * posting, which the engine reads as the posting's, as stock reads them. A
 * comment's `;` moves right over its own text, so the line keeps its length
 * unless it is too short to; a key's line grows by the spaces it gains, which
 * moves no other line. A parse, a query, `withLedger` and an entry's block
 * hand the engine that text, after each stray `\r` is read as stock reads it
 * (`stray-carriage-returns.ts`; a `\r` in the indent makes a column-0 comment
 * of the line). A column-0 line, a blank line or a whitespace-only one ends
 * the entry for both. A line inside a string is the string's text.
 *
 * `verify:rustledger` (`scripts/posting-comments.ts`) fails once the raw
 * engine keeps such a key on its posting, which is the cue to delete this
 * file.
 */
import type { FileMap } from "@rustledger/wasm";
import { endsInsideString } from "./source-slice";
import { withStrayQuotesMasked } from "./stray-quotes";

const SPACE = 0x20;
const TAB = 0x09;
const CARRIAGE_RETURN = 0x0d;
const SEMICOLON = 0x3b;
const LOWERCASE = /[a-z]/uy;
/** A key as stock's lexer reads one, where a line's indent ends. */
const KEY = /[a-z][A-Za-z0-9_-]*:/uy;
/** A tag or a link, where a line's indent ends: no posting's line. */
const TAG_OR_LINK = /[#^][A-Za-z0-9_/.-]/uy;

/** Whether `pattern` (sticky) matches `text` at `at`. */
function matchesAt(pattern: RegExp, text: string, at: number): boolean {
  pattern.lastIndex = at;
  return pattern.test(text);
}

/**
 * `source` with each comment line no deeper than the posting above it in its
 * entry written one column deeper, and each key's line shallower than that
 * posting written as deep (see the module comment). A source with none is
 * returned as it is.
 */
export function withPostingCommentsIndented(source: string): string {
  // Each stray quote masked, so the strings read are stock's (w31-routine/266).
  const read = withStrayQuotesMasked(source);
  let written = "";
  let last = 0;
  let changed = false;
  /** The indent of the last posting in the entry open here. */
  let posting: number | undefined;
  let inString = false;
  for (let start = 0; start <= read.length;) {
    const newline = read.indexOf("\n", start);
    const end = newline === -1 ? read.length : newline;
    if (!inString) {
      let first = start;
      while (
        first < end &&
        (read.charCodeAt(first) === SPACE || read.charCodeAt(first) === TAB)
      ) {
        first += 1;
      }
      const indent = first - start;
      const code = read.charCodeAt(first);
      if (
        indent === 0 ||
        first === end ||
        (code === CARRIAGE_RETURN && first + 1 === end)
      ) {
        // A column-0 line, a blank or a whitespace-only one ends the entry.
        posting = undefined;
      } else if (code === SEMICOLON) {
        if (posting !== undefined && indent <= posting) {
          // The `;` one column past the posting, over the comment's text.
          const text =
            read.charCodeAt(end - 1) === CARRIAGE_RETURN ? end - 1 : end;
          written += `${source.slice(last, start)}${" ".repeat(posting + 1)};`;
          last = Math.min(start + posting + 2, text);
          changed = true;
        }
        start = end + 1;
        continue;
      } else if (matchesAt(LOWERCASE, read, first)) {
        // A key's line, read as no posting's even where stock refuses it.
        if (
          posting !== undefined &&
          indent < posting &&
          matchesAt(KEY, read, first)
        ) {
          written += `${source.slice(last, start)}${" ".repeat(posting)}`;
          last = first;
          changed = true;
        }
      } else if (!matchesAt(TAG_OR_LINK, read, first)) {
        posting = indent;
      }
    }
    const quote = read.indexOf('"', start);
    if (inString || (quote !== -1 && quote < end)) {
      inString = endsInsideString(read.slice(start, end), inString);
    }
    start = end + 1;
  }
  return changed ? written + source.slice(last) : source;
}

/** Each file map's rewritten twin, which is its own: a parse reads one several times. */
const indentedFiles = new WeakMap<FileMap, FileMap>();

/**
 * `files` with each file's lines under a posting written as deep as the
 * engine keeps them with it ({@link withPostingCommentsIndented}); `files`
 * itself when no file holds one. The same map is returned for the same
 * `files`.
 */
export function filesWithPostingCommentsIndented(files: FileMap): FileMap {
  const known = indentedFiles.get(files);
  if (known !== undefined) return known;
  let indented: FileMap = files;
  for (const [path, text] of Object.entries(files)) {
    const read = withPostingCommentsIndented(text);
    if (read === text) continue;
    if (indented === files) {
      indented = Object.assign(Object.create(null), files) as FileMap;
    }
    indented[path] = read;
  }
  indentedFiles.set(files, indented);
  indentedFiles.set(indented, indented);
  return indented;
}
