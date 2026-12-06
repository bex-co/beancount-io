import { cleanup, render, screen, within } from "@testing-library/react";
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
import { en } from "@/i18n/locales";
import { ledgerFilterSearchSchema } from "@/common/lib/ledger-search-params";
import { downloadCSV } from "@/common/lib/utils/csv-export";
import LedgerHoldingsPage from "../index";
import { holdingsSearchSchema } from "../search";
import {
  holdingsPricesStatement,
  holdingsStatement,
  holdingsStatementByAccount,
  holdingsStatementByCostCurrency,
  holdingsStatementByCurrency,
} from "../holdings-statement";
import {
  BY_ACCOUNT,
  BY_COST_CURRENCY,
  BY_CURRENCY,
  LOTS,
  PRICES,
} from "./fixtures/w5-1231";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");

const { mockQuery } = vi.hoisted(() => ({ mockQuery: vi.fn() }));
vi.mock("@apollo/client/react", () => ({ useQuery: mockQuery }));
vi.mock("@/common/lib/utils/csv-export", () => ({ downloadCSV: vi.fn() }));
vi.mock("@/common/hooks/use-ledger", () => ({
  useLedger: () => ({ ledgerName: "My books" }),
}));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));

/** What the ledger answers each statement with, for the w5/1231 ledger. */
const ANSWERS = new Map([
  [holdingsPricesStatement, PRICES],
  [holdingsStatement, LOTS],
  [holdingsStatementByAccount, BY_ACCOUNT],
  [holdingsStatementByCurrency, BY_CURRENCY],
  [holdingsStatementByCostCurrency, BY_COST_CURRENCY],
]);

const NOTICE =
  "No price for QAMIRROR→EUR, VEUR→EUR, VTI→EUR, so those holdings are valued at cost.";

let i18n = createInstance();

beforeEach(async () => {
  mockQuery.mockImplementation(
    (_document, options: { variables: { query: string }; skip?: boolean }) => {
      const answer = ANSWERS.get(options.variables.query);
      if (options.skip || !answer) {
        return { loading: false, error: undefined, data: undefined };
      }
      return {
        loading: false,
        error: undefined,
        refetch: vi.fn(),
        data: {
          queryShell: {
            resultType: "table",
            text: null,
            table: {
              types: answer.headers.map((name) => ({ name })),
              rows: answer.rows,
            },
          },
        },
      };
    },
  );
  i18n = createInstance();
  await i18n.init({
    lng: "en",
    fallbackLng: "en",
    resources: { en: { translation: en } },
    interpolation: { escapeValue: false, prefix: "{", suffix: "}" },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function mountView(view: string) {
  const rootRoute = createRootRoute({ component: () => <Outlet /> });
  const ledgerRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/ledger/$ledgerOwner/$ledgerName",
    validateSearch: (search) => ledgerFilterSearchSchema.parse(search),
    component: () => <Outlet />,
  });
  const holdingsRoute = createRoute({
    getParentRoute: () => ledgerRoute,
    path: "/holdings",
    validateSearch: (search) => holdingsSearchSchema.parse(search),
    component: LedgerHoldingsPage,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      ledgerRoute.addChildren([holdingsRoute]),
    ]),
    history: createMemoryHistory({
      initialEntries: [`/ledger/alice/books/holdings?view=${view}`],
    }),
  });
  await router.load();
  render(
    <I18nextProvider i18n={i18n}>
      <RouterProvider router={router} />
    </I18nextProvider>,
  );
}

/** Each body row's cells' text; an amount's currency is its own span. */
function rowsOf(table: HTMLElement): string[][] {
  return within(table)
    .getAllByRole("row")
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole("cell")
        .map((cell) => cell.textContent ?? ""),
    );
}

/**
 * Holdings prices a lot from the ledger's `price` directives only, as the
 * hosted holdings read and the Balance Sheet At Market Value do (w5/1231).
 * The engine's BQL `getprice` read the later 190 EUR purchase as VTI's EUR
 * price, and the lots with no EUR quote at their own cost.
 */
describe("Holdings values each view from price directives (w5/1231)", () => {
  it("shows a lot priced only by a later purchase at cost, and names the unpriced pairs", async () => {
    await mountView("holdings");
    const table = await screen.findByRole("table", { name: "Holdings" });
    const rows = rowsOf(table);
    // account, units, cost, price, book value, market value, gain, acquired
    expect(rows).toContainEqual([
      "Assets:BrokerEur",
      "10VTI",
      "180.00",
      "",
      "1800.00EUR",
      "1800.00EUR",
      "0",
      "2026-07-01",
    ]);
    expect(rows).toContainEqual([
      "Assets:QaMargin",
      "10VEUR",
      "50.00",
      "",
      "500.00EUR",
      "500.00EUR",
      "0",
      "2026-07-01",
    ]);
    // An explicit quote still values its lot.
    expect(rows).toContainEqual([
      "Assets:Mixed",
      "4VTI",
      "200.00",
      "210.00",
      "800.00USD",
      "840.00USD",
      "5.00",
      "2026-07-03",
    ]);
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    // One price read, beside the grouping's own.
    expect(
      mockQuery.mock.calls.map(([, options]) => options.variables.query),
    ).toEqual(
      expect.arrayContaining([holdingsStatement, holdingsPricesStatement]),
    );
  });

  it("exports the figures the table shows", async () => {
    const user = userEvent.setup();
    await mountView("holdings");
    await screen.findByRole("table", { name: "Holdings" });
    await user.click(screen.getByRole("button", { name: "Export CSV" }));
    const csv = vi.mocked(downloadCSV).mock.calls[0]![0];
    expect(csv.split(/\r?\n/)[0]).toBe(
      '"account","units","cost","price","book_value","market_value","unrealized_profit_pct","acquisition_date"',
    );
    expect(csv).toContain(
      '"Assets:BrokerEur","10 VTI","180.00","","1800.00 EUR","1800.00 EUR","0","2026-07-01"',
    );
  });

  it.each([
    [
      "by-account",
      "Holdings by Account",
      ["Assets:BrokerEur", "10VTI", "1800.00EUR", "1800.00EUR", "0"],
    ],
    [
      "by-currency",
      "Holdings by Currency",
      ["27VTI", "181.48148148", "", "4900.00EUR", "4900.00EUR", "0"],
    ],
    [
      "by-cost-currency",
      "Holdings by Cost Currency",
      ["5QACUTOFF1QAMIRROR10VEUR27VTI", "5860.00EUR", "5905.00EUR", "0.77"],
    ],
  ])("values %s the same way", async (view, name, row) => {
    await mountView(view);
    const table = await screen.findByRole("table", { name });
    expect(rowsOf(table)).toContainEqual(row);
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
  });
});
