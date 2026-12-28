/**
 * w23-routine/489: when an Overwrite or a Recreate finished, the screen put its
 * own copy of the text back into the editor. That copy is the last draft, sent
 * 400 ms after the last key, so whatever was typed since was dropped without a
 * word, and Save went off as if it were saved.
 */
import { undo } from "@codemirror/commands";
import {
  BRIDGE_MS,
  page,
  pass,
  type,
} from "../../../components/code-editor/__tests__/fixtures/editor-harness";
import { DRAFT_DEBOUNCE_MS } from "../../../components/code-editor/editor-recovery";
import {
  FIRST,
  alerts,
  cursorAfter,
  endOf,
  insert,
  meetConflict,
  open,
  press,
  reply,
  save,
  saveOff,
  server,
  text,
  unsaved,
  withTyped,
} from "./fixtures/file-editor";

function erase(count: number) {
  const { head } = page.view.state.selection.main;
  page.view.dispatch({
    changes: { from: head - count, to: head },
    userEvent: "delete.backward",
  });
}

/** Save, "File Changed", Overwrite twice; the write's answer is on its way. */
async function overwrite() {
  await meetConflict();
  press("ledgerEditorOverwrite");
  press("ledgerEditorOverwrite");
  await pass(0);
}
/** Save, "File Deleted", Recreate; the write's answer is on its way. */
async function recreate() {
  server.gone = true;
  save();
  await pass(4 * BRIDGE_MS);
  press("ledgerEditorRecreate");
  await pass(0);
}

const RESTORES = [
  ["Overwrite", overwrite],
  ["Recreate", recreate],
] as const;

describe("text typed around the end of an Overwrite or a Recreate", () => {
  for (const [name, start] of RESTORES) {
    it(`stays, unsaved, however soon before the ${name} finishes it was typed`, async () => {
      for (const gap of [0, 1, BRIDGE_MS, 100, DRAFT_DEBOUNCE_MS - 1, 450]) {
        await open();
        type(" ;A");
        await pass(500);
        await start();
        type("bc");
        await pass(gap);
        reply();
        await pass(1000);
        expect(`${gap} ms: ${text()}`).toBe(`${gap} ms: ${withTyped(" ;Abc")}`);
        expect(unsaved && !saveOff).toBe(true);
        // Only the text the user chose to save was written.
        expect(server.writes).toEqual([withTyped(" ;A")]);
        // And the next Save sends what is on screen.
        save();
        await pass(4 * BRIDGE_MS);
        reply();
        await pass(100);
        expect(server.text).toBe(withTyped(" ;Abc"));
        expect(!unsaved && saveOff).toBe(true);
      }
    });
  }

  it("stays when typing goes on across the end, with the cursor after it", async () => {
    await open();
    type(" ;A");
    await pass(500);
    await overwrite();
    // Never a pause long enough for a draft.
    for (const key of "bcdefghijklmnopqrstuvwxyz") {
      type(key);
      await pass(60);
      if (key === "m") reply();
    }
    await pass(1000);
    const typed = " ;Abcdefghijklmnopqrstuvwxyz";
    expect(text()).toBe(withTyped(typed));
    expect(page.view.state.selection.main.head).toBe(endOf(typed));
    expect(unsaved).toBe(true);
    expect(server.writes.length).toBe(1);
  });

  it("stays when it comes from the insert bar", async () => {
    for (const gap of [0, 1, BRIDGE_MS, 2 * BRIDGE_MS, 100]) {
      await open();
      type(" ;A");
      await pass(500);
      await overwrite();
      insert("#tag");
      await pass(gap);
      reply();
      await pass(1000);
      expect(text()).toBe(withTyped(" ;A#tag"));
      expect(unsaved).toBe(true);
    }
  });

  // w21/707: typed after Save read the text and before "File Changed".
  it("stays when it was typed while the save that met the conflict ran", async () => {
    await open();
    type(" ;A");
    await pass(500);
    server.sha += "!";
    save();
    await pass(BRIDGE_MS + 1);
    expect(alerts.length).toBe(0);
    type("bc");
    await pass(4 * BRIDGE_MS);
    press("ledgerEditorOverwrite");
    press("ledgerEditorOverwrite");
    await pass(0);
    reply();
    await pass(1000);
    expect(text()).toBe(withTyped(" ;Abc"));
    expect(unsaved).toBe(true);
    expect(server.writes).toEqual([withTyped(" ;A")]);
  });

  it("stays, with all of the edit unsaved, when the Overwrite fails", async () => {
    await open();
    type(" ;A");
    await pass(500);
    await overwrite();
    type("bc");
    reply(new Error("offline"));
    await pass(1000);
    expect(text()).toBe(withTyped(" ;Abc"));
    erase(2);
    await pass(500);
    expect(unsaved && !saveOff).toBe(true);
  });

  it("stays when the web view restarted while the Overwrite ran", async () => {
    await open();
    type(" ;A");
    await pass(500);
    await overwrite();
    type("b");
    await pass(500);
    page.restart(100);
    await pass(300);
    expect(text()).toBe(withTyped(" ;Ab"));
    cursorAfter(" ;Ab");
    type("c");
    reply();
    await pass(1000);
    expect(text()).toBe(withTyped(" ;Abc"));
    expect(unsaved).toBe(true);
  });
});

describe("what counts as unsaved after an Overwrite or a Recreate", () => {
  for (const [name, start] of RESTORES) {
    it(`is nothing after the ${name} when nothing was typed, or it was deleted again`, async () => {
      await open();
      type(" ;A");
      await pass(500);
      await start();
      type("b");
      erase(1);
      reply();
      await pass(50);
      expect(text()).toBe(withTyped(" ;A"));
      expect(!unsaved && saveOff).toBe(true);
    });

    // w21/522: compared with the text first loaded, this read as no change.
    it(`is the edit undone, also while the ${name} runs`, async () => {
      for (const undoFirst of [true, false]) {
        await open();
        type(" ;A");
        await pass(500);
        await start();
        if (undoFirst) undo(page.view);
        reply();
        await pass(50);
        if (!undoFirst) undo(page.view);
        await pass(500);
        expect(text()).toBe(FIRST);
        expect(unsaved && !saveOff).toBe(true);
      }
    });
  }

  it("follows a later Save, and the web view through a restart", async () => {
    await open();
    type(" ;A");
    await pass(500);
    await overwrite();
    reply();
    await pass(50);
    type("b");
    await pass(500);
    save();
    await pass(4 * BRIDGE_MS);
    reply();
    await pass(50);
    expect(unsaved).toBe(false);
    page.restart(100);
    await pass(300);
    expect(text()).toBe(withTyped(" ;Ab"));
    expect(unsaved).toBe(false);
    cursorAfter(" ;Ab");
    erase(1);
    await pass(50);
    expect(unsaved).toBe(true);
    type("b");
    await pass(50);
    expect(unsaved).toBe(false);
  });

  it("is measured again when the same text is saved a second time", async () => {
    await open();
    type("1");
    await pass(500);
    await overwrite();
    reply();
    await pass(500);
    type("2");
    await pass(500);
    save();
    await pass(4 * BRIDGE_MS);
    reply();
    await pass(50);
    erase(1);
    await pass(500);
    await overwrite();
    reply();
    await pass(50);
    expect(server.text).toBe(withTyped("1"));
    expect(unsaved).toBe(false);
    // The text of the Save in between, which the server no longer has.
    type("2");
    await pass(50);
    expect(unsaved).toBe(true);
  });
});
