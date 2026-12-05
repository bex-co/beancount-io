import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { EditorKeyboardHint } from "../../components/editor-keyboard-hint";
import { useEditorKeyboardExit } from "../use-editor-keyboard-exit";

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));

type Exit = ReturnType<typeof useEditorKeyboardExit>;

function Host({
  enabled = true,
  onExit,
}: {
  enabled?: boolean;
  onExit: (exit: Exit) => void;
}) {
  const exit = useEditorKeyboardExit(enabled);
  onExit(exit);
  return <EditorKeyboardHint id={exit.hintId} shown={exit.tabLeaves} />;
}

/** An editor with Monaco's input, focused. */
function makeEditor() {
  const dom = document.createElement("div");
  const input = document.createElement("div");
  input.className = "native-edit-context";
  dom.append(input);
  return {
    input,
    editor: {
      getDomNode: () => dom,
      hasTextFocus: () => true,
      getContribution: () => null,
    } as never,
  };
}

describe("useEditorKeyboardExit", () => {
  it("describes each editor a page opens, and hands Tab back in each", () => {
    let exit!: Exit;
    render(<Host onExit={(value) => (exit = value)} />);
    // A new file can go back to naming, which closes its editor, and on.
    for (const { editor, input } of [makeEditor(), makeEditor()]) {
      act(() => exit.watchKeys(editor));
      expect(input).toHaveAttribute("aria-describedby", exit.hintId);
      expect(document.getElementById(exit.hintId)).toHaveTextContent(
        "ledgerEditor.leaveEditorHint",
      );
    }
    expect(exit.tabLeaves).toBe(false);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(exit.tabLeaves).toBe(true);
    expect(screen.getByRole("status")).toHaveTextContent(
      "ledgerEditor.tabLeavesEditor",
    );
  });

  it("watches an editor once, however often its mount is reported", () => {
    const renders = vi.fn();
    let exit!: Exit;
    render(
      <Host
        onExit={(value) => {
          exit = value;
          renders();
        }}
      />,
    );
    const onKeyDown = vi.fn();
    const editor = { ...(makeEditor().editor as object), onKeyDown } as never;
    act(() => exit.watchKeys(editor));
    const settled = renders.mock.calls.length;
    act(() => exit.watchKeys(editor));
    expect(renders).toHaveBeenCalledTimes(settled);
    expect(onKeyDown).toHaveBeenCalledTimes(1);
  });

  it("does nothing while the text can only be read", () => {
    let exit!: Exit;
    const view = render(<Host enabled={false} onExit={(v) => (exit = v)} />);
    const { editor, input } = makeEditor();
    act(() => exit.watchKeys(editor));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(exit.tabLeaves).toBe(false);
    expect(input).not.toHaveAttribute("aria-describedby");

    view.rerender(<Host onExit={(v) => (exit = v)} />);
    expect(input).toHaveAttribute("aria-describedby", exit.hintId);
  });
});
