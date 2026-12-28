import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation } from "@apollo/client/react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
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

const mockUseMutation = vi.mocked(useMutation);

/**
 * Fill posting rows; a blank amount is left for auto-balance. The currency
 * goes first: a blank posting shows the currency it infers, and typing that
 * same currency over it would change nothing (w5/1221).
 */
function fillPostings(rows: [string, string, string][]) {
  rows.forEach(([account, amount, currency], index) => {
    fireEvent.change(
      screen.getAllByRole("textbox", { name: "Currency" })[index]!,
      { target: { value: currency } },
    );
    fireEvent.change(
      screen.getAllByRole("textbox", { name: "Account" })[index]!,
      {
        target: { value: account },
      },
    );
    fireEvent.change(screen.getAllByRole("spinbutton")[index]!, {
      target: { value: amount },
    });
  });
}

const submit = () =>
  userEvent.click(
    screen.getByRole("button", { name: "Create Transaction Entry" }),
  );

const sentPostings = (mutate: ReturnType<typeof vi.fn>) =>
  mutate.mock.calls[0]?.[0]?.variables?.entries?.[0]?.transaction?.postings;

/**
 * Whether postings balance is the ledger's call: a ledger can configure its
 * tolerance (`option "inferred_tolerance_default" "USD:0.01"`), which New
 * Entry cannot see, so it sends the entry and reports the ledger's UNBALANCED
 * refusal with its residual (w3-routine/499, w4/1026).
 */
