import fs from "fs";
import path from "path";
import {
  baseRowsAfter,
  heldRowsAfter,
  remoteReadOutcome,
} from "../remote-read";
import { viewErrorsMove } from "../view-errors-route";

/**
 * w21/544: View errors opens Notifications, whose error row opens a second
 * editor on the same file. Fixing the error there left the first editor's copy
 * outdated, and a save from it hit the conflict. w23-routine/397: an agent, the
 * CLI or the web changed the file while the app was away; the return re-read
 * the errors and the file, and the banner said "line 101" over the 100 lines
 * the editor kept. Source checks for the wiring (the screen needs the native
 * runtime), unit cases for the decisions.
 */
const screen = fs
  .readFileSync(path.join(__dirname, "..", "index.tsx"), "utf8")
  .replace(/\s+/g, "");
const reconcile = screen.slice(
  screen.indexOf("constreconcileRemote=useCallback("),
  screen.indexOf("constrebaseOnSaved=useCallback("),
);

describe("returning to an editor whose file changed elsewhere", () => {
  it("re-reads the file on a later focus, not the first", () => {
    expect(reconcile.length > 0).toBe(true);
    expect(reconcile.includes("focusedBeforeRef.current=true;return;")).toBe(
      true,
    );
    expect(
      reconcile.includes(
        "voidrefetch().then((result)=>reconcileRemote(result.data?.getLedgerFile))",
      ),
    ).toBe(true);
  });

  it("checks every read of the file, so a return to the app's re-read swaps the text too (w23-routine/397)", () => {
    expect(
      reconcile.includes(
        "useEffect(()=>{if(initialized)reconcileRemote(fileData?.getLedgerFile);},[fileData,initialized,reconcileRemote]);",
      ),
    ).toBe(true);
  });

  it("swaps the remote text in and re-reads the errors for it", () => {
    expect(
      reconcile.includes(
        'if(outcome==="swap"&&file){applyRemoteFile(file);voidinvalidateLedgerData(client,"errors");}',
      ),
    ).toBe(true);
  });

  it("leaves a running save, Overwrite or Reload to its own result", () => {
    expect(
      reconcile.includes(
        "busy:saveInFlightRef.current||restoringRef.current||reloadingRef.current",
      ),
    ).toBe(true);
    const reload = screen.slice(
      screen.indexOf("consthandleReload=useCallback("),
      screen.indexOf("consthandleEdit=useCallback("),
    );
    expect(reload.includes("reloadingRef.current=true;try{")).toBe(true);
    expect(reload.includes("finally{reloadingRef.current=false;}")).toBe(true);
  });

  it("shows the held rows over the live ones, and drops them once the text is swapped or saved", () => {
    expect(
      screen.includes("constfileErrors:FileError[]=heldRows??liveRows;"),
    ).toBe(true);
    const apply = screen.slice(
      screen.indexOf("constapplyRemoteFile=useCallback("),
      screen.indexOf("constreloadingRef=useRef("),
    );
    expect(apply.includes("setHeldRows(null);")).toBe(true);
    // A save and a Recreate both put the buffer's text on the server.
    const saved =
      "shaRef.current=newSha;recoveryRef.current.saved(content);setHeldRows(null);";
    expect(screen.split(saved).length - 1).toBe(2);
  });

  it("shares the swap with Reload, so both refresh the same state", () => {
    expect(screen.includes("applyRemoteFile(result.data.getLedgerFile)")).toBe(
      true,
    );
  });

  it("returns to an existing Notifications instead of stacking another (w21/954)", () => {
    expect(
      screen.includes(
        'if(viewErrorsMove(navigation.getState()?.routes)==="dismissTo"){router.dismissTo("/(app)/notifications");}else{router.push("/(app)/notifications");}',
      ),
    ).toBe(true);
    expect(screen.includes('router.navigate("/(app)/notifications")')).toBe(
      false,
    );
  });
});

