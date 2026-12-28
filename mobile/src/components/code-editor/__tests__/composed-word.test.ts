import { themes } from "../../../common/theme/palette";
import { IPHONE, bridge, page, pass, reset } from "./fixtures/editor-harness";

/**
 * w23-routine/509: Save in the middle of a Pinyin word wrote the keyboard's own
 * thin space into the ledger, and could leave the word there twice. The real
 * editor runs here, on a page whose words end as they do on iOS.
 */

const GAP = "\u2006";
const KAFEI = ["k", "ka", `ka${GAP}f`, `ka${GAP}fe`, `ka${GAP}fei`];
/** Spaces a file may hold on purpose, right beside where the word goes. */
const BEFORE = `; a${GAP}b\u00a0c\u202fd ${GAP}`;
const AFTER = `${GAP}end\n`;

/** The editor open on a phone, with the cursor between the two texts. */
async function open(wordEnds: typeof page.wordEnds = "read") {
  reset();
  Object.assign(page.navigator, IPHONE);
  page.wordEnds = wordEnds;
  const saves: { text: string; revision: number }[] = [];
  const drafts: string[] = [];
  const locks: string[] = [];
  let lastEdit = 0;
  let props: any = {
    documentSpec: { value: BEFORE + AFTER, epoch: 1 },
    editorTheme: themes.light.colorTheme.editor,
    beancount: true,
    keyboardInset: 0,
    fontScale: 1,
    insertSpec: null,
    jumpToLine: null,
    onEdit: async (_epoch: number, revision: number) => {
      lastEdit = revision;
    },
    onSave: async (text: string, _epoch: number, revision: number) => {
      saves.push({ text, revision });
      return true;
    },
    onDraft: async (text: string) => drafts.push(text),
    onLocked: async (text: string) => locks.push(text),
  };
  const editor = bridge(props, () => props);
  await pass(50);
  page.view.dispatch({ selection: { anchor: BEFORE.length } });
  return {
    ...editor,
    saves,
    drafts,
    locks,
    lastEdit: () => lastEdit,
    change: (next: object) => editor.send((props = { ...props, ...next })),
  };
}
/** What stands between the two texts. */
const typed = () => {
  const text: string = page.view.state.doc.toString();
  expect(text.startsWith(BEFORE)).toBe(true);
  expect(text.endsWith(AFTER)).toBe(true);
  return text.slice(BEFORE.length, -AFTER.length);
};

describe("a word half typed on the iOS Pinyin keyboard", () => {
  for (const ends of ["read", "dropped", "doubled", "never"] as const) {
    it(`is saved once and whole (${ends})`, async () => {
      const editor = await open(ends);
      page.view.compose(...KAFEI);
      editor.requestSave();
      await pass(1000);
      expect(editor.saves.map(({ text }) => text)).toEqual([
        `${BEFORE}kafei${AFTER}`,
      ]);
      expect(typed()).toBe("kafei");
      // The screen leaves after a save when nothing newer was typed.
      expect(editor.saves[0].revision).toBe(editor.lastEdit());
      expect(page.view.hasFocus).toBe(true);
      expect(page.view.state.selection.main.head).toBe(BEFORE.length + 5);
    });

    it(`keeps no gap when the keyboard is hidden (${ends})`, async () => {
      const editor = await open(ends);
      page.view.compose(...KAFEI);
      editor.blur();
      await pass(1000);
      expect(typed()).toBe("kafei");
      expect(page.view.hasFocus).toBe(false);
    });
  }

  it("ends before the text of an insert-bar key goes in", async () => {
    const editor = await open("dropped");
    page.view.compose(...KAFEI);
    editor.change({ insertSpec: { text: "* ", seq: 1 } });
    await pass(1000);
    expect(typed()).toBe("kafei* ");
  });

  it("becomes the word that is chosen", async () => {
    for (const ends of ["read", "dropped"] as const) {
      const editor = await open(ends);
      page.view.compose(...KAFEI);
      page.view.endWord("咖啡");
      await pass(100);
      expect(typed()).toBe("咖啡");
      editor.requestSave();
      await pass(100);
      expect(editor.saves[0].text).toBe(`${BEFORE}咖啡${AFTER}`);
    }
  });

  it("is there once when iOS ends it twice, as it does for the Home Screen", async () => {
    await open();
    page.view.compose(...KAFEI);
    page.view.endWord(`ka${GAP}fei`);
    await pass(40);
    page.view.endWordAgain("kafei");
    await pass(1000);
    expect(typed()).toBe("kafei");
  });

  it("can be typed twice, even with one key", async () => {
    for (const [keys, word] of [
      [["n", "ni"], "你"],
      [["ㅋ"], "ㅋ"],
    ] as const) {
      await open();
      for (let i = 0; i < 2; i++) {
        page.view.compose(...keys);
        page.view.endWord(word);
        await pass(100);
      }
      expect(typed()).toBe(word + word);
    }
  });

  it("stays deleted when its letters were deleted", async () => {
    const editor = await open();
    page.view.compose("k", "ka", "k", "");
    page.view.endWord("");
    editor.requestSave();
    await pass(1000);
    expect(typed()).toBe("");
    expect(editor.saves).toEqual([]);
  });

  it("is without its gap in a draft and in the text of a locked editor", async () => {
    const editor = await open();
    page.view.compose(...KAFEI);
    await pass(500);
    editor.change({ locked: true });
    await pass(20);
    expect([...editor.drafts, ...editor.locks]).toEqual([
      `${BEFORE}kafei${AFTER}`,
      `${BEFORE}kafei${AFTER}`,
    ]);
    // It is still being typed.
    expect(typed()).toBe(`ka${GAP}fei`);
  });
});