describe("New Entry leaves balancing to the ledger", () => {
  let addTransaction: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    addTransaction = vi.fn().mockResolvedValue({
      data: { bulkEntries: { success: true } },
    });
    mockUseMutation.mockReturnValue([
      addTransaction,
      { loading: false },
    ] as unknown as ReturnType<typeof useMutation>);
  });

  it("sends -10.00 / 9.99 USD unchanged for a ledger tolerance to accept", async () => {
    render(<TransactionForm ledgerId="owner/ledger" />);
    fillPostings([
      ["Assets:Bank:Checking", "-10.00", "USD"],
      ["Expenses:Food:Coffee", "9.99", "USD"],
    ]);

    await submit();

    await waitFor(() => expect(addTransaction).toHaveBeenCalledTimes(1));
    expect(
      sentPostings(addTransaction).map(
        (p: { units: { number: string } }) => p.units.number,
      ),
    ).toEqual(["-10.00", "9.99"]);
    expect(screen.queryByText(/^Postings don't balance/)).toBeNull();
  });

  it("submits 10 / -10 USD as typed", async () => {
    render(<TransactionForm ledgerId="owner/ledger" />);
    fillPostings([
      ["Expenses:Food", "10", "USD"],
      ["Assets:Cash", "-10", "USD"],
    ]);

    await submit();

    await waitFor(() => expect(addTransaction).toHaveBeenCalledTimes(1));
    expect(
      sentPostings(addTransaction).map(
        (p: { units: { number: string } }) => p.units.number,
      ),
    ).toEqual(["10", "-10"]);
  });

  it("submits 10 / blank with the inferred -10", async () => {
    render(<TransactionForm ledgerId="owner/ledger" />);
    fillPostings([
      ["Expenses:Food", "10", "USD"],
      ["Assets:Cash", "", "USD"],
    ]);

    await submit();

    await waitFor(() => expect(addTransaction).toHaveBeenCalledTimes(1));
    expect(sentPostings(addTransaction)[1].units.number).toBe("-10");
  });

  it("records a lot purchase with the amount inferred in the cost currency", async () => {
    render(<TransactionForm ledgerId="owner/ledger" />);
    fillPostings([
      ["Assets:Broker", '10 VTI {180.00 EUR, 2026-12-11, "First lot"}', "USD"],
      ["Equity:Opening", "", "USD"],
    ]);
    expect(screen.getAllByRole("spinbutton")[1]).toHaveAttribute(
      "placeholder",
      "-1800.00",
    );
    await submit();
    await waitFor(() => expect(addTransaction).toHaveBeenCalledTimes(1));
    expect(sentPostings(addTransaction)).toEqual([
      {
        account: "Assets:Broker",
        units: { number: "10", currency: "VTI" },
        cost: {
          number: "180.00",
          currency: "EUR",
          date: "2026-12-11",
          label: "First lot",
        },
      },
      {
        account: "Equity:Opening",
        units: { number: "-1800.00", currency: "EUR" },
      },
    ]);
  });

  it.each([
    ["-100.00 EUR @ 1.10 USD", "price", "1.10"],
    ["-100.00 EUR @@ 110.00 USD", "totalPrice", "110.00"],
  ])(
    "submits %s with its price annotation",
    async (amount, priceKey, price) => {
      render(<TransactionForm ledgerId="owner/ledger" />);
      fillPostings([
        ["Assets:Broker:EUR", amount, "USD"],
        ["Assets:Broker:USD", "110.00", "USD"],
      ]);
      await submit();
      await waitFor(() => expect(addTransaction).toHaveBeenCalledTimes(1));
      expect(sentPostings(addTransaction)[0]).toEqual({
        account: "Assets:Broker:EUR",
        units: { number: "-100.00", currency: "EUR" },
        [priceKey]: { number: price, currency: "USD" },
      });
    },
  );

  it.each([
    [
      "10 VTI {{1800.00 EUR}}",
      "  Assets:Broker  10 VTI {{1800.00 EUR}}\n  Equity:Opening  -1800.00 EUR\n",
    ],
    [
      "-5 VTI {} @ 200.00 EUR",
      "  Assets:Broker  -5 VTI {} @ 200.00 EUR\n  Equity:Opening\n",
    ],
  ])(
    "writes %s as Beancount text and preserves its cost syntax",
    async (amount, postings) => {
      addTransaction.mockResolvedValue({
        data: { appendLedgerText: { success: true } },
      });
      render(<TransactionForm ledgerId="owner/ledger" />);
      fillPostings([
        ["Assets:Broker", amount, "USD"],
        ["Equity:Opening", "", "USD"],
      ]);
      await submit();
      await waitFor(() => expect(addTransaction).toHaveBeenCalledTimes(1));
      expect(addTransaction.mock.calls[0]?.[0].variables).toEqual({
        ledgerId: "owner/ledger",
        requestId: expect.any(String),
        text: expect.stringMatching(/^\d{4}-\d{2}-\d{2} \* ""\n/),
      });
      expect(
        addTransaction.mock.calls[0]?.[0].variables.text
          .split("\n")
          .slice(1)
          .join("\n"),
      ).toBe(postings);
    },
  );

  it("names the ledger's residual and keeps the draft when it refuses 10 / -9 USD", async () => {
    addTransaction.mockRejectedValue(
      new CombinedGraphQLErrors({
        errors: [
          {
            message: "entry 0: Transaction does not balance: residual 1 USD",
            extensions: { code: "UNBALANCED", residual: "1 USD", entry: 0 },
          },
        ],
      }),
    );
    render(<TransactionForm ledgerId="owner/ledger" />);
    fillPostings([
      ["Expenses:Food", "10", "USD"],
      ["Assets:Cash", "-9", "USD"],
    ]);

    await submit();

    expect(
      await screen.findByText(
        "Postings don't balance: 1 USD left over. Adjust an amount, or clear one to balance it automatically.",
      ),
    ).toBeInTheDocument();
    expect(addTransaction).toHaveBeenCalledTimes(1);
    // The refused draft stays as typed, ready to correct.
    expect(
      screen
        .getAllByRole("spinbutton")
        .map((input) => (input as HTMLInputElement).value),
    ).toEqual(expect.arrayContaining(["10", "-9"]));
  });
});

/**
 * A blank or whitespace currency is balanced as the primary currency, so it
 * is submitted as that currency too, not as "" (w4/339).
 */
