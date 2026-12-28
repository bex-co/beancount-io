import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import { I18n } from "i18n-js";
import { registerPluralizers } from "../../../common/plural";
import { setNumberLocale } from "../../../common/number-locale";
import { de } from "../../../translations/de";
import { en } from "../../../translations/en";
import { fa } from "../../../translations/fa";
import { translationLocales } from "../../../translations/__tests__/locale-parity";
import * as merchantRowText from "../merchant-row-text";
import type { MerchantListItem } from "../selectors/merchant-sections";

/**
 * w23-routine/395: a recurring row showing "~-$5.00" was labelled
 * "…, ~-$5.00, …", and VoiceOver read the "~" as "tilde" or not at all, so the
 * listener never heard that the amount varies. Renders the real MerchantRow
 * with the real catalogs and reads the label it hands VoiceOver.
 */
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

const react = {
  useMemo: (fn: () => unknown) => fn(),
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => [initial, () => undefined],
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children
      .flat()
      .filter((child) => child != null && child !== false && child !== ""),
  }),
  Fragment: "Fragment",
};

const i18n = new I18n({ en, de, fa });
registerPluralizers(i18n, ["en", "de", "fa"]);
let locale = "en";

function load(): (props: Record<string, unknown>) => Node {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "merchant-row.tsx"), "utf8"),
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
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "@/common/theme": {
      fontSizes: {},
      fontWeights: {},
      gutter: 16,
      prefersStackedLayout: () => false,
      relaxLineHeights: (styles: unknown) => styles,
      rowMinHeight: 44,
      rowPaddingVertical: 12,
      space: {},
    },
    "@/common/hooks": { useThemeStyle: (fn: any) => fn({}) },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({
        t: (key: string, params?: Record<string, unknown>) =>
          i18n.t(key, { ...params, locale }),
        locale,
      }),
    },
    "@/common/hooks/use-today": { useToday: () => "2026-12-12" },
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left", letterSpacing: () => 0 },
    "@/components/account-type-icon": { AccountTypeIcon: "AccountTypeIcon" },
    // The real one: the label under test is built there.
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

/** Every Text the row draws, in order. */
function shownTexts(node: unknown): string[] {
  if (!node || typeof node !== "object") return [];
  const element = node as Node;
  const own =
    element.type === "Text"
      ? [element.children.filter((c) => typeof c === "string").join("")]
      : [];
  return own.concat(...element.children.map(shownTexts));
}

/** The QA run's payee: about $5.00 every two weeks, next on Dec 20. */
const bill = (isApproximate: boolean) =>
  ({
    merchant: { payee: "Duo", transactionCount: 3, lastDate: "2026-12-05" },
    resolved: {
      isRecurring: true,
      cadence: "biweekly",
      detection: {
        cadence: "biweekly",
        typicalAmountByCurrency: { USD: 5 },
        primaryCurrency: "USD",
        isApproximate,
        nextExpected: "2026-12-20",
        isOverdue: false,
        isLapsed: false,
        lastPaid: "2026-12-05",
      },
    },
    inRecurringSection: true,
  }) as unknown as MerchantListItem;

/** The row in `language`: its label and the amount it draws. */
function render(language: string, isApproximate: boolean) {
  locale = language;
  setNumberLocale(language);
  try {
    const row = MerchantRow({
      item: bill(isApproximate),
      onPress: () => undefined,
      primaryCurrency: "USD",
    });
    // Payee, amount, cadence, next date.
    const shown = shownTexts(row);
    expect(shown.length).toBe(4);
    return {
      label: row.props.accessibilityLabel as string,
      amount: shown[1],
    };
  } finally {
    locale = "en";
    setNumberLocale("en");
  }
}

describe("a Merchants row's approximate typical amount, as VoiceOver hears it", () => {
  it("says 'about' in English, and the row still shows '~'", () => {
    const { label, amount } = render("en", true);
    expect(amount).toBe("~-$5.00");
    expect(label).toBe(
      "Duo, 3 transactions, Recurring, Every 2 weeks, about -$5.00, Next Dec 20, 2026",
    );
  });

  it("says it in German", () => {
    const { label, amount } = render("de", true);
    expect(amount).toBe("~-5,00 $");
    expect(label).toBe(
      "Duo, 3 Transaktionen, Wiederkehrend, Alle 2 Wochen, etwa -5,00 $, Nächste 20. Dez. 2026",
    );
  });

  it("says it in Persian, with the amount in Persian digits", () => {
    const { label, amount } = render("fa", true);
    expect(amount).toBe("~-$۵٫۰۰");
    expect(label.includes(", حدود -$۵٫۰۰, ")).toBe(true);
    expect(label.includes("~")).toBe(false);
  });

  it("reads an exact amount as the amount alone, in each language", () => {
    for (const [language, approximate] of [
      ["en", "about"],
      ["de", "etwa"],
      ["fa", "حدود"],
    ]) {
      const { label, amount } = render(language, false);
      expect([language, amount.startsWith("-")]).toEqual([language, true]);
      expect([language, label.includes(`, ${amount}, `)]).toEqual([
        language,
        true,
      ]);
      expect([language, label.includes(approximate)]).toEqual([
        language,
        false,
      ]);
    }
  });

  it("is worded in every language around the amount, without '~'", () => {
    for (const language of translationLocales()) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const catalog = require(`../../../translations/${language}`)[language];
      const phrase: string = catalog.merchantsTypicalApprox;
      expect([language, phrase.includes("{{amount}}")]).toEqual([
        language,
        true,
      ]);
      expect([language, /[~≈]/.test(phrase)]).toEqual([language, false]);
    }
  });
});
