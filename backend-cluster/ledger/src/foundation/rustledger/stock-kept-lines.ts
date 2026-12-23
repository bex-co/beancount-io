import {
  POSTING_HEAD,
  withoutStockIgnoredPrice,
  withoutStockRepeatedCostParts,
} from "./posting-syntax-errors";
import { withStockLines } from "./stock-lines";
import { endsInsideString } from "./stray-quotes";
import { opensTransaction } from "./tag-lines";

/**
 * A transaction's lines stock reports and still books, written as it books
 * them (w31-routine/148, w6/m14).
 *
 * Stock's parser reports a total price on a posting with no units, a cost
 * and a price in two currencies, a tags or links line after the first
 * posting, a metadata key repeated on the transaction or a posting, and a
 * second amount, date or label in a cost, then books the transaction:
 * without the price, at the cost's weight, without the late tags, with the
 * first value of the key and the first component. rustledger 0.24 loaded
 * each clean; since 0.25 it refuses the line and drops the transaction, so it
 * left every balance where stock counts it. The engine is handed the price
 * and the repeated component blanked ({@link withoutStockIgnoredPrice},
 * {@link withoutStockRepeatedCostParts}), and the late tags line and the
 * repeated key's line as comments, their first character written `;`; the
 * scans read the text as written and report stock's errors. No line or
 * column moves. A line inside a multi-line string is the string's text,
 * read as nothing else; a repeated key whose value runs over several lines
 * has each of them made an indented comment, the one form the engine reads
 * inside a transaction.
 */
export function withStockKeptLines(source: string): string {
  if (!MAY_KEEP.test(source)) return source;
  const lines = source.split("\n");
  let changed = false;
  let transaction = false;
  let posted = false;
  let keys = new Set<string>();
  let inString = false;
  // Whether the open string is a commented key's value.
  let commenting = false;
  const comment = (at: number) => {
    lines[at] = asComment(lines[at]!);
    changed = true;
  };
  for (let at = 0; at < lines.length; at += 1) {
    const line = lines[at]!;
    const continued = inString;
    inString = endsInsideString(line, continued);
    if (continued) {
      if (commenting) comment(at);
      commenting &&= inString;
      continue;
    }
    if (!INDENTED.test(line)) {
      transaction = opensTransaction(line);
      posted = false;
      keys = new Set();
      continue;
    }
    if (!transaction) continue;
    const key = KEY_LINE.exec(line)?.[1];
    if (key !== undefined) {
      if (keys.has(key)) {
        comment(at);
        commenting = inString;
      } else keys.add(key);
    } else if (TAGS_LINKS_LINE.test(line)) {
      if (posted) comment(at);
    } else if (POSTING_HEAD.test(line)) {
      posted = true;
      keys = new Set();
      const kept = withoutStockRepeatedCostParts(
        withoutStockIgnoredPrice(line),
      );
      if (kept === line) continue;
      lines[at] = kept;
      changed = true;
    }
  }
  return changed ? lines.join("\n") : source;
}

/**
 * `line` as an indented comment of the same length or one longer: its first
 * character written `;`, or, at column 0 or blank, a space and `;` first.
 */
function asComment(line: string): string {
  if (INDENTED.test(line) && /[^ \t]/u.test(line)) {
    return line.replace(/[^ \t]/u, ";");
  }
  if (INDENTED.test(line)) return `${line};`;
  return ` ;${line.slice(2)}`;
}

/** What a line this rewrites holds: a price, a tag or link, a comma, a key. */
const MAY_KEEP = /[@#^,:]/u;
const INDENTED = /^[ \t]/u;
/** An indented line of tags and links only, and any comment after them. */
const TAGS_LINKS_LINE = withStockLines(
  /^[ \t]+(?:[#^][A-Za-z0-9_/.-]+[ \t]*)+(?:;.*)?\r?$/u,
);
/** An indented metadata line, its key captured, as stock's lexer reads one. */
const KEY_LINE = /^[ \t]+([a-z][a-zA-Z0-9_-]*):/u;
