/**
 * What the installed `@codemirror/view` does on an iPhone only, run from the
 * package's own source, so a version that brings a fault back fails here.
 */
import { defaultKeymap } from "@codemirror/commands";
import { EditorState, Text } from "@codemirror/state";
import { IPHONE, load, page, pass, reset } from "./fixtures/editor-harness";

/** The package as it starts on an iPhone, with the internals named here. */
function codeMirrorOnIPhone() {
  reset();
  Object.assign(page.navigator, IPHONE);
  return load(require.resolve("@codemirror/view"), {}, require, [
    "InputState",
    "applyDOMChangeInner",
    "layerOrder",
  ]);
}

/** iOS changes the page this long after the key event, as measured (2–8 ms). */
const CHANGE_MS = 4;

/** An editor with the cursor at the end of `doc`, and a finger on its keys. */
function keyboardOn(doc: string) {
  const cm = codeMirrorOnIPhone();
  (globalThis as any).KeyboardEvent = class {
    defaultPrevented = false;
    constructor(
      public type: string,
      init: object,
    ) {
      Object.assign(this, init);
    }
  };
  const view: any = {
    state: EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions: cm.keymap.of(defaultKeymap),
    }),
    dispatch: (transaction: any) => (view.state = transaction.state),
    win: {},
    observer: { pendingRecords: () => [] },
    contentDOM: {
      addEventListener() {},
      // CodeMirror hands a key it held back to its key bindings.
      dispatchEvent(event: any) {
        if (event.type !== "keydown") return;
        event.defaultPrevented = cm.runScopeHandlers(view, event, "editor");
      },
    },
  };
  view.inputState = new cm.InputState(view);
  return {
    text: () => view.state.doc.toString(),
    async tap(key: "Backspace" | "Enter", times: number, everyMs: number) {
      for (let i = 0; i < times; i++) {
        const keyCode = key === "Enter" ? 13 : 8;
        view.inputState.keydown({ key, keyCode });
        await pass(CHANGE_MS);
        const { head } = view.state.selection.main;
        const change =
          key === "Enter"
            ? { from: head, to: head, insert: Text.of(["", ""]) }
            : { from: head - 1, to: head, insert: Text.empty };
        cm.applyDOMChangeInner(view, change, null);
        await pass(everyMs - CHANGE_MS);
      }
      await pass(1000);
    },
  };
}

describe("a key tapped again and again on an iPhone (w23-routine/585)", () => {
  // At each of these paces a timer that a key started 250 ms before, and that
  // takes whatever key is waiting, runs between a later key and its change.
  for (const everyMs of [248, 124, 62]) {
    it(`takes each key once at one every ${everyMs} ms`, async () => {
      const editor = keyboardOn("abcdefghijklmnopqrstuvwxyz");
      await editor.tap("Backspace", 12, everyMs);
      expect(editor.text()).toBe("abcdefghijklmn");
      await editor.tap("Enter", 10, everyMs);
      expect(editor.text()).toBe("abcdefghijklmn" + "\n".repeat(10));
    });
  }
});

describe("selected text on an iPhone (w23-routine/341)", () => {
  it("is painted by CodeMirror", () => {
    // `drawSelection` also makes iOS's own highlight see-through, so without
    // this one nothing shows on a dark page. 6.43.14 stopped painting it.
    const cm = codeMirrorOnIPhone();
    cm.RectangleMarker.forRange = (_view: unknown, className: string) => [
      className,
    ];
    const state = EditorState.create({
      doc: "Assets:Cash",
      selection: { anchor: 0, head: 6 },
      extensions: cm.drawSelection(),
    });
    const painted = state
      .facet<any[]>(cm.layerOrder)
      .flatMap((layer) => layer.markers({ state }));
    expect(painted.includes("cm-selectionBackground")).toBe(true);
  });
});
