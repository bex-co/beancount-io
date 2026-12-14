import { createHash } from "node:crypto";
import { isUnbookedDirective } from "./plugins/provenance";
import BigNumber from "bignumber.js";
import type { DirectiveJson, FileMap, PostingJson } from "@rustledger/wasm";
import {
  buildEntryIdMap,
  entryIdFor,
  hashEntry,
  parseEntryId,
} from "./entry-hash";
import {
  extractIncludeTargets,
  GlobWorkBudget,
  includeGlobMatches,
  isGlob,
  isUrlIncludeTarget,
  resolveIncludeTarget,
} from "./file-map-loader";
import { DATED_HEADER_TOKEN, SOURCE_DATE } from "./source-date";
import { decimalTextWithPythonContext } from "./decimal-context";
import { POSTING_HEAD, stockTokenAt } from "./posting-syntax-errors";
import { stockRefusesStatement } from "./stock-statements";
import {
  declarationOf,
  refusedLineStop,
  SKIPPED_LINE,
  STATEMENT_KEYWORD_RE,
} from "./tag-lines";
import {
  endsInsideString,
  strayQuoteTokens,
  withStrayQuotesMasked,
} from "./stray-quotes";
export { endsInsideString };
import { withStrayCarriageReturnsAsSpaces } from "./stray-carriage-returns";

/**
 * Fava-EXACT source-slice location + editing — a faithful port of
 * fava-slim's `fava.modules.source_slice.SourceSliceModule`
 * (`beancount-ledger/fava-slim/fava/modules/source_slice.py`) and the
 * ledger service's `getContext` / `deleteSourceSlice` / `updateSourceSlice`
 * endpoints (`beancount-ledger/server/app/api/source_slice.py`).
 *
 * ## The problem: rustledger has no filename/lineno
 *
 * Fava recovers an entry's exact source text via `get_position(entry)` →
 * `(filename, lineno)` from `entry.meta`, then reads that file and slices out
 * the entry's lines. rustledger's `DirectiveJson` deliberately carries no
 * `meta.filename` / `meta.lineno`, so the production path annotates every
 * source block with a temporary metadata marker and performs one correctly
 * booked full-ledger parse ({@link buildSourceDetailsProbe}). The resulting
 * entry-id → filename/line sidecar locates the raw block without trying to
 * reconstruct booking state from an isolated transaction.
 *
 * {@link findEntrySlice} remains as a compatibility fallback and for pure unit
 * tests. It recovers each entry's source span by **block-splitting** the raw file
 * text and matching on {@link hashEntry}:
 *
 *   - split every file into top-level *blocks* — a block starts at a column-0
 *     line that begins a directive (`YYYY-MM-DD` or a keyword like
 *     `option`/`plugin`/`include`/`pushtag`/…) and runs through its indented
 *     continuation lines, stopping at the first blank or non-indented line
 *     (exactly fava's `_find_entry_lines`, which does NOT consume trailing
 *     blanks);
 *   - parse each *date-started* block on its own with rustledger, hash the
 *     resulting directive with {@link hashEntry}, and compare to the target
 *     `entryHash`. Because a block is parsed in ISOLATION, file-level `pushtag`
 *     state is re-applied by hand ({@link hashWithActiveTags}) so a transaction
 *     tagged only via an enclosing `pushtag` hashes the same as the WASM's
 *     full-parse directive (else edit/delete would resolve to the wrong entry).
 *
 * The matching/marker-located block IS the source slice; its SHA-256 (of the
 * trailing-newline-stripped text) is the `sha256sum` fava validates
 * delete/update against.
 *
 * ## Hash identity
 *
 * The `entryHash` this module matches on is {@link hashEntry}'s value — the
 * `exclude_meta=True` variant of `beancount.core.compare.hash_entry`, the only
 * hash reproducible from a `DirectiveJson`. The whole rustledger port keys
 * source-slice deep links on that same hash, so this is internally consistent.
 * (Real fava keys on the meta-INCLUSIVE hash, which is unreproducible here — see
 * `entry-hash.ts`. The golden fixture for this module is captured with
 * `exclude_meta=True` to match the value the port actually uses.)
 */

/** Currencies fava's `Position.sortkey` orders first (`CURRENCY_ORDER`). */
const CURRENCY_ORDER: Record<string, number> = {
  USD: 0,
  EUR: 1,
  JPY: 2,
  CAD: 3,
  GBP: 4,
  AUD: 5,
  NZD: 6,
  CHF: 7,
};
const NCURRENCIES = 8;

const Amount = BigNumber.clone({
  DECIMAL_PLACES: 28,
  ROUNDING_MODE: BigNumber.ROUND_HALF_EVEN,
});

/**
 * A decimal that tracks its Python-`Decimal`-style scale (fractional digits),
 * so `to_string(pos)` reproduces beancount's `f"{number}"` — which preserves
 * trailing zeros. Python `Decimal` add takes `max` of operand scales; a plain
 * `bignumber.js` value strips trailing zeros on construction, so we track scale
 * explicitly (mirrors `journal-running-balance.ts`).
 */
interface ScaledDecimal {
  value: BigNumber;
  scale: number;
}

/** Number of fractional digits in a source string ("100.00" -> 2). */
function scaleOf(source: string): number {
  const dot = source.indexOf(".");
  if (dot === -1) return 0;
  const exp = source.search(/[eE]/);
  const end = exp === -1 ? source.length : exp;
  return end - dot - 1;
}

function scaledFromSource(source: string): ScaledDecimal {
  return { value: new Amount(source), scale: scaleOf(source) };
}

/** Python `Decimal.__add__`: value sum, scale = max(operand scales). */
function addScaled(a: ScaledDecimal, b: ScaledDecimal): ScaledDecimal {
  return { value: a.value.plus(b.value), scale: Math.max(a.scale, b.scale) };
}

/** Format like `str(Decimal)` — preserve scale as trailing zeros. */
function formatScaled(dec: ScaledDecimal): string {
  return dec.value.toFixed(dec.scale);
}

/**
 * A date anchored at the start of a line, in any spelling the lexer reads
 * (`2026-08-30`, `2026/08/30`, `2026-8-30`; w31-routine/106), including a
 * keyword or flag written against it (`2026-01-01*`, `2026-01-02balance`,
 * `2026-01-02txn`; w31-routine/564).
 */
const DATE_PREFIX = new RegExp(
  String.raw`^${SOURCE_DATE}(?:\b|(?=${DATED_HEADER_TOKEN}))`,
  "u",
);

/** The keywords of the `pushtag`/`poptag`/`pushmeta`/`popmeta` statements. */
const STACK_KEYWORDS: ReadonlySet<string> = new Set([
  "pushtag",
  "poptag",
  "pushmeta",
  "popmeta",
]);
/** The `#tag` a `pushtag`/`poptag` names, as stock's lexer reads one (`#trip;c` is `trip`). */
const STACK_TAG_RE = /^#([A-Za-z0-9_/.-]+)/;
/** The `key:` a `pushmeta`/`popmeta` names; the lexer's key has two characters at least (w23-routine/237). */
const STACK_KEY_RE = /^([a-z][A-Za-z0-9_-]+):/;

/**
 * `text` up to its comment or, outside a string, its first line ending.
 * Returns `undefined` if a quoted string is still unclosed at the end of `text`.
 */
function valueBeforeComment(text: string): string | undefined {
  let inside = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inside) {
      if (ch === "\\") i += 1;
      else if (ch === '"') inside = false;
    } else if (ch === '"') {
      inside = true;
    } else if (ch === ";" || ch === "\n") {
      return text.slice(0, i);
    }
  }
  return inside ? undefined : text;
}

/** The stacks open at one place in a file: tags in push order, each key's latest value. */
export interface PushScope {
  readonly tags: readonly string[];
  readonly meta: readonly (readonly [key: string, value: string])[];
}

/** One still-open `pushtag` or `pushmeta` statement: the line that closes it and the text that opens it again. */
export interface OpenPush {
  readonly pop: string;
  readonly push: string;
}

/**
 * Where to insert an appended block in a file so it lands outside any
 * unpopped `pushtag`/`pushmeta` scope open at EOF (w31-routine/493):
 * - `insertBeforeLine`: 0-based line index where the block goes (`lines.length`
 *   at EOF, or earlier when stepping above trailing open pushes with no
 *   content after them).
 * - `open`: the pushes still open at `insertBeforeLine`, in push order, to pop
 *   in reverse order before the block and re-push after it.
 */
export interface EndPushScopePlan {
  readonly insertBeforeLine: number;
  readonly open: readonly OpenPush[];
}

/**
 * A file's `pushtag` and `pushmeta` stacks, applied block by block in source
 * order. Beancount reads both by position and only within the file that holds
 * them: every file starts with empty stacks, so neither crosses an `include`.
 */
export class PushScopes {
  /** The pushed tags, in push order; `poptag` removes one occurrence (beancount's `list.remove`). */
  readonly tags: string[] = [];
  /** Each pushed key's values, latest last; `popmeta` pops the latest. */
  private readonly meta = new Map<string, string[]>();
  /** Every still-open push in push order (including repeated tags and stacked keys). */
  private readonly open: OpenPush[] = [];

