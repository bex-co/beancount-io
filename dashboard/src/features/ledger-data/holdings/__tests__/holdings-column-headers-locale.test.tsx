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
import * as locales from "@/i18n/locales";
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
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerName: "My books" }),
}));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));

const ANSWERS = new Map([
  [holdingsPricesStatement, PRICES],
  [holdingsStatement, LOTS],
  [holdingsStatementByAccount, BY_ACCOUNT],
  [holdingsStatementByCurrency, BY_CURRENCY],
  [holdingsStatementByCostCurrency, BY_COST_CURRENCY],
]);

beforeEach(() => {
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
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

async function mountView(language: keyof typeof locales, view: string) {
  const i18n = createInstance();
  await i18n.init({
    lng: language,
    fallbackLng: "en",
    resources: {
      en: { translation: locales.en },
      [language]: { translation: locales[language] },
    },
    interpolation: { escapeValue: false, prefix: "{", suffix: "}" },
  });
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
  return within(await screen.findByRole("table"));
}

/**
 * The headers are the statements' column aliases, once shown in English in
 * every language and named in lower case ("book value") under the CSS
 * `capitalize` (w5/1229). Each is now a catalog message.
 */
describe("Holdings column headers are translated (w5/1229)", () => {
  it.each([
    [
      "de",
      "holdings",
      [
        "Konto",
        "Einheiten",
        "Einstandspreis",
        "Preis",
        "Buchwert",
        "Marktwert",
        "Unrealisierter Gewinn (%)",
        "Anschaffungsdatum",
      ],
    ],
    [
      "de",
      "by-account",
      [
        "Konto",
        "Einheiten",
        "Buchwert",
        "Marktwert",
        "Unrealisierter Gewinn (%)",
      ],
    ],
    [
      "de",
      "by-currency",
      [
        "Einheiten",
        "Durchschnittlicher Einstandspreis",
        "Preis",
        "Buchwert",
        "Marktwert",
        "Unrealisierter Gewinn (%)",
      ],
    ],
    [
      "de",
      "by-cost-currency",
      ["Einheiten", "Buchwert", "Marktwert", "Unrealisierter Gewinn (%)"],
    ],
    [
      "ja",
      "holdings",
      [
        "アカウント",
        "数量",
        "取得単価",
        "価格",
        "簿価",
        "時価",
        "含み損益 (%)",
        "取得日",
      ],
    ],
    [
      "fa",
      "by-currency",
      [
        "واحدها",
        "میانگین بهای تمام‌شده",
        "قیمت",
        "ارزش دفتری",
        "ارزش بازار",
        "سود تحقق‌نیافته (٪)",
      ],
    ],
    [
      "ru",
      "holdings",
      [
        "Счёт",
        "Единицы",
        "Себестоимость",
        "Цена",
        "Балансовая стоимость",
        "Рыночная стоимость",
        "Нереализованная прибыль (%)",
        "Дата приобретения",
      ],
    ],
    [
      "en",
      "holdings",
      [
        "Account",
        "Units",
        "Cost",
        "Price",
        "Book Value",
        "Market Value",
        "Unrealized Profit (%)",
        "Acquisition Date",
      ],
    ],
    [
      "en",
      "by-currency",
      [
        "Units",
        "Average Cost",
        "Price",
        "Book Value",
        "Market Value",
        "Unrealized Profit (%)",
      ],
    ],
  ] as const)("%s %s", async (language, view, labels) => {
    const table = await mountView(language, view);
    expect(
      table.getAllByRole("columnheader").map((header) => header.textContent),
    ).toEqual(labels);
    // Named as shown: no lower-case alias left for CSS to capitalize.
    for (const label of labels) {
      expect(table.getByRole("columnheader", { name: label })).not.toHaveClass(
        "capitalize",
      );
    }
  });

  it("keeps the export's header row as the aliases in German", async () => {
    const user = userEvent.setup();
    await mountView("de", "holdings");
    await user.click(screen.getByRole("button", { name: "CSV exportieren" }));
    const csv = vi.mocked(downloadCSV).mock.calls[0]![0];
    expect(csv.split(/\r?\n/)[0]).toBe(
      '"account","units","cost","price","book_value","market_value","unrealized_profit_pct","acquisition_date","out_of_date_notice"',
    );
  });
});
