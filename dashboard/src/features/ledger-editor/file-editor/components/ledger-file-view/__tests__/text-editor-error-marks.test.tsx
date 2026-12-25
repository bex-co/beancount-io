import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TextEditor } from "../text-editor";

/**
 * Monaco carries marks along with the text. Replacing all of it, as Discard
 * and Load latest do, swept them to the file's end while the error strip
 * still named their line, so they are put back on the lines they name.
 */
const marks = vi.hoisted(() => ({
  squiggles: [] as number[],
  tints: [] as number[],
}));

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
vi.mock("@/common/components/monaco-editor", async () => {
  const { useEffect, useRef } = await import("react");
  return {
    MonacoEditor: ({
      value,
      onChange,
      onMount,
    }: {
      value: string;
      onChange: (value: string) => void;
      onMount: (editor: unknown, monaco: unknown) => void;
    }) => {
      const lines = useRef(0);
      lines.current = value.split("\n").length;
      const typed = useRef(value);
      useEffect(() => {
        const model = {
          getLineCount: () => lines.current,
          getLineMaxColumn: () => 1,
          setEOL: () => {},
        };
        const noop = () => ({ dispose: () => {} });
        onMount(
          {
            getModel: () => model,
            getDomNode: () => null,
            layout: () => {},
            revealLine: () => {},
            setPosition: () => {},
            onDidCompositionStart: noop,
            onDidCompositionEnd: noop,
            deltaDecorations: (
              _old: string[],
              next: { range: { startLineNumber: number } }[],
            ) => {
              marks.tints = next.map((item) => item.range.startLineNumber);
              return [];
            },
          },
          {
            MarkerSeverity: { Error: 8 },
            Range: class {
              constructor(public startLineNumber: number) {}
            },
            editor: {
              EndOfLineSequence: { LF: 0, CRLF: 1 },
              setModelLanguage: () => {},
              setModelMarkers: (
                _model: unknown,
                _owner: string,
                next: { startLineNumber: number }[],
              ) => {
                marks.squiggles = next.map((item) => item.startLineNumber);
              },
            },
          },
        );
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      // New text from outside is swapped in whole, which sweeps every mark
      // to the last line, as Monaco does.
      useEffect(() => {
        if (value === typed.current) return;
        typed.current = value;
        marks.squiggles = marks.squiggles.map(() => lines.current);
        marks.tints = marks.tints.map(() => lines.current);
      }, [value]);
      return (
        <textarea
          aria-label="source"
          value={value}
          onChange={(event) => {
            typed.current = event.target.value;
            onChange(event.target.value);
          }}
        />
      );
    },
  };
});

const SAVED = "one\ntwo\nthree\nfour\nfive\n";
const errors = [{ filename: "main.bean", lineno: 2, message: "Unbalanced" }];

function Editor({ content }: { content: string }) {
  return (
    <TextEditor
      content={content}
      filename="main.bean"
      errors={errors}
      setEditedContent={() => {}}
    />
  );
}

beforeEach(() => {
  marks.squiggles = [];
  marks.tints = [];
});

describe("TextEditor's error marks", () => {
  it("go back to their line when the text is replaced as a whole", () => {
    const view = render(<Editor content={`${SAVED}my edit\n`} />);
    expect(marks).toEqual({ squiggles: [2], tints: [2] });

    view.rerender(<Editor content={SAVED} />);
    expect(marks).toEqual({ squiggles: [2], tints: [2] });
  });

  it("are left to move with their line while the reader types", () => {
    const view = render(<Editor content={SAVED} />);
    const typed = `new line\n${SAVED}`;
    fireEvent.change(screen.getByLabelText("source"), {
      target: { value: typed },
    });
    // Monaco has moved both with the line they mark.
    marks.squiggles = [3];
    marks.tints = [3];
    view.rerender(<Editor content={typed} />);
    expect(marks).toEqual({ squiggles: [3], tints: [3] });
  });
});
