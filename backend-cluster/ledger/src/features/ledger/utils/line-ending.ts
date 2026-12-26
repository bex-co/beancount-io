import { withDeclarationsAsRead } from "@/foundation/rustledger/declarations-as-read";
import { endPushScopePlan } from "@/foundation/rustledger/source-slice";
import type { LineEdit } from "./new-ledger-errors";

const UTF8_BOM = String.fromCharCode(0xfeff);

/**
 * The line ending a file uses: CRLF when its first line ends that way, else LF
 * (as the edit path reads a block, w21/252).
 */
export function lineEndingOf(content: string): "\r\n" | "\n" {
  const first = content.indexOf("\n");
  return first > 0 && content[first - 1] === "\r" ? "\r\n" : "\n";
}

/** Text with every line ending `eol`. */
export function withLineEnding(text: string, eol: "\r\n" | "\n"): string {
  return text.replace(/\r?\n/gu, eol);
}

/**
 * `text` without its trailing line endings. Scans back from the end only: a
 * `/\n*$/` replace scans the whole file, ~45 ms on a 15 MB one (w1/m45).
 */
function withoutTrailingNewlines(text: string): string {
  let end = text.length;
  while (end > 0 && (text[end - 1] === "\n" || text[end - 1] === "\r")) end--;
  return text.slice(0, end);
}

/** Where a block {@link appendBlocks} wrote sits, in 0-based lines. */
interface AppendedBlock {
  startLine: number;
  lineCount: number;
}

/**
 * `current` with `blocks` appended as Fava's `insert_entry` appends an entry:
 * a blank line before each block, none at the start of an empty file, and a
 * single line ending after the last, all in the file's own line ending
 * (w21/673), isolated from any unpopped `pushtag`/`pushmeta` scope active at
 * EOF (w31-routine/493, w31-routine/570). A block arrives as `format_entries`
 * writes it, with a blank line after it, and blank lines already at the end of
 * `current` are not added to: each add left one there and the next stacked its
 * separator on it (w5/1260).
 *
 * - `from` is where the inserted text starts in `text` (after any BOM,
 *   preceding content, and blank separator), for unclosed-quote checks.
 * - `preview` is the inserted text itself (including any `pop`/`push` lines
 *   written around the blocks, with one trailing line ending), without any
 *   pre-existing trailing pushes that `blocks` stepped above.
 * - `blocks` gives each input block's 0-based `startLine` and `lineCount` in
 *   `text`, past any leading `pop` lines.
 * - `edits` records the line edits made to `current`, naming each added block
 *   by `adds[index]` when provided and mapping any trailing pushes below back
 *   to their lines in `current`.
 */
export function appendBlocks(
  current: string,
  blocks: readonly string[],
  adds?: readonly string[],
): {
  text: string;
  from: number;
  preview: string;
  blocks: AppendedBlock[];
  edits: LineEdit[];
} {
  if (blocks.length === 0) {
    return {
      text: current,
      from: current.length,
      preview: "",
      blocks: [],
      edits: [],
    };
  }
  const bom = current.startsWith(UTF8_BOM) ? UTF8_BOM : "";
  const raw = bom ? current.slice(1) : current;
  const eol = lineEndingOf(raw);
  const bodies = blocks.map((block) =>
    withLineEnding(withoutTrailingNewlines(block), eol),
  );
  const blockLineCounts = bodies.map((body) => body.split("\n").length);
  const entriesBody = bodies.join(`${eol}${eol}`);

  if (raw.trim() === "") {
    const preview = `${entriesBody}${eol}`;
    const text = `${bom}${preview}`;
    const currentLines = raw === "" ? 0 : raw.split("\n").length;
    const appended: AppendedBlock[] = [];
    const edits: LineEdit[] = [];
    let line = 0;
    blockLineCounts.forEach((lineCount, index) => {
      const startLine = index === 0 ? 0 : line + 1;
      const segStart = index === 0 ? 0 : line;
      appended.push({ startLine, lineCount });
      edits.push({
        start: segStart,
        end: index === 0 ? currentLines : segStart,
        lines: startLine + lineCount - segStart,
        ...(adds?.[index] !== undefined ? { adds: adds[index] } : {}),
      });
      line = startLine + lineCount;
    });
    return { text, from: bom.length, preview, blocks: appended, edits };
  }

  const kept = withoutTrailingNewlines(raw);
  const lines = kept.split("\n");
  const { insertBeforeLine, open } = endPushScopePlan(
    kept,
    withDeclarationsAsRead,
  );
  const pops = [...open].reverse().map(({ pop }) => pop);
  const pushes = open.map(({ push }) => withLineEnding(push, eol));
  const inserted = [...pops, entriesBody, ...pushes].join(eol);
  const preview = `${inserted}${eol}`;

  let beforeEnd = insertBeforeLine;
  while (beforeEnd > 0 && lines[beforeEnd - 1]!.trim() === "") beforeEnd -= 1;
  const before =
    beforeEnd === 0
      ? ""
      : withoutTrailingNewlines(lines.slice(0, beforeEnd).join("\n"));
  const tail =
    insertBeforeLine === lines.length
      ? ""
      : withoutTrailingNewlines(lines.slice(insertBeforeLine).join("\n"));
  const prefix = before === "" ? "" : `${before}${eol}${eol}`;
  const text =
    tail === ""
      ? `${bom}${prefix}${preview}`
      : `${bom}${prefix}${preview}${eol}${tail}${eol}`;

  const insertedStart = before === "" ? 0 : beforeEnd + 1;
  const appended: AppendedBlock[] = [];
  let line = insertedStart + pops.length;
  blockLineCounts.forEach((lineCount, index) => {
    const startLine = index === 0 ? line : line + 1;
    appended.push({ startLine, lineCount });
    line = startLine + lineCount;
  });
  const pushesLineCount =
    pushes.length === 0 ? 0 : pushes.join(eol).split("\n").length;
  const insertedEnd = line + pushesLineCount;
  const regionEnd = tail === "" ? insertedEnd : insertedEnd + 1;

  const edits: LineEdit[] = [];
  const replacedEnd = tail === "" ? raw.split("\n").length : insertBeforeLine;
  const pushSegment = (start: number, length: number, add?: string) => {
    if (length <= 0) return;
    edits.push({
      start,
      end: edits.length === 0 ? replacedEnd : start,
      lines: length,
      ...(add !== undefined ? { adds: add } : {}),
    });
  };
  pushSegment(beforeEnd, appended[0]!.startLine - beforeEnd);
  appended.forEach(({ startLine, lineCount }, index) => {
    const segStart = index === 0 ? startLine : startLine - 1;
    pushSegment(segStart, startLine + lineCount - segStart, adds?.[index]);
  });
  pushSegment(line, regionEnd - line);

  return {
    text,
    from: bom.length + prefix.length,
    preview,
    blocks: appended,
    edits,
  };
}
