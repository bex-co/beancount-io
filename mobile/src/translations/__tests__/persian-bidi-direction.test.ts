import { fa } from "../fa";

/**
 * w23-routine/305: iOS `<Text>` defaults to `writingDirection: "auto"`, which
 * follows UAX #9 P2–P3 (first strong directional character) rather than
 * `I18nManager.isRTL`, and native `Alert.alert` / toasts do the same. Any
 * Persian string whose first strong character is Latin — either a literal
 * ("Beancount", "main.bean") or a Latin-valued interpolation (`{{account}}`,
 * `{{name}}`, `{{value}}`, `{{language}}`, or an un-isolated currency code) —
 * resolved to an LTR paragraph base direction, pushing its subject to the far
 * left and snapping trailing punctuation (`.` / `؟`) to the physical right.
 *
 * Prefixing those strings with RLM (`\u200F`) forces an RTL paragraph base
 * direction on every surface without distorting natural Persian SOV phrasing.
 */

const HAS_PERSIAN = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
/** Strong RTL: Hebrew/Arabic/Persian letters (R / AL) and RLM (U+200F). */
const STRONG_RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u200F]/;
/** Strong LTR: Latin letters (L) and LRM (U+200E). */
const STRONG_LTR = /[A-Za-z\u00C0-\u024F\u200E]/;

/**
 * Paragraph base direction under UAX #9 P2–P3: scan left-to-right, skipping
 * characters inside Unicode isolates (`\u2066`..`\u2068` ... `\u2069`), and
 * return the direction of the first strong character (defaulting to LTR).
 */
const paragraphDirection = (text: string): "rtl" | "ltr" => {
  let isolateDepth = 0;
  for (const ch of text) {
    if (ch === "\u2066" || ch === "\u2067" || ch === "\u2068") {
      isolateDepth += 1;
      continue;
    }
    if (ch === "\u2069") {
      if (isolateDepth > 0) isolateDepth -= 1;
      continue;
    }
    if (isolateDepth > 0) continue;
    if (STRONG_RTL.test(ch)) return "rtl";
    if (STRONG_LTR.test(ch)) return "ltr";
  }
  return "ltr";
};

/**
 * Representative runtime values for every interpolation token in `fa.ts`:
 * - counts and line numbers carry weak digits only (`EN`),
 * - Persian-formatted dates carry Persian month letters (`AL`),
 * - everything else (accounts, filenames, languages, currency amounts) may
 *   carry strong Latin letters (`L`).
 */
const sampleValueFor = (token: string): string => {
  if (["count", "percent", "line", "number"].includes(token)) return "3";
  if (["date", "month", "period", "first", "last"].includes(token)) {
    return "۲۹ سپتامبر ۲۰۲۶";
  }
  if (["amount", "actual", "budget", "total"].includes(token)) {
    return "100 USD";
  }
  return "Assets:Bank:Checking";
};

/**
 * Split into two separate SVG `<TSpan>` lines by `sankeyLabelLines` (line 1 is
 * the bare account name, line 2 is `(درآمد)` / `(هزینه)`), so line 1 must stay
 * unprefixed (`sankey-data.test.ts`).
 */
const MULTI_LINE_SVG_LABELS = new Set([
  "sankeyIncomeNodeLabel",
  "sankeyExpensesNodeLabel",
]);

const persianEntries = (): [string, string][] =>
  Object.entries(fa).flatMap(([key, value]) => {
    if (typeof value === "string") return [[key, value] as [string, string]];
    if (value && typeof value === "object") {
      return Object.entries(value).map(
        ([branch, text]) => [`${key}.${branch}`, text] as [string, string],
      );
    }
    return [];
  });

describe("Persian BiDi paragraph base direction (w23-routine/305)", () => {
  it("resolves UAX #9 P2–P3 paragraph direction accurately on synthetic strings", () => {
    expect(paragraphDirection("Beancount این تعدیل را اضافه کرده است.")).toBe(
      "ltr",
    );
    expect(
      paragraphDirection("\u200FBeancount این تعدیل را اضافه کرده است."),
    ).toBe("rtl");
    expect(
      paragraphDirection(
        "Assets:Bank:Checking از قبل در این دفتر باز شده است.",
      ),
    ).toBe("ltr");
    expect(
      paragraphDirection(
        "\u200FAssets:Bank:Checking از قبل در این دفتر باز شده است.",
      ),
    ).toBe("rtl");
    expect(paragraphDirection("«investments.bean» حذف شود؟")).toBe("ltr");
    expect(paragraphDirection("\u200F«investments.bean» حذف شود؟")).toBe("rtl");
    expect(paragraphDirection("\u2066-$540.00\u2069 به ارزش بازار")).toBe(
      "rtl",
    );
    expect(paragraphDirection("3 تراکنش")).toBe("rtl");
  });

  it("gives every Persian translation string an RTL paragraph base direction even with Latin interpolations", () => {
    const offenders = persianEntries()
      .filter(([key, text]) => {
        if (MULTI_LINE_SVG_LABELS.has(key)) return false;
        if (!HAS_PERSIAN.test(text)) return false;
        const rendered = text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, tok) =>
          sampleValueFor(tok),
        );
        return paragraphDirection(rendered) !== "rtl";
      })
      .map(([key]) => key);

    expect(offenders).toEqual([]);
  });

  it("keeps leading # and ^ attached to Latin tags and links inside RTL error sentences", () => {
    expect(fa.ledgerInvalidTag.startsWith("\u200F\u2066#{{value}}\u2069")).toBe(
      true,
    );
    expect(
      fa.ledgerInvalidLink.startsWith("\u200F\u2066^{{value}}\u2069"),
    ).toBe(true);
  });

  // w23-routine/477: a dot has no direction of its own, so after Persian text
  // ".bean" was drawn "bean.", telling the user to type the wrong ending.
  it("keeps a leading dot on the left of the Latin name it starts", () => {
    const BARE_LEADING_DOT =
      /(?:^|[\s\u200C\u200F«(]|[\u0600-\u06FF])\.[A-Za-z]/;
    expect(BARE_LEADING_DOT.test("فایل .bean")).toBe(true);
    expect(BARE_LEADING_DOT.test("ننویسید،.bean")).toBe(true);
    expect(BARE_LEADING_DOT.test("فایل \u200E.bean")).toBe(false);
    expect(BARE_LEADING_DOT.test("به main.bean اضافه شود.")).toBe(false);

    const offenders = persianEntries()
      .filter(([, text]) => HAS_PERSIAN.test(text))
      .filter(([, text]) => BARE_LEADING_DOT.test(text))
      .map(([key]) => key);

    expect(offenders).toEqual([]);
  });

  it("resolves both reproduced notices (paddingNotice, openAccountAlreadyOpen) to RTL", () => {
    expect(paragraphDirection(fa.paddingNotice)).toBe("rtl");
    expect(
      paragraphDirection(
        fa.openAccountAlreadyOpen.replace(
          "{{account}}",
          "Assets:Bank:Checking",
        ),
      ),
    ).toBe("rtl");
  });
});
