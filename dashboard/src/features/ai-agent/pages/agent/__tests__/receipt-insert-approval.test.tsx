import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ReceiptInsertApproval } from "../receipt-insert-approval";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it.each([
  ["America/Los_Angeles", null, "2026-12-01"],
  ["America/Los_Angeles", "", "2026-12-01"],
  ["America/Los_Angeles", "2026-11-30", "2026-11-30"],
  ["Asia/Tokyo", null, "2026-12-02"],
])(
  "shows the receipt date in %s when the input is %j",
  (zone, date, expected) => {
    vi.stubEnv("TZ", zone);
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-12-02T02:30:00Z"),
    });
    render(
      <ReceiptInsertApproval
        part={{
          type: "tool-insertReceiptTransaction",
          state: "approval-requested",
          toolCallId: "receipt-tool-call",
          approval: { id: "receipt-approval" },
          input: {
            receiptObjectKey: "synthetic-receipt",
            date,
            payee: "Fixture store",
            description: "Supplies",
            amount: "12.34",
            currency: "USD",
            expenseAccount: "Expenses:Supplies",
            paymentAccount: "Assets:Cash",
            documentAccount: "Expenses:Supplies",
          },
        }}
        onApprove={vi.fn()}
        onDeny={vi.fn()}
      />,
    );

    expect(screen.getByText(expected, { exact: true })).toBeVisible();
  },
);