  /**
   * Apply one block; false when it is not a stack statement. One stock
   * refuses (`pushmeta k: "a" "b"`, w31-routine/243; `pushmeta k: true`, w31-routine/248;
   * `pushmeta k: 2026-02-30`, w31-routine/259) pushes and pops nothing.
   */
  apply(blockText: string): boolean {
    const keyword = STATEMENT_KEYWORD_RE.exec(blockText)?.[1];
    if (keyword === undefined || !STACK_KEYWORDS.has(keyword)) return false;
    if (stockRefusesStatement(blockText.split("\n", 1)[0]!)) return true;
    // Stock's lexer reads a tag written against the keyword as its own
    // token (`pushtag#trip`, w31-routine/294).
    const body = blockText.slice(keyword.length).trimStart();
    if (keyword === "pushtag" || keyword === "poptag") {
      const tag = STACK_TAG_RE.exec(body)?.[1];
      if (tag === undefined) return true;
      const pop = `poptag #${tag}`;
      if (keyword === "pushtag") {
        this.tags.push(tag);
        this.open.push({ pop, push: `pushtag #${tag}` });
      } else {
        const index = this.tags.indexOf(tag);
        if (index !== -1) {
          this.tags.splice(index, 1);
          this.popOpen(pop);
        }
      }
      return true;
    }
    const key = STACK_KEY_RE.exec(body);
    if (!key) return true;
    const pop = `popmeta ${key[1]}:`;
    const values = this.meta.get(key[1]);
    if (keyword === "pushmeta") {
      const rawValue = valueBeforeComment(body.slice(key[0].length));
      if (rawValue === undefined) return true;
      const value = rawValue.trim();
      if (values) values.push(value);
      else this.meta.set(key[1], [value]);
      this.open.push({
        pop,
        push: `pushmeta ${key[1]}:${value === "" ? "" : ` ${value}`}`,
      });
    } else if (values) {
      values.pop();
      if (values.length === 0) this.meta.delete(key[1]);
      this.popOpen(pop);
    }
    return true;
  }

  private popOpen(pop: string): void {
    for (let i = this.open.length - 1; i >= 0; i -= 1) {
      if (this.open[i]!.pop === pop) {
        this.open.splice(i, 1);
        return;
      }
    }
  }

  /** What is open now, copied. */
  snapshot(): PushScope {
    return {
      tags: [...this.tags],
      meta: [...this.meta].map(([key, values]) => [key, values.at(-1) ?? ""]),
    };
  }

  /** Every still-open push statement in push order, copied. */
  openPushes(): OpenPush[] {
    return [...this.open];
  }
}

/**
 * Hash a directive as beancount would under the file-level `pushtag` set active
 * at its source location. beancount applies the tag stack to TRANSACTIONS (the
 * pushed tags are unioned into the transaction's own tags), so a transaction that
 * gets `#trip` only via an enclosing `pushtag #trip` hashes IDENTICALLY to one
 * that writes `#trip` explicitly — which is exactly how the WASM full-parse
 * numbers their entry IDs. Block-splitting parses each block in ISOLATION and so
 * loses that file-level state; re-applying the active tags here keeps the source
 * scan's hash in lockstep with the entry ID, so edit/delete/context resolve to
 * the correct entry instead of a same-content sibling.
 *
 * `pushmeta`/`popmeta` inject METADATA, which {@link hashEntry} excludes
 * (`exclude_meta=True`), so they never affect this hash.
 * Non-transaction directives are unaffected by `pushtag`.
 */
function hashWithActiveTags(
  directive: DirectiveJson,
  activeTags: readonly string[],
): string {
  // rustledger 0.21's full-ledger `getDirectives()` omits Document tags/links,
  // although its single-block `parse()` includes them. Source IDs are seeded
  // from the full-ledger stream, so normalize the block parse to that wire shape
  // before hashing; the public enriched directive retains a provenance pointer
  // to this source-backed ID.
  if (directive.type === "document") {
    const { tags: _tags, links: _links, ...wireDirective } = directive;
    return hashEntry(wireDirective as DirectiveJson);
  }
  if (directive.type !== "transaction" || activeTags.length === 0) {
    return hashEntry(directive);
  }
  // Union (beancount's `frozenset(self.tags) | entry_tags`); order is irrelevant
  // because hashEntry sorts the per-tag hashes.
  const tags = [...new Set([...directive.tags, ...activeTags])];
  return hashEntry({ ...directive, tags });
}

/** A source span located inside a specific file. */
export interface EntrySlice {
  file: string;
  slice: string;
  sha256: string;
  /** 0-based inclusive start line of the block. */
  startLine: number;
  /** 0-based exclusive end line of the block (first line NOT in the block). */
  endLine: number;
  /**
   * The occurrence index of this exact source slice (same SHA-256) WITHIN its
   * own `file` (0-based). Commit-time CAS re-location deliberately uses source
   * identity rather than re-booking the block: a lot-reducing posting such as
   * `-5 HOOL {}` needs inventory from the full ledger to reproduce its booked
   * cost date and cannot be identified from an isolated file/block hash.
   */
  localOccurrence: number;
}

/** Beancount's automatic source metadata for one parsed directive. */
export interface EntrySourceLocation {
  /** Repository-relative source filename. */
  filename: string;
  /** 1-based line number, matching `meta.lineno`. */
  lineno: number;
}

/** Source details recoverable from raw text but absent from DirectiveJson. */
export interface EntrySourceDetails extends EntrySourceLocation {
  /** Source lines in the order the engine booked the postings. */
  postingLines?: Array<number | null>;
  /** A Document's or Note's tags, inline and pushed, when it has any. */
  syntaxTags?: string[];
  /** A Document's or Note's inline links, when present in source. */
  syntaxLinks?: string[];
}

export interface EntrySourceDetailsOptions {
  /**
   * Keep only Document and Note blocks, for the syntax rustledger omits, and
   * the entries with a `document*` key, whose value the journal resolves from
   * the entry's file (w31-routine/389). Callers that need filename/line provenance
   * for arbitrary directives (for example `link_documents`) leave this
   * disabled.
   */
  syntaxOnly?: boolean;
}

/**
 * The tags and links a Document or Note carries once the parse has restored
 * them from source: rustledger's note has neither field, and its document
 * lacks pushed tags (w21/655).
 */
export type SourceSyntax = { tags?: string[]; links?: string[] };

/**
 * Tags or links carried by a directive (transactions, documents, restored
 * notes) — the one carrier rule behind the `#tag`, `^link`, `tag:`, and
 * `link:` filters and the ledger's tag and link vocabularies (w31-routine/144).
 */
export function directiveStringList(
  directive: DirectiveJson,
  field: "tags" | "links",
): string[] {
  if (directive.type === "transaction") return directive[field];
  if (directive.type === "document" || directive.type === "note") {
    return (directive as SourceSyntax)[field] ?? [];
  }
  return [];
}

/** Annotated parse input used to recover filename/line metadata in one parse. */
export interface SourceDetailsProbe {
  files: FileMap;
  markerKey: string;
  detailsByMarker: Map<string, EntrySourceDetails>;
  includePostingLines: boolean;
}

/** A candidate top-level block extracted from a file's text. */
export interface SourceBlock {
  /** 0-based inclusive start line. */
  startLine: number;
  /** 0-based exclusive end line. */
  endLine: number;
  /** The block's exact text (no trailing newline). */
  text: string;
  /** Whether the block starts with a date (a parseable directive). */
  isDated: boolean;
  /**
   * 0-based line on which the directive's header line logically ends — the
   * start line unless a quoted string in the header spans physical lines.
   */
  headerEndLine: number;
}

/**
 * Parse a single block's text into its directives. Injected so the pure
 * block-matching logic is testable with captured `DirectiveJson`s; the
 * orchestrator supplies a real rustledger-backed parser (see integration
 * notes). Returns the block's directives (typically one).
 */
export type BlockParser = (blockText: string) => DirectiveJson[];

/**
 * Whether `line` begins a top-level directive block: a date, or a statement's
 * keyword as stock's lexer reads one, whatever is written against it
 * (`pushtag1 #trip`, `pushtag#trip`, w31-routine/294; see `STATEMENT_KEYWORD_RE`).
 */
function isTopLevelStart(line: string): boolean {
  if (line.length === 0) return false;
  if (line[0] === " " || line[0] === "\t") return false;
  return DATE_PREFIX.test(line) || STATEMENT_KEYWORD_RE.test(line);
}

/** A column-0 line Beancount skips whole, whose quotes open no string. */
const SKIPPED_LINE_RE = new RegExp(`^${SKIPPED_LINE}`, "u");

/**
 * Whether `line`, a line no block above holds, starts a declaration stock's
 * parser reads, `true` for a dated directive and `false` for a statement, or
 * `undefined`: a top-level directive block's line ({@link isTopLevelStart}),
 * or a line whose first token, or indent, its parser refuses, with the
 * declaration it recovers to after that (`old 2026-08-30 * "Cafe" "Latte`,
 * `// include "x"`, `  2026-08-30 * "Cafe" "Latte`, w31-routine/285, w31-routine/295,
 * w31-routine/301). That declaration's strings, and a dated one's indented lines,
 * are its block, as a column-0 directive's are.
 */