describe("New Entry submits the currency auto-balance used", () => {
  let addTransaction: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    addTransaction = vi.fn().mockResolvedValue({
      data: { bulkEntries: { success: true } },
    });
    mockUseMutation.mockReturnValue([
      addTransaction,
      { loading: false },
    ] as unknown as ReturnType<typeof useMutation>);
  });

  const units = () =>
    sentPostings(addTransaction).map(
      (p: { account: string; units: { number: string; currency: string } }) => [
        p.account,
        p.units.number,
        p.units.currency,
      ],
    );

  it.each([
    ["empty", ""],
    ["whitespace", "   "],
  ])(
    "sends the inferred posting with an %s currency in USD, ignoring the unused row",
    async (_, blank) => {
      render(<TransactionForm ledgerId="owner/ledger" />);
      fillPostings([
        ["Assets:Cash", "0.1", "USD"],
        ["Expenses:Food:Groceries", "", blank],
      ]);
      // The inferred amount is shown before anything is sent.
      expect(screen.getAllByRole("spinbutton")[1]).toHaveAttribute(
        "placeholder",
        "-0.1",
      );

      await submit();

      await waitFor(() => expect(addTransaction).toHaveBeenCalledTimes(1));
      expect(units()).toEqual([
        ["Assets:Cash", "0.1", "USD"],
        ["Expenses:Food:Groceries", "-0.1", "USD"],
      ]);
    },
  );

  it.each([
    ["empty", ""],
    ["whitespace", "   "],
  ])("sends a filled posting with an %s currency in USD", async (_, blank) => {
    render(<TransactionForm ledgerId="owner/ledger" />);
    fillPostings([
      ["Assets:Cash", "0.1", blank],
      ["Expenses:Food:Groceries", "", "USD"],
    ]);

    await submit();

    await waitFor(() => expect(addTransaction).toHaveBeenCalledTimes(1));
    expect(units()).toEqual([
      ["Assets:Cash", "0.1", "USD"],
      ["Expenses:Food:Groceries", "-0.1", "USD"],
    ]);
  });

  it("keeps explicit currencies, trimmed, in their own groups", async () => {
    render(<TransactionForm ledgerId="owner/ledger" />);
    fillPostings([
      ["Expenses:Travel", "12.50", " EUR "],
      ["Assets:Wallet", "", "EUR"],
      ["Expenses:Food", "3", "USD"],
      ["Assets:Cash", "", ""],
    ]);

    await submit();

    await waitFor(() => expect(addTransaction).toHaveBeenCalledTimes(1));
    expect(units()).toEqual([
      ["Expenses:Travel", "12.50", "EUR"],
      ["Assets:Wallet", "-12.50", "EUR"],
      ["Expenses:Food", "3", "USD"],
      ["Assets:Cash", "-3", "USD"],
    ]);
  });
});

/**
 * Every row starts in the ledger's currency, so a blank posting beside
 * `10 EUR` on a USD ledger inferred nothing, and Create said only "Amount is
 * required", naming no posting (w5/1221). Beancount gives an amount-less
 * posting whatever is left over; one nothing can be inferred for is named,
 * marked invalid and focused.
 */
