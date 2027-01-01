import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import { chartPageHeight } from "../chart-page-height";

// Executes the real AccountChartsCard with one persistent instance of state,
// reporting caption and page-header layouts the way the native views do, and
// reads back the heights it reserves. The card keeps the tallest measurement
// so tab switches never move the pager. These tests pin that the maximum
// belongs to one ledger and one text layout, and to what the pages say: a
// refresh that drops or shortens the captions gives their space back.
type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

const CAPTION_MARGIN = 2;
let fontScale = 1;
let slots: { value: unknown }[] = [];
let cursor = 0;

const react = {
  createElement: (type: unknown, props: any, ...children: unknown[]): Node => ({
    type,
    props: props ?? {},
    children: children.flat(),
  }),
};
const hooks = {
  useState(initial: unknown) {
    const index = cursor++;
    if (!slots[index]) {
      slots[index] = {
        value:
          typeof initial === "function"
            ? (initial as () => unknown)()
            : initial,
      };
    }
    const slot = slots[index];
    return [
      slot.value,
      (next: unknown) =>
        (slot.value =
          typeof next === "function"
            ? (next as (previous: unknown) => unknown)(slot.value)
            : next),
    ];
  },
  useCallback: (fn: unknown) => fn,
};

const stub: any = new Proxy(function () {}, {
  get: (_target, key) => (key === "__esModule" ? true : stub),
  apply: () => stub,
});

function loadCard(): (props: Record<string, unknown>) => Node {
  const exports: Record<string, any> = {};
  const file = path.join(__dirname, "..", "account-charts-card.tsx");
  const source = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;
  const modules: Record<string, unknown> = {
    react: hooks,
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      View: "View",
      useWindowDimensions: () => ({ width: 390, fontScale }),
    },
    "@/components": {
      DashboardCard: "DashboardCard",
      SegmentedPages: "SegmentedPages",
      TimeRangePills: "TimeRangePills",
    },
    "@/components/crossfade": { FadeInView: "FadeInView" },
    "@/components/pressable-scale": { PressableScale: "PressableScale" },
    "@/common/d3/interactive-line-chart": {
      InteractiveLineChartD3: "InteractiveLineChartD3",
    },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key, locale: "en" }),
    },
    "@/common/theme": {
      fontSizes: {},
      fontWeights: {},
      space: {},
      useTheme: () => ({ colorTheme: {} }),
    },
    "@/common/series-util": {
      RANGE_LABEL_KEYS: {},
      TIME_RANGES: [],
      balanceSeriesBaseline: () => 0,
      filterBalanceSeriesByRange: () => [],
      seriesToChartArray: () => ({
        labels: ["03", "03"],
        numbers: [1, 2],
        periods: ["2024-03", "2025-03"],
      }),
    },
    "../selectors/select-earlier-omissions": {
      // Stands for a curve whose earlier months, outside 6M, leave euros out.
      selectEarlierOmissions: ({ points, range }: Record<string, unknown>) =>
        points && range !== "6M" ? { rest: points, points: [] } : undefined,
    },
    "./chart-page-height": { chartPageHeight },
    "@/components/chart-caption": {
      chartCaptionStyles: { caption: { marginBottom: CAPTION_MARGIN } },
    },
    "@/common/guest/guest-context": { useGuest: () => null },
  };
  vm.runInNewContext(source, {
    exports,
    React: react,
    require: (id: string) => (id in modules ? modules[id] : stub),
  });
  return exports.AccountChartsCard;
}

function find(node: unknown, type: string): Node | undefined {
  if (!node || typeof node !== "object") return undefined;
  const element = node as Node;
  if (element.type === type) return element;
  for (const child of element.children) {
    const found = find(child, type);
    if (found) return found;
  }
  return undefined;
}

const AccountChartsCard = loadCard();
const CAPTION = "At market value · 6 prices not updated";
const LONG_CAPTION = "At market value · 1 at cost (no price) · 1 not in total";
const SHORT_CAPTION = "At market value · 1 at cost (no price)";
const FOOTNOTE = "Cost $802.50 · +$97.50 unrealized";

