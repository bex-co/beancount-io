/**
 * A question typed into Ask and not sent, or a staged file, was lost to Back
 * or a reload without a word (w3-routine/675). Ask now asks first, as New Entry does
 * (w5/1166). The linked question, a starter prompt and a sent question are
 * not drafts and leave at once.
 */
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  pressBack,
  reloadIsWarned,
  renderAfterJournal,
} from "@/test/render-after-journal";
import {
  clearDraftSignInRequirement,
  notifySignedOutDraft,
} from "@/common/lib/auth/draft-session";
import { AgentPageImpl } from "../page";

const sendMessage = vi.hoisted(() => vi.fn());
const uploadFile = vi.hoisted(() => vi.fn());
const fetchDownloadUrl = vi.hoisted(() => vi.fn());

vi.mock("@ai-sdk/react", () => ({
  useChat: () => ({
    messages: [],
    sendMessage,
    status: "ready",
    stop: vi.fn(),
    error: null,
    regenerate: vi.fn(),
    addToolApprovalResponse: vi.fn(),
  }),
}));
// The signed-out notice checks the session with the app's client.
vi.mock("@apollo/client/react", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useApolloClient: () => ({}),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerDisplayName: "books" }),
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
vi.mock("@/common/analytics", () => ({ track: vi.fn() }));
vi.mock("@/common/components/ai-cfo-upgrade-panel", () => ({
  AiCfoUpgradePanel: () => null,
}));
vi.mock("@/common/hooks/use-temp-asset-upload", () => ({
  useTempAssetUpload: () => ({ uploadFile }),
}));
vi.mock("../use-temp-asset-download-url", () => ({
  useTempAssetDownloadUrl: () => ({ fetchDownloadUrl }),
}));

beforeEach(() => {
  sendMessage.mockClear();
  uploadFile.mockReset().mockImplementation(() => new Promise(() => {}));
  fetchDownloadUrl.mockReset();
});

const QUESTION = "How much did I spend on travel this year?";

async function renderAsk(search = "") {
  await renderAfterJournal(
    {
      path: "/ledger/$ledgerOwner/$ledgerName/ask",
      component: AgentPageImpl,
      validateSearch: (raw) => ({
        q: typeof raw.q === "string" ? raw.q : undefined,
      }),
    },
    `/ledger/alice/books/ask${search}`,
  );
  return screen.getByPlaceholderText(
    "Ask about your ledger, or attach a receipt or statement…",
  );
}

