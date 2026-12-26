import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { CloseAccountDialog } from "../close-account-dialog";
import type { AccountDirective } from "../types";

const mockMutation = vi.fn();

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ refetchQueries: async () => [] }),
  useMutation: vi.fn(() => [mockMutation, { loading: false }]),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const account: AccountDirective = {
  account: "Assets:Checking",
  openedAt: "2023-01-01",
  closedAt: null,
  entryCount: 0,
  referenceCount: 0,
  entryHash: "abc123",
  closeEntryHash: null,
};

const defaultProps = {
  open: true,
  onOpenChange: vi.fn(),
  account,
  ledgerId: "ledger-1",
  onSuccess: vi.fn(),
};

describe("CloseAccountDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps the pending date equal to its prepared request (w4/1084)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-25T23:59:59"));
    let resolveMutation: (value: unknown) => void = () => {};
    mockMutation.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveMutation = resolve;
        }),
    );
    const { rerender } = render(<CloseAccountDialog {...defaultProps} />);
    expect(document.body.textContent).toContain("2026-10-25");

    vi.setSystemTime(new Date("2026-10-26T00:00:01"));
    fireEvent.click(screen.getByRole("button", { name: /close account/i }));
    expect(mockMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        variables: expect.objectContaining({
          entries: [
            expect.objectContaining({
              close: expect.objectContaining({ date: "2026-10-25" }),
            }),
          ],
        }),
      }),
    );
    // The busy re-render still offers the prepared date.
    rerender(<CloseAccountDialog {...defaultProps} />);
    expect(document.body.textContent).toContain("2026-10-25");
    expect(document.body.textContent).not.toContain("2026-10-26");
    resolveMutation({ data: { bulkEntries: { success: true } } });
  });

  it("renders dialog with account name in confirmation text when open=true", () => {
    render(<CloseAccountDialog {...defaultProps} />);
    expect(screen.getByText(/Assets:Checking/)).toBeInTheDocument();
  });

  it("announces which account and date are being confirmed (w5/1543)", () => {
    render(<CloseAccountDialog {...defaultProps} />);
    fireEvent.change(screen.getByLabelText("Close Date"), {
      target: { value: "2023-07-15" },
    });
    expect(
      screen.getByRole("dialog", { name: "Close Account" }),
    ).toHaveAccessibleDescription(
      "This will add a close directive for Assets:Checking on 2023-07-15.",
    );
  });

  it("does not render dialog content when open=false", () => {
    render(<CloseAccountDialog {...defaultProps} open={false} />);
    expect(screen.queryByText(/Assets:Checking/)).not.toBeInTheDocument();
  });

  it("Cancel button calls onOpenChange(false)", async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(
      <CloseAccountDialog {...defaultProps} onOpenChange={onOpenChange} />,
    );

    await user.click(screen.getByRole("button", { name: /cancel/i }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("Close Account button triggers mutation with correct variables", async () => {
    const user = userEvent.setup();
    mockMutation.mockResolvedValue({
      data: { bulkEntries: { success: true } },
    });

    render(<CloseAccountDialog {...defaultProps} />);
    await user.click(screen.getByRole("button", { name: /close account/i }));

    await waitFor(() => {
      expect(mockMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          variables: expect.objectContaining({
            ledgerId: "ledger-1",
            entries: [
              expect.objectContaining({
                type: "CLOSE",
                close: expect.objectContaining({ account: "Assets:Checking" }),
              }),
            ],
          }),
        }),
      );
    });
  });

  it("holds dismissal while a close is pending (w4/1085)", async () => {
    let resolveMutation: (value: unknown) => void = () => {};
    mockMutation.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveMutation = resolve;
        }),
    );
    const onOpenChange = vi.fn();
    render(
      <CloseAccountDialog {...defaultProps} onOpenChange={onOpenChange} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /close account/i }));
    expect(mockMutation).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    resolveMutation({ data: { bulkEntries: { success: true } } });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("retries under one id though closed meanwhile, and gives a later opening its own (w23-routine/553)", async () => {
    mockMutation
      .mockRejectedValueOnce(
        new CombinedGraphQLErrors({
          errors: [
            {
              message: "still in progress",
              extensions: { code: "CONFLICT", requestInProgress: true },
            },
          ],
        }),
      )
      .mockRejectedValue(new Error("offline"));
    const close = () =>
      fireEvent.click(screen.getByRole("button", { name: "Close Account" }));
    const { rerender } = render(<CloseAccountDialog {...defaultProps} />);
    close();
    await waitFor(() => expect(mockMutation).toHaveBeenCalledTimes(1));
    // As the Accounts page does: the dialog stays mounted without an account.
    rerender(
      <CloseAccountDialog {...defaultProps} open={false} account={null} />,
    );
    await waitFor(() => expect(mockMutation).toHaveBeenCalledTimes(2), {
      timeout: 3000,
    });

    rerender(<CloseAccountDialog {...defaultProps} />);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Close Account" }),
      ).toBeEnabled(),
    );
    close();
    await waitFor(() => expect(mockMutation).toHaveBeenCalledTimes(3));
    const [first, retry, reopened] = mockMutation.mock.calls.map(
      ([{ variables }]) => variables.requestId as string,
    );
    expect(retry).toBe(first);
    expect(reopened).not.toBe(first);
  });

  it("shows error message when mutation returns failure", async () => {
    const user = userEvent.setup();
    mockMutation.mockResolvedValue({
      data: { bulkEntries: { success: false, message: "Already closed" } },
    });

    render(<CloseAccountDialog {...defaultProps} />);
    await user.click(screen.getByRole("button", { name: /close account/i }));

    await waitFor(() => {
      expect(screen.getByText("Already closed")).toBeInTheDocument();
    });
  });

  it("shows error message when mutation throws", async () => {
    const user = userEvent.setup();
    mockMutation.mockRejectedValue(new Error("Network error"));

    render(<CloseAccountDialog {...defaultProps} />);
    await user.click(screen.getByRole("button", { name: /close account/i }));

    await waitFor(() => {
      expect(
        screen.getByText("Something went wrong. Please try again."),
      ).toBeInTheDocument();
    });
  });

  it("keeps a picked date after the ledger refuses it (w5/1259)", async () => {
    mockMutation.mockResolvedValue({
      data: { bulkEntries: { success: false, message: "Used after close" } },
    });
    render(<CloseAccountDialog {...defaultProps} />);
    const date = screen.getByLabelText("Close Date");
    fireEvent.change(date, { target: { value: "2026-08-31" } });
    fireEvent.click(screen.getByRole("button", { name: "Close Account" }));

    expect(await screen.findByText("Used after close")).toBeInTheDocument();
    expect(date).toHaveValue("2026-08-31");
    // The refusal named the date it was sent with; another date clears it.
    fireEvent.change(date, { target: { value: "2026-09-30" } });
    expect(screen.queryByText("Used after close")).not.toBeInTheDocument();
  });

  it("asks before discarding a picked date (w5/1259)", () => {
    const onOpenChange = vi.fn();
    render(
      <CloseAccountDialog {...defaultProps} onOpenChange={onOpenChange} />,
    );
    fireEvent.change(screen.getByLabelText("Close Date"), {
      target: { value: "2026-08-31" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    expect(screen.getByText("Discard what you typed?")).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("shows success toast and calls onSuccess when mutation succeeds", async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    const onOpenChange = vi.fn();
    mockMutation.mockResolvedValue({
      data: { bulkEntries: { success: true } },
    });

    render(
      <CloseAccountDialog
        {...defaultProps}
        onSuccess={onSuccess}
        onOpenChange={onOpenChange}
      />,
    );
    await user.click(screen.getByRole("button", { name: /close account/i }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalled();
      expect(onSuccess).toHaveBeenCalled();
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });
});

/** The close is dated by the reader, never fixed to today (w5/1259). */
describe("CloseAccountDialog close date", () => {
  const dateField = () => screen.getByLabelText("Close Date");
  const submit = () => screen.getByRole("button", { name: "Close Account" });
  const sentDate = async () => {
    await waitFor(() => expect(mockMutation).toHaveBeenCalledTimes(1));
    return mockMutation.mock.calls[0]![0].variables.entries[0].close.date;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-27T12:00:00"));
    mockMutation.mockResolvedValue({
      data: { bulkEntries: { success: true } },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("offers today for an account opened before today", async () => {
    render(<CloseAccountDialog {...defaultProps} />);

    expect(dateField()).toHaveValue("2026-11-27");
    expect(
      screen.getByText(
        "This will add a close directive for Assets:Checking on 2026-11-27.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(submit());
    expect(await sentDate()).toBe("2026-11-27");
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Account Assets:Checking closed",
      ),
    );
  });

  it("announces the date after scheduling a close", async () => {
    render(<CloseAccountDialog {...defaultProps} />);
    fireEvent.change(dateField(), { target: { value: "2026-12-31" } });
    fireEvent.click(submit());
    expect(await sentDate()).toBe("2026-12-31");
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Account Assets:Checking closes on 2026-12-31",
      ),
    );
  });

  it("does not open an add-close dialog when the account already has a close", () => {
    render(
      <CloseAccountDialog
        {...defaultProps}
        account={{
          ...account,
          closedAt: "2026-12-31",
          closeEntryHash: "scheduled-close",
        }}
      />,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mockMutation).not.toHaveBeenCalled();
  });

  it("offers the open date for an account opened after today", async () => {
    render(
      <CloseAccountDialog
        {...defaultProps}
        account={{
          ...account,
          account: "Assets:Future",
          openedAt: "2026-12-15",
        }}
      />,
    );

    expect(dateField()).toHaveValue("2026-12-15");
    expect(
      screen.getByText(
        "This will add a close directive for Assets:Future on 2026-12-15.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.click(submit());
    expect(await sentDate()).toBe("2026-12-15");
  });

  it("sends a past date the reader picks unchanged", async () => {
    render(<CloseAccountDialog {...defaultProps} />);

    fireEvent.change(dateField(), { target: { value: "2026-08-31" } });
    expect(
      screen.getByText(
        "This will add a close directive for Assets:Checking on 2026-08-31.",
      ),
    ).toBeInTheDocument();
    fireEvent.click(submit());
    expect(await sentDate()).toBe("2026-08-31");
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Account Assets:Checking closed",
      ),
    );
  });

  it("refuses a date before the open date in the form, without a request", () => {
    render(<CloseAccountDialog {...defaultProps} />);

    fireEvent.change(dateField(), { target: { value: "2022-12-31" } });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Assets:Checking opens on 2023-01-01, so it can close on that day or later.",
    );
    expect(dateField()).toHaveAttribute("aria-invalid", "true");
    expect(dateField()).toHaveAccessibleDescription(
      "Assets:Checking opens on 2023-01-01, so it can close on that day or later.",
    );
    expect(submit()).toBeDisabled();
    fireEvent.click(submit());
    expect(mockMutation).not.toHaveBeenCalled();

    // The open date itself is a valid close date.
    fireEvent.change(dateField(), { target: { value: "2023-01-01" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(submit()).toBeEnabled();
  });

  it("asks for a date while the field holds none, without a request", () => {
    render(<CloseAccountDialog {...defaultProps} />);

    fireEvent.change(dateField(), { target: { value: "" } });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter the date the account closes on.",
    );
    expect(
      screen.getByText("This will add a close directive for Assets:Checking."),
    ).toBeInTheDocument();
    expect(submit()).toBeDisabled();
    fireEvent.click(submit());
    expect(mockMutation).not.toHaveBeenCalled();
  });

  it("starts each opening from its own day", () => {
    const { rerender } = render(<CloseAccountDialog {...defaultProps} />);
    fireEvent.change(dateField(), { target: { value: "2026-08-31" } });

    rerender(<CloseAccountDialog {...defaultProps} open={false} />);
    vi.setSystemTime(new Date("2026-11-28T09:00:00"));
    rerender(<CloseAccountDialog {...defaultProps} />);
    expect(dateField()).toHaveValue("2026-11-28");
  });
});
