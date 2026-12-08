/**
 * A question typed into Ask and not sent, or a staged file, was lost to Back
 * or a reload without a word (w3-routine/675). Ask now asks first, as New Entry does
 * (w5/1166). The linked question, a starter prompt and a sent question are
 * not drafts and leave at once.
 */
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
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
vi.mock("@/common/hooks/use-ledger", () => ({
  useLedger: () => ({ ledgerDisplayName: "books" }),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));
vi.mock("@/common/hooks/use-is-authenticated", () => ({
  useIsAuthenticated: () => true,
}));
vi.mock("@/features/ai-agent/hooks/use-agent-session", () => ({
  useAgentSession: () => ({ sessionId: "session-1" }),
}));
vi.mock("@/common/analytics", () => ({ track: vi.fn() }));
vi.mock("@/common/components/ai-cfo-upgrade-panel", () => ({
  AiCfoUpgradePanel: () => null,
}));
vi.mock("@/common/hooks/use-temp-asset-upload", () => ({
  useTempAssetUpload: () => ({ uploadFile: () => new Promise(() => {}) }),
}));
vi.mock("../use-temp-asset-download-url", () => ({
  useTempAssetDownloadUrl: () => ({ fetchDownloadUrl: vi.fn() }),
}));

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
