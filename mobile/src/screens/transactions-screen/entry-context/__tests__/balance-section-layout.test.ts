import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import {
  brokenLabels,
  withAccountText,
} from "../../../../common/__tests__/fixtures/account-text";
import * as bidi from "../../../../common/bidi";
import * as dynamicType from "../../../../common/theme/dynamic-type";
import * as formatEntryBalances from "../format-entry-balances";
import { stacksBalanceRow } from "../format-entry-balances";

/**
 * Static guardrail: an account name in Entry Context's balance rows wraps at
 * its colons, never inside a word ("Checkin" / "g", w4/058), onto up to three
 * lines, and loses its head, never its leaf. One middle-ellipsized line read
 * "Assets:B…:Checking" at AX2 and "Expenses:Ente…ment:Streaming" at the
 * default size, and two accounts differing in a middle segment read the same
 * (w23-routine/411).
 */
describe("Entry Context balance rows", () => {
  it("wraps the account name at its colons onto up to three lines", () => {
    const source = fs.readFileSync(
      path.join(__dirname, "..", "balance-section.tsx"),
      "utf8",
    );
    const start = source.indexOf("style={styles.balanceAccount}");
    expect(start === -1).toBe(false);
    const account = source.slice(
      source.lastIndexOf("<AccountText", start),
      source.indexOf("/>", start),
    );
    expect(account.includes("numberOfLines={3}")).toBe(true);
    expect(account.includes('ellipsizeMode="head"')).toBe(true);
    expect(account.includes('"middle"')).toBe(false);
    expect(account.includes("account={balance.account}")).toBe(true);
    expect(account.includes("format={isolateAccountPath}")).toBe(true);
  });

  // w21/684: beside the amounts, the account read "Asset…king" at AX2.
  it("stacks the amounts under the account at large text sizes", () => {
    const source = fs
      .readFileSync(path.join(__dirname, "..", "balance-section.tsx"), "utf8")
      .replace(/\s+/g, "");
    expect(
      source.includes("conststacked=prefersStackedLayout(fontScale);"),
    ).toBe(true);
    expect(source.includes("rowStacked&&styles.balanceRowStacked")).toBe(true);
    expect(source.includes("rowStacked&&styles.balanceAmountsStacked")).toBe(
      true,
    );
    expect(source.includes('balanceRowStacked:{flexDirection:"column"')).toBe(
      true,
    );
  });
});

// w21/863: a lot string took the whole row and the account name was dropped.
describe("a balance row holding a lot", () => {
  it("stacks, at the default text size too", () => {
    expect(
      stacksBalanceRow(["4.0000 QAETF {101.2500 USD, 2026-10-21}"], false),
    ).toBe(true);
    expect(stacksBalanceRow(["4910.00 USD", "3 HOOL {10 USD}"], false)).toBe(
      true,
    );
  });

  it("stays beside the account for plain amounts, and stacks at large text", () => {
    expect(stacksBalanceRow(["4910.00 USD"], false)).toBe(false);
    expect(stacksBalanceRow(["4910.00 USD"], true)).toBe(true);
  });

  it("is what the row's layout reads", () => {
    const source = fs
      .readFileSync(path.join(__dirname, "..", "balance-section.tsx"), "utf8")
      .replace(/\s+/g, "");
    expect(
      source.includes(
        "constrowStacked=stacksBalanceRow(balance.amounts,stacked);",
      ),
    ).toBe(true);
    expect(source.includes("rowStacked&&styles.balanceRowStacked")).toBe(true);
  });
});

// Executes the real BalanceSection and inspects what each row draws.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

let fontScale = 1;
const accountText = withAccountText(
  (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false && child !== ""),
  }),
);
const react = {
  Fragment: "Fragment",
  createElement: accountText.createElement,
};

function load(): (props: Record<string, unknown>) => Node | null {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "balance-section.tsx"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
      Text: "Text",
      View: "View",
      useWindowDimensions: () => ({ fontScale }),
    },
    "@/components/account-text": accountText.module,
    "@/common/bidi": bidi,
    "@/common/hooks": { useThemeStyle: (fn: any) => fn({}) },
    "@/common/theme": {
      fonts: { mono: "mono" },
      fontSizes: { xs: 12, sm: 13 },
      fontWeights: { medium: "500" },
    },
    "@/common/theme/dynamic-type": dynamicType,
    "@/components/amount-text": { AmountText: "AmountText" },
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
    "./format-entry-balances": formatEntryBalances,
  };
  vm.runInNewContext(source, {
    exports,
    React: react,
    require: (id: string) => modules[id],
  });
  return exports.BalanceSection;
}

function findAll(node: unknown, match: (node: Node) => boolean): Node[] {
  if (!node || typeof node !== "object") return [];
  const element = node as Node;
  return (match(element) ? [element] : []).concat(
    ...element.children.map((child) => findAll(child, match)),
  );
}

const BalanceSection = load();

// w23-routine/411: Balances After read "Expenses:Ente…ment:Streaming" at the
// default size and "Expenses…Streaming" at AX2, where Money flow above showed
// the account whole.
describe("a balance row's account", () => {
  const accounts = (scale: number) => {
    fontScale = scale;
    const section = BalanceSection({
      title: "Balances After",
      balances: [
        { account: "Expenses:Entertainment:Streaming", amounts: ["15.49 USD"] },
        { account: "Assets:Bank:Checking", amounts: ["-15.49 USD"] },
      ],
    });
    return findAll(
      section,
      (node) =>
        node.type === "Text" && String(node.props.key).startsWith("account-"),
    );
  };

  it("wraps at its colons onto up to three lines, losing only its head", () => {
    const ZWSP = String.fromCharCode(0x200b);
    for (const scale of [1, 2.143]) {
      const texts = accounts(scale);
      expect(texts.map((text) => text.children)).toEqual([
        [["Expenses:", "Entertainment:", "Streaming"].join(ZWSP)],
        [["Assets:", "Bank:", "Checking"].join(ZWSP)],
      ]);
      for (const text of texts) {
        expect(text.props.numberOfLines).toBe(3);
        expect(text.props.ellipsizeMode).toBe("head");
        expect(text.props.key).toBe(`account-${scale}`);
      }
    }
  });
});

// w23-routine/414: Balances Before's first row was a StaticText labelled
// "Expenses:<U+200B>Food:<U+200B>Groceries", its amount a stop of its own, while
// Money flow's posting row above read "To: Expenses:Food:Groceries, +$23.50".
describe("a balance row read by VoiceOver", () => {
  const section = () =>
    BalanceSection({
      title: "Balances Before",
      balances: [
        { account: "Expenses:Food:Groceries", amounts: ["277.75 USD"] },
        { account: "Assets:Cash", amounts: ["4910.00 USD", "3 HOOL {10 USD}"] },
      ],
    });

  it("is one stop, the plain account then its amounts", () => {
    const rows = findAll(section(), (node) => node.props.accessible === true);
    expect(rows.map((row) => row.props.accessibilityLabel)).toEqual([
      "Expenses:Food:Groceries, 277.75 USD",
      "Assets:Cash, 4910.00 USD, 3 HOOL {10 USD}",
    ]);
  });

  it("gets no zero-width break anywhere, while the account still draws them", () => {
    expect(brokenLabels(section())).toEqual([]);
    const [account] = findAll(
      section(),
      (node) =>
        node.type === "Text" && String(node.props.key).startsWith("account-"),
    );
    expect(account.props.accessibilityLabel).toBe("Expenses:Food:Groceries");
    expect(String(account.children[0]).includes("​")).toBe(true);
  });
});
