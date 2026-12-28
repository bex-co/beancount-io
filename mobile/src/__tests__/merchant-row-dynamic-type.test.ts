import fs from "fs";
import path from "path";
import vm from "vm";
import { I18n } from "i18n-js";
import ts from "typescript";
import * as dynamicType from "../common/theme/dynamic-type";
import {
  gutter,
  rowMinHeight,
  rowPaddingVertical,
  space,
} from "../common/theme/spacing";
import { fontSizes, fontWeights } from "../common/theme/typography";
import { registerPluralizers } from "../common/plural";
import * as merchantRowText from "../screens/merchants-screen/merchant-row-text";
import { translationLocales } from "../translations/__tests__/locale-parity";

/**
 * A Merchants row shows its whole date in every language and keeps the name
 * readable beside it. The date had 42% of the row and one line, so at the
 * default text size "Overdue · Scheduled Jan 1, 2027" lost its date in every
 * language, and a long scheduled date beside the badge left no name at all
 * (w23-routine/476). At accessibility sizes "Next Aug 31, 2027" was cut to
 * "Next Aug 31, 20…" (w2/051).
 *
 * Executes the real MerchantRow with the real catalogs. The unit runner cannot
 * lay out text, so `layOut` hands the row the widths its texts have on the
 * iPhone 17e, as the device's own layout does.
 */
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

const TODAY = "2026-12-23";
const LONG_NAME = "Qa Harborview Apartments1";

let fontScale = 1;
let windowWidth = 390;
let locale = "en";
// One mounted row: state and refs persist across renders.
let slots: unknown[] = [];
let cursor = 0;
const slot = (initial: unknown) => {
  const index = cursor++;
  if (!(index in slots)) slots[index] = initial;
  return index;
};
const react = {
  useMemo: (fn: () => unknown) => fn(),
  useRef: (initial: unknown) => slots[slot({ current: initial })],
  useState: (initial: unknown) => {
    const index = slot(initial);
    return [slots[index], (next: unknown) => (slots[index] = next)];
  },
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false && child !== ""),
  }),
  Fragment: "Fragment",
};

const locales: string[] = ["en", ...translationLocales()];
const i18n = new I18n(
  Object.fromEntries(
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    locales.map((l) => [l, require(`../translations/${l}`)[l]]),
  ),
);
registerPluralizers(i18n, locales);

function load(): (props: Record<string, unknown>) => Node {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "screens",
        "merchants-screen",
        "merchant-row.tsx",
      ),
      "utf8",
    ),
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
      TouchableOpacity: "TouchableOpacity",
      useWindowDimensions: () => ({ fontScale, width: windowWidth }),
    },
    "@/common/theme": {
      fontSizes,
      fontWeights,
      gutter,
      prefersStackedLayout: dynamicType.prefersStackedLayout,
      relaxLineHeights: dynamicType.relaxLineHeights,
      rowMinHeight,
      rowPaddingVertical,
      space,
    },
    "@/common/hooks": { useThemeStyle: (fn: any) => fn({ error: "red" }) },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({
        t: (key: string, params?: Record<string, unknown>) =>
          i18n.t(key, { ...params, locale }),
        locale,
      }),
    },
    "@/common/hooks/use-today": { useToday: () => TODAY },
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left", letterSpacing: () => 0 },
    "@/components/account-type-icon": { AccountTypeIcon: "AccountTypeIcon" },
    "./merchant-row-text": merchantRowText,
  };
  vm.runInNewContext(source, {
    exports,
    React: react,
    require: (id: string) => modules[id],
  });
  return exports.MerchantRow;
}
const MerchantRow = load();

const render = (item: unknown): Node => {
  cursor = 0;
  return MerchantRow({ item, onPress() {}, primaryCurrency: "USD" });
};
const flat = (style: unknown): Record<string, any> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flat))
    : style && typeof style === "object"
      ? (style as Record<string, any>)
      : {};
const textOf = (node: Node): string =>
  node.children.filter((child) => typeof child === "string").join("");
/** The nodes from the row down to the Text that reads `text`. */
function pathTo(node: unknown, text: string): Node[] | null {
  if (!node || typeof node !== "object") return null;
  const element = node as Node;
  if (element.type === "Text" && textOf(element) === text) return [element];
  for (const child of element.children) {
    const found = pathTo(child, text);
    if (found) return [element, ...found];
  }
  return null;
}
/** The Text that reads `text`, and the view that lays it out. */
function find(row: Node, text: string) {
  const nodes = (pathTo(row, text) ?? []).filter((n) => n.type !== "Fragment");
  if (nodes.length < 2) throw new Error(`no Text reads "${text}"`);
  return { text: nodes[nodes.length - 1], parent: nodes[nodes.length - 2] };
}

