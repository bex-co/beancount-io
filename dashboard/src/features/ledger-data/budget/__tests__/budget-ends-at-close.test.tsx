/**
 * A budget ends at its account's `close` (w1/470, the dashboard side of
 * w1/469). The Budget page read no close at all, so a ledger whose budgeted
 * account closed in March still showed the full monthly target, missed against
 * 0 spending, for every month after it, while `bea report budget` on the same
 * ledger counts the budget through the close day and has no row for it after.
 * Once it has ended the card offers no Update either (w1/471): the budget it
 * writes is dated on or after the close, which the ledger refuses (w1/468).
 */
import type { ReactNode } from "react";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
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
import LedgerBudgetPage from "../index";
import { BudgetChartCard } from "../budget-chart-card";
import { BudgetSummary } from "../budget-summary";
import {
  type BudgetAccountSpan,
  budgetEnd,
  calculateBudgetForInterval,
  groupBudgetEntries,
} from "../budget-utils";
import type { BudgetEntry } from "../types";
import { periodRows, valueAfter, variance } from "./budget-card-readouts";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");

const { query, permission } = vi.hoisted(() => ({
  query: vi.fn(),
  permission: { canWrite: false },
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
  useLedgerPermission: () => permission,
}));
vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: () => null,
}));
// The card's Update trigger stays, so whether the card offers it is visible.
vi.mock("../add-budget-dialog", () => ({
  AddBudgetDialog: ({ trigger }: { trigger?: ReactNode }) => trigger ?? null,
}));
vi.mock("../delete-budget-dialog", () => ({ DeleteBudgetDialog: () => null }));

/** w1/469's repro: Dining budgeted 300.00 USD a month, closed on March 15. */
const DINING: BudgetEntry = {
  date: "2026-01-01",
  entry_hash: "dining",
  directive_type: "custom",
  type: "budget",
  values: ["Expenses:Dining", "monthly", { number: "300.00", currency: "USD" }],
};
const STREAMING: BudgetEntry = {
  ...DINING,
  entry_hash: "streaming",
  values: [
    "Expenses:Entertainment:Streaming",
    "yearly",
    { number: "180.00", currency: "USD" },
  ],
};
const history = [
  {
    date: "2026-01-01",
    interval: "monthly",
    amount: "300.00 USD",
    entry_hash: "dining",
  },
];
const opened = (account: string, closedAt: string | null = null) => ({
  account,
  openedAt: "2026-01-01",
  closedAt,
});
const CLOSED: BudgetAccountSpan[] = [
  opened("Assets:Cash"),
  opened("Income:Salary"),
  opened("Expenses:Dining", "2026-03-15"),
  opened("Expenses:Groceries"),
];
const OPEN: BudgetAccountSpan[] = CLOSED.map((span) =>
  span.account === "Expenses:Dining" ? opened(span.account) : span,
);
const MONTH_ENDS = [
  "2026-01-31",
  "2026-02-28",
  "2026-03-31",
  "2026-04-30",
  "2026-05-31",
];
// Dining's interval totals: 40 USD in January, nothing after.
const intervalTotals = MONTH_ENDS.map((date) => ({
  date,
  balance: date === "2026-01-31" ? { USD: "40.00" } : {},
  accountBalances: {},
}));

let i18n = createInstance();
let accountDirectives: unknown[] = [];
let budgetEntry: BudgetEntry;
let lastEntryDate: string;
let totals: typeof intervalTotals;

