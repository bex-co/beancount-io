import { insertNewlineAndIndent } from "@codemirror/commands";
import { themes } from "../../../common/theme/palette";
import {
  bridge,
  EDITOR_HEIGHT,
  page,
  pass,
  reset,
  type,
} from "./fixtures/editor-harness";

/**
 * w23-routine/495: the editor runs on under the keyboard and the insert bar,
 * and CodeMirror was not told. The line being typed on went behind them with
 * Return, or as it wrapped, and stayed there; opening the keyboard moved a line
 * that was in view already. The real editor runs here, on a page that scrolls
 * by CodeMirror's rule.
 */
const KEYBOARD = 267;
const KEYBOARD_AND_BAR = KEYBOARD + 44;
/** Default, AX2 as `fontScale`, and the editor's largest. */
const SIZES = [1, 2.143, 2.4];
const ledger = (entries: number) =>
  Array.from(
    { length: entries },
    (_, i) =>
      `2026-08-${10 + (i % 20)} * "Whole Foods" "Groceries for the week" ; entry ${i}\n  Assets:US:Vanguard:Cash  -200.05 USD\n  Expenses:Food\n`,
  ).join("\n");
const FILE = ledger(300);

/** The page is up before the file has been read, as in the app. */
async function open(value: string, keyboardInset: number, fontScale = 1) {
  reset();
  const call = async () => true;
  let props: any = {
    documentSpec: { value: "", epoch: 1 },
    editorTheme: themes.light.colorTheme.editor,
    beancount: true,
    keyboardInset,
    fontScale,
    insertSpec: null,
    jumpToLine: null,
    onEdit: call,
    onSave: call,
    onDraft: call,
  };
  const editor = bridge(props, () => props);
  await pass(50);
  const send = async (next: object) => {
    props = { ...props, ...next };
    editor.send(props);
    await pass(50);
  };
  await send({ documentSpec: { value, epoch: 2 } });
  let seq = 0;
  return {
    keyboard: (inset: number) => send({ keyboardInset: inset }),
    textSize: (fontScale: number) => send({ fontScale }),
    jump: (line: number) => send({ jumpToLine: line, jumpSeq: 1 }),
    insertBar: (text: string) => send({ insertSpec: { text, seq: ++seq } }),
  };
}
const scrollTop = () => page.view.scrollDOM.scrollTop;
/** Puts the cursor where a tap at a height on screen does, without scrolling. */
const tap = (y: number) => {
  page.touch();
  page.view.dispatch({
    selection: { anchor: page.view.posAtCoords({ y }) },
    userEvent: "select.pointer",
  });
};
const pressReturn = () => insertNewlineAndIndent(page.view);
/** How far the cursor's row is above the bar, or a reason it is not seen. */
function roomBelow(inset: number) {
  const { top, bottom } = page.view.cursorRow();
  if (top < 0) return `above the screen by ${-top}`;
  if (bottom > EDITOR_HEIGHT - inset) {
    return `covered by ${bottom - (EDITOR_HEIGHT - inset)}`;
  }
  return EDITOR_HEIGHT - inset - bottom;
}
const justAbove = (room: unknown) =>
  typeof room === "number" && room > 0 && room < 12 ? "just above" : room;

describe("typing in the code editor with the keyboard up", () => {
  for (const [bar, inset] of [
    ["the insert bar", KEYBOARD_AND_BAR],
    ["the keyboard alone", KEYBOARD],
  ] as const) {
    it(`keeps the cursor's line above ${bar}`, async () => {
      for (const size of SIZES) {
        const editor = await open(FILE, inset, size);
        page.view.scrollDOM.scrollTop = 4000;
        tap(EDITOR_HEIGHT - inset - 12);
        const seen: unknown[] = [];
        for (let i = 0; i < 10; i++) {
          pressReturn();
          seen.push(justAbove(roomBelow(inset)));
        }
        // One line that wraps over several rows.
        const { rows } = page.view.layout;
        for (let i = 0; i < 90; i++) {
          type("a");
          seen.push(justAbove(roomBelow(inset)));
        }
        expect(page.view.layout.rows.length - rows.length > 1).toBe(true);
        await editor.insertBar("* ");
        seen.push(justAbove(roomBelow(inset)));
        expect([size, ...new Set(seen)]).toEqual([size, "just above"]);
      }
    });
  }

  it("does so at the end of the file", async () => {
    for (const size of SIZES) {
      const editor = await open(FILE, 0, size);
      page.view.scrollDOM.scrollTop = 1e9;
      page.view.dispatch({ selection: { anchor: FILE.length } });
      await editor.keyboard(KEYBOARD_AND_BAR);
      const seen = [justAbove(roomBelow(KEYBOARD_AND_BAR))];
      for (let i = 0; i < 10; i++) {
        pressReturn();
        type("x");
        seen.push(justAbove(roomBelow(KEYBOARD_AND_BAR)));
      }
      expect([size, ...new Set(seen)]).toEqual([size, "just above"]);
    }
  });

  it("leaves the page alone when the line is in view already", async () => {
    for (const size of SIZES) {
      const editor = await open(FILE, 0, size);
      page.view.scrollDOM.scrollTop = 4000;
      const place = scrollTop();
      for (const y of [90, 150, 200]) {
        tap(y);
        await editor.keyboard(KEYBOARD_AND_BAR);
        type("a");
        await editor.keyboard(0);
        expect([size, y, scrollTop()]).toEqual([size, y, place]);
      }
    }
  });

  it("brings a line the keyboard would cover up to just above the bar", async () => {
    for (const size of SIZES) {
      const editor = await open(FILE, 0, size);
      page.view.scrollDOM.scrollTop = 4000;
      tap(EDITOR_HEIGHT - 12);
      for (let i = 0; i < 3; i++) {
        await editor.keyboard(KEYBOARD_AND_BAR);
        expect([size, justAbove(roomBelow(KEYBOARD_AND_BAR))]).toEqual([
          size,
          "just above",
        ]);
        const place = scrollTop();
        await editor.keyboard(0);
        expect(scrollTop()).toBe(place);
      }
    }
  });

  it("keeps a place scrolled to by hand until the next key", async () => {
    const editor = await open(FILE, KEYBOARD_AND_BAR);
    page.view.scrollDOM.scrollTop = 4000;
    tap(150);
    for (const away of [6000, 2000]) {
      page.view.scrollDOM.scrollTop = away;
      await editor.keyboard(0);
      expect(scrollTop()).toBe(away);
      await editor.keyboard(KEYBOARD_AND_BAR);
      page.view.scrollDOM.scrollTop = away;
      type("a");
      expect(typeof roomBelow(KEYBOARD_AND_BAR)).toBe("number");
    }
  });

  it("puts the page back when iOS scrolls it for the keyboard", async () => {
    await open(FILE, 0);
    page.window.scrollTo(0, KEYBOARD);
    expect(page.window.scrollY).toBe(0);
  });
});

