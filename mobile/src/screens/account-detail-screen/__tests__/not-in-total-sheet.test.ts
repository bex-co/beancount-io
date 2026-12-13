import fs from "fs";
import path from "path";
import { AccountReportQuery } from "@/generated-graphql/graphql";
import { selectAccountBalanceDisplay } from "../selectors/select-account-balance-series";
import { balanceNotes, valuationDetails } from "../../../common/valuation";

/**
 * w21/742: account detail's header said "Balance · 1 not in total" and
 * nothing opened it, so a Wise account's 500.00 EUR appeared only on one
 * journal row far below. Home's status line opens the valuation sheet.
 */
const report = (balance: Record<string, string>) =>
  ({
    getLedgerAccountReport: {
      linechartData: [{ date: "2026-08-06", balance }],
    },
  }) as unknown as AccountReportQuery;
const wise = { USD: "1000.00", EUR: "500.00" };
const display = selectAccountBalanceDisplay(
  "USD",
  report(wise),
  report(wise),
  [],
  "2026-10-23",
  wise,
);

describe("account detail's status line", () => {
  it("counts the EUR it leaves out, and opens a sheet that lists it", () => {
    expect(
      balanceNotes(display, "USD", (key) => key, "en").includes(
        "notInTotalCount",
      ),
    ).toBe(true);
    expect(valuationDetails(display.valuation)?.notInTotal).toEqual([
      { currency: "EUR", number: 500, scale: 2 },
    ]);
  });

  /**
   * w23-routine/407: a one-currency foreign account read "-2,500.00 EUR" with
   * a bare "Balance ›", and its sheet called that same figure "Not in total".
   * A lot at a CHF cost counted "1 at cost (no price)" and its sheet added
   * the lot's own cost as an uncounted "Not in total" row.
   */
  const notes = (shown: ReturnType<typeof selectAccountBalanceDisplay>) =>
    balanceNotes(shown, "USD", (key) => key, "en");

  it("opens nothing for an account holding one foreign currency", () => {
    const gifts = { EUR: "-2500.00" };
    const shown = selectAccountBalanceDisplay(
      "USD",
      report(gifts),
      report(gifts),
      [],
      "2026-12-13",
      gifts,
      [],
      report({ "EUR {}": "-2500.00" }),
    );
    expect(shown.kind).toBe("units");
    expect(notes(shown)).toEqual([]);
    expect(valuationDetails(shown.valuation)).toBe(null);
  });

  it("lists a foreign-cost lot once, at cost, with no row for its cost", () => {
    const shown = selectAccountBalanceDisplay(
      "USD",
      report({ CHF: "152407.4060205" }),
      report({ QAFUND: "12.345" }),
      [],
      "2026-12-13",
      { CHF: "152407.4060205" },
      [],
      report({ "QAFUND {CHF}": "12.345" }),
    );
    expect(shown.kind).toBe("units");
    expect(notes(shown)).toEqual(["atCostNoPriceCount"]);
    const details = valuationDetails(shown.valuation);
    expect(details?.atCostNoPrice).toEqual([
      { currency: "QAFUND", costCurrency: "CHF", number: 12.345, scale: 3 },
    ]);
    expect(details?.notInTotal).toEqual([]);
  });

  it("still names and lists a second currency a valued commodity leaves out", () => {
    // Lots at a USD cost are priced; lots at a CHF cost have no price, so the
    // value is the USD part and the CHF part is the remainder (w21/555).
    const current = { USD: "1500.00", CHF: "400.00" };
    const shown = selectAccountBalanceDisplay(
      "USD",
      report(current),
      report({ VTI: "15" }),
      [{ base: "VTI", quote: "USD", prices: [{ date: "2026-12-12" }] }],
      "2026-12-13",
      current,
      [],
      report({ "VTI {USD}": "10", "VTI {CHF}": "5" }),
    );
    expect(shown.kind).toBe("units");
    expect(notes(shown).includes("notInTotal")).toBe(true);
    expect(valuationDetails(shown.valuation)?.notInTotal).toEqual([
      { currency: "CHF", number: 400, scale: 2 },
    ]);
  });

  it("opens nothing for a cash balance with nothing to say", () => {
    const cash = selectAccountBalanceDisplay(
      "USD",
      report({ USD: "1000.00" }),
      report({ USD: "1000.00" }),
      [],
      "2026-10-23",
      { USD: "1000.00" },
    );
    expect(valuationDetails(cash.valuation)).toBe(null);
  });

  it("is a button on account detail, which mounts the sheet", () => {
    const read = (...parts: string[]) =>
      fs
        .readFileSync(path.join(__dirname, "..", "..", "..", ...parts), "utf8")
        .replace(/\s+/g, "");
    const screen = read(
      "screens",
      "account-detail-screen",
      "account-detail-screen.tsx",
    );
    expect(screen.includes("onLabelPress={openValuation}")).toBe(true);
    expect(
      screen.includes("<ValuationSheetvaluation={valuationOpen?details:null}"),
    ).toBe(true);
    const card = read("components", "balance-chart-card", "index.tsx");
    expect(card.includes("{onLabelPress&&(<PressableScale")).toBe(true);
    expect(card.includes("label={onLabelPress?undefined:label}")).toBe(true);
  });
});
