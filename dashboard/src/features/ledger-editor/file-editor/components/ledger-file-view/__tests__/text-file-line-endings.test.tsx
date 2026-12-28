import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { base64Encode } from "@/common/lib/utils/encode";
import { TextFileView } from "../text-file-view";

const monaco = vi.hoisted(() => ({
  canWrite: true,
  /** What the reader makes of the whole text, as the editor shows it. */
  edit: (_change: (text: string) => string) => {},
  /** How often text from outside replaced the editor's, caret and all. */
  replaced: 0,
}));

vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: monaco.canWrite }),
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
vi.mock("../../../../shared/components/ledger-file-breadcrumb", () => ({
  default: ({ path }: { path: string }) => <span>{path}</span>,
}));
// Monaco cannot run in jsdom. This keeps its line-break rules (0.55, checked in
// a browser): every `\r\n`, `\r` and `\n` is a line break, a text has one kind
// throughout, chosen when it is created, and new text from outside takes over
// the kind that is there.
vi.mock("@/common/components/monaco-editor", async () => {
  const { useEffect, useRef } = await import("react");
  const split = (text: string) => text.split(/\r\n|\r|\n/);
  const create = (text: string) => {
    const carriageReturns = text.match(/\r/g)?.length ?? 0;
    return {
      lines: split(text),
      eol: carriageReturns > (split(text).length - 1) / 2 ? "\r\n" : "\n",
    };
  };
  return {
    MonacoEditor: ({
      value,
      onChange,
      onMount,
    }: {
      value: string;
      onChange: (value: string) => void;
      onMount: (editor: unknown, api: unknown) => void;
    }) => {
      const model = useRef(create(value));
      const change = useRef(onChange);
      const mount = useRef(onMount);
      useEffect(() => {
        change.current = onChange;
      });
      useEffect(() => {
        const text = () => model.current.lines.join(model.current.eol);
        monaco.edit = (edit) => {
          model.current.lines = split(edit(model.current.lines.join("\n")));
          change.current(text());
        };
        const noop = () => ({ dispose: () => {} });
        mount.current(
          {
            focus: () => {},
            getDomNode: () => null,
            getValue: text,
            getModel: () => ({
              getLineCount: () => model.current.lines.length,
              getLineMaxColumn: () => 1,
              setEOL: (eol: number) => {
                const next = eol === 1 ? "\r\n" : "\n";
                if (next === model.current.eol) return;
                model.current.eol = next;
                change.current(text());
              },
            }),
            layout: () => {},
            revealLine: () => {},
            setPosition: () => {},
            deltaDecorations: () => [],
            onDidCompositionStart: noop,
            onDidCompositionEnd: noop,
          },
          {
            editor: {
              EndOfLineSequence: { LF: 0, CRLF: 1 },
              setModelMarkers: () => {},
              setModelLanguage: () => {},
            },
          },
        );
      }, []);
      useEffect(() => {
        const { lines, eol } = model.current;
        if (value === lines.join(eol)) return;
        monaco.replaced += 1;
        model.current.lines = split(value);
      }, [value]);
      return <div data-testid="editor" />;
    },
  };
});

type Revision = { content: string; sha: string; size: number };
const revision = (text: string, sha: string): Revision => ({
  content: base64Encode(text),
  sha,
  size: text.length,
});

const LINES = [
  '2026-12-01 * "Shop" "Order 1234"',
  "  Assets:Cash  -5 USD",
  "  Expenses:Food",
  "",
];
const LF = LINES.join("\n");
const CRLF = LINES.join("\r\n");
const MIXED = `${LINES[0]}\r\n${LINES[1]}\n${LINES[2]}\r\n`;
const MOSTLY_LF = `${LINES[0]}\n${LINES[1]}\r\n${LINES[2]}\n`;
const withLoneCr = (text: string) => text.replace("Order 12", "Order 12\r");

const conflict = () =>
  new CombinedGraphQLErrors({
    errors: [{ message: "Conflict", extensions: { code: "CONFLICT" } }],
  });

function open(text: string) {
  const onSave = vi.fn(
    async (content: string, _base: unknown): Promise<unknown> =>
      revision(content, "saved"),
  );
  const onLoadLatest = vi.fn();
  const view = (file: Revision) => (
    <TextFileView
      filePath="main.bean"
      fileContent={file as never}
      onSave={onSave as never}
      onLoadLatest={onLoadLatest}
      isEditMode
      onEnterEditMode={vi.fn()}
      onExitEditMode={vi.fn()}
    />
  );
  const { rerender } = render(view(revision(text, "opened")));
  return {
    onSave,
    onLoadLatest,
    /** The file's own read answers another revision (Out of date → Refresh). */
    refresh: (next: string) => rerender(view(revision(next, "newer"))),
  };
}

