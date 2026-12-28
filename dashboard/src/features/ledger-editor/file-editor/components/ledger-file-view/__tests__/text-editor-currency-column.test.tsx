import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { BeancountSuggestions } from "@/common/lib/editor/monaco-beancount-completion";
import { TextEditor } from "../text-editor";

/**
 * ⌘D aligns amounts at the ledger's `currency-column` (Fava's option), read
 * when pressed, not Fava's default 61 (w5/1262).
 */
const editor = vi.hoisted(() => ({
  lines: [] as string[],
  commands: new Map<number, () => void>(),
  edited: "",
}));

const KEY_MOD = { CtrlCmd: 2048, Alt: 512 };
const KEY_CODE = { KeyD: 34, Slash: 85, BracketLeft: 87, BracketRight: 88 };

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));
vi.mock("@/common/providers/theme-provider", () => ({
  useIsDarkTheme: () => false,
}));
vi.mock("@/common/lib/editor/monaco-beancount-language-vscode", () => ({
  registerBeancountLanguage: vi.fn(),
}));
vi.mock("@/common/components/monaco-editor", async () => {
  const { useEffect } = await import("react");
  return {
    MonacoEditor: ({
      onMount,
    }: {
      onMount: (editor: unknown, monaco: unknown) => void;
    }) => {
      useEffect(() => {
        const model = {
          getLineCount: () => editor.lines.length,
          getEOL: () => "\n",
          getLineContent: (line: number) => editor.lines[line - 1],
          getLineMaxColumn: (line: number) => editor.lines[line - 1].length + 1,
          getValue: () => editor.lines.join("\n"),
          getFullModelRange: () => ({}),
        };
        const noop = () => ({ dispose: () => {} });
        onMount(
          {
            getModel: () => model,
            getSelections: () => null,
            getDomNode: () => null,
            layout: () => {},
            revealLine: () => {},
            setPosition: () => {},
            onDidCompositionStart: noop,
            onDidCompositionEnd: noop,
            deltaDecorations: () => [],
            addCommand: (keys: number, run: () => void) => {
              editor.commands.set(keys, run);
            },
            pushUndoStop: () => {},
            executeEdits: (_source: string, edits: { text: string }[]) => {
              editor.edited = edits[0].text;
            },
          },
          {
            KeyMod: KEY_MOD,
            KeyCode: KEY_CODE,
            MarkerSeverity: { Error: 8 },
            Range: class {},
            editor: { setModelLanguage: () => {}, setModelMarkers: () => {} },
          },
        );
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, []);
      return null;
    },
  };
});

function ledger(currencyColumn: number | undefined): BeancountSuggestions {
  return {
    load: async () => [],
    today: () => "2026-12-07",
    currencyColumn: () => currencyColumn,
    newTransactionLabel: "New Transaction",
  };
}

function alignWithShortcut() {
  editor.commands.get(KEY_MOD.CtrlCmd | KEY_CODE.KeyD)!();
  return editor.edited.indexOf("USD") + 1;
}

describe("TextEditor's Align Amounts shortcut", () => {
  it("puts currencies at the ledger's currency column, as it is when pressed", () => {
    editor.lines = ["  Assets:Bank:Checking  3000.00 USD"];
    const view = render(
      <TextEditor
        content={editor.lines.join("\n")}
        filename="main.bean"
        suggestions={ledger(50)}
      />,
    );
    expect(alignWithShortcut()).toBe(50);

    // A refreshed option applies without remounting the editor.
    view.rerender(
      <TextEditor
        content={editor.lines.join("\n")}
        filename="main.bean"
        suggestions={ledger(40)}
      />,
    );
    expect(alignWithShortcut()).toBe(40);

    view.rerender(
      <TextEditor
        content={editor.lines.join("\n")}
        filename="main.bean"
        suggestions={ledger(undefined)}
      />,
    );
    expect(alignWithShortcut()).toBe(61);
  });
});
