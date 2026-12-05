import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { compileAppCss } from "@/test/tailwind";
import { TextFileView } from "../text-file-view";

/**
 * Keyboard focus on the read-only source shows on its frame (w4/1053). The
 * viewer hides Monaco's cursor, and the focused input is a 1px edit-context
 * node under the sticky headings, so Tab into the source painted nothing.
 * jsdom cannot paint or run Monaco, so this renders the real view around a
 * stand-in with Monaco's input structure and checks the app stylesheet's
 * rule for the frame; the painted ring was checked in a real browser.
 */
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));
vi.mock("@/common/lib/utils/encode", () => ({
  base64Decode: (value: string) => value,
}));
vi.mock("../../../../shared/components/ledger-file-breadcrumb", () => ({
  default: ({ path }: { path: string }) => <span>{path}</span>,
}));
vi.mock("../../../hooks/use-normalized-line-number", () => ({
  useNormalizedLineNumber: (line?: number) => line,
}));
vi.mock("../../../hooks/use-platform", () => ({ useIsMac: () => true }));
vi.mock("@tanstack/react-router", () => ({
  useBlocker: () => ({ status: "idle" }),
}));
vi.mock("../../non-text-file-views", () => ({
  FileMetadataBar: () => <div data-testid="file-meta" />,
  FileActionButtons: () => null,
}));
// Monaco's keyboard target: an edit-context div inside `.monaco-editor`.
vi.mock("../text-editor", () => ({
  TextEditor: ({ readOnly }: { readOnly?: boolean }) => (
    <div className="monaco-editor">
      <div
        className="native-edit-context"
        role="textbox"
        aria-label="Editor content"
        aria-readonly={readOnly}
        tabIndex={0}
      />
    </div>
  ),
}));

function renderFrame(isEditMode: boolean) {
  const view = render(
    <>
      <button type="button">Outside</button>
      <TextFileView
        filePath="main.bean"
        fileContent={
          {
            content: 'option "title" "Example"\n',
            sha: "abc",
            size: 24,
            path: "main.bean",
          } as never
        }
        onSave={vi.fn().mockResolvedValue(undefined)}
        onDelete={vi.fn()}
        isEditMode={isEditMode}
        onEnterEditMode={vi.fn()}
        onExitEditMode={vi.fn()}
      />
    </>,
  );
  const input = screen.getByRole("textbox", { name: "Editor content" });
  const frame = input.closest('[data-slot="editor-frame"]') as HTMLElement;
  return { view, input, frame };
}

describe("Read-only source focus", () => {
  it("rings the whole frame above the editor while its input has keyboard focus", async () => {
    const { frame } = renderFrame(false);
    expect(frame).toHaveAttribute("data-read-only");

    const css = (await compileAppCss([])).replace(/\s+/g, " ");
    const rule = css.slice(
      css.indexOf('[data-slot="editor-frame"][data-read-only]'),
    );
    // Keyboard focus only, on Monaco's input inside this frame.
    expect(rule).toMatch(
      /^\[data-slot="editor-frame"\]\[data-read-only\]:not\(\[data-pointer-focus\]\):has\( ?\.monaco-editor :is\(textarea, ?\.native-edit-context\):focus-visible ?\)::after/,
    );
    const body = rule.slice(rule.indexOf("{"), rule.indexOf("}"));
    // Over the editor's own layer and across the whole frame, so no edge of
    // the ring is painted over (it once showed as a bar down the left side).
    expect(body).toContain("inset: 0");
    expect(body).toContain("z-index: 20");
    expect(body).toContain("pointer-events: none");
    expect(body).toContain("outline: 2px solid var(--ring)");
    expect(body).toContain("outline-offset: -2px");
  });

  it("does not ring focus a pointer brought in, inside or outside the frame", () => {
    const { frame, input } = renderFrame(false);
    const outside = screen.getByRole("button", { name: "Outside" });

    // A click in the editor.
    fireEvent.pointerDown(input);
    input.focus();
    expect(frame).toHaveAttribute("data-pointer-focus");

    // Leaving clears it; a click elsewhere that moves focus in by code (the
    // error strip's "Line 157") is still a pointer's doing.
    outside.focus();
    expect(frame).not.toHaveAttribute("data-pointer-focus");
    fireEvent.pointerDown(outside);
    input.focus();
    expect(frame).toHaveAttribute("data-pointer-focus");
  });

  it("rings focus the keyboard brought in (Tab, or Enter on Line 157)", () => {
    const { frame, input } = renderFrame(false);
    const outside = screen.getByRole("button", { name: "Outside" });
    fireEvent.pointerDown(outside);
    outside.focus();

    fireEvent.keyDown(outside, { key: "Enter" });
    input.focus();
    expect(frame).not.toHaveAttribute("data-pointer-focus");

    // A modifier alone says nothing about how focus will arrive.
    outside.focus();
    fireEvent.pointerDown(outside);
    fireEvent.keyDown(outside, { key: "Shift" });
    input.focus();
    expect(frame).toHaveAttribute("data-pointer-focus");
  });

  it("leaves the editable source, which shows its cursor, unmarked", () => {
    const { frame } = renderFrame(true);
    expect(frame).not.toHaveAttribute("data-read-only");
  });
});