describe("New Entry with a blank posting beside another currency", () => {
  let addTransaction: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    addTransaction = vi.fn().mockResolvedValue({
      data: { bulkEntries: { success: true } },
    });
    mockUseMutation.mockReturnValue([
      addTransaction,
      { loading: false },
    ] as unknown as ReturnType<typeof useMutation>);
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
  const amounts = () => screen.getAllByRole("spinbutton");
  const currencies = () =>
    screen.getAllByRole("textbox", { name: "Currency" }) as HTMLInputElement[];
  const units = () =>
    sentPostings(addTransaction).map(
      (p: { account: string; units: { number: string; currency: string } }) => [
        p.account,
        p.units.number,
        p.units.currency,
      ],
    );

  it("shows and books -10 EUR for the blank posting", async () => {
    render(<TransactionForm ledgerId="owner/ledger" />);
    fillPostings([
      ["Assets:Cash", "10", "EUR"],
      ["Equity:Opening", "", "USD"],
    ]);

    expect(amounts()[1]).toHaveAttribute("placeholder", "-10");
    expect(screen.getByText("auto")).toBeInTheDocument();
    expect(currencies()[1]!.value).toBe("EUR");

    await submit();

    await waitFor(() => expect(addTransaction).toHaveBeenCalledTimes(1));
    expect(units()).toEqual([
      ["Assets:Cash", "10", "EUR"],
      ["Equity:Opening", "-10", "EUR"],
    ]);
    expect(screen.queryByText("Amount is required")).toBeNull();
  });

  it("keeps the currency it showed when an amount is typed over it", async () => {
    render(<TransactionForm ledgerId="owner/ledger" />);
    fillPostings([
      ["Assets:Cash", "10", "EUR"],
      ["Equity:Opening", "", "USD"],
    ]);

    fireEvent.change(amounts()[1]!, { target: { value: "-10" } });
    expect(currencies()[1]!.value).toBe("EUR");

    await submit();

    await waitFor(() => expect(addTransaction).toHaveBeenCalledTimes(1));
    expect(units()).toEqual([
      ["Assets:Cash", "10", "EUR"],
      ["Equity:Opening", "-10", "EUR"],
    ]);
  });

  it.each([
    ["100", "50", "GBP"],
    ["10", "2", "USD"],
  ])(
    "shows both residuals and omits units for a blank next to %s EUR and %s %s",
    async (euros, other, currency) => {
      render(<TransactionForm ledgerId="owner/ledger" />);
      fillPostings([
        ["Expenses:Food:Groceries", euros, "EUR"],
        ["Expenses:Food:Alcohol", other, currency],
        ["Equity:Opening-Balances", "", "USD"],
      ]);
      fireEvent.change(currencies()[1]!, { target: { value: currency } });

      expect(screen.getByText(`-${euros} EUR`)).toBeInTheDocument();
      expect(screen.getByText(`-${other} ${currency}`)).toBeInTheDocument();
      expect(amounts()[2]).toHaveAccessibleDescription(
        new RegExp(`auto -${euros} EUR.*-${other} ${currency}`),
      );
      await submit();

      await waitFor(() => expect(addTransaction).toHaveBeenCalledTimes(1));
      expect(sentPostings(addTransaction)).toEqual([
        {
          account: "Expenses:Food:Groceries",
          units: { number: euros, currency: "EUR" },
        },
        {
          account: "Expenses:Food:Alcohol",
          units: { number: other, currency },
        },
        { account: "Equity:Opening-Balances" },
      ]);
    },
  );

  it("keeps an explicitly chosen primary currency on a blank posting", async () => {
    render(<TransactionForm ledgerId="owner/ledger" />);
    fillPostings([
      ["Assets:Cash", "10", "EUR"],
      ["Expenses:Food", "2", "USD"],
      ["Equity:Opening", "", "GBP"],
    ]);
    fireEvent.change(currencies()[1]!, { target: { value: "USD" } });
    fireEvent.change(currencies()[2]!, { target: { value: "USD" } });

    expect(amounts()[2]).toHaveAttribute("placeholder", "-2");
    expect(screen.queryByText("-10 EUR")).toBeNull();
    await submit();
    await waitFor(() => expect(addTransaction).toHaveBeenCalledTimes(1));
    expect(units()[2]).toEqual(["Equity:Opening", "-2", "USD"]);
  });

  it("follows a new residual after clearing an amount typed over auto", () => {
    render(<TransactionForm ledgerId="owner/ledger" />);
    fillPostings([
      ["Assets:Cash", "10", "EUR"],
      ["Equity:Opening", "", "USD"],
    ]);
    fireEvent.change(amounts()[1]!, { target: { value: "-5" } });
    expect(currencies()[1]!.value).toBe("EUR");

    fireEvent.change(amounts()[1]!, { target: { value: "" } });
    fireEvent.change(currencies()[0]!, { target: { value: "GBP" } });

    expect(amounts()[1]).toHaveAttribute("placeholder", "-10");
    expect(currencies()[1]!.value).toBe("GBP");
  });

  it("names, marks and focuses each blank posting, then lets go once one is filled", async () => {
    render(<TransactionForm ledgerId="owner/ledger" />);
    fillPostings([
      ["Assets:Cash", "", "USD"],
      ["Equity:Opening", "", "USD"],
    ]);
    const [first, second] = amounts();

    await submit();
    await settle();

    expect(addTransaction).not.toHaveBeenCalled();
    expect(screen.queryByText("Amount is required")).toBeNull();
    for (const [field, number] of [
      [first!, 1],
      [second!, 2],
    ] as const) {
      expect(field).toHaveAttribute("aria-invalid", "true");
      expect(field).toHaveAccessibleDescription(
        `Posting ${number} needs an amount: only one posting can be left blank.`,
      );
    }
    await waitFor(() => expect(first).toHaveFocus());

    fireEvent.change(first!, { target: { value: "10" } });

    await waitFor(() =>
      expect(second).toHaveAttribute("aria-invalid", "false"),
    );
    expect(first).toHaveAttribute("aria-invalid", "false");
    expect(screen.queryByText(/needs an amount/)).toBeNull();
    expect(second).toHaveAttribute("placeholder", "-10");
  });

  it("asks for an amount in the currency picked for a blank posting", async () => {
    render(<TransactionForm ledgerId="owner/ledger" />);
    fillPostings([
      ["Assets:Cash", "10", "EUR"],
      ["Assets:Pounds", "", "GBP"],
    ]);
    const second = amounts()[1]!;

    await submit();
    await settle();

    expect(addTransaction).not.toHaveBeenCalled();
    expect(second).toHaveAttribute("aria-invalid", "true");
    expect(second).toHaveAccessibleDescription(
      "Posting 2 needs an amount: no GBP is left over for it to balance.",
    );
    await waitFor(() => expect(second).toHaveFocus());

    // Back to the ledger's currency, it takes the EUR left over.
    fireEvent.change(currencies()[1]!, { target: { value: "USD" } });
    await waitFor(() =>
      expect(second).toHaveAttribute("aria-invalid", "false"),
    );
    expect(currencies()[1]!.value).toBe("EUR");
  });

  it("says nothing while an amount is cleared before Create", async () => {
    render(<TransactionForm ledgerId="owner/ledger" />);
    fillPostings([
      ["Assets:Cash", "10", "USD"],
      ["Equity:Opening", "", "USD"],
    ]);
    const first = amounts()[0]!;

    fireEvent.change(first, { target: { value: "" } });
    await settle();

    expect(first).toHaveAttribute("aria-invalid", "false");
    expect(screen.queryByText(/needs an amount/)).toBeNull();
  });
});

