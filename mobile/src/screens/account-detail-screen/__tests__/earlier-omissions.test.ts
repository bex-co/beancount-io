import { I18n } from "i18n-js";
import {
  loadScreen,
  type Node,
} from "../../../common/__tests__/fixtures/render-screen";
import { chartPointText } from "../../../common/d3/chart-accessibility";
import { formatSignedMoneyWithCurrency } from "../../../common/number-utils";
import { en } from "../../../translations/en";

// w31-routine/796: 9,000 EUR and 500 USD, the euros exchanged in April, drew
// 500, 500, 500, 10,400 on the account's own page, and no month named a euro.

type Balance = Record<string, string>;
type Point = { date: string; balance: Balance };

const i18n = new I18n({ en });
i18n.locale = "en";
const t = (key: string, params?: object) => i18n.t(key, params);
const refetch = async () => undefined;
const read = (data: unknown) => ({
  loading: false,
  data,
  error: undefined,
  refetch,
});
const byType = (type: string) => (node: Node) => node.type === type;
const ACCOUNT = "Assets:Wise";

/** What the page hands its chart card, from the ledger's own answers. */
function cardProps({
  today,
  changes,
  monthEnds,
  current,
}: {
  today: string;
  /** The change-only points; cash reads the same in units as at value. */
  changes: Point[];
  monthEnds: Point[];
  /** The trial balance through today. */
  current: Balance;
}) {
  const report = read({
    getLedgerAccountReport: {
      linechartData: changes,
      accountBalanceData: monthEnds,
    },
  });
  const root = { account: "Assets", balanceChildren: {}, children: [] };
  const trialBalance = read({
    getLedgerTrialBalance: {
      assetsHierarchyData: {
        ...root,
        children: [
          { account: ACCOUNT, balanceChildren: current, children: [] },
        ],
      },
    },
  });
  const screen = loadScreen({
    file: "screens/account-detail-screen/account-detail-screen.tsx",
    component: "AccountDetailScreenImpl",
    real: [
      "./selectors/select-chart-failed",
      "@/common/apollo/card-load-state",
      "@/common/balance-display",
      "@/common/balance-util",
      "@/common/number-locale",
      "@/common/number-utils",
      "@/common/valuation",
      "@/components/account-list/select-account-list",
      "@/components/account-list/select-trial-balance",
      "@/screens/account-detail-screen/selectors/select-account-balance-series",
    ],
    modules: {
      "react-native": {
        SectionList: "SectionList",
        StyleSheet: { create: (styles: unknown) => styles },
        Text: "Text",
        View: "View",
        useWindowDimensions: () => ({ fontScale: 1 }),
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ locale: "en", t }),
      },
      "@/components/ledger-guard": { useLedgerGuard: () => "alice/books" },
      "@/common/hooks/use-today": { useToday: () => today },
      "@/common/hooks/use-ledger-read-context": {
        useLedgerReadContext: () => ({
          primaryCurrency: "USD",
          ...read({ getLedger: { options: {} } }),
        }),
      },
      "@/common/hooks/use-ledger-prices": {
        useLedgerPrices: () => ({ prices: [], managed: [], ...read({}) }),
      },
      "@/screens/accounts-screen/hooks/use-account-report": {
        useAccountReport: (
          _ledger: string,
          _account: string,
          _time?: string,
          _interval?: string,
          conversion?: string,
        ) => (conversion === "units_by_cost" ? read(undefined) : report),
      },
      "@/screens/accounts-screen/hooks/use-trial-balance": {
        useTrialBalance: () => trialBalance,
      },
      "@/screens/accounts-screen/hooks/use-account-journal": {
        useAccountJournal: () =>
          read({ getLedgerAccountJournal: { total: 0, items: [] } }),
      },
      "@/common/loaded-depth": {
        useLoadedDepth: (list: { rows: unknown[] }) => ({ rows: list.rows }),
        usePageGate: () => ({}),
      },
      "@/screens/account-detail-screen/selectors/select-account-journal": {
        accountJournalItemKeys: () => [],
        hasMoreAccountJournal: () => false,
        selectAccountJournalRows: () => [],
        groupAccountJournalRowsToSections: () => [],
      },
      "@/components": { BalanceChartCard: "BalanceChartCard" },
    },
  });
  screen.render({ account: ACCOUNT });
  const list = screen.find(byType("SectionList"));
  return screen.find(byType("BalanceChartCard"), list.props.ListHeaderComponent)
    .props;
}

/** Without the marks that keep an amount whole and left to right. */
const plain = (text: string | undefined) =>
  text?.replace(/[\u2066-\u2069\u2060]/g, "").replace(/\u00a0/g, " ");

