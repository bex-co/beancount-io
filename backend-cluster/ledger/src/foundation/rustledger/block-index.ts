import type { FileMap } from "@rustledger/wasm";
import { decodeStringLiteral } from "./plugins/collect-plugins";
import { SOURCE_DATE, sourceDateOf } from "./source-date";
import {
  endsInsideString,
  includeTraversalOrder,
  isTransactionBlock,
  splitIntoBlocks,
  type SourceBlock,
} from "./source-slice";

/**
 * Each file's top-level blocks, split on first use and kept for the pass. A
 * lookup per pad or per failing balance used to split the whole file again, so
 * 4000 unused pads took 36 s to load and 4000 failing balances 3.6 s
 * (w21/706).
 */
export function indexBlocks(
  files: FileMap,
  asRead: (source: string) => string = (source) => source,
) {
  const split = new Map<string, Map<number, SourceBlock>>();
  const byLine = (file: string): Map<number, SourceBlock> => {
    let blocks = split.get(file);
    if (blocks === undefined) {
      blocks = new Map();
      for (const block of splitIntoBlocks(asRead(files[file] ?? ""))) {
        blocks.set(block.startLine + 1, block);
      }
      split.set(file, blocks);
    }
    return blocks;
  };
  return {
    /** `file`'s blocks in order. */
    blocks: (file: string): Iterable<SourceBlock> => byLine(file).values(),
    /** The block that starts on 1-based `line` of `file`, if one does. */
    at: (file: string, line: number): SourceBlock | undefined =>
      byLine(file).get(line),
  };
}

export type BlockIndex = ReturnType<typeof indexBlocks>;

/**
 * A body line that is no posting: metadata, a comment, tags or links. A `#`
 * is a tag only with a tag character after it, as stock's lexer reads it;
 * alone it is the `#` flag, so `  # Assets:Cash  -10.00 USD` is a posting
 * (w31-routine/302).
 */
export const NOT_POSTING =
  /^\s*(?:;|[#^][A-Za-z0-9_/.-]|[a-z][A-Za-z0-9_-]*\s*:)/u;

/**
 * A transaction block's postings as `read` reads each line, with their 1-based
 * lines, or `null` when it is no transaction or a line that is no metadata,
 * comment or tags does not read as a posting.
 */
export function transactionPostings<T>(
  block: SourceBlock,
  read: (line: string) => T | undefined,
): Array<{ line: number; read: T }> | null {
  if (!isTransactionBlock(block)) return null;
  const found: Array<{ line: number; read: T }> = [];
  for (const { line, text } of bodyLines(block)) {
    if (text.trim() === "" || NOT_POSTING.test(text)) continue;
    const posting = read(text);
    if (posting === undefined) return null;
    found.push({ line, read: posting });
  }
  return found;
}

/**
 * Each line of `block` after its header, with its 1-based number; a line
 * inside a string is none.
 */
export function bodyLines(
  block: SourceBlock,
): Array<{ line: number; text: string }> {
  const found: Array<{ line: number; text: string }> = [];
  let inString = false;
  block.text.split("\n").forEach((text, at) => {
    const started = inString;
    inString = endsInsideString(text, inString);
    if (at > 0 && !started)
      found.push({ line: block.startLine + at + 1, text });
  });
  return found;
}

/** A string (single- or multi-line), its inside captured, or the `;` that starts a comment. */
const QUOTED_OR_COMMENT = /"((?:[^"\\]|\\[^\n])*)"|;/gu;

/**
 * The narration a transaction header ends its strings with (one-line or
 * multiline), decoded as Beancount's lexer reads string escapes, stopping at
 * any trailing `;` comment outside strings; `""` when the header writes no
 * strings, and `undefined` if a quoted string in the header is unclosed.
 */
export function headerNarration(block: SourceBlock): string | undefined {
  const headerLines = block.headerEndLine - block.startLine + 1;
  const lines = block.text.split("\n", headerLines);
  let inString = false;
  for (const line of lines) {
    inString = endsInsideString(line, inString);
  }
  if (inString) return undefined;
  const header = headerLines === 1 ? lines[0]! : lines.join("\n");
  let narration = "";
  for (const token of header.matchAll(QUOTED_OR_COMMENT)) {
    if (token[1] === undefined) break;
    narration = decodeStringLiteral(token[1]);
  }
  return narration;
}

// A written `2026/08/30 close` or `2026-08-30close` is no close_tree close (w31-routine/106, w31-routine/574).
const OPEN = new RegExp(
  String.raw`^${SOURCE_DATE}[ \t\r]*open[ \t\r]+([^\s;]+)`,
  "u",
);
const CLOSE = new RegExp(
  String.raw`^${SOURCE_DATE}[ \t\r]*close[ \t\r]+([^\s;]+)`,
  "u",
);

