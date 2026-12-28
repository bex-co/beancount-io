import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { enUS } from "react-day-picker/locale/en-US";
import i18n from "@/i18n";
import { ReceiptReviewForm } from "../receipt-review-form";

/**
 * Receipt Review accepted any positive ledger decimal, so German `1.234`
 * was recorded as 1.234 while the field asked which was meant (w5/1473).
 * Messages are the English catalog's; the language is set per test.
 */
vi.mock("@/common/hooks/use-date-locale", () => ({
  useDateLocale: () => enUS,
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerData: {
      options: {
        nameAssets: "Assets",
        nameLiabilities: "Liabilities",
        nameExpenses: "Expenses",
      },
    },
  }),
}));
vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: ({ value }: { value: string }) => (
    <input aria-label="Account" value={value} readOnly />
  ),
  CurrencyCombobox: ({ value }: { value: string }) => (
    <input aria-label="Currency" value={value} readOnly />
  ),
}));

afterEach(async () => {
  await i18n.changeLanguage("en");
});

function review() {
  const onSubmit = vi.fn().mockResolvedValue(undefined);
  render(
    <ReceiptReviewForm
      ledgerId="owner/ledger"
      parsed={{
        date: "2026-08-01",
        payee: "Cafe",
        description: "Coffee",
        amount: -12.5,
        sourceAccount: "Assets:Cash",
        targetAccount: "Expenses:Food",
      }}
      primaryCurrency="USD"
      onSubmit={onSubmit}
      onReset={() => {}}
    />,
  );
  return onSubmit;
}

describe("Receipt Review with an ambiguous amount", () => {
  it.each([
    ["de", "1.234", "1234", "1234"],
    ["es", "4.500", "4,500", "4.500"],
  ])(
    "in %s, %s records nothing until a reading is chosen; %s records %s",
    async (language, text, choice, booked) => {
      await i18n.changeLanguage(language);
      const user = userEvent.setup();
      const onSubmit = review();
      const amount = screen.getByRole("spinbutton", { name: "Amount" });
      fireEvent.change(amount, { target: { value: text } });
      const record = screen.getByRole("button", { name: "Record Transaction" });

      await user.click(record);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(onSubmit).not.toHaveBeenCalled();
      // The field's question is the only message, and focus goes there.
      expect(screen.queryByText("Amount must be a positive number")).toBeNull();
      await waitFor(() => expect(amount).toHaveFocus());

      await user.click(screen.getByRole("button", { name: choice }));
      await user.click(record);
      await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
      expect(onSubmit.mock.calls[0]![0].amount).toBe(booked);
    },
  );
});
