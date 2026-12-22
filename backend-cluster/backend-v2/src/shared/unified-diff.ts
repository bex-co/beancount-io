/**
 * Minimal unified diffs for dry-run previews (w2/m26): no new dependency, no
 * binary, pure string math. Common prefix/suffix trim, then an LCS diff over
 * the middle (capped — oversized middles fall back to whole-middle -/+), then
 * standard `@@ -a,b +c,d @@` hunks with 3 lines of context.
 *
 * Past one linear pass to split and trim, every cost is bounded by the change,
 * not the file: only the changed region and its context are diffed or
 * rendered, so a one-line append to a 100,000-line ledger previews as one
 * small hunk (w31-routine/361).
 */

const CONTEXT_LINES = 3;
// LCS cells before falling back to whole-middle replace (keeps pathological
// inputs — e.g. two minified blobs — from stalling an approval round-trip).
const MAX_LCS_CELLS = 2_000_000;
// Past this many rendered diff lines — a whole-file rewrite, or the creation of
// a huge file — the preview is noise and says so instead.
export const MAX_PREVIEW_LINES = 10_000;

/**
 * One diff step. `aPos` and `bPos` are the line indexes on each side where it
 * happens: the line it shows (`a[aPos]` for equal and delete, `b[bPos]` for
 * insert), and on the other side how many lines come before it.
 */
type Op = { kind: "equal" | "delete" | "insert"; aPos: number; bPos: number };

/**
 * Lines with their terminators kept, so a trailing newline ends the last line
 * instead of starting an empty one (w23-routine/005), and a last line that gains or
 * loses its newline compares as changed.
 */
export function splitLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

const NO_NEWLINE_MARKER = "\\ No newline at end of file";

/** One rendered diff line, plus git's marker when it has no terminator. */
function renderLine(prefix: string, line: string | undefined): string {
  const text = line ?? "";
  return text.endsWith("\n")
    ? `${prefix}${text.slice(0, -1)}`
    : `${prefix}${text}\n${NO_NEWLINE_MARKER}`;
}

function commonPrefix(a: string[], b: string[]): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

function commonSuffix(a: string[], b: string[], start: number): number {
  let i = 0;
  while (
    i < a.length - start &&
    i < b.length - start &&
    a[a.length - 1 - i] === b[b.length - 1 - i]
  )
    i++;
  return i;
}

/** Whether the middle is too big (or too trivial) for the LCS table. */
function replacesWholeMiddle(aLength: number, bLength: number): boolean {
  return aLength === 0 || bLength === 0 || aLength * bLength > MAX_LCS_CELLS;
}

function diffMiddle(
  a: string[],
  b: string[],
  aOff: number,
  bOff: number,
): Op[] {
  if (replacesWholeMiddle(a.length, b.length)) {
    return [
      ...a.map((_, i) => ({
        kind: "delete" as const,
        aPos: aOff + i,
        bPos: bOff,
      })),
      ...b.map((_, j) => ({
        kind: "insert" as const,
        aPos: aOff + a.length,
        bPos: bOff + j,
      })),
    ];
  }
  // Classic DP LCS over the trimmed middle.
  const widths = new Array<number>(b.length + 1).fill(0);
  const table: number[][] = [widths.slice()];
  for (let i = 1; i <= a.length; i++) {
    const row = [0];
    for (let j = 1; j <= b.length; j++) {
      row.push(
        a[i - 1] === b[j - 1]
          ? (table[i - 1]?.[j - 1] ?? 0) + 1
          : Math.max(table[i - 1]?.[j] ?? 0, row[j - 1] ?? 0),
      );
    }
    table.push(row);
  }
  const ops: Op[] = [];
  let i = a.length;
  let j = b.length;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && a[i - 1] === b[j - 1]) {
      i--;
      j--;
      ops.push({ kind: "equal", aPos: aOff + i, bPos: bOff + j });
    } else if (
      j > 0 &&
      (i === 0 || (table[i]?.[j - 1] ?? 0) >= (table[i - 1]?.[j] ?? 0))
    ) {
      j--;
      ops.push({ kind: "insert", aPos: aOff + i, bPos: bOff + j });
    } else {
      i--;
      ops.push({ kind: "delete", aPos: aOff + i, bPos: bOff + j });
    }
  }
  return ops.reverse();
}

/**
 * Group ops into hunks: changes joined by at most 2×context equal lines, each
 * hunk opening and closing with at most `CONTEXT_LINES` of context, as
 * `git diff` does.
 */
