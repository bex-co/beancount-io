import {
  type EditorView,
  type PluginValue,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import { withoutComposingGaps } from "../../common/clean-free-text";

/**
 * The word an iOS keyboard is still composing: `ka fei`, on the way to 咖啡.
 *
 * Until it ends, the page holds the keyboard's own layout, a thin space between
 * the syllables, and Save sent that to the ledger (w23-routine/509). Ending it
 * goes wrong in three ways, and all are put right here, in the word alone: a
 * thin space anywhere else in the file is the user's.
 *
 * - CodeMirror waits a frame before it reads the finished word, and an update
 *   within that frame drops it. Losing the focus causes such an update.
 * - An update just before iOS writes the finished word moves the selection off
 *   the old one, and the finished word lands behind it.
 * - An app that leaves the screen has the word ended twice: as it stands, and
 *   then once more, finished, behind it.
 */

/** iOS ends a word within 30 ms. After this the word is taken as it stands. */
const END_WORD_MS = 500;
/** The second ending comes 40 ms after the first. */
const ENDED_TWICE_MS = 500;

type Range = { from: number; to: number };

/** CodeMirror's own test, whose rules for iOS are the ones worked around. */
const isIOS = () =>
  /Apple Computer/.test(navigator.vendor) &&
  (/Mobile\/\w+/.test(navigator.userAgent) || navigator.maxTouchPoints > 2);

class ComposedWord implements PluginValue {
  /** Where the word stands. It stays known after the end, until the next one. */
  private at: Range | null = null;
  /** The texts the keyboard has given the word: the last, and the one before. */
  private shown = "";
  private shownBefore = "";
  private texts = 0;
  /** The word that ended last, until a key is pressed. */
  private ended: { text: string; at: Range; time: number } | null = null;
  private waiting: (() => void)[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private focusHolder: HTMLElement | null = null;
  private readonly ios = isIOS();

  constructor(private readonly view: EditorView) {}

  update({ transactions }: ViewUpdate) {
    for (const tr of transactions) {
      if (!tr.docChanged) continue;
      // Text put in before or after a word is not part of it.
      const moved = (range: Range) => {
        const from = tr.changes.mapPos(range.from, 1);
        return { from, to: Math.max(from, tr.changes.mapPos(range.to, -1)) };
      };
      if (this.ended) this.ended.at = moved(this.ended.at);
      if (!tr.isUserEvent("input.type.compose")) {
        this.at = this.at && moved(this.at);
        continue;
      }
      const isStart = tr.isUserEvent("input.type.compose.start");
      let word = isStart || !this.at ? null : moved(this.at);
      tr.changes.iterChangedRanges((_fromA, _toA, from, to) => {
        word = word
          ? { from: Math.min(word.from, from), to: Math.max(word.to, to) }
          : { from, to };
      });
      this.at = word;
    }
  }

  destroy() {
    this.stopWaiting();
    this.waiting = [];
  }

  onKey() {
    this.ended = null;
  }

  onStart() {
    this.shown = "";
    this.shownBefore = "";
    this.texts = 0;
  }

  onText(text: string) {
    if (text === this.shown) return;
    this.shownBefore = this.shown;
    this.shown = text;
    this.texts += 1;
  }

  onEnd(text: string) {
    if (!this.ios) return;
    // Once the page is done with this event, and before any timer or frame.
    void Promise.resolve().then(() => {
      this.putRight(text);
      this.release();
    });
  }

  /** Runs `act` with the word ended: at once, unless one is being composed. */
  afterWord(act: () => void) {
    if (!this.ios || !this.view.compositionStarted) {
      act();
      return;
    }
    this.waiting.push(act);
    if (this.waiting.length > 1) return;
    // The keyboard ends its word when the focus goes to another field, and stays
    // up for it. A blur would end the word too, but hide the keyboard for good.
    const holder = document.createElement("textarea");
    holder.setAttribute("aria-hidden", "true");
    holder.setAttribute("autocapitalize", "none");
    holder.setAttribute("autocorrect", "off");
    holder.style.cssText =
      "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;" +
      "border:0;padding:0;font-size:16px";
    document.body.append(holder);
    this.focusHolder = holder;
    holder.focus({ preventScroll: true });
    this.timer = setTimeout(() => {
      this.putRight(this.shown);
      this.release();
    }, END_WORD_MS);
  }

  /** The editor's text as it would be with the word ended here. */
  text(): string {
    const { doc } = this.view.state;
    const { at } = this;
    if (!this.ios || !this.view.compositionStarted || !this.holdsWord(at)) {
      return doc.toString();
    }
    return (
      doc.sliceString(0, at.from) +
      withoutComposingGaps(doc.sliceString(at.from, at.to)) +
      doc.sliceString(at.to)
    );
  }

  private stopWaiting() {
    clearTimeout(this.timer);
    this.focusHolder?.remove();
    this.focusHolder = null;
  }

  private release() {
    if (this.waiting.length === 0) return;
    const { waiting } = this;
    this.waiting = [];
    // iOS gives the focus back as it ends the word.
    if (!this.view.hasFocus) this.view.focus();
    this.stopWaiting();
    waiting.forEach((act) => act());
  }

  /** Whether a range still holds the word, and nothing that is not the word's. */
  private holdsWord(at: Range | null): at is Range {
    if (!at) return false;
    const inEditor = this.view.state.sliceDoc(at.from, at.to);
    return inEditor === this.shown || inEditor === this.shownBefore;
  }

  /** Makes the word what iOS ended it as. A word taken back ends as nothing. */
  private putRight(text: string) {
    const { at, ended, view } = this;
    if (!text || !at || view.state.readOnly) return;
    const inEditor = view.state.sliceDoc(at.from, at.to);
    const finished = withoutComposingGaps(text);
    const now = Date.now();
    if (
      ended &&
      this.texts === 1 &&
      finished === ended.text &&
      now - ended.time < ENDED_TWICE_MS
    ) {
      // The same word again, whole and without a key: take it back out. When
      // CodeMirror has not read it yet, an update has the page drop it.
      const isRead = at.from === ended.at.to && inEditor === text;
      view.dispatch(isRead ? { changes: at } : {});
      this.at = ended.at;
      return;
    }
    const isDoubled = inEditor === this.shownBefore + text;
    if (inEditor !== finished && (isDoubled || this.holdsWord(at))) {
      const { head } = view.state.selection.main;
      view.dispatch({
        changes: { ...at, insert: finished },
        selection:
          head >= at.from && head <= at.to
            ? { anchor: at.from + finished.length }
            : undefined,
        scrollIntoView: true,
        // Undone together with the letters it was typed with.
        userEvent: "input.type.compose",
      });
    }
    this.ended = this.at && { text: finished, at: this.at, time: now };
  }
}

export const composedWord = ViewPlugin.fromClass(ComposedWord, {
  eventObservers: {
    keydown() {
      this.onKey();
    },
    compositionstart() {
      this.onStart();
    },
    compositionupdate(event) {
      this.onText(event.data);
    },
    compositionend(event) {
      this.onEnd(event.data);
    },
  },
});