function render(
  ledgerId: string,
  captions: Record<string, string>,
  {
    page = 0,
    footnotes = {},
    balances,
  }: { page?: number; footnotes?: object; balances?: object } = {},
) {
  cursor = 0;
  const card = AccountChartsCard({
    currency: "USD",
    netWorthSeries: [],
    assetsSeries: [],
    liabilitiesSeries: [],
    captions,
    footnotes,
    balances,
    onCaptionPress() {},
    loading: false,
    error: false,
    ledgerId,
  });
  const pager = find(card, "SegmentedPages")!;
  const pills = find(card, "TimeRangePills")!;
  const header = pager.props.header(page) as Node;
  const caption = find(header, "PressableScale");
  return {
    pageHeight: pager.props.height as number,
    captionSlot: header.props.style.minHeight as number,
    captionKey: caption?.props.key,
    pageKeys: (pager.props.pages as Node[]).map((page) => page.props.key),
    pagePeriods: (pager.props.pages as Node[]).map(
      (page) => page.props.periods,
    ),
    // An array of this realm, not the card's, so it compares with a literal.
    pageOmissions: Array.from(
      pager.props.pages as Node[],
      (page) => page.props.omissions?.rest,
    ),
    range: pills.props.value as string,
    pickRange: (range: string) => pills.props.onChange(range),
    reportCaption: (height: number) =>
      caption!.props.onLayout({ nativeEvent: { layout: { height } } }),
    reportHeader: (page: number, height: number) =>
      (pager.props.pages as Node[])[page].props.onHeaderLayout(height),
  };
}

