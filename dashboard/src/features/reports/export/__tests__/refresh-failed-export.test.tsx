import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentType, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Toaster } from "@/common/components/ui/sonner";
import BalanceSheetPage from "@/features/reports/balance-sheet";
import CashFlowPage from "@/features/reports/cash-flow";
import IncomeStatementPage from "@/features/reports/income-statement";
import en from "@/i18n/locales/en";

/**
 * w31-routine/723. A statement keeps its figures when a refresh fails, and its
 * files are stamped with the time of the export: one made during an outage
 * looked newer than its figures. The page, its reads and the export menu are
 * real; the test answers the reads and takes the files.
 */

const { downloadBlob } = vi.hoisted(() => ({ downloadBlob: vi.fn() }));
vi.mock("@/common/lib/export/download-blob", () => ({ downloadBlob }));
vi.mock("@tanstack/react-router", () => ({
  useHydrated: () => true,
  useParams: () => ({ ledgerOwner: "demo", ledgerName: "books" }),
  useSearch: () => ({}),
  useNavigate: () => vi.fn(),
  useRouter: () => ({}),
  useBlocker: () => ({ status: "idle", reset: vi.fn(), proceed: vi.fn() }),
  ClientOnly: ({ children }: { children: ReactNode }) => <>{children}</>,
  Link: ({ children }: { children: ReactNode }) => <a href="#">{children}</a>,
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({
    ledgerName: "Demo Books",
    primaryCurrency: "USD",
    ledgerData: { options: { title: "" }, favaOptions: {} },
  }),
}));
vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  useLedgerSearchParams: () => ({
    searchParams: { account: "", filter: "", time: "2016" },
  }),
}));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));
vi.mock("@/common/components/react-echarts", () => ({
  ReactECharts: () => null,
}));

const NOTICE = /may be out of date: the ledger could not be refreshed\./;

const tree = (account: string, amount: string) => ({
  __typename: "SerializableTreeNode",
  account,
  balance: { USD: amount },
  balanceChildren: { USD: amount },
  children: [],
  hasTxns: true,
  cost: null,
  costChildren: null,
});

const CASH = "Assets:Checking";
/** What the server answers for a ledger that earned `cash` and kept it. */
const answers = (cash: string): Record<string, object> => {
  const point = { date: "2016-12-31", balance: { USD: cash } };
  const earned = {
    date: "2016-12-31",
    balance: { USD: `-${cash}` },
    accountBalances: { "Income:Salary": { USD: `-${cash}` } },
  };
  return {
    GetLedgerStatementAccounts: { getLedgerAccountDirectives: [] },
    GetLedgerBalanceSheet: {
      getLedgerBalanceSheet: {
        unrootedAccounts: null,
        netWorthData: [],
        assetsData: [],
        liabilitiesData: [],
        equityData: [],
        assetsHierarchyData: tree("Assets", cash),
        liabilitiesHierarchyData: tree("Liabilities", "0"),
        equityHierarchyData: tree("Equity", `-${cash}`),
      },
    },
    GetLedgerIncomeStatement: {
      getLedgerIncomeStatement: {
        unrootedAccounts: null,
        netProfitData: [earned],
        incomeData: [earned],
        expensesData: [],
        incomeHierarchyData: tree("Income", `-${cash}`),
        expensesHierarchyData: tree("Expenses", "0"),
      },
    },
    GetLedgerCashFlow: {
      incomeIntervals: [earned],
      expenseIntervals: [],
      assetIntervals: [
        { ...point, accountBalances: { [CASH]: point.balance } },
      ],
      liabilityIntervals: [],
      equityIntervals: [],
      getLedgerBalanceSheet: {
        assetsHierarchyData: {
          ...tree("Assets", cash),
          children: [tree(CASH, cash)],
        },
        liabilitiesHierarchyData: tree("Liabilities", "0"),
        equityHierarchyData: tree("Equity", "0"),
      },
    },
    GetLedgerCashFlowAccounts: {
      getLedgerAccountDirectives: [
        {
          account: CASH,
          openedAt: "2016-01-01",
          closedAt: null,
          balance: { USD: cash },
          entryCount: 1,
          entryHash: "a",
          closeEntryHash: null,
          meta: null,
        },
      ],
    },
  };
};

