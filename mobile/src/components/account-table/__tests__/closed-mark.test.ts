import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import {
  categoryRowLabel,
  flattenRows,
  revealAccountOverrides,
  rowDisclosure,
} from "../flatten-rows";
import {
  brokenLabels,
  withAccountText,
} from "../../../common/__tests__/fixtures/account-text";
import { closeDatesOf } from "../../../common/account-close-dates";
import { closedAccountMark } from "../../../common/closed-account-mark";
import { en } from "../../../translations/en";

// w23-routine/345: a closed jar that still held $5.00 was listed under Assets
// with the same look as the live accounts beside it, while New Transaction no
// longer offered it. Executes the real AccountTable and AccountTableRow.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

// `opened` stands in for the rows the user expanded (the table's one state).
const reactWith = (opened: Record<string, boolean>) => ({
  Fragment: "Fragment",
  memo: (component: unknown) => component,
  useCallback: (fn: unknown) => fn,
  useEffect: () => undefined,
  useMemo: (fn: () => unknown) => fn(),
  useRef: (value: unknown) => ({ current: value }),
  useState: () => [opened, () => undefined],
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false),
  }),
});
const stub: any = new Proxy(function () {}, {
  get: (_target, key) => (key === "__esModule" ? true : stub),
  apply: () => stub,
});
const t = (key: string, params?: Record<string, unknown>) => {
  const text = (en as Record<string, unknown>)[key];
  return typeof text === "string"
    ? text.replace(/\{\{(\w+)\}\}/gu, (_, name) => String(params?.[name]))
    : key;
};

function load(
  stacked: boolean,
  opened: Record<string, boolean> = {},
): Record<string, any> {
  const react = reactWith(opened);
  // A stacked row's name is the Text `AccountText` draws, rendered in place.
  const accountText = withAccountText(react.createElement);
  react.createElement = accountText.createElement;
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "account-table.tsx"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const modules: Record<string, unknown> = {
    react,
    "@apollo/client": { useReactiveVar: () => null },
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      View: "View",
      TouchableOpacity: "TouchableOpacity",
      FlatList: "FlatList",
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "@/common/hooks/use-theme-style": { useThemeStyle: (fn: any) => fn(stub) },
    "@/common/theme": new Proxy(
      {
        useTheme: () => ({ colorTheme: stub }),
        prefersStackedLayout: () => stacked,
      },
      { get: (target: any, key) => (key in target ? target[key] : stub) },
    ),
    "@/common/theme/spacing": { iconActionSize: 44 },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t, locale: "en" }),
    },
    "@/common/number-utils": {
      formatSignedMoneyWithCurrency: (value: number) => `$${value.toFixed(2)}`,
    },
    "@/common/valuation": { balanceNotes: () => [] },
    "@/components/account-text": accountText.module,
    "@/common/bidi": { isolateAccountPath: (name: string) => name },
    "./flatten-rows": {
      categoryRowLabel,
      flattenRows,
      revealAccountOverrides,
      rowDisclosure,
    },
    "@/common/rtl": {
      LEADING_TEXT_ALIGN: "left",
      directionalIcon: (n: string) => n,
    },
  };
  vm.runInNewContext(
    `${source}\nexports.AccountTableRow = AccountTableRow;\nexports.AccountTable = AccountTable;`,
    {
      exports,
      React: react,
      require: (id: string) => (id in modules ? modules[id] : stub),
    },
  );
  return exports;
}

const texts = (node: unknown): string[] => {
  if (typeof node === "string") return [node];
  if (!node || typeof node !== "object") return [];
  return ((node as Node).children ?? []).flatMap(texts);
};

// The repro's Assets: Bank with Checking and Savings, Cash, and the closed jar.
const categories = [
  {
    key: "assets",
    account: "Assets",
    value: 17251.76,
    children: [
      {
        account: "Assets:Bank",
        name: "Bank",
        value: 17197.01,
        children: [
          {
            account: "Assets:Bank:Checking",
            name: "Checking",
            value: 12197.01,
            children: [],
          },
          {
            account: "Assets:Bank:Savings",
            name: "Savings",
            value: 5000,
            children: [],
          },
        ],
      },
      { account: "Assets:Cash", name: "Cash", value: 49.75, children: [] },
      {
        account: "Assets:Qa20261210Jar",
        name: "Qa20261210Jar",
        value: 5,
        children: [],
      },
    ],
  },
];
const closeDates = closeDatesOf([
  { account: "Assets:Bank:Checking", closedAt: null },
  { account: "Assets:Bank:Savings", closedAt: null },
  { account: "Assets:Cash", closedAt: null },
  { account: "Assets:Qa20261210Jar", closedAt: "2026-09-01" },
]);
const closedMarkOf = (account: string) =>
  closedAccountMark(account, "2026-12-10", closeDates, t, "en");

