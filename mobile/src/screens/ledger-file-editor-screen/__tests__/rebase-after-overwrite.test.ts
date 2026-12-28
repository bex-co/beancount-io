import fs from "fs";
import path from "path";
import { createEditorRecovery } from "../../../components/code-editor/editor-recovery";

/**
 * w21/707: Overwrite and Recreate retry a save that failed, and what was typed
 * since it began is newer than the text they resend. Source checks (the screen
 * needs the native runtime), with the recovery's `latest()`, which a restarted
 * web view and Copy & Reload take. What the editor shows and counts as unsaved
 * once they succeed (w21/522, w23-routine/489) is run in
 * `typing-across-overwrite.test.ts`.
 */
const screen = fs
  .readFileSync(path.join(__dirname, "..", "index.tsx"), "utf8")
  .replace(/\s+/g, "");
const body = (from: string, to: string) =>
  screen.slice(screen.indexOf(from), screen.indexOf(to, screen.indexOf(from)));

describe("Overwrite and Recreate", () => {
  // Marking the text they resend the latest again put back what was typed
  // while the first save ran.
  it("do not mark the retried text the latest again", () => {
    const recreate = body("constrecreateFile=", "consthandleSave=");
    expect(recreate.includes("recoveryRef.current.saving(")).toBe(false);
    const save = body("consthandleSave=", "returntrue;");
    expect(
      save.includes("if(!viaRestore)recoveryRef.current.saving(content);"),
    ).toBe(true);
    expect(save.split("recoveryRef.current.saving(").length).toBe(2);
  });
});

describe("the recovery's latest text", () => {
  // The screen's order for w21/707: Save sends AAA, BBB is typed while it
  // runs, the save conflicts, and Overwrite saves AAA over the remote.
  it("keeps what was typed during a save through its Overwrite", () => {
    const recovery = createEditorRecovery();
    recovery.loaded("L1\n");
    recovery.saving("L1\nAAA\n");
    recovery.draft("L1\nAAA\nBBB\n");
    // The Overwrite's save of the same text.
    recovery.saved("L1\nAAA\n");
    expect(recovery.latest()).toBe("L1\nAAA\nBBB\n");
  });

  it("follows the editor's drafts and a save", () => {
    const recovery = createEditorRecovery();
    recovery.loaded("a");
    expect(recovery.latest()).toBe("a");
    recovery.draft("ab");
    expect(recovery.latest()).toBe("ab");
    // A save starts with the text it sends as the latest, and finishing it
    // leaves the latest to the editor.
    recovery.saving("abc");
    expect(recovery.latest()).toBe("abc");
    recovery.draft("abcd");
    recovery.saved("abc");
    expect(recovery.latest()).toBe("abcd");
  });
});
