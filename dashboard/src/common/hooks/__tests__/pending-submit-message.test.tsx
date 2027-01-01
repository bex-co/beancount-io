import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Alert } from "@/common/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/common/components/ui/dialog";
import { usePendingSubmit } from "../use-pending-submit";

/**
 * The message of a failed save stands above the fields, and was out of view on
 * a phone while the focus stayed on the button (w31-routine/786).
 */
type Answer = { saved?: true; message?: string; signedOut?: true };

/** Settles the save that is in flight. */
let answer: (answer: Answer) => Promise<void>;
/** What was scrolled to, and what had the focus then. */
let shown: { message: string; to: unknown; focus: Element | null }[];

function Entry() {
  const form = useForm({ defaultValues: { amount: "12.50" } });
  const [error, setError] = useState<string>();
  const [signedOut, setSignedOut] = useState(false);
  const { submit, pending } = usePendingSubmit(
    form,
    async () => {
      const { saved, ...failure } = await new Promise<Answer>((resolve) => {
        answer = async (value) => act(async () => resolve(value));
      });
      setError(failure.message);
      setSignedOut(Boolean(failure.signedOut));
      return saved;
    },
    undefined,
    () => setError(undefined),
  );
  return (
    <>
      <form onSubmit={submit} aria-label="Entry">
        <fieldset disabled={pending}>
          <Alert>Two of these rows need a look</Alert>
          {error && <Alert variant="destructive">{error}</Alert>}
          <input
            aria-label="Amount"
            {...form.register("amount", { required: true })}
          />
          <button type="submit">Create</button>
        </fieldset>
      </form>
      {signedOut && <Alert>Sign in again</Alert>}
    </>
  );
}

const InDialog = () => (
  <Dialog open>
    <DialogContent>
      <DialogTitle>New Entry</DialogTitle>
      <DialogDescription>An entry</DialogDescription>
      <Entry />
    </DialogContent>
  </Dialog>
);

const create = () => screen.getByRole("button", { name: "Create" });
const amount = () => screen.getByRole("textbox", { name: "Amount" });
const press = async () => {
  await userEvent.click(create());
  await waitFor(() => expect(create()).toBeDisabled());
};
const messages = () => shown.map(({ message }) => message);

beforeEach(() => {
  shown = [];
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (
    this: Element,
    to,
  ) {
    shown.push({
      message: this.textContent,
      to,
      focus: document.activeElement,
    });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the message of a failed save", () => {
  it("is brought into view once the focus is back on the button, for each failure", async () => {
    render(<Entry />);
    await press();
    expect(shown).toEqual([]);
    await answer({ message: "Connection problem" });
    expect(shown).toEqual([
      // "nearest" does not scroll when it is in view already.
      {
        message: "Connection problem",
        to: { block: "nearest" },
        focus: create(),
      },
    ]);
    expect(amount()).toHaveValue("12.50");

    await press();
    await answer({ message: "Connection problem" });
    expect(messages()).toEqual(["Connection problem", "Connection problem"]);
    expect(create()).toHaveFocus();
  });

  it("is also found in the dialog around the form", async () => {
    render(<InDialog />);
    await press();
    await answer({ signedOut: true });
    expect(messages()).toEqual(["Sign in again"]);
    expect(create()).toHaveFocus();
  });

  it("is not looked for after a save, or when a field is refused", async () => {
    render(<Entry />);
    await press();
    await answer({ saved: true });
    await userEvent.clear(amount());
    await userEvent.click(create());
    await waitFor(() => expect(amount()).toHaveFocus());
    expect(shown).toEqual([]);
  });

  it("leaves a user alone who has gone on to something else on the page", async () => {
    render(
      <>
        <Entry />
        <input aria-label="Search" />
      </>,
    );
    await press();
    await userEvent.click(screen.getByRole("textbox", { name: "Search" }));
    await answer({ message: "Connection problem" });
    expect(screen.getByText("Connection problem")).toBeInTheDocument();
    expect(shown).toEqual([]);
  });
});

describe("a phone's keyboard that opens again with the focus", () => {
  const keyboard = new EventTarget();
  const open = () => {
    act(() => void keyboard.dispatchEvent(new Event("resize")));
    act(() => void vi.advanceTimersByTime(1000));
  };
  const fail = async () => {
    vi.stubGlobal("visualViewport", keyboard);
    const view = render(<Entry />);
    await press();
    await answer({ message: "Connection problem" });
    vi.useFakeTimers();
    return view;
  };

  it("does not leave the message covered", async () => {
    await fail();
    open();
    expect(messages()).toEqual(["Connection problem", "Connection problem"]);
  });

  it.each(["pointerdown", "touchstart", "wheel", "keydown"])(
    "does not take the user back to it after a %s",
    async (type) => {
      await fail();
      act(() => void amount().dispatchEvent(new Event(type)));
      open();
      expect(messages()).toEqual(["Connection problem"]);
    },
  );

  it("does nothing once the form is gone or is sent again", async () => {
    const { unmount } = await fail();
    await act(async () => create().click());
    open();
    expect(messages()).toEqual(["Connection problem"]);
    await answer({ message: "Connection problem" });
    unmount();
    open();
    expect(messages()).toEqual(["Connection problem", "Connection problem"]);
  });
});
