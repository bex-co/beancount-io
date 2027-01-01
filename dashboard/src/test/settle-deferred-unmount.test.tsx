import * as Dialog from "@radix-ui/react-dialog";
import { render, screen, waitFor } from "@testing-library/react";
import { toast, Toaster } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { settleDeferredUnmount } from "./settle-deferred-unmount";

/**
 * Radix returns focus from a timer queued by unmount, and sonner removes a
 * closed toast from one that unmounting does not clear, so a test file that
 * ends then leaves the timer pending when Vitest tears jsdom down
 * (see `settle-deferred-unmount.ts`). These cases stage that ordering by hand
 * instead of racing the real teardown.
 */

function ArchiveDialog({ open }: { open: boolean }) {
  return (
    <Dialog.Root open={open}>
      <Dialog.Trigger>Open</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Content aria-describedby={undefined}>
          <Dialog.Title>Archive</Dialog.Title>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

/** What `end` throws from a timer that fires once the file has ended. */
async function uncaughtAfter(end: () => Promise<void>, ms: number) {
  const uncaught: unknown[] = [];
  const record = (error: unknown) => uncaught.push(error);
  process.on("uncaughtException", record);
  try {
    await end();
    await new Promise((resolve) => setTimeout(resolve, ms));
  } finally {
    process.off("uncaughtException", record);
  }
  return uncaught;
}

describe("settleDeferredUnmount", () => {
  it("waits for Radix to hand focus back to the trigger after the dialog closes", async () => {
    const view = render(<ArchiveDialog open />);
    // An open modal hides the trigger from the accessibility tree.
    const trigger = screen.getByText("Open");
    expect(trigger).not.toHaveFocus();

    view.rerender(<ArchiveDialog open={false} />);
    // Radix has only queued the focus return; nothing has happened yet.
    expect(trigger).not.toHaveFocus();

    await settleDeferredUnmount();
    expect(trigger).toHaveFocus();
  });

  it("leaves nothing pending to run once jsdom's CustomEvent is gone", async () => {
    const uncaught = await uncaughtAfter(async () => {
      render(<ArchiveDialog open />).unmount();
      await settleDeferredUnmount();

      // What Vitest's jsdom teardown does: Node's CustomEvent is not a jsdom
      // Event, so dispatching it on a jsdom element throws.
      vi.stubGlobal("CustomEvent", class NotAJsdomEvent {});
    }, 20);

    expect(uncaught).toEqual([]);
  });

  it("leaves no toast to remove once jsdom's window is gone", async () => {
    const { unmount } = render(<Toaster />);
    toast("Saved", { duration: Infinity });
    const saved = await screen.findByText("Saved");
    toast.dismiss();
    await waitFor(() =>
      expect(saved.closest("[data-removed=true]")).not.toBeNull(),
    );

    const uncaught = await uncaughtAfter(async () => {
      unmount();
      await settleDeferredUnmount();
      vi.stubGlobal("window", undefined);
    }, 250);

    expect(uncaught).toEqual([]);
  });
});
