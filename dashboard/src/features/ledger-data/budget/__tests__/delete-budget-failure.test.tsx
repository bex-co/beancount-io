import { render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import userEvent from "@testing-library/user-event";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DeleteBudgetDialog } from "../delete-budget-dialog";
import type { BudgetGroup } from "../types";

const { query, mutate, clearCache } = vi.hoisted(() => ({
  query: vi.fn(),
  mutate: vi.fn(),
  clearCache: vi.fn(),
}));
vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ query }),
  useMutation: () => [mutate],
}));
vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useApolloCacheClear: () => clearCache,
  useLedgerWriteRefresh: () => clearCache,
}));
vi.mock("@/common/lib/errors/error-message", () => ({
  useErrorMessage: () => (err: Error) => `formatted: ${err.message}`,
}));

/** A failed Budget delete says so and keeps a retry (w4/233). */
const target = {
  account: "Expenses:Qa",
  interval: "Monthly",
  currency: "USD",
  amount: "123.45 USD",
  entry_hash: "h1",
  date: "2026-10-20",
  budgetHistory: [],
} as unknown as BudgetGroup;
const context = { data: { getLedgerEntryContext: { sha256sum: "abc" } } };

function setup() {
  const onOpenChange = vi.fn();
  const onSuccess = vi.fn();
  render(
    <DeleteBudgetDialog
      target={target}
      ledgerId="qa/books"
      onOpenChange={onOpenChange}
      onSuccess={onSuccess}
    />,
  );
  return { onOpenChange, onSuccess, user: userEvent.setup() };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("DeleteBudgetDialog cancel focus (w4/1080)", () => {
  it("returns Cancel focus to the exact history-row opener", async () => {
    const user = userEvent.setup();
    const returnFocusRef: { current: HTMLElement | null } = { current: null };
    function Harness() {
      const [current, setCurrent] = useState<BudgetGroup | null>(target);
      return (
        <>
          <button
            type="button"
            ref={(el) => {
              returnFocusRef.current = el;
            }}
          >
            Delete budget row
          </button>
          <DeleteBudgetDialog
            target={current}
            ledgerId="qa/books"
            onOpenChange={(open) => {
              if (!open) setCurrent(null);
            }}
            onSuccess={vi.fn()}
            returnFocusRef={returnFocusRef}
          />
        </>
      );
    }
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Delete budget row" }),
      ).toHaveFocus(),
    );
  });
});

describe("DeleteBudgetDialog failures", () => {
  it.each([
    [
      "the context read",
      () =>
        query
          .mockRejectedValueOnce(new Error("Failed to fetch"))
          .mockResolvedValueOnce(context),
    ],
    [
      "the delete",
      () => {
        query.mockResolvedValueOnce(context);
        mutate.mockRejectedValueOnce(new Error("Failed to fetch"));
      },
    ],
  ])("reports a failed %s and deletes on retry", async (_case, fail) => {
    fail();
    const { onOpenChange, onSuccess, user } = setup();

    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "formatted: Failed to fetch",
    );
    expect(screen.getByRole("button", { name: "Delete" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(clearCache).not.toHaveBeenCalled();

    mutate.mockResolvedValueOnce({ data: {} });
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(mutate).toHaveBeenLastCalledWith({
      variables: {
        ledgerId: "qa/books",
        input: {
          entryHash: "h1",
          sha256sum: "abc",
          requestId: expect.any(String),
        },
      },
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(clearCache).toHaveBeenCalledTimes(1);
  });

  // Read again, the hash names an identical budget beside the deleted one, or
  // nothing: neither says what became of the first delete (w23-routine/549).
  it("sends the same delete again after its answer was lost", async () => {
    query.mockResolvedValueOnce(context);
    mutate.mockRejectedValueOnce(new Error("Failed to fetch"));
    const { onSuccess, user } = setup();
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await screen.findByRole("alert");
    mutate.mockResolvedValue({ data: {} });
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(query).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[1]).toEqual(mutate.mock.calls[0]);

    query.mockResolvedValueOnce(context);
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(3));
    expect(query).toHaveBeenCalledTimes(2);
    expect(mutate.mock.calls[2]).not.toEqual(mutate.mock.calls[0]);
  });

  it("reads the entry again once the server said that it changed", async () => {
    query.mockResolvedValueOnce(context).mockResolvedValueOnce({
      data: { getLedgerEntryContext: { sha256sum: "def" } },
    });
    mutate
      .mockRejectedValueOnce(
        new CombinedGraphQLErrors({
          errors: [{ message: "changed", extensions: { code: "CONFLICT" } }],
        }),
      )
      .mockResolvedValueOnce({ data: {} });
    const { onSuccess, user } = setup();
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await screen.findByRole("alert");
    await user.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(mutate.mock.calls[1][0].variables.input.sha256sum).toBe("def");
  });

  it("returns focus to Delete after a failed source read (w4/1082)", async () => {
    let rejectRead: (error: Error) => void = () => {};
    query.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectRead = reject;
        }),
    );
    const { user } = setup();
    const retry = screen.getByRole("button", { name: "Delete" });
    await user.click(retry);
    // A browser drops a disabled control's focus to the dialog; jsdom
    // does not, so move it the way the browser leaves it.
    screen.getByRole("alertdialog").focus();
    rejectRead(new Error("Failed to fetch"));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await waitFor(() => expect(retry).toHaveFocus());
    await user.keyboard("{Enter}");
    await waitFor(() => expect(query).toHaveBeenCalledTimes(2));
  });

  it("does not delete without a checksum and says so", async () => {
    query.mockResolvedValueOnce({ data: { getLedgerEntryContext: null } });
    const { onSuccess, user } = setup();

    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Something went wrong. Please try again.",
    );
    expect(mutate).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
