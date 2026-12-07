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
export function withoutTrailingNewlines(text: string): string {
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
 * (w21/673). A block arrives as `format_entries` writes it, with a blank line
 * after it, and blank lines already at the end of `current` are not added to:
 * each add left one there and the next stacked its separator on it (w5/1260).
 * `from` is where the first block starts.
 */
export function appendBlocks(
  current: string,
  blocks: readonly string[],
): { text: string; from: number; blocks: AppendedBlock[] } {
  const eol = lineEndingOf(current);
  const kept = withoutTrailingNewlines(current);
  let text = kept === "" ? "" : `${kept}${eol}${eol}`;
  let line = kept === "" ? 0 : kept.split("\n").length + 1;
  const from = text.length;
  const appended = blocks.map((block, index) => {
    if (index > 0) {
      text += eol;
      line += 1;
    }
    const body = withLineEnding(withoutTrailingNewlines(block), eol);
    const lineCount = body.split("\n").length;
    text += `${body}${eol}`;
    line += lineCount;
    return { startLine: line - lineCount, lineCount };
  });
  return { text, from, blocks: appended };
}
