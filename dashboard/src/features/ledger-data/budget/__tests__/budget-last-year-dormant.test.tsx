/**
 * Last year on a ledger that stopped (w5/1234). The page summarised every
 * span but All time for the ledger's quiet day, the end of its last whole
 * month. Last year alone never checked that day against its own dates, so a
 * ledger that stopped before 2025 called December 2025 "In progress", and
 * one that stopped in 2026 said its 2025 figures were "as of" a day in 2026.
 */
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GetLedgerAccountDirectivesDocument,
  GetLedgerIntervalTotalsDocument,
  GetLedgerJournalDocument,
} from "@/graphql/definitions";
import { en } from "@/i18n/locales";
import {
  END_OF_YEAR,
  type FiscalYearEnd,
} from "@/common/lib/fava-options/fiscal-year";
import LedgerBudgetPage from "../index";
import type { BudgetEntry } from "../types";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");

const { query, fiscal } = vi.hoisted(() => ({
  query: vi.fn(),
  fiscal: { yearEnd: undefined as FiscalYearEnd | undefined },
}));
vi.mock("@/common/hooks/use-fiscal-year-end", () => ({
  useFiscalYearEnd: () => fiscal.yearEnd ?? END_OF_YEAR,
}));
vi.mock("@apollo/client/react", () => ({
  useQuery: query,
  useApolloClient: () => ({ query: vi.fn() }),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    primaryCurrency: "USD",
    ledgerData: { options: { renderCommas: true, nameIncome: "Income" } },
  }),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: false }),
}));
vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: () => null,
}));
vi.mock("../add-budget-dialog", () => ({ AddBudgetDialog: () => null }));
vi.mock("../delete-budget-dialog", () => ({ DeleteBudgetDialog: () => null }));

/** One budget's ledger: its last transaction, the budget, and its spending. */
type Ledger = {
  dataThrough: string;
  budget: BudgetEntry;
  bucketEnds?: string[];
  /** USD actuals by the period's last day. */
  spent?: Record<string, string>;
};

const budgetEntry = (
  account: string,
  date: string,
  number: string,
  interval = "monthly",
): BudgetEntry => ({
  date,
  entry_hash: account,
  directive_type: "custom",
  type: "budget",
  values: [account, interval, { number, currency: "USD" }],
});

/** Every month's last day from `start`'s month through `end`'s. */
function monthEnds(start: string, end: string): string[] {
  const ends: string[] = [];
  let [year, month] = start.split("-").map(Number);
  const last = end.slice(0, 7);
  for (;;) {
    ends.push(new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10));
    if (`${year}-${String(month).padStart(2, "0")}` === last) return ends;
    month += 1;
    if (month > 12) [year, month] = [year + 1, 1];
  }
}

let ledger: Ledger;
let i18n = createInstance();

beforeEach(async () => {
  query.mockReset();
  query.mockImplementation((document: unknown, options: unknown) => {
    if ((options as { skip?: boolean })?.skip) return { loading: false };
    const { variables } = options as {
      variables: { query?: { directiveTypes: string[] }; time?: string };
    };
    if (document === GetLedgerJournalDocument) {
      const data = variables.query!.directiveTypes.includes("Custom")
        ? [ledger.budget]
        : [{ date: ledger.dataThrough }];
      return { data: { getLedgerJournal: { total: 1, data } }, loading: false };
    }
    if (document === GetLedgerIntervalTotalsDocument) {
      // All time: the year the entries end in, through their last day.
      const [start, end] = variables.time?.split(" - ") ?? [
        `${ledger.dataThrough.slice(0, 4)}-01-01`,
        ledger.dataThrough,
      ];
      return {
        data: {
          getLedgerIntervalTotals: (
            ledger.bucketEnds ?? monthEnds(start, end)
          ).map((date) => ({
            date,
            balance: ledger.spent?.[date] ? { USD: ledger.spent[date] } : {},
            accountBalances: {},
          })),
        },
        loading: false,
      };
    }
    if (document === GetLedgerAccountDirectivesDocument) {
      return { data: { getLedgerAccountDirectives: [] }, loading: false };
    }
    throw new Error("Unexpected budget query");
  });
  i18n = createInstance();
  await i18n.init({
    lng: "en",
    fallbackLng: "en",
    resources: { en: { translation: en } },
    interpolation: { escapeValue: false, prefix: "{", suffix: "}" },
  });
  fiscal.yearEnd = undefined;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 10, 27, 12));
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

