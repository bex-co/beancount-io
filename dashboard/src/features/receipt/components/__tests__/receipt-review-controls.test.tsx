import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { compileAppCss, parseRules } from "@/test/tailwind";
import { ReceiptReviewForm } from "../receipt-review-form";

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerData: { options: {} } }),
}));
vi.mock("@/common/components/ledger-comboboxes", () => ({
  AccountCombobox: () => null,
  CurrencyCombobox: () => null,
}));

const review = () =>
  render(
    <ReceiptReviewForm
      ledgerId="owner/ledger"
      parsed={{
        date: "2026-08-01",
        payee: "Cafe",
        description: "Coffee",
        amount: -4.5,
      }}
      primaryCurrency="USD"
      onSubmit={vi.fn()}
      onReset={() => {}}
    />,
  );

/** w31-routine/725 */
describe("The receipt review's controls", () => {
  it("name the date by its label, which focuses it", async () => {
    review();
    const date = screen.getByRole("textbox", { name: "Date" });
    expect(date).toHaveValue("2026-08-01");
    await userEvent.setup().click(screen.getByText("Date"));
    expect(date).toHaveFocus();
  });

  // At 320 px "Upload Different Receipt" began 62 px left of the screen.
  // jsdom has no layout, so this checks the CSS the row emits; the geometry
  // was measured in a browser in all 15 languages.
  it("wrap the buttons that do not fit one row", async () => {
    review();
    const row = screen.getByRole("button", {
      name: "Upload Different Receipt",
    }).parentElement!;
    expect(row).toContainElement(
      screen.getByRole("button", { name: "Record Transaction" }),
    );
    const rules = parseRules(await compileAppCss([...row.classList]));
    const css = [...row.classList].map((name) => rules.get(name)).join("\n");
    expect(css).toMatch(/flex-wrap:\s*wrap/);
    // Not a margin, which would also push a wrapped button from the edge.
    expect(css).toMatch(/gap:\s*calc\(var\(--spacing\) \* 2\)/);
  });
});
