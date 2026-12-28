/**
 * The first period of a time span (w5/1251). The server starts a span's
 * series on its first day, so This year's first week from a Thursday and Last
 * 12 months' first month from the 27th hold only those days. Their target was
 * still the whole period's, and on a ledger that stopped in that period the
 * headline held a few days' spending to a whole year's target.
 *
 * And the first period of a budget (w5/1252): Add Budget dates a new budget
 * today, and its target counted only the days from today while the period's
 * actual held the whole period's spending.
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
import {
  addDays,
  addMonths,
  addWeeks,
  addYears,
  format,
  parseISO,
  startOfMonth,
  startOfWeek,
  startOfYear,
} from "date-fns";
import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GetLedgerAccountDirectivesDocument,
  GetLedgerIntervalTotalsDocument,
  GetLedgerJournalDocument,
} from "@/graphql/definitions";
import { en } from "@/i18n/locales";
import LedgerBudgetPage from "../index";
import type { BudgetEntry } from "../types";
import { periodRows, valueAfter } from "./budget-card-readouts";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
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

/** One budget's ledger: its first and last entries, the budget, its postings. */
type Ledger = {
  dataFrom: string;
  dataThrough: string;
  budget: BudgetEntry;
  /** USD posted to the budget's account, by date. */
  postings: Record<string, string>;
};

const budget = (
  account: string,
  interval: string,
  number: string,
  date = "2023-01-01",
): BudgetEntry => ({
  date,
  entry_hash: account,
  directive_type: "custom",
  type: "budget",
  values: [account, interval, { number, currency: "USD" }],
});

const nextPeriod: Record<string, (day: Date) => Date> = {
  weekly: (day) => addWeeks(startOfWeek(day, { weekStartsOn: 1 }), 1),
  monthly: (day) => addMonths(startOfMonth(day), 1),
  yearly: (day) => addYears(startOfYear(day), 1),
};

/**
 * The server's buckets: one per period from the span's first day, each
 * dated on its last day, the last one cut off at the span's end, and each
 * holding the postings in the days it covers.
 */
function intervalTotals(interval: string, start: string, end: string) {
  const buckets = [];
  for (let from = parseISO(start); from <= parseISO(end); ) {
    const periodEnd = addDays(nextPeriod[interval](from), -1);
    const to = periodEnd < parseISO(end) ? periodEnd : parseISO(end);
    const [first, last] = [from, to].map((day) => format(day, "yyyy-MM-dd"));
    const spent = Object.entries(ledger.postings)
      .filter(([date]) => date >= first && date <= last)
      .reduce((sum, [, amount]) => sum + Number(amount), 0);
    buckets.push({
      date: last,
      balance: spent ? { USD: spent.toFixed(2) } : {},
      accountBalances: {},
    });
    from = addDays(to, 1);
  }
  return buckets;
}

let ledger: Ledger;
let i18n = createInstance();