async function mountPage() {
  const rootRoute = createRootRoute({ component: () => <Outlet /> });
  const ledgerRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/ledger/$ledgerOwner/$ledgerName",
    component: () => <Outlet />,
  });
  const budgetRoute = createRoute({
    getParentRoute: () => ledgerRoute,
    path: "/budget",
    component: LedgerBudgetPage,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([ledgerRoute.addChildren([budgetRoute])]),
    history: createMemoryHistory({
      initialEntries: ["/ledger/alice/books/budget"],
    }),
  });
  await router.load();
  render(
    <I18nextProvider i18n={i18n}>
      <RouterProvider router={router} />
    </I18nextProvider>,
  );
  await screen.findByRole("textbox", { name: "Search budgets by account..." });
}

/** The summary's note under its caption, and its one budget row. */
async function summaryAfterChoosing(span: string) {
  await userEvent
    .setup()
    .click(
      within(screen.getByRole("group", { name: "Time span" })).getByRole(
        "button",
        { name: span, exact: true },
      ),
    );
  const table = document.getElementById("budget-summary")!;
  await waitFor(() =>
    expect(within(table).getAllByRole("row")).toHaveLength(2),
  );
  const text = (element: Element | null | undefined) =>
    // Dates in the note keep word joiners at their hyphens.
    element?.textContent
      ?.replace(/\u2060/g, "")
      .replace(/\s+/g, " ")
      .trim();
  return {
    note: text(table.querySelector("caption > span")),
    row: text(within(table).getAllByRole("row")[1]),
    card: text(
      document.getElementById(
        `budget-${String(ledger.budget.values[0]).replace(/:/g, "-")}-USD`,
      ),
    ),
  };
}

describe("Budget's Last year on a ledger that stopped (w5/1234)", () => {
  it("says the example's entries end before the year, and keeps its row", async () => {
    ledger = {
      dataThrough: "2017-09-08",
      budget: budgetEntry("Expenses:Food:Restaurant", "2026-10-30", "600"),
    };
    await mountPage();
    const { note, row } = await summaryAfterChoosing("Last year");
    expect(note).toBe(
      "Entries end on 2017-09-08, before this time span begins.",
    );
    expect(row).toContain("December 2025");
    expect(row).toContain("No target yet · First target Oct 30, 2026");
  });

  it("judges December as complete when the entries end before the year", async () => {
    ledger = {
      dataThrough: "2024-06-15",
      budget: budgetEntry("Expenses:Food:Groceries", "2024-01-01", "200"),
    };
    await mountPage();
    const { note, row, card } = await summaryAfterChoosing("Last year");
    for (const reading of [row, card]) {
      expect(reading).toContain("December 2025");
      expect(reading).not.toContain("In progress");
      expect(reading).toContain("Below target");
    }
    expect(note).toBe(
      "Entries end on 2024-06-15, before this time span begins.",
    );
  });

  it("names no later day when the entries end after the year", async () => {
    ledger = {
      dataThrough: "2026-08-28",
      budget: budgetEntry("Expenses:Food:Groceries", "2025-01-01", "300"),
    };
    await mountPage();
    const lastYear = await summaryAfterChoosing("Last year");
    expect(lastYear.note).toBe("");
    expect(lastYear.row).toContain("December 2025");
    expect(lastYear.row).toContain("300.00 USD");
    expect(lastYear.row).toContain("Below target");
    expect(lastYear.card).toContain("December 2025");
    expect(lastYear.card).toContain("Below target");

    // This year still holds the quiet day, and still says so.
    const thisYear = await summaryAfterChoosing("This year");
    expect(thisYear.note).toBe(
      "Entries end on 2026-08-28, so figures are as of 2026-07-31, the end of the last full month.",
    );
    expect(thisYear.row).toContain("July 2026");
  });

  it("reads its last whole month when the entries end inside the year", async () => {
    ledger = {
      dataThrough: "2025-06-15",
      budget: budgetEntry("Expenses:Food:Groceries", "2025-01-01", "300"),
      spent: { "2025-05-31": "120" },
    };
    await mountPage();
    const { note, row, card } = await summaryAfterChoosing("Last year");
    expect(note).toBe(
      "Entries end on 2025-06-15, so figures are as of 2025-05-31, the end of the last full month.",
    );
    for (const reading of [row, card]) {
      expect(reading).toContain("May 2025");
      expect(reading).toContain("120.00 USD");
      expect(reading).toContain("Below target");
    }
  });
});

describe("Budget's first partial month on a ledger that stopped (w5/1509)", () => {
  it.each([
    ["This year", "2026-01-15", "November 2026"],
    ["This year", "2026-01-01", "November 2026"],
    ["Last 12 months", "2025-11-28", "November 2026"],
    ["Last year", "2025-01-15", "December 2025"],
  ])(
    "describes %s when entries end on %s",
    async (span, dataThrough, period) => {
      ledger = {
        dataThrough,
        budget: budgetEntry("Expenses:Food:Groceries", "2024-01-01", "300"),
      };
      await mountPage();
      const { note, row, card } = await summaryAfterChoosing(span);

      expect(note).toBe(
        `Entries end on ${dataThrough}. No full month in this time span has entries yet.`,
      );
      expect(row).toContain(period);
      expect(card).toContain(period);
    },
  );
});