function groupHunks(ops: Op[]): Op[][] {
  const hunks: Op[][] = [];
  let current: Op[] = [];
  let pendingEqual: Op[] = [];
  for (const op of ops) {
    if (op.kind === "equal") {
      pendingEqual.push(op);
      if (pendingEqual.length > CONTEXT_LINES * 2) {
        // Gap too wide for one hunk: close the open hunk with trailing
        // context, and keep only potential leading context for the next one.
        // Between hunks `current` is empty, so nothing flushes until the
        // next change — no context-only hunks.
        if (current.length > 0) {
          current.push(...pendingEqual.slice(0, CONTEXT_LINES));
          hunks.push(current);
          current = [];
        }
        pendingEqual = pendingEqual.slice(-CONTEXT_LINES);
      }
    } else {
      // Inside a hunk the whole gap stays; a new hunk takes only its leading
      // context, though up to 2×context equal lines may be pending.
      current.push(
        ...(current.length > 0
          ? pendingEqual
          : pendingEqual.slice(-CONTEXT_LINES)),
      );
      pendingEqual = [];
      current.push(op);
    }
  }
  if (current.length > 0) {
    current.push(...pendingEqual.slice(0, CONTEXT_LINES));
    hunks.push(current);
  }
  return hunks;
}

function renderHunk(hunk: Op[], a: string[], b: string[]): string {
  const first = hunk[0] ?? { aPos: 0, bPos: 0 };
  let aCount = 0;
  let bCount = 0;
  const lines = hunk.map((op) => {
    if (op.kind === "equal") {
      aCount++;
      bCount++;
      return renderLine(" ", a[op.aPos]);
    }
    if (op.kind === "delete") {
      aCount++;
      return renderLine("-", a[op.aPos]);
    }
    bCount++;
    return renderLine("+", b[op.bPos]);
  });
  const from = aCount === 0 ? first.aPos : first.aPos + 1;
  const to = bCount === 0 ? first.bPos : first.bPos + 1;
  return `@@ -${from},${aCount} +${to},${bCount} @@\n${lines.join("\n")}\n`;
}

/**
 * Render one file's unified diff. `before === null` is a creation,
 * `after === null` a deletion. A change that would render more than
 * `MAX_PREVIEW_LINES` lines comes back as a placeholder naming both files'
 * line counts.
 */
export function unifiedDiff(
  path: string,
  before: string | null,
  after: string | null,
): string {
  const a = before === null ? [] : splitLines(before);
  const b = after === null ? [] : splitLines(after);
  const header = `--- a/${path}\n+++ b/${path}\n`;
  const tooLarge =
    `${header}@@ too large to preview ` +
    `(${a.length} → ${b.length} lines) @@\n`;
  const start = commonPrefix(a, b);
  const tail = commonSuffix(a, b, start);
  const aEnd = a.length - tail;
  const bEnd = b.length - tail;
  const aMiddle = aEnd - start;
  const bMiddle = bEnd - start;
  if (aMiddle === 0 && bMiddle === 0) return "";
  // The fewest changed lines the hunks can hold: the LCS matches at most the
  // shorter side, and a whole-middle replace matches nothing. Past the budget,
  // skip the diff — no table, no ops.
  const changedAtLeast = replacesWholeMiddle(aMiddle, bMiddle)
    ? aMiddle + bMiddle
    : Math.abs(aMiddle - bMiddle);
  if (changedAtLeast > MAX_PREVIEW_LINES) return tooLarge;
  // Equal lines farther than `CONTEXT_LINES` from the change never reach a
  // hunk, so only that much of the shared prefix and suffix becomes ops.
  const leading: Op[] = [];
  for (let i = Math.max(0, start - CONTEXT_LINES); i < start; i++)
    leading.push({ kind: "equal", aPos: i, bPos: i });
  const trailing: Op[] = [];
  for (let i = 0; i < Math.min(tail, CONTEXT_LINES); i++)
    trailing.push({ kind: "equal", aPos: aEnd + i, bPos: bEnd + i });
  const middle = diffMiddle(
    a.slice(start, aEnd),
    b.slice(start, bEnd),
    start,
    start,
  );
  const hunks = groupHunks([...leading, ...middle, ...trailing]);
  const rendered = hunks.reduce((sum, hunk) => sum + hunk.length, 0);
  if (rendered > MAX_PREVIEW_LINES) return tooLarge;
  return header + hunks.map((hunk) => renderHunk(hunk, a, b)).join("");
}
