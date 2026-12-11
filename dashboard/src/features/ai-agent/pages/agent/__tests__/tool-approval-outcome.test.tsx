import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FileEditApproval } from "../file-edit-approval";
import { ReceiptInsertApproval } from "../receipt-insert-approval";

const receipt = {
  type: "tool-insertReceiptTransaction",
  toolCallId: "receipt-tool-call",
  input: {
    receiptObjectKey: "synthetic-receipt",
    date: "2026-12-10",
    payee: "Fixture store",
    description: "Supplies",
    amount: "12.34",
    currency: "USD",
    expenseAccount: "Expenses:Supplies",
    paymentAccount: "Assets:Cash",
    documentAccount: "Expenses:Supplies",
  },
} as const;
const fileEdit = {
  type: "tool-editLedgerFiles" as const,
  toolCallId: "edit-tool-call",
  input: {
    description: "Update the fixture",
    files: [
      {
        operation: "update" as const,
        path: "main.bean",
        old_string: "Before",
        new_string: "After",
      },
    ],
  },
};
const receiptTitle = "Record receipt transaction";
const editTitle = "Edit Request";
const refusal = "The payment account has not been opened.";
const conflict = "main.bean changed since it was read. Read it again.";
const receiptFailure = "Failed to record transaction";
const editFailure = "Edit failed";
const recorded = "Transaction recorded";
const applied = "Applied 1 operation";

const onApprove = vi.fn();
const onDeny = vi.fn();
const callbacks = { onApprove, onDeny };

describe("tool approval previews", () => {
  it("keeps the diff marker and all source whitespace in a left-to-right block", () => {
    const transaction = '2026-08-12 * "BLUE BOTTLE" "Coffee"';
    const oldPosting = "  Assets:Cash                 -6.75 USD";
    const newPosting = "  Assets:Cash                 -7.25 USD";
    const { container } = render(
      <div dir="rtl">
        <FileEditApproval
          {...callbacks}
          part={{
            ...fileEdit,
            state: "approval-requested",
            approval: { id: "edit-approval" },
            input: {
              ...fileEdit.input,
              files: [
                {
                  ...fileEdit.input.files[0],
                  old_string: `${transaction}\n${oldPosting}`,
                  new_string: `${transaction}\n${newPosting}`,
                },
              ],
            },
          }}
        />
      </div>,
    );

    const diff = container.querySelector(".overflow-auto");
    expect(diff).toHaveAttribute("dir", "ltr");
    expect(
      [...diff!.querySelectorAll(".whitespace-pre")].map(
        (line) => line.textContent,
      ),
    ).toEqual([
      `− ${transaction}`,
      `− ${oldPosting}`,
      `+ ${transaction}`,
      `+ ${newPosting}`,
    ]);
  });

  it("isolates the exact receipt amount, account paths, and payee in an RTL preview", () => {
    const payee = "کافه Blue Bottle";
    const expense = "Expenses:Food:قهوه";
    const { container } = render(
      <div dir="rtl">
        <ReceiptInsertApproval
          {...callbacks}
          part={{
            ...receipt,
            state: "approval-requested",
            approval: { id: "receipt-approval" },
            input: {
              ...receipt.input,
              amount: "-0.0040",
              payee,
              expenseAccount: expense,
            },
          }}
        />
      </div>,
    );

    expect(container.querySelector("bdi[dir=ltr]")).toHaveTextContent(
      "-0.0040 USD",
    );
    expect(screen.getByText(payee)).toHaveAttribute("dir", "auto");
    expect(
      [...container.querySelectorAll("dd span[dir=ltr]")].map(
        (node) => node.textContent,
      ),
    ).toEqual([
      expense,
      receipt.input.paymentAccount,
      receipt.input.documentAccount,
    ]);
  });

  it.each([
    ["message", { message: "Fix the coffee posting" }],
    [
      "message after a blank description",
      { description: " ", message: "Fix the coffee posting" },
    ],
  ])("shows the commit message an edit spells as %s", (_, spelling) => {
    // The backend commits `description` unless blank, else `message`
    // (resolveCommitMessage): the card shows that one (w31-routine/486).
    render(
      <FileEditApproval
        {...callbacks}
        part={{
          ...fileEdit,
          state: "approval-requested",
          approval: { id: "edit-approval" },
          input: { files: fileEdit.input.files, ...spelling },
        }}
      />,
    );

    expect(
      screen.getByText("Fix the coffee posting", { exact: true }),
    ).toBeVisible();
  });
});