function startsDeclaration(line: string): boolean | undefined {
  const start = line.replace(/^[ \t]+/u, "");
  if (isTopLevelStart(start)) return DATE_PREFIX.test(start);
  const stop = declarationOf(refusedLineStop(start));
  return stop === undefined ? undefined : stop.kind === "directive";
}

/** Whether `line` continues the block above it outside a string. */
function isContinuation(line: string): boolean {
  return line.trim().length > 0 && (line[0] === " " || line[0] === "\t");
}

/**
 * Split a file's text into top-level blocks, mirroring fava's
 * `_find_entry_lines`: a block is a column-0 directive line plus its
 * immediately-following indented continuation lines, stopping at the first
 * blank or non-indented line. Blank lines and non-directive column-0 lines
 * between blocks are NOT part of any block (they are the whitespace fava's
 * delete/update preserve).
 *
 * Lines inside a quoted string are content, not layout: a multiline Note
 * or narration keeps its unindented, blank and date-like lines in its block
 * (w4/m34). So does a string a line between blocks opens: one in a
 * declaration stock's parser reads past a refused word (`old 2026-08-30 *
 * "Cafe" "Latte`, see `tag-lines.ts`), or after the token another one's runs
 * into, so a date-like line it runs over starts no block (w31-routine/301). A string
 * that never closes falls back to the plain line rule, so one stray quote
 * cannot swallow the rest of an invalid file.
 */
export function splitIntoBlocks(fileText: string): SourceBlock[] {
  return blocksOf(fileText, (line) =>
    isTopLevelStart(line) ? DATE_PREFIX.test(line) : undefined,
  );
}

/**
 * {@link splitIntoBlocks}, with a block started at each line `startsBlock`
 * names: `true` for a dated directive's, `false` for a statement's.
 */
function blocksOf(
  fileText: string,
  startsBlock: (line: string) => boolean | undefined,
): SourceBlock[] {
  const lines = fileText.split("\n");
  // Read with each stray quote masked, so `Dell 27" Monitor"` opens no string
  // that runs on into the blocks below it (w31-routine/266), and each stray `\r` as
  // the space stock reads it as (w31-routine/347); the text is as written.
  const read = withStrayQuotesMasked(
    withStrayCarriageReturnsAsSpaces(fileText),
  );
  const readLines = read === fileText ? lines : read.split("\n");
  const blocks: SourceBlock[] = [];
  let index = 0;
  while (index < readLines.length) {
    const line = readLines[index];
    const isDated = startsBlock(line);
    if (isDated === undefined) {
      index =
        line.includes('"') &&
        !SKIPPED_LINE_RE.test(line) &&
        endsInsideString(line, false)
          ? (lineAfterString(readLines, index) ?? index + 1)
          : index + 1;
      continue;
    }
    const { end, headerEndLine } = blockExtent(readLines, index);
    blocks.push({
      startLine: index,
      endLine: end,
      text: lines.slice(index, end).join("\n"),
      isDated,
      headerEndLine,
    });
    index = end;
  }
  return blocks;
}

/**
 * The line after the one that the string open at the end of `lines[index]`
 * closes on, outside any string, or `undefined` where none closes.
 */
function lineAfterString(
  lines: readonly string[],
  index: number,
): number | undefined {
  for (let at = index + 1; at < lines.length; at += 1) {
    if (!endsInsideString(lines[at]!, true)) return at + 1;
  }
  return undefined;
}

/**
 * Where the block whose first line is `lines[index]` ends (exclusive), and
 * the line its header ends on: see {@link splitIntoBlocks}.
 */
function blockExtent(
  lines: readonly string[],
  index: number,
): { end: number; headerEndLine: number } {
  let end = index + 1;
  let headerEndLine = index;
  let inString = endsInsideString(lines[index], false);
  let headerOpen = inString;
  while (end < lines.length && (inString || isContinuation(lines[end]))) {
    inString = endsInsideString(lines[end], inString);
    if (headerOpen) {
      headerEndLine = end;
      headerOpen = inString;
    }
    end += 1;
  }
  if (inString) {
    end = index + 1;
    while (end < lines.length && isContinuation(lines[end])) end += 1;
    headerEndLine = index;
  }
  return { end, headerEndLine };
}

/**
 * The 0-based lines, as `[start, end)` ranges in order, that stock's parser
 * reads no entry from because a stray quote is on them (w31-routine/266, see
 * `stray-quotes.ts`): each block ({@link splitIntoBlocks}) that holds one, and
 * each other line that holds one, with the indented lines below it, which
 * stock's parser reads as part of the same failed entry. A declaration stock's
 * parser reads past a refused word or indent starts a block here too
 * (`old 2026-08-30 * "Cafe" "Latte`, w31-routine/301), so the stray quote a string in
 * it runs into drops it with that quote's entry, as a column-0 directive's
 * does; a statement holds only its own lines, not the indented ones below
 * them, which stock refuses on their own. A string stock's
 * parser drops that goes on past its line, which a tag line (w31-routine/269), a line
 * of text or an indented line no entry holds (w31-routine/299) opens, holds every line
 * from that line to the one its closing quote is on, with the indented lines
 * below that one: stock reads a string there, and the entry the quote opened
 * is dropped.
 */
export function strayQuoteLineRanges(
  fileText: string,
): Array<[start: number, end: number]> {
  const strays = strayQuoteTokens(fileText);
  if (strays.length === 0) return [];
  const lines = withStrayQuotesMasked(fileText).split("\n");
  const blocks = blocksOf(fileText, startsDeclaration);
  const ranges: Array<[number, number]> = [];
  let line = 0;
  let lineStart = 0;
  let block = 0;
  for (const { start, end, runaway } of strays) {
    for (
      let newline = fileText.indexOf("\n", lineStart);
      newline !== -1 && newline < start;
      newline = fileText.indexOf("\n", lineStart)
    ) {
      line += 1;
      lineStart = newline + 1;
    }
    const last = ranges.at(-1);
    if (runaway) {
      const closing = line + fileText.slice(start, end).split("\n").length - 1;
      const through = blockExtent(lines, closing).end;
      // A stray token before the quote on its line (`Returned Dell"s 27"
      // monitor`) opened a range there already.
      if (last !== undefined && line < last[1]) {
        last[1] = Math.max(last[1], through);
      } else {
        ranges.push([line, through]);
      }
      continue;
    }
    if (last !== undefined && line < last[1]) continue;
    while (block < blocks.length && blocks[block]!.endLine <= line) block += 1;
    const holder = blocks[block];
    // A statement's indented lines are no part of it: stock reads one with a
    // stray quote below its own lines, and refuses that line on its own
    // (`unexpected INDENT`).
    ranges.push(
      holder !== undefined &&
        holder.startLine <= line &&
        (holder.isDated || line <= holder.headerEndLine)
        ? [holder.startLine, holder.endLine]
        : [line, blockExtent(lines, line).end],
    );
  }
  return ranges;
}

/**
 * The blocks the source probe reads in `text`: {@link splitIntoBlocks}'s, and
 * one for each indented line outside a dated directive's body (after a blank
 * line, a statement, a comment or a line stock refuses) that starts with a
 * date or a statement's keyword, its text from there (w31-routine/295). Stock's
 * parser reads the declaration on such a line past `unexpected INDENT`, and
 * the engine past `top-level directive must start at column 0`, so a note
 * there is booked, and a `pushtag` there tags the entries below it. Any scan
 * that places the engine's directives back onto source lines must read these
 * too: an indented figure is still the day's figure.
 */
export function probeBlocks(text: string): SourceBlock[] {
  const blocks = splitIntoBlocks(text);
  const lines = text.split("\n");
  const read = withStrayQuotesMasked(text);
  const readLines = read === text ? lines : read.split("\n");
  const indented: SourceBlock[] = [];
  let holder = 0;
  for (let index = 0; index < readLines.length; index += 1) {
    while (holder < blocks.length && blocks[holder]!.endLine <= index) {
      holder += 1;
    }
    const block = blocks[holder];
    if (
      block !== undefined &&
      block.startLine <= index &&
      (block.isDated || index <= block.headerEndLine)
    ) {
      continue;
    }
    if (!isContinuation(readLines[index]!)) {
      const line = readLines[index]!;
      if (
        line.includes('"') &&
        !SKIPPED_LINE_RE.test(line) &&
        endsInsideString(line, false)
      ) {
        const after = lineAfterString(readLines, index);
        if (after !== undefined) index = after - 1;
      }
      continue;
    }
    const start = readLines[index]!.trimStart();
    const isDated = DATE_PREFIX.test(start);
    if (!isDated && !STATEMENT_KEYWORD_RE.test(start)) {
      const line = readLines[index]!;
      if (line.includes('"') && endsInsideString(line, false)) {
        const after = lineAfterString(readLines, index);
        if (after !== undefined) index = after - 1;
      }
      continue;
    }
    const { headerEndLine } = blockExtent(readLines, index);
    indented.push({
      startLine: index,
      endLine: headerEndLine + 1,
      text: [
        lines[index]!.trimStart(),
        ...lines.slice(index + 1, headerEndLine + 1),
      ].join("\n"),
      isDated,
      headerEndLine,
    });
    index = headerEndLine;
  }
  if (indented.length === 0) return blocks;
  return [...blocks, ...indented].sort((a, b) => a.startLine - b.startLine);
}

