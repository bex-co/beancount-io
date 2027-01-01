import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "@apollo/client/react";
import { requestIdLedger } from "@/test/request-id-ledger";
import { AddBudgetDialog } from "../add-budget-dialog";

/**
 * The answer to a budget save was lost, the user corrected the amount and
 * saved again: the ledger then held both budgets. The dialog runs here on a
 * stand-in server that takes one entry under each request id, as New Entry
 * does since w31-routine/784 and mobile's Add Budget since w31-routine/785.
 */
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerData: { options: { nameIncome: "Income" } } }),
}));

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ refetchQueries: async () => [] }),
  useMutation: vi.fn(),
  useQuery: vi.fn(),
}));

vi.mock("@/common/components/ledger-comboboxes/account-combobox", () => ({
  AccountCombobox: ({
    value,
    onValueChange,
  }: {
    value: string;
    onValueChange: (v: string) => void;
  }) => (
    <input
      data-testid="account-combobox"
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
    />
  ),
}));

vi.mock("@/common/components/ledger-comboboxes/currency-combobox", () => ({
  CurrencyCombobox: ({
    value,
    onValueChange,
  }: {
    value: string;
    onValueChange: (v: string) => void;
  }) => (
    <input
      data-testid="currency-combobox"
      value={value}
      onChange={(e) => onValueChange(e.target.value)}
    />
  ),
}));

vi.mock("@/common/components/ui/date-picker", () => ({
  DatePicker: ({
    value,
    onChange,
  }: {
    value: string | undefined;
    onChange: (d: string | undefined) => void;
  }) => (
    <input
      data-testid="date-picker"
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
      readOnly
    />
  ),
}));

let server: ReturnType<typeof requestIdLedger>;
const amount = () => screen.getByRole("spinbutton", { name: /amount/i });
const saveButton = () => screen.getByRole("button", { name: /add budget/i });

async function save() {
  await waitFor(() => expect(saveButton()).toBeEnabled());
  await userEvent.click(saveButton());
  // The write settles, success or failure, and the button is live again.
  await waitFor(() => expect(saveButton()).toBeEnabled());
}

const question = () =>
  screen
    .queryByText("An earlier save of this entry may already be in your ledger")
    ?.closest('[role="alert"]') ?? null;

describe("A budget corrected after a lost answer", () => {
  beforeEach(() => {
    server = requestIdLedger();
    vi.mocked(useMutation).mockReturnValue([
      async ({
        variables: { requestId, ...request },
      }: {
        variables: { requestId: string };
      }) => {
        await server.write({ requestId, request });
        return { data: { bulkEntries: { success: true } } };
      },
      { loading: false },
    ] as unknown as ReturnType<typeof useMutation>);
    vi.mocked(useQuery).mockReturnValue({
      data: undefined,
      loading: false,
      error: undefined,
    } as ReturnType<typeof useQuery>);
  });

  it("is not saved beside the first one, and nothing typed is lost", async () => {
    server.outcomes.push("answer lost");
    render(
      <AddBudgetDialog
        open
        onOpenChange={vi.fn()}
        ledgerId="o/l"
        onSuccess={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByTestId("account-combobox"), {
      target: { value: "Expenses:Groceries" },
    });
    await userEvent.type(amount(), "500");
    await save();
    expect(server.entries).toHaveLength(1);
    expect(question()).toBeNull();

    fireEvent.change(amount(), { target: { value: "50" } });
    await save();

    expect(server.entries).toHaveLength(1);
    expect(question()).not.toBeNull();
    expect(amount()).toHaveValue("50");

    // The Journal lists transactions and balances at first: the link asks for
    // the kind in question too.
    expect(
      screen.getByRole("link", { name: /View Journal/ }).getAttribute("href"),
    ).toMatch(
      /^\/ledger\/o\/l\/journal\?time=\d{4}-\d\d-\d\d&showEntryType=Custom$/,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Save as another entry" }),
    );
    await waitFor(() => expect(server.entries).toHaveLength(2));
  });
});
