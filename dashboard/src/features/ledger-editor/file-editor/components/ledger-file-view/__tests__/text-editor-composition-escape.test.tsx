import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Escape hands the next Tab back to the page, so the keyboard can leave the
 * editor. During a Monaco composition it cancels the composition instead
 * (w4/291). Monaco's native EditContext host reports that Escape with
 * isComposing=false, so the editor's own composition lifecycle decides.
 */
function makeEditor() {
  const listeners = {
    start: [] as (() => void)[],
    end: [] as (() => void)[],
    key: [] as ((event: { browserEvent: { key: string } }) => void)[],
    blur: [] as (() => void)[],
  };
  let findRevealed = false;
  return {
    listeners,
    setFindRevealed: (value: boolean) => {
      findRevealed = value;
    },
    instance: {
      onDidCompositionStart: vi.fn((listener: () => void) => {
        listeners.start.push(listener);
        return { dispose: vi.fn() };
      }),
      onDidCompositionEnd: vi.fn((listener: () => void) => {
        listeners.end.push(listener);
        return { dispose: vi.fn() };
      }),
      onKeyDown: vi.fn(
        (listener: (event: { browserEvent: { key: string } }) => void) => {
          listeners.key.push(listener);
          return { dispose: vi.fn() };
        },
      ),
      onDidBlurEditorText: vi.fn((listener: () => void) => {
        listeners.blur.push(listener);
        return { dispose: vi.fn() };
      }),
      hasTextFocus: () => true,
      saveViewState: () => null,
      getContribution: () => ({
        getState: () => ({ isRevealed: findRevealed }),
      }),
      layout: vi.fn(),
      revealLine: vi.fn(),
      revealLineInCenter: vi.fn(),
      setPosition: vi.fn(),
      focus: vi.fn(),
      deltaDecorations: vi.fn(() => []),
      onDidScrollChange: vi.fn(),
      getVisibleRanges: vi.fn(() => []),
      getDomNode: vi.fn(() => null),
      getModel: vi.fn(() => ({
        getLineCount: () => 1,
        getLineMaxColumn: () => 1,
      })),
    },
  };
}

const seen = vi.hoisted(() => ({ options: {} as Record<string, unknown> }));
const lastOptions = () => seen.options;

let current = makeEditor();
const monaco = {
  Range: class {},
  editor: { setModelLanguage: vi.fn(), setModelMarkers: vi.fn() },
};

vi.mock("@/common/components/monaco-editor", async () => {
  const { useEffect } = await import("react");
  return {
    MonacoEditor: ({
      onMount,
      options,
    }: {
      onMount: (editor: unknown, monaco: unknown) => void;
      options: Record<string, unknown>;
    }) => {
      seen.options = options;
      // eslint-disable-next-line react-hooks/exhaustive-deps
      useEffect(() => onMount(current.instance, monaco), []);
      return <div data-testid="editor" />;
    },
  };
});
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));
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

const escape = (init: KeyboardEventInit = {}) =>
  fireEvent.keyDown(document.body, { key: "Escape", keyCode: 27, ...init });
const compose = (phase: "start" | "end") =>
  current.listeners[phase].forEach((listener) => listener());
const press = (key: string) =>
  act(() =>
    current.listeners.key.forEach((listener) =>
      listener({ browserEvent: { key } }),
    ),
  );
const tabLeaves = () =>
  screen.queryByText("ledgerEditor.tabLeavesEditor") !== null;

const editor = (props: Partial<ComponentProps<typeof TextEditor>> = {}) => (
  <TextEditor content="" filename="main.bean" {...props} />
);

beforeEach(() => {
  current = makeEditor();
});

describe("TextEditor's keyboard way out", () => {
  it("hands Tab back on Escape until another key is pressed", () => {
    render(editor());
    expect(tabLeaves()).toBe(false);
    expect(lastOptions()).toMatchObject({ tabFocusMode: false });

    escape();
    expect(tabLeaves()).toBe(true);
    expect(lastOptions()).toMatchObject({ tabFocusMode: true });
    // Shift+Tab leaves backwards.
    press("Shift");
    expect(tabLeaves()).toBe(true);

    press("a");
    expect(tabLeaves()).toBe(false);
    expect(lastOptions()).toMatchObject({ tabFocusMode: false });
  });

  it("indents again once focus has left", () => {
    render(editor());
    escape();
    act(() => current.listeners.blur.forEach((listener) => listener()));
    expect(tabLeaves()).toBe(false);
  });
});

