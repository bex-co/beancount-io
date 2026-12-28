import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TransactionConfigForm } from "../transaction-config-form";
import { buildParsedRow } from "../../../../utils/csv-validator";
import type { ImportConfigDraft } from "../../../../lib/import-config-draft";
import type { ImportResult, ImportTransaction } from "../../../../types";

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
});
