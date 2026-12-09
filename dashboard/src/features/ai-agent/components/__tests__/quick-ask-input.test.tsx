import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import {
  clearDraftSignInRequirement,
  notifySignedOutDraft,
} from "@/common/lib/auth/draft-session";
import { QuickAskInput } from "../quick-ask-input";

const mockNavigate = vi.fn();

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => mockNavigate,
  useParams: () => ({ ledgerOwner: "user1", ledgerName: "main" }),
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));

vi.mock("@apollo/client/react", () => ({ useApolloClient: () => ({}) }));

describe("QuickAskInput", () => {
  beforeEach(() => {
    mockNavigate.mockClear();
  });

  it("renders input and ask button", () => {
    render(<QuickAskInput />);
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    expect(screen.getByRole("button")).toBeInTheDocument();
  });

  it("ask button is disabled when input is empty", () => {
    render(<QuickAskInput />);
    expect(screen.getByRole("button")).toBeDisabled();
  });

  it("takes the first question once the server-rendered input hydrates", async () => {
    const user = userEvent.setup();
    const ui = <QuickAskInput />;
    const container = document.createElement("div");
    container.innerHTML = renderToString(ui);
    const view = within(container);
    const field = view.getByPlaceholderText("aiAgent.quickAskPlaceholder");
    const ask = view.getByRole("button", { name: "aiAgent.ask" });
    expect(field).toBeDisabled();
    expect(ask).toBeDisabled();

    const onRecoverableError = vi.fn();
    document.body.appendChild(container);
    render(ui, { container, hydrate: true, onRecoverableError });
    expect(field).toBeEnabled();
    expect(ask).toBeDisabled();
    await user.type(field, "What did I spend?");
    expect(field).toHaveValue("What did I spend?");
    expect(ask).toBeEnabled();
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it("ask button is enabled when input has value", () => {
    render(<QuickAskInput />);
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "What is my balance?" },
    });
    expect(screen.getByRole("button")).not.toBeDisabled();
  });

  it("navigates to ask page with question when button is clicked", () => {
    render(<QuickAskInput />);
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "What is my balance?" },
    });
    fireEvent.click(screen.getByRole("button"));
    expect(mockNavigate).toHaveBeenCalledWith({
      to: "/ledger/$ledgerOwner/$ledgerName/ask",
      params: { ledgerOwner: "user1", ledgerName: "main" },
      search: { q: "What is my balance?" },
    });
  });

  it("navigates when Enter key is pressed", () => {
    render(<QuickAskInput />);
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "What is my balance?" },
    });
    fireEvent.keyDown(screen.getByRole("textbox"), {
      key: "Enter",
      shiftKey: false,
    });
    expect(mockNavigate).toHaveBeenCalledTimes(1);
  });

  it("does not navigate when Enter confirms an IME composition", () => {
    render(<QuickAskInput />);
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "How do I record " },
    });
    fireEvent.keyDown(screen.getByRole("textbox"), {
      key: "Enter",
      shiftKey: false,
      isComposing: true,
    });
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("does NOT navigate when input is empty", () => {
    render(<QuickAskInput />);
    fireEvent.keyDown(screen.getByRole("textbox"), {
      key: "Enter",
      shiftKey: false,
    });
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  // A typed question keeps Overview when the session ends; the app's
  // sign-in redirect asks the draft registry first (w5/1441).
  it("keeps a typed question when the session ends, and says so", () => {
    render(<QuickAskInput />);
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "What is my balance?" },
    });

    let kept = false;
    act(() => {
      kept = notifySignedOutDraft();
    });

    expect(kept).toBe(true);
    expect(screen.getByText("common.draftSessionSignedOut")).toBeVisible();
    expect(screen.getByRole("textbox")).toHaveValue("What is my balance?");
    act(() => clearDraftSignInRequirement());
  });

  it("lets the session's end go to sign-in with nothing typed", () => {
    render(<QuickAskInput />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "  " } });

    expect(notifySignedOutDraft()).toBe(false);
    expect(screen.queryByText("common.draftSessionSignedOut")).toBeNull();
  });
});
