import { describe, expect, it } from "vitest";
import {
  isEscapeForEditor,
  isEscapeOwnedByOverlay,
  isMonacoFindWidgetVisible,
} from "../text-editor-utils";

function makeEditor(isRevealed: boolean) {
  return {
    getContribution: () => ({
      getState: () => ({ isRevealed }),
    }),
  };
}

describe("isEscapeForEditor", () => {
  it("is the editor's when Find is closed and focus is in its text", () => {
    expect(isEscapeForEditor(makeEditor(false), document.body)).toBe(true);
  });

  it("is Find's while Monaco Find is revealed", () => {
    expect(isEscapeForEditor(makeEditor(true), document.body)).toBe(false);
    expect(isMonacoFindWidgetVisible(makeEditor(true))).toBe(true);
  });

  it("is the dialog's or menu's when one owns it", () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const input = document.createElement("input");
    dialog.appendChild(input);
    document.body.appendChild(dialog);

    expect(isEscapeOwnedByOverlay(input)).toBe(true);
    expect(isEscapeForEditor(makeEditor(false), input)).toBe(false);

    dialog.remove();
  });
});