const monthly = {
  cadence: "monthly",
  typicalAmountByCurrency: { USD: 900 },
  primaryCurrency: "USD",
  isApproximate: false,
  isOverdue: false,
  isLapsed: false,
  lastPaid: "2026-11-28",
  nextExpected: "2026-12-28",
};
/** The Recurring section's four states, as the note's ledger gave them. */
const STATES = {
  overdue: {
    ...monthly,
    nextExpected: "2026-12-01",
    isOverdue: true,
    scheduled: "2027-01-01",
  },
  due: { ...monthly, nextExpected: "2026-12-20" },
  next: monthly,
  lapsed: { ...monthly, isLapsed: true, lastPaid: "2026-06-15" },
};
const recurring = (detection: object, payee = "Qa Rent") => ({
  merchant: { payee, transactionCount: 4, lastDate: "2026-11-28" },
  resolved: { isRecurring: true, cadence: "monthly", detection },
  inRecurringSection: true,
});
/** An All merchants row of a recurring payee, last dated `lastDate`. */
const listed = (payee: string, lastDate: string) => ({
  merchant: { payee, transactionCount: 4, lastDate },
  resolved: { isRecurring: true, cadence: "monthly", detection: monthly },
  inRecurringSection: false,
});
const words = (item: unknown) =>
  merchantRowText.merchantRowText(
    item as never,
    ((key: string, params?: Record<string, unknown>) =>
      i18n.t(key, { ...params, locale })) as never,
    locale,
    TODAY,
    "USD",
  );

afterEach(() => {
  fontScale = 1;
  windowWidth = 390;
  locale = "en";
  slots = [];
});

describe("a Recurring row's date", () => {
  it("is never limited to a share of the row or to one line", () => {
    for (const language of locales) {
      locale = language;
      for (const detection of Object.values(STATES)) {
        const item = recurring(detection);
        const { trailingMeta, subtitle } = words(item);
        slots = [];
        const row = render(item);
        const { text, parent } = find(row, trailingMeta!);
        expect(text.props.numberOfLines).toBe(undefined);
        for (const node of pathTo(row, trailingMeta!)!) {
          expect(flat(node.props.style).maxWidth).toBe(undefined);
        }
        // It ends the cadence's line, and starts the next one when the two do
        // not fit side by side.
        expect(find(row, subtitle).parent).toBe(parent);
        const line = flat(parent.props.style);
        expect(line.flexDirection).toBe("row");
        expect(line.flexWrap).toBe("wrap");
        expect(line.justifyContent).toBe("space-between");
        expect(line.columnGap).toBe(8);
      }
    }
  });

  it("does not take the name's width, and neither does the amount", () => {
    const row = render(recurring(STATES.overdue, LONG_NAME));
    const { text: name, parent } = find(row, LONG_NAME);
    expect(find(row, "-$900.00").parent).toBe(parent);
    expect(pathTo(parent, words(recurring(STATES.overdue)).trailingMeta!)).toBe(
      null,
    );
    expect(name.props.numberOfLines).toBe(1);
    const style = flat(name.props.style);
    // The row's half less the 52 pt icon, of the 306 pt beside it.
    expect(style.flexBasis).toBe("42%");
    expect(style.flexGrow).toBe(1);
    expect(style.flexShrink).toBe(1);
    expect(flat(parent.props.style).flexWrap).toBe("wrap");
  });

  it("stays red when overdue", () => {
    const item = recurring(STATES.overdue);
    const { text } = find(render(item), words(item).trailingMeta!);
    expect(flat(text.props.style).color).toBe("red");
  });
});

// Widths on the iPhone 17e at the default text size: the badge, "Scheduled
// Jan 1, 2027" and the longest "28 <month> 2026". The names are 58 and 213 pt.
const WIDTHS: Record<string, [badge: number, scheduled: number, day: number]> =
  {
    bg: [105, 169, 85],
    ca: [88, 182, 127],
    de: [121, 151, 91],
    en: [87, 143, 84],
    es: [97, 196, 82],
    fa: [47, 174, 91],
    fr: [89, 130, 86],
    nl: [107, 141, 78],
    pt: [97, 206, 120],
    ru: [100, 207, 104],
    sk: [106, 163, 79],
    uk: [98, 191, 106],
    zh: [38, 145, 103],
  };
const NAMES: Record<string, number> = { "Qa Rent": 58, [LONG_NAME]: 213 };

/**
 * Lays the row out until it settles: the name shrinks, the badge and the date
 * do not, and the row hears the widths. `room` is what the icon leaves.
 */