/** Each listed row's account and the mark the table hands it. */
function tableMarks(): Map<string, string | null | undefined> {
  const { AccountTable } = load(false);
  const list = AccountTable({
    categories,
    currency: "USD",
    closedMarkOf,
    refreshing: false,
    onRefresh: () => undefined,
    onPressAccount: () => undefined,
  });
  const marks = new Map<string, string | null | undefined>();
  for (const item of list.props.data) {
    marks.set(item.key, list.props.renderItem({ item }).props.closedMark);
  }
  return marks;
}

describe("the Accounts table's closed mark", () => {
  it("marks the closed account with a balance and none of its open siblings", () => {
    const marks = tableMarks();
    expect(marks.get("Assets:Qa20261210Jar")).toBe("Closed · Sep 1, 2026");
    for (const open of [
      "assets",
      "Assets:Bank",
      "Assets:Bank:Checking",
      "Assets:Bank:Savings",
      "Assets:Cash",
    ]) {
      expect([open, marks.get(open) ?? null]).toEqual([open, null]);
    }
  });

  it("never marks a parent's own-postings row, which carries the parent's account", () => {
    const { AccountTable } = load(false, { "Assets:Old": true });
    const list = AccountTable({
      categories: [
        {
          key: "assets",
          account: "Assets",
          value: 10,
          children: [
            {
              account: "Assets:Old",
              name: "Old",
              value: 10,
              children: [
                {
                  account: "Assets:Old",
                  name: "Old",
                  own: true,
                  value: 4,
                  children: [],
                },
                {
                  account: "Assets:Old:Sub",
                  name: "Sub",
                  value: 6,
                  children: [],
                },
              ],
            },
          ],
        },
      ],
      currency: "USD",
      closedMarkOf: () => "Closed · Sep 1, 2026",
      refreshing: false,
      onRefresh: () => undefined,
      onPressAccount: () => undefined,
    });
    const mark = (own: boolean) =>
      list.props.renderItem({
        item: list.props.data.find(
          (row: { account: string; own?: true }) =>
            row.account === "Assets:Old" && Boolean(row.own) === own,
        ),
      }).props.closedMark;
    expect(mark(false)).toBe("Closed · Sep 1, 2026");
    expect(mark(true)).toBe(null);
  });

  for (const stacked of [false, true]) {
    it(`shows it under the name and reads it out (${stacked ? "stacked" : "one line"})`, () => {
      const { AccountTableRow } = load(stacked);
      const row = (account: string, closedMark?: string | null) =>
        AccountTableRow({
          row: {
            key: account,
            account,
            label: account.split(":").pop(),
            category: "assets",
            value: 5,
            depth: 1,
            hasChildren: false,
            expanded: false,
            share: 0,
          },
          label: account.split(":").pop(),
          currency: "USD",
          closedMark,
          stacked,
          fontScale: 1,
          onToggle: () => undefined,
          onPressAccount: () => undefined,
        });
      const jar = row("Assets:Qa20261210Jar", "Closed · Sep 1, 2026");
      expect(texts(jar).includes("Closed · Sep 1, 2026")).toBe(true);
      expect(jar.props.accessibilityLabel).toBe(
        "Assets:Qa20261210Jar, Closed · Sep 1, 2026, $5.00",
      );
      // The mark follows the name, ahead of the balance.
      expect(texts(jar)).toEqual([
        "Qa20261210Jar",
        "Closed · Sep 1, 2026",
        "$5.00",
      ]);

      const cash = row("Assets:Cash", null);
      expect(texts(cash).some((text) => text.startsWith("Closed"))).toBe(false);
      expect(cash.props.accessibilityLabel).toBe("Assets:Cash, $5.00");
    });
  }
});

// w23-routine/414: a stacked row that expands but does not open has no label
// of its own, so iOS names it from its children; the name Text it draws with
// breaks reads the folded chain without them.
describe("a stacked Accounts row that only expands", () => {
  it("names itself from a name without the breaks", () => {
    const { AccountTableRow } = load(true);
    const row = AccountTableRow({
      row: {
        key: "Assets:Brokerage:Fidelity",
        account: "Assets:Brokerage:Fidelity",
        label: "Brokerage:Fidelity",
        category: "assets",
        value: 5,
        depth: 1,
        hasChildren: true,
        expanded: false,
        share: 0,
      },
      label: "Brokerage:Fidelity",
      currency: "USD",
      closedMark: null,
      stacked: true,
      fontScale: 2.143,
      onToggle: () => undefined,
    });
    expect(row.type).toBe("TouchableOpacity");
    expect(row.props.accessibilityLabel).toBe(undefined);
    expect(texts(row)[0]).toBe("Brokerage:​Fidelity");
    expect(brokenLabels(row)).toEqual([]);
  });
});
