import {
  loadScreen,
  type Node,
} from "../../../common/__tests__/fixtures/render-screen";
import { setNumberLocale } from "../../../common/number-locale";
import { formatSignedMoneyWithCurrency } from "../../../common/number-utils";
import { HERO_AMOUNT_FIT } from "../hero-amount-fit";

/**
 * w23-routine/588: Persian digits don't roll, so a Persian figure is one `Text`
 * in the row. Offered no more than the card, it wrapped ("﷼۶٬۷۸۷٬۰۰۰٬۰۰۰٫" over
 * "۰۰" at AX2), and the row, as wide as the card, was never found too wide.
 */
const flat = (style: unknown): Record<string, any> =>
  Array.isArray(style)
    ? Object.assign({}, ...style.map(flat))
    : ((style as Record<string, any>) ?? {});

/** Every character as wide as the next, the bidi isolates with no width. */
const widthOf = (text: string, fontSize: number) =>
  text.replace(/[\u2066-\u2069]/g, "").length * fontSize * 0.6;

/** The figure as it stands once its layout settles in `card` points. */
function settle(value: number, currency: string, card: number) {
  const view = loadScreen({
    file: "components/amount-text/rolling-amount.tsx",
    component: "RollingAmount",
    modules: {
      "react-native": {
        StyleSheet: { create: (styles: unknown) => styles, flatten: flat },
        View: "View",
      },
      "./amount-text": { AmountText: "Text" },
    },
    real: ["./rolling-glyphs"],
  });
  let wrapped: string[] = [];
  const sizes = new Set<number>();

  /** Lays a view out as Yoga does a row that may not shrink: its width. */
  function layOut(node: Node, offered: number): number {
    const style = flat(node.props.style ?? node.props.textStyle);
    if (node.type !== "View") {
      const text =
        "digit" in node.props
          ? String(node.props.digit)
          : node.children.join("");
      const width = widthOf(text, style.fontSize);
      sizes.add(style.fontSize);
      if (width > offered) wrapped.push(text);
      return Math.min(width, offered);
    }
    expect(style.flexDirection).toBe("row");
    const fixed =
      style.width === undefined
        ? undefined
        : (offered * parseFloat(style.width)) / 100;
    const content = (node.children as Node[])
      .map((child) => layOut(child, fixed ?? offered))
      .reduce((sum, width) => sum + width, 0);
    const width = node === frame ? card : (fixed ?? content);
    node.props.onLayout?.({ nativeEvent: { layout: { width } } });
    return content;
  }

  let frame: Node;
  let figure = 0;
  for (let pass = 0; pass < 4; pass += 1) {
    wrapped = [];
    sizes.clear();
    frame = view.render({
      value,
      format: (shown: number) => formatSignedMoneyWithCurrency(shown, currency),
      style: { fontSize: 40 },
      ...HERO_AMOUNT_FIT,
    }) as Node;
    figure = layOut(frame, card);
  }
  expect(sizes.size).toBe(1);
  return { figure: Math.round(figure), fontSize: [...sizes][0]!, wrapped };
}

describe("a rolling figure in a card", () => {
  for (const locale of ["en", "fa"]) {
    const inLocale = (run: () => void) => () => {
      setNumberLocale(locale);
      try {
        run();
      } finally {
        setNumberLocale("en");
      }
    };

    it(
      `shrinks onto one line when it is wider than the card (${locale})`,
      inLocale(() => {
        for (const value of [6787000000, -45123456789]) {
          const { figure, fontSize, wrapped } = settle(value, "IRR", 326);
          expect(wrapped).toEqual([]);
          expect(figure).toBe(326);
          expect(fontSize < 40).toBe(true);
        }
      }),
    );

    it(
      `keeps its size when it fits (${locale})`,
      inLocale(() => {
        const { figure, fontSize, wrapped } = settle(1234, "IRR", 326);
        expect(wrapped).toEqual([]);
        expect(fontSize).toBe(40);
        // "﷼1,234.00"
        expect(figure).toBe(9 * 24);
      }),
    );
  }
});
