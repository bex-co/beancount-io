import { act, render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Monaco's own idea of its height, which starts at the 5px it measured when it
// was created, and the box's real height, which it learns by laying out:
// `layout()` measures the box, automatic layout resizes it later.
let layoutHeight = 5;
let boxHeight = 813;
let scrollHeight = 2_500;
let scrollTop = 0;
let editorNode: HTMLDivElement;
const layoutListeners = new Set<() => void>();
const contentSizeListeners = new Set<
  (event: { contentHeightChanged: boolean }) => void
>();
const cursorListeners = new Set<() => void>();
function resize(height: number) {
  if (height === layoutHeight) return;
  layoutHeight = height;
  layoutListeners.forEach((listener) => listener());
}
function growContent(height: number) {
  scrollHeight = height;
  contentSizeListeners.forEach((listener) =>
    listener({ contentHeightChanged: true }),
  );
}
// The height each centring ran at: a line centred in a 5px view sits at the
// top, and a later resize keeps it there.
const centredAt: number[] = [];

const editor = {
  revealLine: vi.fn(() => {
    scrollTop = scrollHeight - layoutHeight;
  }),
  getScrollHeight: () => scrollHeight,
  setScrollTop: vi.fn((top: number) => {
    scrollTop = Math.min(top, scrollHeight - layoutHeight);
  }),
  revealLineInCenter: vi.fn(() => {
    centredAt.push(layoutHeight);
  }),
  setPosition: vi.fn(),
  restoreViewState: vi.fn(),
  focus: vi.fn(),
  layout: vi.fn(() => resize(boxHeight)),
  onDidLayoutChange: vi.fn((listener: () => void) => {
    layoutListeners.add(listener);
    return { dispose: () => layoutListeners.delete(listener) };
  }),
  onDidContentSizeChange: vi.fn(
    (listener: (event: { contentHeightChanged: boolean }) => void) => {
      contentSizeListeners.add(listener);
      return { dispose: () => contentSizeListeners.delete(listener) };
    },
  ),
  onDidChangeCursorPosition: vi.fn((listener: () => void) => {
    cursorListeners.add(listener);
    return { dispose: () => cursorListeners.delete(listener) };
  }),
  getLayoutInfo: () => ({ height: layoutHeight, viewportColumn: 80 }),
  deltaDecorations: vi.fn((_old: string[], next: unknown[]) =>
    next.map((_, index) => `decoration-${index}`),
  ),
  onDidScrollChange: vi.fn(),
  onDidCompositionStart: vi.fn(),
  onDidCompositionEnd: vi.fn(),
  getVisibleRanges: vi.fn(() => []),
  getDomNode: vi.fn(() => editorNode),
  getModel: vi.fn(() => ({
    getLineCount: () => 120,
    getLineMaxColumn: () => 1,
  })),
};

const monaco = {
  Range: class {
    constructor(..._args: number[]) {}
  },
  editor: { setModelLanguage: vi.fn(), setModelMarkers: vi.fn() },
};

vi.mock("@/common/components/monaco-editor", async () => {
  const { useEffect, useRef } = await import("react");
  return {
    MonacoEditor: ({
      onMount,
    }: {
      onMount: (editor: unknown, monaco: unknown) => void;
    }) => {
      // Like the library, hand the editor over once, when it is created.
      const mounted = useRef(false);
      useEffect(() => {
        if (mounted.current) return;
        mounted.current = true;
        onMount(editor, monaco);
      }, [onMount]);
      return null;
    },
  };
});

vi.mock("@/common/providers/theme-provider", () => ({
  useIsDarkTheme: () => false,
}));
vi.mock("@/common/lib/editor/monaco-beancount-language-vscode", () => ({
  registerBeancountLanguage: vi.fn(),
}));
vi.mock("@/common/lib/editor/monaco-beancount-actions", () => ({
  registerEditorShortcuts: vi.fn(),
}));

import { TextEditor } from "../text-editor";

describe("TextEditor initial scroll", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    layoutHeight = 5;
    boxHeight = 813;
    scrollHeight = 2_500;
    scrollTop = 0;
    editorNode = document.createElement("div");
    layoutListeners.clear();
    contentSizeListeners.clear();
    cursorListeners.clear();
    centredAt.length = 0;
  });

  it.each(["main.bean", "accounts.beancount"])(
    "opens the ledger %s at its latest line",
    (filename) => {
      render(<TextEditor content="" filename={filename} readOnly />);
      expect(editor.revealLine).toHaveBeenCalledWith(120);
    },
  );

  it("keeps the last line visible after the read-only file wraps again", async () => {
    render(<TextEditor content="" filename="main.bean" readOnly />);
    expect(scrollTop).toBe(1_687);

    act(() => growContent(3_100));
    await waitFor(() => expect(scrollTop).toBe(2_287));
    expect(editor.focus).not.toHaveBeenCalled();

    act(() => resize(700));
    await waitFor(() => expect(scrollTop).toBe(2_400));
  });

  it.each(["wheel", "cursor"])(
    "lets the reader move away from the last line with %s",
    async (interaction) => {
      render(<TextEditor content="" filename="main.bean" readOnly />);

      act(() => {
        growContent(3_100);
        if (interaction === "wheel")
          editorNode.dispatchEvent(new Event("wheel"));
        else cursorListeners.forEach((listener) => listener());
        scrollTop = 1_000;
      });
      await act(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          ),
      );
      expect(scrollTop).toBe(1_000);
    },
  );

  it("keeps the saved view when the file wraps again", async () => {
    const saved = {
      cursorState: [],
      viewState: {
        scrollLeft: 0,
        firstPosition: { lineNumber: 42, column: 1 },
        firstPositionDeltaTop: 0,
      },
      contributionsState: {},
    };
    render(
      <TextEditor
        content=""
        filename="main.bean"
        readOnly
        viewState={{ read: () => saved, write: vi.fn() }}
      />,
    );
    expect(editor.restoreViewState).toHaveBeenCalledWith(saved);
    expect(editor.revealLine).not.toHaveBeenCalled();

    await act(async () => {
      growContent(3_100);
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => resolve()),
      );
    });
    expect(editor.setScrollTop).not.toHaveBeenCalled();
  });

  it.each(["README.md", "importers/config.py", "notes.txt"])(
    "opens %s at line 1",
    (filename) => {
      render(<TextEditor content="" filename={filename} readOnly />);
      expect(editor.revealLine).not.toHaveBeenCalled();
      expect(editor.setPosition).not.toHaveBeenCalled();
    },
  );

  it("centres a deep-linked line in any file", () => {
    render(
      <TextEditor content="" filename="README.md" lineNumber={42} readOnly />,
    );
    expect(editor.revealLineInCenter).toHaveBeenCalledWith(42);
    expect(editor.revealLine).not.toHaveBeenCalled();
  });

  it("centres a linked line in the editor's real height, not the 5px it was created at (w5/1242)", () => {
    render(<TextEditor content="" filename="main.bean" lineNumber={500} />);
    expect(editor.revealLineInCenter).toHaveBeenCalledWith(500);
    expect(centredAt.at(-1)).toBe(813);
  });

  it("centres the line again when the box only gets its height after the editor mounts", async () => {
    boxHeight = 5;
    render(<TextEditor content="" filename="main.bean" lineNumber={500} />);
    expect(centredAt).toEqual([5]);

    // Automatic layout resizes the editor before it shows.
    act(() => resize(813));
    expect(editor.revealLineInCenter).toHaveBeenLastCalledWith(500);
    expect(centredAt.at(-1)).toBe(813);

    // Once shown, the reader's view is theirs: a resize leaves it alone.
    await waitFor(() => expect(editor.focus).toHaveBeenCalled());
    const centrings = editor.revealLineInCenter.mock.calls.length;
    act(() => resize(600));
    expect(editor.revealLineInCenter).toHaveBeenCalledTimes(centrings);
  });

  it("shows a newly linked line while the file stays open, and leaves the view on a mode switch", async () => {
    const { rerender } = render(
      <TextEditor content="" filename="main.bean" lineNumber={40} readOnly />,
    );
    await waitFor(() => expect(editor.focus).toHaveBeenCalled());
    vi.clearAllMocks();

    rerender(
      <TextEditor content="" filename="main.bean" lineNumber={60} readOnly />,
    );
    expect(editor.revealLineInCenter).toHaveBeenCalledWith(60);
    expect(editor.setPosition).toHaveBeenCalledWith({
      lineNumber: 60,
      column: 1,
    });
    // The highlight moves from line 40 to line 60.
    expect(editor.deltaDecorations).toHaveBeenCalledWith(
      ["decoration-0"],
      [expect.objectContaining({ options: expect.anything() })],
    );
    vi.clearAllMocks();

    rerender(<TextEditor content="" filename="main.bean" lineNumber={60} />);
    expect(editor.revealLineInCenter).not.toHaveBeenCalled();
    expect(editor.setPosition).not.toHaveBeenCalled();
  });

  it("still focuses a non-ledger file opened for editing", async () => {
    render(<TextEditor content="" filename="README.md" />);
    // Focus waits until the editor is shown, a frame after it is placed.
    await waitFor(() => expect(editor.focus).toHaveBeenCalled());
    expect(editor.revealLine).not.toHaveBeenCalled();
  });
});
