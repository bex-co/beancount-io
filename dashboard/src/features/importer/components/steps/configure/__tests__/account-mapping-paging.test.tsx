import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FormProvider, useForm, useWatch } from "react-hook-form";
import { describe, expect, it, vi } from "vitest";
import { AccountMappingTable } from "../account-mapping-table";

/**
 * Configure mounted a target-account combobox per transaction, so a year of
 * a busy account never became usable there either (w5/1532). It mounts one
 * page of the filtered rows; select all still covers every filtered row.
 */

vi.mock("@/common/lib/errors/error-message", () => ({
  useErrorMessage: () => (error: unknown) => String(error),
}));

vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: () => <div data-testid="account-combobox" />,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

type Transaction = {
  id: string;
  rowIndex: number;
  date: string;
  payee: string;
  description: string;
  amount: number;
  amountInput: string;
  amountDecimal: string;
  targetAccount: string;
  selected: boolean;
};

type FormData = {
  sourceAccount: string;
  defaultCurrency: string;
  transactions: Transaction[];
};

const transactionsOf = (count: number): Transaction[] =>
  Array.from({ length: count }, (_, index) => ({
    id: `row-${index}`,
    rowIndex: index,
    date: "2026-01-01",
    payee: `Payee ${index + 1}`,
    description: `Item ${index + 1}`,
    amount: -(index + 1),
    amountInput: `-${index + 1}`,
    amountDecimal: `-${index + 1}`,
    targetAccount: "Expenses:Misc",
    selected: true,
  }));

function SelectedCount() {
  const transactions = useWatch<FormData, "transactions">({
    name: "transactions",
  });
  return (
    <span data-testid="selected">
      {transactions.filter((txn) => txn.selected).length}
    </span>
  );
}

function Harness({ transactions }: { transactions: Transaction[] }) {
  const form = useForm<FormData>({
    defaultValues: { sourceAccount: "", defaultCurrency: "USD", transactions },
  });
  return (
    <FormProvider {...form}>
      <AccountMappingTable control={form.control} ledgerId="demo/books" />
      <SelectedCount />
    </FormProvider>
  );
}

// By label, not by role and name: matching the names of 100 rows by role takes
// about 0.2s a call here, and several times that on a busy CI runner.
const rowCheckboxes = () =>
  screen.queryAllByLabelText(/^Select transaction \d+$/);

describe("AccountMappingTable paging (w5/1532)", () => {
  it("announces the matched transactions before the pager is needed", async () => {
    const user = userEvent.setup();
    const transactions = transactionsOf(3);
    transactions[0].description = "COFFEE";
    const { container } = render(<Harness transactions={transactions} />);
    const search = screen.getByPlaceholderText("Search by description...");

    await user.type(search, "COFFEE");
    const status = container.querySelector('[aria-live="polite"]');
    expect(status).toHaveTextContent("1 of 3 transactions");
    expect(search).toHaveAttribute("aria-label", "Search by description...");
    expect(search).toHaveAttribute("type", "search");

    await user.clear(search);
    await user.type(search, "zzzz");
    expect(status).toHaveTextContent("0 of 3 transactions");
    expect(status).toHaveTextContent("No transactions match your filters");
    expect(search).toHaveFocus();
  });

  it("mounts one page of 5,000 transactions", () => {
    render(<Harness transactions={transactionsOf(5000)} />);

    expect(screen.getAllByTestId("account-combobox")).toHaveLength(100);
    expect(rowCheckboxes()).toHaveLength(100);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Showing 1–100 of 5,000",
    );
  });

  it("pages the filtered rows, and select all covers every one of them", async () => {
    const user = userEvent.setup();
    render(<Harness transactions={transactionsOf(250)} />);

    const pages = () => screen.getByRole("navigation", { name: "pagination" });
    await user.click(within(pages()).getByRole("button", { name: "3" }));
    expect(rowCheckboxes()[0]).toHaveAccessibleName("Select transaction 201");

    // "Item 1", "Item 10"–"Item 19" and "Item 100"–"Item 199": 111 rows.
    // Pasted, because each typed key renders the page of 100 rows again.
    await user.click(screen.getByPlaceholderText("Search by description..."));
    await user.paste("Item 1");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Showing 1–100 of 111",
    );
    expect(rowCheckboxes()).toHaveLength(100);

    await user.click(screen.getByLabelText("Select all visible rows"));
    expect(screen.getByTestId("selected")).toHaveTextContent("139");

    await user.click(within(pages()).getByRole("button", { name: "2" }));
    expect(rowCheckboxes()).toHaveLength(11);
    for (const checkbox of rowCheckboxes()) expect(checkbox).not.toBeChecked();
  });
});
