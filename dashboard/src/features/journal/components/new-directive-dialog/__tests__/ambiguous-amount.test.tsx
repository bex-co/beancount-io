import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useMutation } from "@apollo/client/react";
import i18n from "@/i18n";
import { BalanceForm } from "../balance-form";
import { TransactionForm } from "../transaction-form";

/**
 * In the ten comma-decimal languages `1.234` and `4.500` could be a thousands
 * group or a decimal. The field asked, yet Create booked the decimal: `4.500`
 * is itself a ledger decimal, so every amount check accepted it, and German
 * `1.234` went out as 1.234 USD (w5/1473). Nothing is sent now until the
 * reader picks a reading, and the pick is booked exactly.
 *
 * Messages are the English catalog's (the global translation mock); the
 * dashboard's language, which decides how the field reads separators, is set
 * per test.
 */
vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ refetchQueries: async () => [] }),
  useMutation: vi.fn(),
  useQuery: () => ({ data: undefined, loading: false }),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ primaryCurrency: "USD" }),
}));

// A plain input per combobox, keeping what FormControl hands the real one.
const { field } = vi.hoisted(() => ({
  field:
    (label: string) =>
    ({
      value,
      onValueChange,
      ledgerId: _ledgerId,
      ...control
    }: {
      value: string;
      onValueChange: (v: string) => void;
      ledgerId?: string;
    }) => (
      <input
        {...control}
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

const mutate = vi.fn();

beforeEach(() => {
  mutate.mockReset();
  mutate.mockResolvedValue({ data: { bulkEntries: { success: true } } });
  vi.mocked(useMutation).mockReturnValue([
    mutate,
    { loading: false },
  ] as unknown as ReturnType<typeof useMutation>);
});

afterEach(async () => {
  await i18n.changeLanguage("en");
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const accounts = () => screen.getAllByRole("textbox", { name: "Account" });
const amounts = () => screen.getAllByRole("spinbutton") as HTMLInputElement[];
/** An amount field's own placeholder: no inferred amount in it. */
const NOTHING_INFERRED = "Amount (e.g., 100.00)";
const question = () => screen.queryByText(/^Which amount do you mean by/);

/** Groceries for `text`, paid from Checking with its amount left to infer. */
function transaction(text: string) {
  render(<TransactionForm ledgerId="owner/ledger" />);
  fireEvent.change(accounts()[0]!, {
    target: { value: "Expenses:Food:Groceries" },
  });
  fireEvent.change(accounts()[1]!, {
    target: { value: "Assets:Checking" },
  });
  fireEvent.change(amounts()[0]!, { target: { value: text } });
}

const createTransaction = () =>
  screen.getByRole("button", { name: "Create Transaction Entry" });

const postedNumbers = () =>
  (
    mutate.mock.calls[0]![0].variables.entries[0].transaction.postings as {
      units: { number: string };
    }[]
  ).map((posting) => posting.units.number);

describe("New Entry → Transaction with an ambiguous amount", () => {
  it.each([
    ["de", "1.234", "1234", "1234"],
    ["fr", "1.234", "1,234", "1.234"],
    ["es", "4.500", "4500", "4500"],
    ["ru", "4.500", "4,500", "4.500"],
    ["de", "4,500", "4,500", "4.500"],
  ])(
    "in %s, %s sends nothing until a reading is chosen; %s books %s",
    async (language, text, choice, booked) => {
      await i18n.changeLanguage(language);
      const user = userEvent.setup();
      transaction(text);
      const [amount, inferred] = amounts();

      // The auto posting infers nothing from an amount not yet read.
      expect(inferred).toHaveAttribute("placeholder", NOTHING_INFERRED);
      expect(screen.queryByText("auto")).toBeNull();

      await user.click(createTransaction());
      await settle();
      expect(mutate).not.toHaveBeenCalled();
      // Refused with the field's own question, and nothing on top of it:
      // the field names no message that is not on the page.
      expect(screen.queryByText("Amount must be a valid number")).toBeNull();
      expect(amount).toHaveAttribute("aria-invalid", "true");
      const described = amount!.getAttribute("aria-describedby")!.split(" ");
      expect(described).toHaveLength(1);
      expect(document.getElementById(described[0]!)).toHaveTextContent(
        `Which amount do you mean by “${text}”?`,
      );
      await waitFor(() => expect(amount).toHaveFocus());

      await user.click(screen.getByRole("button", { name: choice }));
      // Inferred in the reader's notation: `-4.500` reads as -4500 here.
      expect(inferred).toHaveAttribute("placeholder", `-${choice}`);
      await user.click(createTransaction());
      await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
      expect(postedNumbers()).toEqual([booked, `-${booked}`]);
    },
  );

  it.each([
    ["Cmd", { metaKey: true }],
    ["Ctrl", { ctrlKey: true }],
  ])("%s+Enter refuses it the same way", async (_name, modifier) => {
    await i18n.changeLanguage("de");
    transaction("4.500");
    const [amount] = amounts();
    fireEvent.keyDown(amount!, { key: "Enter", ...modifier });
    await settle();
    expect(mutate).not.toHaveBeenCalled();
    await waitFor(() => expect(amount).toHaveFocus());
  });

  it.each([
    ["de", "1.234,50", "1234.50"],
    ["de", "12,5", "12.5"],
    ["de", "1234", "1234"],
    ["en", "1.234", "1.234"],
    ["en", "1,234", "1234"],
  ])(
    "still books an unambiguous %s amount %s as %s",
    async (language, text, booked) => {
      await i18n.changeLanguage(language);
      transaction(text);
      expect(question()).toBeNull();
      expect(amounts()[1]).toHaveAttribute("placeholder", `-${booked}`);
      await userEvent.setup().click(createTransaction());
      await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
      expect(postedNumbers()).toEqual([booked, `-${booked}`]);
    },
  );

  it.each([
    [
      "1.800 EUR",
      "1800 EUR",
      { units: { number: "1800", currency: "EUR" } },
      "-1800",
    ],
    [
      "10 VTI {1.800 EUR}",
      "10 VTI {1800 EUR}",
      { cost: { number: "1800", currency: "EUR" } },
      "-18000",
    ],
  ])(
    "holds %s until the German reader picks a number",
    async (text, recorded, posting, balancing) => {
      await i18n.changeLanguage("de");
      transaction(text);
      expect(question()).toHaveTextContent(
        "Which amount do you mean by “1.800”?",
      );
      expect(amounts()[1]).toHaveAttribute("placeholder", NOTHING_INFERRED);
      const user = userEvent.setup();
      await user.click(createTransaction());
      await settle();
      expect(mutate).not.toHaveBeenCalled();
      expect(screen.queryByText("Amount must be a valid number")).toBeNull();
      await user.click(screen.getByRole("button", { name: "1800" }));
      expect(screen.getByText(`Recorded as ${recorded}`)).toBeInTheDocument();
      await user.click(createTransaction());
      await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
      const { postings } =
        mutate.mock.calls[0]![0].variables.entries[0].transaction;
      expect(postings[0]).toMatchObject(posting);
      expect(postings[1].units).toEqual({ number: balancing, currency: "EUR" });
    },
  );

  it("keeps the first choice while a second number still needs a reading", async () => {
    await i18n.changeLanguage("de");
    transaction("1.800 VTI {2.000 EUR}");
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "1,800" }));
    expect(question()).toHaveTextContent("2.000");
    await user.click(createTransaction());
    await settle();
    expect(mutate).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "2000" }));
    expect(
      screen.getByText("Recorded as 1.800 VTI {2000 EUR}"),
    ).toBeInTheDocument();
    await user.click(createTransaction());
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    const { postings } =
      mutate.mock.calls[0]![0].variables.entries[0].transaction;
    expect(postings[0]).toMatchObject({
      units: { number: "1.800", currency: "VTI" },
      cost: { number: "2000", currency: "EUR" },
    });
    expect(postings[1].units).toEqual({ number: "-3600.000", currency: "EUR" });
  });

  it.each([
    [
      "de",
      "1.800,00 EUR",
      "1800.00 EUR",
      { units: { number: "1800.00", currency: "EUR" } },
    ],
    [
      "de",
      "10 VTI {1.800,00 EUR}",
      "10 VTI {1800.00 EUR}",
      { cost: { number: "1800.00", currency: "EUR" } },
    ],
    [
      "de",
      '10 VTI {180,00 EUR, 2026-07-01, "lot a"}',
      '10 VTI {180.00 EUR, 2026-07-01, "lot a"}',
      {
        cost: {
          number: "180.00",
          currency: "EUR",
          date: "2026-07-01",
          label: "lot a",
        },
      },
    ],
    [
      "de",
      "-100 EUR @ 1,10 USD",
      "-100 EUR @ 1.10 USD",
      { price: { number: "1.10", currency: "USD" } },
    ],
    [
      "de",
      "-100 EUR @@ 110,00 USD",
      "-100 EUR @@ 110.00 USD",
      { totalPrice: { number: "110.00", currency: "USD" } },
    ],
    [
      "en",
      "10 VTI {1,800.00 EUR}",
      "10 VTI {1800.00 EUR}",
      { cost: { number: "1800.00", currency: "EUR" } },
    ],
    [
      "fa",
      "۱۰ VTI {۱۸۰ EUR}",
      "10 VTI {180 EUR}",
      {
        units: { number: "10", currency: "VTI" },
        cost: { number: "180", currency: "EUR" },
      },
    ],
  ])("books %s posting %s as %s", async (language, text, recorded, posting) => {
    await i18n.changeLanguage(language);
    transaction(text);
    expect(question()).toBeNull();
    const [amount] = amounts();
    const expected = language === "fa" ? `\u2066${recorded}\u2069` : recorded;
    const hint = document.getElementById(
      amount.getAttribute("aria-describedby")!,
    );
    expect(hint?.textContent).toBe(`Recorded as ${expected}`);
    await userEvent.setup().click(createTransaction());
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
    expect(
      mutate.mock.calls[0]![0].variables.entries[0].transaction.postings[0],
    ).toMatchObject(posting);
  });
});

