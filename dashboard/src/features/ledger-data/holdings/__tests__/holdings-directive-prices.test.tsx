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
import { LOTS_1580, PRICES_1580 } from "./fixtures/w5-1580";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");

const { mockQuery } = vi.hoisted(() => ({ mockQuery: vi.fn() }));
vi.mock("@apollo/client/react", () => ({ useQuery: mockQuery }));
vi.mock("@/common/lib/utils/csv-export", () => ({ downloadCSV: vi.fn() }));
vi.mock("@/common/providers/ledger-provider", () => ({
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

function serveHoldings(answers = ANSWERS) {
  mockQuery.mockImplementation(
    (_document, options: { variables: { query: string }; skip?: boolean }) => {
      const answer = answers.get(options.variables.query);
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
}

beforeEach(async () => {
  serveHoldings();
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
      "10 VTI",
      "180.00",
      "",
      "1800.00 EUR",
      "1800.00 EUR",
      "0",
      "2026-07-01",
    ]);
    expect(rows).toContainEqual([
      "Assets:QaMargin",
      "10 VEUR",
      "50.00",
      "",
      "500.00 EUR",
      "500.00 EUR",
      "0",
      "2026-07-01",
    ]);
    // An explicit quote still values its lot.
    expect(rows).toContainEqual([
      "Assets:Mixed",
      "4 VTI",
      "200.00",
      "210.00",
      "800.00 USD",
      "840.00 USD",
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
      '"account","units","cost","price","book_value","market_value","unrealized_profit_pct","acquisition_date","out_of_date_notice"',
    );
    expect(csv).toContain(
      '"Assets:BrokerEur","10 VTI","180.00","","1800.00 EUR","1800.00 EUR","0","2026-07-01"',
    );
  });

  it.each([
    [
      "by-account",
      "Holdings by Account",
      ["Assets:BrokerEur", "10 VTI", "1800.00 EUR", "1800.00 EUR", "0"],
    ],
    [
      "by-currency",
      "Holdings by Currency",
      ["27 VTI", "181.48148148", "", "4900.00 EUR", "4900.00 EUR", "0"],
    ],
    [
      "by-cost-currency",
      "Holdings by Cost Currency",
      [
        "5 QACUTOFF1 QAMIRROR10 VEUR27 VTI",
        "5860.00 EUR",
        "5905.00 EUR",
        "0.77",
      ],
    ],
  ])("values %s the same way", async (view, name, row) => {
    await mountView(view);
    const table = await screen.findByRole("table", { name });
    expect(rowsOf(table)).toContainEqual(row);
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
  });
});

describe("Holdings displays a known zero basis (w5/1432)", () => {
  const common = ["currency", "cost_currency"];
  const zeroLots = new Map([
    [
      holdingsPricesStatement,
      {
        headers: ["date", "currency", "rate", "quote"],
        rows: [["2026-11-01", "QAAD", "2.00", "USD"]],
      },
    ],
    [
      holdingsStatement,
      {
        headers: [
          "account",
          "units",
          "cost",
          "book_value",
          "acquisition_date",
          ...common,
        ],
        rows: [
          [
            "Assets:Qa:Wallet",
            { QAAD: "100" },
            "0",
            {},
            "2026-09-03",
            "QAAD",
            "USD",
          ],
          [
            "Assets:Qa:Unpriced",
            { QAFREE: "5" },
            "0",
            {},
            "2026-09-04",
            "QAFREE",
            "USD",
          ],
          [
            "Assets:Qa:Cash",
            { USD: "120.00" },
            null,
            { USD: "120.00" },
            null,
            "USD",
            null,
          ],
          [
            "Assets:Qa:Paid",
            { QAAD: "10" },
            "1",
            { USD: "10" },
            "2026-09-03",
            "QAAD",
            "USD",
          ],
        ],
      },
    ],
    [
      holdingsStatementByAccount,
      {
        headers: ["account", "units", "book_value", ...common],
        rows: [["Assets:Qa:Wallet", { QAAD: "100" }, {}, "QAAD", "USD"]],
      },
    ],
    [
      holdingsStatementByCurrency,
      {
        headers: ["units", "average_cost", "book_value", ...common],
        rows: [[{ QAAD: "100" }, "0", {}, "QAAD", "USD"]],
      },
    ],
    [
      holdingsStatementByCostCurrency,
      {
        headers: ["units", "book_value", ...common],
        rows: [[{ QAAD: "100" }, {}, "QAAD", "USD"]],
      },
    ],
  ]);

  it.each([
    ["holdings", "Holdings"],
    ["by-account", "Holdings by Account"],
    ["by-currency", "Holdings by Currency"],
    ["by-cost-currency", "Holdings by Cost Currency"],
  ])("shows the basis and exports an empty gain in %s", async (view, name) => {
    serveHoldings(zeroLots);
    const user = userEvent.setup();
    await mountView(view);
    const table = await screen.findByRole("table", { name });
    const heading = within(table).getAllByRole("columnheader");
    const bookAt = heading.findIndex(
      (cell) => cell.textContent === "Book Value",
    );
    const marketAt = heading.findIndex(
      (cell) => cell.textContent === "Market Value",
    );
    const grantRow = within(table).getByRole("row", { name: /100 QAAD/ });
    const cells = within(grantRow).getAllByRole("cell");
    expect(cells[bookAt]).toHaveTextContent("0 USD");
    expect(cells[marketAt]).toHaveTextContent("200.00 USD");
    expect(
      within(grantRow).getByRole("cell", { name: "Not applicable" }),
    ).toHaveTextContent("—");
    expect(
      within(table).queryByRole("columnheader", { name: /cost currency/i }),
    ).toBeNull();

    await user.click(screen.getByRole("button", { name: "Export CSV" }));
    const csv = vi.mocked(downloadCSV).mock.calls[0]![0];
    expect(csv).toContain('"0 USD","200.00 USD",""');
    expect(csv.split(/\r?\n/)[0]).not.toContain("cost_currency");
  });

  it("keeps the gain for cash, a paid lot, and an unpriced grant", async () => {
    serveHoldings(zeroLots);
    await mountView("holdings");
    const table = await screen.findByRole("table", { name: "Holdings" });
    expect(rowsOf(table)).toEqual(
      expect.arrayContaining([
        [
          "Assets:Qa:Unpriced",
          "5 QAFREE",
          "0",
          "",
          "0 USD",
          "",
          "0",
          "2026-09-04",
        ],
        [
          "Assets:Qa:Cash",
          "120.00 USD",
          "",
          "",
          "120.00 USD",
          "120.00 USD",
          "0",
          "",
        ],
        [
          "Assets:Qa:Paid",
          "10 QAAD",
          "1",
          "2.00",
          "10.00 USD",
          "20.00 USD",
          "100.00",
          "2026-09-03",
        ],
      ]),
    );
  });
});

/**
 * A value column is shown at the places its amounts are recorded with, never
 * a price's rate: one `price JPY 0.0066667 USD` read every USD value at seven
 * decimals, and a no-cost 18-decimal holding's values were cut to eight
 * places beside its Units (w5/1580).
 */
describe("Holdings value columns take their places from amounts (w5/1580)", () => {
  it("shows USD values at two places, the rate's own digits, and a token's recorded digits", async () => {
    serveHoldings(
      new Map([
        [holdingsPricesStatement, PRICES_1580],
        [holdingsStatement, LOTS_1580],
      ]),
    );
    await mountView("holdings");
    const rows = rowsOf(await screen.findByRole("table", { name: "Holdings" }));
    // account, units, cost, price, book value, market value, gain, acquired
    expect(rows).toContainEqual([
      "Assets:Shares",
      "10.5000 QASHR",
      "20.0000",
      "24.1234",
      "210.00 USD",
      "253.30 USD",
      "20.62",
      "2026-10-01",
    ]);
    const token = rows.find(([account]) => account === "Assets:Eth")!;
    expect(token.slice(0, 2)).toEqual([
      "Assets:Eth",
      "1.234567890123456788 QAETHX",
    ]);
    expect(token[4]).toBe("1.234567890123456788 QAETHX");
    expect(token[5]).toBe("1.234567890123456788 QAETHX");
  });
});
