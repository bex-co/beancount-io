import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as dynamicType from "../../../common/theme/dynamic-type";
import * as numberLocale from "../../../common/number-locale";

// Executes the real ValuationSheet and inspects its accessibility tree. The
// full-screen backdrop was an accessible button named "Done", and an
// accessible parent is one element on iOS: the heading, the holdings and the
// footer action inside it were unreachable.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

let fontScale = 1;
let locale = "en";
let guest: { requestSignIn: () => void } | null = null;

const react = {
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false),
  }),
};

// `real` swaps stubbed modules for the real ones, for figures as the app
// formats them.
function load(
  real: Record<string, unknown> = {},
): (props: Record<string, unknown>) => Node | null {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "index.tsx"), "utf8"),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const modules: Record<string, unknown> = {
    "react-native": {
      Modal: "Modal",
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      Text: "Text",
      View: "View",
      StyleSheet: { create: (styles: unknown) => styles },
      useWindowDimensions: () => ({ fontScale }),
    },
    "@/common/theme/dynamic-type": dynamicType,
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
    "expo-web-browser": { openBrowserAsync: () => undefined },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native-safe-area-context": {
      useSafeAreaInsets: () => ({ bottom: 34 }),
    },
    "@/common/theme": {
      headerActionMaxFontSizeMultiplier: 1.4,
      useTheme: () => ({ colorTheme: {} }),
    },
    "@/common/hooks/use-theme-style": { useThemeStyle: (fn: any) => fn({}) },
    "@/common/hooks/use-close-on-link": { useCloseOnLink: () => undefined },
    // reduce-motion.test.ts covers the sheet's presentation.
    "@/common/hooks/use-reduce-motion": { useReduceMotion: () => false },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key, locale }),
    },
    "@/common/date-format": { formatLedgerDateShort: (date: string) => date },
    "@/common/number-locale": numberLocale,
    "@/common/balance-display": {
      formatHolding: (holding: { number: number; currency: string }) =>
        `${holding.number} ${holding.currency}`,
    },
    "@/common/valuation": {
      stalePrices: (valuation: { priced: { stale: boolean }[] }) =>
        valuation.priced.filter((holding) => holding.stale),
    },
    "@/common/app-links/build-ledger-url": { buildLedgerUrl: () => "" },
    "@/common/vars/server-url": { getServerUrl: () => "" },
    "@/components/button": { Button: "Button" },
    "@/common/guest/guest-context": { useGuest: () => guest },
    "@/common/content-column": { sheetColumn: {} },
    ...real,
  };
  vm.runInNewContext(source, {
    exports,
    React: react,
    require: (id: string) => modules[id],
  });
  return exports.ValuationSheet;
}

function findAll(node: unknown, match: (node: Node) => boolean): Node[] {
  if (!node || typeof node !== "object") return [];
  const element = node as Node;
  return (match(element) ? [element] : []).concat(
    ...element.children.map((child) => findAll(child, match)),
  );
}

const ValuationSheet = load();
const holding = (currency: string, stale: boolean) => ({
  number: 10,
  currency,
  stale,
  managed: false,
  priceDate: "2026-09-01",
});

describe("ValuationSheet accessibility", () => {
  let closes = 0;
  const modal = ValuationSheet({
    valuation: {
      priced: [holding("NWRB", true), holding("VBMPX", false)],
      atCostNoPrice: [holding("RGAGX", false)],
      notInTotal: [],
    },
    ledgerId: "open_ledger/stock-example",
    canWrite: true,
    onClose: () => (closes += 1),
  })!;
  const [overlay] = modal.children as Node[];
  const [backdrop, sheet] = overlay.children as Node[];

  it("keeps the backdrop a touch target beside the sheet, not around it", () => {
    // Around the sheet it grouped it for VoiceOver and, as a touch responder,
    // kept the holdings from scrolling at large text sizes.
    expect(backdrop.type).toBe("Pressable");
    expect(backdrop.children.length).toBe(0);
    expect(sheet.type).toBe("View");
    expect(backdrop.props.accessible).toBe(false);
    expect(backdrop.props.accessibilityLabel).toBe(undefined);
    expect(backdrop.props.accessibilityRole).toBe(undefined);
    backdrop.props.onPress();
    expect(closes).toBe(1);
  });

  it("scopes assistive tech to the sheet and lets the escape gesture close it", () => {
    expect(sheet.props.accessibilityViewIsModal).toBe(true);
    expect(sheet.props.onPress).toBe(undefined);
    sheet.props.onAccessibilityEscape();
    expect(closes).toBe(2);
  });

  it("exposes the heading, Done, every holding and the footer action", () => {
    expect(
      findAll(sheet, (node) => node.props.accessibilityRole === "header")
        .length,
    ).toBe(1);
    const done = findAll(
      sheet,
      (node) =>
        node.props.accessibilityRole === "button" &&
        node.props.accessibilityLabel === "done",
    );
    expect(done.length).toBe(1);
    const rows = findAll(sheet, (node) => node.props.accessible === true).map(
      (node) => node.props.accessibilityLabel,
    );
    expect(rows.length).toBe(3);
    expect(rows[0].includes("NWRB")).toBe(true);
    expect(rows[0].includes("valuationNotUpdated")).toBe(true);
    expect(findAll(sheet, (node) => node.type === "Button").length).toBe(1);
  });
});

