import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { AgentMessageList, type AgentUIMessage } from "../agent-message-list";

function streamingMessage(parts: AgentUIMessage["parts"]): AgentUIMessage {
  return { id: "m1", role: "assistant", parts };
}

const toolPart = (toolCallId: string): AgentUIMessage["parts"][number] => ({
  type: "dynamic-tool",
  toolName: "runBqlQuery",
  toolCallId,
  state: "output-available",
  input: {},
  output: {},
});

function renderList(message: AgentUIMessage, isLoading = true) {
  return render(
    <AgentMessageList
      messages={[message]}
      isLoading={isLoading}
      addToolApprovalResponse={() => {}}
    />,
  );
}

describe("AgentMessageList streaming caret", () => {
  it("renders one caret when text is still the trailing block", () => {
    const { container } = renderList(
      streamingMessage([
        { type: "text", text: "I'll analyze your income trends." },
        toolPart("t1"),
        { type: "text", text: "Now a yearly summary:" },
      ]),
    );

    expect(container.querySelectorAll(".animate-pulse")).toHaveLength(1);
  });

  it("renders no caret while a tool block is the trailing block", () => {
    const { container } = renderList(
      streamingMessage([
        { type: "text", text: "I'll analyze your income trends." },
        toolPart("t1"),
      ]),
    );

    expect(container.querySelectorAll(".animate-pulse")).toHaveLength(0);
  });

  it("renders no caret once streaming finishes", () => {
    const { container } = renderList(
      streamingMessage([{ type: "text", text: "Done." }]),
      false,
    );

    expect(container.querySelectorAll(".animate-pulse")).toHaveLength(0);
  });
});

it("reports a refused attempt to copy an assistant reply", async () => {
  const user = userEvent.setup();
  const copy = vi
    .spyOn(navigator.clipboard, "writeText")
    .mockRejectedValue(
      new DOMException("Clipboard write denied", "NotAllowedError"),
    );
  const notify = vi.spyOn(toast, "error").mockReturnValue("copy-refused");
  try {
    renderList(
      streamingMessage([{ type: "text", text: "Reply to copy." }]),
      false,
    );
    await user.click(screen.getByRole("button", { name: "Copy", exact: true }));
    expect(copy).toHaveBeenCalledExactlyOnceWith("Reply to copy.");
    expect(notify).toHaveBeenCalledExactlyOnceWith("Failed to copy");
  } finally {
    copy.mockRestore();
    notify.mockRestore();
  }
});

it("sets the direction of each block in a mixed-language assistant reply", () => {
  const { container } = renderList(
    streamingMessage([
      {
        type: "text",
        text: 'این نتیجه است.\n\nRead Assets:Cash.\n\n```text\ninclude "main.bean"\n```',
      },
    ]),
    false,
  );

  expect(
    [...container.querySelectorAll(".agent-message-markdown :is(p, pre)")].map(
      (block) => [block.textContent, block.getAttribute("dir")],
    ),
  ).toEqual([
    ["این نتیجه است.", "auto"],
    ["Read Assets:Cash.", "auto"],
    ['include "main.bean"', "auto"],
  ]);
});
