import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SupportedLanguage } from "@/i18n/config";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import type { FiscalYearEnd } from "@/common/lib/fava-options/fiscal-year";
import { BudgetHistoryTable } from "../budget-history-table";
import { DeleteBudgetDialog } from "../delete-budget-dialog";
import type { BudgetGroup } from "../types";

vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ query: vi.fn() }),
  useMutation: () => [vi.fn()],
}));
vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useApolloCacheClear: () => vi.fn(),
  useLedgerWriteRefresh: () => vi.fn(),
}));
vi.mock("@/common/lib/errors/error-message", () => ({
  useErrorMessage: () => (err: Error) => err.message,
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));

async function renderDialog(
  language: SupportedLanguage,
  interval: string,
  fiscalYearEnd?: FiscalYearEnd,
) {
  const localization = createLocalization();
  await localization.changeLanguage(language);
  const entry = {
    date: "2026-01-01",
    interval,
    amount: "1250.75 USD",
    entry_hash: `h-${interval}`,
  };
  const group: BudgetGroup = {
    ...entry,
    account: "Expenses:Food:Groceries",
    currency: "USD",
    budgetHistory: [entry],
  };

  function DeleteFlow() {
    const [target, setTarget] = useState<BudgetGroup | null>(null);
    return (
      <>
        <BudgetHistoryTable
          group={group}
          ariaLabelledBy="budget-history"
          fiscalYearEnd={fiscalYearEnd}
          onDelete={setTarget}
        />
        <DeleteBudgetDialog
          target={target}
          ledgerId="qa/books"
          fiscalYearEnd={fiscalYearEnd}
          onOpenChange={() => setTarget(null)}
          onSuccess={vi.fn()}
        />
      </>
    );
  }

  render(
    <LocalizationProvider localization={localization}>
      <DeleteFlow />
    </LocalizationProvider>,
  );
  const row = within(screen.getAllByRole("row")[1]);
  const amount = row.getAllByRole("cell")[2].textContent!;
  const button = row.getByRole("button");
  const deleteName = button.getAttribute("aria-label");
  fireEvent.click(button);
  const dialog = screen.getByRole("alertdialog");
  const description = document.getElementById(
    dialog.getAttribute("aria-describedby")!,
  );
  return { question: description?.textContent, amount, deleteName };
}

describe("DeleteBudgetDialog cadence language (w4/1081)", () => {
  it.each([
    ["en", "fiscal_year", "fiscal-year budget directive", "Per fiscal year"],
    [
      "en",
      "fiscal_quarter",
      "fiscal-quarter budget directive",
      "Per fiscal quarter",
    ],
    [
      "de",
      "fiscal_year",
      "geschäftsjahresbezogene Budgetrichtlinie",
      "Pro Geschäftsjahr",
    ],
    [
      "de",
      "fiscal_quarter",
      "geschäftsquartalsbezogene Budgetrichtlinie",
      "Pro Geschäftsquartal",
    ],
    [
      "fa",
      "fiscal_year",
      "دستورالعمل بودجه بر اساس سال مالی",
      "بر اساس سال مالی",
    ],
    [
      "fa",
      "fiscal_quarter",
      "دستورالعمل بودجه بر اساس فصل مالی",
      "بر اساس فصل مالی",
    ],
  ] as const)(
    "uses the localized %s confirmation for %s",
    async (language, interval, phrase, label) => {
      const { question, deleteName, amount } = await renderDialog(
        language,
        interval,
        { month: 6, day: 30 },
      );
      expect(question).toContain(phrase);
      expect(question).toContain(amount);
      expect(question).not.toContain("fiscal_");
      expect(deleteName).toContain(label);
    },
  );

  it.each([
    ["fiscal_year", 12, 31],
    ["fiscal_quarter", 4, 5],
    ["unrecognized", 6, 30],
  ] as const)(
    "preserves the stored %s token when unavailable",
    async (interval, month, day) => {
      const { question } = await renderDialog("en", interval, { month, day });
      expect(question).toContain(`Delete the ${interval} budget directive`);
    },
  );

  it.each([
    ["Daily", "tägliche"],
    ["Weekly", "wöchentliche"],
    ["month", "monatliche"],
    ["Quarterly", "vierteljährliche"],
    ["Yearly", "jährliche"],
  ])("names the %s cadence in German", async (interval, phrase) => {
    const { question, deleteName, amount } = await renderDialog("de", interval);
    expect(question).toContain(
      `Die ${phrase} Budgetrichtlinie von 1.250,75 USD`,
    );
    expect(deleteName).toContain(amount);
  });

  it.each([
    ["Daily", "روزانه"],
    ["Weekly", "هفتگی"],
    ["Monthly", "ماهانه"],
    ["Quarterly", "فصلی"],
    ["Yearly", "سالانه"],
  ])("names the %s cadence in Persian", async (interval, phrase) => {
    const { question, deleteName, amount } = await renderDialog("fa", interval);
    expect(question).toContain(phrase);
    expect(question).not.toContain(interval.toLowerCase());
    expect(question).toContain(amount);
    expect(deleteName).toContain(amount);
  });

  it("keeps the English control wording", async () => {
    const { question, deleteName } = await renderDialog("en", "Monthly");
    expect(question).toBe(
      "Delete the monthly budget directive of 1,250.75 USD for Expenses:Food:Groceries effective 2026-01-01? This removes a single budget entry and cannot be undone.",
    );
    expect(deleteName).toContain("1,250.75 USD, Monthly");
  });

  it.each([
    ["bg", "месечната бюджетна директива"],
    ["ca", "directiva pressupostària mensual"],
    ["es", "directiva presupuestaria mensual"],
    ["fr", "directive budgétaire mensuelle"],
    ["nl", "maandelijkse budgetrichtlijn"],
    ["pt", "diretiva orçamentária mensal"],
    ["ru", "ежемесячную директиву бюджета"],
    ["sk", "mesačnú rozpočtovú direktívu"],
    ["uk", "щомісячну бюджетну директиву"],
  ] as const)(
    "uses natural %s wording and matches the amount in the row",
    async (language, phrase) => {
      const { question, deleteName, amount } = await renderDialog(
        language,
        "Monthly",
      );
      expect(question).toContain(phrase);
      expect(question).toContain(amount);
      expect(deleteName).toContain(amount);
    },
  );

  it.each(["ja", "ko", "zh"] as const)(
    "matches the amount in the %s history row",
    async (language) => {
      const { question, deleteName, amount } = await renderDialog(
        language,
        "Monthly",
      );
      expect(question).toContain(amount);
      expect(deleteName).toContain(amount);
    },
  );
});
