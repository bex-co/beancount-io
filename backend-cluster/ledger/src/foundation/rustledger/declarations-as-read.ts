import {
  endsInsideString,
  probeBlocks,
  strayQuoteLineRanges,
} from "./source-slice";
import { SOURCE_DATE } from "./source-date";
import { withStockLines } from "./stock-lines";
import { declarationRead, stockRefusesStatement } from "./stock-statements";
import {
  columnZeroStop,
  indentedLineRecovery,
  isSkippedLine,
  mayHoldDeclaration,
  opensTransaction,
  STATEMENT_KEYWORD_RE,
  strayIndentStop,
  type TagLineStop,
} from "./tag-lines";

/**
 * What an append reads of a file, so a new entry lands outside every tag and
 * metadata scope the engine still holds open at its end, though the line that
 * opened it has a syntax error. Only the write path reads a file this way; the
 * engine is handed each file as it is written.
 */

const STATEMENT_KEYWORDS =
  "option|plugin|include|pushtag|poptag|pushmeta|popmeta";
const STOCK_DATE_START = String.raw`\d{4,}[-/]\d+[-/]\d`;
/** The cheap test before a file's lines are read: a line that may hold a declaration past an error. */
const MAY_RECOVER_RE = withStockLines(
  new RegExp(
    String.raw`^(?:(?!(?:${STATEMENT_KEYWORDS})(?:[ \t\r;]|$))[^\d \t\r\n;*:!&?%#\uFEFF]|#[A-Za-z0-9_/.-]|\d(?!${STOCK_DATE_START})|(?:${STATEMENT_KEYWORDS})[ \t][^\n;]*?(?:${STATEMENT_KEYWORDS}|${STOCK_DATE_START})|${STOCK_DATE_START}[^\n]*?(?:${STATEMENT_KEYWORDS}|${STOCK_DATE_START})|[ \t]+(?:[^ \t\r\n;][^\n]*?)?(?:${STATEMENT_KEYWORDS}|\d{4,}[-/]\d+[-/]\d+[ \t]*[*!&#?%A-Za-z]))`,
    "mu",
  ),
);
const TAG_LINE_START_RE = /^#[A-Za-z0-9_/.-]/u;
const DATED_LINE_RE = new RegExp(String.raw`^${SOURCE_DATE}\b`, "u");

/**
 * `source` with each declaration the parser reads past a syntax error written
 * from its line's start (`// pushtag #trip` pushes the tag), every line where
 * it was. The directive an indented declaration ends is blanked.
 */
function withDeclarationsRecovered(source: string): string {
  if (!MAY_RECOVER_RE.test(source)) return source;
  const lines = source.split("\n");
  let inString = false;
  let changed = false;
  /** The first line of the dated directive the line read goes on, or -1. */
  let dated = -1;
  /** Whether that directive is a transaction, whose lines may be postings or tags. */
  let transaction = false;
  lines.forEach((line, index) => {
    if (inString) {
      inString = endsInsideString(line, true);
      return;
    }
    const indented = line[0] === " " || line[0] === "\t";
    if (line.trim() === "") {
      dated = -1;
      return;
    }
    let stop: TagLineStop | undefined;
    if (indented) {
      // One no dated directive holds: stock reads the declaration it starts
      // with past its `unexpected INDENT`; since 0.25 the engine drops it
      // (w6/m14).
      stop =
        dated === -1
          ? strayIndentStop(line)
          : indentedLineRecovery(line, transaction)?.stop;
    } else {
      stop = columnZeroStop(line);
    }
    const read = declarationRead(line, stop);
    if (read === undefined) {
      if (!indented) {
        // A dated line whose declaration stock refuses in turn (`2026-08-30
        // * "a" include "x" junk`) still holds the lines indented under it.
        dated = DATED_LINE_RE.test(line) ? index : -1;
        transaction = dated !== -1 && opensTransaction(line);
      }
      if (stop !== undefined && TAG_LINE_START_RE.test(line)) {
        lines[index] = `;${line.slice(1)}`;
        changed = true;
      } else if (!isSkippedLine(line)) {
        inString = endsInsideString(line, false);
      }
      return;
    }
    // Stock's parser drops the directive a declaration is indented in. Its
    // lines are blanked with spaces, so every offset stays where it was.
    if (indented && dated !== -1) {
      for (let at = dated; at < index; at += 1) {
        lines[at] = " ".repeat(lines[at]!.length);
      }
    }
    changed = true;
    lines[index] = read.line;
    dated = read.dated ? index : -1;
    transaction = read.dated && opensTransaction(read.line);
    inString = endsInsideString(read.line, false);
  });
  return changed ? lines.join("\n") : source;
}

/** `source` with each directive that holds a stray quote blanked, every line where it was. */
function withoutStrayQuoteDirectives(source: string): string {
  const ranges = strayQuoteLineRanges(source);
  if (ranges.length === 0) return source;
  const lines = source.split("\n");
  for (const [start, end] of ranges) lines.fill("", start, end);
  return lines.join("\n");
}

/** A line that starts with a statement's keyword (at column 0, behind a BOM, or indented), as stock's lexer reads one. */
const STATEMENT_LINE_RE = withStockLines(
  new RegExp(
    String.raw`^\uFEFF?[ \t]*${STATEMENT_KEYWORD_RE.source.slice(1)}`,
    "mu",
  ),
);

/** `source` with each statement the parser refuses blanked: it pushes and pops nothing. */
function withoutRefusedStatements(source: string): string {
  if (!STATEMENT_LINE_RE.test(source)) return source;
  const bom = source.startsWith("\uFEFF") ? "\uFEFF" : "";
  const body = bom === "" ? source : source.slice(1);
  let lines: string[] | undefined;
  for (const block of probeBlocks(body)) {
    // A block with no date starts with a statement's keyword (column-0 or
    // standalone indented outside any dated directive, w31-routine/604).
    if (block.isDated) continue;
    if (!stockRefusesStatement(block.text.split("\n", 1)[0]!)) continue;
    lines ??= body.split("\n");
    // Its indented lines go with it: stock's parser, quiet after its error,
    // drops them unheard, where the engine refused each one left alone. Lines
    // a declaration may start on, which stock may read, are left as they are.
    // For a standalone indented block, `probeBlocks` already caps `endLine` at
    // `headerEndLine + 1`, so only the refused statement line(s) are blanked.
    const tail = lines.slice(block.headerEndLine + 1, block.endLine);
    lines.fill(
      "",
      block.startLine,
      tail.some(mayHoldDeclaration) ? block.headerEndLine + 1 : block.endLine,
    );
  }
  return lines === undefined ? source : bom + lines.join("\n");
}

/** `source` with the statements an append must step out of where they apply. */
export function withDeclarationsAsRead(source: string): string {
  return withoutRefusedStatements(
    withDeclarationsRecovered(withoutStrayQuoteDirectives(source)),
  );
}
