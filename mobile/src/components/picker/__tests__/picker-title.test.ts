import {
  loadScreen,
  type Node,
} from "../../../common/__tests__/fixtures/render-screen";

/**
 * w23-routine/442: the Picker drew its title Text as a heading even when the
 * caller passed no title, and Settings' Language and Theme pickers passed none,
 * so VoiceOver stopped on a nameless heading between Cancel and Confirm.
 */
const isHeading = (node: Node) => node.props.accessibilityRole === "header";

const textOf = (node: Node): string =>
  node.children
    .map((child) => (typeof child === "string" ? child : textOf(child as Node)))
    .join("");

function renderPicker(title: string | undefined) {
  const picker = loadScreen({
    file: "components/picker/index.tsx",
    component: "Picker",
    modules: {
      "react-native": {
        Text: "Text",
        Dimensions: { get: () => ({ height: 800 }) },
        StyleSheet: { create: (styles: unknown) => styles },
        useWindowDimensions: () => ({ fontScale: 1 }),
      },
    },
    real: ["./wheel-position"],
  });
  picker.render({
    visible: true,
    items: [
      { label: "Light", value: "light" },
      { label: "System", value: "system" },
    ],
    selectedValue: "system",
    onSelect: () => undefined,
    onCancel: () => undefined,
    title,
  });
  return picker;
}

describe("the Picker's title heading", () => {
  it("is not rendered when the caller passes no title", () => {
    expect(renderPicker(undefined).findAll(isHeading)).toEqual([]);
    expect(renderPicker("").findAll(isHeading)).toEqual([]);
  });

  it("names the sheet when the caller passes one, between Cancel and Confirm", () => {
    const picker = renderPicker("Theme");
    const headings = picker.findAll(isHeading);
    expect(headings.map(textOf)).toEqual(["Theme"]);
    const header = picker.find((node) =>
      node.children.some(
        (child) => (child as Node)?.props?.testID === "picker-cancel",
      ),
    );
    expect(
      header.children.map(
        (child) =>
          (child as Node).props.testID ??
          (isHeading(child as Node) ? "heading" : "other"),
      ),
    ).toEqual(["picker-cancel", "heading", "picker-confirm"]);
  });
});

describe("Settings' pickers", () => {
  it("title the Language and Theme sheets with their rows' own words", () => {
    const settings = loadScreen({
      file: "screens/setting/main-content.tsx",
      component: "MainContent",
      modules: {
        "@/common/hooks/use-translations": {
          useTranslations: () => ({ t: (key: string) => key }),
        },
        "@/components/picker": { Picker: "Picker" },
        // The locale and the theme: a string either way.
        "@apollo/client": { useReactiveVar: () => "en" },
        "@/generated-graphql/graphql": {
          useDeleteAccountMutation: () => [() => undefined, { loading: false }],
          useAccountDeletionBillingLazyQuery: () => [() => undefined],
        },
      },
    });
    settings.render();
    const pickers = settings.findAll((node) => node.type === "Picker");
    expect(pickers.map((picker) => picker.props.title)).toEqual([
      "currentLanguage",
      "theme",
    ]);
  });
});
