import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { useMutation } from "@apollo/client/react";
import { enUS } from "react-day-picker/locale/en-US";
import { BalanceForm } from "../balance-form";

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ refetchQueries: async () => [] }),
  useMutation: vi.fn(),
  // No account directory: the account-availability check stays out of the way.
  useQuery: () => ({ data: undefined, loading: false }),
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ primaryCurrency: "USD" }),
}));

vi.mock("@/common/hooks/use-date-locale", () => ({
  useDateLocale: () => enUS,
}));

const { field } = vi.hoisted(() => ({
  field:
    (label: string) =>
    ({
      value,
      onValueChange,
    }: {
      value: string;
      onValueChange: (v: string) => void;
    }) => (
      <input
        aria-label={label}
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
      />
    ),
}));

vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: field("Account"),
  CurrencyCombobox: field("Currency"),
}));

const RULE =
  "A balance is checked at the start of its date, before that day's transactions. For a statement's closing balance, use the day after the statement ends.";

// The ledger's own diagnostic for the statement's closing balance dated the
// statement's last day, when the account moved that day (w5/1415).
const BALANCE_FAILED =
  "Balance failed for Assets:Bank:Checking: expected 6702.01 USD, got 6764.11 USD (main.bean:89)";
const wouldBreak = () =>
  new CombinedGraphQLErrors({
    errors: [
      {
        message: `Validation failed for entries: adding these entries would introduce 1 new bean-check error: ${BALANCE_FAILED}`,
        extensions: {
          code: "VALIDATION_FAILED",
          field: "entries",
          newLedgerErrors: BALANCE_FAILED,
        },
      },
    ],
  });

let mutate: ReturnType<typeof vi.fn>;
beforeEach(() => {
  mutate = vi.fn();
  vi.mocked(useMutation).mockReturnValue([
    mutate,
    { loading: false },
  ] as unknown as ReturnType<typeof useMutation>);
});

const dateInput = () => screen.getByRole("textbox", { name: "Date" });
const amountInput = () => screen.getByRole("spinbutton");
const create = () =>
  screen.getByRole("button", { name: "Create Balance Entry" });
const nextDayButton = () =>
  screen.queryByRole("button", { name: /^Use the next day/ });
const sentDate = (call: number) =>
  (
    mutate.mock.calls[call]![0] as {
      variables: { entries: { balance: { date: string } }[] };
    }
  ).variables.entries[0]!.balance.date;

async function submitStatementBalance(date = "2026-08-20") {
  render(<BalanceForm ledgerId="owner/ledger" />);
  fireEvent.change(dateInput(), { target: { value: date } });
  fireEvent.blur(dateInput());
  fireEvent.change(screen.getByRole("textbox", { name: "Account" }), {
    target: { value: "Assets:Bank:Checking" },
  });
  fireEvent.change(amountInput(), {
    target: { value: "6702.01" },
  });
  await waitFor(() => expect(create()).toBeEnabled());
  await userEvent.click(create());
  await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(create()).toBeEnabled());
}

describe("New Entry's Balance tab says when a balance is checked (w5/1415)", () => {
  it("describes the Date and Amount fields with the start-of-day rule", () => {
    render(<BalanceForm ledgerId="owner/ledger" />);

    expect(screen.getByText(RULE)).toBeVisible();
    expect(dateInput()).toHaveAccessibleDescription(RULE);
    expect(amountInput()).toHaveAccessibleDescription(RULE);
    expect(nextDayButton()).toBeNull();
  });

  it("keeps a field's own error in its description beside the rule", async () => {
    render(<BalanceForm ledgerId="owner/ledger" />);
    fireEvent.change(amountInput(), {
      target: { value: "12abc" },
    });

    await waitFor(() =>
      expect(amountInput()).toHaveAccessibleDescription(
        `${RULE} Amount must be a valid number`,
      ),
    );
  });

  it("offers the next day after a refusal, and moves only the date", async () => {
    mutate
      .mockRejectedValueOnce(wouldBreak())
      .mockResolvedValueOnce({ data: { bulkEntries: { success: true } } });
    await submitStatementBalance();

    // The refusal is the ledger's, unchanged, and the rule stays beside it.
    expect(
      await screen.findByText(
        `This would add an error to your ledger: ${BALANCE_FAILED}`,
      ),
    ).toBeVisible();
    expect(screen.getByText(RULE)).toBeVisible();

    await userEvent.click(
      screen.getByRole("button", { name: "Use the next day, 2026-08-21" }),
    );

    // Only the date changed, nothing was sent, and Create is next.
    expect(dateInput()).toHaveValue("2026-08-21");
    expect(screen.getByRole("textbox", { name: "Account" })).toHaveValue(
      "Assets:Bank:Checking",
    );
    expect(amountInput()).toHaveValue("6702.01");
    expect(screen.getByRole("textbox", { name: "Currency" })).toHaveValue(
      "USD",
    );
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(create()).toHaveFocus();
    expect(nextDayButton()).toBeNull();

    // Create then saves the balance under the next day.
    await userEvent.click(create());
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2));
    expect(sentDate(0)).toBe("2026-08-20");
    expect(sentDate(1)).toBe("2026-08-21");
    await waitFor(() =>
      expect(screen.queryByText(/^This would add an error/)).toBeNull(),
    );
  });

  it("rolls a month's last day over to the next month", async () => {
    mutate.mockRejectedValueOnce(wouldBreak());
    await submitStatementBalance("2026-02-28");

    expect(
      await screen.findByRole("button", {
        name: "Use the next day, 2026-03-01",
      }),
    ).toBeVisible();
  });

  it("withdraws the offer once the reader picks another date", async () => {
    mutate.mockRejectedValueOnce(wouldBreak());
    await submitStatementBalance();
    expect(
      await screen.findByRole("button", {
        name: "Use the next day, 2026-08-21",
      }),
    ).toBeVisible();

    fireEvent.change(dateInput(), { target: { value: "2026-08-25" } });
    fireEvent.blur(dateInput());

    await waitFor(() => expect(nextDayButton()).toBeNull());
  });

  it("does not offer it when the write never reached the ledger", async () => {
    mutate.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await submitStatementBalance();

    expect(await screen.findByText(/^Connection problem/)).toBeVisible();
    expect(nextDayButton()).toBeNull();
  });
});