/** The card on that page: what its chart says at rest, and month by month. */
function open(ledger: Parameters<typeof cardProps>[0]) {
  const props = cardProps(ledger);
  const card = loadScreen({
    file: "components/balance-chart-card/index.tsx",
    component: "BalanceChartCard",
    real: ["@/common/earlier-omissions", "@/common/series-util"],
    modules: {
      "react-native": {
        StyleSheet: { create: (styles: unknown) => styles },
        Text: "Text",
        useWindowDimensions: () => ({ fontScale: 1 }),
      },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({ locale: "en", t }),
      },
      "@/common/d3/interactive-line-chart": {
        InteractiveLineChartD3: "InteractiveLineChartD3",
      },
      "@/components/time-range-pills": { TimeRangePills: "TimeRangePills" },
    },
  });
  const chart = () => {
    card.render(props);
    const shown = card.find(byType("InteractiveLineChartD3")).props;
    return {
      numbers: Array.from(shown.numbers as number[]),
      rest: plain(shown.omissions?.rest),
      omissions: shown.omissions,
      // The text the chart gives a screen reader for each of its points.
      spoken: Array.from(shown.numbers as number[], (_, index) =>
        plain(
          chartPointText(
            {
              labels: shown.labels,
              periods: shown.periods,
              numbers: shown.numbers,
              baseline: shown.baseline,
              omissions: shown.omissions?.points,
              format: (value, includePlus) =>
                formatSignedMoneyWithCurrency(
                  value,
                  shown.currency,
                  includePlus,
                ),
              translate: t,
            },
            index,
          ),
        ),
      ),
    };
  };
  return {
    ...chart(),
    inRange: (range: string) => {
      card.find(byType("TimeRangePills")).props.onChange(range);
      return chart();
    },
  };
}

const held = { USD: "500.00", EUR: "9000.00" };
const dollars = { USD: "10400.00" };
const exchanged = {
  changes: [
    { date: "2026-01-02", balance: held },
    { date: "2026-04-15", balance: dollars },
  ],
  monthEnds: [
    { date: "2026-01-31", balance: held },
    { date: "2026-02-28", balance: held },
    { date: "2026-03-31", balance: held },
    { date: "2026-04-30", balance: dollars },
    { date: "2026-05-31", balance: dollars },
  ],
  current: dollars,
};
const EUROS = "Not in total: 9,000.00 EUR";

describe("what earlier months leave out of an account's own chart", () => {
  it("names the euros at rest, and at each month that held them when spoken", () => {
    const page = open({ today: "2026-05-20", ...exchanged });
    expect(page.numbers).toEqual([500, 500, 500, 10400, 10400]);
    expect(page.rest).toBe(`${t("03")} 2026 · ${EUROS}`);
    expect(page.spoken.map((text) => text?.endsWith(`, ${EUROS}`))).toEqual([
      true,
      true,
      true,
      false,
      false,
    ]);
    expect(page.spoken[4]?.includes("Not in total")).toBe(false);
  });

  it("says so only in a range that draws or measures from such a month", () => {
    const page = open({ today: "2026-11-20", ...exchanged });
    expect(page.omissions).toBe(undefined);
    expect(page.inRange("1Y").rest).toBe(`${t("03")} 2026 · ${EUROS}`);
  });

  it("names the dollars that an account now in euros alone had", () => {
    const euros = { EUR: "9000.00" };
    const page = open({
      today: "2026-05-20",
      changes: [
        { date: "2026-03-02", balance: { USD: "9900.00" } },
        { date: "2026-04-15", balance: euros },
      ],
      monthEnds: [
        { date: "2026-03-31", balance: { USD: "9900.00" } },
        { date: "2026-04-30", balance: euros },
      ],
      current: euros,
    });
    expect(page.numbers).toEqual([0, 9000, 9000]);
    expect(page.rest).toBe(`${t("03")} 2026 · Not in total: 9,900.00 USD`);
  });

  it("does not count an exchange entered for later this month", () => {
    // The month-end row already has it; today's balance, and the line, do not.
    const before = { ...exchanged, current: held };
    expect(open({ today: "2026-04-10", ...before }).omissions).toBe(undefined);
    // Dollars that come back on the 20th are still gone today.
    const page = open({
      today: "2026-04-10",
      changes: [
        { date: "2026-03-02", balance: { USD: "9900.00" } },
        { date: "2026-04-05", balance: { EUR: "9000.00" } },
        { date: "2026-04-20", balance: { EUR: "8000.00", USD: "1100.00" } },
      ],
      monthEnds: [{ date: "2026-03-31", balance: { USD: "9900.00" } }],
      current: { EUR: "9000.00" },
    });
    expect(page.rest).toBe(`${t("03")} 2026 · Not in total: 9,900.00 USD`);
  });

  it("adds nothing to an account in one currency", () => {
    for (const currency of ["USD", "EUR"]) {
      const points = [
        { date: "2026-03-31", balance: { [currency]: "500.00" } },
        { date: "2026-04-30", balance: { [currency]: "900.00" } },
      ];
      const page = open({
        today: "2026-05-20",
        changes: points,
        monthEnds: points,
        current: points[1].balance,
      });
      expect(page.numbers).toEqual([500, 900, 900]);
      expect(page.omissions).toBe(undefined);
    }
  });
});