/**
 * A transaction's first line: a date, optional horizontal whitespace
 * (including stray `\r`, w31-routine/347), then `txn` or a flag (`*`, `!`,
 * `&`, `#`, `?`, `%`, or a single uppercase letter; w31-routine/574).
 */
const TRANSACTION = new RegExp(
  String.raw`^${SOURCE_DATE}[ \t\r]*(?:(?:txn|[*!&#?%])(?=[ \t\r\n"^;|]|#[A-Za-z0-9_/.-]|$)|[A-Z](?=[ \t\r\n]|$))`,
  "u",
);

export const isTransactionBlock = (block: SourceBlock): boolean =>
  TRANSACTION.test(block.text);

/** Annotate postings after their last physical line, including multiline costs. */
function markPostingLines(
  block: SourceBlock,
  markerKey: string,
  markers: Map<number, string>,
): void {
  let insideString = false;
  let posting: { line: number; indent: string } | undefined;
  block.text.split("\n").forEach((text, offset) => {
    const index = block.startLine + offset;
    if (index <= block.headerEndLine) return;
    if (!insideString && POSTING_HEAD.test(text)) {
      posting = { line: index + 1, indent: /^[ \t]*/u.exec(text)![0] };
    }
    insideString = endsInsideString(text, insideString);
    if (posting !== undefined && !insideString) {
      markers.set(index, `${posting.indent}  ${markerKey}: ${posting.line}`);
      posting = undefined;
    }
  });
}

/**
 * Add a unique metadata marker to every dated source block. Parsing this
 * annotated FileMap once lets the booked directives carry their source block
 * identity, avoiding one `Ledger.fromFiles()` call per directive.
 *
 * A marker's value is a bare number, which the engine reports as a string.
 * It holds no `"`: a quoted one closed the string of a quote no later one
 * closes (a half-typed `note Assets:Cash "called the bank`), so every dated
 * block below that quote parsed as the string's text and had no source, and
 * an entry the ledger reads there had no ID (w31-routine/282).
 *
 * `parseFiles` is the line-preserving, engine-sanitized input; `sourceFiles`
 * supplies the original text used for document syntax and line numbers.
 * Blocks and push scopes are read from each file as `asRead` lays it out, line
 * for line: the engine passes `withDeclarationsAsRead`, so a note or document
 * stock's parser reads indented or past an error on its line (`  2026-03-06
 * note Assets:Cash "x" #t1`, w31-routine/285, w31-routine/287, w31-routine/289) is a block with its
 * own tags, links and pushed tags, a directive it drops is none, and a
 * `pushtag` or `poptag` it reads so (`#TODO pushtag #trip`) is applied
 * (w31-routine/295). So is one indented where no dated directive holds it
 * ({@link probeBlocks}). Injected, as `parseable-files.ts` imports this
 * module.
 */
export function buildSourceDetailsProbe(
  parseFiles: FileMap,
  sourceFiles: FileMap = parseFiles,
  asRead: (source: string) => string = (source) => source,
  includePostingLines = false,
): SourceDetailsProbe {
  let markerKey = "bcio_source_probe";
  const sources = Object.values(parseFiles);
  while (
    sources.some((source) =>
      source
        .split(/\r?\n/u)
        .some((line) => line.trimStart().startsWith(`${markerKey}:`)),
    )
  ) {
    markerKey += "_x";
  }

  const detailsByMarker = new Map<string, EntrySourceDetails>();
  const annotated: FileMap = {};
  let nextMarker = 0;

  Object.entries(parseFiles).forEach(([file, source]) => {
    const sourceBlocks = new Map(
      probeBlocks(asRead(sourceFiles[file] ?? source)).map((block) => [
        block.startLine,
        block,
      ]),
    );
    // Keyed by the header's last physical line: the marker must follow the
    // whole header, never land inside a multiline string literal (w4/m34).
    // It goes into the file as written, where it follows the declaration's
    // line all the same once the engine's input reads it so.
    const markerByLine = new Map<number, string>();
    const scopes = new PushScopes();
    for (const block of probeBlocks(asRead(source))) {
      if (scopes.apply(block.text)) continue;
      if (!block.isDated) continue;
      const marker = String(nextMarker);
      nextMarker += 1;
      markerByLine.set(block.headerEndLine, `  ${markerKey}: ${marker}`);
      if (includePostingLines && isTransactionBlock(block)) {
        markPostingLines(block, markerKey, markerByLine);
      }
      const original = sourceBlocks.get(block.startLine) ?? block;
      detailsByMarker.set(marker, {
        filename: file,
        lineno: block.startLine + 1,
        ...sourceSyntaxDetails(original.text, scopes.tags),
      });
    }

    const lines = source.split("\n");
    const output: string[] = [];
    lines.forEach((line, index) => {
      output.push(line);
      const marker = markerByLine.get(index);
      if (marker !== undefined) {
        output.push(marker);
      }
    });
    annotated[file] = output.join("\n");
  });

  return { files: annotated, markerKey, detailsByMarker, includePostingLines };
}

/** Whether an entry or one of its postings has a `document*` metadata key. */
function hasDocumentKey(directive: DirectiveJson): boolean {
  const has = (meta: object | undefined) =>
    meta !== undefined &&
    Object.keys(meta).some((key) => key.startsWith("document"));
  return (
    has(directive.meta) ||
    (directive.type === "transaction" &&
      directive.postings.some((posting) => has(posting.meta)))
  );
}

/** Build occurrence-disambiguated source details from one annotated parse. */
export function sourceDetailsFromProbe(
  directives: DirectiveJson[],
  probe: SourceDetailsProbe,
  options: EntrySourceDetailsOptions = {},
): Map<string, EntrySourceDetails> {
  const entryIds = buildEntryIdMap(directives);
  const details = new Map<string, EntrySourceDetails>();
  for (const directive of directives) {
    if (
      options.syntaxOnly === true &&
      directive.type !== "document" &&
      directive.type !== "note" &&
      !hasDocumentKey(directive)
    ) {
      continue;
    }
    const marker = directive.meta?.[probe.markerKey];
    if (typeof marker !== "string") continue;
    const entryId = entryIds.get(directive);
    const detail = probe.detailsByMarker.get(marker);
    if (entryId !== undefined && detail !== undefined) {
      const postingLines =
        probe.includePostingLines && directive.type === "transaction"
          ? directive.postings.map((posting) => {
              const line = posting.meta?.[probe.markerKey];
              return typeof line === "string" ? Number(line) : null;
            })
          : undefined;
      details.set(
        entryId,
        postingLines === undefined ? detail : { ...detail, postingLines },
      );
    }
  }
  return details;
}

/**
 * SHA-256 hex digest of a source slice, matching fava's
 * `_sha256_str(entry_source)` where `entry_source` is the joined entry lines
 * with trailing newlines stripped (`"".join(entry_lines).rstrip("\n")`). The
 * slice passed here must already be that trailing-newline-stripped form.
 */
export function sliceSha256(slice: string): string {
  return createHash("sha256").update(slice, "utf8").digest("hex");
}

/** Build an {@link EntrySlice} for one already-identified dated source block. */
function entrySliceForBlock(
  file: string,
  fileText: string,
  block: SourceBlock,
): EntrySlice {
  const sha256 = sliceSha256(block.text);
  let localOccurrence = 0;
  for (const candidate of splitIntoBlocks(fileText)) {
    if (candidate.startLine >= block.startLine) break;
    if (candidate.isDated && sliceSha256(candidate.text) === sha256) {
      localOccurrence += 1;
    }
  }
  return {
    file,
    slice: block.text,
    sha256,
    startLine: block.startLine,
    endLine: block.endLine,
    localOccurrence,
  };
}

/**
 * One file's dated blocks as {@link EntrySlice}s, each hashed once: by start
 * line, and by source SHA in file order (so a slice's index there is its
 * `localOccurrence`). A batch that looked each entry up in turn split and
 * hashed the whole file once per entry, and a 1,000-entry delete overran the
 * write deadline (w1/237).
 */
export interface DatedBlockIndex {
  readonly byStartLine: ReadonlyMap<number, EntrySlice>;
  readonly bySha: ReadonlyMap<string, readonly EntrySlice[]>;
}

export function indexDatedBlocks(
  file: string,
  fileText: string,
): DatedBlockIndex {
  const byStartLine = new Map<number, EntrySlice>();
  const bySha = new Map<string, EntrySlice[]>();
  for (const block of splitIntoBlocks(fileText)) {
    if (!block.isDated) continue;
    const sha256 = sliceSha256(block.text);
    const same = bySha.get(sha256) ?? [];
    const slice: EntrySlice = {
      file,
      slice: block.text,
      sha256,
      startLine: block.startLine,
      endLine: block.endLine,
      localOccurrence: same.length,
    };
    same.push(slice);
    bySha.set(sha256, same);
    byStartLine.set(block.startLine, slice);
  }
  return { byStartLine, bySha };
}

