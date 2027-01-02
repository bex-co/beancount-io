import {
  loadScreen,
  type Node,
} from "../../../common/__tests__/fixtures/render-screen";

// w23-routine/591: beside a long amount a `flex: 1` label broke inside its word
// ("Quar" / "terly") or had no room at all. The label asks for its longest word
// and grows, so the row can send the amount to a new line.
let fontScale = 1;
const label = loadScreen({
  file: "components/whole-words/index.tsx",
  component: "WholeWords",
  modules: {
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      View: "View",
      useWindowDimensions: () => ({ fontScale }),
    },
  },
  real: ["./one-word-per-line"],
});
const render = (scale: number) => {
  fontScale = scale;
  const shownText = { type: "Text", props: { key: "shown" }, children: [] };
  return label.render({
    text: "Per fiscal quarter",
    style: "interval",
    children: shownText,
  }) as Node;
};

describe("WholeWords", () => {
  it("is sized by its content and grows into what the amount leaves", () => {
    const { style } = render(1).props;
    expect(style.flexGrow).toBe(1);
    // A fixed basis would count as the label's width when the row wraps, and
    // Yoga would keep it through a live text-size change (w23-routine/419).
    for (const fixed of ["flex", "flexBasis", "width", "minWidth"]) {
      expect(style[fixed]).toBe(undefined);
    }
  });

  it("measures the longest word with an unseen copy in the same style", () => {
    const [, copy] = render(1).children as Node[];
    expect(copy!.props.style.height).toBe(0);
    expect(copy!.props.style.overflow).toBe("hidden");
    expect(copy!.props.accessibilityElementsHidden).toBe(true);
    expect(copy!.props.importantForAccessibility).toBe("no-hide-descendants");
    const [text] = copy!.children as Node[];
    expect(text!.props.style).toBe("interval");
    expect(text!.children).toEqual(["Per\nfiscal\nquarter"]);
  });

  it("measures the copy again after a live text-size change", () => {
    const keyAt = (scale: number) => {
      const [, copy] = render(scale).children as Node[];
      return (copy!.children as Node[])[0]!.props.key;
    };
    expect(keyAt(1.353) === keyAt(1)).toBe(false);
    expect(keyAt(1)).toBe(keyAt(1));
  });

  // Yoga reuses a measurement taken at the same available width. Width and
  // margin that cancel out exactly make that 0 in the pass that decides the line
  // break and in the one that draws, and a name on two lines got the height of
  // one.
  it("draws the label at its full width, and never asks for a width of 0", () => {
    const [shown] = render(1).children as Node[];
    expect(shown!.props.style.width).toBe("100%");
    const taken = -parseFloat(shown!.props.style.marginEnd);
    expect(shown!.props.style.marginEnd.endsWith("%")).toBe(true);
    expect(taken >= 95 && taken < 100).toBe(true);
    expect((shown!.children as Node[])[0]!.props.key).toBe("shown");
  });
});
