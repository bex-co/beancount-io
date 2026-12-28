import {
  loadScreen,
  type Node,
} from "../../../common/__tests__/fixtures/render-screen";
import {
  amountMaxFontSizeMultiplier,
  amountStyle,
  fontSizes,
  fontWeights,
} from "../../../common/theme/typography";
import {
  addPosting,
  makePosting,
  toggleLastPostingAuto,
  updatePostingAmount,
  type Posting,
} from "../postings-utils";

// w23-routine/587: with 25000000 typed, the automatic row showed 2500000.
// React Native sizes a TextInput by the text it held before, when code sets a
// new one, so the field was a digit short. The unit runner has no native
// layout: this checks what the field is sized by, on every key.
const { render, find, findAll } = loadScreen({
  file: "screens/multi-postings-transaction/multi-postings-transaction-screen.tsx",
  component: "PostingRow",
  real: ["./postings-utils"],
  modules: {
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
      Text: "Text",
      TextInput: "TextInput",
      TouchableOpacity: "TouchableOpacity",
      View: "View",
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "react-native-gesture-handler": { Swipeable: "Swipeable" },
    "@/components/amount-text": { AmountText: "AmountText" },
    "@/common/hooks": {
      useThemeStyle: (getStyles: (theme: object) => unknown) => getStyles({}),
    },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({ t: (key: string) => key }),
    },
    "@/common/rtl": {
      LEADING_TEXT_ALIGN: "left",
      isRtlLayout: () => false,
      trailingInputTextAlign: () => "right",
    },
    "@/common/theme": {
      amountMaxFontSizeMultiplier,
      amountStyle,
      fontSizes,
      fontWeights,
      headerActionStyle: () => ({}),
      prefersStackedLayout: () => false,
      useTheme: () => ({ colorTheme: {} }),
    },
    "@/common/theme/spacing": { iconActionSize: 44 },
  },
});

const flat = (style: unknown): Record<string, unknown> =>
  Object.assign({}, ...[style].flat(Infinity).filter(Boolean));

function drawRow(postings: Posting[], index: number) {
  render({
    posting: postings[index],
    index,
    isLast: index === postings.length - 1,
    canRemove: postings.length > 2,
    currency: "VND",
    minorUnits: 0,
    commaDecimal: false,
    locked: false,
    dateNotice: null,
  });
  const input = find((el) => el.type === "TextInput");
  const [room, ...others] = findAll((el) => el.type === "AmountText");
  expect(others.length).toBe(0);
  return { input, room: room as Node | undefined };
}

/** What each row's field is sized by: the unseen text's, or "itself". */
const sizedBy = (postings: Posting[]) =>
  postings.map((_, i) => {
    const { input, room } = drawRow(postings, i);
    const { position, left, right } = flat(input.props.style);
    if (!room) {
      expect(position).toBe(undefined);
      return "itself";
    }
    expect([position, left, right]).toEqual(["absolute", 0, 0]);
    return room.children.join("");
  });

/** The texts `text` passes through, typed key by key and deleted again. */
const keyByKey = (text: string) => {
  const typed = [...text].map((_, i) => text.slice(0, i + 1));
  return [...typed, ...typed.slice(0, -1).reverse(), ""];
};

const newForm = () => [
  makePosting({ account: "Assets:Cash" }),
  makePosting({ account: "Expenses:Food", isAuto: true }),
];

describe("New Transaction's automatic amount", () => {
  it("has room for its whole amount after every key, typed or deleted", () => {
    for (const [typed, minorUnits, zeros] of [
      ["1250000000", 0, ""],
      ["1234567", 2, ".00"],
    ] as const) {
      let postings = newForm();
      for (const text of keyByKey(typed)) {
        postings = updatePostingAmount(
          postings,
          0,
          text && `-${text}`,
          minorUnits,
        );
        const automatic = text ? `${text}${zeros}` : "";
        expect(drawRow(postings, 1).input.props.value).toBe(automatic);
        // An empty field shows its placeholder.
        expect(sizedBy(postings)).toEqual(["itself", automatic || "0.00"]);
      }
    }
  });

  it("keeps its room in a split", () => {
    let postings = addPosting(
      updatePostingAmount(newForm(), 0, "-25000000", 0),
      0,
    );
    for (const [typed, rest] of [
      ["1", "24999999"],
      ["15000000", "10000000"],
      ["24000000", "1000000"],
    ] as const) {
      postings = updatePostingAmount(postings, 1, typed, 0);
      expect(sizedBy(postings)).toEqual(["itself", "itself", rest]);
    }
  });

  // A typed field holds its new digit before React does: sized by React's
  // text, it dropped the first digit for a frame or two on each key.
  it("leaves a field to size itself once it is typed in", () => {
    const filled = updatePostingAmount(newForm(), 0, "-25000000", 0);
    const typed = updatePostingAmount(filled, 1, "250000001", 0);
    expect(sizedBy(typed)).toEqual(["itself", "itself"]);
    expect(sizedBy(toggleLastPostingAuto(filled, 0))).toEqual([
      "itself",
      "itself",
    ]);
    expect(sizedBy(toggleLastPostingAuto(typed, 0))).toEqual([
      "itself",
      "25000000",
    ]);
  });

  it("measures with the field's own text style, unseen and unspoken", () => {
    const { input, room } = drawRow(
      updatePostingAmount(newForm(), 0, "-25000000", 0),
      1,
    );
    const { opacity, ...drawn } = flat(room!.props.style);
    const shown = flat(input.props.style);
    expect(opacity).toBe(0);
    expect(Object.keys(drawn).length > 0).toBe(true);
    for (const [name, value] of Object.entries(drawn)) {
      expect([name, shown[name]]).toEqual([name, value]);
    }
    expect(drawn.fontSize).toBe(fontSizes.lg);
    // The cap `AmountText` has of its own.
    expect(input.props.maxFontSizeMultiplier).toBe(amountMaxFontSizeMultiplier);
    expect(room!.props.maxFontSizeMultiplier).toBe(undefined);
    expect(room!.props.numberOfLines).toBe(1);
    expect(room!.props.accessibilityElementsHidden).toBe(true);
    expect(room!.props.importantForAccessibility).toBe("no-hide-descendants");
  });
});