/** Per-file {@link DatedBlockIndex}es for one FileMap, built on first use. */
export type DatedBlockIndexes = Map<string, DatedBlockIndex>;

function indexOf(
  files: FileMap,
  file: string,
  indexes: DatedBlockIndexes,
): DatedBlockIndex | undefined {
  const fileText = files[file];
  if (fileText === undefined) return undefined;
  let index = indexes.get(file);
  if (!index) {
    index = indexDatedBlocks(file, fileText);
    indexes.set(file, index);
  }
  return index;
}

/**
 * Resolve a marker-derived filename/line back to its exact raw source block.
 * Pass one `indexes` across a batch so each file is scanned once.
 */
export function entrySliceFromSourceLocation(
  files: FileMap,
  location: EntrySourceLocation,
  indexes: DatedBlockIndexes = new Map(),
): EntrySlice | null {
  const slice = indexOf(files, location.filename, indexes)?.byStartLine.get(
    location.lineno - 1,
  );
  return slice ? { ...slice } : null;
}

/**
 * Re-locate the Nth byte-identical source block in a fresh file revision.
 * This is inventory-independent and therefore safe for lot reductions whose
 * booked representation cannot be recreated from the target file alone.
 */
export function findEntrySliceBySourceSha(
  file: string,
  fileText: string,
  sha256: string,
  localOccurrence: number,
): EntrySlice | null {
  const slice = indexDatedBlocks(file, fileText).bySha.get(sha256)?.[
    localOccurrence
  ];
  return slice ? { ...slice } : null;
}

/**
 * The order beancount parses files: a DFS from the entry point following
 * `include` directives in DECLARATION order (a glob include expands to its
 * matches in sorted order, matching Python `glob.glob`). This is the SAME order
 * the WASM emits directives for same-date entries — so the source scan MUST use
 * it (NOT alphabetical / FileMap-key order) to number cross-file duplicate
 * occurrences consistently with the entry IDs. Otherwise, with
 * `include "z.bean"` then `include "a.bean"` holding identical entries, the
 * stream numbers z→0/a→1 while an alphabetical scan finds a→0/z→1, so an
 * edit/delete silently hits the WRONG file. Files unreachable via includes are
 * appended in sorted order (a deterministic fallback).
 */
export function includeTraversalOrder(
  files: FileMap,
  entryPoint: string,
): string[] {
  const order = loadedFiles(files, entryPoint);
  const visited = new Set(order);
  return [
    ...order,
    ...Object.keys(files)
      .filter((file) => !visited.has(file))
      .sort(),
  ];
}

/**
 * The files the entry point loads, in {@link includeTraversalOrder}'s order,
 * without the unreached ones it appends.
 */
export function loadedFiles(files: FileMap, entryPoint: string): string[] {
  const order: string[] = [];
  const visited = new Set<string>();
  const walk = new IncludeWalk();
  const visit = (file: string): void => {
    if (visited.has(file) || files[file] === undefined) return;
    visited.add(file);
    order.push(file);
    includedBy(file, files, walk).forEach(visit);
  };
  visit(entryPoint);
  return order;
}

/**
 * The files the entry point loads, in the order stock Beancount's loader
 * reads them: breadth first, each file's includes queued behind every file
 * already waiting (`beancount/loader.py`, `_load`). Stock aggregates the
 * operating currencies in this order (w31-routine/182).
 */
export function stockLoadOrder(files: FileMap, entryPoint: string): string[] {
  if (files[entryPoint] === undefined) return [];
  const order = [entryPoint];
  const seen = new Set(order);
  const walk = new IncludeWalk();
  for (let next = 0; next < order.length; next += 1) {
    for (const file of includedBy(order[next], files, walk)) {
      if (seen.has(file) || files[file] === undefined) continue;
      seen.add(file);
      order.push(file);
    }
  }
  return order;
}

/** One include walk's glob work budget, and the managed feeds it reached. */
class IncludeWalk {
  readonly globBudget = new GlobWorkBudget();
  readonly feeds = new Set<string>();
}

/**
 * The files one file includes, in declaration order, a glob's sorted. A URL
 * include names the key the managed-price overlay writes a validated feed
 * under, which the engine loads as a file, so its prices are as written as any
 * other (w5/1477); the walkers skip it when the map has no such key, and
 * `reportUrlIncludes` reports it. A feed holds prices only (the overlay
 * validates it), so its text is not read for includes.
 */
function includedBy(file: string, files: FileMap, walk: IncludeWalk): string[] {
  if (walk.feeds.has(file)) return [];
  const included: string[] = [];
  for (const target of extractIncludeTargets(files[file] ?? "")) {
    const resolved = resolveIncludeTarget(file, target);
    if (isUrlIncludeTarget(target)) {
      walk.feeds.add(resolved);
      included.push(resolved);
    } else if (isGlob(resolved)) {
      included.push(
        ...includeGlobMatches(resolved, Object.keys(files), walk.globBudget),
      );
    } else {
      included.push(resolved);
    }
  }
  return included;
}

/**
 * Locate the source span of the entry with id `entryHash` across every file in
 * `files`, by block-splitting each file and parsing+hashing its dated blocks
 * with `parseBlock`. Returns the matching file, slice text, sha256, and the
 * 0-based `[startLine, endLine)` block range, or `null` if no block matches.
 *
 * `entryHash` is an occurrence-disambiguated entry ID (`base` or `base:k`, see
 * {@link "./entry-hash".entryIdFor}). Byte-identical entries share a `base`
 * content hash, so we select the k-th block whose directive hashes to `base` —
 * NOT merely the first — otherwise editing/deleting the second of two identical
 * entries would hit the first.
 *
 * Files are scanned in {@link includeTraversalOrder} (the engine's parse order),
 * NOT alphabetically, so the occurrence index matches the entry-ID numbering.
 */
export function findEntrySlice(
  files: FileMap,
  entryPoint: string,
  entryHash: string,
  parseBlock: BlockParser,
): EntrySlice | null {
  const { base, occurrence } = parseEntryId(entryHash);
  const orderedFiles = includeTraversalOrder(files, entryPoint);

  let matchIndex = 0;
  for (const file of orderedFiles) {
    const fileText = files[file];
    if (fileText === undefined) continue;
    const blocks = splitIntoBlocks(fileText);
    // The file-level `pushtag` stack, reset per file (beancount parses each file
    // with fresh parser state, so pushed tags do NOT cross `include` boundaries).
    const scopes = new PushScopes();
    for (const block of blocks) {
      if (scopes.apply(block.text)) continue;
      if (!block.isDated) continue;
      const directives = parseBlock(block.text);
      const matched = directives.some(
        (directive) => hashWithActiveTags(directive, scopes.tags) === base,
      );
      if (!matched) continue;
      if (matchIndex === occurrence) {
        return entrySliceForBlock(file, fileText, block);
      }
      matchIndex += 1;
    }
  }
  return null;
}

/**
 * Build the automatic `filename`/`lineno` metadata that beancount attaches to
 * every source-backed directive, keyed by the same occurrence-disambiguated
 * entry IDs used by {@link buildEntryIdMap}.
 *
 * This is the bulk counterpart to {@link findEntrySlice}: it scans and parses
 * each source block once, so a journal page can restore source metadata without
 * performing an O(entries²) repeated lookup. Directives synthesized or rewritten
 * by a post-parse plugin have no matching transformed key; callers resolve their
 * provenance ID to the originating source-backed directive.
 */
export function buildEntrySourceLocationMap(
  files: FileMap,
  entryPoint: string,
  parseBlock: BlockParser,
): Map<string, EntrySourceLocation> {
  const details = buildEntrySourceDetailsMap(files, entryPoint, parseBlock);
  return new Map(
    [...details].map(([id, detail]) => [
      id,
      { filename: detail.filename, lineno: detail.lineno },
    ]),
  );
}

/**
 * Build source locations plus syntax that rustledger 0.21 does not currently
 * expose on its JSON directives. In particular, Document's optional `tags` and
 * `links` fields are absent from the WASM output even when they are present on
 * the source line; retaining them here keeps filters and document reports at
 * Fava parity until the upstream wire output is corrected.
 */
export function buildEntrySourceDetailsMap(
  files: FileMap,
  entryPoint: string,
  parseBlock: BlockParser,
  options: EntrySourceDetailsOptions = {},
): Map<string, EntrySourceDetails> {
  const details = new Map<string, EntrySourceDetails>();
  const occurrences = new Map<string, number>();

  for (const file of includeTraversalOrder(files, entryPoint)) {
    const fileText = files[file];
    if (fileText === undefined) continue;
    const scopes = new PushScopes();

    for (const block of splitIntoBlocks(fileText)) {
      if (scopes.apply(block.text)) continue;
      if (!block.isDated) continue;
      if (
        options.syntaxOnly === true &&
        declarationSyntax(block.text) === undefined
      ) {
        continue;
      }

      for (const directive of parseBlock(block.text)) {
        const base = hashWithActiveTags(directive, scopes.tags);
        const occurrence = occurrences.get(base) ?? 0;
        occurrences.set(base, occurrence + 1);
        details.set(entryIdFor(base, occurrence), {
          filename: file,
          lineno: block.startLine + 1,
          ...(directive.type === "document" || directive.type === "note"
            ? sourceSyntaxDetails(block.text, scopes.tags)
            : {}),
        });
      }
    }
  }

  return details;
}

