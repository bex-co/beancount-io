import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { ReceiptSuccessCard } from "../receipt-success-card";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");

// The parsed receipt's date reads in the reader's language, not "Feb 13,
// 2026" everywhere (w0/048). English keeps the format it had.
describe("ReceiptSuccessCard date", () => {
  it.each([
    ["de", "13.02.2026"],
    ["ru", "13 февр. 2026 г."],
    ["zh", "2026年2月13日"],
    ["en", "Feb 13, 2026"],
    ["fa", "۱۳ فوریه ۲۰۲۶"],
  ])("reads the Gregorian ledger date in %s", async (language, expected) => {
    const localization = createLocalization();
    await localization.changeLanguage(language);
    render(
      <LocalizationProvider localization={localization}>
        <ReceiptSuccessCard
          formData={{
            date: "2026-02-13",
            payee: "Café",
            description: "Coffee",
            amount: "4.50",
            direction: "purchase",
            currency: "EUR",
            expenseAccount: "Expenses:Food",
            paymentAccount: "Assets:Cash",
            documentAccount: "Assets:Cash",
          }}
          ledgerOwner="o"
          ledgerName="l"
          onReset={() => {}}
        />
      </LocalizationProvider>,
    );
    expect(screen.getByText(expected)).toBeInTheDocument();
  });
});