describe("ValuationSheet rows at enlarged text", () => {
  const flat = (style: unknown): Record<string, unknown> =>
    Array.isArray(style)
      ? Object.assign({}, ...style.map(flat))
      : style && typeof style === "object"
        ? (style as Record<string, unknown>)
        : {};
  const rows = () =>
    findAll(
      ValuationSheet({
        valuation: {
          priced: [holding("NWRB", true), holding("VERYLONGCOMMODITY", false)],
          atCostNoPrice: [holding("RGAGX", false)],
          notInTotal: [holding("VACHR", false)],
        },
        ledgerId: "open_ledger/stock-example",
        canWrite: true,
        onClose() {},
      }),
      (node) => node.props.accessible === true,
    );

  afterEach(() => {
    fontScale = 1;
  });

  it("keeps holding and detail side by side at ordinary sizes", () => {
    for (const scale of [1, 1.235]) {
      fontScale = scale;
      for (const row of rows()) {
        expect(flat(row.props.style).flexDirection).toBe("row");
        expect(flat((row.children[0] as Node).props.style).flex).toBe(1);
      }
    }
  });

  it("stacks every row so the holding keeps its width at accessibility sizes", () => {
    fontScale = 3.12;
    const stacked = rows();
    expect(stacked.length).toBe(4);
    for (const row of stacked) {
      const [name, detail] = row.children as Node[];
      expect(flat(row.props.style).flexDirection).toBe("column");
      // flex: 1 has a zero basis; beside a 346-point date it measured 0 wide.
      expect(flat(name.props.style).flex).toBe(0);
      expect(flat(detail.props.style).alignItems).toBe("flex-start");
    }
    expect(stacked[0].props.accessibilityLabel.includes("NWRB")).toBe(true);
  });
});

// w23-routine/390: Persian's zero `۰` is a dot at mid height, so the middle
// dot beside a live price's date read as one.
describe("ValuationSheet row details", () => {
  const details = () =>
    findAll(
      ValuationSheet({
        valuation: {
          priced: [{ ...holding("BTC", false), managed: true }],
          atCostNoPrice: [holding("RGAGX", false)],
          notInTotal: [],
        },
        ledgerId: "open_ledger/example",
        canWrite: true,
        onClose() {},
      }),
      (node) => node.type === "Text",
    )
      .map((node) => node.children.join(""))
      .filter((text) => /^valuation(LivePrice|NoPrice)/.test(text));

  afterEach(() => {
    locale = "en";
  });

  it("joins a detail's parts with the middle dot in English", () => {
    expect(details()).toEqual([
      "valuationLivePrice · 2026-09-01",
      "valuationNoPrice · valuationAtCostTag",
    ]);
  });

  it("joins them with the Persian comma in Persian", () => {
    locale = "fa";
    expect(details()).toEqual([
      "valuationLivePrice، 2026-09-01",
      "valuationNoPrice، valuationAtCostTag",
    ]);
  });
});

describe("ValuationSheet footer action", () => {
  // A read-only reader was offered "Update prices on the web", which opened a
  // page that cannot update this ledger's prices (w0/031).
  const footer = (canWrite: boolean) => {
    let closes = 0;
    const tree = ValuationSheet({
      valuation: {
        priced: [holding("NWRB", true)],
        atCostNoPrice: [],
        notInTotal: [],
      },
      ledgerId: "open_ledger/example",
      canWrite,
      onClose: () => (closes += 1),
    })!;
    const buttons = findAll(tree, (node) => node.type === "Button");
    return { buttons, closes: () => closes };
  };

  afterEach(() => {
    guest = null;
  });

  it("offers the price update to a reader who can write the ledger", () => {
    const { buttons } = footer(true);
    expect(buttons.length).toBe(1);
    expect(buttons[0].children).toEqual(["updatePricesOnWeb"]);
  });

  it("offers no action to a signed-in reader who cannot write the ledger", () => {
    const { buttons } = footer(false);
    expect(buttons.length).toBe(0);
  });

  it("keeps the holdings visible to a read-only reader", () => {
    const tree = ValuationSheet({
      valuation: {
        priced: [holding("NWRB", true), holding("VBMPX", false)],
        atCostNoPrice: [],
        notInTotal: [holding("VACHR", false)],
      },
      ledgerId: "open_ledger/example",
      canWrite: false,
      onClose() {},
    })!;
    expect(findAll(tree, (node) => node.props.accessible === true).length).toBe(
      3,
    );
  });

  // w21/633: a guest was shown "Sign In" where an owner sees "Update prices on the
  // web", but signing in does not let them update an example's prices.
  it("offers a guest no action, whatever the write access", () => {
    guest = { requestSignIn: () => undefined };
    for (const canWrite of [false, true]) {
      expect(footer(canWrite).buttons.length).toBe(0);
    }
  });
});

