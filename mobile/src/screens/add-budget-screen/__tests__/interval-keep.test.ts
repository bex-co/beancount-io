import fs from "fs";
import path from "path";
import { buildBudgetEntry } from "../../budget-screen/build-budget-entry";
import { writableBudgetInterval } from "../../budget-screen/selectors/budget-labels";

// w23-routine/314: Update on a `fiscal_year` card started at "Monthly" and sent
// `FISCAL_YEAR`, which `BudgetInterval` refused; the form said the server
// "didn't confirm the save". A `year` card started at Monthly too.
describe("Update Budget's interval", () => {
  const source = fs
    .readFileSync(path.join(__dirname, "..", "add-budget-screen.tsx"), "utf8")
    .replace(/\s+/g, "");

  it("starts at the card's cadence, written as the schema names it", () => {
    expect(
      source.includes(
        'cardInterval?writableBudgetInterval(cardInterval):"MONTHLY",',
      ),
    ).toBe(true);
    const sent = (interval: string) =>
      buildBudgetEntry({
        account: "Expenses:Food:Restaurants",
        interval: writableBudgetInterval(interval)!,
        number: "600",
        currency: "USD",
        date: new Date(2026, 11, 9),
      }).budget?.interval as string | undefined;
    expect(sent("year")).toBe("YEARLY");
    expect(sent("month")).toBe("MONTHLY");
    expect(sent("quarterly")).toBe("QUARTERLY");
  });

  it("says before Done that a fiscal cadence cannot be kept, and sends nothing", () => {
    expect(writableBudgetInterval("fiscal_year")).toBe(null);
    expect(writableBudgetInterval("FISCAL_QUARTER")).toBe(null);
    expect(source.includes("interval!==null&&")).toBe(true);
    expect(source.includes("if(!canSubmit||interval===null){return;}")).toBe(
      true,
    );
    expect(
      source.includes(
        'interval===null?(<InlineErrorstyle={styles.error}message={t("budgetIntervalNotWritable")}/>',
      ),
    ).toBe(true);
    // The row names the card's own cadence until another is picked.
    expect(
      source.includes("value={t(intervalLabelKey(interval??cardInterval))}"),
    ).toBe(true);
  });

  it("is handed the directive's own spelling by the card", () => {
    const screen = fs
      .readFileSync(
        path.join(__dirname, "..", "..", "budget-screen", "budget-screen.tsx"),
        "utf8",
      )
      .replace(/\/\/.*$/gm, "")
      .replace(/\s+/g, "");
    expect(screen.includes("interval:group.interval,")).toBe(true);
  });
});