/**
 * w23-routine/504: iOS hides the keyboard for an alert, Notification Center or
 * another app, and shows it again afterwards. The editor took that for a tap,
 * and went back to the cursor from wherever the reader was.
 */
describe("the keyboard hiding and coming back by itself", () => {
  const EMOJI_KEYBOARD = KEYBOARD_AND_BAR + 87;
  /** The keyboard up for a line in view at 4000 px. */
  const editing = async (fontScale = 1) => {
    const editor = await open(FILE, 0, fontScale);
    page.view.scrollDOM.scrollTop = 4000;
    tap(150);
    await editor.keyboard(KEYBOARD_AND_BAR);
    expect(scrollTop()).toBe(4000);
    return editor;
  };

  it("leaves the lines being read where they are", async () => {
    for (const size of SIZES) {
      // Far below and above the cursor, with it behind the keyboard or half
      // behind it, and at the end of the file, which comes down as that goes.
      for (const away of [9000, 4300, 2000, 3750, "half", 1e9] as const) {
        const editor = await editing(size);
        const { top, bottom } = page.view.cursorRow();
        page.view.scrollDOM.scrollTop =
          away === "half"
            ? 4000 + (top + bottom) / 2 - (EDITOR_HEIGHT - KEYBOARD_AND_BAR)
            : away;
        const place = scrollTop();
        for (let i = 0; i < 3; i++) {
          await editor.keyboard(0);
          expect(scrollTop()).toBe(
            away === 1e9 ? place - KEYBOARD_AND_BAR : place,
          );
          await editor.keyboard(KEYBOARD_AND_BAR);
          expect([size, away, scrollTop()]).toEqual([size, away, place]);
        }
        type("a");
        expect(typeof roomBelow(KEYBOARD_AND_BAR)).toBe("number");
      }
    }
  });

  it("brings up the line the cursor is on when that is tapped", async () => {
    for (const size of SIZES) {
      const editor = await editing(size);
      page.view.scrollDOM.scrollTop = 3750;
      await editor.keyboard(0);
      page.touch();
      await editor.keyboard(KEYBOARD_AND_BAR);
      expect([size, justAbove(roomBelow(KEYBOARD_AND_BAR))]).toEqual([
        size,
        "just above",
      ]);
    }
  });

  it("follows a cursor in view to a taller keyboard, and no other", async () => {
    for (const size of SIZES) {
      const editor = await editing(size);
      tap(EDITOR_HEIGHT - KEYBOARD_AND_BAR - 30);
      await editor.keyboard(EMOJI_KEYBOARD);
      expect([size, justAbove(roomBelow(EMOJI_KEYBOARD))]).toEqual([
        size,
        "just above",
      ]);
      page.view.scrollDOM.scrollTop = 6000;
      for (const inset of [KEYBOARD_AND_BAR, EMOJI_KEYBOARD]) {
        await editor.keyboard(inset);
        expect([size, scrollTop()]).toEqual([size, 6000]);
      }
    }
  });

  it("keeps a cursor in view when the text grew meanwhile", async () => {
    const editor = await editing();
    tap(EDITOR_HEIGHT - KEYBOARD_AND_BAR - 30);
    await editor.keyboard(0);
    await editor.textSize(2.143);
    await editor.keyboard(KEYBOARD_AND_BAR);
    expect(justAbove(roomBelow(KEYBOARD_AND_BAR))).toBe("just above");
  });

  it("shows the line jumped to meanwhile", async () => {
    const editor = await editing();
    page.view.scrollDOM.scrollTop = 1e9;
    await editor.keyboard(0);
    await editor.jump(400);
    // The stand-in does not centre the line, so it is put low on the screen.
    const { top } = page.view.cursorRow();
    page.view.scrollDOM.scrollTop += top - (EDITOR_HEIGHT - 40);
    await editor.keyboard(KEYBOARD_AND_BAR);
    expect(justAbove(roomBelow(KEYBOARD_AND_BAR))).toBe("just above");
  });
});
