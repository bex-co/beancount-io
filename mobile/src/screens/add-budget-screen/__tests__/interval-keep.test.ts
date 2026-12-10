import fs from "fs";
import path from "path";
import { buildBudgetEntry } from "../../budget-screen/build-budget-entry";
import {
  budgetIntervalOptions,
  writableBudgetInterval,
} from "../../budget-screen/selectors/budget-labels";
import {
  budgetIntervalChoice,
  initialBudgetInterval,
  olderServerRefusedFiscal,
  type FiscalWriteState,
} from "../interval-choice";
import type { FiscalYearEnd } from "../../../common/fiscal-year";

// w23-routine/314: Update on a `fiscal_year` card started at "Monthly" and sent
// `FISCAL_YEAR`, which `BudgetInterval` refused; the form said the server
// "didn't confirm the save". A `year` card started at Monthly too.
// w23-routine/335: once the API took fiscal cadences (`8d2eff2dc`), the form
// still offered only the five calendar ones, so changing only the amount of a
// "Per fiscal year" budget forced a calendar budget in its place.
const JUNE_30: FiscalYearEnd = { month: 6, day: 30 };
// April 5: the fiscal year starts on April 6, so it has no quarters.
const APRIL_5: FiscalYearEnd = { month: 4, day: 5 };
const DECEMBER_31: FiscalYearEnd = { month: 12, day: 31 };

const CALENDAR = ["DAILY", "WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY"];

const read = (yearEnd: FiscalYearEnd | undefined): FiscalWriteState => ({
  yearEnd,
  settled: true,
  refused: false,
});

const sent = (interval: string) =>
  buildBudgetEntry({
    account: "Expenses:Housing:Rent",
    interval,
    number: "22000",
    currency: "USD",
    date: new Date(2026, 11, 10),
  }).budget?.interval as string | undefined;

// The production refusal of `FISCAL_YEAR` before the API took it, as Apollo
// hands it over: a 400 whose GraphQL body rides on the network error.
const enumRefusal = (value: string) =>
  Object.assign(
    new Error("Response not successful: Received status code 400"),
    {
      graphQLErrors: [],
      networkError: Object.assign(new Error("Received status code 400"), {
        statusCode: 400,
        result: {
          errors: [
            {
              message: `Variable "$entries" got invalid value "${value}" at "entries[0].budget.interval"; Value "${value}" does not exist in "BudgetInterval" enum.`,
              extensions: { code: "BAD_USER_INPUT" },
            },
          ],
        },
      }),
    },
  );

describe("the cadences Add and Update offer", () => {
  it("adds the fiscal ones the ledger's fiscal-year-end permits, as the server rules", () => {
    expect(budgetIntervalOptions(JUNE_30)).toEqual([
      "DAILY",
      "WEEKLY",
      "MONTHLY",
      "QUARTERLY",
      "FISCAL_QUARTER",
      "YEARLY",
      "FISCAL_YEAR",
    ]);
    expect(budgetIntervalOptions(APRIL_5)).toEqual([
      ...CALENDAR,
      "FISCAL_YEAR",
    ]);
    // Japan's `15-31`: FY2025 runs April through March, with quarters.
    expect(budgetIntervalOptions({ month: 15, day: 31 })).toEqual([
      "DAILY",
      "WEEKLY",
      "MONTHLY",
      "QUARTERLY",
      "FISCAL_QUARTER",
      "YEARLY",
      "FISCAL_YEAR",
    ]);
  });

  it("keeps exactly the five calendar ones on a calendar-year ledger", () => {
    expect(budgetIntervalOptions(DECEMBER_31)).toEqual(CALENDAR);
    expect(budgetIntervalOptions(undefined)).toEqual(CALENDAR);
    expect(budgetIntervalOptions(null)).toEqual(CALENDAR);
    expect(budgetIntervalChoice("MONTHLY", read(DECEMBER_31)).options).toEqual(
      CALENDAR,
    );
  });
});

