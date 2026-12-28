import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TransactionConfigForm } from "../transaction-config-form";
import type {
  ImportResult,
  ImportTransaction,
  ParsedRow,
} from "../../../../types";
import type { ImportConfigDraft } from "../../../../lib/import-config-draft";
import type { AddEntryInput } from "@/graphql/definitions";

/**
 * Smart Import took any account for any row and learned only from the
 * ledger's refusal of the whole batch that one was never opened, opened after
 * the row, or closed before it (w5/1277). Configure now says so under the
 * field, holds Import, and can open a new name in the same batch.
 */
vi.mock("@apollo/client/react", () => ({
  useQuery: (document: { definitions: { name?: { value: string } }[] }) =>
    document.definitions[0]?.name?.value === "GetLedgerAccountDirectives"
      ? {
          data: {
            getLedgerAccountDirectives: [
              ["Assets:Bank:Checking", "2026-01-01", null],
              ["Expenses:Coffee", "2026-01-01", null],
              ["Expenses:Groceries", "2026-01-01", null],
              ["Income:Salary", "2026-01-01", null],
              ["Assets:OldBank", "2025-01-01", "2025-12-31"],
            ].map(([account, openedAt, closedAt]) => ({
              account,
              openedAt,
              closedAt,
            })),
          },
          loading: false,
        }
      : {
          data: {
            getLedger: {
              options: {
                nameAssets: "Assets",
                nameLiabilities: "Liabilities",
                nameEquity: "Equity",
                nameIncome: "Income",
                nameExpenses: "Expenses",
              },
            },
          },
          loading: false,
        },
}));

vi.mock("../../../../hooks/use-import-duplicates", () => ({
  useImportDuplicates: () => new Set<string>(),
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ primaryCurrency: "USD", ledgerData: { options: {} } }),
}));

vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: ({
    value,
    onValueChange,
    placeholder,
    disabled,
    "aria-invalid": invalid,
  }: {
    value: string;
    onValueChange: (value: string) => void;
    placeholder?: string;
    disabled?: boolean;
    "aria-invalid"?: boolean;
  }) => (
    <input
      aria-label={placeholder}
      aria-invalid={invalid}
      disabled={disabled}
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    />
  ),
  CurrencyCombobox: ({ value }: { value: string }) => (
    <input aria-label="Currency" value={value} readOnly />
  ),
}));

vi.mock("../../../../hooks/use-ai-categorization", () => ({
  useAICategorization: () => ({
    categorizeTransactions: vi.fn(),
    loading: false,
  }),
}));

const row = (
  id: string,
  date: string,
  payee: string,
  amountInput: string,
): ParsedRow => ({
  id,
  date,
  payee,
  description: payee,
  amount: Number(amountInput),
  amountInput,
});

const FILE = [
  row("cafe", "2026-09-01", "Cafe", "-4.50"),
  row("market", "2026-09-02", "Market", "-45.67"),
  row("employer", "2026-09-03", "Employer", "2500.00"),
];

const TARGETS: Record<string, string> = {
  cafe: "Expenses:Coffee",
  market: "Expenses:Groceries",
  employer: "Income:Salary",
};

const onSubmit = vi.fn<
  (
    transactions: ImportTransaction[],
    openEntries?: readonly AddEntryInput[],
  ) => Promise<ImportResult>
>(async (transactions) => ({
  success: true,
  message: null,
  successCount: transactions.length,
}));

beforeEach(() => {
  onSubmit.mockClear();
});

function renderForm({
  rows = FILE,
  source = "Assets:Bank:Checking",
  targets = TARGETS,
}: {
  rows?: ParsedRow[];
  source?: string;
  targets?: Record<string, string>;
} = {}) {
  const draft: ImportConfigDraft = {
    sourceAccount: source,
    defaultCurrency: "USD",
    rows: Object.fromEntries(
      rows.map((r) => [
        r.id,
        { targetAccount: targets[r.id] ?? "", selected: true },
      ]),
    ),
  };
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
  return userEvent.setup();
}

const sourceField = () =>
  screen.getByRole("textbox", { name: "Select source account..." });
const targetField = (index: number) =>
  screen.getAllByRole("textbox", { name: "Select account..." })[index]!;
