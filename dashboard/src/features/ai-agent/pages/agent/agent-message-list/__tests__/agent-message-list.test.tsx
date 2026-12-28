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

const finishedQuery = {
  type: "tool-runBqlQuery",
  toolCallId: "finished-query",
  state: "output-available",
  input: { query: "SELECT account" },
  output: { ok: true, result: "Assets:Cash" },
} as const;

const parsedReceipt = {
  type: "tool-parseReceipt",
  toolCallId: "parsed-receipt",
  state: "output-available",
  input: {},
  output: {
    ok: true,
    result: {
      date: null,
      payee: "Fixture store",
      description: "Coffee",
      amount: 6.75,
    },
  },
} as const;

describe("AgentMessageList before the reply has any content", () => {
  // The model's thinking arrives as a reasoning part with no text.
  const thinking = streamingMessage([
    { type: "step-start" },
    { type: "reasoning", text: "", state: "streaming" },
  ]);
  const typing = (container: HTMLElement) =>
    container.querySelectorAll("[data-typing-indicator]");

  it("shows the typing indicator while the model thinks", () => {
    const { container } = renderList(thinking);
    expect(typing(container)).toHaveLength(1);
  });

  it("drops it once text arrives or the reply ends", () => {
    const answered = renderList(
      streamingMessage([
        ...thinking.parts,
        { type: "text", text: "About $4.50." },
      ]),
    );
    expect(typing(answered.container)).toHaveLength(0);
    expect(typing(renderList(thinking, false).container)).toHaveLength(0);
  });
});

describe("AgentMessageList tool activity", () => {
  it("settles unfinished read and approval tools when their reply ends", async () => {
    const user = userEvent.setup();
    const message = streamingMessage([
      {
        type: "tool-runBqlQuery",
        toolCallId: "query",
        state: "input-available",
        input: { query: "SELECT account" },
      },
      {
        type: "tool-editLedgerFiles",
        toolCallId: "edit",
        state: "input-available",
        input: { files: [] },
      },
      {
        type: "tool-insertReceiptTransaction",
        toolCallId: "receipt",
        state: "input-streaming",
      },
    ]);
    const { container, rerender } = renderList(message);
    await user.click(
      screen.getByRole("button", { name: "Checking ledger context" }),
    );
    expect(container.querySelectorAll(".animate-spin")).toHaveLength(4);
    expect(screen.getByText("Preparing changes…")).toBeVisible();
    expect(screen.getByText("Preparing transaction…")).toBeVisible();

    rerender(
      <AgentMessageList
        messages={[message]}
        isLoading={false}
        addToolApprovalResponse={() => {}}
      />,
    );
    expect(container.querySelector(".animate-spin")).toBeNull();
    expect(screen.getByRole("button", { name: "Stopped" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(screen.getAllByText("Stopped", { exact: true })).toHaveLength(4);
    expect(screen.queryByText("Preparing changes…")).toBeNull();

    rerender(
      <AgentMessageList
        messages={[
          message,
          {
            id: "m2",
            role: "assistant",
            parts: [{ type: "text", text: "Another reply" }],
          },
        ]}
        isLoading={true}
        addToolApprovalResponse={() => {}}
      />,
    );
    expect(container.querySelector(".animate-spin")).toBeNull();
    expect(screen.getAllByText("Stopped", { exact: true })).toHaveLength(4);
  });

  it("settles a refused BQL step and shows its reason", async () => {
    const user = userEvent.setup();
    const reason = "Invalid input for tool runBqlQuery: query is required";
    const { container } = renderList(
      streamingMessage([
        {
          type: "tool-runBqlQuery",
          toolCallId: "invalid-query",
          state: "output-error",
          input: undefined,
          errorText: reason,
        },
        finishedQuery,
        parsedReceipt,
        { type: "text", text: "You spent 6.75 USD on coffee." },
      ]),
      false,
    );

    await user.click(screen.getByRole("button", { name: "Used 3 tools" }));
    expect(screen.getByText(reason)).toBeVisible();
    expect(container.querySelector(".lucide-circle-x")).toBeVisible();
    expect(container.querySelector(".animate-spin")).toBeNull();
  });

  it("labels receipt parsing as reading a receipt", async () => {
    const user = userEvent.setup();
    const { container } = renderList(streamingMessage([parsedReceipt]), false);
    await user.click(screen.getByRole("button", { name: /^Used 1 tools?$/u }));

    expect(screen.getByText("Read receipt", { exact: true })).toBeVisible();
    expect(container.querySelector(".lucide-receipt")).toBeVisible();
    expect(screen.queryByText("BQL", { exact: true })).toBeNull();
  });

  it("links the disclosure button to the activity details", async () => {
    const user = userEvent.setup();
    renderList(streamingMessage([finishedQuery]), false);
    const toggle = screen.getByRole("button", {
      name: /^Ran 1 quer(?:y|ies)$/u,
    });

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    const details = document.getElementById(
      toggle.getAttribute("aria-controls")!,
    );
    expect(details).not.toBeVisible();
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(details).toBeVisible();
    expect(screen.getByText("SELECT account")).toBeVisible();
  });
});

describe("AgentMessageList streaming caret", () => {
  it("renders a chart reference as a link while the reply is still arriving", () => {
    const { container } = renderList(
      streamingMessage([
        {
          type: "text",
          text: "Here is the chart.\n\n![Quarterly chart](https://example.com/chart.png)",
        },
      ]),
    );
    expect(screen.getByText("Here is the chart.")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Quarterly chart" }),
    ).toHaveAttribute("href", "https://example.com/chart.png");
    expect(container.querySelector("img, picture, source")).toBeNull();
  });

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

describe("AgentMessageList when the month's AI tokens stop a reply", () => {
  it("ends the reply with when they renew", () => {
    renderList(
      streamingMessage([
        { type: "step-start" },
        finishedQuery,
        {
          type: "data-allowance-used-up",
          data: { blockedUntil: "2027-01-01T00:00:00.000Z" },
        },
      ]),
      false,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "You've used this month's AI tokens. They renew on Jan 1, 2027, 12:00 AM.",
    );
  });

  it("still says they are used up when it cannot read when they renew", () => {
    renderList(
      streamingMessage([
        finishedQuery,
        { type: "data-allowance-used-up", data: { blockedUntil: "soon" } },
      ]),
      false,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      /^You've used this month's AI tokens\.$/u,
    );
  });
});