describe("Ask composer on Back and reload", () => {
  it("asks before Back or a reload throws away a typed question", async () => {
    const user = userEvent.setup();
    const composer = await renderAsk();
    expect(reloadIsWarned()).toBe(false);

    await user.type(composer, QUESTION);
    expect(reloadIsWarned()).toBe(true);

    pressBack();
    expect(
      await screen.findByRole("dialog", { name: "Discard what you typed?" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() =>
      expect(window.location.pathname).toBe("/ledger/alice/books/ask"),
    );
    expect(composer).toHaveValue(QUESTION);
    await waitFor(() => expect(composer).toHaveFocus());

    pressBack();
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    expect(
      await screen.findByRole("heading", { name: "Journal" }),
    ).toBeVisible();
  });

  it("counts a staged file as unsent input", async () => {
    const user = userEvent.setup();
    await renderAsk();
    await user.upload(
      document.querySelector<HTMLInputElement>('input[type="file"]')!,
      new File(["date,amount\n"], "statement.csv", { type: "text/csv" }),
    );
    expect(await screen.findByText("statement.csv")).toBeVisible();
    expect(reloadIsWarned()).toBe(true);
  });

  it("leaves at once with the linked question, a starter prompt or a sent question", async () => {
    const user = userEvent.setup();
    const composer = await renderAsk(
      `?q=${encodeURIComponent("What is my burn rate?")}`,
    );
    expect(composer).toHaveValue("What is my burn rate?");
    expect(reloadIsWarned()).toBe(false);

    await user.click(
      screen.getByRole("button", { name: "Break down last month’s expenses" }),
    );
    expect(composer).toHaveValue("Break down last month’s expenses");
    expect(reloadIsWarned()).toBe(false);

    await user.clear(composer);
    await user.type(composer, QUESTION);
    await user.click(screen.getByRole("button", { name: "Ask" }));
    expect(sendMessage).toHaveBeenCalledOnce();
    await waitFor(() => expect(composer).toHaveValue(""));
    expect(reloadIsWarned()).toBe(false);

    pressBack();
    expect(
      await screen.findByRole("heading", { name: "Journal" }),
    ).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

/**
 * The session ended with a question typed: the next check for new commits
 * went to sign-in and the composer came back empty (w5/1441). The app's
 * sign-in redirect asks the draft registry first; Ask is now in it.
 */
describe("Ask composer when the session ends", () => {
  it("keeps a typed question, says so, and sends it once signed in again", async () => {
    const user = userEvent.setup();
    const composer = await renderAsk();
    await user.type(composer, QUESTION);

    let kept = false;
    act(() => {
      kept = notifySignedOutDraft();
    });
    expect(kept).toBe(true);
    expect(
      await screen.findByText(/signed out.*save what you typed/i),
    ).toBeVisible();
    expect(composer).toHaveValue(QUESTION);

    act(() => clearDraftSignInRequirement());
    sendMessage.mockClear();
    await user.click(screen.getByRole("button", { name: "Ask" }));
    expect(sendMessage).toHaveBeenCalledOnce();
  });

  it("lets the session's end go to sign-in with nothing typed", async () => {
    await renderAsk();
    expect(notifySignedOutDraft()).toBe(false);
  });
});

describe("Ask composer when an attachment fails", () => {
  it("announces the named failure, blocks sending and retries the original file", async () => {
    const user = userEvent.setup();
    const composer = await renderAsk();
    const ask = screen.getByRole("button", { name: "Ask" });
    const file = new File(["date,amount\n"], "statement.csv", {
      type: "text/csv",
    });
    const filename = file.name;
    const objectKey = "temp/retried";
    const url = "https://assets.example.test/statement.csv";
    const retry = Promise.withResolvers<{ objectKey: string }>();
    uploadFile
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockReturnValueOnce(retry.promise);
    fetchDownloadUrl.mockResolvedValueOnce(url);

    await user.upload(document.querySelector('input[type="file"]')!, file);
    await user.type(composer, QUESTION);
    expect(ask).toBeDisabled();
    fireEvent.keyDown(composer, { key: "Enter" });
    await user.click(ask);
    expect(sendMessage).not.toHaveBeenCalled();

    const failure =
      "\u2068statement.csv\u2069 could not be attached. Connection problem. Please check your internet connection and try again.";
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-live", "polite");
    expect(status).toHaveTextContent(failure);
    expect(
      screen.getAllByText(failure).find((node) => !status.contains(node)),
    ).toBeVisible();

    const remove = screen.getByRole("button", { name: "Remove statement.csv" });
    await user.click(screen.getByRole("button", { name: "Try Again" }));
    expect(uploadFile).toHaveBeenCalledTimes(2);
    expect(uploadFile.mock.calls[0][0]).toBe(file);
    expect(uploadFile.mock.calls[1][0]).toBe(file);
    expect(screen.getByRole("button", { name: "Remove statement.csv" })).toBe(
      remove,
    );
    expect(remove).toHaveFocus();
    expect(within(status).queryByText(failure)).toBeNull();
    expect(ask).toBeDisabled();
    fireEvent.keyDown(composer, { key: "Enter" });
    expect(sendMessage).not.toHaveBeenCalled();

    await act(async () => retry.resolve({ objectKey }));
    expect(ask).toBeEnabled();
    await user.click(ask);
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith({
      role: "user",
      parts: [
        { type: "text", text: QUESTION },
        { type: "file", mediaType: file.type, filename, url },
        { type: "data-file-upload", data: { objectKey, filename } },
      ],
    });
  });

  // The picker's "All files" lets any file through its type filter.
  it("refuses a file it cannot read without uploading it, until it is removed", async () => {
    const user = userEvent.setup({ applyAccept: false });
    const composer = await renderAsk();
    const ask = screen.getByRole("button", { name: "Ask" });

    await user.upload(
      document.querySelector<HTMLInputElement>('input[type="file"]')!,
      new File(["x"], "photo.heic", { type: "image/heic" }),
    );
    await user.type(composer, QUESTION);

    expect(
      screen.getByText(/photo\.heic.*This file type can't be read\./, {
        selector: "p",
      }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
    expect(uploadFile).not.toHaveBeenCalled();
    expect(ask).toBeDisabled();

    await user.click(screen.getByRole("button", { name: "Remove photo.heic" }));
    await user.click(ask);
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith({
      role: "user",
      parts: [{ type: "text", text: QUESTION }],
    });
  });
});
