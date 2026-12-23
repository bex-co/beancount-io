import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation } from "@apollo/client/react";
import { TransactionForm } from "../transaction-form";

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ refetchQueries: async () => [] }),
  useMutation: vi.fn(),
  // No account directory: the account-availability check stays out of the way.
  useQuery: () => ({ data: undefined, loading: false }),
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ primaryCurrency: "USD" }),
}));

// vi.mock is hoisted above top-level declarations, so the stub lives here.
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
  PayeesCombobox: () => <input aria-label="Payee" />,
  NarrationsCombobox: () => <input aria-label="Narration" />,
}));

const create = () =>
  screen.getByRole("button", { name: "Create Transaction Entry" });
const amount = (index: number) => screen.getAllByRole("spinbutton")[index]!;

/**
 * The form-level alert speaks for the last attempt only (w3-routine/682). An attempt
 * the field check refuses sends nothing, so the network failure of the one
 * before it must not stay above the draft as if this one had met it too.
 */
describe("New Entry's alert after a refused retry", () => {
  let addTransaction: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    // The browser's own fetch failure: the request never reached the server.
    addTransaction = vi
      .fn()
      .mockRejectedValue(new TypeError("Failed to fetch"));
    vi.mocked(useMutation).mockReturnValue([
      addTransaction,
      { loading: false },
    ] as unknown as ReturnType<typeof useMutation>);
  });

  it("drops the connection alert when the field check refuses the retry", async () => {
    render(<TransactionForm ledgerId="owner/ledger" />);
    fireEvent.change(screen.getAllByRole("textbox", { name: "Account" })[0]!, {
      target: { value: "Expenses:Food" },
    });
    fireEvent.change(amount(0), { target: { value: "10" } });
    fireEvent.change(screen.getAllByRole("textbox", { name: "Account" })[1]!, {
      target: { value: "Assets:Cash" },
    });
    fireEvent.change(amount(1), { target: { value: "-10" } });

    // Steps 1–2: the write fails in the network, and the alert says so.
    await userEvent.click(create());
    await waitFor(() => expect(addTransaction).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/^Connection problem/)).toBeInTheDocument();
    await waitFor(() => expect(create()).toBeEnabled());

    // Step 3: an amount the field check refuses, and Create again.
    fireEvent.change(amount(0), { target: { value: "10+5" } });
    await userEvent.click(create());
    await waitFor(() => expect(create()).toBeEnabled());

    // Nothing was sent, and the one alert left is the field's own message.
    expect(addTransaction).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/^Connection problem/)).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Amount must be a valid number",
    );
  });
});
