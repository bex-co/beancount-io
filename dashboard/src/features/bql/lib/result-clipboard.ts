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
 * empty row between them stays in place. Also count the cells whose text is
 * selected so the document handler can leave a single value to the browser.
 */
function selectedResultRows(table: HTMLElement, selection: Selection) {
  if (!rangesOf(selection).some((range) => range.intersectsNode(table)))
    return null;
  const rows = Array.from(table.querySelectorAll<HTMLElement>('[role="row"]'));
  const selectedCells = rows.map(
    (row) =>
      Array.from(row.children).filter((cell) => selectsTextIn(selection, cell))
        .length,
  );
  const cellCount = selectedCells.reduce((sum, count) => sum + count, 0);
  if (cellCount === 0) return null;
  const first = selectedCells.findIndex((count) => count > 0);
  let last = selectedCells.length - 1;
  while (selectedCells[last] === 0) last--;
  return { rows: rows.slice(first, last + 1), cellCount };
}

type SerializeRows = (
  rows: HTMLElement[],
) => ReturnType<typeof resultRowsForClipboard>;

const resultTables = new Map<HTMLElement, SerializeRows>();

function copyResultTables(event: ClipboardEvent) {
  if (!event.clipboardData || event.defaultPrevented) return;
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed) return;

  let cellCount = 0;
  const selected = [];
  for (const [table, serialize] of resultTables) {
    if (table.closest("details:not([open])")) continue;
    const result = selectedResultRows(table, selection);
    if (!result) continue;
    cellCount += result.cellCount;
    selected.push({ table, serialize, rows: result.rows });
  }
  if (cellCount < 2) return;

  // Re-running a query can move a card above one that mounted before it.
  selected.sort((first, second) =>
    first.table.compareDocumentPosition(second.table) &
    Node.DOCUMENT_POSITION_FOLLOWING
      ? -1
      : 1,
  );
  const tables = selected.map(({ serialize, rows }) => serialize(rows));
  event.preventDefault();
  event.clipboardData.setData(
    "text/plain",
    tables.map(({ text }) => text).join("\n\n"),
  );
  event.clipboardData.setData(
    "text/html",
    tables.map(({ html }) => html).join(""),
  );
}

/** One document listener covers selections that start above or between grids. */
export function registerResultClipboard(
  table: HTMLElement,
  serialize: SerializeRows,
) {
  if (resultTables.size === 0)
    document.addEventListener("copy", copyResultTables);
  resultTables.set(table, serialize);
  return () => {
    resultTables.delete(table);
    if (resultTables.size === 0)
      document.removeEventListener("copy", copyResultTables);
  };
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
