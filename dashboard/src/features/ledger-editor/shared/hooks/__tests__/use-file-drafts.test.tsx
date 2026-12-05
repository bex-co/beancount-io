import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import {
  discardFileDraft,
  discardFileDrafts,
  unsavedFiles,
  useFileDraft,
  useFileViewState,
  useHasFileDraft,
  useUnsavedFiles,
  type FileDraft,
} from "../use-file-drafts";
import { FilesWorkspaceContext } from "../use-files-workspace";

const LEDGER = "Alice/Books";
const workspace =
  (ledgerId: string) =>
  ({ children }: { children: ReactNode }) => (
    <FilesWorkspaceContext.Provider
      value={{ ledgerId, currentPath: "main.bean", currentType: "file" }}
    >
      {children}
    </FilesWorkspaceContext.Provider>
  );
const draft = (content: string, more: Partial<FileDraft> = {}): FileDraft => ({
  content,
  base: { sha: "s1", content: "" } as FileDraft["base"],
  dirty: true,
  ...more,
});
const open = (path: string, ledgerId = LEDGER) =>
  renderHook(() => useFileDraft(path), { wrapper: workspace(ledgerId) });

afterEach(() => {
  cleanup();
  discardFileDrafts(LEDGER);
  discardFileDrafts("alice/other");
});

describe("file drafts", () => {
  it("outlive the editor that holds one, per file and ledger", () => {
    const card = open("2026/card.bean");
    act(() => card.result.current[1](draft("card text")));
    card.unmount();

    expect(open("2026/card.bean").result.current[0]?.content).toBe("card text");
    expect(open("main.bean").result.current[0]).toBeUndefined();
    expect(
      open("2026/card.bean", "alice/other").result.current[0],
    ).toBeUndefined();
    // Ledger names ignore case; paths do not.
    expect(
      open("2026/card.bean", "alice/books").result.current[0]?.content,
    ).toBe("card text");
    expect(open("2026/Card.bean").result.current[0]).toBeUndefined();
  });

  it("settle a save that lands after its editor closed", () => {
    const card = open("2026/card.bean");
    const [, setDraft] = card.result.current;
    act(() => setDraft(draft("text", { saving: true })));
    card.unmount();
    const reopened = open("2026/card.bean");
    expect(reopened.result.current[0]?.saving).toBe(true);

    act(() =>
      setDraft((current) => (current ? { ...current, saving: false } : null)),
    );
    expect(reopened.result.current[0]?.saving).toBe(false);
  });

  it("mark and list only files with unsaved edits", () => {
    const mark = renderHook(() => useHasFileDraft(LEDGER, "b.bean"));
    const list = renderHook(() => useUnsavedFiles(LEDGER));
    const b = open("b.bean");
    const a = open("a.bean");
    expect(mark.result.current).toBe(false);

    act(() => {
      b.result.current[1](draft("b"));
      a.result.current[1](draft("a"));
    });
    expect(mark.result.current).toBe(true);
    expect(list.result.current).toEqual(["a.bean", "b.bean"]);

    // Saved text waiting for its file to be read again is not an edit.
    act(() => b.result.current[1](draft("b", { dirty: false })));
    expect(mark.result.current).toBe(false);
    expect(list.result.current).toEqual(["a.bean"]);

    act(() => discardFileDraft(LEDGER, "a.bean"));
    expect(unsavedFiles(LEDGER)).toEqual([]);
  });

  it("are dropped for one ledger only", () => {
    const mine = open("main.bean");
    const other = open("main.bean", "alice/other");
    act(() => {
      mine.result.current[1](draft("mine"));
      other.result.current[1](draft("other"));
    });
    act(() => discardFileDrafts(LEDGER));
    expect(mine.result.current[0]).toBeUndefined();
    expect(other.result.current[0]?.content).toBe("other");
  });

  it("last as long as the component outside a Files workspace", () => {
    const first = renderHook(() => useFileDraft("main.bean"));
    act(() => first.result.current[1](draft("text")));
    expect(first.result.current[0]?.content).toBe("text");
    expect(unsavedFiles("")).toEqual([]);
    first.unmount();
    expect(
      renderHook(() => useFileDraft("main.bean")).result.current[0],
    ).toBeUndefined();
  });
});

describe("a file's place", () => {
  const place = { cursorState: [] } as never;

  it("is remembered per file, and nowhere outside a workspace", () => {
    const wrapper = workspace(LEDGER);
    const read = (path: string) =>
      renderHook(() => useFileViewState(path), {
        wrapper,
      }).result.current.read();
    const card = renderHook(() => useFileViewState("card.bean"), { wrapper });
    card.result.current.write(place);
    card.result.current.write(null);
    expect(read("card.bean")).toBe(place);
    expect(read("main.bean")).toBeNull();

    const outside = renderHook(() => useFileViewState("card.bean"));
    outside.result.current.write(place);
    expect(outside.result.current.read()).toBeNull();
  });
});
