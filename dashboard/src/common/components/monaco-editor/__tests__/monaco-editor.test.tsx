/**
 * The read-only integration, against a stand-in that behaves like Monaco.
 *
 * Monaco cannot run in JSDOM, and FINDINGS is explicit that a mock which
 * merely echoes options proves nothing. So the double here reproduces the
 * parts of Monaco this integration actually depends on: the two input
 * surfaces it builds (`.native-edit-context` or `textarea.inputarea`), the
 * `readOnly` option lookup, and the configuration/dispose events. The real
 * accessibility state is proved separately in a browser, and that evidence is
 * recorded on the task — these cases pin the logic that browser run exercises.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, cleanup, screen } from "@testing-library/react";
import { MonacoEditor } from "..";

type Listener = () => void;

const READ_ONLY_OPTION = 104;

/** A Monaco-shaped editor over a DOM built the way Monaco builds it. */
function fakeEditor(surface: "editContext" | "textarea", readOnly: boolean) {
  const dom = document.createElement("div");
  dom.className = "monaco-editor";
  const input =
    surface === "editContext"
      ? Object.assign(document.createElement("div"), {
          className: "native-edit-context",
        })
      : Object.assign(document.createElement("textarea"), {
          className: "inputarea",
        });
  // Monaco's own attributes on the native surface — note no aria-readonly.
  input.setAttribute("role", "textbox");
  input.setAttribute("aria-multiline", "true");
  dom.appendChild(input);

  const configListeners: Listener[] = [];
  const disposeListeners: Listener[] = [];
  let disposed = false;
  const state = { readOnly };

  return {
    input,
    state,
    disposed: () => disposed,
    fireConfigChange() {
      configListeners.forEach((listener) => listener());
    },
    fireDispose() {
      disposeListeners.forEach((listener) => listener());
    },
    editor: {
      getDomNode: () => dom,
      getOption: (option: number) =>
        option === READ_ONLY_OPTION ? state.readOnly : undefined,
      onDidChangeConfiguration: (listener: Listener) => {
        configListeners.push(listener);
        return {
          dispose: () => {
            disposed = true;
          },
        };
      },
      onDidLayoutChange: () => ({ dispose: vi.fn() }),
      // No model: RTL isolation (rtl-isolation.test.ts) has nothing to mark.
      getModel: () => null,
      createDecorationsCollection: () => ({ set: vi.fn(), clear: vi.fn() }),
      onDidChangeModelContent: () => ({ dispose: vi.fn() }),
      onDidChangeModel: () => ({ dispose: vi.fn() }),
      onDidDispose: (listener: Listener) => {
        disposeListeners.push(listener);
      },
    },
    monaco: { editor: { EditorOption: { readOnly: READ_ONLY_OPTION } } },
  };
}

let current: ReturnType<typeof fakeEditor>;
let seenOptions: Record<string, unknown> | undefined;

vi.mock("@monaco-editor/react", () => ({
  loader: {
    init: () => Object.assign(Promise.resolve(), { cancel: vi.fn() }),
  },
  default: ({
    options,
    onMount,
    wrapperProps,
  }: {
    options?: Record<string, unknown>;
    onMount?: (editor: unknown, monaco: unknown) => void;
    wrapperProps?: React.ComponentPropsWithoutRef<"section">;
  }) => {
    seenOptions = options;
    onMount?.(current.editor, current.monaco);
    return <section {...wrapperProps} data-testid="editor" />;
  },
}));