/** The submit shortcut leaves an active composition to the input method (w4/965). */
describe("New Entry Ctrl/Meta+Enter during composition", () => {
  let addTransaction: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    addTransaction = vi.fn().mockResolvedValue({
      data: { bulkEntries: { success: true } },
    });
    mockUseMutation.mockReturnValue([
      addTransaction,
      { loading: false },
    ] as unknown as ReturnType<typeof useMutation>);
  });

  it.each([
    ["Ctrl", { ctrlKey: true }],
    ["Meta", { metaKey: true }],
  ])(
    "sends nothing for a composing %s+Enter, then submits once after composition",
    async (_, modifier) => {
      render(<TransactionForm ledgerId="owner/ledger" />);
      fillPostings([
        ["Assets:Bank:Checking", "-1.25", "USD"],
        ["Expenses:Food:Coffee", "", "USD"],
      ]);
      const payee = screen.getByRole("textbox", { name: "Payee" });
      payee.focus();

      // Both ways engines report a key the input method is consuming.
      fireEvent.keyDown(payee, {
        key: "Enter",
        isComposing: true,
        ...modifier,
      });
      fireEvent.keyDown(payee, { key: "Enter", keyCode: 229, ...modifier });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(addTransaction).not.toHaveBeenCalled();

      fireEvent.keyDown(payee, { key: "Enter", ...modifier });
      await waitFor(() => expect(addTransaction).toHaveBeenCalledTimes(1));
      expect(
        sentPostings(addTransaction).map(
          (p: { units: { number: string } }) => p.units.number,
        ),
      ).toEqual(["-1.25", "1.25"]);
    },
  );
});
