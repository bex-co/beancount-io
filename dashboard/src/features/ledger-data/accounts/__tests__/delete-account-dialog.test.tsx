import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useQuery, useMutation } from "@apollo/client/react";
import { toast } from "sonner";
import { DeleteAccountDialog } from "../delete-account-dialog";
import type { AccountDirective } from "../types";

vi.mock("@apollo/client/react", () => ({
  useQuery: vi.fn(),
  useMutation: vi.fn(),
}));

vi.mock("@/common/providers/theme-provider", () => ({
  useIsDarkTheme: () => false,
}));

vi.mock("@/common/components/monaco-editor", () => ({
  MonacoEditor: ({
    ariaLabel,
    height,
    value,
  }: {
    ariaLabel: string;
    height: string | number;
    value: string;
  }) => (
    <textarea
      aria-label={ariaLabel}
      data-height={height}
      value={value}
      readOnly
    />
  ),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/common/lib/editor/monaco-beancount-language-vscode", () => ({
  registerBeancountLanguage: vi.fn(),
}));

const mockUseQuery = vi.mocked(useQuery);
const mockUseMutation = vi.mocked(useMutation);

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

describe("DeleteAccountDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUseQuery.mockReturnValue({
      data: undefined,
      loading: false,
      error: undefined,
    } as ReturnType<typeof useQuery>);
    mockUseMutation.mockReturnValue([
      vi.fn(),
      { loading: false },
    ] as unknown as ReturnType<typeof useMutation>);
  });

  it("retries a failed source preview in place and recovers (w4/1083)", async () => {
    const user = userEvent.setup();
    const refetch = vi.fn().mockResolvedValue({});
    mockUseQuery.mockReturnValue({
      data: undefined,
      loading: false,
      error: new Error("offline"),
      refetch,
    } as unknown as ReturnType<typeof useQuery>);
    const { rerender } = render(<DeleteAccountDialog {...defaultProps} />);
    const retry = screen.getByRole("button", { name: "Try Again" });
    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();

    await user.click(retry);
    expect(refetch).toHaveBeenCalled();

    // Another failure keeps the retry action focused for the next attempt.
    await waitFor(() => expect(retry).toHaveFocus());

    mockUseQuery.mockReturnValue({
      data: {
        getLedgerEntryContext: {
          sha256sum: "sum1",
          slice: "2023-01-01 open Assets:Checking",
          entry: { meta: { filename: "main.bean", lineno: 3 } },
        },
      },
      loading: false,
      error: undefined,
      refetch,
    } as unknown as ReturnType<typeof useQuery>);
    rerender(<DeleteAccountDialog {...defaultProps} />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled(),
    );
    expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
  });

  it("holds dismissal while a deletion is pending (w4/1085)", async () => {
    mockUseQuery.mockReturnValue({
      data: {
        getLedgerEntryContext: {
          sha256sum: "sum1",
          slice: "2023-01-01 open Assets:Checking",
          entry: { meta: { filename: "main.bean", lineno: 3 } },
        },
      },
      loading: false,
      error: undefined,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useQuery>);
    let resolveDelete: (value: unknown) => void = () => {};
    const mockDeleteFn = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDelete = resolve;
        }),
    );
    mockUseMutation.mockReturnValue([
      mockDeleteFn,
      { loading: false },
    ] as unknown as ReturnType<typeof useMutation>);
    const onOpenChange = vi.fn();
    render(
      <DeleteAccountDialog {...defaultProps} onOpenChange={onOpenChange} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(mockDeleteFn).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    resolveDelete({});
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("renders dialog title with delete icon when open=true", () => {
    render(<DeleteAccountDialog {...defaultProps} />);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    // Title contains translated key for deleteAccount
    expect(screen.getByText(/delete account/i)).toBeInTheDocument();
  });

  it.each([
    [null, "the open directive"],
    ["2024-01-02", "the open and close directives"],
  ])(
    "describes what will be removed for %s (w5/1543)",
    (closedAt, directives) => {
      render(
        <DeleteAccountDialog
          {...defaultProps}
          account={{ ...account, closedAt }}
        />,
      );
      expect(
        screen.getByRole("dialog", { name: "Delete Account" }),
      ).toHaveAccessibleDescription(
        `This will permanently delete ${directives} for Assets:Checking.`,
      );
    },
  );

  it("fits each preview to its own source and caps long directives (w5/1543)", () => {
    const openSource = [
      "2023-01-01 open Assets:Checking USD",
      ...Array.from({ length: 5 }, (_, index) => `  field-${index}: "value"`),
    ].join("\n");
    const closeSource = [
      "2024-01-02 close Assets:Checking",
      ...Array.from({ length: 19 }, (_, index) => `  field-${index}: "value"`),
    ].join("\n");
    mockUseQuery.mockImplementation(
      (_document, options) =>
        ({
          data: {
            getLedgerEntryContext: {
              sha256sum: "sum",
              slice:
                options?.variables?.entryHash === account.entryHash
                  ? openSource
                  : closeSource,
              entry: { meta: { filename: "main.bean", lineno: 1 } },
            },
          },
          loading: false,
        }) as ReturnType<typeof useQuery>,
    );
    render(
      <DeleteAccountDialog
        {...defaultProps}
        account={{
          ...account,
          closedAt: "2024-01-02",
          closeEntryHash: "close",
        }}
      />,
    );
    const open = screen.getByRole("textbox", {
      name: "Source of the open directive",
    });
    const close = screen.getByRole("textbox", {
      name: "Source of the close directive",
    });
    expect(open).toHaveValue(openSource);
    expect(open).toHaveAttribute("data-height", "120");
    expect(close).toHaveValue(closeSource);
    expect(close).toHaveAttribute("data-height", "240");
  });

  it("shows a directive of a CRLF file without an empty last line (w23-routine/513)", () => {
    mockUseQuery.mockReturnValue({
      data: {
        getLedgerEntryContext: {
          sha256sum: "sum",
          slice: '2023-01-01 open Assets:Checking USD\r\n  bank: "x"\r',
          entry: { meta: { filename: "main.bean", lineno: 1 } },
        },
      },
      loading: false,
    } as ReturnType<typeof useQuery>);
    render(<DeleteAccountDialog {...defaultProps} />);
    expect(
      screen.getByRole("textbox", { name: "Source of the open directive" }),
    ).toHaveValue('2023-01-01 open Assets:Checking USD\n  bank: "x"');
  });

  it("Delete button is disabled when context is still loading", () => {
    mockUseQuery.mockReturnValue({
      data: undefined,
      loading: true,
      error: undefined,
    } as ReturnType<typeof useQuery>);

    render(<DeleteAccountDialog {...defaultProps} />);
    const deleteBtn = screen.getByRole("button", { name: /delete/i });
    expect(deleteBtn).toBeDisabled();
  });

  it("Delete button is disabled when context has not loaded sha256sum", () => {
    mockUseQuery.mockReturnValue({
      data: undefined,
      loading: false,
      error: undefined,
    } as ReturnType<typeof useQuery>);

    render(<DeleteAccountDialog {...defaultProps} />);
    const deleteBtn = screen.getByRole("button", { name: /delete/i });
    expect(deleteBtn).toBeDisabled();
  });

  it("Delete button is enabled when context loaded with sha256sum", () => {
    mockUseQuery.mockReturnValue({
      data: {
        getLedgerEntryContext: {
          sha256sum: "abc",
          slice: "2023-01-01 open Assets:Checking USD",
          entry: { meta: { filename: "main.bean", lineno: 1 } },
        },
      },
      loading: false,
      error: undefined,
    } as ReturnType<typeof useQuery>);

    render(<DeleteAccountDialog {...defaultProps} />);
    const deleteBtn = screen.getByRole("button", { name: /delete/i });
    expect(deleteBtn).not.toBeDisabled();
  });

  it("calls mutation with entryHash and sha256sum on delete", async () => {
    const user = userEvent.setup();
    const mockDeleteFn = vi.fn().mockResolvedValue({});
    mockUseMutation.mockReturnValue([
      mockDeleteFn,
      { loading: false },
    ] as unknown as ReturnType<typeof useMutation>);

    mockUseQuery.mockReturnValue({
      data: {
        getLedgerEntryContext: {
          sha256sum: "abc",
          slice: "2023-01-01 open Assets:Checking USD",
          entry: { meta: { filename: "main.bean", lineno: 1 } },
        },
      },
      loading: false,
      error: undefined,
    } as ReturnType<typeof useQuery>);

    render(<DeleteAccountDialog {...defaultProps} />);
    await user.click(screen.getByRole("button", { name: /delete/i }));

    await waitFor(() => {
      expect(mockDeleteFn).toHaveBeenCalledWith(
        expect.objectContaining({
          variables: expect.objectContaining({
            ledgerId: "ledger-1",
            input: expect.objectContaining({
              entries: expect.arrayContaining([
                expect.objectContaining({
                  entryHash: "abc123",
                  sha256sum: "abc",
                }),
              ]),
            }),
          }),
        }),
      );
    });
  });

  it("sends the same delete again after its answer was lost (w23-routine/549)", async () => {
    const mutate = vi
      .fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue({ data: {} });
    mockUseMutation.mockReturnValue([
      mutate,
      { loading: false },
    ] as unknown as ReturnType<typeof useMutation>);
    mockUseQuery.mockReturnValue({
      data: {
        getLedgerEntryContext: { sha256sum: "sum1", slice: "", entry: null },
      },
      loading: false,
      error: undefined,
    } as unknown as ReturnType<typeof useQuery>);
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    render(<DeleteAccountDialog {...defaultProps} onSuccess={onSuccess} />);
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));

    expect(mutate.mock.calls[1]).toEqual(mutate.mock.calls[0]);
    expect(mutate.mock.calls[0][0].variables.input).toEqual({
      entries: [{ entryHash: "abc123", sha256sum: "sum1" }],
      requestId: expect.any(String),
    });
  });

  it("shows success toast and calls onSuccess after deletion", async () => {
    const user = userEvent.setup();
    const onSuccess = vi.fn();
    const onOpenChange = vi.fn();
    const mockDeleteFn = vi.fn().mockResolvedValue({});
    mockUseMutation.mockReturnValue([
      mockDeleteFn,
      { loading: false },
    ] as unknown as ReturnType<typeof useMutation>);

    mockUseQuery.mockReturnValue({
      data: {
        getLedgerEntryContext: {
          sha256sum: "abc",
          slice: "2023-01-01 open Assets:Checking USD",
          entry: { meta: { filename: "main.bean", lineno: 1 } },
        },
      },
      loading: false,
      error: undefined,
    } as ReturnType<typeof useQuery>);

    render(
      <DeleteAccountDialog
        {...defaultProps}
        onSuccess={onSuccess}
        onOpenChange={onOpenChange}
      />,
    );
    await user.click(screen.getByRole("button", { name: /delete/i }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalled();
      expect(onSuccess).toHaveBeenCalled();
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  it("shows error when mutation throws", async () => {
    const user = userEvent.setup();
    const mockDeleteFn = vi.fn().mockRejectedValue(new Error("Delete failed"));
    mockUseMutation.mockReturnValue([
      mockDeleteFn,
      { loading: false },
    ] as unknown as ReturnType<typeof useMutation>);

    mockUseQuery.mockReturnValue({
      data: {
        getLedgerEntryContext: {
          sha256sum: "abc",
          slice: "2023-01-01 open Assets:Checking USD",
          entry: { meta: { filename: "main.bean", lineno: 1 } },
        },
      },
      loading: false,
      error: undefined,
    } as ReturnType<typeof useQuery>);

    render(<DeleteAccountDialog {...defaultProps} />);
    await user.click(screen.getByRole("button", { name: /delete/i }));

    await waitFor(() => {
      expect(
        screen.getByText("Something went wrong. Please try again."),
      ).toBeInTheDocument();
    });
  });
});