beforeEach(async () => {
  permission.canWrite = false;
  accountDirectives = [];
  budgetEntry = DINING;
  lastEntryDate = "2026-05-15";
  totals = intervalTotals;
  query.mockReset();
  query.mockImplementation((document: unknown, options: unknown) => {
    if ((options as { skip?: boolean })?.skip) return { loading: false };
    if (document === GetLedgerJournalDocument) {
      const { directiveTypes } = (
        options as { variables: { query: { directiveTypes: string[] } } }
      ).variables.query;
      // The budgets, or the ledger's last transaction, which keeps the
      // summary on today (2026-05-20).
      const data = directiveTypes.includes("Custom")
        ? [budgetEntry]
        : [{ date: lastEntryDate }];
      return { data: { getLedgerJournal: { total: 1, data } }, loading: false };
    }
    if (document === GetLedgerIntervalTotalsDocument) {
      return {
        data: { getLedgerIntervalTotals: totals },
        loading: false,
      };
    }
    if (document === GetLedgerAccountDirectivesDocument) {
      return {
        data: { getLedgerAccountDirectives: accountDirectives },
        loading: false,
      };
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
  vi.setSystemTime(new Date(2026, 4, 20, 12));
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

const withI18n = (children: ReactNode) => (
  <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
);

describe("budgetEnd", () => {
  it("is a closed account's close, and null while it is open", () => {
    expect(budgetEnd("Expenses:Dining", CLOSED)).toBe("2026-03-15");
    expect(budgetEnd("Expenses:Groceries", CLOSED)).toBeNull();
  });

  it("ends a parent the ledger never opens with the last of its children", () => {
    const rent = opened("Expenses:Home:Rent", "2026-02-10");
    expect(
      budgetEnd("Expenses:Home", [rent, opened("Expenses:Home:Power")]),
    ).toBeNull();
    expect(
      budgetEnd("Expenses:Home", [
        rent,
        opened("Expenses:Home:Power", "2026-03-15"),
      ]),
    ).toBe("2026-03-15");
  });

  it("keeps a closed parent running while a child it was split into is open", () => {
    expect(
      budgetEnd("Expenses:Food", [
        opened("Expenses:Food", "2026-01-31"),
        opened("Expenses:Food:Groceries"),
      ]),
    ).toBeNull();
  });

  it("reads neither a sibling with a longer name nor an account never opened", () => {
    expect(
      budgetEnd("Expenses:Dining", [...CLOSED, opened("Expenses:DiningOut")]),
    ).toBe("2026-03-15");
    expect(budgetEnd("Expenses:Travel", CLOSED)).toBeNull();
  });
});

describe("a budget's target through its close", () => {
  const target = (end: string, through: string | null, interval = "monthly") =>
    calculateBudgetForInterval(end, interval, history, 2, through);

  it("counts the close's month through the close day and nothing after", () => {
    expect(target("2026-02-28", "2026-03-15")).toBe("300.00");
    // March counts 15 of its 31 days: 300 x 15/31, as `bea report budget`.
    expect(target("2026-03-31", "2026-03-15")).toBe("145.16");
    expect(target("2026-04-30", "2026-03-15")).toBe("0.00");
    expect(target("2026-04-30", null)).toBe("300.00");
  });

  it("keeps the whole month, and quarter, for a close on its last day", () => {
    expect(target("2026-03-31", "2026-03-31")).toBe("300.00");
    expect(target("2026-03-31", "2026-03-31", "quarterly")).toBe("900.00");
  });
});

function renderCard(accounts: BudgetAccountSpan[] | undefined) {
  const [group] = groupBudgetEntries([DINING], "2026-05-20");
  return render(
    withI18n(
      <BudgetChartCard
        group={group}
        ledgerId="alice/books"
        conversion="units"
        primaryCurrency="USD"
        incomeRoot="Income"
        accounts={accounts}
        onDelete={vi.fn()}
      />,
    ),
  );
}

describe("the Budget card of an account closed on March 15", () => {
  it("has no target for May, says why, and plots none after March", async () => {
    renderCard(CLOSED);
    expect(valueAfter("Current budget")).toBe("—");
    expect(
      screen.getByText("No target · Account closed Mar 15, 2026"),
    ).toBeVisible();
    expect(screen.queryByText(/Above target|Below target/)).toBeNull();
    expect(await periodRows()).toEqual([
      ["2026-01-31", "300.00 USD", "40.00 USD"],
      ["2026-02-28", "300.00 USD", "0.00 USD"],
      ["2026-03-31", "145.16 USD", "0.00 USD"],
      ["2026-04-30", "—", "0.00 USD"],
      ["2026-05-31", "—", "0.00 USD"],
    ]);
  });

  it.each([
    [10, "In progress"],
    [15, "Below target"],
    [20, "Below target"],
  ])(
    "headlines the prorated March target with the verdict on the %i",
    (day, verdict) => {
      vi.setSystemTime(new Date(2026, 2, day, 12));
      renderCard(CLOSED);
      expect(valueAfter("Current budget")).toBe("145.16 USD");
      expect(screen.getByText(verdict)).toBeVisible();
    },
  );

  it("runs on while the account is open, or its closes are unknown", async () => {
    renderCard(OPEN);
    expect(valueAfter("Current budget")).toBe("300.00 USD");
    expect((await periodRows())[3]).toEqual([
      "2026-04-30",
      "300.00 USD",
      "0.00 USD",
    ]);
    cleanup();
    renderCard(undefined);
    expect(valueAfter("Current budget")).toBe("300.00 USD");
  });
});

describe("Update on the Budget card of an account closed on March 15", () => {
  const update = () =>
    screen.queryByRole("button", {
      name: "Update budget for Expenses:Dining (USD)",
    });

  beforeEach(() => {
    permission.canWrite = true;
  });

  it("is not offered after the close", () => {
    renderCard(CLOSED);
    expect(
      screen.getByText("No target · Account closed Mar 15, 2026"),
    ).toBeVisible();
    expect(update()).toBeNull();
  });

  it("is not offered on the close day, which the ledger refuses too", () => {
    vi.setSystemTime(new Date(2026, 2, 15, 12));
    renderCard(CLOSED);
    expect(update()).toBeNull();
  });

  it("is offered while the close is ahead, the account open or its closes unknown", () => {
    vi.setSystemTime(new Date(2026, 2, 14, 12));
    renderCard(CLOSED);
    expect(update()).toBeVisible();
    cleanup();
    vi.setSystemTime(new Date(2026, 4, 20, 12));
    renderCard(OPEN);
    expect(update()).toBeVisible();
    cleanup();
    renderCard(undefined);
    expect(update()).toBeVisible();
  });

  it("is offered while an account under a closed parent stays open", () => {
    const [group] = groupBudgetEntries(
      [{ ...DINING, values: ["Expenses:Food", ...DINING.values.slice(1)] }],
      "2026-05-20",
    );
    render(
      withI18n(
        <BudgetChartCard
          group={group}
          ledgerId="alice/books"
          conversion="units"
          primaryCurrency="USD"
          incomeRoot="Income"
          accounts={[
            opened("Expenses:Food", "2026-01-31"),
            opened("Expenses:Food:Groceries"),
          ]}
          onDelete={vi.fn()}
        />,
      ),
    );
    expect(
      screen.getByRole("button", {
        name: "Update budget for Expenses:Food (USD)",
      }),
    ).toBeVisible();
  });
});

describe("the Budget summary of an account closed on March 15", () => {
  it("gives May no target and no verdict", async () => {
    const groups = groupBudgetEntries([DINING], "2026-05-20");
    render(
      withI18n(
        <BudgetSummary
          ready
          groups={groups}
          anchorOf={(group) => group.account}
          ledgerId="alice/books"
          conversion="units"
          primaryCurrency="USD"
          incomeRoot="Income"
          asOf="2026-05-20"
          accounts={CLOSED}
        />,
      ),
    );
    const row = await screen.findByRole("row", { name: /Expenses:Dining/ });
    expect(row).toHaveTextContent("No target · Account closed Mar 15, 2026");
    expect(row).not.toHaveTextContent(/Above target|Below target|In progress/);
    expect(within(row).getAllByRole("cell")[1]).toHaveTextContent(/^—$/);
  });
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
  render(withI18n(<RouterProvider router={router} />));
}

describe("the Budget page", () => {
  it.each([
    ["2026-06-30", "89.26 USD", "Below target"],
    ["2026-09-30", "134.63 USD", "In progress"],
  ])(
    "uses the yearly account close on %s in the summary and card",
    async (close, target, verdict) => {
      vi.setSystemTime(new Date(2026, 11, 3, 12));
      budgetEntry = STREAMING;
      accountDirectives = [opened("Expenses:Entertainment:Streaming", close)];
      lastEntryDate = "2026-08-28";
      totals = [
        { date: "2026-12-31", balance: { USD: "15.49" }, accountBalances: {} },
      ];
      await mountPage();

      const row = await screen.findByRole("row", {
        name: /Expenses:Entertainment:Streaming/,
      });
      expect(row).toHaveTextContent(target);
      expect(row).toHaveTextContent("15.49 USD");
      expect(row).toHaveTextContent(verdict);
      expect(valueAfter("Budget")).toBe(target);
      const cardVariance = screen.getByText("Variance", {
        selector: "p",
      }).parentElement!;
      expect(within(cardVariance).getByText(verdict)).toBeVisible();
      if (close === "2026-06-30") {
        expect(row).toHaveTextContent("-73.77 USD");
        expect(variance()).toContain("-73.77 USD");
      }
    },
  );

  it("ends a budget at the close the ledger's accounts read reports", async () => {
    accountDirectives = CLOSED;
    await mountPage();
    const summary = await screen.findByRole("table", {
      name: /Missed targets first/,
    });
    await waitFor(() =>
      expect(summary).toHaveTextContent(
        "No target · Account closed Mar 15, 2026",
      ),
    );
    const read = query.mock.calls.find(
      ([document]) => document === GetLedgerAccountDirectivesDocument,
    );
    expect(read?.[1]).toMatchObject({ variables: { ledgerId: "alice/books" } });
  });

  it("offers no Update on the card of a budget that ended at that close", async () => {
    permission.canWrite = true;
    accountDirectives = CLOSED;
    await mountPage();
    await screen.findByRole("heading", { name: "Expenses:Dining" });
    expect(
      screen.queryByRole("button", {
        name: "Update budget for Expenses:Dining (USD)",
      }),
    ).toBeNull();
    cleanup();
    accountDirectives = OPEN;
    await mountPage();
    expect(
      await screen.findByRole("button", {
        name: "Update budget for Expenses:Dining (USD)",
      }),
    ).toBeVisible();
  });

  it("keeps a budget on an open account running", async () => {
    accountDirectives = OPEN;
    await mountPage();
    const summary = await screen.findByRole("table", {
      name: /Missed targets first/,
    });
    await waitFor(() => expect(summary).toHaveTextContent("300.00 USD"));
    expect(summary).not.toHaveTextContent("Account closed");
  });
});