describe("Budget on the last day of a live period (w5/1510)", () => {
  it.each([
    ["Expenses:Groceries", "monthly", "March 2028", "20", "In progress"],
    ["Expenses:Coffee", "quarterly", "Q1 2028", "20", "In progress"],
    ["Expenses:Insurance", "daily", "2028-03-31", "20", "In progress"],
    ["Income:Salary", "monthly", "March 2028", "-20", "In progress"],
    ["Expenses:Groceries", "monthly", "March 2028", "120", "Above target"],
  ])(
    "shows %s (%s) for %s with an actual of %s as %s",
    async (account, interval, period, actual, verdict) => {
      vi.setSystemTime(new Date(2028, 2, 31, 17, 30));
      ledger = {
        dataThrough: "2028-02-29",
        budget: budgetEntry(
          account,
          "2028-01-01",
          account === "Income:Salary" ? "-100" : "100",
          interval,
        ),
        bucketEnds: ["2028-03-31"],
        spent: { "2028-03-31": actual },
      };
      await mountPage();
      const { note, row, card } = await summaryAfterChoosing("This year");

      expect(note).toBe("");
      for (const reading of [row, card]) {
        expect(reading).toContain(period);
        expect(reading).toContain(verdict);
      }
    },
  );
});

// The w5/1497 fiscal fixture on its QA ledger, whose entries end on
// 2026-08-29: mobile's Budget card and Home panel read it the same way, from
// the same cases (w23-routine/315).
describe("Budget's fiscal year still running (w23-routine/315)", () => {
  it.each([
    ["3600.00", "In progress", "17%"],
    // A cent over reads over: not "100%" beside Above target (w23-routine/372).
    ["21600.01", "Above target", "101%"],
  ])(
    "shows FY2027 rent with an actual of %s as %s, %s",
    async (actual, verdict, share) => {
      vi.setSystemTime(new Date(2026, 11, 9, 17, 30));
      fiscal.yearEnd = { month: 6, day: 30 };
      ledger = {
        dataThrough: "2026-08-29",
        budget: budgetEntry(
          "Expenses:Housing:Rent",
          "2026-01-01",
          "21600.00",
          "fiscal_year",
        ),
        bucketEnds: ["2026-06-30", "2026-12-09"],
        spent: { "2026-12-09": actual },
      };
      await mountPage();
      const { row, card } = await summaryAfterChoosing("This year");

      for (const reading of [row, card]) {
        expect(reading).toContain("FY2027");
        expect(reading).toContain("21,600.00 USD");
        expect(reading).toContain(verdict);
        expect(reading).toContain(share);
      }
    },
  );
});

// The w23-routine/370 fixture, as mobile's Budget card reads it: the share
// beside the bar is the nearest whole percent, but "100%" only on target and
// "0%" only when nothing was spent (w23-routine/372). The share follows the
// variance, so each case checks it right after the variance's unit.
describe("Budget's share of its target at the two ends (w23-routine/372)", () => {
  it.each([
    ["Expenses:Food:Coffee", "9.96", "10.00", "Above target", "101%"],
    ["Expenses:Food", "2500.00", "10.00", "In progress", "<1%"],
    ["Expenses:Food", "500.00", "497.60", "In progress", "99%"],
    ["Expenses:Food", "500.00", "502.00", "Above target", "101%"],
    ["Expenses:Food", "500.00", "500.00", "In progress", "100%"],
    ["Expenses:Food", "500.00", "0", "In progress", "0%"],
    ["Expenses:Food", "21600.00", "3600.00", "In progress", "17%"],
    // A target to earn takes the same rule.
    ["Income:Salary", "-9.96", "-10.00", "Above target", "101%"],
    ["Income:Salary", "-2500.00", "-10.00", "In progress", "<1%"],
  ])(
    "shows %s, %s against %s spent, as %s and %s",
    async (account, target, actual, verdict, share) => {
      vi.setSystemTime(new Date(2026, 11, 12, 12));
      ledger = {
        dataThrough: "2026-12-10",
        budget: budgetEntry(account, "2026-12-01", target),
        bucketEnds: ["2026-12-31"],
        spent: { "2026-12-31": actual },
      };
      await mountPage();
      const { row, card } = await summaryAfterChoosing("This year");

      for (const reading of [row, card]) {
        expect(reading).toContain("December 2026");
        expect(reading).toContain(verdict);
        expect(reading).toContain(`USD${share}`);
      }
    },
  );
});
