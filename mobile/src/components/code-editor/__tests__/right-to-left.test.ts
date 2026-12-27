import { Direction, EditorView } from "@codemirror/view";
import { themes } from "../../../common/theme/palette";
import { sideUnderFinger } from "../cursor-side";
import { bridge, page, pass, reset, type } from "./fixtures/editor-harness";

/**
 * w23-routine/577: a Persian or Hebrew name and the amount behind it were one
 * right-to-left run, so the editors drew the amount before the name. The real
 * editor runs here; its marks are read from the facets CodeMirror reads.
 */

const LINES = [
  "  Assets:בנק:חיסכון  -15.00 USD",
  "  Expenses:Travel:خانه\u200cها  15.00 USD",
  '2026-12-25 * "פיצה" "Café בית"',
  '  memo: "ראשון',
  'שני 2.00 USD" ; עוד 3',
  "  Assets:Cash  5.00 USD",
];

async function open(value: string) {
  reset();
  const props = {
    documentSpec: { value, epoch: 1 },
    editorTheme: themes.light.colorTheme.editor,
    beancount: true,
    keyboardInset: 0,
    fontScale: 1,
    insertSpec: null,
    jumpToLine: null,
    onEdit: async () => undefined,
    onSave: async () => true,
  };
  bridge(props, () => props);
  await pass(50);
}

/** The marks one facet gives the page, on the lines from `firstLine` down. */
function marks(
  facet: typeof EditorView.outerDecorations,
  firstLine = 1,
): { text: string; spec: any }[] {
  const { state } = page.view;
  const view: any = {
    state,
    viewport: { from: state.doc.line(firstLine).from, to: state.doc.length },
    // Not laid out: no amount is known to fit on a line.
    contentDOM: { querySelector: () => null },
    plugin: (plugin: any) => plugin.create(view),
  };
  const found: { text: string; spec: any }[] = [];
  for (const source of state.facet(facet)) {
    const set = typeof source === "function" ? source(view) : source;
    set.between(0, state.doc.length, (from: number, to: number, mark: any) => {
      found.push({ text: state.sliceDoc(from, to), spec: mark.spec });
    });
  }
  return found;
}
const isolated = (firstLine?: number) =>
  marks(EditorView.bidiIsolatedRanges, firstLine).map(({ text }) => text);

describe("right-to-left text in the editor", () => {
  it("is isolated name by name, a string or comment whole", async () => {
    await open(LINES.join("\n"));
    expect(isolated()).toEqual([
      "בנק",
      "חיסכון",
      "خانه\u200cها",
      "פיצה",
      "Café בית",
      "ראשון",
      "שני 2.00 USD",
      "עוד 3",
    ]);
  });

  it("is isolated the same way on the page as in CodeMirror", async () => {
    await open(LINES.join("\n"));
    const drawn = marks(EditorView.outerDecorations);
    expect(drawn).toEqual(marks(EditorView.bidiIsolatedRanges));
    expect(
      drawn.map(({ spec }) => [spec.bidiIsolate, spec.attributes.style]),
    ).toEqual(
      drawn.map(({ text }) =>
        text.startsWith("Café")
          ? [Direction.LTR, "direction: ltr; unicode-bidi: isolate"]
          : [Direction.RTL, "direction: rtl; unicode-bidi: isolate"],
      ),
    );
  });

  it("goes on with a string that opened above the lines on screen", async () => {
    await open(LINES.join("\n"));
    expect(isolated(5)).toEqual(["שני 2.00 USD", "עוד 3"]);
  });

  it("leaves a file without such letters unmarked", async () => {
    await open('2026-12-25 * "Café" "咖啡" ; note\n  Assets:Cash  5.00 USD');
    expect(isolated()).toEqual([]);
    expect(marks(EditorView.outerDecorations)).toEqual([]);
  });
});

describe("the cursor after typing", () => {
  const typeAt = async (line: string, before: string, text: string) => {
    await open(`; first\n${line}`);
    const at = page.view.state.doc.line(2).from + line.indexOf(before);
    page.view.dispatch({ selection: { anchor: at + before.length } });
    type(text);
    const { doc, selection } = page.view.state;
    return { line: doc.line(2).text, side: selection.main.assoc };
  };

  it("stays at the end of a right-to-left name, not past it", async () => {
    expect(await typeAt(LINES[0], "חיסכון", "אב")).toEqual({
      line: "  Assets:בנק:חיסכוןאב  -15.00 USD",
      side: -1,
    });
  });

  it("is left alone on every other line", async () => {
    expect(await typeAt(LINES[5], "Cash", "x")).toEqual({
      line: "  Assets:Cashx  5.00 USD",
      side: 0,
    });
  });
});

describe("the cursor after a tap", () => {
  /**
   * `A:חיס  5`, each character 10 wide: the name is drawn from 20 to 50, its
   * first letter at the right. Places 2 and 5, its two ends, are drawn twice.
   */
  const view: any = {
    coordsAtPos: (pos: number, side: number) => {
      const inName = side < 0 ? pos > 2 && pos <= 5 : pos >= 2 && pos < 5;
      const left = inName ? 70 - pos * 10 : pos * 10;
      return { left, right: left, top: 0, bottom: 20 };
    },
    posAtCoords: ({ x }: { x: number }) =>
      x > 20 && x < 50 ? Math.round((70 - x) / 10) : Math.round(x / 10),
  };
  const side = (head: number, x: number) =>
    sideUnderFinger(view, head, { x, y: 10 });

  it("is drawn on the side of the text that was tapped", () => {
    // iOS puts a tapped cursor at an end of the word, not always the nearer.
    expect(side(5, 26)).toBe(-1);
    expect(side(5, 44)).toBe(-1);
    expect(side(2, 44)).toBe(1);
    expect(side(2, 26)).toBe(1);
    // Just outside the name: on the colon before it, on the space after it.
    expect(side(2, 17)).toBe(-1);
    expect(side(5, 53)).toBe(1);
  });

  it("is left to CodeMirror where the place is drawn once", () => {
    expect(side(3, 41)).toBe(null);
    expect(side(1, 9)).toBe(null);
    expect(side(7, 71)).toBe(null);
  });

  it("is left to CodeMirror where a row ends inside the text", () => {
    const wrapped = {
      ...view,
      coordsAtPos: (_pos: number, at: number) =>
        at < 0
          ? { left: 90, right: 90, top: 0, bottom: 20 }
          : { left: 0, right: 0, top: 20, bottom: 40 },
    };
    expect(sideUnderFinger(wrapped, 5, { x: 88, y: 10 })).toBe(null);
  });
});