describe("Update Budget's interval", () => {
  it("starts at the card's cadence, written as the schema names it", () => {
    expect(sent(initialBudgetInterval("year"))).toBe("YEARLY");
    expect(sent(initialBudgetInterval("month"))).toBe("MONTHLY");
    expect(sent(initialBudgetInterval("quarterly"))).toBe("QUARTERLY");
    // Add has no card and starts Monthly.
    expect(initialBudgetInterval(undefined)).toBe("MONTHLY");
    expect(initialBudgetInterval("")).toBe("MONTHLY");
  });

  it("keeps a fiscal card's cadence with Done enabled, and sends it", () => {
    for (const [card, value] of [
      ["fiscal_year", "FISCAL_YEAR"],
      ["fiscal_quarter", "FISCAL_QUARTER"],
    ]) {
      const start = initialBudgetInterval(card);
      expect([card, start]).toEqual([card, value]);
      const choice = budgetIntervalChoice(start, read(JUNE_30));
      expect([card, choice.sendable, choice.notWritable]).toEqual([
        card,
        true,
        false,
      ]);
      expect([card, choice.pickerValue]).toEqual([card, value]);
      expect([card, sent(start)]).toEqual([card, value]);
    }
  });

  it("says before Done that a cadence the year end no longer permits cannot be kept", () => {
    // A fiscal quarter on a year that starts April 6, and a fiscal year once
    // the option is gone: the picker opens on the calendar twin.
    const quarter = budgetIntervalChoice(
      initialBudgetInterval("fiscal_quarter"),
      read(APRIL_5),
    );
    expect([
      quarter.sendable,
      quarter.notWritable,
      quarter.pickerValue,
    ]).toEqual([false, true, "QUARTERLY"]);
    const year = budgetIntervalChoice(
      initialBudgetInterval("fiscal_year"),
      read(DECEMBER_31),
    );
    expect([year.sendable, year.notWritable, year.pickerValue]).toEqual([
      false,
      true,
      "YEARLY",
    ]);
  });

  it("waits for the year end before sending or explaining a fiscal cadence", () => {
    const pending = budgetIntervalChoice("FISCAL_YEAR", {
      yearEnd: undefined,
      settled: false,
      refused: false,
    });
    expect([pending.sendable, pending.notWritable]).toEqual([false, false]);
    // A calendar cadence never waits.
    expect(
      budgetIntervalChoice("YEARLY", {
        yearEnd: undefined,
        settled: false,
        refused: false,
      }).sendable,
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

describe("a server older than fiscal budget writes", () => {
  it("is recognised by its refusal of the fiscal cadence", () => {
    expect(
      olderServerRefusedFiscal("FISCAL_YEAR", enumRefusal("FISCAL_YEAR")),
    ).toBe(true);
    expect(
      olderServerRefusedFiscal("FISCAL_QUARTER", enumRefusal("FISCAL_QUARTER")),
    ).toBe(true);
    // Any other failure keeps the screen's own message.
    expect(
      olderServerRefusedFiscal(
        "FISCAL_YEAR",
        new Error("Network request failed"),
      ),
    ).toBe(false);
    expect(
      olderServerRefusedFiscal(
        "FISCAL_YEAR",
        Object.assign(
          new Error(
            "entry 0: budget interval fiscal_year requires a fiscal-year-end other than 12-31",
          ),
          {
            graphQLErrors: [{ extensions: { code: "BAD_USER_INPUT" } }],
          },
        ),
      ),
    ).toBe(false);
    expect(olderServerRefusedFiscal("FISCAL_YEAR", undefined)).toBe(false);
    // A calendar cadence is never taken back.
    expect(olderServerRefusedFiscal("YEARLY", enumRefusal("YEARLY"))).toBe(
      false,
    );
  });

  it("gets today's form back: no fiscal option, the message, Done disabled", () => {
    const refused = budgetIntervalChoice("FISCAL_YEAR", {
      yearEnd: JUNE_30,
      settled: true,
      refused: true,
    });
    expect(refused.options).toEqual(CALENDAR);
    expect([
      refused.sendable,
      refused.notWritable,
      refused.pickerValue,
    ]).toEqual([false, true, "YEARLY"]);
  });

  it("gets it too when the year end cannot be read at all", () => {
    // An error answered the read (a server without `fiscalYearEnd`).
    const unread = budgetIntervalChoice("FISCAL_QUARTER", {
      yearEnd: undefined,
      settled: true,
      refused: false,
    });
    expect(unread.options).toEqual(CALENDAR);
    expect([unread.sendable, unread.notWritable, unread.pickerValue]).toEqual([
      false,
      true,
      "QUARTERLY",
    ]);
  });

  it("is read from the refusal the screen is handed, and nothing else", () => {
    const source = fs
      .readFileSync(path.join(__dirname, "..", "add-budget-screen.tsx"), "utf8")
      .replace(/\s+/g, "");
    expect(
      source.includes(
        "if(olderServerRefusedFiscal(interval,result.error)){setFiscalRefused(true);return;}",
      ),
    ).toBe(true);
    expect(source.includes("intervalChoice.sendable&&")).toBe(true);
    expect(
      source.includes(
        'intervalChoice.notWritable?(<InlineErrorstyle={styles.error}message={t("budgetIntervalNotWritable")}/>',
      ),
    ).toBe(true);
  });
});

describe("writableBudgetInterval", () => {
  it("names every cadence the schema has", () => {
    expect(writableBudgetInterval("fiscal_year")).toBe("FISCAL_YEAR");
    expect(writableBudgetInterval("FISCAL_QUARTER")).toBe("FISCAL_QUARTER");
    expect(writableBudgetInterval("fortnightly")).toBe("MONTHLY");
  });
});