describe("remoteReadOutcome", () => {
  const read = {
    remoteSha: "new",
    bufferSha: "old",
    unsaved: false,
    busy: false,
  };

  it("swaps a moved file in when nothing is unsaved", () => {
    expect(remoteReadOutcome(read)).toBe("swap");
  });

  it("keeps unsaved edits when the file moved under them", () => {
    expect(remoteReadOutcome({ ...read, unsaved: true })).toBe("hold");
  });

  it("finds the buffer current when the sha has not moved", () => {
    expect(remoteReadOutcome({ ...read, remoteSha: "old" })).toBe("current");
    expect(
      remoteReadOutcome({ ...read, remoteSha: "old", unsaved: true }),
    ).toBe("current");
  });

  it("waits while a save, Overwrite or Reload runs, or when no file came back", () => {
    expect(remoteReadOutcome({ ...read, busy: true })).toBe("wait");
    expect(remoteReadOutcome({ ...read, remoteSha: null })).toBe("wait");
    expect(remoteReadOutcome({ ...read, remoteSha: undefined })).toBe("wait");
  });
});

describe("the banner rows across a return (w23-routine/397)", () => {
  const at97 = [{ message: "does not balance", lineno: 97 }];
  const at101 = [{ message: "does not balance", lineno: 101 }];
  const loaded = { loaded: true, unsaved: false };

  it("with nothing unsaved, the rows and the text both move to the new file", () => {
    let base = baseRowsAfter(null, at97, loaded);
    // The errors' re-read lands first, then the file's.
    base = baseRowsAfter(base, at101, loaded);
    const outcome = remoteReadOutcome({
      remoteSha: "new",
      bufferSha: "old",
      unsaved: false,
      busy: false,
    });
    expect(outcome).toBe("swap");
    expect(heldRowsAfter(outcome, null, base)).toBe(null);
  });

  it("with edits unsaved, the banner keeps the rows of the text on screen, whichever read lands first", () => {
    let base = baseRowsAfter(null, at97, loaded);
    const editing = { loaded: true, unsaved: true };
    base = baseRowsAfter(base, at97, editing);
    // The errors' re-read lands before the file's.
    base = baseRowsAfter(base, at101, editing);
    expect(base).toBe(at97);
    const outcome = remoteReadOutcome({
      remoteSha: "new",
      bufferSha: "old",
      unsaved: true,
      busy: false,
    });
    expect(outcome).toBe("hold");
    const held = heldRowsAfter(outcome, null, base);
    expect(held).toBe(at97);
    // A later return that finds the file moved again keeps the same rows.
    expect(heldRowsAfter("hold", held, at101)).toBe(at97);
    // A read during a save leaves them; one that finds the buffer current
    // again, or a swap, lets the live rows back.
    expect(heldRowsAfter("wait", held, at101)).toBe(at97);
    expect(heldRowsAfter("current", held, at101)).toBe(null);
    expect(heldRowsAfter("swap", held, at101)).toBe(null);
  });

  it("takes the first rows to arrive even mid-edit, and none before they do", () => {
    const editing = { loaded: true, unsaved: true };
    expect(baseRowsAfter(null, [], { loaded: false, unsaved: false })).toBe(
      null,
    );
    expect(baseRowsAfter(null, at97, editing)).toBe(at97);
  });
});

// w21/954: the stack decides it, not a source string.
describe("viewErrorsMove", () => {
  it("pops to a Notifications screen below the editor", () => {
    expect(
      viewErrorsMove([
        { name: "(tabs)" },
        { name: "notifications" },
        { name: "ledger-file-editor" },
      ]),
    ).toBe("dismissTo");
  });

  it("pushes one when the editor came from Files, or the stack is unknown", () => {
    expect(
      viewErrorsMove([{ name: "(tabs)" }, { name: "ledger-file-editor" }]),
    ).toBe("push");
    expect(viewErrorsMove(undefined)).toBe("push");
  });
});