describe("New Entry → Balance with an ambiguous amount", () => {
  function balance(text: string) {
    render(<BalanceForm ledgerId="owner/ledger" />);
    fireEvent.change(screen.getByRole("textbox", { name: "Account" }), {
      target: { value: "Assets:Checking" },
    });
    const amount = screen.getByRole("spinbutton");
    fireEvent.change(amount, { target: { value: text } });
    return amount;
  }

  it.each([
    ["de", "1.234", "1234", "1234"],
    ["fr", "4.500", "4,500", "4.500"],
  ])(
    "in %s, %s holds Create until a reading is chosen; %s books %s",
    async (language, text, choice, booked) => {
      await i18n.changeLanguage(language);
      const user = userEvent.setup();
      balance(text);
      const create = screen.getByRole("button", {
        name: "Create Balance Entry",
      });

      // This form's Create waits for valid fields, so it cannot be pressed.
      await waitFor(() => expect(create).toBeDisabled());
      expect(screen.queryByText("Amount must be a valid number")).toBeNull();
      expect(question()).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: choice }));
      await waitFor(() => expect(create).toBeEnabled());
      await user.click(create);
      await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
      expect(
        mutate.mock.calls[0]![0].variables.entries[0].balance.amount.number,
      ).toBe(booked);
    },
  );
});