vi.mock("@tanstack/react-router", () => ({
  ClientOnly: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

async function renderReady(element: React.ReactElement) {
  render(element);
  await screen.findByTestId("editor");
}

beforeEach(() => {
  cleanup();
  seenOptions = undefined;
});

describe("source direction inside a Persian page", () => {
  const source = (
    <main dir="rtl" lang="fa">
      <MonacoEditor
        ariaLabel="Ledger source"
        loading="Loading ledger source"
        wrapperProps={{ id: "ledger-source", dir: "rtl" }}
      />
    </main>
  );

  it("sets the loading wrapper to left-to-right", () => {
    current = fakeEditor("textarea", false);
    render(source);

    const wrapper = screen
      .getByText("Loading ledger source")
      .closest("section");
    expect(wrapper).toHaveAttribute("id", "ledger-source");
    expect(wrapper).toHaveAttribute("dir", "ltr");
  });

  it("sets the mounted editor to left-to-right within the RTL page", async () => {
    current = fakeEditor("textarea", false);
    await renderReady(source);

    const wrapper = screen.getByTestId("editor");
    expect(wrapper).toHaveAttribute("id", "ledger-source");
    expect(wrapper).toHaveAttribute("dir", "ltr");
    expect(wrapper).toHaveAttribute("translate", "no");
    expect(wrapper.closest("main")).toHaveAttribute("dir", "rtl");
  });
});

describe("read-only state on Monaco's input surface", () => {
  it.each(["editContext", "textarea"] as const)(
    "marks a read-only %s surface as read-only",
    async (surface) => {
      current = fakeEditor(surface, true);
      await renderReady(
        <MonacoEditor ariaLabel="Ledger source" options={{ readOnly: true }} />,
      );
      // Monaco never sets this itself on the native surface — that is the bug.
      expect(current.input.getAttribute("aria-readonly")).toBe("true");
    },
  );

  it.each(["editContext", "textarea"] as const)(
    "leaves an editable %s surface editable",
    async (surface) => {
      current = fakeEditor(surface, false);
      await renderReady(
        <MonacoEditor
          ariaLabel="Ledger source"
          options={{ readOnly: false }}
        />,
      );
      expect(current.input.getAttribute("aria-readonly")).toBe("false");
    },
  );

  it("follows a reader-to-writer transition", async () => {
    current = fakeEditor("editContext", true);
    await renderReady(
      <MonacoEditor ariaLabel="Ledger source" options={{ readOnly: true }} />,
    );
    expect(current.input.getAttribute("aria-readonly")).toBe("true");

    // The view switches to edit mode under the reader.
    current.state.readOnly = false;
    current.fireConfigChange();
    expect(current.input.getAttribute("aria-readonly")).toBe("false");

    current.state.readOnly = true;
    current.fireConfigChange();
    expect(current.input.getAttribute("aria-readonly")).toBe("true");
  });

  it("stops listening once the editor goes away", async () => {
    current = fakeEditor("editContext", true);
    await renderReady(
      <MonacoEditor ariaLabel="Ledger source" options={{ readOnly: true }} />,
    );
    expect(current.disposed()).toBe(false);
    current.fireDispose();
    expect(current.disposed()).toBe(true);
  });

  it("leaves Monaco's own attributes alone", async () => {
    current = fakeEditor("editContext", true);
    await renderReady(
      <MonacoEditor ariaLabel="Ledger source" options={{ readOnly: true }} />,
    );
    expect(current.input.getAttribute("role")).toBe("textbox");
    expect(current.input.getAttribute("aria-multiline")).toBe("true");
  });
});

describe("domReadOnly policy", () => {
  it("gives a read-only editor a read-only DOM", async () => {
    current = fakeEditor("textarea", true);
    await renderReady(
      <MonacoEditor ariaLabel="Ledger source" options={{ readOnly: true }} />,
    );
    expect(seenOptions).toMatchObject({ readOnly: true, domReadOnly: true });
  });

  it("does not make an editable editor DOM-read-only", async () => {
    current = fakeEditor("textarea", false);
    await renderReady(
      <MonacoEditor ariaLabel="Ledger source" options={{ readOnly: false }} />,
    );
    expect(seenOptions).toMatchObject({ readOnly: false, domReadOnly: false });
  });

  it("respects a caller that sets the two apart on purpose", async () => {
    current = fakeEditor("textarea", true);
    await renderReady(
      <MonacoEditor
        ariaLabel="Ledger source"
        options={{ readOnly: true, domReadOnly: false }}
      />,
    );
    expect(seenOptions).toMatchObject({ readOnly: true, domReadOnly: false });
  });

  it("leaves an editor that never mentions readOnly untouched", async () => {
    current = fakeEditor("textarea", false);
    await renderReady(
      <MonacoEditor
        ariaLabel="Ledger source"
        options={{ minimap: { enabled: false } }}
      />,
    );
    expect(seenOptions).not.toHaveProperty("domReadOnly");
  });
});

describe("wiring", () => {
  it("passes the caller's accessible name to Monaco and updates it on rename", async () => {
    current = fakeEditor("textarea", false);
    const view = render(<MonacoEditor ariaLabel="Inhalt von main.bean" />);
    await screen.findByTestId("editor");
    expect(seenOptions).toHaveProperty("ariaLabel", "Inhalt von main.bean");

    view.rerender(<MonacoEditor ariaLabel="Inhalt von books/2026.bean" />);
    expect(seenOptions).toHaveProperty(
      "ariaLabel",
      "Inhalt von books/2026.bean",
    );
  });

  it("still calls the consumer's own onMount", async () => {
    current = fakeEditor("editContext", true);
    const onMount = vi.fn();
    await renderReady(
      <MonacoEditor
        ariaLabel="Ledger source"
        options={{ readOnly: true }}
        onMount={onMount}
      />,
    );
    expect(onMount).toHaveBeenCalledWith(current.editor, current.monaco);
    // And the read-only state was applied regardless.
    expect(current.input.getAttribute("aria-readonly")).toBe("true");
  });
});
