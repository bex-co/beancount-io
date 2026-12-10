import { act, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { compileAppCss, parseRules } from "@/test/tailwind";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "../alert-dialog";

function renderConfirmation() {
  render(
    <AlertDialog open>
      <AlertDialogContent>
        <AlertDialogTitle>Make this ledger public?</AlertDialogTitle>
        <AlertDialogDescription>
          Anyone with the link can see this ledger.
        </AlertDialogDescription>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction>Make public</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>,
  );
}

describe("AlertDialog in a short viewport", () => {
  it("bounds the rendered confirmation and allows scrolling its contents", async () => {
    renderConfirmation();
    const dialog = screen.getByRole("alertdialog", {
      name: "Make this ledger public?",
    });
    const classes = [...dialog.classList];
    const rules = parseRules(await compileAppCss(classes));
    const declarations = classes.map((name) => rules.get(name)).join("\n");

    expect(declarations).toMatch(/max-height:\s*90d?vh/);
    expect(declarations).toMatch(/overflow-y:\s*auto/);
  });

  it("reveals the focused control when the confirmation overflows", () => {
    renderConfirmation();
    const dialog = screen.getByRole("alertdialog");
    const cancel = screen.getByRole("button", { name: "Cancel" });
    const confirm = screen.getByRole("button", { name: "Make public" });
    const reveal = vi.fn();
    cancel.scrollIntoView = reveal;
    confirm.scrollIntoView = vi.fn();
    const contentHeight = vi.spyOn(dialog, "scrollHeight", "get");
    vi.spyOn(dialog, "clientHeight", "get").mockReturnValue(230);

    expect(cancel).toHaveFocus();
    contentHeight.mockReturnValue(390);
    act(() => {
      confirm.focus();
      cancel.focus({ preventScroll: true });
    });
    expect(reveal).toHaveBeenCalledExactlyOnceWith({
      block: "nearest",
      inline: "nearest",
    });

    reveal.mockClear();
    contentHeight.mockReturnValue(230);
    act(() => {
      confirm.focus();
      cancel.focus({ preventScroll: true });
    });
    expect(reveal).not.toHaveBeenCalled();
  });
});
