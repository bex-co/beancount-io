import { I18n } from "i18n-js";
import type { RootNames } from "../../../../common/account-root";
import type { AccountLine } from "../../../../common/account-util";
import {
  heldWrite,
  loadScreen,
  type Node,
} from "../../../../common/__tests__/fixtures/render-screen";
import { en } from "../../../../translations/en";

/**
 * Runs the real Open Account screen on a prefilled name, in a ledger that has
 * `accounts`, with any other route `params`. A save is recorded in `sent` and
 * refused, so the form stays, unless the test holds it (`holdSave`).
 */
export function openForm(
  prefill: string,
  accounts: readonly string[] = [],
  params: Record<string, string> = {},
  roots: RootNames = {},
  /** What the ledger's metadata read says, `accounts` when it has landed. */
  meta: "read" | "waiting" | "failed" = "read",
) {
  const i18n = new I18n({ en });
  i18n.locale = "en";
  const sent: { account: string }[] = [];
  let asksBeforeBack = false;
  const held = heldWrite<{ ok: boolean; message?: string }>();
  let holdsSave = false;
  const screen = loadScreen({
    file: "screens/open-account-screen/open-account-screen.tsx",
    component: "OpenAccountScreenComponent",
    real: [
      "@/common/account-close-dates",
      "./account-name",
      "./open-date",
      "@/common/account-root",
      "@/common/account-util",
      "@/common/bidi",
      "@/common/draft-dirty",
      "@/common/format-util",
    ],
    modules: {
      "react-native": {
        StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
        Pressable: "Pressable",
        ScrollView: "ScrollView",
        Text: "Text",
        TextInput: "TextInput",
        TouchableOpacity: "TouchableOpacity",
        View: "View",
        useWindowDimensions: () => ({ fontScale: 2.143 }),
      },
      "expo-router": {
        Stack: { Screen: "Stack.Screen" },
        useRouter: () => ({
          back: () => undefined,
          canGoBack: () => true,
          replace: () => undefined,
        }),
      },
      "@/common/hooks/use-single-entry-write": {
        useSingleEntryWrite: () => ({
          writeEntry: async (input: { account: string }) => {
            sent.push(input);
            return holdsSave ? held.run() : { ok: false, message: "Refused" };
          },
          loading: held.writing,
        }),
      },
      "@/common/hooks/use-unsaved-changes-guard": {
        useUnsavedChangesGuard: (dirty: boolean) => {
          asksBeforeBack = dirty;
        },
      },
      "@/common/hooks/use-ledger-meta": {
        useLedgerMeta: () =>
          meta === "read"
            ? {
                data: { accounts, currencies: ["USD"] },
                currencies: ["USD"],
                error: undefined,
              }
            : {
                data: undefined,
                currencies: [],
                error: meta === "failed" ? new Error("offline") : undefined,
              },
      },
      "@/common/hooks/use-account-close-dates": {
        useAccountCloseDates: () => ({ get: () => undefined }),
      },
      "@/common/hooks/use-ledger-root-names": {
        useLedgerRootNames: () => roots,
      },
      "@/common/hooks/use-route-params": {
        useRouteParams: () => ({
          prefill,
          prefillRoot: "Expenses",
          ...params,
        }),
      },
      "@/common/hooks/use-today": { useToday: () => "2026-12-13" },
      "@/common/hooks/use-is-here": { useIsHere: () => () => true },
      "@/common/hooks/use-translations": {
        useTranslations: () => ({
          t: (key: string, values?: Record<string, unknown>) =>
            i18n.t(key, values),
          locale: "en",
        }),
      },
      "@/common/hooks/use-theme-style": { useThemeStyle: () => ({}) },
      "@/components/inline-error": { InlineError: "InlineError" },
      "@/components/loading-tile": { LoadingTile: "LoadingTile" },
      "@/common/rtl": {
        LEADING_TEXT_ALIGN: "left",
        directionalIcon: (name: string) => name,
      },
    },
  });
  screen.render();
  const input = () =>
    screen.find((el) => el.props.testID === "open-account-name-input");
  const openTypes = () => {
    screen
      .find((el) => el.props.testID === "open-account-prefix-picker")
      .props.onPress();
    screen.render();
    return screen.find((el) => el.props.title === "Choose account type").props;
  };
  const done = (): Node =>
    screen.find((el) => el.type === "Stack.Screen").props.options.headerRight();
  return {
    sent,
    input,
    /** Whether Back asks before it drops the form. */
    asksBeforeBack: () => asksBeforeBack,
    /** The root the button beside the field shows, as in "Assets:". */
    root: () =>
      screen
        .find((el) => String(el.props.key).startsWith("prefix-"))
        .children.join(""),
    /** The account types the root button opens, and choosing one. */
    types: () => {
      const picker = openTypes();
      return (picker.items as { value: string }[]).map(({ value }) => value);
    },
    chooseType: (value: string) => {
      openTypes().onSelect({ value });
      screen.render();
    },
    typeName: (text: string) => {
      input().props.onChangeText(text);
      screen.render();
    },
    previewTexts: () =>
      screen.findAll(
        (el) =>
          el.type === "Text" && String(el.props.key).startsWith("preview-"),
      ),
    preview: () =>
      screen
        .findAll(
          (el) =>
            el.type === "Text" && String(el.props.key).startsWith("preview-"),
        )
        .map((el) => el.children.join("")),
    notices: () =>
      screen
        .findAll((el) => el.type === "InlineError")
        .map((el) =>
          typeof el.props.message === "string"
            ? el.props.message
            : (el.props.message as AccountLine).shown,
        ),
    spokenNotices: () =>
      screen
        .findAll((el) => el.type === "InlineError")
        .map((el) => (el.props.message as AccountLine).spoken),
    /** The Currency row: what it speaks, whether it takes a tap, its tiles. */
    currency: () => {
      const row = screen.find(
        (el) => el.props.accessibilityLabel === en.currency,
      );
      return {
        spoken: row.props.accessibilityValue.text as string,
        held: Boolean(row.props.disabled),
        tiles: screen.findAll((el) => el.type === "LoadingTile", row).length,
      };
    },
    tree: () => screen.render(),
    canSubmit: () => !done().props.disabled,
    pressDone: () => done().props.onPress() as Promise<void>,
    /** Leaves the next save on its way until the test settles it. */
    holdSave: () => {
      holdsSave = true;
      return held;
    },
  };
}
