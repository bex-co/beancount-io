import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { useMutation } from "@apollo/client/react";
import { BalanceForm } from "../balance-form";
import { TransactionForm } from "../transaction-form";

/**
 * The ledger refuses an entry for an error it would add, and cannot always tell
 * a right entry from a wrong one. New Entry names the error and asks, and only
 * then saves the entry as it is (w31-routine/807).
 */
vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ refetchQueries: async () => [] }),
  useMutation: vi.fn(),
  // No account directory: the account-availability check stays out of the way.
  useQuery: () => ({ data: undefined, loading: false }),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ primaryCurrency: "USD" }),
}));
const { field } = vi.hoisted(() => ({
  field:
    (label: string) =>
    ({
      value,
      onValueChange,
    }: {
      value: string;
      onValueChange: (value: string) => void;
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

const refusal = (extensions: object) =>
  new CombinedGraphQLErrors({
    errors: [{ message: "Validation failed for entries", extensions }],
  });
const addsError = () =>
  refusal({
    code: "VALIDATION_FAILED",
    newLedgerErrors:
      "The pad would count that day twice. Or send this write with allowInvalid and do that next (main.bean:12)",
  });
const SAYS =
  "This would add an error to your ledger: The pad would count that day twice. Or save this anyway and do that next (main.bean:12)If the entry is right as it is, you can save it anyway.";

let mutate: ReturnType<typeof vi.fn>;
beforeEach(() => {
  mutate = vi.fn();
  vi.mocked(useMutation).mockReturnValue([
    mutate,
    { loading: false },
  ] as unknown as ReturnType<typeof useMutation>);
});
const saved = {
  data: {
    bulkEntries: { success: true },
    appendLedgerText: { success: true },
  },
};
type Sent = { requestId: string; allowInvalid?: boolean };
const sent = () =>
  mutate.mock.calls.map(([{ variables }]) => {
    const { requestId: _, allowInvalid = false, ...entry } = variables as Sent;
    return { allowInvalid, entry };
  });

const type = (element: HTMLElement, value: string) =>
  fireEvent.change(element, { target: { value } });
const accounts = () => screen.getAllByRole("textbox", { name: "Account" });
const amounts = () => screen.getAllByRole("spinbutton");
const anyway = () => screen.queryByRole("button", { name: "Save anyway" });
const create = () => screen.getByRole("button", { name: /^Create/ });
const pressCreate = async () => {
  await waitFor(() => expect(create()).toBeEnabled());
  await userEvent.click(create());
};

const FORMS = [
  {
    name: "a transaction",
    Form: TransactionForm,
    fill: () => {
      type(accounts()[0]!, "Expenses:Food");
      type(amounts()[0]!, "62.10");
      type(accounts()[1]!, "Assets:Checking");
    },
  },
  {
    name: "a transaction that is sent as text",
    Form: TransactionForm,
    fill: () => {
      type(accounts()[0]!, "Assets:Broker");
      type(amounts()[0]!, "-5 VTI {} @ 200.00 EUR");
      type(accounts()[1]!, "Equity:Opening");
    },
  },
  {
    name: "a balance",
    Form: BalanceForm,
    fill: () => {
      type(accounts()[0]!, "Assets:Checking");
      type(amounts()[0]!, "6702.01");
    },
  },
];

describe.each(FORMS)("$name that would add an error", ({ Form, fill }) => {
  it("is saved as it is once the user has read the error and says so", async () => {
    mutate.mockRejectedValueOnce(addsError()).mockResolvedValue(saved);
    const onSuccess = vi.fn();
    render(<Form ledgerId="owner/ledger" onSuccess={onSuccess} />);
    fill();
    await pressCreate();

    expect(await screen.findByRole("alert")).toHaveTextContent(SAYS);
    expect(onSuccess).not.toHaveBeenCalled();

    await userEvent.click(anyway()!);
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    const [refused, allowed] = sent();
    expect(refused!.allowInvalid).toBe(false);
    expect(allowed).toEqual({ allowInvalid: true, entry: refused!.entry });
    expect(sent()).toHaveLength(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("is checked again once it is changed, or Create is pressed", async () => {
    mutate.mockRejectedValue(addsError());
    render(<Form ledgerId="owner/ledger" />);
    fill();
    await pressCreate();
    await screen.findByRole("alert");
    await pressCreate();
    await waitFor(() => expect(sent()).toHaveLength(2));
    await waitFor(() => expect(anyway()).toBeEnabled());

    type(accounts()[0]!, "Assets:Savings");
    await userEvent.click(anyway()!);
    await waitFor(() => expect(sent()).toHaveLength(3));
    expect(sent().map(({ allowInvalid }) => allowInvalid)).toEqual([
      false,
      false,
      false,
    ]);
    // It is asked about as it is now.
    await waitFor(() => expect(anyway()).toBeEnabled());
  });

  it("is not offered so after another refusal", async () => {
    mutate
      .mockRejectedValueOnce(addsError())
      .mockRejectedValueOnce(
        refusal({ code: "UNBALANCED", residual: "1 USD" }),
      );
    render(<Form ledgerId="owner/ledger" />);
    fill();
    await pressCreate();
    await waitFor(() => expect(anyway()).toBeEnabled());
    await pressCreate();
    await screen.findByText(/balance/, { selector: '[role="alert"] p' });
    expect(anyway()).toBeNull();
  });
});
