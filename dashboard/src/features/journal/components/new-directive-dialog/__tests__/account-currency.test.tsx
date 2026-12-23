import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation } from "@apollo/client/react";
import { BalanceForm } from "../balance-form";
import { TransactionForm } from "../transaction-form";

/**
 * A posting on an account the ledger opened for one currency takes that
 * currency, as Fava's form offers only the account's own. Before, every
 * posting stayed in the ledger's currency: `Expenses:Vacation` (`open …
 * VACHR`) went out as `8 USD` and the ledger refused the entry (w5/1475,
 * w0/m13).
 */
const OPEN = "2026-01-01";
const directives = [
  { account: "Expenses:Vacation", currencies: ["VACHR"] },
  { account: "Assets:US:Hoogle:Vacation", currencies: ["VACHR"] },
  { account: "Assets:Bank:N26", currencies: ["EUR"] },
  { account: "Assets:Broker", currencies: ["GLD", "VHT"] },
  { account: "Expenses:Food:Groceries", currencies: [] },
  { account: "Assets:Cash", currencies: [] },
].map((item) => ({ ...item, openedAt: OPEN, closedAt: null }));

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ refetchQueries: async () => [] }),
  useMutation: vi.fn(),
  useQuery: (document: { definitions: { name?: { value: string } }[] }) =>
    document.definitions[0]?.name?.value === "GetLedgerAccountDirectives"
      ? { data: { getLedgerAccountDirectives: directives }, loading: false }
      : { data: undefined, loading: false },
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ primaryCurrency: "USD" }),
}));

// A plain input per combobox; Currency shows the currencies it lists first.
const { field } = vi.hoisted(() => ({
  field:
    (label: string) =>
    ({
      value,
      onValueChange,
      preferred,
      "aria-describedby": describedBy,
    }: {
      value: string;
      onValueChange: (v: string) => void;
      preferred?: readonly string[];
      "aria-describedby"?: string;
    }) => (
      <input
        aria-label={label}
        aria-describedby={describedBy}
        data-preferred={preferred?.join(" ")}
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

vi.mock("@/common/components/ui/date-picker", () => ({
  DatePicker: () => <input aria-label="Date" readOnly />,
}));

const mockUseMutation = vi.mocked(useMutation);
let mutate: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 8, 8, 12));
  mutate = vi
    .fn()
    .mockResolvedValue({ data: { bulkEntries: { success: true } } });
  mockUseMutation.mockReturnValue([
    mutate,
    { loading: false },
  ] as unknown as ReturnType<typeof useMutation>);
});

afterEach(() => {
  vi.useRealTimers();
});

const accountField = (index = 0) =>
  screen.getAllByRole("textbox", { name: "Account" })[index]!;
const currencyField = (index = 0) =>
  screen.getAllByRole("textbox", { name: "Currency" })[index]!;
const amountField = (index = 0) => screen.getAllByRole("spinbutton")[index]!;
const type = (input: HTMLElement, value: string) =>
  fireEvent.change(input, { target: { value } });

const sentEntries = () => mutate.mock.calls[0]?.[0]?.variables?.entries;
const sentPostings = () =>
  sentEntries()?.[0]?.transaction?.postings.map(
    (posting: {
      account: string;
      units: { number: string; currency: string };
    }) =>
      `${posting.account} ${posting.units.number} ${posting.units.currency}`,
  );

