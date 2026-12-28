import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import { buildSchema, parse, validate } from "graphql";

/**
 * w23-routine/480: Home's Net Worth, Assets and Liabilities come from a monthly
 * series whose current point the server ends at its own date, which is UTC. On
 * an evening in Los Angeles that point already held tomorrow's rent, and on a
 * morning in Shanghai it left out the day's entries, while Accounts, which sends
 * the phone's date, read the right figures. Renders the real Home and its reads
 * against a server that ends its series the way production does.
 */
const src = path.join(__dirname, "../../..");

type Entry = { date: string; account: string; amount: number };
type Point = { date: string; balance: Record<string, string> };
type Read = {
  data?: any;
  loading: boolean;
  error?: Error;
  refetch: () => Promise<void>;
};

let now: Date;
let today: string;
let entries: Entry[];
/** What was asked: an operation, once per render that watched it. */
let watched: Set<string>;
let refetched: string[];
/** An operation's answer in place of the server's: in flight, or failed. */
let override: Record<string, Partial<Read>>;

const monthEnd = (month: string) =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0))
    .toISOString()
    .slice(0, 10);

/** The ledger's series: a point per month, this month's ending on UTC today. */
function sheet(day?: string) {
  const serverToday = now.toISOString().slice(0, 10);
  const through = (last: string, root: string): Record<string, string> => {
    const sum = entries
      .filter(({ date, account }) => date <= last && account.startsWith(root))
      .reduce((total, { amount }) => total + amount, 0);
    return sum === 0 ? {} : { USD: String(sum) };
  };
  const months: string[] = [];
  const latest = entries.map(({ date }) => date.slice(0, 7)).sort();
  for (let month = latest[0]!; month <= latest.at(-1)!;) {
    months.push(month);
    const next = new Date(`${month}-01T00:00:00Z`);
    next.setUTCMonth(next.getUTCMonth() + 1);
    month = next.toISOString().slice(0, 7);
  }
  const series = (root: string): Point[] =>
    day !== undefined
      ? [{ date: day, balance: through(day, root) }]
      : months.map((month) => ({
          date: monthEnd(month),
          balance: through(
            month === serverToday.slice(0, 7) ? serverToday : monthEnd(month),
            root,
          ),
        }));
  return {
    netWorthData: series(""),
    assetsData: series("Assets"),
    liabilitiesData: series("Liabilities"),
  };
}

function useRead(operation: string, answer: () => any, skip = false): Read {
  if (!skip) watched.add(operation);
  return {
    loading: false,
    data: skip ? undefined : answer(),
    refetch: async () => void refetched.push(operation),
    ...(skip ? {} : override[operation]),
  };
}
const queries = {
  useBalanceSheetQuery: () =>
    useRead("BalanceSheet", () => ({ getLedgerBalanceSheet: sheet() })),
  useBalanceSheetBasisQuery: () =>
    useRead("BalanceSheetBasis", () => ({
      cost: sheet(),
      units: sheet(),
      byCost: sheet(),
    })),
  useBalanceSheetOnDayQuery: (options: any) => {
    const read = () => sheet(options.variables.day);
    return useRead(
      "BalanceSheetOnDay",
      () => ({ market: read(), cost: read(), units: read(), byCost: read() }),
      options.skip,
    );
  },
};

let slots: any[] = [];
let cursor = 0;
let effects: (() => void)[] = [];
const react = {
  Fragment: "Fragment",
  useState: (initial: any) => {
    const slot = cursor++;
    if (!(slot in slots)) slots[slot] = initial;
    return [slots[slot], () => undefined];
  },
  useRef: (initial: any) => (slots[cursor++] ??= { current: initial }),
  useMemo: (make: () => any) => make(),
  useCallback: (callback: any) => callback,
  useEffect: (effect: () => void) => void effects.push(effect),
  createElement: (type: any, props: any, ...children: any[]) => ({
    type,
    props: props ?? {},
    children: children.flat().filter(Boolean),
  }),
};
const stub: any = new Proxy(function () {}, {
  get: (_target, key) => (key === "__esModule" ? true : stub),
  apply: () => stub,
});
class PhoneDate extends Date {
  constructor(...args: any[]) {
    super(...((args.length > 0 ? args : [now.getTime()]) as [any]));
  }
}

// Loaded as they are: what a figure on the card goes through.
const REAL =
  /^@\/(common\/(series-util|valuation|balance-util|apollo\/(stale-data|card-load-state))|screens\/home-screen\/(hooks|selectors)\/)/;
