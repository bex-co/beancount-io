import {
  EditorSelection,
  EditorState,
  type Extension,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { rtlSourceParts } from "../../common/bidi";

/**
 * Where the cursor is drawn beside a right-to-left name (w23-routine/577).
 *
 * The place after `חיסכון` in `Assets:חיסכון  -15.00` is drawn in two: at the
 * name's left end, where its next letter goes, and at its right, before the
 * spaces. The place before its first letter is too. CodeMirror takes the side
 * of the text that follows, or for a tap the one its height speaks for, and the
 * cursor stood a whole name away from the finger or from the letter just typed.
 */

/** A tap moves the cursor well within this time of the finger's last touch. */
const FINGER_MS = 1000;

type Side = -1 | 1;
type Point = { x: number; y: number };

const cursorAt = (head: number, side: Side) =>
  EditorSelection.create([EditorSelection.cursor(head, side)]);

/**
 * The side of `head` whose text is under the finger, or null when the place is
 * drawn once. Two sides on different rows CodeMirror tells apart itself.
 */
export function sideUnderFinger(
  view: Pick<EditorView, "coordsAtPos" | "posAtCoords">,
  head: number,
  finger: Point,
): Side | null {
  const before = view.coordsAtPos(head, -1);
  const after = view.coordsAtPos(head, 1);
  if (!before || !after) return null;
  // Less than a pixel is the browser's rounding.
  if (Math.abs(before.left - after.left) < 1) return null;
  if (before.top >= after.bottom || after.top >= before.bottom) return null;
  const touched = view.posAtCoords(finger, false);
  if (touched !== head) return touched < head ? -1 : 1;
  const isNearer =
    Math.abs(before.left - finger.x) < Math.abs(after.left - finger.x);
  return isNearer ? -1 : 1;
}

const besideInput = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !tr.isUserEvent("input")) return tr;
  const { main, ranges } = tr.newSelection;
  if (ranges.length > 1 || !main.empty || main.assoc !== 0) return tr;
  const line = tr.newDoc.lineAt(main.head);
  if (main.head === line.from || rtlSourceParts(line.text).length === 0) {
    return tr;
  }
  return [tr, { selection: cursorAt(main.head, -1), sequential: true }];
});

function besideFinger(): Extension {
  let finger = { x: 0, y: 0, time: -Infinity };
  const follow = ({ changedTouches: [touch] }: TouchEvent) => {
    if (touch) {
      finger = { x: touch.clientX, y: touch.clientY, time: Date.now() };
    }
  };
  return [
    EditorView.domEventObservers({
      touchstart: follow,
      touchmove: follow,
      touchend: follow,
    }),
    EditorView.updateListener.of(({ selectionSet, docChanged, view }) => {
      if (!selectionSet || docChanged) return;
      if (Date.now() - finger.time > FINGER_MS) return;
      const { main } = view.state.selection;
      const side = main.empty && sideUnderFinger(view, main.head, finger);
      if (side && side !== main.assoc) {
        view.dispatch({ selection: cursorAt(main.head, side) });
      }
    }),
  ];
}

export const cursorSide: Extension = [besideInput, besideFinger()];
