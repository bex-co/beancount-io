import { brokenLabels } from "../../../common/__tests__/fixtures/account-text";
import {
  loadScreen,
  type Node,
} from "../../../common/__tests__/fixtures/render-screen";

// w23-routine/412: the filter sheet drew its chosen account as ListItem's
// one middle-cut line, so at AX2 `Expenses:Entertainment:Streaming` read
// "Expens…treaming" and at the default size a 4-segment account lost its
// middle. Through ListItem's `account` the row now wraps at the colons onto up
// to three lines and, out of room, loses its head, never its leaf, as New
// Transaction, Add/Update Budget and Entry Context do (379, 410, 411). Every
// other ListItem row (New Transaction's Date, Payee and Narration, the sheet's
// Start and End dates) keeps its one line.

const ZWSP = String.fromCharCode(0x200b);
const STREAMING = "Expenses:Entertainment:Streaming";
let fontScale = 1;

const item = loadScreen({
  file: "screens/multi-postings-transaction/list-item.tsx",
  component: "ListItem",
  real: ["@/common/bidi"],
  modules: {
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
      Text: "Text",
      TouchableOpacity: "TouchableOpacity",
      View: "View",
      useWindowDimensions: () => ({ fontScale }),
    },
    "@/common/hooks/use-theme-style": {
      useThemeStyle: () => ({ content: "content", placeholder: "placeholder" }),
    },
  },
});

// The value Text: the account's (`AccountText`) or the content's. A style
// array comes from the component's own VM realm: spread it to compare.
const render = (props: Record<string, unknown>) => {
  const row = item.render(props) as Node;
  const value = item.find(
    (node) =>
      node.type === "Text" &&
      /^(content|account)-/.test(String(node.props.key)),
  );
  return { row, value };
};

describe("a ListItem drawing an account (w23-routine/412)", () => {
  afterEach(() => {
    fontScale = 1;
  });

  it("wraps it at its colons onto up to three lines, losing only its head", () => {
    for (const scale of [1, 2.143]) {
      fontScale = scale;
      const { value } = render({ account: STREAMING, content: "All" });
      expect(value.children).toEqual([
        ["Expenses:", "Entertainment:", "Streaming"].join(ZWSP),
      ]);
      expect(value.props.numberOfLines).toBe(3);
      expect(value.props.ellipsizeMode).toBe("head");
      expect(value.props.key).toBe(`account-${scale}`);
      expect(value.props.style[0]).toBe("content");
    }
  });

  it("reads the account to VoiceOver without the zero-width breaks", () => {
    const onPress = () => undefined;
    const { row, value } = render({ account: STREAMING, onPress });
    expect(row.type).toBe("TouchableOpacity");
    expect(row.props.accessibilityRole).toBe("button");
    expect(row.props.accessibilityLabel).toBe(STREAMING);
    expect(row.props.onPress).toBe(onPress);
    // The Text itself too, so nothing that names the row from its children
    // gets the breaks (w23-routine/414).
    expect(value.props.accessibilityLabel).toBe(STREAMING);
    expect(brokenLabels(row)).toEqual([]);
  });
});

describe("a ListItem drawing other content", () => {
  it("keeps it on one middle-cut line", () => {
    const { row, value } = render({
      title: "START DATE",
      content: "2026-01-01",
    });
    expect(value.children).toEqual(["2026-01-01"]);
    expect(value.props.numberOfLines).toBe(1);
    expect(value.props.ellipsizeMode).toBe("middle");
    expect(row.props.accessibilityLabel).toBe("START DATE, 2026-01-01");
  });

  it("shows a dimmed dash when it has no value", () => {
    const { row, value } = render({ title: "PAYEE" });
    expect(value.children).toEqual(["—"]);
    expect([...value.props.style]).toEqual(["content", "placeholder"]);
    expect(value.props.numberOfLines).toBe(1);
    expect(row.props.accessibilityLabel).toBe("PAYEE");
  });
});