const loaded = new Map<string, any>();
function load(target: string): any {
  const file = [target, `${target}.ts`, `${target}.tsx`].find(
    (candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile(),
  );
  if (!file) throw new Error(`No module at ${target}`);
  if (loaded.has(file)) return loaded.get(file);
  const exports: Record<string, any> = {};
  loaded.set(file, exports);
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      View: "View",
    },
    "@/generated-graphql/graphql": queries,
    "@/common/hooks/use-today": { useToday: () => today },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
    },
    "@/common/guest/guest-context": { useGuest: () => null },
    "@/common/hooks/use-ledger-access": {
      useLedgerAccess: () => ({ canWrite: false }),
    },
    "@/common/hooks/use-ledger-errors": {
      useLedgerErrors: () => ({ refetch: async () => undefined }),
    },
    "@/common/hooks/use-ledger-read-context": {
      useLedgerReadContext: () => ({
        primaryCurrency: "USD",
        data: {},
        refetch: async () => undefined,
      }),
    },
    "@/common/hooks/use-ledger-prices": {
      useLedgerPrices: () => ({
        prices: [],
        managed: [],
        data: {},
        loading: false,
        refetch: async () => undefined,
      }),
    },
    "@/components/ledger-guard": {
      LedgerGuard: "LedgerGuard",
      useLedgerGuard: () => "owner/ledger",
    },
    "@/components": {
      DashboardScrollView: "DashboardScrollView",
      LedgerDrawerHeader: "LedgerDrawerHeader",
      StaleDataBanner: "StaleDataBanner",
    },
    "@/screens/home-screen/components/account-charts-card": {
      AccountChartsCard: "AccountChartsCard",
    },
    "@/screens/home-screen/home-refresh": {
      homeRefresh: ({ refetchAll }: any) => ({ onPull: refetchAll }),
    },
  };
  const { outputText } = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
    },
  });
  const inner = file.endsWith("home-screen.tsx")
    ? "\nexports.HomeScreenImpl = HomeScreenImpl;"
    : "";
  vm.runInNewContext(`${outputText}${inner}`, {
    exports,
    React: react,
    Date: PhoneDate,
    require(id: string) {
      if (id in modules) return modules[id];
      if (REAL.test(id)) return load(path.join(src, id.slice(2)));
      if (id.startsWith(".")) return load(path.resolve(path.dirname(file), id));
      if (id === "currency-icons") return require("currency-icons");
      return stub;
    },
  });
  return exports;
}
const { HomeScreenImpl } = load(
  path.join(src, "screens/home-screen/home-screen"),
);

const find = (node: any, type: string): any =>
  !node || typeof node !== "object"
    ? undefined
    : node.type === type
      ? node
      : (node.children ?? [])
          .map((child: any) => find(child, type))
          .find(Boolean);

function renderHome() {
  watched = new Set();
  cursor = 0;
  effects = [];
  const tree = HomeScreenImpl();
  effects.forEach((effect) => effect());
  const { props } = find(tree, "AccountChartsCard");
  const headline = (series: { date: string; value: number }[]) =>
    series.at(-1) && [series.at(-1)!.date, series.at(-1)!.value];
  return {
    netWorth: headline(props.netWorthSeries),
    assets: headline(props.assetsSeries),
    liabilities: headline(props.liabilitiesSeries),
    months: props.netWorthSeries.length,
    loading: props.loading,
    error: props.error,
    stale: Boolean(find(tree, "StaleDataBanner")),
    pull: find(tree, "DashboardScrollView").props.onRefresh,
  };
}

/** The phone at `time` UTC on `day`, its own date. */
function phone(time: string, day: string) {
  now = new Date(time);
  today = day;
}
const pay = (date: string, amount: number): Entry[] => [
  { date, account: "Assets:Checking", amount: -amount },
];

beforeEach(() => {
  slots = [];
  override = {};
  refetched = [];
  entries = [
    { date: "2026-11-02", account: "Assets:Checking", amount: 10000 },
    { date: "2026-12-05", account: "Liabilities:Card", amount: -150 },
  ];
});