/** What stock's lexer skips between two tokens on a line: a `\r` is one. */
const LEXER_SPACE = /[ \t\r]*/y;

/**
 * The tags and links written on a Document's or Note's header at `at` in
 * `text`, read with stock's lexer rules (w31-routine/296): a `\r` before the line
 * break is whitespace, any token may be written against the one before it
 * (`note Assets:Cash"Counted"#audit^n-1`), the string may span lines and
 * hold `\"`, and each tag or link after it counts, up to a `;` comment or
 * the line's end. Empty lists when the header's date and keyword read and
 * the rest does not; `undefined` when `text` holds no such header at `at`.
 */
export function declarationSyntax(
  text: string,
  at = 0,
): { tags: string[]; links: string[] } | undefined {
  let index = at;
  const next = () => {
    LEXER_SPACE.lastIndex = index;
    index += LEXER_SPACE.exec(text)![0].length;
    const token = stockTokenAt(text, index, false);
    if (token === undefined) return undefined;
    const start = index;
    index = token.end;
    return { name: token.name, value: text.slice(start + 1, token.end) };
  };
  if (next()?.name !== "DATE") return undefined;
  const keyword = next()?.name;
  if (keyword !== "NOTE" && keyword !== "DOCUMENT") return undefined;
  const tags: string[] = [];
  const links: string[] = [];
  if (next()?.name !== "ACCOUNT" || next()?.name !== "STRING") {
    return { tags, links };
  }
  for (let token = next(); token !== undefined; token = next()) {
    if (token.name !== "TAG" && token.name !== "LINK") break;
    const target = token.name === "TAG" ? tags : links;
    if (!target.includes(token.value)) target.push(token.value);
  }
  return { tags, links };
}

/**
 * A Document or Note block's tags and links: Beancount gives both directives
 * their inline ones plus the tags `pushtag` holds there (w21/655), the pushed
 * ones even where the block's own cannot be read (w31-routine/296).
 */
function sourceSyntaxDetails(
  blockText: string,
  activeTags: readonly string[],
): Pick<EntrySourceDetails, "syntaxTags" | "syntaxLinks"> {
  const syntax = declarationSyntax(blockText);
  if (syntax === undefined) return {};
  const { tags, links } = syntax;
  for (const tag of activeTags) if (!tags.includes(tag)) tags.push(tag);
  return {
    ...(tags.length > 0 ? { syntaxTags: tags } : {}),
    ...(links.length > 0 ? { syntaxLinks: links } : {}),
  };
}

/**
 * Produce the new file content with the block `[startLine, endLine)` removed,
 * plus the one blank separator the entry no longer needs. Fava's
 * `delete_source_slice` (`lines[:entry_start] + lines[entry_end:]`) kept the
 * blank lines on both sides, so a deleted entry left two adjacent blanks and
 * deleting what an append wrote did not restore the file (w23-routine/055).
 */
export function deleteSliceFromFile(
  fileText: string,
  startLine: number,
  endLine: number,
  onDelete?: (start: number, end: number) => void,
): string {
  const lines = splitKeepEnds(fileText);
  const blank = (line: string | undefined) =>
    line !== undefined && line.trim() === "";
  let start = startLine;
  let end = endLine;
  // Entries are written with one blank line around them; removing just the
  // block left both, so every add → delete grew the file (w23-routine/055). Between
  // two separators, one goes with the entry…
  if ((start === 0 || blank(lines[start - 1])) && blank(lines[end])) end += 1;
  // …and at the end of the file the one before it has nothing left to
  // separate.
  if (start > 0 && blank(lines[start - 1]) && lines.slice(end).every(blank)) {
    start -= 1;
  }
  onDelete?.(start, end);
  return [...lines.slice(0, start), ...lines.slice(end)].join("");
}

/**
 * The line ending the block `[startLine, endLine)` of kept-end `lines` uses:
 * CRLF when its first ended line ends that way, else LF. A CRLF file's lines
 * end `\r\n`, and the split on `\n` that serves a slice leaves the `\r` on
 * each line (w21/252). A block with no line ending of its own, a one-line
 * entry on the last line of a file that ends without one, takes the ending of
 * the line above it (w31-routine/346).
 */
function blockLineEnding(
  lines: readonly string[],
  startLine: number,
  endLine: number,
): "\r\n" | "\n" {
  const ended =
    lines.slice(startLine, endLine).find((line) => line.endsWith("\n")) ??
    lines[startLine - 1];
  return ended?.endsWith("\r\n") ? "\r\n" : "\n";
}

/**
 * A replacement entry as it is stored: blank and whitespace-only lines trimmed
 * from both ends (the entry gets exactly one line ending after it) and every
 * line ending the replaced block's own, so an edit in a CRLF file stays CRLF
 * and a trailing newline in the new text cannot leave a blank line (w21/252).
 * Return after the last posting leaves an indent-only line, which was stored
 * as a stray "  " line between entries (w21/813).
 *
 * A final `\r` is part of that line ending too. A read serves a CRLF entry
 * with its last line's `\r` ({@link servedSliceText}), and an edit that sent
 * that text back stored the line as `\r\r\n`: the entry's own text was not
 * a no-op, and the engine refused it as a parse error (w31-routine/346). A `\r`
 * inside a line or a string is the line's own and stays.
 */
export function normalizeSliceReplacement(
  newContent: string,
  eol: "\r\n" | "\n",
): string {
  return newContent
    .replace(/^(?:[ \t]*\r?\n)+/u, "")
    .replace(/(?:\r?\n[ \t]*)*\r?$/u, "")
    .replace(/\r?\n/gu, eol);
}

/**
 * The slice a fresh read serves for the entry a replacement stored at
 * `startLine` of `fileText`: the dated block among its `lineCount` lines. A
 * column-0 comment kept beside the entry, or a one-line entry in a CRLF file,
 * stored text the read does not serve, so the checksum returned for the next
 * edit matched no read and the entry looked removed (w21/813). Null when no
 * dated block starts there.
 */
export function servedReplacementSlice(
  fileText: string,
  startLine: number,
  lineCount: number,
): string | null {
  const block = splitIntoBlocks(fileText).find(
    (candidate) =>
      candidate.isDated &&
      candidate.startLine >= startLine &&
      candidate.startLine < startLine + lineCount,
  );
  return block?.text ?? null;
}

/**
 * The slice a fresh read serves for a block stored as `stored`: the split on
 * `\n` leaves the `\r` of a CRLF line on its last line. Its checksum is the
 * `sha256sum` the next edit of the entry must present.
 */
export function servedSliceText(stored: string): string {
  return stored.includes("\r\n") ? `${stored}\r` : stored;
}

/** Dated keywords; any other word after a date is a transaction's flag. */
const DATED_KEYWORDS = new Set([
  "open",
  "close",
  "commodity",
  "price",
  "balance",
  "pad",
  "note",
  "document",
  "event",
  "custom",
  "query",
]);
/** The directives besides transactions that Beancount gives pushed tags (`_finalize_tags_links`, w21/655). */
const STACK_TAGGED_KEYWORDS = new Set(["note", "document"]);
const DATED_HEADER_RE = new RegExp(
  String.raw`^${SOURCE_DATE}[ \t\r]*(${DATED_HEADER_TOKEN})`,
  "u",
);
const OWN_TAG_RE = /#([A-Za-z0-9\-_/.]+)/gu;
const OWN_KEY_RE = /^([a-z][A-Za-z0-9_-]*):/;
/**
 * A tags and links line, trimmed: a `#` or `^` with a tag character after it.
 * A lone `#` is the flag of a posting (w31-routine/302).
 */
const OWN_TAGS_LINE_RE = /^[#^][A-Za-z0-9\-_/.]/u;

/** `line` without its strings' contents and its comment. */
function codeOf(line: string, startsInside: boolean): string {
  let inside = startsInside;
  let code = "";
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inside) {
      if (ch === "\\") i += 1;
      else if (ch === '"') inside = false;
    } else if (ch === '"') {
      inside = true;
    } else if (ch === ";") {
      break;
    } else {
      code += ch;
    }
  }
  return code;
}

/** Where `line`'s last token ends, before any comment and trailing space. */
function codeEnd(line: string, startsInside: boolean): number {
  let inside = startsInside;
  let end = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inside) {
      if (ch === "\\") i += 1;
      else if (ch === '"') inside = false;
      end = i + 1;
    } else if (ch === '"') {
      inside = true;
      end = i + 1;
    } else if (ch === ";") {
      break;
    } else if (!/\s/u.test(ch)) {
      end = i + 1;
    }
  }
  return end;
}