function layOut(item: any, dateWidth: number) {
  const { payee } = item.merchant;
  const { lastDate, subtitle } = words(item);
  const badgeText = i18n.t("merchantsRecurringBadge", { locale });
  const room = windowWidth - 2 * gutter - 52;
  for (let pass = 0; pass < 5; pass++) {
    const before = JSON.stringify(slots[0]);
    const row = render(item);
    const date = find(row, lastDate);
    const name = find(row, payee);
    const badge = find(row, badgeText).parent;
    const besideName = date.parent === row;
    const line = room - (besideName ? dateWidth * fontScale + space.sm : 0);
    const badgeWidth = Math.min(line, WIDTHS[locale][0] * fontScale);
    const nameWidth = Math.max(
      0,
      Math.min(NAMES[payee] * fontScale, line - badgeWidth - space.xs),
    );
    for (const [node, width] of [
      [name.text, nameWidth],
      [badge, badgeWidth],
      [name.parent, line],
    ] as const) {
      node.props.onLayout?.({ nativeEvent: { layout: { width } } });
    }
    if (JSON.stringify(slots[0]) === before) {
      expect(date.text.props.numberOfLines).toBe(undefined);
      expect(name.text.props.numberOfLines).toBe(1);
      if (!besideName) {
        expect(find(row, subtitle).parent).toBe(date.parent);
        expect(flat(date.parent.props.style).flexWrap).toBe("wrap");
      }
      return { besideName, nameWidth, badgeWidth };
    }
  }
  throw new Error("the row never settles");
}

describe("an All merchants row's date beside the name and its badge", () => {
  it("moves beside the count where it would cut a short name", () => {
    const beside: string[] = [];
    for (const language of locales) {
      locale = language;
      slots = [];
      const [badge, scheduled] = WIDTHS[language];
      const row = layOut(listed("Qa Rent", "2027-01-01"), scheduled);
      expect([language, row.nameWidth]).toEqual([language, 58]);
      expect([language, row.badgeWidth]).toEqual([language, badge]);
      if (row.besideName) beside.push(language);
    }
    // These have room for it, and look as they did.
    expect(beside.sort()).toEqual(["en", "fa", "fr", "zh"]);
  });

  it("leaves a long name at least nine characters", () => {
    for (const language of locales) {
      locale = language;
      slots = [];
      const row = layOut(listed(LONG_NAME, "2027-01-01"), WIDTHS[language][1]);
      expect([language, row.nameWidth >= 72]).toEqual([language, true]);
    }
  });

  it("keeps its place when it is a plain date, whatever the name", () => {
    for (const language of locales) {
      locale = language;
      for (const payee of Object.keys(NAMES)) {
        slots = [];
        const row = layOut(listed(payee, "2026-11-28"), WIDTHS[language][2]);
        expect([language, payee, row.besideName]).toEqual([
          language,
          payee,
          true,
        ]);
      }
    }
  });

  it("is placed again when the text size or the screen's width changes", () => {
    locale = "de";
    const item = listed("Qa Rent", "2026-11-28");
    const day = WIDTHS.de[2];
    expect(layOut(item, day).besideName).toBe(true);
    fontScale = 1.353;
    expect(layOut(item, day).besideName).toBe(false);
    windowWidth = 700;
    expect(layOut(item, day).besideName).toBe(true);
    windowWidth = 390;
    expect(layOut(item, day).besideName).toBe(false);
    fontScale = 1;
    expect(layOut(item, day).besideName).toBe(true);
  });
});

describe("MerchantRow at accessibility text sizes", () => {
  it("puts the amount and the date under the name, and lets each wrap", () => {
    for (const item of [
      recurring(STATES.next),
      recurring(STATES.overdue),
      listed("Qa Rent", "2027-01-01"),
    ]) {
      slots = [];
      fontScale = 1.353;
      expect(flat(render(item).props.style).flexDirection).toBe("row");
      fontScale = 1.786;
      const row = render(item);
      expect(flat(row.props.style).flexDirection).toBe("column");
      const { lastDate, trailingMeta, trailingAmount } = words(item);
      const shown = item.inRecurringSection
        ? [trailingAmount!, trailingMeta!]
        : [lastDate];
      for (const text of shown) {
        const found = find(row, text);
        expect(found.text.props.numberOfLines).toBe(undefined);
        expect(flat(found.parent.props.style).alignItems).toBe("flex-start");
        expect(row.children[0]).not.toBe(found.parent);
      }
      expect(find(row, "Qa Rent").text.props.numberOfLines).toBe(undefined);
    }
  });
});