describe("Home's balances while the phone's date is not the server's", () => {
  it("leaves tomorrow's entries out on an evening west of UTC", () => {
    phone("2026-12-24T04:15:00Z", "2026-12-23");
    entries.push(...pay("2026-12-23", 100), ...pay("2026-12-24", 5000));
    entries.push({
      date: "2026-12-24",
      account: "Liabilities:Card",
      amount: -25,
    });
    const home = renderHome();
    expect(home.netWorth).toEqual(["2026-12-23", 9750]);
    expect(home.assets).toEqual(["2026-12-23", 9900]);
    expect(home.liabilities).toEqual(["2026-12-23", -150]);
    // November stays, so 1M still has its line.
    expect(home.months).toBe(2);
  });

  it("counts today's entries on a morning east of UTC, and not tomorrow's", () => {
    phone("2026-12-24T22:00:00Z", "2026-12-25");
    entries.push(...pay("2026-12-25", 700), ...pay("2026-12-26", 5000));
    const home = renderHome();
    expect(home.netWorth).toEqual(["2026-12-25", 9150]);
    expect(home.assets).toEqual(["2026-12-25", 9300]);
    expect(home.liabilities).toEqual(["2026-12-25", -150]);
  });

  it("holds east of UTC on the last day of a month and the first of the next", () => {
    entries.push(...pay("2026-12-31", 700), ...pay("2027-01-01", 40));
    entries.push(...pay("2027-01-20", 5000));
    phone("2026-12-30T22:00:00Z", "2026-12-31");
    expect(renderHome().netWorth).toEqual(["2026-12-31", 9150]);
    slots = [];
    phone("2026-12-31T22:00:00Z", "2027-01-01");
    expect(renderHome().netWorth).toEqual(["2027-01-01", 9110]);
  });

  it("carries a ledger with nothing this month as before", () => {
    phone("2027-03-10T04:15:00Z", "2027-03-09");
    const home = renderHome();
    expect(home.netWorth).toEqual(["2027-03-09", 9850]);
    // November to March, with no gap.
    expect(home.months).toBe(5);
  });

  it("sends nothing more while the two dates are the same, on a pull too", async () => {
    phone("2026-12-23T18:00:00Z", "2026-12-23");
    entries.push(...pay("2026-12-24", 5000));
    const home = renderHome();
    expect(home.netWorth).toEqual(["2026-12-23", 9850]);
    expect([...watched]).toEqual(["BalanceSheet", "BalanceSheetBasis"]);
    await home.pull();
    expect(refetched).toEqual(["BalanceSheet", "BalanceSheetBasis"]);
  });

  it("reads the day again on a pull", async () => {
    phone("2026-12-24T04:15:00Z", "2026-12-23");
    await renderHome().pull();
    expect(refetched.includes("BalanceSheetOnDay")).toBe(true);
  });
});

describe("Home while the day's own read is out", () => {
  const evening = () => {
    phone("2026-12-24T04:15:00Z", "2026-12-23");
    entries.push(...pay("2026-12-24", 5000));
  };
  const inFlight = { loading: true, data: undefined };

  it("keeps its skeleton instead of drawing tomorrow's entries", () => {
    evening();
    override = { BalanceSheetOnDay: inFlight };
    expect(renderHome().loading).toBe(true);
    override = {};
    const home = renderHome();
    expect(home.loading).toBe(false);
    expect(home.netWorth).toEqual(["2026-12-23", 9850]);
  });

  it("draws the cached figures at once on a cold start, and keeps them until it lands", () => {
    evening();
    // Cached before the server's date moved on, so without the rent.
    const cached = entries.splice(-1);
    override = {
      BalanceSheet: { loading: true },
      BalanceSheetBasis: { loading: true },
      BalanceSheetOnDay: inFlight,
    };
    const cold = renderHome();
    expect(cold.loading).toBe(false);
    expect(cold.netWorth).toEqual(["2026-12-23", 9850]);
    // The series lands first, with tomorrow's rent in it.
    entries.push(...cached);
    override = { BalanceSheetOnDay: inFlight };
    expect(renderHome().netWorth).toEqual(["2026-12-23", 9850]);
  });

  it("keeps the figures on screen when the server's date moves past the phone's", () => {
    phone("2026-12-23T23:50:00Z", "2026-12-23");
    entries.push(...pay("2026-12-24", 5000));
    expect(renderHome().netWorth).toEqual(["2026-12-23", 9850]);
    now = new Date("2026-12-24T00:10:00Z");
    override = { BalanceSheetOnDay: inFlight };
    const refreshing = renderHome();
    expect(refreshing.loading).toBe(false);
    expect(refreshing.netWorth).toEqual(["2026-12-23", 9850]);
  });

  it("shows the series under the stale banner when it fails", () => {
    evening();
    override = {
      BalanceSheetOnDay: { data: undefined, error: new Error("timeout") },
    };
    const home = renderHome();
    expect(home.loading).toBe(false);
    expect(home.error).toBe(false);
    expect(home.stale).toBe(true);
  });
});

it("keeps today's entries once the server's date catches up", () => {
  phone("2026-12-24T23:50:00Z", "2026-12-25");
  entries.push(...pay("2026-12-25", 700));
  expect(renderHome().netWorth).toEqual(["2026-12-25", 9150]);
  // The series on screen is still the one read while the server was behind.
  const before = { getLedgerBalanceSheet: sheet() };
  now = new Date("2026-12-25T00:10:00Z");
  override = { BalanceSheet: { data: before } };
  expect(renderHome().netWorth).toEqual(["2026-12-25", 9150]);
});

it("asks for the day in a document an older server answers", () => {
  const read = (...parts: string[]) =>
    fs.readFileSync(path.join(src, "common", ...parts), "utf8");
  const older = buildSchema(
    read("__tests__", "fixtures", "older-server.schema.graphql"),
  );
  const document = parse(
    read("graphql", "queries", "balanceSheetOnDay.graphql"),
  );
  expect(validate(older, document)).toEqual([]);
});