// w21/742: account detail's "1 not in total" now opens the sheet. A cash
// balance with an EUR leg values nothing; the sheet still lists the EUR.
describe("ValuationSheet for a balance that only leaves holdings out", () => {
  it("lists each holding left out of the total", () => {
    const tree = ValuationSheet({
      valuation: {
        priced: [],
        atCostNoPrice: [],
        notInTotal: [{ currency: "EUR", number: 500, scale: 2 }],
      },
      ledgerId: "open_ledger/example",
      canWrite: false,
      onClose() {},
    });
    const rows = findAll(tree, (node) => node.props.accessible === true).map(
      (node) => node.props.accessibilityLabel as string,
    );
    expect(rows.length).toBe(1);
    expect(rows[0].includes("500 EUR")).toBe(true);
    expect(rows[0].includes("valuationNotInTotalTag")).toBe(true);
  });
});

// w23-routine/248: a commodity held in two cost currencies renders two
// disambiguated rows with distinct keys while single-cost-currency rows stay clean.
describe("ValuationSheet with mixed-cost lots (w23-routine/248)", () => {
  it("labels repeated commodities by cost currency and leaves single-cost rows clean", () => {
    const tree = ValuationSheet({
      valuation: {
        priced: [
          {
            currency: "VTI",
            costCurrency: "USD",
            number: 4,
            scale: 0,
            priceDate: "2026-10-21",
            stale: true,
            managed: false,
          },
          {
            currency: "BTC",
            costCurrency: "USD",
            number: 1,
            scale: 0,
            priceDate: "2026-12-05",
            stale: false,
            managed: false,
          },
        ],
        atCostNoPrice: [
          { currency: "QAMIRROR", costCurrency: "EUR", number: 1, scale: 0 },
          { currency: "VTI", costCurrency: "EUR", number: 27, scale: 0 },
          { currency: "VEUR", costCurrency: "EUR", number: 10, scale: 0 },
        ],
        notInTotal: [{ currency: "EUR", number: 50, scale: 2 }],
      },
      ledgerId: "open_ledger/example",
      canWrite: true,
      onClose() {},
    });
    const rows = findAll(tree, (node) => node.props.accessible === true);
    const texts = rows.map(
      (row) => ((row.children[0] as Node).children[0] as string) ?? "",
    );
    expect(texts).toEqual([
      "4 VTI {USD}",
      "1 BTC",
      "1 QAMIRROR",
      "27 VTI {EUR}",
      "10 VEUR",
      "50 EUR",
    ]);
    expect(rows[0].props.accessibilityLabel.startsWith("4 VTI {USD}, ")).toBe(
      true,
    );
    expect(rows[3].props.accessibilityLabel.startsWith("27 VTI {EUR}, ")).toBe(
      true,
    );
    expect(rows[2].props.accessibilityLabel.startsWith("1 QAMIRROR, ")).toBe(
      true,
    );
    expect(new Set(rows.map((row) => row.props.key)).size).toBe(rows.length);
  });

  it("keeps keys distinct when two lots of the same commodity share the same detail", () => {
    const tree = ValuationSheet({
      valuation: {
        priced: [],
        atCostNoPrice: [
          { currency: "VTI", costCurrency: "EUR", number: 27, scale: 0 },
          { currency: "VTI", costCurrency: "GBP", number: 3, scale: 0 },
        ],
        notInTotal: [{ currency: "VTI", number: 1, scale: 0 }],
      },
      ledgerId: "open_ledger/example",
      canWrite: false,
      onClose() {},
    });
    const rows = findAll(tree, (node) => node.props.accessible === true);
    const keys = rows.map((row) => row.props.key as string);
    expect(new Set(keys).size).toBe(3);
    const texts = rows.map(
      (row) => ((row.children[0] as Node).children[0] as string) ?? "",
    );
    expect(texts).toEqual(["27 VTI {EUR}", "3 VTI {GBP}", "1 VTI"]);
  });
});

// w23-routine/396: euros left out of the total read "50 EUR" where
// Transactions reads "50.00 EUR". Only a holding the total left out can be
// money in another currency; a priced or at-cost lot is held at cost, and
// keeps its recorded digits whatever its ticker spells (NOK, BND).
describe("ValuationSheet holdings with the real formatter", () => {
  it("pads money left out of the total, not a lot held at cost", () => {
    const RealSheet = load({
      "@/common/balance-display": require("../../../common/balance-display"),
    });
    const tree = RealSheet({
      valuation: {
        priced: [{ ...holding("NOK", false), scale: 0 }],
        atCostNoPrice: [{ currency: "BND", number: 5, scale: 0 }],
        notInTotal: [
          { currency: "EUR", number: 50, scale: 0 },
          { currency: "VACHR", number: -13, scale: 0 },
        ],
      },
      ledgerId: "open_ledger/example",
      canWrite: false,
      onClose() {},
    });
    const texts = findAll(tree, (node) => node.props.accessible === true).map(
      (row) => ((row.children[0] as Node).children[0] as string) ?? "",
    );
    expect(texts).toEqual(["10 NOK", "5 BND", "50.00 EUR", "-13 VACHR"]);
  });
});
