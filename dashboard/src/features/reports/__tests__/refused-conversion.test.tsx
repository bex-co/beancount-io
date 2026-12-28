import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
  type Operation,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { FieldNode, OperationDefinitionNode } from "graphql";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en";
import AccountPage from "@/features/reports/account";
import BalanceSheetPage from "@/features/reports/balance-sheet";
import CashFlowPage from "@/features/reports/cash-flow";
import IncomeStatementPage from "@/features/reports/income-statement";
import TrialBalancePage from "@/features/reports/trial-balance";
import { reportConversionCookieKey } from "@/features/reports/lib/report-conversion";

/**
 * w3-routine/688. The dashboard offers every currency a ledger's
 * `conversion-currencies` lists, and the choice is saved for a year for every
 * report page. A ledger service that refuses one of them (an older build, or a
 * currency it does not know) answers BAD_USER_INPUT, and the error view had no
 * conversion selector: every report page stayed broken until the reader
 * cleared the cookie. The error view now names the cause, offers no Try Again
 * that would be refused again, and keeps the selector, so At Cost is one pick
 * away.
 */

const { cookies } = vi.hoisted(() => ({ cookies: new Map<string, string>() }));

vi.mock("@/common/hooks/use-cookie-storage-state/cookie", () => ({
  getCookie: (key: string) => cookies.get(key),
  setCookie: (key: string, value: string) => {
    cookies.set(key, value);
  },
  removeCookie: (key: string) => cookies.delete(key),
}));

vi.mock("@tanstack/react-router", () => ({
  useHydrated: () => true,
  useParams: () => ({
    ledgerOwner: "demo",
    ledgerName: "books",
    accountName: "Assets:Cash",
  }),
  useSearch: () => ({}),
  useNavigate: () => () => undefined,
  useRouter: () => ({}),
  useBlocker: () => ({ status: "idle", reset: vi.fn(), proceed: vi.fn() }),
  ClientOnly: ({ children }: { children: ReactNode }) => <>{children}</>,
  Link: ({ children }: { children: ReactNode }) => <a href="#">{children}</a>,
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerName: "Demo Books",
    primaryCurrency: "USD",
    // `custom "fava-option" "conversion-currencies" "USD CHF"`.
    conversionCurrencies: ["USD", "CHF"],
    ledgerData: { options: { title: "" }, favaOptions: {} },
  }),
}));
vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({
    searchParams: { account: "", filter: "", time: "" },
  }),
}));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));
vi.mock("@/features/reports/balance-sheet/line-chart", () => ({
  LineChart: () => null,
}));
vi.mock("@/features/reports/income-statement/date-balance-chart", () => ({
  DateBalanceChart: () => null,
}));

const COOKIE = reportConversionCookieKey("demo/books");

/** The ledger's own words for a conversion it cannot apply. */
const REFUSAL =
  'Unsupported conversion "CHF": pass "units", "at_cost", "at_value", "units_by_cost", or a currency in this ledger (USD).';

const MESSAGE = en["common.errors.unsupportedConversion"];

/** The smallest real answer of each read these pages need present. */
const EMPTY: Record<string, Record<string, unknown>> = {
  GetLedgerAccountReport: {
    getLedgerAccountReport: {
      linechartData: [],
      intervalTotalsData: [],
      accountBalanceData: [],
    },
  },
  GetLedgerAccountJournal: {
    getLedgerAccountJournal: {
      with_children: false,
      total: 0,
      items: [],
      account: "Assets:Cash",
    },
  },
  GetLedgerCashFlow: {
    incomeIntervals: [],
    expenseIntervals: [],
    assetIntervals: [],
    liabilityIntervals: [],
    equityIntervals: [],
    getLedgerBalanceSheet: {
      assetsHierarchyData: {
        __typename: "SerializableTreeNode",
        account: "Assets",
        balance: {},
        balanceChildren: {},
        children: [],
        hasTxns: false,
        cost: null,
        costChildren: null,
      },
    },
    getLedgerAccountDirectives: [],
  },
};

