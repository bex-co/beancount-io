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