/**
 * An entry's text with the `pushtag`/`pushmeta` scope open at its place written
 * onto it, so the entry means the same anywhere else (w31-routine/016). Beancount
 * applies both stacks by position and only within the file that holds them, so
 * text taken out of a scope as it stands loses the scope's tags and metadata.
 *
 * - Pushed tags go on the header, after its last token and before its comment,
 *   for a transaction, note or document (the directives Beancount tags from
 *   the stack), skipping any the entry already writes.
 * - Pushed metadata goes on indented lines right under the header, latest value
 *   per key, for a transaction (the one directive Beancount gives the stack's
 *   metadata, w31-routine/370), skipping a key the entry sets itself, since its own
 *   value wins.
 * - Anything else stays byte for byte, and an entry outside every scope is
 *   returned unchanged.
 */
function withPushScope(slice: string, scope: PushScope): string {
  const lines = slice.split("\n");
  const keyword = DATED_HEADER_RE.exec(lines[0])?.[1];
  if (keyword === undefined) return slice;
  if (scope.tags.length === 0 && scope.meta.length === 0) return slice;
  // The header ends where its strings do: a narration can span lines (w4/m34).
  let header = 0;
  let open = endsInsideString(lines[0], false);
  while (open && header + 1 < lines.length) {
    header += 1;
    open = endsInsideString(lines[header], true);
  }
  if (open) return slice;

  const ownTags = new Set<string>();
  const readTags = (code: string) => {
    for (const match of code.matchAll(OWN_TAG_RE)) ownTags.add(match[1]);
  };
  lines
    .slice(0, header + 1)
    .forEach((line, index) => readTags(codeOf(line, index > 0)));
  // The entry's own metadata and tag lines run until its first posting.
  const ownKeys = new Set<string>();
  let indent: string | undefined;
  let inside = false;
  for (const line of lines.slice(header + 1)) {
    const startsInside = inside;
    inside = endsInsideString(line, startsInside);
    if (startsInside) continue;
    if (indent === undefined) indent = /^[ \t]+/u.exec(line)?.[0];
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith(";")) continue;
    const key = OWN_KEY_RE.exec(trimmed)?.[1];
    if (key !== undefined) ownKeys.add(key);
    else if (OWN_TAGS_LINE_RE.test(trimmed)) readTags(codeOf(line, false));
    else break;
  }

  const transaction = !DATED_KEYWORDS.has(keyword);
  const tags =
    transaction || STACK_TAGGED_KEYWORDS.has(keyword)
      ? [...new Set(scope.tags)].filter((tag) => !ownTags.has(tag))
      : [];
  const meta = transaction
    ? scope.meta.filter(([key]) => !ownKeys.has(key))
    : [];
  if (tags.length === 0 && meta.length === 0) return slice;
  const last = lines[header];
  if (tags.length > 0) {
    const end = codeEnd(last, header > 0);
    const written = tags.map((tag) => `#${tag}`).join(" ");
    lines[header] = `${last.slice(0, end)} ${written}${last.slice(end)}`;
  }
  // In the entry's own line ending: a CRLF line keeps its `\r` after the split.
  const cr = last.endsWith("\r") ? "\r" : "";
  lines.splice(
    header + 1,
    0,
    ...meta.map(
      ([key, value]) =>
        `${indent ?? "  "}${key}:${value === "" ? "" : ` ${value}`}${cr}`,
    ),
  );
  return lines.join("\n");
}

/**
 * Each slice's text with its place's push scope written onto it
 * ({@link withPushScope}), in order, reading each file's stacks once.
 */
export function slicesWithPushScopes(
  files: FileMap,
  slices: readonly EntrySlice[],
): string[] {
  const startsByFile = new Map<string, number[]>();
  for (const { file, startLine } of slices) {
    const starts = startsByFile.get(file);
    if (starts) starts.push(startLine);
    else startsByFile.set(file, [startLine]);
  }
  const scopes = new Map<string, Map<number, PushScope>>();
  for (const [file, starts] of startsByFile) {
    const pending = [...new Set(starts)].sort((a, b) => a - b);
    const at = new Map<number, PushScope>();
    const stacks = new PushScopes();
    let next = 0;
    for (const block of splitIntoBlocks(files[file] ?? "")) {
      while (next < pending.length && pending[next] <= block.startLine) {
        at.set(pending[next], stacks.snapshot());
        next += 1;
      }
      if (next === pending.length) break;
      stacks.apply(block.text);
    }
    for (; next < pending.length; next += 1)
      at.set(pending[next], stacks.snapshot());
    scopes.set(file, at);
  }
  return slices.map((slice) => {
    const scope = scopes.get(slice.file)?.get(slice.startLine);
    return scope ? withPushScope(slice.slice, scope) : slice.slice;
  });
}

const UTF8_BOM = String.fromCharCode(0xfeff);

/**
 * Plan where to append a block to `fileText` so it lands outside any unpopped
 * `pushtag`/`pushmeta` scopes active at EOF (w31-routine/493).
 *
 * When the file ends with plain column-0 push statements (and only blank lines
 * after them), the insertion steps above those trailing pushes so a push-only
 * file or repeated moves into the same file share one gap instead of stacking
 * pop/push pairs. Any pushes still open there must be popped in reverse order
 * before the block and re-pushed in push order after it so both the moved
 * entries and `fileText`'s own scope state (including any pre-existing
 * unpopped-push errors) stay unchanged.
 */
export function endPushScopePlan(
  fileText: string,
  asRead: (source: string) => string = (source) => source,
): EndPushScopePlan {
  const text = fileText.startsWith(UTF8_BOM) ? fileText.slice(1) : fileText;
  const lines = text.split("\n");
  const scopes = new PushScopes();
  const entries: {
    block: SourceBlock;
    openBefore: OpenPush[];
    pushed: boolean;
  }[] = [];
  for (const block of probeBlocks(asRead(text))) {
    const openBefore = scopes.openPushes();
    const isStack = scopes.apply(block.text);
    const pushed = isStack && scopes.openPushes().length > openBefore.length;
    entries.push({ block, openBefore, pushed });
  }
  const openAtEnd = scopes.openPushes();
  if (openAtEnd.length === 0) {
    return { insertBeforeLine: lines.length, open: [] };
  }
  let cut = lines.length;
  let open = openAtEnd;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const { block, openBefore, pushed } = entries[i]!;
    if (block.endLine > cut) break;
    if (!pushed) break;
    if (block.endLine !== block.headerEndLine + 1) break;
    const firstLine = block.text.split("\n", 1)[0];
    if (lines[block.startLine] !== firstLine) break;
    if (lines.slice(block.endLine, cut).some((line) => line.trim() !== "")) {
      break;
    }
    cut = block.startLine;
    open = openBefore;
  }
  return { insertBeforeLine: cut, open };
}

/**
 * Produce the new file content with the block `[startLine, endLine)` replaced by
 * `newContent`, matching fava's `update_source_slice`:
 * `[*lines[:entry_start], new_content + "\n", *lines[entry_end:]]`, except that
 * the block's own line ending is kept (CRLF stays CRLF) and trailing newlines
 * in `newContent` are trimmed first, where fava appended one `"\n"` after
 * whatever it was given and left a CRLF entry mixed and a blank line behind.
 * The block's last line keeps its own end too: on the last line of a file that
 * ends without a newline, the entry's own text added one (w31-routine/346).
 */
export function replaceSliceInFile(
  fileText: string,
  startLine: number,
  endLine: number,
  newContent: string,
): string {
  const lines = splitKeepEnds(fileText);
  const eol = blockLineEnding(lines, startLine, endLine);
  const last = lines[endLine - 1] ?? "\n";
  const end = last.endsWith("\n") ? eol : last.endsWith("\r") ? "\r" : "";
  const kept = [
    ...lines.slice(0, startLine),
    `${normalizeSliceReplacement(newContent, eol)}${end}`,
    ...lines.slice(endLine),
  ];
  return kept.join("");
}

/** The line ending {@link replaceSliceInFile} gives a replacement at `startLine`. */
export function replacementLineEnding(
  fileText: string,
  startLine: number,
  endLine: number,
): "\r\n" | "\n" {
  return blockLineEnding(splitKeepEnds(fileText), startLine, endLine);
}

/**
 * Split `text` into lines that keep their trailing `"\n"`, matching Python's
 * `str.splitlines(keepends=True)` for the `"\n"`-only case rustledger emits.
 * A trailing newline does NOT produce a final empty element (unlike
 * `String.prototype.split`).
 */
function splitKeepEnds(text: string): string[] {
  const lines: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\n") {
      lines.push(text.slice(start, i + 1));
      start = i + 1;
    }
  }
  if (start < text.length) lines.push(text.slice(start));
  return lines;
}

/**
 * One position of a {@link VisualInventory}, printed with fava's
 * `to_string(pos)` (units-with-cost display, NOT at-cost valuation).
 */
interface Position {
  units: ScaledDecimal;
  unitsCurrency: string;
  costNumber: BigNumber | null;
  costNumberSource: string | null;
  costCurrency: string | null;
  costDate: string | null;
  costLabel: string | null;
}

