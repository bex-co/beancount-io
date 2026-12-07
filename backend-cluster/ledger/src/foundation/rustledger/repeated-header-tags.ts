/**
 * A tag or a link a transaction's header writes twice (w31-routine/417).
 *
 * Beancount 3.2.3 holds a directive's tags and links as frozensets, so
 * `2026-09-05 * "Cafe" #trip #trip ^inv-1 ^inv-1` is one tag and one link to
 * its loader, to `bean-query` 0.2.0 (`length(tags)` is 1) and to Fava 1.31.
 * rustledger 0.24.0 keeps a transaction header's tags and links as written,
 * repeats included; it merges a tags line under the header and the tags a
 * `pushtag` gives as a set, and a note's or a document's are restored as one
 * (`mergeSourceSyntax`). So the journal, an entry's context and BQL's `tags`
 * and `links` listed the repeat, `length(tags)` counted it, `SELECT DISTINCT
 * tags` split one set into two rows, and the entry hashed apart from its
 * `#trip` twin.
 *
 * {@link withRepeatedHeaderTagsBlank} writes each repeat of a tag or a link on
 * a transaction's header as blanks, one character for one, so no line or
 * column moves and the engine reads the set stock reads. It is the last
 * rewrite of the text `parseableFiles` hands the engine, so a declaration
 * stock's parser reads past an error (`#TODO 2026-09-05 * "Cafe" #trip
 * #trip`), written there from its line's start, is read so too; an entry's
 * block is handed over so as well (`booked-block-parser.ts`), and hashes as
 * the full parse does. The text served and written is the file's own. A
 * header's strings may span lines, and its tags and links then follow the
 * last one where it closes. A line inside a string is the string's text.
 *
 * `verify:rustledger` (`scripts/repeated-header-tags.ts`) fails once the raw
 * engine reads a header's repeat once, which is the cue to delete this file.
 */
import { endsInsideString } from "./source-slice";
import { stockTokens } from "./stock-token-walk";
import { withStrayQuotesMasked } from "./stray-quotes";
import { opensTransaction } from "./tag-lines";

/** A tag or a link as stock's lexer reads one. */
const TAG_OR_LINK = /[#^][A-Za-z0-9_/.-]+/gu;

/** Where the line that holds `at` in `text` ends, its `\n` excluded. */
function lineEnd(text: string, at: number): number {
  const newline = text.indexOf("\n", at);
  return newline === -1 ? text.length : newline;
}

/**
 * Whether some line of `source` writes one tag or link twice, anywhere on it:
 * the cheap test before its headers are read. A header's tags and links are
 * all on one line, the one its last string closes on.
 */
function repeatsATagOnALine(source: string): boolean {
  const seen = new Set<string>();
  let lineEndsAt = -1;
  for (const { 0: token, index } of source.matchAll(TAG_OR_LINK)) {
    if (index > lineEndsAt) {
      seen.clear();
      lineEndsAt = lineEnd(source, index);
    }
    if (seen.has(token)) return true;
    seen.add(token);
  }
  return false;
}

/** Whether `text` holds a digit at `at`: a dated line's first character. */
const isDigitAt = (text: string, at: number) => {
  const code = text.charCodeAt(at);
  return code >= 0x30 && code <= 0x39;
};

/** The tokens a transaction's header holds before its tags and links: its strings, and a `|` between them. */
const HEADER_STRINGS: ReadonlySet<string> = new Set(["STRING", "PIPE"]);
const TAGS_AND_LINKS: ReadonlySet<string> = new Set(["TAG", "LINK"]);

/**
 * Where each repeat of a tag or a link stands on `header`, a transaction's
 * header from its date to the end of the line its last string closes on: the
 * tokens after its date, its flag and its strings, each one a token before it
 * on the header already is.
 */
function headerRepeats(header: string): Array<{ start: number; end: number }> {
  const { tokens } = stockTokens(header, false);
  let at = 2;
  while (tokens[at] !== undefined && HEADER_STRINGS.has(tokens[at]!.name)) {
    at += 1;
  }
  const seen = new Set<string>();
  const repeats: Array<{ start: number; end: number }> = [];
  for (
    let token = tokens[at];
    token !== undefined && TAGS_AND_LINKS.has(token.name);
    token = tokens[(at += 1)]
  ) {
    const text = header.slice(token.start, token.end);
    if (seen.has(text)) repeats.push(token);
    seen.add(text);
  }
  return repeats;
}

/**
 * `source` with each repeat of a tag or a link on a transaction's header
 * written as blanks (see the module comment); `source` itself when no header
 * repeats one.
 */
export function withRepeatedHeaderTagsBlank(source: string): string {
  if (!repeatsATagOnALine(source)) return source;
  // Each stray quote masked, so the strings read are stock's (w31-routine/266).
  const read = withStrayQuotesMasked(source);
  let written = "";
  let last = 0;
  let inString = false;
  for (let start = 0; start <= read.length;) {
    let end = lineEnd(read, start);
    if (inString || !isDigitAt(read, start)) {
      const quote = read.indexOf('"', start);
      if (inString || (quote !== -1 && quote < end)) {
        inString = endsInsideString(read.slice(start, end), inString);
      }
      start = end + 1;
      continue;
    }
    // A dated line, with the lines its strings run on to: where a
    // transaction's header writes its tags and links.
    inString = endsInsideString(read.slice(start, end), false);
    while (inString && end < read.length) {
      const next = lineEnd(read, end + 1);
      inString = endsInsideString(read.slice(end + 1, next), true);
      end = next;
    }
    const header = read.slice(start, end);
    if (repeatsATagOnALine(header) && opensTransaction(header)) {
      for (const repeat of headerRepeats(header)) {
        written += `${source.slice(last, start + repeat.start)}${" ".repeat(
          repeat.end - repeat.start,
        )}`;
        last = start + repeat.end;
      }
    }
    start = end + 1;
  }
  return last === 0 ? source : written + source.slice(last);
}
