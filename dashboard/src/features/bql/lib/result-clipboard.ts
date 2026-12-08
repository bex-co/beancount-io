/**
 * Copying Query results. The result grid is `<div role="table">` (kept for
 * virtualization), which the clipboard does not read as a table: a browser
 * copy stacked every value in one column and dropped empty cells, so the
 * values after them moved left (w5/1444). A copy across cells is written
 * here instead, as a spreadsheet pastes it.
 */

function rangesOf(selection: Selection): Range[] {
  return Array.from({ length: selection.rangeCount }, (_, index) =>
    selection.getRangeAt(index),
  );
}

/** Whether the selection holds any of `node`'s text, not just its edge. */
function selectsTextIn(selection: Selection, node: Node): boolean {
  for (const range of rangesOf(selection)) {
    if (!range.intersectsNode(node)) continue;
    const part = document.createRange();
    part.selectNodeContents(node);
    if (range.compareBoundaryPoints(Range.START_TO_START, part) > 0) {
      part.setStart(range.startContainer, range.startOffset);
    }
    if (range.compareBoundaryPoints(Range.END_TO_END, part) < 0) {
      part.setEnd(range.endContainer, range.endOffset);
    }
    if (part.toString() !== "") return true;
  }
  return false;
}

/**
 * The rows of `table` (`role="row"` elements, header included) a copy covers:
 * every row from the first to the last whose text the selection holds, so an
 * empty row between them stays in place. `null` when the selection holds the
 * text of fewer than two cells: part of one value copies as the browser
 * copies it, and a selection outside the rows is not this table's.
 */
export function selectedResultRows(
  table: HTMLElement,
  selection: Selection | null,
): HTMLElement[] | null {
  if (!selection || selection.isCollapsed) return null;
  // Every mounted result table hears every copy; most are not in it.
  if (!rangesOf(selection).some((range) => range.intersectsNode(table)))
    return null;
  const rows = Array.from(table.querySelectorAll<HTMLElement>('[role="row"]'));
  const selectedCells = rows.map(
    (row) =>
      Array.from(row.children).filter((cell) => selectsTextIn(selection, cell))
        .length,
  );
  if (selectedCells.reduce((sum, count) => sum + count, 0) < 2) return null;
  const first = selectedCells.findIndex((count) => count > 0);
  let last = selectedCells.length - 1;
  while (selectedCells[last] === 0) last--;
  return rows.slice(first, last + 1);
}

/**
 * A tab-separated field. Spreadsheets read a field as quoted only when it
 * starts with a quote, so only a tab, a line break or a leading quote needs
 * quoting to stay in one cell.
 */
function tsvField(value: string): string {
  return /[\t\n\r]/.test(value) || value.startsWith('"')
    ? `"${value.replace(/"/g, '""')}"`
    : value;
}

function htmlText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\r?\n/g, "<br>");
}

/**
 * Result rows as the clipboard's two flavors: one tab-separated line per row
 * for `text/plain`, and a `<table>` for `text/html`, whose `header` row (when
 * copied) is header cells. Every cell keeps its column, empty ones included.
 */
export function resultRowsForClipboard(
  header: readonly string[] | null,
  body: ReadonlyArray<readonly string[]>,
): { text: string; html: string } {
  const lines = header ? [header, ...body] : body;
  const text = lines.map((cells) => cells.map(tsvField).join("\t")).join("\n");
  const htmlRow = (cells: readonly string[], tag: "th" | "td") =>
    `<tr>${cells.map((cell) => `<${tag}>${htmlText(cell)}</${tag}>`).join("")}</tr>`;
  const html = `<table>${header ? `<thead>${htmlRow(header, "th")}</thead>` : ""}<tbody>${body.map((cells) => htmlRow(cells, "td")).join("")}</tbody></table>`;
  return { text, html };
}
