import type { FileMap } from "@rustledger/wasm";
import {
  headerType,
  unindentStandaloneDeclarations,
} from "./entry-sort-order";
import { withoutDirectivesAboveRefusedLines } from "./parse-refused-directives";
import { withDeclarationsAsRead } from "./parseable-files";
import { DATED_HEADER_TOKEN, SOURCE_DATE, sourceDateOf } from "./source-date";
import { loadedFiles } from "./source-slice";

const UTF8_BOM = "\uFEFF";

/**
 * `source` as the engine reads its declarations: any leading UTF-8 BOM
 * dropped, syntax-recovered declarations moved to column 0, directives straight
 * above refused column-0 lines blanked, and standalone indented declarations
 * unindented to column 0 while keeping every line number and continuation line
 * intact (w31-routine/564).
 */
export function readCrossFileSource(source: string): string {
  const body = source.startsWith(UTF8_BOM) ? source.slice(1) : source;
  const recovered = withoutDirectivesAboveRefusedLines(
    withDeclarationsAsRead(body),
    body,
  );
  return unindentStandaloneDeclarations(recovered);
}

/**
 * A dated line, read from its start: its date, its keyword or flag (with
 * optional horizontal whitespace between them, e.g. `2026-01-02*`,
 * `2026-01-02priceQAPX`; w31-routine/564), and the token after that.
 */
const DATED_LINE = new RegExp(
  String.raw`(${SOURCE_DATE})[ \t\r]*(${DATED_HEADER_TOKEN})(?:[ \t\r]*([^\s;]+))?`,
  "uy",
);

/** A date as the engine reports it, which most ledgers write. */
const ENGINE_DATE = /^\d{4}-\d{2}-\d{2}$/u;

/**
 * The kinds of entry whose order within a day BQL shows, in the tables of that
 * kind, `postings` and `JOURNAL`, the `balance` column, `first()`/`last()` and
 * a tie under `ORDER BY date`. A `price` counts per commodity: the engine lists
 * a day's prices by base currency, and only one commodity's quotes keep the
 * load order. An `open` or `close` is left out, since the engine lists
 * `#accounts` by name, and so are a `custom` and a `query`, which no table of
 * their own lists. A `pad` already sends the ledger to the materialized stream.
 */
const ORDERED_KINDS: ReadonlySet<string> = new Set([
  "transaction",
  "balance",
  "note",
  "event",
  "document",
  "commodity",
  "price",
]);

/** The first and last line of one day's entries of one kind in one file. */
type Span = [first: number, last: number];

/** One file's spans, keyed by day and kind (and a price's commodity). */
function daySpans(source: string): Map<string, Span> {
  const spans = new Map<string, Span>();
  const text = readCrossFileSource(source);
  let line = 0;
  // The last entry's date and kind as written, and its span: a day's entries
  // mostly follow one another.
  let previous: { date: string; kind: string; span: Span } | undefined;
  for (let start = 0; start < text.length;) {
    line += 1;
    const code = text.charCodeAt(start);
    // Only a line that starts with a digit can start with a date.
    if (code >= 0x30 && code <= 0x39) {
      DATED_LINE.lastIndex = start;
      const match = DATED_LINE.exec(text);
      const kind = match === null ? undefined : headerType(match[2]!);
      if (kind !== undefined && ORDERED_KINDS.has(kind)) {
        const date = match![1]!;
        const written = kind === "price" ? `${kind} ${match![3]}` : kind;
        if (previous?.date === date && previous.kind === written) {
          previous.span[1] = line;
        } else {
          const day = ENGINE_DATE.test(date) ? date : sourceDateOf(date)!;
          const key = `${day}|${written}`;
          const span = spans.get(key) ?? [line, line];
          span[1] = line;
          spans.set(key, span);
          previous = { date, kind: written, span };
        }
      }
    }
    const newline = text.indexOf("\n", start);
    if (newline === -1) break;
    start = newline + 1;
  }
  return spans;
}

/**
 * Whether the engine lists a day's entries of one kind from two files in
 * another order than stock (w31-routine/177, w31-routine/178, w31-routine/318).
 *
 * Stock sorts a day's entries by type and then by line number alone, with no
 * file name in the key (`entry_sortkey`). The engine lists them in load order:
 * the entry point's first, then each include's, depth first, each file's lines
 * ascending. So when a file loaded later has a same-day entry of the same kind
 * on a lower line than one loaded earlier, BQL's rows, its running `balance`,
 * `JOURNAL`, `first()`/`last()`, `getprice` and the booking of a day's lots
 * disagree with `bean-query`. Such a ledger is queried over the materialized
 * stream, which is in stock's order, as the journal is (w21/843). A ledger
 * whose files already load in stock's order, as every one-file ledger does, is
 * queried as written.
 *
 * Cheap and loose: one pass over each file's dated lines, and the include walk
 * only when two files share a day's kind. A dated line inside a string is a
 * false positive, which only costs the materialized stream. Two entries on the
 * same line of two files keep load order, as the journal does.
 */
export function sourceListsADayOutOfOrder(
  files: FileMap,
  entryPoint: string,
): boolean {
  const spansOf = new Map<string, Map<string, Span>>();
  const fileOf = new Map<string, string>();
  let shared = false;
  for (const [file, source] of Object.entries(files)) {
    const spans = daySpans(source);
    spansOf.set(file, spans);
    for (const key of spans.keys()) {
      const first = fileOf.get(key);
      if (first === undefined) fileOf.set(key, file);
      else if (first !== file) shared = true;
    }
  }
  if (!shared) return false;
  // Per day and kind, the highest line of the files loaded so far.
  const highest = new Map<string, number>();
  for (const file of loadedFiles(files, entryPoint)) {
    const spans = spansOf.get(file)!;
    for (const [key, [first]] of spans) {
      if ((highest.get(key) ?? 0) > first) return true;
    }
    for (const [key, [, last]] of spans) {
      if ((highest.get(key) ?? 0) < last) highest.set(key, last);
    }
  }
  return false;
}