describe("New Entry → Transaction: a posting takes its account's currency", () => {
  it("gives both vacation postings VACHR and sends 8 / -8 VACHR", async () => {
    const user = userEvent.setup();
    render(<TransactionForm ledgerId="owner/ledger" />);

    type(accountField(0), "Expenses:Vacation");
    type(amountField(0), "8");
    type(accountField(1), "Assets:US:Hoogle:Vacation");

    expect(currencyField(0)).toHaveValue("VACHR");
    expect(currencyField(1)).toHaveValue("VACHR");
    expect(currencyField(0)).toHaveAttribute("data-preferred", "VACHR");
    expect(screen.queryByText(/is open for/)).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Create Transaction Entry" }),
    );
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    expect(sentPostings()).toEqual([
      "Expenses:Vacation 8 VACHR",
      "Assets:US:Hoogle:Vacation -8 VACHR",
    ]);
  });

  it("keeps the ledger's currency for an account that takes any", () => {
    render(<TransactionForm ledgerId="owner/ledger" />);
    type(accountField(0), "Expenses:Food:Groceries");

    expect(currencyField(0)).toHaveValue("USD");
    expect(currencyField(0)).toHaveAttribute("data-preferred", "");
  });

  it("keeps a currency the reader chose before the account, and flags it", () => {
    render(<TransactionForm ledgerId="owner/ledger" />);
    type(currencyField(0), "EUR");
    type(accountField(0), "Expenses:Vacation");

    expect(currencyField(0)).toHaveValue("EUR");
    expect(
      screen.getByText(
        "Expenses:Vacation is open for VACHR only, so the ledger will refuse EUR.",
      ),
    ).toBeInTheDocument();
  });

  it("flags USD typed on Expenses:Vacation under the posting, and still sends it", async () => {
    const user = userEvent.setup();
    render(<TransactionForm ledgerId="owner/ledger" />);
    type(accountField(0), "Expenses:Vacation");
    type(amountField(0), "8");
    type(currencyField(0), "USD");
    type(accountField(1), "Assets:Cash");

    const notice =
      "Expenses:Vacation is open for VACHR only, so the ledger will refuse USD.";
    expect(screen.getByRole("status")).toHaveTextContent(notice);
    expect(currencyField(0)).toHaveAccessibleDescription(notice);
    expect(currencyField(0)).toHaveValue("USD");
    // The reader's choice stands when the account is picked again.
    type(accountField(0), "Expenses:Vacation");
    expect(currencyField(0)).toHaveValue("USD");

    await user.click(
      screen.getByRole("button", { name: "Create Transaction Entry" }),
    );
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    expect(sentPostings()).toEqual([
      "Expenses:Vacation 8 USD",
      "Assets:Cash -8 USD",
    ]);
  });

  it("names every currency an account takes, first in its list", () => {
    render(<TransactionForm ledgerId="owner/ledger" />);
    type(accountField(0), "Assets:Broker");

    // Two currencies: the posting keeps the ledger's, which is flagged.
    expect(currencyField(0)).toHaveValue("USD");
    expect(currencyField(0)).toHaveAttribute("data-preferred", "GLD VHT");
    expect(
      screen.getByText(
        "Assets:Broker is open for GLD and VHT only, so the ledger will refuse USD.",
      ),
    ).toBeInTheDocument();
  });

  it("returns to the ledger's currency when the account is replaced", () => {
    render(<TransactionForm ledgerId="owner/ledger" />);
    type(accountField(0), "Expenses:Vacation");
    expect(currencyField(0)).toHaveValue("VACHR");

    type(accountField(0), "Expenses:Food:Groceries");
    expect(currencyField(0)).toHaveValue("USD");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  // w5/1221: a blank posting in the ledger's currency still takes the one
  // other currency's leftover, here the euro an N26 posting is given.
  it("still balances a blank posting with another currency's leftover", async () => {
    const user = userEvent.setup();
    render(<TransactionForm ledgerId="owner/ledger" />);
    type(accountField(0), "Assets:Bank:N26");
    type(amountField(0), "-10");
    type(accountField(1), "Expenses:Food:Groceries");

    expect(currencyField(0)).toHaveValue("EUR");
    expect(currencyField(1)).toHaveValue("EUR");

    await user.click(
      screen.getByRole("button", { name: "Create Transaction Entry" }),
    );
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    expect(sentPostings()).toEqual([
      "Assets:Bank:N26 -10 EUR",
      "Expenses:Food:Groceries 10 EUR",
    ]);
  });
});

describe("New Entry → Balance: the balance takes its account's currency", () => {
  it("gives Expenses:Vacation's balance VACHR and sends it", async () => {
    const user = userEvent.setup();
    render(<BalanceForm ledgerId="owner/ledger" />);
    type(accountField(), "Expenses:Vacation");
    type(amountField(), "40");

    expect(currencyField()).toHaveValue("VACHR");
    expect(currencyField()).toHaveAttribute("data-preferred", "VACHR");
    const submit = screen.getByRole("button", { name: "Create Balance Entry" });
    await waitFor(() => expect(submit).toBeEnabled());
    await user.click(submit);

    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    expect(sentEntries()).toEqual([
      {
        type: "BALANCE",
        balance: {
          date: "2026-09-08",
          account: "Expenses:Vacation",
          amount: { number: "40", currency: "VACHR" },
        },
      },
    ]);
  });

  it("keeps the ledger's currency for an account that takes any", () => {
    render(<BalanceForm ledgerId="owner/ledger" />);
    type(accountField(), "Assets:Cash");

    expect(currencyField()).toHaveValue("USD");
  });

  it("keeps a currency typed on it, flagged under the field", () => {
    render(<BalanceForm ledgerId="owner/ledger" />);
    type(accountField(), "Expenses:Vacation");
    type(currencyField(), "USD");

    const notice =
      "Expenses:Vacation is open for VACHR only, so the ledger will refuse USD.";
    expect(screen.getByRole("status")).toHaveTextContent(notice);
    expect(currencyField()).toHaveAccessibleDescription(notice);
    expect(currencyField()).toHaveValue("USD");
  });

  it("clears a refused blank currency once the account gives one", async () => {
    render(<BalanceForm ledgerId="owner/ledger" />);
    type(currencyField(), "");
    expect(await screen.findByText("Currency is required")).toBeInTheDocument();

    type(accountField(), "Expenses:Vacation");
    expect(currencyField()).toHaveValue("VACHR");
    await waitFor(() =>
      expect(
        screen.queryByText("Currency is required"),
      ).not.toBeInTheDocument(),
    );
  });

  it("keeps a currency chosen before the account", () => {
    render(<BalanceForm ledgerId="owner/ledger" />);
    type(currencyField(), "EUR");
    type(accountField(), "Expenses:Vacation");

    expect(currencyField()).toHaveValue("EUR");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Expenses:Vacation is open for VACHR only, so the ledger will refuse EUR.",
    );
  });
});
