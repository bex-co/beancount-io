import { useRef, useState, type RefObject } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MAIN_CONTENT_ID } from "@/common/lib/main-content";
import { AgentChatInput } from "../agent-chat-input";
import type { StagedFile } from "../attachment";

function AgentChatInputHarness({
  initialValue = "",
  disabled = false,
  scrollPaneRef,
}: {
  initialValue?: string;
  disabled?: boolean;
  scrollPaneRef?: RefObject<HTMLDivElement | null>;
}) {
  const [value, setValue] = useState(initialValue);

  return (
    <AgentChatInput
      value={value}
      onValueChange={setValue}
      onSubmit={vi.fn()}
      disabled={disabled}
      placeholder="Ask anything"
      scrollPaneRef={scrollPaneRef}
    />
  );
}

describe("AgentChatInput type-to-focus", () => {
  it("keeps the composer value and placeholder at the base font size", () => {
    render(<AgentChatInputHarness />);

    expect(screen.getByPlaceholderText("Ask anything")).toHaveClass(
      "text-base",
      "md:text-base",
    );
    expect(screen.getByPlaceholderText("Ask anything")).not.toHaveClass(
      "md:text-sm",
    );
  });

  it("grows with its draft and stops at 120px", () => {
    const scrollHeight = vi
      .spyOn(Element.prototype, "scrollHeight", "get")
      .mockImplementation(function (this: Element) {
        return this instanceof HTMLTextAreaElement
          ? 24 * this.value.split("\n").length
          : 0;
      });
    try {
      render(<AgentChatInputHarness />);
      const textarea = screen.getByPlaceholderText("Ask anything");
      expect(textarea.style.height).toBe("24px");

      fireEvent.change(textarea, { target: { value: "a\nb\nc" } });
      expect(textarea.style.height).toBe("72px");

      fireEvent.change(textarea, { target: { value: "a\n".repeat(9) } });
      expect(textarea.style.height).toBe("120px");
    } finally {
      scrollHeight.mockRestore();
    }
  });

  it("autofocuses the composer on mount", () => {
    render(<AgentChatInputHarness />);

    expect(screen.getByPlaceholderText("Ask anything")).toHaveFocus();
  });

  it("keeps focus on the approval card when the composer returns", () => {
    const page = (showComposer: boolean) => (
      <>
        <div role="group" aria-label="Record receipt transaction" tabIndex={-1}>
          Approved
        </div>
        {showComposer && <AgentChatInputHarness />}
      </>
    );
    const { rerender } = render(page(false));
    const card = screen.getByRole("group", {
      name: "Record receipt transaction",
    });
    card.focus();
    rerender(page(true));

    expect(card).toHaveFocus();
  });

  it("does NOT autofocus on coarse-pointer (touch) devices", () => {
    const original = window.matchMedia;
    window.matchMedia = vi.fn().mockReturnValue({
      matches: true,
    }) as unknown as typeof window.matchMedia;
    try {
      render(<AgentChatInputHarness />);
      expect(screen.getByPlaceholderText("Ask anything")).not.toHaveFocus();
    } finally {
      window.matchMedia = original;
    }
  });

  it("focuses the composer and captures typing", async () => {
    const user = userEvent.setup();
    render(<AgentChatInputHarness />);

    const textarea = screen.getByPlaceholderText("Ask anything");
    expect(textarea).toHaveFocus();

    await user.keyboard("hello");

    expect(textarea).toHaveFocus();
    expect(textarea).toHaveValue("hello");
  });

  it("appends the first typed character to an existing draft", () => {
    render(<AgentChatInputHarness initialValue="existing draft" />);

    const textarea = screen.getByPlaceholderText("Ask anything");
    textarea.blur();
    fireEvent.keyDown(document.body, { key: "!" });

    expect(textarea).toHaveFocus();
    expect(textarea).toHaveValue("existing draft!");
  });

  it("does not steal typing from another editable control", async () => {
    const user = userEvent.setup();
    render(
      <>
        <input aria-label="Another input" />
        <AgentChatInputHarness />
      </>,
    );

    const otherInput = screen.getByLabelText("Another input");
    await user.click(otherInput);
    await user.keyboard("outside");

    expect(otherInput).toHaveValue("outside");
    expect(screen.getByPlaceholderText("Ask anything")).toHaveValue("");
  });

  it("leaves typeahead to a focused menu", () => {
    render(
      <>
        <div role="menu" aria-label="Account menu" tabIndex={-1}>
          <button type="button" role="menuitem">
            Settings
          </button>
        </div>
        <AgentChatInputHarness />
      </>,
    );

    const menu = screen.getByRole("menu", { name: "Account menu" });
    menu.focus();
    expect(fireEvent.keyDown(menu, { key: "s" })).toBe(true);
    expect(menu).toHaveFocus();
    expect(screen.getByPlaceholderText("Ask anything")).toHaveValue("");
  });

  it("leaves Space to the browser when the page has focus", () => {
    render(<AgentChatInputHarness />);

    const textarea = screen.getByPlaceholderText("Ask anything");
    textarea.blur();
    expect(document.body).toHaveFocus();
    expect(fireEvent.keyDown(document.body, { key: " " })).toBe(true);
    expect(document.body).toHaveFocus();
    expect(textarea).toHaveValue("");
  });

  it("focuses the composer from the main content target", () => {
    render(
      <main>
        <div id={MAIN_CONTENT_ID} tabIndex={-1}>
          Page content
        </div>
        <AgentChatInputHarness />
      </main>,
    );

    const content = screen.getByText("Page content");
    content.focus();
    fireEvent.keyDown(content, { key: "q" });

    const textarea = screen.getByPlaceholderText("Ask anything");
    expect(textarea).toHaveFocus();
    expect(textarea).toHaveValue("q");
  });

  it("leaves Space to the scroll pane and starts a draft with a letter", () => {
    function Page() {
      const pane = useRef<HTMLDivElement>(null);
      return (
        <div ref={pane} tabIndex={-1}>
          Conversation
          <AgentChatInputHarness scrollPaneRef={pane} />
        </div>
      );
    }

    render(<Page />);

    const pane = screen.getByText("Conversation");
    const textarea = screen.getByPlaceholderText("Ask anything");
    pane.focus();
    expect(fireEvent.keyDown(pane, { key: " " })).toBe(true);
    expect(pane).toHaveFocus();
    expect(textarea).toHaveValue("");

    fireEvent.keyDown(pane, { key: "q" });
    expect(textarea).toHaveFocus();
    expect(textarea).toHaveValue("q");
  });

  it("ignores shortcuts and disabled composers", () => {
    const { rerender } = render(<AgentChatInputHarness />);
    screen.getByPlaceholderText("Ask anything").blur();

    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    expect(screen.getByPlaceholderText("Ask anything")).toHaveValue("");

    rerender(<AgentChatInputHarness disabled />);
    fireEvent.keyDown(document.body, { key: "x" });
    expect(screen.getByPlaceholderText("Ask anything")).toHaveValue("");
  });

  it("exposes a named Ask submit control even when empty", () => {
    render(<AgentChatInputHarness />);

    const ask = screen.getByRole("button", { name: "Ask" });
    expect(ask).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Attach file" }),
    ).toBeInTheDocument();
  });

  it("keeps the Ask name when the composer has a sendable draft", () => {
    render(<AgentChatInputHarness initialValue="What is double-entry?" />);

    expect(screen.getByRole("button", { name: "Ask" })).toBeEnabled();
  });

  it("does not submit while an IME composition is confirming Enter", () => {
    const onSubmit = vi.fn();
    render(
      <AgentChatInput
        value="How do I record "
        onValueChange={vi.fn()}
        onSubmit={onSubmit}
        placeholder="Ask anything"
      />,
    );

    fireEvent.keyDown(screen.getByPlaceholderText("Ask anything"), {
      key: "Enter",
      shiftKey: false,
      isComposing: true,
    });

    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("submits on ordinary Enter after composition has finished", () => {
    const onSubmit = vi.fn();
    render(
      <AgentChatInput
        value="How do I record 记账"
        onValueChange={vi.fn()}
        onSubmit={onSubmit}
        placeholder="Ask anything"
      />,
    );

    fireEvent.keyDown(screen.getByPlaceholderText("Ask anything"), {
      key: "Enter",
      shiftKey: false,
      isComposing: false,
    });

    expect(onSubmit).toHaveBeenCalledOnce();
  });

  it("shows a Stop control while disabled and invokes onStop", async () => {
    const user = userEvent.setup();
    const onStop = vi.fn();
    render(
      <AgentChatInput
        value=""
        onValueChange={vi.fn()}
        onSubmit={vi.fn()}
        onStop={onStop}
        disabled
        placeholder="Ask anything"
      />,
    );

    const stop = screen.getByRole("button", { name: /^stop$/i });
    expect(
      screen.queryByRole("button", { name: /^ask$/i }),
    ).not.toBeInTheDocument();
    await user.click(stop);
    expect(onStop).toHaveBeenCalledOnce();
  });
});

describe("AgentChatInput attachment chips", () => {
  const chip = (name: string, extra: Partial<StagedFile>): StagedFile => ({
    id: name,
    file: new File(["x"], name, { type: "text/csv" }),
    uploading: false,
    ...extra,
  });

  it("offers Try Again for a failed upload but not for a file refused as too large", () => {
    render(
      <AgentChatInput
        value=""
        onValueChange={vi.fn()}
        onSubmit={vi.fn()}
        onRetryFile={vi.fn()}
        onRemoveFile={vi.fn()}
        stagedFiles={[
          chip("dropped.csv", { error: "Connection problem" }),
          chip("year.csv", {
            error: "Attachments can be up to 20 MB.",
            refused: true,
          }),
        ]}
      />,
    );

    expect(
      screen.getByText(/year\.csv.*Attachments can be up to 20 MB\./, {
        selector: "p",
      }),
    ).toBeVisible();
    const retries = screen.getAllByRole("button", { name: "Try Again" });
    expect(retries).toHaveLength(1);
    expect(retries[0]).toHaveAccessibleDescription(/dropped\.csv/);
    expect(
      screen.getByRole("button", { name: /Remove.*year\.csv/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Ask" })).toBeDisabled();
  });

  it("offers only files the assistant reads", async () => {
    const user = userEvent.setup();
    const onFilesSelected = vi.fn();
    const { container } = render(
      <AgentChatInput
        value=""
        onValueChange={vi.fn()}
        onSubmit={vi.fn()}
        onFilesSelected={onFilesSelected}
      />,
    );
    const picker =
      container.querySelector<HTMLInputElement>('input[type="file"]')!;

    // `upload` drops the files the picker's `accept` leaves out.
    await user.upload(picker, [
      new File(["x"], "may.csv", { type: "text/csv" }),
      new File(["x"], "may.ofx"),
      new File(["x"], "may.qfx"),
      new File(["x"], "may.pdf", { type: "application/pdf" }),
      new File(["x"], "receipt.jpg", { type: "image/jpeg" }),
      new File(["x"], "may.xls", { type: "application/vnd.ms-excel" }),
      new File(["x"], "may.xlsx"),
      new File(["x"], "receipt.heic", { type: "image/heic" }),
    ]);

    const [files] = onFilesSelected.mock.calls[0] as [File[]];
    expect(files.map(({ name }) => name)).toEqual([
      "may.csv",
      "may.ofx",
      "may.qfx",
      "may.pdf",
      "receipt.jpg",
    ]);
  });
});