/** The per-unit cost number of a posting, if rustledger has booked one. */
function costPerUnitSource(posting: PostingJson): string | null {
  const cost = posting.cost;
  if (!cost || !cost.number) return null;
  const number = cost.number;
  switch (number.kind) {
    case "per_unit":
    case "total":
      return number.value;
    case "per_unit_from_total":
      return number.per_unit;
    case "compound":
      return null;
    default:
      return null;
  }
}

/**
 * The per-unit cost as stock books it. The engine divides a total cost to 29
 * digits where stock's booking keeps 28, and a sale from that lot carries the
 * engine's figure too.
 */
function costPerUnitText(posting: PostingJson): string | null {
  const source = costPerUnitSource(posting);
  return source === null ? null : decimalTextWithPythonContext(source);
}

/**
 * Composite lot key: units currency + full cost spec (per beancount). Stock
 * compares the cost's number as a decimal, so `{10.00 USD}` and `{10 USD}` on
 * one date are one lot.
 */
function positionKey(posting: PostingJson): string {
  const unitsCurrency = posting.units?.currency ?? "";
  const cost = posting.cost;
  const costNumber = costPerUnitText(posting);
  return [
    unitsCurrency,
    cost?.currency ?? "",
    costNumber === null ? "" : new Amount(costNumber).toString(),
    cost?.date ?? "",
    cost?.label ?? "",
  ].join("\0");
}

/**
 * A `(currency, cost)`-keyed inventory that mirrors one of two Python ones.
 * `"stock"` is beancount's `Inventory`, which the pad-at-cost error prints
 * through `Inventory.to_string`: a merged lot takes the latest posting's
 * spelling of its cost, and the positions sort by `Position.sortkey`.
 * `"fava"` is Fava 1.31's `CounterInventory`, which `context()` lists for
 * Entry Context: a `dict` that keeps the key it first stored, so the first
 * spelling, and lists positions in the order the account took them. A
 * position netted to zero leaves the dict and goes to the end when it comes
 * back (w31-routine/275).
 */
export class VisualInventory {
  private readonly positions = new Map<string, Position>();

  constructor(private readonly mirrors: "stock" | "fava") {}

  /** Mirror `add_position(posting)`: net into the matching lot. */
  addPosting(posting: PostingJson): void {
    // A posting the engine could not fill has an empty number (w31-routine/491).
    if (!posting.units?.number) return;
    const key = positionKey(posting);
    const incoming = scaledFromSource(posting.units.number);
    const existing = this.positions.get(key);
    if (existing) {
      const sum = addScaled(existing.units, incoming);
      if (sum.value.isZero()) {
        this.positions.delete(key);
      } else {
        existing.units = sum;
        if (this.mirrors === "stock") {
          existing.costNumberSource = costPerUnitText(posting);
        }
      }
      return;
    }
    if (incoming.value.isZero()) return;
    const costText = costPerUnitText(posting);
    this.positions.set(key, {
      units: incoming,
      unitsCurrency: posting.units.currency,
      costNumber: costText === null ? null : new Amount(costText),
      costNumberSource: costText,
      costCurrency: posting.cost?.currency ?? null,
      costDate: posting.cost?.date ?? null,
      costLabel: posting.cost?.label ?? null,
    });
  }

  /**
   * Each position's `to_string`: sorted for stock's `Inventory.to_string`,
   * in the order taken for fava's `[… for pos in inv.positions()]`.
   */
  visualise(): string[] {
    const positions = [...this.positions.values()];
    if (this.mirrors === "stock") positions.sort(comparePositions);
    return positions.map(positionToString);
  }

  /** How many positions in `currency` are held at a cost. */
  lotsAtCost(currency: string): number {
    let lots = 0;
    for (const position of this.positions.values()) {
      if (
        position.unitsCurrency === currency &&
        position.costNumberSource !== null
      ) {
        lots += 1;
      }
    }
    return lots;
  }
}

/** `Position.sortkey`: `(currency_order, cost_number, cost_currency, units)`. */
function comparePositions(a: Position, b: Position): number {
  const orderA =
    CURRENCY_ORDER[a.unitsCurrency] ?? NCURRENCIES + a.unitsCurrency.length;
  const orderB =
    CURRENCY_ORDER[b.unitsCurrency] ?? NCURRENCIES + b.unitsCurrency.length;
  if (orderA !== orderB) return orderA - orderB;
  const costA = a.costNumber ?? new Amount(0);
  const costB = b.costNumber ?? new Amount(0);
  const costCmp = costA.comparedTo(costB) ?? 0;
  if (costCmp !== 0) return costCmp;
  const ccA = a.costCurrency ?? "";
  const ccB = b.costCurrency ?? "";
  if (ccA !== ccB) return ccA < ccB ? -1 : 1;
  return a.units.value.comparedTo(b.units.value) ?? 0;
}

/** fava's `to_string(Position)`: units, plus `{cost}` when the lot is at cost. */
function positionToString(position: Position): string {
  const unitsStr = `${formatScaled(position.units)} ${position.unitsCurrency}`;
  if (position.costNumberSource === null || position.costCurrency === null) {
    return unitsStr;
  }
  // `cost_to_string`: "{number} {currency}, {date}" plus optional , "{label}".
  let costStr = `${position.costNumberSource} ${position.costCurrency}`;
  if (position.costDate) costStr += `, ${position.costDate}`;
  if (position.costLabel) costStr += `, "${position.costLabel}"`;
  return `${unitsStr} {${costStr}}`;
}

/**
 * Accounts of an entry, ordered as fava's `get_entry_accounts`: for a
 * transaction the posting accounts in REVERSE order; for other account-bearing
 * directives their single account (pad returns `[account, source_account]`).
 */
function entryAccounts(directive: DirectiveJson): string[] {
  switch (directive.type) {
    case "transaction":
      return [
        ...directive.postings.map((posting) => posting.account),
      ].reverse();
    case "pad":
      return [directive.account, directive.source_account];
    case "open":
    case "close":
    case "balance":
    case "note":
    case "document":
      return [directive.account];
    default:
      return [];
  }
}

/** Balances-before/after of an entry, for the `context()` endpoint. */
export interface EntryBalances {
  before: Record<string, string[]>;
  after: Record<string, string[]> | null;
}

/**
 * Compute the `context()` balances-before/after for the entry with hash
 * `entryHash`, a faithful port of `SourceSliceModule.context`'s inventory walk.
 *
 * Seeds an inventory per affected account (fava's `get_entry_accounts`), then
 * folds every transaction posting from all PRIOR entries into those accounts
 * (`takewhile(lambda e: e is not entry, all_entries)`), yielding `before`. For a
 * Transaction it then folds the entry's own postings for `after`; for a Balance,
 * `after` is `null`. Returns `null` when the entry is neither a Transaction nor
 * a Balance, or is not found (matching the endpoint's `None, None` cases).
 *
 * `directives` MUST be the full, booked, date-sorted ledger (rustledger's
 * `getDirectives()` output) so cost lots visualise with their booked date.
 */
export function entryBalances(
  directives: DirectiveJson[],
  entryHash: string,
): EntryBalances | null {
  // Resolve the occurrence-disambiguated ID to the k-th directive with the base
  // content hash — so context for the second of two identical entries walks the
  // prior stream up to THAT entry, not the first duplicate.
  const { base, occurrence } = parseEntryId(entryHash);
  let seen = 0;
  let targetIndex = -1;
  for (let i = 0; i < directives.length; i += 1) {
    if (hashEntry(directives[i]) !== base) continue;
    if (seen === occurrence) {
      targetIndex = i;
      break;
    }
    seen += 1;
  }
  if (targetIndex === -1) return null;

  const target = directives[targetIndex];
  if (target.type !== "transaction" && target.type !== "balance") return null;

  const accounts = entryAccounts(target);
  const inventories = new Map<string, VisualInventory>();
  accounts.forEach((account) => {
    if (!inventories.has(account))
      inventories.set(account, new VisualInventory("fava"));
  });

  for (let i = 0; i < targetIndex; i += 1) {
    const prior = directives[i];
    if (prior.type !== "transaction") continue;
    // A transaction that failed booking is in no balance (w21/678).
    if (isUnbookedDirective(prior)) continue;
    prior.postings.forEach((posting) => {
      if (target.type === "balance") {
        // An assertion checks the account and every subaccount (w21/845).
        inventories.forEach((inv, account) => {
          if (
            posting.account === account ||
            posting.account.startsWith(`${account}:`)
          ) {
            inv.addPosting(posting);
          }
        });
        return;
      }
      const inv = inventories.get(posting.account);
      if (inv) inv.addPosting(posting);
    });
  }

  const snapshot = (): Record<string, string[]> => {
    const result: Record<string, string[]> = {};
    inventories.forEach((inv, account) => {
      result[account] = inv.visualise();
    });
    return result;
  };

  const before = snapshot();

  if (target.type === "balance") {
    return { before, after: null };
  }

  // Nor does it move the balances it is shown against.
  if (!isUnbookedDirective(target)) {
    target.postings.forEach((posting) => {
      const inv = inventories.get(posting.account);
      if (inv) inv.addPosting(posting);
    });
  }
  return { before, after: snapshot() };
}
