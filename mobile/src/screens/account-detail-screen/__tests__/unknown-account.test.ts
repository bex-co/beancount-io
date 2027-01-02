import { I18n } from "i18n-js";
import {
  loadScreen,
  type Node,
} from "../../../common/__tests__/fixtures/render-screen";
import { en } from "../../../translations/en";

// w23-routine/459: a link to an account the ledger does not have (renamed,
// mistyped, in the wrong case) opened as a real one: "Balance $0.00", a flat
// chart and "No entries". The dashboard answers "No account named …" for it.

type Read = { data?: unknown; loading?: boolean; error?: Error };

const node = (account: string, ...children: unknown[]) => ({
  account,
  balance: {},
  balanceChildren: {},
  children,
});
/**
 * What the ledger answers for its tree: the five roots always, and an account
 * once it has a posting, whether or not it was ever opened.
 */
const tree: Read = {
  data: {
    getLedgerTrialBalance: {
      assetsHierarchyData: node(
        "Assets",
        node("Assets:Bank", node("Assets:Bank:Checking")),
        node("Assets:Cash"),
        node("Assets:NeverOpened"),
      ),
      liabilitiesHierarchyData: node("Liabilities"),
      equityHierarchyData: node("Equity"),
      incomeHierarchyData: node("Income"),
      expensesHierarchyData: node("Expenses"),
    },
  },
};
/** The account's journal, newest first; its `open` and `close` are entries. */
const journalOf = (...types: string[]): Read => ({
  data: {
    getLedgerAccountJournal: {
      total: types.length,
      items: types.map((directive_type) => ({
        entry: { directive_type },
        change: {},
        balance: {},
      })),
    },
  },
});
const loading: Read = { loading: true };
const failed: Read = { error: new Error("Network request failed") };

function open(account: string, journal: Read, trialBalance: Read = tree) {
  const i18n = new I18n({ en });
  i18n.locale = "en";
  const refetch = async () => undefined;
  const read = (answer: Read) => ({
    loading: false,
    data: undefined,
    error: undefined,
    ...answer,
    refetch,
  });
  const report = read({ data: { getLedgerAccountReport: {} } });
  const screen = loadScreen({
    file: "screens/account-detail-screen/account-detail-screen.tsx",
    component: "AccountDetailScreenImpl",
    real: [
      "@/components/account-list/select-trial-balance",
      "@/common/balance-util",
      "@/common/bidi",
      "@/common/apollo/card-load-state",
    ],
    modules: {
      "react-native": {
        ActivityIndicator: "ActivityIndicator",
        SectionList: "SectionList",
        StyleSheet: { create: (styles: unknown) => styles },
        Text: "Text",
        View: "View",
        useWindowDimensions: () => ({ fontScale: 1 }),
      },
      "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
      "expo-router": {
        Stack: { Screen: "Stack.Screen" },
        useRouter: () => ({ push: () => undefined }),
      },
      "@/components/ledger-guard": {
        LedgerGuard: "LedgerGuard",
        useLedgerGuard: () => "alice/books",
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          locale: "en",
          t: (key: string, params?: object) => i18n.t(key, params),
        }),
      },
      "@/common/hooks/use-today": { useToday: () => "2026-12-23" },
      "@/common/hooks/use-ledger-read-context": {
        useLedgerReadContext: () => ({
          primaryCurrency: "USD",
          ...read({ data: { getLedger: { options: {} } } }),
        }),
      },
      "@/common/hooks/use-ledger-prices": {
        useLedgerPrices: () => ({ prices: [], ...read({ data: {} }) }),
      },
      "@/screens/accounts-screen/hooks/use-account-report": {
        useAccountReport: () => report,
      },
      "@/screens/accounts-screen/hooks/use-trial-balance": {
        useTrialBalance: () => read(trialBalance),
      },
      "@/screens/accounts-screen/hooks/use-account-journal": {
        ACCOUNT_JOURNAL_PAGE_SIZE: 20,
        useAccountJournal: () => ({
          ...read(journal),
          networkStatus: journal.loading ? 1 : journal.error ? 8 : 7,
          fetchMore: async () => undefined,
        }),
      },
      "@/common/loaded-depth": {
        useLoadedDepth: (list: { rows: unknown[] }) => ({
          rows: list.rows,
          forget: () => undefined,
        }),
        usePageGate: () => ({ start: () => undefined }),
      },
      "@/components/account-list/select-account-list": {
        NET_WORTH_SIGN: {},
        accountCategory: () => undefined,
      },
      "@/common/closed-account-mark": { closedAccountMark: () => null },
      "@/common/number-locale": { partSeparator: () => " · " },
      "@/common/valuation": {
        balanceNotes: () => [],
        valuationDetails: () => undefined,
      },
      "@/common/apollo/stale-data": {
        isShowingStaleDataFromQueries: () => false,
      },
      "./selectors/select-chart-failed": { selectChartFailed: () => false },
      "@/screens/account-detail-screen/selectors/select-account-balance-series":
        {
          selectAccountBalanceDisplay: () => ({ kind: "money" }),
          selectAccountBalancePoints: () => [],
          selectAccountBalanceSeries: () => [],
        },
      "@/screens/account-detail-screen/selectors/select-account-journal": {
        accountJournalItemKeys: (items: unknown[]) =>
          items.map((_, index) => String(index)),
        hasMoreAccountJournal: () => false,
        selectAccountJournalRows: () => [],
        groupAccountJournalRowsToSections: () => [],
      },
      "@/components": {
        BalanceChartCard: "BalanceChartCard",
        StaleDataBanner: "StaleDataBanner",
      },
      "@/components/route-ledger-unavailable": {
        RouteLedgerUnavailable: "RouteLedgerUnavailable",
      },
      "./components/account-journal-empty": {
        AccountJournalListEmpty: "AccountJournalListEmpty",
      },
    },
  });
  const root = screen.render({ account }) as Node;
  if (root.type === "RouteLedgerUnavailable") {
    const { title, message } = root.props;
    return { title, says: message.format(message.account) as string };
  }
  const list = screen.find((el) => el.type === "SectionList");
  const chart = screen.find(
    (el) => el.type === "BalanceChartCard",
    list.props.ListHeaderComponent,
  );
  return { page: true, chartLoading: Boolean(chart.props.loading) };
}