/** Where each account's first directive matching `pattern` is written, in include order. */
function accountLocations(
  files: FileMap,
  entryPoint: string,
  pattern: RegExp,
  index: BlockIndex,
): Map<string, { file: string; line: number }> {
  const found = new Map<string, { file: string; line: number }>();
  for (const file of includeTraversalOrder(files, entryPoint)) {
    for (const block of index.blocks(file)) {
      const account = pattern.exec(block.text)?.[1];
      if (account !== undefined && !found.has(account)) {
        found.set(account, { file, line: block.startLine + 1 });
      }
    }
  }
  return found;
}

/** Where each account's first `open` is written, in include order. */
export function openLocations(
  files: FileMap,
  entryPoint: string,
  index: BlockIndex = indexBlocks(files),
): Map<string, { file: string; line: number }> {
  return accountLocations(files, entryPoint, OPEN, index);
}

/**
 * Where each account's first `close` is written, in include order: a close
 * in the stream with none was made by a plugin (close_tree).
 */
export function closeLocations(
  files: FileMap,
  entryPoint: string,
  index: BlockIndex = indexBlocks(files),
): Map<string, { file: string; line: number }> {
  return accountLocations(files, entryPoint, CLOSE, index);
}

/** Where every `close` of each account is written, in include order. */
export function everyCloseLocation(
  files: FileMap,
  entryPoint: string,
  index: BlockIndex = indexBlocks(files),
): Map<string, Array<{ file: string; line: number }>> {
  return everyAccountLocation(files, entryPoint, CLOSE, index);
}

/**
 * Every dated `close` of each account, in the order Beancount's validation
 * reads them: by date, then line, then include order. It keeps the first and
 * reports each later one as a duplicate.
 */
export function datedCloseLocations(
  files: FileMap,
  entryPoint: string,
  index: BlockIndex = indexBlocks(files),
): Map<string, Array<{ file: string; line: number; date: string }>> {
  const dated = new Map<
    string,
    Array<{ file: string; line: number; date: string }>
  >();
  for (const [account, written] of everyCloseLocation(
    files,
    entryPoint,
    index,
  )) {
    dated.set(
      account,
      written
        .map((at) => ({
          ...at,
          date: sourceDateOf(index.at(at.file, at.line)?.text ?? ""),
        }))
        .filter(
          (at): at is { file: string; line: number; date: string } =>
            at.date !== undefined,
        )
        .sort((a, b) =>
          a.date === b.date ? a.line - b.line : a.date < b.date ? -1 : 1,
        ),
    );
  }
  return dated;
}

/** Where every `open` of each account is written, in include order. */
export function everyOpenLocation(
  files: FileMap,
  entryPoint: string,
  index: BlockIndex = indexBlocks(files),
): Map<string, Array<{ file: string; line: number }>> {
  return everyAccountLocation(files, entryPoint, OPEN, index);
}

/** Where every directive matching `pattern` is written, by account, in include order. */
function everyAccountLocation(
  files: FileMap,
  entryPoint: string,
  pattern: RegExp,
  index: BlockIndex,
): Map<string, Array<{ file: string; line: number }>> {
  const found = new Map<string, Array<{ file: string; line: number }>>();
  for (const file of includeTraversalOrder(files, entryPoint)) {
    for (const block of index.blocks(file)) {
      const account = pattern.exec(block.text)?.[1];
      if (account === undefined) continue;
      const at = { file, line: block.startLine + 1 };
      const written = found.get(account);
      if (written === undefined) found.set(account, [at]);
      else written.push(at);
    }
  }
  return found;
}

/**
 * Finds the entry a check flags, which the stream carries no location for:
 * the first dated block on `date`, in include order, with a line after its
 * first that `holds`. A block found is claimed, so like entries that day are
 * told apart by order, unless `claim` is false.
 */
export function entryLocator(
  files: FileMap,
  entryPoint: string,
  index: BlockIndex = indexBlocks(files),
) {
  const order = includeTraversalOrder(files, entryPoint);
  const claimed = new Set<string>();
  // Each day's dated blocks, in include order, read once: a ledger with many
  // entries to find scanned every block for each (w31-routine/200).
  let days:
    | Map<string, Array<{ file: string; startLine: number; text: string }>>
    | undefined;
  const day = (date: string) => {
    if (days === undefined) {
      days = new Map();
      for (const file of order) {
        for (const block of index.blocks(file)) {
          // The engine's `2026-08-30`, however the source spells it.
          const dated = sourceDateOf(block.text);
          if (dated === undefined) continue;
          const list = days.get(dated) ?? [];
          list.push({ file, startLine: block.startLine, text: block.text });
          days.set(dated, list);
        }
      }
    }
    return days.get(date) ?? [];
  };
  return (
    date: string,
    holds: (line: string) => boolean,
    claim = true,
  ): { file: string; line: number } | null => {
    for (const { file, startLine, text } of day(date)) {
      const key = `${file}\u0000${startLine}`;
      if (claimed.has(key)) continue;
      if (!text.split("\n").slice(1).some(holds)) continue;
      if (claim) claimed.add(key);
      return { file, line: startLine + 1 };
    }
    return null;
  };
}