describe("tool approval outcomes", () => {
  it("shows a receipt refusal and the ledger's reason", () => {
    render(
      <ReceiptInsertApproval
        {...callbacks}
        part={{
          ...receipt,
          state: "output-available",
          output: { ok: false, errorCode: "VALIDATION_FAILED", error: refusal },
        }}
      />,
    );

    expect(screen.queryByText(recorded)).toBeNull();
    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(receiptFailure);
    expect(status).toHaveTextContent(refusal);
    expect(status.querySelector(".lucide-circle-x")).toBeVisible();
    expect(status.querySelector(".lucide-circle-check")).toBeNull();
  });

  it.each([false, true])(
    "displays a receipt outcome from result.success=%s",
    (success) => {
      render(
        <ReceiptInsertApproval
          {...callbacks}
          part={{
            ...receipt,
            state: "output-available",
            output: { ok: true, result: { success } },
          }}
        />,
      );

      expect(screen.getByRole("status")).toHaveTextContent(
        success ? recorded : receiptFailure,
      );
    },
  );

  it("marks a file edit refusal as a failure", () => {
    render(
      <FileEditApproval
        {...callbacks}
        part={{
          ...fileEdit,
          state: "output-available",
          output: { ok: false, errorCode: "CONFLICT", error: conflict },
        }}
      />,
    );

    const status = screen.getByRole("status");
    expect(status).toHaveTextContent(editFailure);
    expect(status).toHaveTextContent(conflict);
    expect(status.querySelector(".lucide-circle-x")).toBeVisible();
    expect(status.querySelector(".lucide-circle-check")).toBeNull();
  });

  it("keeps the count for a successful file edit", () => {
    render(
      <FileEditApproval
        {...callbacks}
        part={{
          ...fileEdit,
          state: "output-available",
          output: {
            ok: true,
            result: {
              summary: "Updated the fixture",
              dry_run: false,
              count: 1,
              operations: [{ operation: "update", path: "main.bean" }],
              diff: [],
              wrote: [{ path: "main.bean" }],
              entryHashes: [],
              validation: {
                errorsBefore: 0,
                errorsAfter: 0,
                newErrors: [],
                valid: true,
              },
            },
          },
        }}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(applied);
  });

  it("announces one Denied per card", () => {
    const response = {
      state: "output-denied" as const,
      approval: { id: "approval", approved: false as const },
    };
    render(
      <>
        <FileEditApproval {...callbacks} part={{ ...fileEdit, ...response }} />
        <ReceiptInsertApproval
          {...callbacks}
          part={{ ...receipt, ...response }}
        />
      </>,
    );

    expect(screen.getAllByText("Denied", { exact: true })).toHaveLength(2);
    for (const title of [editTitle, receiptTitle]) {
      const card = screen.getByRole("group", { name: title });
      expect(within(card).getByRole("status")).toHaveTextContent("Denied");
    }
  });

  const scenarios = [
    [receiptTitle, true],
    [receiptTitle, false],
    [editTitle, true],
    [editTitle, false],
  ] as const;

  it.each(scenarios)(
    "keeps focus on %s through the response when approved is %s",
    async (title, approved) => {
      const id = "fixture-approval";
      const approve = vi.fn();
      const deny = vi.fn();
      const showCard = (
        state:
          | { state: "approval-requested"; approval: { id: string } }
          | {
              state: "approval-responded";
              approval: { id: string; approved: boolean };
            }
          | { state: "output-error"; errorText: string }
          | {
              state: "output-denied";
              approval: { id: string; approved: false };
            },
      ) =>
        title === receiptTitle ? (
          <ReceiptInsertApproval
            onApprove={approve}
            onDeny={deny}
            part={{ ...receipt, ...state }}
          />
        ) : (
          <FileEditApproval
            onApprove={approve}
            onDeny={deny}
            part={{ ...fileEdit, ...state }}
          />
        );
      const user = userEvent.setup();
      const { rerender } = render(
        showCard({ state: "approval-requested", approval: { id } }),
      );

      screen
        .getByRole("button", { name: approved ? "Approve" : "Deny" })
        .focus();
      await user.keyboard("{Enter}");
      expect(approved ? approve : deny).toHaveBeenCalledExactlyOnceWith(id);
      rerender(
        showCard({ state: "approval-responded", approval: { id, approved } }),
      );
      expect(document.activeElement).not.toBe(document.body);
      const card = screen.getByRole("group", { name: title });
      const status = within(card).getByRole("status");
      expect(card).toHaveFocus();

      rerender(
        showCard(
          approved
            ? { state: "output-error", errorText: refusal }
            : { state: "output-denied", approval: { id, approved: false } },
        ),
      );
      expect(card).toHaveFocus();
      expect(within(card).getByRole("status")).toBe(status);
      expect(status).toHaveTextContent(approved ? refusal : "Denied");
    },
  );
});