const edit = (change: (text: string) => string) =>
  act(() => monaco.edit(change));
const pressSaveKey = () =>
  act(async () => {
    fireEvent.keyDown(document.body, { key: "s", code: "KeyS", ctrlKey: true });
  });
const saveIsOff = () =>
  screen
    .getByRole("button", { name: "Saved" })
    .getAttribute("aria-disabled") === "true";
const warning = () => screen.queryByText(/carriage return inside a line/);

beforeEach(() => {
  monaco.canWrite = true;
  monaco.replaced = 0;
});

describe("a file's line endings in the editor", () => {
  it.each([
    ["\\n", LF],
    ["\\r\\n", CRLF],
    ["both kinds", MIXED],
    ["\\n, and a \\r inside a line", withLoneCr(LF)],
    ["\\r\\n, and a \\r inside a line", withLoneCr(CRLF)],
  ])(
    "has nothing to save when nothing changed or an edit was undone: %s",
    async (_name, text) => {
      const { onSave } = open(text);
      expect(saveIsOff()).toBe(true);
      await pressSaveKey();
      expect(onSave).not.toHaveBeenCalled();

      edit((shown) => `${shown}x`);
      expect(screen.getByRole("button", { name: "Save" })).toBeVisible();
      edit((shown) => shown.slice(0, -1));
      expect(saveIsOff()).toBe(true);
      await pressSaveKey();
      expect(onSave).not.toHaveBeenCalled();
      // Replacing the text would take the caret to the end of the file.
      expect(monaco.replaced).toBe(0);
    },
  );

  it("keeps every \\r\\n of a file through a save", async () => {
    const { onSave } = open(CRLF);
    edit((shown) => shown.replace("-5", "-6"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave.mock.calls[0]![0]).toBe(CRLF.replace("-5", "-6"));
  });

  it("does not take a carriage return inside a line for a Windows line ending", async () => {
    const { onSave } = open("a\rb\rc\rd\n");
    edit((shown) => `${shown}e`);
    await pressSaveKey();
    expect(onSave.mock.calls[0]![0]).toBe("a\nb\nc\nd\ne");
  });

  it.each([
    ["\\r\\n", LF, CRLF],
    ["\\n", CRLF, LF],
  ])(
    "takes over the %s of a newer revision it shows",
    async (_name, opened, newer) => {
      const { onSave, refresh } = open(opened);
      refresh(newer);
      await pressSaveKey();
      expect(onSave).not.toHaveBeenCalled();
      expect(saveIsOff()).toBe(true);
      edit((shown) => shown.replace("-5", "-6"));
      await pressSaveKey();
      expect(onSave.mock.calls[0]![0]).toBe(newer.replace("-5", "-6"));
    },
  );
});

describe("a carriage return inside a line of a file", () => {
  it("is announced from the start, and gone once a save made it a line break", async () => {
    const { onSave } = open(withLoneCr(CRLF));
    expect(warning()).toBeVisible();
    edit((shown) => shown.replace("-5", "-6"));
    expect(warning()).toBeVisible();
    await pressSaveKey();
    expect(onSave.mock.calls[0]![0]).toBe(
      CRLF.replace("-5", "-6").replace("Order 12", "Order 12\r\n"),
    );
    await waitFor(() => expect(warning()).not.toBeInTheDocument());
  });

  it("is announced when it comes with the latest revision after a conflict", async () => {
    const { onSave, onLoadLatest } = open(CRLF);
    expect(warning()).not.toBeInTheDocument();
    onLoadLatest.mockResolvedValue(revision(withLoneCr(MOSTLY_LF), "latest"));
    onSave.mockRejectedValueOnce(conflict());
    edit((shown) => `${shown}x`);
    await pressSaveKey();
    await userEvent.click(
      await screen.findByRole("button", { name: "Load latest" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Replace my edit" }),
    );
    expect(warning()).toBeVisible();
    onSave.mockClear();
    await pressSaveKey();
    expect(onSave).not.toHaveBeenCalled();
  });

  it.each([
    ["Windows line endings", CRLF],
    ["both kinds of line ending", MIXED],
  ])("is not announced for %s", (_name, text) => {
    open(text);
    expect(warning()).not.toBeInTheDocument();
  });

  it("is not announced to someone who cannot save", () => {
    monaco.canWrite = false;
    open(withLoneCr(LF));
    expect(warning()).not.toBeInTheDocument();
  });
});
