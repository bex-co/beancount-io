/**
 * A turn that ends before its answer is finished (output cap, refusal, out of
 * steps) arrives as an ordinary finished stream; only `finishReason` tells.
 * The page says so until the next question.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ChatOnFinishCallback, UIMessage } from "ai";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { AgentPageImpl } from "../page";

type OnFinish = ChatOnFinishCallback<UIMessage>;
const chat = vi.hoisted(() => ({ onFinish: undefined as unknown }));

vi.mock("@tanstack/react-router", () => ({
  // The page guards unsaved input with a router blocker (w3-routine/675).
  useBlocker: () => ({ status: "idle" }),
  useLocation: () => "/ledger/alice/book/agent",
  useNavigate: () => vi.fn(),
  useParams: () => ({ ledgerOwner: "alice", ledgerName: "book" }),
  useSearch: () => ({}),
}));

vi.mock("@ai-sdk/react", () => ({
  useChat: (options: { onFinish: OnFinish }) => {
    chat.onFinish = options.onFinish;
    return {
      messages: [],
      setMessages: vi.fn(),
      sendMessage: vi.fn(),
      status: "ready",
      stop: vi.fn(),
      regenerate: vi.fn(),
      addToolApprovalResponse: vi.fn(),
    };
  },
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string) => key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerDisplayName: "Demo Books" }),
}));

vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));

vi.mock("@/common/hooks/use-auth-status", () => ({
  useAuthStatus: () => "signed-in",
}));

vi.mock("@/features/ai-agent/hooks/use-agent-session", () => ({
  useAgentSession: () => ({ sessionId: "session-1" }),
}));

vi.mock("@/common/analytics", () => ({
  track: vi.fn(),
}));

vi.mock("@/common/components/ai-cfo-upgrade-panel", () => ({
  AiCfoUpgradePanel: () => null,
}));

vi.mock("../agent-chat-input", () => ({
  AgentChatInput: ({
    value,
    placeholder,
    onValueChange,
    onSubmit,
  }: {
    value: string;
    placeholder: string;
    onValueChange: (value: string) => void;
    onSubmit: () => void;
  }) => (
    <>
      <textarea
        aria-label={placeholder}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
      />
      <button type="button" onClick={onSubmit}>
        send
      </button>
    </>
  ),
}));

vi.mock("../agent-message-list", () => ({
  AgentMessageList: () => null,
}));

vi.mock("@/common/hooks/use-temp-asset-upload", () => ({
  useTempAssetUpload: () => ({ uploadFile: vi.fn() }),
}));

vi.mock("../use-temp-asset-download-url", () => ({
  useTempAssetDownloadUrl: () => ({ fetchDownloadUrl: vi.fn() }),
}));

const NOTICE = "aiAgent.replyCutOff";

function finish(
  end: Partial<Parameters<OnFinish>[0]>,
  parts: UIMessage["parts"] = [{ type: "text", text: "Your spending" }],
) {
  const message: UIMessage = { id: "a1", role: "assistant", parts };
  act(() =>
    (chat.onFinish as OnFinish)({
      message,
      messages: [message],
      isAbort: false,
      isDisconnect: false,
      isError: false,
      ...end,
    }),
  );
}

const editPart = (state: "approval-requested" | "output-available") =>
  ({
    type: "tool-editLedgerFiles",
    toolCallId: "edit",
    state,
    input: {},
    ...(state === "approval-requested"
      ? { approval: { id: "approval" } }
      : { output: { ok: true } }),
  }) as UIMessage["parts"][number];

describe("AgentPageImpl when a reply ends early", () => {
  beforeAll(() => {
    window.matchMedia ??= vi.fn().mockReturnValue({ matches: false });
  });

  it.each(["length", "content-filter"] as const)("says so on %s", (reason) => {
    render(<AgentPageImpl />);
    finish({ finishReason: reason });
    expect(screen.getByText(NOTICE)).toHaveAttribute("role", "status");
  });

  it("says so when the turn ran out of steps, not when it awaits approval", () => {
    render(<AgentPageImpl />);
    finish({ finishReason: "tool-calls" }, [editPart("approval-requested")]);
    expect(screen.queryByText(NOTICE)).toBeNull();
    finish({ finishReason: "tool-calls" }, [editPart("output-available")]);
    expect(screen.getByText(NOTICE)).toBeVisible();
  });

  it("leaves it to the reply when the month's AI tokens stopped it", () => {
    render(<AgentPageImpl />);
    finish({ finishReason: "tool-calls" }, [
      editPart("output-available"),
      {
        type: "data-allowance-used-up",
        data: { blockedUntil: "2027-01-01T00:00:00.000Z" },
      },
    ]);
    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  it("stays quiet for a finished, stopped or failed reply", () => {
    render(<AgentPageImpl />);
    finish({ finishReason: "stop" });
    finish({ isAbort: true });
    finish({ finishReason: "length", isError: true });
    expect(screen.queryByText(NOTICE)).toBeNull();
  });

  it("clears with the next question", () => {
    render(<AgentPageImpl />);
    finish({ finishReason: "length" });
    fireEvent.change(screen.getByLabelText("aiAgent.placeholder"), {
      target: { value: "Continue" },
    });
    fireEvent.click(screen.getByRole("button", { name: "send" }));
    expect(screen.queryByText(NOTICE)).toBeNull();
  });
});
