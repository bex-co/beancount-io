import type { StateEffect } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

/** The part of `EditorView` this uses, so a test can run it without a page. */
type SizedView = Pick<
  EditorView,
  | "contentDOM"
  | "coordsAtPos"
  | "defaultLineHeight"
  | "documentPadding"
  | "posAtCoords"
  | "scrollDOM"
>;

/**
 * Keeps the reader's place when the text changes size (w23-routine/491): the
 * row at the top of the screen stays there, found again by its text.
 *
 * Smaller text makes the file shorter. The browser then pulls the scroll offset
 * back to the new end, and CodeMirror took the lost height off that offset once
 * more, so the reader landed up to thousands of lines above. Its
 * `scrollSnapshot()` is not enough here: it keeps the pixels scrolled into the
 * first line, which are several lines once that line no longer wraps.
 *
 * @param ratio - the new text size over the old one
 */
export function placeAtNewSize(
  view: SizedView,
  ratio: number,
): StateEffect<unknown> {
  const padding = view.documentPadding.top;
  const top = view.scrollDOM.getBoundingClientRect().top + padding;
  // The first row with at least half its height on screen. Asking for it also
  // finishes a scroll still under way, such as a jump to a line.
  const row = view.posAtCoords(
    {
      x: view.contentDOM.getBoundingClientRect().left,
      y: top + view.defaultLineHeight / 2,
    },
    false,
  );
  // How far that row is off the top grows and shrinks with the text; the
  // padding above the first line does not.
  const offset = (view.coordsAtPos(row)?.top ?? top) - top;
  return EditorView.scrollIntoView(row, {
    y: "start",
    yMargin: padding + offset * ratio,
  });
}
