import type { ReactElement } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compileAppCss } from "@/test/tailwind";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../alert-dialog";
import { Dialog, DialogContent, DialogTitle } from "../dialog";
import { Sheet, SheetContent, SheetTitle } from "../sheet";
import { Toaster } from "../sonner";

/**
 * w31-routine/706. A message that stays covered the last controls of a page,
 * a dialog and a sheet, hid the message of the action before it, and could not
 * be closed with the keyboard, or at all while a dialog was open.
 */

const root = document.documentElement;
/** sonner has shown, or removed, each toast. In steps, since one long act()
 * would hold back what the toaster renders. */
async function settle() {
  for (let step = 0; step < 15; step++)
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
}

const shown = () => [
  ...document.querySelectorAll<HTMLElement>(
    "[data-sonner-toast][data-visible=true]",
  ),
];
/** What can be read without a pointer over it. */
const readable = () =>
  shown()
    .filter(({ dataset }) => [dataset.expanded, dataset.front].includes("true"))
    .map((item) => item.querySelector("[data-title]")?.textContent);
const closeButton = () =>
  screen.queryByRole("button", { name: "Close message" });

async function raise(message: string, options?: { duration: number }) {
  act(
    () =>
      void toast.error(message, {
        ...options,
        action: { label: "Try Again", onClick: () => {} },
      }),
  );
  await settle();
}
const raiseStaying = (message = "Connection problem") =>
  raise(message, { duration: Infinity });

beforeEach(() => {
  // sonner follows the system colour scheme through matchMedia.
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener: vi.fn() })),
  );
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(50);
  // jsdom has none; sonner calls it on each press.
  HTMLElement.prototype.setPointerCapture = vi.fn();
});
afterEach(async () => {
  act(() => void toast.dismiss());
  await settle();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("a message that stays", () => {
  it("is read together with the action's own, and a third waits", async () => {
    render(<Toaster />);
    await raise("Subscription canceled");
    await raiseStaying();
    expect(readable()).toEqual(["Connection problem", "Subscription canceled"]);
    await raise("SSH key deleted");
    expect(readable()).toEqual(["SSH key deleted", "Connection problem"]);
  });

  it("tells the page how high the messages are, until it closes", async () => {
    render(<Toaster />);
    await raiseStaying();
    // The message, and 14px above it.
    expect(root.style.getPropertyValue("--toast-space")).toBe("64px");
    await raise("SSH key deleted");
    expect(root.style.getPropertyValue("--toast-space")).toBe("128px");

    fireEvent.click(
      screen.getAllByRole("button", { name: "Close message" }).at(-1)!,
    );
    await settle();
    expect(readable()).toEqual(["SSH key deleted"]);
    expect(root).not.toHaveAttribute("data-toast-stays");
    expect(root.style.getPropertyValue("--toast-space")).toBe("");
  });
});

it("ends each page above it", () => {
  // The shells that hold the app's pages, each with its own scroll pane.
  const shells = import.meta.glob<string>(
    ["/src/common/components/**/*.tsx", "/src/features/**/*layout.tsx"],
    { query: "?raw", import: "default", eager: true },
  );
  const panes = Object.entries(shells).filter(
    ([, source]) =>
      source.includes("--visual-viewport-height") &&
      source.includes("overflow-auto"),
  );
  expect(panes).toHaveLength(3);
  for (const [path, source] of panes)
    expect(source, path).toMatch(/:(?:pb|h)-\(--toast-space\)/);
});

it("leaves messages that close by themselves as they were", async () => {
  render(<Toaster />);
  await raise("SSH key deleted");
  expect(closeButton()).toBeNull();
  await raise("Bank connected");
  await raise("Saved");
  expect(shown()).toHaveLength(3);
  expect(shown().map(({ dataset }) => dataset.expanded)).toEqual(
    Array(3).fill("false"),
  );
  expect(root).not.toHaveAttribute("data-toast-stays");
});

const onOpenChange = vi.fn();
const OVERLAYS: Record<string, (className?: string) => ReactElement> = {
  dialog: (className) => (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className={className} aria-describedby={undefined}>
        <DialogTitle>Token</DialogTitle>
        <input aria-label="Token name" />
      </DialogContent>
    </Dialog>
  ),
  sheet: (className) => (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent className={className} aria-describedby={undefined}>
        <SheetTitle>Token</SheetTitle>
        <input aria-label="Token name" />
      </SheetContent>
    </Sheet>
  ),
  "alert dialog": (className) => (
    <AlertDialog open onOpenChange={onOpenChange}>
      <AlertDialogContent className={className}>
        <AlertDialogTitle>Token</AlertDialogTitle>
        <AlertDialogDescription>Revoke it?</AlertDialogDescription>
        <input aria-label="Token name" />
        <AlertDialogCancel>Close</AlertDialogCancel>
      </AlertDialogContent>
    </AlertDialog>
  ),
};

describe.each(Object.keys(OVERLAYS))("a message over the %s", (name) => {
  /** With the message on screen before it opens, as after a failed Refresh. */
  async function open() {
    onOpenChange.mockClear();
    const page = (overlay?: ReactElement) => (
      <>
        <button type="button">Page</button>
        <Toaster />
        {overlay}
      </>
    );
    const { rerender } = render(page());
    await raiseStaying();
    rerender(page(OVERLAYS[name]()));
    await settle();
    const user = userEvent.setup();
    act(() => field().focus());
    return user;
  }
  const field = () => screen.getByRole("textbox", { name: "Token name" });

  it("closes on a press, and not what it lies over", async () => {
    await open();
    // jsdom has no stylesheet to turn the pointer back on over the message.
    expect(closeButton()!.closest("ol")).toHaveClass("pointer-events-auto");
    fireEvent.pointerDown(closeButton()!);
    fireEvent.click(closeButton()!);
    await settle();
    expect(shown()).toHaveLength(0);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("is reached by Tab both ways, and leads back into what it lies over", async () => {
    const user = await open();
    await user.tab();
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    await user.tab();
    expect(closeButton()).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Try Again" })).toHaveFocus();

    act(() => field().focus());
    await user.tab({ shift: true });
    expect(screen.getByRole("button", { name: "Try Again" })).toHaveFocus();
    await user.tab({ shift: true });
    await user.keyboard("{Enter}");
    await settle();
    expect(shown()).toHaveLength(0);
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(document.activeElement?.closest("[role$=dialog]")).not.toBeNull();
  });

  it("closes on Escape first, and then what it lies over", async () => {
    const user = await open();
    await user.tab();
    await user.tab();
    await user.keyboard("{Escape}");
    await settle();
    expect(shown()).toHaveLength(0);
    expect(onOpenChange).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("does not cover its end, also where the caller sets the size", async () => {
    render(OVERLAYS[name]("max-h-[80vh] p-0"));
    const css = await compileAppCss([
      ...document.querySelector("[role$=dialog]")!.classList,
    ]);
    const above = /\[data-toast-stays\][^}]*var\(--toast-space\)/;
    expect(css).toMatch(above);
  });
});
