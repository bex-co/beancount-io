import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMutation, useQuery } from "@apollo/client/react";
import i18n from "@/i18n";
import { AddBudgetDialog } from "../add-budget-dialog";

/**
 * Add Budget checked only the amount's length: German `1.234` went out as
 * 1.234 and `1,234` as typed, for the ledger to refuse (w5/1473). An amount
 * that could mean two things, or none, is now held back on the client.
 * Messages are the English catalog's; the language is set per test.
 */
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerData: { options: { nameIncome: "Income" } } }),
}));

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ refetchQueries: async () => [] }),
  useMutation: vi.fn(),
  useQuery: vi.fn(),
}));

const { field } = vi.hoisted(() => ({
  field:
    (testId: string) =>
    ({
      value,
      onValueChange,
    }: {
      value: string;
      onValueChange: (v: string) => void;
    }) => (
      <input
        data-testid={testId}
        value={value}
        onChange={(e) => onValueChange(e.target.value)}
      />
    ),
}));
vi.mock("@/common/components/ledger-comboboxes/account-combobox", () => ({
  AccountCombobox: field("account-combobox"),
}));
vi.mock("@/common/components/ledger-comboboxes/currency-combobox", () => ({
  CurrencyCombobox: field("currency-combobox"),
}));

const mutate = vi.fn();

beforeEach(() => {
  mutate.mockReset();
  mutate.mockResolvedValue({ data: { bulkEntries: { success: true } } });
  vi.mocked(useMutation).mockReturnValue([
    mutate,
    { loading: false },
  ] as unknown as ReturnType<typeof useMutation>);
  vi.mocked(useQuery).mockReturnValue({
    data: undefined,
    loading: false,
    error: undefined,
  } as ReturnType<typeof useQuery>);
});

afterEach(async () => {
  await i18n.changeLanguage("en");
});

function budget(text: string) {
  render(
    <AddBudgetDialog open onOpenChange={() => {}} ledgerId="owner/ledger" />,
  );
  fireEvent.change(screen.getByTestId("account-combobox"), {
    target: { value: "Expenses:Groceries" },
  });
  fireEvent.change(screen.getByRole("spinbutton", { name: /amount/i }), {
    target: { value: text },
  });
  return screen.getByRole("button", { name: /add budget/i });
}

const sentNumber = () =>
  mutate.mock.calls[0]![0].variables.entries[0].budget.amount.number;

describe("Add Budget with an ambiguous amount", () => {
  it.each([
    ["de", "4.500", "4500", "4500"],
    ["fr", "1.234", "1,234", "1.234"],
    ["es", "1,234", "1234", "1234"],
    ["ru", "4.500", "4,500", "4.500"],
  ])(
    "in %s, %s is held until a reading is chosen; %s adds %s",
    async (language, text, choice, booked) => {
      await i18n.changeLanguage(language);
      const user = userEvent.setup();
      const add = budget(text);

      await waitFor(() => expect(add).toBeDisabled());
      expect(
        screen.getByText(/^Which amount do you mean by/),
      ).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: choice }));
      await waitFor(() => expect(add).toBeEnabled());
      await user.click(add);
      await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
      expect(sentNumber()).toBe(booked);
    },
  );

  it("refuses an amount that is no number at all before sending it", async () => {
    const add = budget("1,2,3");
    expect(
      await screen.findByText("Amount must be a valid number"),
    ).toBeInTheDocument();
    expect(add).toBeDisabled();
  });

  it.each([
    ["en", "1,234", "1234"],
    ["en", "1.234", "1.234"],
    ["de", "1.234,50", "1234.50"],
  ])("still adds %s %s as %s", async (language, text, booked) => {
    await i18n.changeLanguage(language);
    const add = budget(text);
    await waitFor(() => expect(add).toBeEnabled());
    await userEvent.setup().click(add);
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    expect(sentNumber()).toBe(booked);
  });
});