beforeEach(async () => {
  query.mockReset();
  query.mockImplementation((document: unknown, options: unknown) => {
    if ((options as { skip?: boolean })?.skip) return { loading: false };
    const { variables } = options as {
      variables: {
        query?: { directiveTypes: string[] };
        time?: string;
        interval?: string;
      };
    };
    if (document === GetLedgerJournalDocument) {
      const data = variables.query!.directiveTypes.includes("Custom")
        ? [ledger.budget]
        : [{ date: ledger.dataThrough }];
      return { data: { getLedgerJournal: { total: 1, data } }, loading: false };
    }
    if (document === GetLedgerIntervalTotalsDocument) {
      const [start, end] = variables.time?.split(" - ") ?? [
        ledger.dataFrom,
        ledger.dataThrough,
      ];
      return {
        data: {
          getLedgerIntervalTotals: intervalTotals(
            variables.interval!,
            start,
            end,
          ),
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
  vi.useFakeTimers({ toFake: ["Date"] });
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

/** The summary's one budget row and the budget's card, after choosing `span`. */
async function readingsAfterChoosing(span: string) {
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
  await screen.findByText("Period data");
  const text = (element: Element | null | undefined) =>
    element?.textContent?.replace(/\s+/g, " ").trim();
  return {
    row: text(within(table).getAllByRole("row")[1]),
    card: text(
      document.getElementById(
        `budget-${String(ledger.budget.values[0]).replace(/:/g, "-")}-USD`,
      ),
    ),
  };
}

describe("Budget's first period of a time span (w5/1251)", () => {
  it("budgets This year's first week for Thursday to Sunday", async () => {
    vi.setSystemTime(new Date(2026, 10, 27, 12));
    ledger = {
      dataFrom: "2025-01-01",
      dataThrough: "2026-11-20",
      budget: budget("Expenses:Coffee", "weekly", "70.00"),
      postings: { "2026-01-02": "10.00" },
    };
    await mountPage();
    await readingsAfterChoosing("This year");
    const rows = await periodRows();
    // 1 January 2026 is a Thursday: four days, like the year's last row.
    expect(rows[0]).toEqual(["2026-01-04", "40.00 USD", "10.00 USD"]);
    expect(rows[1]).toEqual(["2026-01-11", "70.00 USD", "0.00 USD"]);
    expect(rows.at(-1)).toEqual(["2026-12-31", "40.00 USD", "0.00 USD"]);
  });

  it("budgets Last 12 months' first month for 27–30 November", async () => {
    vi.setSystemTime(new Date(2026, 10, 27, 12));
    ledger = {
      dataFrom: "2025-01-01",
      dataThrough: "2026-11-20",
      budget: budget("Expenses:Food", "monthly", "300.00"),
      postings: {
        "2025-11-10": "200.00",
        "2025-11-28": "20.00",
        "2026-11-02": "50.00",
      },
    };
    await mountPage();
    await readingsAfterChoosing("Last 12 months");
    const rows = await periodRows();
    expect(rows[0]).toEqual(["2025-11-30", "40.00 USD", "20.00 USD"]);
    expect(rows[1]).toEqual(["2025-12-31", "300.00 USD", "0.00 USD"]);
    expect(rows.at(-1)).toEqual(["2026-11-27", "270.00 USD", "50.00 USD"]);
  });

  it("reads a ledger that stopped in the cut-off year for its days on both sides", async () => {
    vi.setSystemTime(new Date(2026, 11, 7, 12));
    ledger = {
      dataFrom: "2023-01-01",
      dataThrough: "2025-12-31",
      budget: budget("Expenses:Financial:Fees", "yearly", "60.00"),
      postings: { "2025-03-10": "40.00" },
    };
    await mountPage();

    // Last 12 months begins on 7 December 2025: of 2025 it holds 25 days,
    // none with fees, so the target is 25/365 of 60, not the whole year's.
    const rolling = await readingsAfterChoosing("Last 12 months");
    expect(rolling.row).toContain("Yearly · 2025-12-07 – 2025-12-31");
    expect(rolling.row).toContain("4.11 USD");
    expect(rolling.row).not.toContain("60.00 USD");
    expect(rolling.card).toContain("2025-12-07 – 2025-12-31");
    expect(valueAfter("Budget")).toBe("4.11 USD");
    expect(valueAfter("Latest actual")).toBe("0.00 USD");
    const rows = await periodRows();
    expect(rows[0]).toEqual(["2025-12-31", "4.11 USD", "0.00 USD"]);

    // Last year holds the whole of 2025, as before.
    const lastYear = await readingsAfterChoosing("Last year");
    expect(lastYear.row).toContain("Yearly · 2025");
    expect(lastYear.row).toContain("60.00 USD");
    expect(lastYear.row).toContain("40.00 USD");
    expect(lastYear.card).not.toContain("2025-12-07");
    expect(valueAfter("Budget")).toBe("60.00 USD");
    expect(valueAfter("Latest actual")).toBe("40.00 USD");
  });
});

describe("Budget's first period of a budget added mid-month (w5/1252)", () => {
  it("budgets the whole month for a budget added on the 27th", async () => {
    vi.setSystemTime(new Date(2026, 10, 27, 12));
    ledger = {
      dataFrom: "2025-01-01",
      dataThrough: "2026-11-27",
      budget: budget("Expenses:Food", "monthly", "300.00", "2026-11-27"),
      postings: { "2026-11-05": "250.00" },
    };
    await mountPage();

    for (const span of ["All time", "Last 12 months", "This year"]) {
      const { row, card } = await readingsAfterChoosing(span);
      // Not "40.00 USD … Above target +210.00 USD 625%".
      expect(row).toContain("Monthly · November 2026");
      expect(row).toContain("300.00 USD250.00 USDIn progress-50.00 USD83%");
      expect(row).not.toContain("Above target");
      expect(card).toContain("November 2026");
      expect(valueAfter("Current budget")).toBe("300.00 USD");
      expect(valueAfter("Latest actual")).toBe("250.00 USD");
    }

    // October, before the budget, has no target; November has all of it.
    const rows = await periodRows();
    expect(rows.slice(-3)).toEqual([
      ["2026-10-31", "—", "0.00 USD"],
      ["2026-11-30", "300.00 USD", "250.00 USD"],
      ["2026-12-31", "300.00 USD", "0.00 USD"],
    ]);
  });
});
