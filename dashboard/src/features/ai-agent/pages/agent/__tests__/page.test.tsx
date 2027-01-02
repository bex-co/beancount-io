import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import type { ChatTransport, UIMessage } from "ai";
import { AgentPageImpl } from "../page";

const sendMessage = vi.fn();
const uploadFile = vi.fn();
const useSearchMock = vi.fn();
const chatMessages = vi.fn<() => UIMessage[]>();
let chatTransport: ChatTransport<UIMessage>;

vi.mock("@tanstack/react-router", () => ({
  // The page guards unsaved input with a router blocker (w3-routine/675).
  useBlocker: () => ({ status: "idle" }),
  useLocation: () => "/ledger/alice/book/agent",
  useNavigate: () => vi.fn(),
  useParams: () => ({ ledgerOwner: "alice", ledgerName: "book" }),
  useSearch: () => useSearchMock(),
}));

vi.mock("@ai-sdk/react", () => ({
  useChat: ({ transport }: { transport: ChatTransport<UIMessage> }) => {
    chatTransport = transport;
    return {
      messages: chatMessages(),
      sendMessage,
      status: "ready",
      stop: vi.fn(),
      error: null,
      regenerate: vi.fn(),
      addToolApprovalResponse: vi.fn(),
    };
  },
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string, params?: Record<string, string>) =>
      params?.ledgerName
        ? `${key}:${params.ledgerName}`
        : params?.limit
          ? `${key}:${params.limit}`
          : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/common/lib/errors/error-message", () => ({
  useErrorMessage: () => (error: unknown) => String(error),
  getErrorMessageKey: () => null,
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
    onFilesSelected,
    onSubmit,
    stagedFiles,
  }: {
    value: string;
    placeholder: string;
    onFilesSelected: (files: File[]) => void;
    onSubmit: () => void;
    stagedFiles: { error?: string }[];
  }) => (
    <>
      <textarea aria-label={placeholder} readOnly value={value} />
      <input
        type="file"
        aria-label="Test file"
        onChange={(event) => onFilesSelected(Array.from(event.target.files!))}
      />
      <button type="button" onClick={onSubmit}>
        Test submit
      </button>
      {stagedFiles.map((file) => file.error)}
    </>
  ),
}));

vi.mock("../agent-message-list", () => ({
  AgentMessageList: () => <div data-testid="agent-message-list" />,
}));

vi.mock("@/common/hooks/use-temp-asset-upload", () => ({
  useTempAssetUpload: () => ({ uploadFile }),
}));

vi.mock("../use-temp-asset-download-url", () => ({
  useTempAssetDownloadUrl: () => ({ fetchDownloadUrl: vi.fn() }),
}));

beforeEach(() => {
  sendMessage.mockClear();
  chatMessages.mockReturnValue([]);
  useSearchMock.mockReturnValue({});
});

afterEach(() => vi.unstubAllGlobals());

describe("AgentPageImpl deep links", () => {
  it("prefills the composer from q without auto-submitting", () => {
    useSearchMock.mockReturnValue({ q: "  What is my burn rate?  " });

    render(<AgentPageImpl />);

    expect(screen.getByLabelText("aiAgent.placeholder")).toHaveValue(
      "What is my burn rate?",
    );
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("leaves the composer empty when q is missing or blank", () => {
    useSearchMock.mockReturnValue({ q: "   " });

    render(<AgentPageImpl />);

    expect(screen.getByLabelText("aiAgent.placeholder")).toHaveValue("");
    expect(sendMessage).not.toHaveBeenCalled();
  });
});

it("checks the failed attachment again when submit is called directly", async () => {
  useSearchMock.mockReturnValue({ q: "Import this statement" });
  uploadFile.mockRejectedValueOnce(new Error("upload failed"));
  render(<AgentPageImpl />);

  fireEvent.change(screen.getByLabelText("Test file"), {
    target: { files: [new File(["date\n"], "statement.csv")] },
  });
  await screen.findByText(/upload failed/i);
  fireEvent.click(screen.getByRole("button", { name: "Test submit" }));

  expect(sendMessage).not.toHaveBeenCalled();
});

// The API reads at most 20 MiB of an upload: a larger file would upload, then
// be refused when the agent parses it, so the page refuses it first.
it("refuses an attachment over 20 MiB before uploading it, and sends nothing", async () => {
  uploadFile.mockReset();
  uploadFile.mockResolvedValue({ objectKey: "tmp/usr_alice/ok.csv" });
  useSearchMock.mockReturnValue({ q: "Import this statement" });
  render(<AgentPageImpl />);

  const sized = (name: string, size: number) => {
    const file = new File(["x"], name, { type: "text/csv" });
    Object.defineProperty(file, "size", { value: size });
    return file;
  };
  fireEvent.change(screen.getByLabelText("Test file"), {
    target: {
      files: [
        sized("year.csv", 20 * 1024 * 1024 + 1),
        sized("month.csv", 20 * 1024 * 1024),
      ],
    },
  });

  expect(
    await screen.findByText("aiAgent.attachmentTooLarge:20 MB"),
  ).toBeInTheDocument();
  expect(uploadFile.mock.calls.map(([file]) => file.name)).toEqual([
    "month.csv",
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Test submit" }));
  expect(sendMessage).not.toHaveBeenCalled();
});

it.each([
  [true, "auto"],
  [false, "smooth"],
])(
  "honors reduced motion (%s) when jumping to the latest message",
  async (reduce, behavior) => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: reduce && query.includes("prefers-reduced-motion"),
      })),
    );
    chatMessages.mockReturnValue([
      { id: "welcome", role: "assistant", parts: [] },
      { id: "one", role: "user", parts: [{ type: "text", text: "Hello" }] },
    ]);
    render(<AgentPageImpl />);
    const pane = screen
      .getByTestId("agent-message-list")
      .closest("[tabindex='-1']")!;
    const scrollTo = vi.fn();
    Object.defineProperties(pane, {
      scrollHeight: { value: 700 },
      clientHeight: { value: 250 },
      scrollTo: { value: scrollTo },
    });
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
    fireEvent.scroll(pane);
    fireEvent.click(
      screen.getByRole("button", { name: "aiAgent.scrollToBottom" }),
    );

    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 700, behavior });
    expect(sendMessage).not.toHaveBeenCalled();
  },
);

it.each([
  { framed: false, credentials: "include" },
  { framed: true, credentials: "omit" },
])(
  "asks the agent with credentials=$credentials on a page with framed=$framed",
  async ({ framed, credentials }) => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(""));
    vi.stubGlobal("fetch", fetchMock);
    const frame = document.createElement("iframe");
    document.body.append(frame);
    // This page is the frame when another window is the top one.
    vi.stubGlobal("top", framed ? frame.contentWindow : window);
    try {
      expect(window.self !== window.top).toBe(framed);
      render(<AgentPageImpl />);
      await chatTransport.sendMessages({
        trigger: "submit-message",
        chatId: "chat-1",
        messageId: undefined,
        messages: [],
        abortSignal: undefined,
      });
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(fetchMock.mock.calls[0][1]).toMatchObject({ credentials });
    } finally {
      frame.remove();
    }
  },
);
