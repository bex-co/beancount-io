import { history } from "@codemirror/commands";
import {
  Annotation,
  type ChangeSet,
  Compartment,
  EditorSelection,
  type EditorState,
  type Extension,
  type StateEffect,
  type Transaction,
  type TransactionSpec,
} from "@codemirror/state";

/**
 * Puts a newer text of the open file in the editor without losing the reader's
 * place (w23-routine/486). A new `EditorState` put the cursor at the top of the
 * file, where the next insert went, and kept the scroll offset in pixels, which
 * stood for other lines. Here the lines that changed are changed and the rest
 * stay, so the cursor and the screen stay with their text.
 */

type TextChange = { from: number; to: number; insert: string };

/** The part of `EditorView` this uses, so a test can run it without a page. */
type TextView = {
  readonly state: EditorState;
  dispatch: (spec: TransactionSpec) => void;
  scrollSnapshot: () => StateEffect<unknown>;
};

/** Lines found once in both ranges, in an order both texts share. */
function sharedLines(
  a: string[],
  [a0, a1]: [number, number],
  b: string[],
  [b0, b1]: [number, number],
): [number, number][] {
  const once = (lines: string[], from: number, to: number) => {
    const at = new Map<string, number | null>();
    for (let i = from; i < to; i++) {
      at.set(lines[i], at.has(lines[i]) ? null : i);
    }
    return at;
  };
  const inB = once(b, b0, b1);
  // The longest rising run of `b` indexes, by patience sorting: each pile keeps
  // the pair with the lowest index that ends a run of its length.
  type Pair = { i: number; j: number; before: Pair | undefined };
  const piles: Pair[] = [];
  for (const [line, i] of once(a, a0, a1)) {
    const j = inB.get(line);
    if (i === null || j === null || j === undefined) continue;
    let low = 0;
    let high = piles.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (piles[middle].j < j) low = middle + 1;
      else high = middle;
    }
    piles[low] = { i, j, before: piles[low - 1] };
  }
  const shared: [number, number][] = [];
  let pair: Pair | undefined = piles[piles.length - 1];
  for (; pair; pair = pair.before) shared.push([pair.i, pair.j]);
  return shared.reverse();
}

/** The part of `before` that differs, by character and never inside one. */
function changedPart(from: number, before: string, after: string): TextChange {
  const a = Array.from(before);
  const b = Array.from(after);
  let start = 0;
  let endA = a.length;
  let endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const at = from + a.slice(0, start).join("").length;
  return {
    from: at,
    to: at + a.slice(start, endA).join("").length,
    insert: b.slice(start, endB).join(""),
  };
}

/**
 * The changes that turn `before` into `after`, line by line. One change from
 * the first difference to the last would be shorter to find, but an agent that
 * adds a line above the reader and another below would then replace the line
 * the cursor is on.
 */
export function textChanges(before: string, after: string): TextChange[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const starts = [0];
  for (const line of a)
    starts.push(starts[starts.length - 1] + line.length + 1);
  const changes: TextChange[] = [];

  const replaceLines = (a0: number, a1: number, b0: number, b1: number) => {
    const inserted = b.slice(b0, b1);
    if (a0 < a1 && b0 < b1) {
      // As many lines as before: each is its own new version.
      if (a1 - a0 === b1 - b0) {
        inserted.forEach((line, k) => {
          if (line !== a[a0 + k]) {
            changes.push(changedPart(starts[a0 + k], a[a0 + k], line));
          }
        });
        return;
      }
      const removed = a.slice(a0, a1).join("\n");
      changes.push(changedPart(starts[a0], removed, inserted.join("\n")));
      return;
    }
    // Whole lines, with the break before or after them. Either way a cursor at
    // the end of the line above or the start of the line below keeps its line.
    // One on a removed line goes to the empty line above, if there is one, and
    // to the line below otherwise, not to the end of another entry's amount.
    const added = b0 < b1;
    const breakBefore =
      a0 > 0 && (added || a1 === a.length || a[a0 - 1] === "");
    changes.push({
      from: breakBefore ? starts[a0] - 1 : starts[a0],
      to: breakBefore ? starts[a1] - 1 : starts[a1],
      insert: inserted
        .map((line) => (breakBefore ? `\n${line}` : `${line}\n`))
        .join(""),
    });
  };

  const compare = (a0: number, a1: number, b0: number, b1: number) => {
    while (a0 < a1 && b0 < b1 && a[a0] === b[b0]) {
      a0++;
      b0++;
    }
    while (a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]) {
      a1--;
      b1--;
    }
    if (a0 === a1 && b0 === b1) return;
    const shared = sharedLines(a, [a0, a1], b, [b0, b1]);
    if (shared.length === 0) {
      replaceLines(a0, a1, b0, b1);
      return;
    }
    for (const [i, j] of shared) {
      compare(a0, i, b0, j);
      a0 = i + 1;
      b0 = j + 1;
    }
    compare(a0, a1, b0, b1);
  };
  compare(0, a.length, 0, b.length);
  return changes;
}

/**
 * The cursor or selection, with its text. A selection whose text changed is
 * let go, leaving the cursor: the next key would replace text the reader has
 * not seen.
 */
function selectionAfter({ doc, selection }: EditorState, changes: ChangeSet) {
  const { main } = selection;
  // Text put before the first line pushes a cursor there down with its line.
  const side = main.head === 0 ? 1 : -1;
  const range = main.map(changes, side);
  return main.empty ||
    changes.apply(doc).sliceString(range.from, range.to) ===
      doc.sliceString(main.from, main.to)
    ? range
    : EditorSelection.cursor(changes.mapPos(main.head, side));
}

const historyCompartment = new Compartment();
const textReplaced = Annotation.define<boolean>();

/** Undo history that `replaceText` can start afresh. */
export const editorHistory: Extension = historyCompartment.of(history());

/** Whether this is `replaceText`'s own transaction, not an edit. */
export function isTextReplaced(transaction: Transaction): boolean {
  return transaction.annotation(textReplaced) === true;
}

export function replaceText(view: TextView, text: string): void {
  const { state } = view;
  const changes = state.changes(textChanges(state.doc.toString(), text));
  // The first line on screen, also for a reader at the end of the file, where
  // CodeMirror alone would follow the lines added there.
  const place = view.scrollSnapshot().map(changes);
  // Undo starts afresh, as with a new state: undoing an old edit in the new
  // text could put back a line that is there already.
  view.dispatch({
    changes,
    selection: selectionAfter(state, changes),
    effects: [historyCompartment.reconfigure([]), ...(place ? [place] : [])],
    annotations: textReplaced.of(true),
  });
  view.dispatch({ effects: historyCompartment.reconfigure(history()) });
}