const importButton = () => screen.getByRole("button", { name: /^Import \d/ });

describe("Configure checks each row's accounts against its date (w5/1277)", () => {
  it("names a target the ledger never opened, holds Import, and opens it in the batch when chosen", async () => {
    const user = renderForm({
      targets: { ...TARGETS, market: "Expenses:Food:Grocery" },
    });

    expect(
      await screen.findByText(
        "Expenses:Food:Grocery isn't open in this ledger.",
      ),
    ).toBeInTheDocument();
    expect(targetField(1)).toHaveAttribute("aria-invalid", "true");
    expect(targetField(0)).toHaveAttribute("aria-invalid", "false");
    expect(sourceField()).toHaveAttribute("aria-invalid", "false");
    expect(
      screen.getByText(
        "1 row uses an account the ledger can't post to on its date. Change the account or deselect the row before importing.",
      ),
    ).toBeInTheDocument();
    expect(importButton()).toBeDisabled();

    await user.click(
      screen.getByRole("checkbox", {
        name: "Also open Expenses:Food:Grocery on 2026-09-02",
      }),
    );
    await waitFor(() => expect(importButton()).toBeEnabled());
    await user.click(importButton());

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const [transactions, openEntries] = onSubmit.mock.calls[0]!;
    expect(transactions).toHaveLength(3);
    expect(openEntries).toEqual([
      {
        type: "OPEN",
        open: {
          date: "2026-09-02",
          account: "Expenses:Food:Grocery",
          currencies: [],
        },
      },
    ]);
  });

  it("refuses a half-typed source on every row and lets a fix clear it", async () => {
    renderForm({ source: "Assets:Bank:Ch" });

    expect(
      await screen.findByText("Assets:Bank:Ch isn't open in this ledger."),
    ).toBeInTheDocument();
    expect(sourceField()).toHaveAttribute("aria-invalid", "true");
    // A new name opens on the earliest row that names it.
    expect(
      screen.getByRole("checkbox", {
        name: "Also open Assets:Bank:Ch on 2026-09-01",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/^3 rows use accounts the ledger can't post to/),
    ).toBeInTheDocument();
    expect(importButton()).toBeDisabled();

    fireEvent.change(sourceField(), {
      target: { value: "Assets:Bank:Checking" },
    });

    await waitFor(() => expect(importButton()).toBeEnabled());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(sourceField()).toHaveAttribute("aria-invalid", "false");
  });

  it("names the first row a source opened later cannot post on, until that row is deselected", async () => {
    const user = renderForm({
      rows: [row("early", "2025-12-15", "Early", "-1.00"), ...FILE.slice(1)],
      targets: { ...TARGETS, early: "Expenses:Coffee" },
    });

    expect(
      await screen.findByText(
        "Assets:Bank:Checking opens on 2026-01-01, after row 1 (2025-12-15).",
      ),
    ).toBeInTheDocument();
    // The row's own target opens on the same day.
    expect(
      screen.getByText(
        "Expenses:Coffee opens on 2026-01-01, after this entry.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /Also open/ })).toBeNull();
    expect(importButton()).toBeDisabled();

    await user.click(
      screen.getByRole("checkbox", { name: "Select transaction 1" }),
    );

    await waitFor(() => expect(importButton()).toBeEnabled());
    expect(screen.queryByText(/opens on 2026-01-01/)).not.toBeInTheDocument();
  });

  it("names a source closed before a row and offers no reopen", async () => {
    renderForm({ source: "Assets:OldBank" });

    expect(
      await screen.findByText(
        "Assets:OldBank was closed on 2025-12-31, before row 1 (2026-09-01).",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /Also open/ })).toBeNull();
    expect(importButton()).toBeDisabled();
  });

  it("imports a file whose accounts are all open exactly as before", async () => {
    const user = renderForm();

    await waitFor(() => expect(importButton()).toBeEnabled());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.click(importButton());

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    const [transactions, openEntries] = onSubmit.mock.calls[0]!;
    expect(transactions.map((txn) => txn.targetAccount)).toEqual([
      "Expenses:Coffee",
      "Expenses:Groceries",
      "Income:Salary",
    ]);
    expect(openEntries).toEqual([]);
  });
});
