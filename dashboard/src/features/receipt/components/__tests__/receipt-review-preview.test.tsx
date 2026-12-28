import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { enUS } from "react-day-picker/locale/en-US";
import { ReceiptReviewForm } from "../receipt-review-form";

vi.mock("@/common/hooks/use-date-locale", () => ({
  useDateLocale: () => enUS,
}));
const { ledgerOptions } = vi.hoisted(() => ({
  ledgerOptions: {
    receiptStorage: null as string | null,
    indent: 2,
    currencyColumn: 61,
  },
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerData: {
      bcioOptions: { receiptStorage: ledgerOptions.receiptStorage },
      favaOptions: {
        indent: ledgerOptions.indent,
        currencyColumn: ledgerOptions.currencyColumn,
      },
      options: {
        nameAssets: "Assets",
        nameLiabilities: "Liabilities",
        nameExpenses: "Expenses",
      },
    },
  }),
}));
vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: ({
    value,
    placeholder,
    onValueChange,
  }: {
    value: string;
    placeholder?: string;
    onValueChange: (value: string) => void;
  }) => (
    <input
      aria-label={placeholder ?? "Account"}
      value={value}
      onChange={(event) => onValueChange(event.target.value)}
    />
  ),
  CurrencyCombobox: ({ value }: { value: string }) => (
    <input aria-label="Currency" value={value} readOnly />
  ),
}));

function renderReview(
  amount = -12.5,
  currency = "USD",
  receiptStorage: string | null = null,
) {
  Object.assign(ledgerOptions, {
    receiptStorage,
    indent: 2,
    currencyColumn: 61,
  });
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  const view = render(
    <ReceiptReviewForm
      ledgerId="owner/ledger"
      parsed={{
        date: "2026-08-01",
        payee: "Cafe",
        description: "Coffee",
        amount,
        sourceAccount: "Assets:Cash",
        targetAccount: "Expenses:Food",
      }}
      primaryCurrency={currency}
      onSubmit={onSubmit}
      onReset={() => {}}
    />,
  );
  const preview = () => view.container.querySelector("pre")?.textContent;
  const header = () => preview()?.split("\n")[0];
  return { onSubmit, header, preview };
}

describe("ReceiptReviewForm storage preview", () => {
  it("previews receipt metadata and submits the expense account for default storage", async () => {
    const { onSubmit, preview } = renderReview();
    expect(
      screen.queryByRole("textbox", { name: "Select document account" }),
    ).toBeNull();
    expect(preview()?.split("\n")[1]).toBe('  receipt: "<Receipt URL>"');
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Record Transaction" }));
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ documentAccount: "Expenses:Food" }),
    );
  });

  it("requires the git document account and previews it with the transaction's link", async () => {
    const { onSubmit, preview } = renderReview(-12.5, "USD", "git");
    const documentAccount = screen.getByRole("textbox", {
      name: "Select document account",
    });
    expect(documentAccount).toHaveValue("Expenses:Food");
    const user = userEvent.setup();
    await user.clear(documentAccount);
    await user.click(
      screen.getByRole("button", { name: "Record Transaction" }),
    );
    expect(screen.getByText("Document account is required")).toBeVisible();
    expect(onSubmit).not.toHaveBeenCalled();

    await user.type(documentAccount, "Assets:Cash");
    expect(preview()?.split("\n").slice(0, 3)).toEqual([
      '2026-08-01 document Assets:Cash "<Receipt file path>" ^rcpt_ID',
      "",
      '2026-08-01 * "Cafe" "Coffee" ^rcpt_ID',
    ]);
    await user.click(
      screen.getByRole("button", { name: "Record Transaction" }),
    );
    expect(onSubmit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ documentAccount: "Assets:Cash" }),
    );
  });
});