const PAGE = { page: true, chartLoading: false };

describe("account detail for an account the ledger does not have", () => {
  it("names it as unknown, with no balance or chart", () => {
    expect(open("Assets:Nope", journalOf())).toEqual({
      title: "Nope",
      says: "No account named Assets:Nope in this ledger.",
    });
  });

  it("does so for a real account's name in the wrong case", () => {
    expect(open("assets:cash", journalOf())).toEqual({
      title: "cash",
      says: "No account named assets:cash in this ledger.",
    });
  });
});

describe("account detail for an account the ledger has", () => {
  it("opens one that is opened but has no other entry", () => {
    expect(open("Assets:Empty", journalOf("Open"))).toEqual(PAGE);
  });

  it("opens a closed one", () => {
    expect(open("Assets:Shut", journalOf("Close", "Open"))).toEqual(PAGE);
  });

  it("opens a parent that has only sub-accounts", () => {
    expect(open("Assets:Bank", journalOf("Transaction", "Open"))).toEqual(PAGE);
  });

  it("opens a root nothing is filed under", () => {
    expect(open("Liabilities", journalOf())).toEqual(PAGE);
  });

  it("opens one that is posted to but was never opened", () => {
    expect(open("Assets:NeverOpened", journalOf("Transaction"))).toEqual(PAGE);
    // Its only posting is after today, so today's tree has no row for it.
    expect(open("Assets:Later", journalOf("Transaction"))).toEqual(PAGE);
  });
});

describe("account detail before the ledger has answered", () => {
  it("holds the chart's tile, not $0.00, while the journal decides", () => {
    expect(open("Assets:Nope", loading)).toEqual({
      page: true,
      chartLoading: true,
    });
  });

  it("does not hold the chart of an account the tree lists", () => {
    expect(open("Assets:Cash", loading)).toEqual(PAGE);
  });

  it("claims nothing when the journal failed", () => {
    expect(open("Assets:Nope", failed)).toEqual(PAGE);
  });

  it("claims nothing while the tree loads, or when it failed", () => {
    expect(open("Assets:Nope", journalOf(), loading)).toEqual({
      page: true,
      chartLoading: true,
    });
    expect(open("Assets:Nope", journalOf(), failed)).toEqual(PAGE);
  });
});