describe("TextEditor Escape during composition", () => {
  it("leaves Escape to an active composition even when the key says it is not composing", () => {
    render(editor());

    compose("start");
    escape();
    expect(tabLeaves()).toBe(false);

    compose("end");
    escape();
    expect(tabLeaves()).toBe(true);
  });

  it("also honours the key's own composing flag", () => {
    render(editor());

    escape({ isComposing: true });
    escape({ keyCode: 229 });
    expect(tabLeaves()).toBe(false);
  });

  it("keeps Find's Escape and read-only mode", () => {
    const view = render(editor());
    current.setFindRevealed(true);
    escape();
    expect(tabLeaves()).toBe(false);

    current.setFindRevealed(false);
    view.rerender(editor({ readOnly: true }));
    escape();
    expect(tabLeaves()).toBe(false);
  });

  it("starts a remounted editor outside any composition", () => {
    const first = render(editor());
    compose("start");
    first.unmount();

    current = makeEditor();
    render(editor());
    escape();
    expect(tabLeaves()).toBe(true);
  });
});

/**
 * Monaco's keybinding service handles Escape for its open widgets
 * (suggestions, Go to Line, parameter hints) and stops the event at the
 * editor; only an Escape none of them claimed counts (w4/968).
 */
describe("TextEditor Escape after Monaco's widgets", () => {
  function renderWithWidget() {
    const view = render(editor());
    const surface = view.getByTestId("editor");
    let widgetOpen = false;
    surface.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && widgetOpen) {
        widgetOpen = false;
        event.preventDefault();
        event.stopPropagation();
      }
    });
    return {
      surface,
      openWidget: () => {
        widgetOpen = true;
      },
    };
  }

  it("lets an open widget's Escape only close it", () => {
    const { surface, openWidget } = renderWithWidget();
    openWidget();
    fireEvent.keyDown(surface, { key: "Escape", keyCode: 27 });
    expect(tabLeaves()).toBe(false);

    fireEvent.keyDown(surface, { key: "Escape", keyCode: 27 });
    expect(tabLeaves()).toBe(true);
  });

  it("ignores an Escape another handler already took", () => {
    const { surface } = renderWithWidget();
    surface.addEventListener("keydown", (event) => event.preventDefault());
    fireEvent.keyDown(surface, { key: "Escape", keyCode: 27 });
    expect(tabLeaves()).toBe(false);
  });
});

describe("TextEditor's lock while saving", () => {
  it("refuses typing but keeps the caret, unlike reading", () => {
    const view = render(editor({ locked: true }));
    expect(lastOptions()).toMatchObject({
      readOnly: true,
      domReadOnly: true,
      cursorStyle: "line",
      renderLineHighlight: "all",
    });
    view.rerender(editor({ readOnly: true }));
    expect(lastOptions()).toMatchObject({
      readOnly: true,
      renderLineHighlight: "none",
    });
  });
});

describe("TextEditor's place in the file", () => {
  it("keeps it when the file closes and resumes it when it reopens", () => {
    const place = { cursorState: [], viewState: {}, contributionsState: {} };
    const write = vi.fn();
    const saveViewState = vi.fn(() => place);
    const restoreViewState = vi.fn();
    Object.assign(current.instance, { saveViewState });
    const first = render(editor({ viewState: { read: () => null, write } }));
    first.unmount();
    expect(write).toHaveBeenCalledWith(place);

    current = makeEditor();
    Object.assign(current.instance, { restoreViewState });
    render(
      editor({ viewState: { read: () => place as never, write: vi.fn() } }),
    );
    expect(restoreViewState).toHaveBeenCalledWith(place);
    expect(current.instance.setPosition).not.toHaveBeenCalled();
  });
});