function ledger() {
  const server = { cash: "100", down: false };
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      ({ operationName }) =>
        new Observable((observer) => {
          if (server.down) {
            observer.error(new TypeError("Failed to fetch"));
            return;
          }
          observer.next({
            data: answers(server.cash)[operationName ?? ""] ?? {
              getLedgerAccounts: [],
              getLedgerJournal: { total: 0, data: [], is_empty: true },
            },
          });
          observer.complete();
        }),
    ),
  });
  const refresh = () =>
    act(async () => {
      await client.refetchQueries({ include: "active" }).catch(() => {});
    });
  return { client, server, refresh };
}

/** Chooses `item` in the Export menu and reads the file it makes. */
async function exported(item: "csv" | "markdown") {
  const user = userEvent.setup();
  downloadBlob.mockClear();
  await user.click(
    screen.getByRole("button", { name: en["reports.export.action"] }),
  );
  await user.click(await screen.findByText(en[`reports.export.${item}`]));
  await waitFor(() => expect(downloadBlob).toHaveBeenCalledOnce());
  // jsdom's Blob has no text().
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(downloadBlob.mock.calls[0][0] as Blob);
  });
}

/** No field of this ledger's CSV has a comma. */
function parse(csv: string) {
  const [header, ...rows] = csv.split("\n").map((line) => line.split(","));
  return { header, rows };
}

beforeEach(() => {
  // sonner follows the system colour scheme through matchMedia.
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({ matches: false, addEventListener: vi.fn() })),
  );
});

/** Exports `item` from a fresh page, after a failed refresh, and after one that
 * worked. */
async function exportedAroundAnOutage(
  Page: ComponentType,
  item: "csv" | "markdown",
) {
  const { client, server, refresh } = ledger();
  render(
    <ApolloProvider client={client}>
      <Page />
      <Toaster />
    </ApolloProvider>,
  );
  await screen.findByRole("button", { name: en["reports.export.action"] });
  const fresh = await exported(item);

  server.down = true;
  server.cash = "130";
  await refresh();
  await screen.findByRole("button", { name: "Try Again" });
  const kept = await exported(item);

  server.down = false;
  await refresh();
  return { fresh, kept, refreshed: await exported(item) };
}

describe.each<[string, ComponentType, string]>([
  ["Balance Sheet", BalanceSheetPage, en["reports.export.totalAssets"]],
  ["Income Statement", IncomeStatementPage, en["reports.export.totalRevenue"]],
  ["Cash Flow", CashFlowPage, en["reports.export.closingCash"]],
])("%s exported around an outage", (_name, Page, total) => {
  it("opens the Markdown notices with it, until a refresh works", async () => {
    const files = await exportedAroundAnOutage(Page, "markdown");
    const totalOf = (amount: string) =>
      `| **${total.replace("&", "&amp;")}** | **USD** | **${amount}** |`;
    expect(files.fresh).toContain(totalOf("100.00"));
    expect(files.fresh).not.toMatch(NOTICE);

    expect(files.kept).toContain(totalOf("100.00"));
    const heading = `## ${en["reports.export.importantNotices"]}\n\n`;
    expect(files.kept.split(heading)[1].split("\n")[0]).toMatch(NOTICE);

    expect(files.refreshed).toContain(totalOf("130.00"));
    expect(files.refreshed).not.toMatch(NOTICE);
  });

  it("has it in the CSV's last column, empty until a refresh fails", async () => {
    const files = await exportedAroundAnOutage(Page, "csv");
    for (const [csv, amount, notice] of [
      [files.fresh, "100", /^$/],
      [files.kept, "100", NOTICE],
      [files.refreshed, "130", /^$/],
    ] as const) {
      const { header, rows } = parse(csv);
      // Programs that read the columns by position find the others in place.
      expect(header.slice(-2)).toEqual(["generated_at", "out_of_date_notice"]);
      const amounts = rows.map((row) => row[header.indexOf("display_amount")]);
      expect(amounts).toContain(amount);
      for (const row of rows) {
        expect(row).toHaveLength(header.length);
        expect(row.at(-1)).toMatch(notice);
      }
    }
  });
});
