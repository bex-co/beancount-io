import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { TransactionConfigForm } from "../transaction-config-form";
import { buildParsedRow } from "../../../../utils/csv-validator";
import type { ImportConfigDraft } from "../../../../lib/import-config-draft";
import type {
  ImportResult,
  ImportTransaction,
  SubmitImport,
} from "../../../../types";

/**
 * Import goes in batches the server takes (w5/1532). When it refuses one
 * after the first, the earlier batches are in the ledger: Configure says how
 * many landed and unselects them, so Import sends only the rest.
 */

// The duplicate check reads the ledger; these rows are new (w2/122).
vi.mock("../../../../hooks/use-import-duplicates", () => ({
  useImportDuplicates: () => new Set<string>(),
}));
// No account directory: the account-availability check stays out of the way.
vi.mock("@apollo/client/react", () => ({
  useQuery: () => ({ data: undefined, loading: false }),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ primaryCurrency: "USD", ledgerData: { options: {} } }),
}));
vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: ({ value }: { value: string }) => (
    <input aria-label="account" value={value} readOnly />
  ),
  CurrencyCombobox: ({ value }: { value: string }) => (
    <input aria-label="currency" value={value} readOnly />
  ),
}));
vi.mock("../../../../hooks/use-ai-categorization", () => ({
  useAICategorization: () => ({
    categorizeTransactions: vi.fn(),
    loading: false,
  }),
}));

const rows = Array.from({ length: 5 }, (_, index) =>
  buildParsedRow({
    id: `row-${index + 1}`,
    date: `2026-01-0${index + 1}`,
    payee: `Payee ${index + 1}`,
    description: `Item ${index + 1}`,
    amountInput: `-${index + 1}`,
  }),
);

const draft: ImportConfigDraft = {
  sourceAccount: "Assets:Bank:Checking",
  defaultCurrency: "USD",
  rows: Object.fromEntries(
    rows.map((row) => [
      row.id,
      { targetAccount: "Expenses:Food", selected: true },
    ]),
  ),
};

describe("Configure after a partial import (w5/1532)", () => {
  it("unselects the rows that landed, says so, and sends only the rest", async () => {
    const user = userEvent.setup();
    const onSubmit = vi
      .fn<(transactions: ImportTransaction[]) => Promise<ImportResult>>()
      .mockResolvedValueOnce({
        success: false,
        successCount: 3,
        message: "Account Expenses:Food was closed",
      })
      .mockResolvedValueOnce({ success: true, successCount: 2, message: null });
    render(
      <TransactionConfigForm
        rows={rows}
        ledgerId="owner/ledger"
        configDraft={draft}
        onConfigDraftChange={() => {}}
        onSubmit={onSubmit}
        onBack={() => {}}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Import 5 Transactions" }),
    );

    expect(
      await screen.findByText(
        "The first 3 transactions were imported and are now unselected. The rest were not imported: Account Expenses:Food was closed",
      ),
    ).toBeInTheDocument();
    const selected = (row: number) =>
      screen.getByRole("checkbox", { name: `Select transaction ${row}` });
    for (const row of [1, 2, 3]) expect(selected(row)).not.toBeChecked();
    for (const row of [4, 5]) expect(selected(row)).toBeChecked();

    const importRest = await screen.findByRole("button", {
      name: "Import 2 Transactions",
    });
    await waitFor(() => expect(importRest).toBeEnabled());
    await user.click(importRest);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(onSubmit.mock.calls[1][0].map((txn) => txn.payee)).toEqual([
      "Payee 4",
      "Payee 5",
    ]);
  });

  it("asks whether to import the rest anyway when it would add an error (w31-routine/807)", async () => {
    const user = userEvent.setup();
    const allow = vi.fn();
    const onSubmit = vi
      .fn<SubmitImport>()
      .mockResolvedValueOnce({
        success: false,
        successCount: 3,
        message: "Unused Pad entry (main.bean:11)",
        allow,
      })
      .mockResolvedValueOnce({
        success: false,
        successCount: 0,
        message: "Account Expenses:Food was closed",
      });
    render(
      <TransactionConfigForm
        rows={rows}
        ledgerId="owner/ledger"
        configDraft={draft}
        onConfigDraftChange={() => {}}
        onSubmit={onSubmit}
        onBack={() => {}}
      />,
    );
    await user.click(
      screen.getByRole("button", { name: "Import 5 Transactions" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The rest were not imported: Unused Pad entry (main.bean:11)If the transactions are right as they are, you can import them anyway.",
    );
    expect(allow).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Import anyway" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(allow).toHaveBeenCalledTimes(1);
    expect(allow.mock.invocationCallOrder[0]).toBeLessThan(
      onSubmit.mock.invocationCallOrder[1]!,
    );
    expect(onSubmit.mock.calls[1]![0].map((txn) => txn.payee)).toEqual([
      "Payee 4",
      "Payee 5",
    ]);
    // Another refusal has nothing to allow.
    await screen.findByText("Account Expenses:Food was closed");
    expect(screen.queryByRole("button", { name: "Import anyway" })).toBeNull();
    expect(screen.getByRole("button", { name: /^Import 2/ })).toHaveFocus();
  });

  it("does not say that the rest was not imported when the answer was lost (w31-routine/783)", async () => {
    const user = userEvent.setup();
    const unanswered = { requestId: "lost", count: 1, known: false };
    const onSubmit = vi
      .fn<SubmitImport>()
      .mockResolvedValueOnce({
        success: false,
        successCount: 3,
        message: "No answer.",
        unanswered,
      })
      .mockResolvedValue({ success: true, successCount: 1, message: null });
    function Workflow() {
      const [configDraft, setConfigDraft] = useState(draft);
      return (
        <TransactionConfigForm
          rows={rows}
          ledgerId="owner/ledger"
          configDraft={configDraft}
          onConfigDraftChange={setConfigDraft}
          onSubmit={onSubmit}
          onBack={() => {}}
        />
      );
    }
    render(<Workflow />);
    await user.click(
      screen.getByRole("button", { name: "Import 5 Transactions" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Import not confirmedThe first 3 transactions were imported and are now unselected. The rest are not confirmed: No answer.",
    );

    // Row 4 went out without an answer; row 5 was never sent, and is its own.
    const importRest = () =>
      user.click(screen.getByRole("button", { name: /^Import \d/ }));
    await importRest();
    expect(onSubmit.mock.calls[1][2]).toBe("lost");
    await user.click(
      screen.getByRole("checkbox", { name: "Select transaction 4" }),
    );
    await importRest();
    expect(onSubmit.mock.calls[2]).toHaveLength(2);
  });
});
