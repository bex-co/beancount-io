import { themes } from "../../../common/theme/palette";
import { bridge, page, pass, reset } from "./fixtures/editor-harness";

/**
 * w23-routine/491: with a file open, a smaller system text size took the reader
 * up to thousands of lines away. The browser had pulled the scroll offset back
 * to the end of the shorter file, and CodeMirror then took the lost height off
 * it once more. The real editor runs here, on a page that lays its text out.
 */

/** Entries whose lines wrap at the larger sizes, as a ledger's do. */
const ledger = (entries: number) =>
  Array.from(
    { length: entries },
    (_, i) =>
      `2026-08-${10 + (i % 20)} * "Whole Foods" "Groceries for the week" ; entry ${i}\n  Assets:US:Vanguard:Cash  -200.05 USD\n  Expenses:Food\n`,
  ).join("\n");
const LONG = ledger(1500);
const SHORT = ledger(25);
/** iOS's extra-large to AX2, as `fontScale`. */
const LARGER = [1.12, 1.235, 1.353, 1.786, 2.143];

/** The file open in the editor at a text size; `resize` is what iOS sends on. */
async function open(value: string, fontScale: number) {
  reset();
  const calls: string[] = [];
  const call = (name: string) => async () => {
    calls.push(name);
    return true;
  };
  const props = {
    documentSpec: { value, epoch: 1 },
    editorTheme: themes.light.colorTheme.editor,
    beancount: true,
    keyboardInset: 0,
    fontScale,
    insertSpec: null,
    jumpToLine: null,
    onEdit: call("onEdit"),
    onSave: call("onSave"),
    onDraft: call("onDraft"),
  };
  const editor = bridge(props, () => props);
  await pass(50);
  return {
    calls,
    async resize(scale: number) {
      editor.send({ ...props, fontScale: scale });
      await pass(1000);
    },
  };
}
/** Scrolls until `line` is `into` rows above the top of the screen. */
function scrollTo(line: number, into = 0) {
  const { state, layout, scrollDOM } = page.view;
  scrollDOM.scrollTop +=
    layout.topOf(state.doc.line(line).from) + into * layout.rowHeight;
}
/** The first line on screen with at least half a row showing. */
const firstLine = () =>
  page.view.state.doc.lineAt(
    page.view.posAtCoords({ y: 4 + page.view.defaultLineHeight / 2 }),
  ).number;

describe("the code editor when the system text size changes", () => {
  const files: [string, string, number[]][] = [
    ["a long file", LONG, [3, 2500, 5000]],
    ["a short file", SHORT, [3, 30, 60]],
  ];
  for (const [name, text, lines] of files) {
    it(`keeps the first line of ${name} on screen, smaller and larger`, async () => {
      for (const larger of LARGER) {
        for (const line of lines) {
          // At a line, part of a row into it, and some rows into a wrapped one.
          for (const into of [0, 0.3, 1, 2]) {
            const editor = await open(text, larger);
            scrollTo(line, into);
            const start = firstLine();
            const seen = [];
            for (const size of [1, larger, 1]) {
              await editor.resize(size);
              seen.push(firstLine());
            }
            expect([larger, into, ...seen]).toEqual([
              larger,
              into,
              start,
              start,
              start,
            ]);
          }
        }
      }
    });
  }

  it("stays at the very top of the file", async () => {
    const editor = await open(LONG, 1);
    for (const size of [2.143, 1, 1.235, 1]) {
      await editor.resize(size);
      expect(page.view.scrollDOM.scrollTop).toBe(0);
    }
  });

  it("keeps the cursor, wherever it is, and reports no edit", async () => {
    for (const line of [2, 2502]) {
      const editor = await open(LONG, 2.143);
      const cursor = page.view.state.doc.line(line).from + 3;
      page.view.dispatch({ selection: { anchor: cursor } });
      scrollTo(2500);
      await editor.resize(1);
      expect(firstLine()).toBe(2500);
      expect(page.view.state.selection.main.head).toBe(cursor);
      expect(page.view.state.doc.toString()).toBe(LONG);
      expect(editor.calls).toEqual([]);
    }
  });
});