function emptyAnswer(operation: Operation) {
  const known = EMPTY[operation.operationName ?? ""];
  if (known) return known;
  const definition = operation.query.definitions.find(
    (d): d is OperationDefinitionNode => d.kind === "OperationDefinition",
  )!;
  return Object.fromEntries(
    definition.selectionSet.selections.map((s) => {
      const field = s as FieldNode;
      return [(field.alias ?? field.name).value, null];
    }),
  );
}

/**
 * Answers every read empty, except that the `target` report is refused at
 * CHF, as a ledger service without the w5/1227 fix refuses a listed currency
 * no directive names.
 */
function ledgerClient(target: string) {
  const conversions: unknown[] = [];
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          if (operation.operationName === target) {
            conversions.push(operation.variables.conversion);
            if (operation.variables.conversion === "CHF") {
              observer.next({
                data: null,
                errors: [
                  { message: REFUSAL, extensions: { code: "BAD_USER_INPUT" } },
                ],
              });
              observer.complete();
              return;
            }
          }
          observer.next({ data: emptyAnswer(operation) });
          observer.complete();
        }),
    ),
  });
  return { client, conversions };
}

function renderPage(Page: ComponentType, client: ApolloClient) {
  return render(
    <ApolloProvider client={client}>
      <Page />
    </ApolloProvider>,
  );
}

const conversionSelect = () =>
  screen.getByRole("combobox", {
    name: en["component.conversionSelect.placeholder"],
  });

beforeEach(() => {
  // The reader chose Converted to CHF on an earlier visit.
  cookies.clear();
  cookies.set(COOKIE, "CHF");
});

describe.each<[string, ComponentType, string, string]>([
  [
    "Balance Sheet",
    BalanceSheetPage,
    "GetLedgerBalanceSheet",
    en["page.balanceSheet.noData"],
  ],
  [
    "Income Statement",
    IncomeStatementPage,
    "GetLedgerIncomeStatement",
    en["page.incomeStatement.noData"],
  ],
  [
    "Trial Balance",
    TrialBalancePage,
    "GetLedgerTrialBalance",
    en["page.trialBalance.noData"],
  ],
  ["Cash Flow", CashFlowPage, "GetLedgerCashFlow", en["page.cashFlow.noData"]],
  [
    "Account",
    AccountPage,
    "GetLedgerAccountReport",
    en["page.accountReport.noJournalEntries"],
  ],
])(
  "%s with a saved conversion the server refuses",
  (_name, Page, target, rendered) => {
    it("names the cause and keeps the conversion selector, with no Try Again", async () => {
      const { client, conversions } = ledgerClient(target);
      renderPage(Page, client);

      expect((await screen.findAllByText(MESSAGE))[0]).toBeVisible();
      // Neither the generic words nor the server's own text.
      expect(
        screen.queryByText(en["common.errors.badUserInput"]),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText(/Unsupported conversion/),
      ).not.toBeInTheDocument();
      // Sending the same read again would be refused the same way.
      expect(
        screen.queryByRole("button", { name: en["common.tryAgain"] }),
      ).not.toBeInTheDocument();
      expect(conversions).toContain("CHF");
      // The selector is right there, still on the refused choice.
      expect(conversionSelect()).toHaveTextContent(
        `${en["component.conversionSelect.convertedTo"]} CHF`,
      );
    });

    it("reads the report At Cost once the reader picks it, and keeps that choice", async () => {
      const user = userEvent.setup();
      const { client } = ledgerClient(target);
      const { unmount } = renderPage(Page, client);
      await screen.findAllByText(MESSAGE);

      act(() => conversionSelect().focus());
      await user.keyboard("{Enter}");
      act(() =>
        screen
          .getByRole("option", {
            name: en["component.conversionSelect.atCost"],
          })
          .focus(),
      );
      await user.keyboard("{Enter}");

      expect(await screen.findByText(rendered)).toBeVisible();
      expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument();
      expect(cookies.get(COOKIE)).toBe("at_cost");

      // A reload opens At Cost; the refused choice is gone.
      unmount();
      const reload = ledgerClient(target);
      renderPage(Page, reload.client);
      expect(await screen.findByText(rendered)).toBeVisible();
      expect(reload.conversions).not.toContain("CHF");
    });
  },
);