/** The Preview writes the reader's text as valid Beancount strings (w4/981). */
describe("ReceiptReviewForm preview strings", () => {
  it("escapes quotes and backslashes, and submits the text exactly as typed", async () => {
    const { onSubmit, header } = renderReview();
    fireEvent.change(screen.getByRole("textbox", { name: "Payee" }), {
      target: { value: 'qa Bob "Cafe"' },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Description" }), {
      target: { value: "qa folder C:\\temp\\receipt" },
    });

    await waitFor(() =>
      expect(header()).toBe(
        '2026-08-01 * "qa Bob \\"Cafe\\"" "qa folder C:\\\\temp\\\\receipt"',
      ),
    );

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Record Transaction" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({
      payee: 'qa Bob "Cafe"',
      description: "qa folder C:\\temp\\receipt",
    });
  });

  it("keeps plain and Unicode text readable", async () => {
    const { header } = renderReview();
    fireEvent.change(screen.getByRole("textbox", { name: "Payee" }), {
      target: { value: "Café Zürich 日本" },
    });
    await waitFor(() =>
      expect(header()).toBe('2026-08-01 * "Café Zürich 日本" "Coffee"'),
    );
  });
});

/** The amount field accepts the precision the review's schema does (w4/982). */
describe("ReceiptReviewForm amount precision", () => {
  it.each([
    [12.345, "USD", "12.345"],
    [12.345, "KWD", "12.345"],
    [1500, "JPY", "1500"],
    [42.5, "USD", "42.50"],
    [1500, "USD", "1500.00"],
    [0.00045, "BTC", "0.00045"],
    [4.5e-7, "BTC", "0.00000045"],
  ] as const)(
    "prefills %s %s as %s in the amount, preview and submission",
    async (parsedAmount, currency, expected) => {
      const { onSubmit, preview } = renderReview(-parsedAmount, currency);
      expect(screen.getByRole("spinbutton", { name: "Amount" })).toHaveValue(
        expected,
      );
      expect(
        preview()
          ?.split("\n")
          .slice(-2)
          .map((line) => line.trim().replace(/ +/g, " ")),
      ).toEqual([
        `Expenses:Food ${expected} ${currency}`,
        `Assets:Cash -${expected} ${currency}`,
      ]);

      await userEvent
        .setup()
        .click(screen.getByRole("button", { name: "Record Transaction" }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
      expect(onSubmit.mock.calls[0]![0]).toMatchObject({
        amount: expected,
        currency,
      });
    },
  );

  it.each(["12.345", "0.00000001", "12.34", "12.50"])(
    "lets %s through native validation and records it exactly",
    async (amount) => {
      const { onSubmit } = renderReview();
      const input = screen.getByRole("spinbutton", { name: "Amount" });
      fireEvent.change(input, { target: { value: amount } });
      expect((input as HTMLInputElement).validity.stepMismatch).toBe(false);
      expect((input as HTMLInputElement).validity.valid).toBe(true);

      await userEvent
        .setup()
        .click(screen.getByRole("button", { name: "Record Transaction" }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(onSubmit.mock.calls[0]![0].amount).toBe(amount);
    },
  );

  it.each(["0", "-1"])("still refuses %s", async (amount) => {
    const { onSubmit } = renderReview();
    fireEvent.change(screen.getByRole("spinbutton", { name: "Amount" }), {
      target: { value: amount },
    });
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Record Transaction" }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

/** The amount's arrow keys step exactly and stop at zero (w4/1021). */
describe("Receipt amount stepping", () => {
  it("records an exactly stepped amount and does not step below zero", async () => {
    const { onSubmit } = renderReview();
    const input = screen.getByRole("spinbutton", {
      name: "Amount",
    }) as HTMLInputElement;
    const user = userEvent.setup();

    fireEvent.change(input, { target: { value: "0.5" } });
    input.focus();
    await user.keyboard("{ArrowDown}");
    expect(input.value).toBe("0");

    fireEvent.change(input, { target: { value: "9007199254740993.01" } });
    input.focus();
    await user.keyboard("{ArrowUp}");
    expect(input.value).toBe("9007199254740994.01");
    await user.click(
      screen.getByRole("button", { name: "Record Transaction" }),
    );
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]![0].amount).toBe("9007199254740994.01");
  });
});
