/**
 * w23-routine/490: after Copy & Reload copied the text, the editor took typing
 * until the new version was read. The new version then replaced it, and it was
 * not in the clipboard either.
 */
import {
  BRIDGE_MS,
  page,
  pass,
  type,
} from "../../../components/code-editor/__tests__/fixtures/editor-harness";
import {
  alerts,
  answer,
  backHeld,
  clipboard,
  cursorAfter,
  header,
  insert,
  leave,
  meetConflict,
  open,
  press,
  save,
  saveOff,
  server,
  text,
  unsaved,
  withTyped,
} from "./fixtures/file-editor";

const MINUTE = 60_000;

/** " ;A" typed, "File Changed" on screen, and the next read held back. */
async function meetConflictTyping() {
  await open();
  type(" ;A");
  await pass(500);
  await meetConflict();
  server.holdReads = true;
}
/** Copy & Reload tapped, with the new version on its way. */
async function reload() {
  await meetConflictTyping();
  press("ledgerEditorCopyReload");
  await pass(100);
  expect(header).toBe("ledgerEditorLoading");
}
/** The editor takes typing, and Save would send it. */
async function takesTyping(before: string) {
  cursorAfter(before);
  type("z");
  await pass(50);
  expect(text().includes(` USD${before}z`)).toBe(true);
  expect(header).toBe("ledgerEditorSave");
  expect(unsaved && !saveOff).toBe(true);
}

describe("text typed after Copy & Reload was tapped", () => {
  it("is in the copy or not taken, whenever it is typed", async () => {
    for (const gap of [0, 1, BRIDGE_MS, 2 * BRIDGE_MS, 100, 450, 5000]) {
      await meetConflictTyping();
      press("ledgerEditorCopyReload");
      await pass(gap);
      type("b");
      const shown = text();
      await pass(100);
      type("c");
      expect(text()).toBe(shown);
      expect(unsaved && header === "ledgerEditorLoading").toBe(true);
      answer();
      await pass(100);
      expect([gap, ...clipboard.copies]).toEqual([gap, shown]);
      expect(text()).toBe(server.text);
      expect(!unsaved && saveOff).toBe(true);
      expect(alerts.length).toBe(1);
      await takesTyping("");
    }
  });

  // The draft the screen has comes 400 ms after the last key.
  it("is in the copy when it was typed just before the tap", async () => {
    await meetConflictTyping();
    type("b");
    press("ledgerEditorCopyReload");
    await pass(100);
    answer();
    await pass(100);
    expect(clipboard.copies).toEqual([withTyped(" ;Ab")]);
    expect(text()).toBe(server.text);
  });

  it("is not taken from the insert bar either, then or later", async () => {
    await reload();
    insert("#tag");
    await pass(100);
    expect(text()).toBe(withTyped(" ;A"));
    answer();
    await pass(100);
    expect(text()).toBe(server.text);
    insert("#new");
    await pass(100);
    expect(text().includes("#new")).toBe(true);
  });
});

describe("the editor takes typing again, with the text still there", () => {
  it("when the read fails, or finds no file", async () => {
    for (const failure of [new Error("offline"), undefined]) {
      await reload();
      type("b");
      server.gone = !failure;
      answer(failure);
      await pass(100);
      expect(alerts[1].title).toBe("ledgerEditorLoadFailed");
      expect(text()).toBe(withTyped(" ;A"));
      await takesTyping(" ;A");
      expect(clipboard.copies.length).toBe(1);
    }
  });

  // Android gives no request up by itself.
  it("a minute after a read that is never answered, whatever comes later", async () => {
    await reload();
    await pass(MINUTE - 1000);
    type("b");
    expect(text()).toBe(withTyped(" ;A"));
    await pass(1000);
    expect(alerts[1].title).toBe("ledgerEditorLoadFailed");
    await takesTyping(" ;A");
    answer();
    await pass(100);
    expect(text()).toBe(withTyped(" ;Az"));
    expect(unsaved).toBe(true);
    expect(alerts.length).toBe(2);
  });

  it("when the copy fails, and nothing is read", async () => {
    await meetConflictTyping();
    clipboard.broken = true;
    press("ledgerEditorCopyReload");
    await pass(100);
    expect(alerts[1].title).toBe("ledgerEditorCopyFailed");
    expect(text()).toBe(withTyped(" ;A"));
    await takesTyping(" ;A");
  });

  it("when the web view restarted during the read, however it ends", async () => {
    for (const failure of [new Error("offline"), undefined]) {
      await reload();
      page.restart(100);
      await pass(300);
      // The draft is back, and still takes no typing.
      expect(text()).toBe(withTyped(" ;A"));
      cursorAfter(" ;A");
      type("b");
      expect(text()).toBe(withTyped(" ;A"));
      answer(failure);
      await pass(100);
      expect(text()).toBe(failure ? withTyped(" ;A") : server.text);
      await takesTyping(failure ? " ;A" : "");
    }
  });

  it("when the web view is down as the read ends", async () => {
    await reload();
    page.restart(500);
    await pass(100);
    answer();
    await pass(1000);
    expect(text()).toBe(server.text);
    await takesTyping("");
  });

  // The restarted page has the file as first loaded until the draft is back.
  it("when the tap came as the web view was starting again", async () => {
    for (let gap = 0; gap <= 4 * BRIDGE_MS; gap++) {
      await meetConflictTyping();
      page.restart(100);
      await pass(100 + gap);
      press("ledgerEditorCopyReload");
      await pass(3000);
      answer();
      await pass(100);
      expect([gap, ...clipboard.copies]).toEqual([gap, withTyped(" ;A")]);
      expect(text()).toBe(server.text);
      await takesTyping("");
    }
  });

  // Nothing answers the lock: the last draft is copied, as before.
  it("when the web view went down with the tap", async () => {
    await meetConflictTyping();
    page.restart(5000);
    press("ledgerEditorCopyReload");
    await pass(3000);
    expect(clipboard.copies).toEqual([withTyped(" ;A")]);
    answer();
    await pass(3000);
    expect(text()).toBe(server.text);
    await takesTyping("");
  });
});

describe("while the new version is read", () => {
  it("Back asks as before, and nothing is said once the screen is left", async () => {
    await reload();
    expect(unsaved && !backHeld).toBe(true);
    leave();
    answer(new Error("offline"));
    await pass(MINUTE);
    expect(alerts.length).toBe(1);
    expect(clipboard.copies).toEqual([withTyped(" ;A")]);
  });

  it("a Save on its way as the editor locked writes nothing", async () => {
    await meetConflictTyping();
    const tapped = save;
    press("ledgerEditorCopyReload");
    await pass(BRIDGE_MS + 1);
    tapped();
    await pass(100);
    expect(alerts.length).toBe(1);
    expect(server.writes).toEqual([]);
    answer();
    await pass(100);
    expect(text()).toBe(server.text);
  });
});