describe("AccountChartsCard measurement scope", () => {
  afterEach(() => {
    fontScale = 1;
    slots = [];
  });

  it("keeps the tallest header across pages within one ledger", () => {
    const card = render("open_ledger/example", { netWorth: CAPTION });
    card.reportHeader(0, 120);
    card.reportHeader(1, 90);
    expect(
      render("open_ledger/example", { netWorth: CAPTION }).pageHeight,
    ).toBe(chartPageHeight(120, 170, 240));
  });

  it("drops a caption slot the next ledger has no caption for", () => {
    render("open_ledger/example", { netWorth: CAPTION }).reportCaption(36);
    expect(
      render("open_ledger/example", { netWorth: CAPTION }).captionSlot,
    ).toBe(36 + CAPTION_MARGIN);

    expect(render("open_ledger/alibaba", {}).captionSlot).toBe(0);
  });

  it("re-measures headers after a ledger switch instead of keeping the old maximum", () => {
    render("open_ledger/example", {}).reportHeader(0, 160);
    const next = render("open_ledger/alibaba", {});
    expect(next.pageHeight).toBe(240);
    next.reportHeader(0, 80);
    expect(render("open_ledger/alibaba", {}).pageHeight).toBe(
      chartPageHeight(80, 170, 240),
    );
  });

  it("shrinks back after a larger text size returns to default", () => {
    render("open_ledger/example", { netWorth: CAPTION }).reportHeader(0, 80);
    fontScale = 3.12;
    const enlarged = render("open_ledger/example", { netWorth: CAPTION });
    enlarged.reportHeader(0, 400);
    enlarged.reportCaption(220);
    fontScale = 1;
    const restored = render("open_ledger/example", { netWorth: CAPTION });
    expect(restored.captionSlot).toBe(0);
    expect(restored.pageHeight).toBe(240);
    expect(restored.pageKeys).not.toEqual(enlarged.pageKeys);
  });

  it("keeps the tallest caption across pages while the captions stay the same", () => {
    const captions = { netWorth: SHORT_CAPTION, assets: LONG_CAPTION };
    render("qa/ledger", captions).reportCaption(18);
    render("qa/ledger", captions, { page: 1 }).reportCaption(36);
    expect(render("qa/ledger", captions).captionSlot).toBe(36 + CAPTION_MARGIN);
  });

  it("reserves the caption's margin too, so a page without one keeps the pager in place", () => {
    const captions = { netWorth: SHORT_CAPTION };
    render("qa/ledger", captions).reportCaption(18);
    // Liabilities has no status line: its empty slot must match the line's
    // outer height, margin included, or its pager sits higher.
    expect(render("qa/ledger", captions, { page: 2 }).captionSlot).toBe(
      18 + CAPTION_MARGIN,
    );
  });

  it("drops the caption slot when a refresh leaves no page with a caption", () => {
    render("qa/ledger", { netWorth: SHORT_CAPTION }).reportCaption(18);
    expect(render("qa/ledger", { netWorth: SHORT_CAPTION }).captionSlot).toBe(
      18 + CAPTION_MARGIN,
    );

    expect(render("qa/ledger", {}).captionSlot).toBe(0);
  });

  it("shrinks to a one-line caption after a two-line one on the same ledger", () => {
    const long = render("qa/ledger", { netWorth: LONG_CAPTION });
    long.reportCaption(36);
    const short = render("qa/ledger", { netWorth: SHORT_CAPTION });
    // Remounted, so the shorter line reports its own height.
    expect(short.captionKey).not.toBe(long.captionKey);
    short.reportCaption(18);
    expect(render("qa/ledger", { netWorth: SHORT_CAPTION }).captionSlot).toBe(
      18 + CAPTION_MARGIN,
    );
  });

  it("shows and measures a caption that comes back after going away", () => {
    render("qa/ledger", { netWorth: SHORT_CAPTION }).reportCaption(18);
    expect(render("qa/ledger", {}).captionKey).toBe(undefined);
    const back = render("qa/ledger", { netWorth: LONG_CAPTION });
    expect(back.captionKey).not.toBe(undefined);
    expect(back.captionSlot).toBe(0);
    back.reportCaption(36);
    expect(render("qa/ledger", { netWorth: LONG_CAPTION }).captionSlot).toBe(
      36 + CAPTION_MARGIN,
    );
  });

  it("keeps the range and the chart pages when only a caption changes", () => {
    const before = render("qa/ledger", { netWorth: SHORT_CAPTION });
    before.pickRange("1Y");
    const after = render("qa/ledger", {});
    expect(after.range).toBe("1Y");
    expect(after.pageKeys).toEqual(before.pageKeys);
  });

  it("re-measures page headers when a footnote goes away", () => {
    const withFootnote = render(
      "qa/ledger",
      {},
      { footnotes: { netWorth: FOOTNOTE } },
    );
    withFootnote.reportHeader(0, 120);
    const without = render("qa/ledger", {});
    expect(without.pageHeight).toBe(240);
    expect(without.pageKeys).not.toEqual(withFootnote.pageKeys);
    without.reportHeader(0, 80);
    expect(render("qa/ledger", {}).pageHeight).toBe(
      chartPageHeight(80, 170, 240),
    );
  });

  it("keeps header measurements and pages when only a footnote's figures change", () => {
    const before = render(
      "qa/ledger",
      {},
      { footnotes: { netWorth: FOOTNOTE } },
    );
    before.reportHeader(0, 120);
    const after = render(
      "qa/ledger",
      {},
      { footnotes: { netWorth: "Cost $802.50 · +$98.10 unrealized" } },
    );
    expect(after.pageHeight).toBe(chartPageHeight(120, 170, 240));
    expect(after.pageKeys).toEqual(before.pageKeys);
  });

  // w31-routine/788
  it("hands each page what its own earlier months leave out, in the range shown", () => {
    const balances = { netWorth: "worth in EUR", assets: "assets in EUR" };
    const card = render("qa/ledger", {}, { balances });
    expect(card.pageOmissions).toEqual([undefined, undefined, undefined]);
    card.pickRange("1Y");
    const year = render("qa/ledger", {}, { balances });
    expect(year.pageOmissions).toEqual([
      "worth in EUR",
      "assets in EUR",
      undefined,
    ]);
    // Another range keeps the charts mounted, so the curve morphs into it.
    expect(year.pageKeys).toEqual(card.pageKeys);
    // A refresh that ends the line gives its space back.
    expect(render("qa/ledger", {}).pageKeys).not.toEqual(year.pageKeys);
  });

  it("hands every chart page its points' full periods", () => {
    const card = render("open_ledger/stock-example", {});
    expect(card.pagePeriods.length).toBe(3);
    for (const periods of card.pagePeriods) {
      expect(periods).toEqual(["2024-03", "2025-03"]);
    }
  });
});
